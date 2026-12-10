//! Instant UI updates: ship just the web UI (the `dist/` bundle) without a full app release.
//!
//! A UI bundle is a zip of `dist/` plus `ui-build.json` (`{ build, api }`), signed with the same
//! minisign key as app updates. `ui_update_check` reads a small manifest, `ui_update_install`
//! downloads + verifies + unpacks it under `<app data>/ui/<build>/`, and [`OverlayAssets`] then
//! serves those files in place of the ones built into the app - same `tauri://` origin, so
//! permissions and IPC are unchanged. A reload shows the new UI.
//!
//! Safety:
//! - Only bundles signed with the release key are installed.
//! - A bundle is only used if it was built for this app's native API (`ui-api.json`) and is newer
//!   than the UI built into the app (a full update carrying a newer UI wins automatically).
//! - If a downloaded UI never confirms it started (`ui_boot_ok`), the next launch falls back to the
//!   built-in UI and never tries that build again.

use base64::Engine;
use minisign_verify::{PublicKey, Signature};
use serde::{Deserialize, Serialize};
use std::borrow::Cow;
use std::path::{Component, Path, PathBuf};
use std::sync::RwLock;
use tauri::utils::assets::{AssetKey, AssetsIter, CspHash};
use tauri::{App, AppHandle, Assets, Manager, Runtime};

/// The native (Rust) API level UI bundles must match. Bump `ui-api.json` whenever a command the
/// UI calls is added, removed or changes shape - older apps then ignore newer UI bundles.
pub fn native_api() -> u32 {
    #[derive(Deserialize)]
    struct Api {
        api: u32,
    }
    serde_json::from_str::<Api>(include_str!("../../ui-api.json")).map(|a| a.api).unwrap_or(0)
}

/// `ui-build.json` inside a UI bundle.
#[derive(Clone, Copy, Debug, Deserialize, Serialize, PartialEq)]
pub struct UiBuild {
    pub build: u64,
    pub api: u32,
}

/// Persisted under `<app data>/ui/state.json`.
#[derive(Default, Debug, Deserialize, Serialize, PartialEq)]
pub struct UiState {
    /// The installed bundle to use, if any.
    pub active: Option<u64>,
    /// A downloaded UI was started but hasn't said it booted yet.
    #[serde(default)]
    pub booting: bool,
    /// Builds that failed to boot - never used again.
    #[serde(default)]
    pub bad: Vec<u64>,
}

/// The manifest published next to each UI bundle.
#[derive(Clone, Debug, Deserialize, Serialize, PartialEq)]
pub struct UiManifest {
    pub build: u64,
    pub api: u32,
    pub url: String,
    pub signature: String,
    #[serde(default)]
    pub notes: String,
}

/// Should the installed bundle be used instead of the built-in UI?
pub fn use_overlay(embedded: Option<UiBuild>, overlay: Option<UiBuild>, state: &UiState, native: u32) -> bool {
    let Some(o) = overlay else { return false };
    if o.api != native || state.bad.contains(&o.build) || state.active != Some(o.build) {
        return false;
    }
    embedded.map_or(true, |e| o.build > e.build)
}

/// Startup: a downloaded UI that never confirmed it booted is marked bad and dropped.
pub fn recover_from_failed_boot(state: &mut UiState) -> bool {
    if state.booting {
        if let Some(b) = state.active.take() {
            if !state.bad.contains(&b) {
                state.bad.push(b);
            }
        }
        state.booting = false;
        return true;
    }
    false
}

/// Is a published bundle worth installing?
pub fn worth_installing(m: &UiManifest, current: u64, native: u32, state: &UiState) -> bool {
    m.api == native && m.build > current && !state.bad.contains(&m.build) && m.url.starts_with("https://")
}

/// Asset key ("/assets/x.js") → a path inside the bundle dir; `None` for anything escaping it.
pub fn safe_rel_path(key: &str) -> Option<PathBuf> {
    let rel = Path::new(key.trim_start_matches('/'));
    if rel.as_os_str().is_empty() {
        return None;
    }
    let mut out = PathBuf::new();
    for c in rel.components() {
        match c {
            Component::Normal(p) => out.push(p),
            Component::CurDir => {}
            _ => return None,
        }
    }
    Some(out)
}

/// Check a minisign signature exactly like app updates do (base64-wrapped key + signature).
pub fn verify_signature(data: &[u8], signature_b64: &str, pubkey_b64: &str) -> Result<(), String> {
    let b64 = base64::engine::general_purpose::STANDARD;
    let key_text = String::from_utf8(b64.decode(pubkey_b64.trim()).map_err(|e| e.to_string())?).map_err(|e| e.to_string())?;
    let sig_text = String::from_utf8(b64.decode(signature_b64.trim()).map_err(|e| e.to_string())?).map_err(|e| e.to_string())?;
    let key = PublicKey::decode(&key_text).map_err(|e| e.to_string())?;
    let sig = Signature::decode(&sig_text).map_err(|e| e.to_string())?;
    key.verify(data, &sig, true).map_err(|_| "signature doesn't match".to_string())
}

// ---------------------------------------------------------------------------------------------
// Runtime state + the asset overlay
// ---------------------------------------------------------------------------------------------

/// The directory currently served in place of the built-in UI.
static ACTIVE_DIR: RwLock<Option<PathBuf>> = RwLock::new(None);
/// `<app data>/ui`, set at startup.
static BASE_DIR: RwLock<Option<PathBuf>> = RwLock::new(None);
/// The built-in UI's build info.
static EMBEDDED: RwLock<Option<UiBuild>> = RwLock::new(None);

fn read_state(base: &Path) -> UiState {
    std::fs::read(base.join("state.json")).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default()
}

fn write_state(base: &Path, s: &UiState) {
    let _ = std::fs::create_dir_all(base);
    if let Ok(b) = serde_json::to_vec_pretty(s) {
        let _ = std::fs::write(base.join("state.json"), b);
    }
}

fn read_build(dir: &Path) -> Option<UiBuild> {
    std::fs::read(dir.join("ui-build.json")).ok().and_then(|b| serde_json::from_slice(&b).ok())
}

/// Serves an installed UI bundle (when one is active) in front of the UI built into the app.
pub struct OverlayAssets<R: Runtime> {
    inner: Box<dyn Assets<R>>,
}

impl<R: Runtime> OverlayAssets<R> {
    pub fn new(inner: Box<dyn Assets<R>>) -> Self {
        Self { inner }
    }
}

impl<R: Runtime> Assets<R> for OverlayAssets<R> {
    fn setup(&self, app: &App<R>) {
        self.inner.setup(app);
        let embedded = self
            .inner
            .get(&AssetKey::from("/ui-build.json"))
            .and_then(|b| serde_json::from_slice::<UiBuild>(&b).ok());
        *EMBEDDED.write().unwrap_or_else(|e| e.into_inner()) = embedded;
        let Ok(base) = app.path().app_data_dir().map(|d| d.join("ui")) else { return };
        *BASE_DIR.write().unwrap_or_else(|e| e.into_inner()) = Some(base.clone());

        let mut state = read_state(&base);
        let recovered = recover_from_failed_boot(&mut state);
        let dir = state.active.map(|b| base.join(b.to_string()));
        let overlay = dir.as_deref().and_then(read_build);
        if use_overlay(embedded, overlay, &state, native_api()) {
            state.booting = true; // cleared by ui_boot_ok once the UI is up
            *ACTIVE_DIR.write().unwrap_or_else(|e| e.into_inner()) = dir;
            write_state(&base, &state);
        } else if recovered || state.active.is_some() {
            state.active = None;
            write_state(&base, &state);
        }
    }

    fn get(&self, key: &AssetKey) -> Option<Cow<'_, [u8]>> {
        let dir = ACTIVE_DIR.read().ok().and_then(|d| d.clone());
        if let (Some(dir), Some(rel)) = (dir, safe_rel_path(key.as_ref())) {
            if let Ok(bytes) = std::fs::read(dir.join(rel)) {
                return Some(Cow::Owned(bytes));
            }
        }
        self.inner.get(key)
    }

    fn iter(&self) -> Box<AssetsIter<'_>> {
        self.inner.iter()
    }

    fn csp_hashes(&self, html_path: &AssetKey) -> Box<dyn Iterator<Item = CspHash<'_>> + '_> {
        self.inner.csp_hashes(html_path)
    }
}

/// A momentary stand-in used while swapping the context's assets for [`OverlayAssets`].
pub struct NoAssets;

impl<R: Runtime> Assets<R> for NoAssets {
    fn get(&self, _key: &AssetKey) -> Option<Cow<'_, [u8]>> {
        None
    }
    fn iter(&self) -> Box<AssetsIter<'_>> {
        Box::new(std::iter::empty())
    }
    fn csp_hashes(&self, _html_path: &AssetKey) -> Box<dyn Iterator<Item = CspHash<'_>> + '_> {
        Box::new(std::iter::empty())
    }
}

// ---------------------------------------------------------------------------------------------
// Commands
// ---------------------------------------------------------------------------------------------

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UiStatus {
    pub embedded_build: u64,
    pub active_build: Option<u64>,
    pub api: u32,
}

fn active_build() -> Option<u64> {
    ACTIVE_DIR.read().ok().and_then(|d| d.as_deref().and_then(read_build)).map(|b| b.build)
}

fn current_build() -> u64 {
    active_build().unwrap_or_else(|| EMBEDDED.read().ok().and_then(|e| *e).map(|e| e.build).unwrap_or(0))
}

#[tauri::command]
pub fn ui_update_status() -> UiStatus {
    UiStatus {
        embedded_build: EMBEDDED.read().ok().and_then(|e| *e).map(|e| e.build).unwrap_or(0),
        active_build: active_build(),
        api: native_api(),
    }
}

/// The published manifest, if it offers something newer that this app can run.
#[tauri::command]
pub async fn ui_update_check(url: String) -> Result<Option<UiManifest>, String> {
    let m: UiManifest = tauri::async_runtime::spawn_blocking(move || -> Result<UiManifest, String> {
        let resp = reqwest::blocking::Client::new().get(&url).send().map_err(|e| e.to_string())?;
        if !resp.status().is_success() {
            return Err(format!("HTTP {}", resp.status()));
        }
        resp.json::<UiManifest>().map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())??;
    let base = BASE_DIR.read().ok().and_then(|b| b.clone());
    let state = base.as_deref().map(read_state).unwrap_or_default();
    Ok(worth_installing(&m, current_build(), native_api(), &state).then_some(m))
}

/// Download, verify and unpack a UI bundle, and make it the one served. Reload to see it.
#[tauri::command]
pub async fn ui_update_install<R: Runtime>(app: AppHandle<R>, manifest: UiManifest) -> Result<u64, String> {
    let pubkey = app
        .config()
        .plugins
        .0
        .get("updater")
        .and_then(|u| u.get("pubkey"))
        .and_then(|k| k.as_str())
        .ok_or("no update key configured")?
        .to_string();
    let base = BASE_DIR.read().ok().and_then(|b| b.clone()).ok_or("UI updates aren't set up")?;
    let native = native_api();
    if !worth_installing(&manifest, current_build(), native, &read_state(&base)) {
        return Err("nothing newer for this version of FDM".into());
    }
    let build = manifest.build;
    tauri::async_runtime::spawn_blocking(move || -> Result<(), String> {
        let bytes = reqwest::blocking::Client::new()
            .get(&manifest.url)
            .send()
            .and_then(|r| r.error_for_status())
            .and_then(|r| r.bytes())
            .map_err(|e| e.to_string())?;
        verify_signature(&bytes, &manifest.signature, &pubkey)?;

        let tmp = base.join(format!("{build}.part"));
        let _ = std::fs::remove_dir_all(&tmp);
        std::fs::create_dir_all(&tmp).map_err(|e| e.to_string())?;
        let mut zip = zip::ZipArchive::new(std::io::Cursor::new(bytes)).map_err(|e| e.to_string())?;
        for i in 0..zip.len() {
            let mut f = zip.by_index(i).map_err(|e| e.to_string())?;
            let Some(rel) = f.enclosed_name() else { continue };
            let out = tmp.join(rel);
            if f.is_dir() {
                std::fs::create_dir_all(&out).map_err(|e| e.to_string())?;
                continue;
            }
            if let Some(p) = out.parent() {
                std::fs::create_dir_all(p).map_err(|e| e.to_string())?;
            }
            let mut w = std::fs::File::create(&out).map_err(|e| e.to_string())?;
            std::io::copy(&mut f, &mut w).map_err(|e| e.to_string())?;
        }
        let got = read_build(&tmp).ok_or("bundle has no ui-build.json")?;
        if got.build != build || got.api != native || !tmp.join("index.html").exists() {
            let _ = std::fs::remove_dir_all(&tmp);
            return Err("bundle doesn't match its manifest".into());
        }
        let dest = base.join(build.to_string());
        let _ = std::fs::remove_dir_all(&dest);
        std::fs::rename(&tmp, &dest).map_err(|e| e.to_string())?;

        // Switch to it, and drop older bundles.
        let mut state = read_state(&base);
        state.active = Some(build);
        state.booting = true;
        write_state(&base, &state);
        *ACTIVE_DIR.write().unwrap_or_else(|e| e.into_inner()) = Some(dest);
        if let Ok(rd) = std::fs::read_dir(&base) {
            for e in rd.flatten() {
                let name = e.file_name().to_string_lossy().to_string();
                if e.path().is_dir() && name != build.to_string() {
                    let _ = std::fs::remove_dir_all(e.path());
                }
            }
        }
        Ok(())
    })
    .await
    .map_err(|e| e.to_string())??;
    Ok(build)
}

/// The UI started fine - keep using it.
#[tauri::command]
pub fn ui_boot_ok() {
    if let Some(base) = BASE_DIR.read().ok().and_then(|b| b.clone()) {
        let mut s = read_state(&base);
        if s.booting {
            s.booting = false;
            write_state(&base, &s);
        }
    }
}

/// Go back to the UI built into the app.
#[tauri::command]
pub fn ui_update_reset() {
    if let Some(base) = BASE_DIR.read().ok().and_then(|b| b.clone()) {
        let mut s = read_state(&base);
        s.active = None;
        s.booting = false;
        write_state(&base, &s);
    }
    *ACTIVE_DIR.write().unwrap_or_else(|e| e.into_inner()) = None;
}

#[cfg(test)]
mod tests {
    use super::*;

    const PUBKEY: &str = "dW50cnVzdGVkIGNvbW1lbnQ6IG1pbmlzaWduIHB1YmxpYyBrZXk6IDU2NkY2QTQ3MUNGNjEwRjIKUldUeUVQWWNSMnB2Vm9XZC9XaVd5amFOSFh6MldpemZubTFtWjMxTW9TTks3NE5tclhFVGxoVnkK";

    fn b(build: u64, api: u32) -> Option<UiBuild> {
        Some(UiBuild { build, api })
    }

    #[test]
    fn uses_a_newer_matching_bundle_only() {
        let st = UiState { active: Some(20), ..Default::default() };
        assert!(use_overlay(b(10, 1), b(20, 1), &st, 1));
        // older than the UI the app shipped with (a full update since) -> built-in wins
        assert!(!use_overlay(b(30, 1), b(20, 1), &st, 1));
        // built for another native API
        assert!(!use_overlay(b(10, 1), b(20, 2), &st, 1));
        // once marked bad
        let bad = UiState { active: Some(20), bad: vec![20], ..Default::default() };
        assert!(!use_overlay(b(10, 1), b(20, 1), &bad, 1));
        // nothing installed
        assert!(!use_overlay(b(10, 1), None, &UiState::default(), 1));
    }

    #[test]
    fn a_ui_that_never_booted_is_dropped_and_remembered() {
        let mut st = UiState { active: Some(20), booting: true, bad: vec![] };
        assert!(recover_from_failed_boot(&mut st));
        assert_eq!(st, UiState { active: None, booting: false, bad: vec![20] });
        let mut fine = UiState { active: Some(21), booting: false, bad: vec![] };
        assert!(!recover_from_failed_boot(&mut fine));
        assert_eq!(fine.active, Some(21));
    }

    #[test]
    fn only_newer_compatible_https_bundles_are_worth_installing() {
        let m = |build, api, url: &str| UiManifest { build, api, url: url.into(), signature: String::new(), notes: String::new() };
        let st = UiState { bad: vec![50], ..Default::default() };
        assert!(worth_installing(&m(40, 1, "https://x/ui.zip"), 30, 1, &st));
        assert!(!worth_installing(&m(30, 1, "https://x/ui.zip"), 30, 1, &st));
        assert!(!worth_installing(&m(40, 2, "https://x/ui.zip"), 30, 1, &st));
        assert!(!worth_installing(&m(50, 1, "https://x/ui.zip"), 30, 1, &st));
        assert!(!worth_installing(&m(40, 1, "http://x/ui.zip"), 30, 1, &st));
    }

    #[test]
    fn asset_paths_cannot_escape_the_bundle() {
        assert_eq!(safe_rel_path("/index.html"), Some(PathBuf::from("index.html")));
        assert_eq!(safe_rel_path("/assets/app-1.js"), Some(PathBuf::from("assets/app-1.js")));
        assert_eq!(safe_rel_path("/../secret"), None);
        assert_eq!(safe_rel_path("/assets/../../x"), None);
        assert_eq!(safe_rel_path("/"), None);
    }

    #[test]
    fn signature_check_accepts_the_release_key_and_rejects_tampering() {
        let data = include_bytes!("../tests-fixtures/ui-fixture.bin");
        let sig = include_str!("../tests-fixtures/ui-fixture.bin.sig");
        assert!(verify_signature(data, sig, PUBKEY).is_ok());
        assert!(verify_signature(b"something else", sig, PUBKEY).is_err());
    }

    #[test]
    fn native_api_is_read_from_ui_api_json() {
        assert!(native_api() >= 1);
    }
}
