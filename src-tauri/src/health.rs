//! UI health: frontend error log, developer tools, and a watchdog that reloads
//! the webview when its renderer has died.
//!
//! Why: on Windows the WebView2 renderer process can crash (GPU driver reset,
//! memory pressure, sleep/resume) and the window is left showing a blank white
//! page with nothing to click - the user can't even open devtools. The frontend
//! sends a heartbeat every few seconds; if the window is in front and focused
//! and the heartbeat stops, the renderer is gone, so we reload it.

use std::fs::OpenOptions;
use std::io::Write;
use std::path::PathBuf;
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use tauri::{AppHandle, Manager};

/// Last heartbeat from the frontend (ms since epoch; 0 = never).
#[derive(Default)]
pub struct Heartbeat(pub AtomicU64);
/// When the main window last gained focus (ms; 0 = not focused).
#[derive(Default)]
pub struct FocusedSince(pub AtomicU64);

/// Without a beat for this long while the window is focused, the renderer is dead.
const STALE_MS: u64 = 30_000;
/// Never reload more often than this (a page that dies on load must not loop hot).
const MIN_RELOAD_GAP_MS: u64 = 120_000;
const MAX_LOG_BYTES: u64 = 1_000_000;

pub fn now_ms() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0)
}

fn log_path(app: &AppHandle) -> Option<PathBuf> {
    let dir = app.path().app_log_dir().ok()?;
    std::fs::create_dir_all(&dir).ok()?;
    Some(dir.join("ui.log"))
}

/// Append one line to `ui.log` in the app log folder (rotated at ~1 MB).
pub fn append_log(app: &AppHandle, line: &str) {
    let Some(path) = log_path(app) else { return };
    if std::fs::metadata(&path).map(|m| m.len() > MAX_LOG_BYTES).unwrap_or(false) {
        let _ = std::fs::rename(&path, path.with_extension("old.log"));
    }
    if let Ok(mut f) = OpenOptions::new().create(true).append(true).open(&path) {
        let _ = writeln!(f, "[{}] {}", now_ms(), line.replace('\n', "\n    "));
    }
}

#[tauri::command]
pub fn ui_heartbeat(state: tauri::State<Heartbeat>) {
    state.0.store(now_ms(), Ordering::SeqCst);
}

/// Frontend errors (uncaught exceptions, rejected promises, React crashes) go
/// to a file so a "the app went blank" report can be diagnosed afterwards.
#[tauri::command]
pub fn log_ui_error(app: AppHandle, message: String) {
    let msg: String = message.chars().take(8_000).collect();
    append_log(&app, &msg);
}

/// The folder holding `ui.log` (Settings → Advanced reveals it).
#[tauri::command]
pub fn ui_log_dir(app: AppHandle) -> Result<String, String> {
    let dir = app.path().app_log_dir().map_err(|e| e.to_string())?;
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir.to_string_lossy().into_owned())
}

/// Toggle the web inspector - development builds only (released apps don't include it).
#[tauri::command]
pub fn open_devtools(window: tauri::WebviewWindow) -> Result<(), String> {
    #[cfg(debug_assertions)]
    {
        if window.is_devtools_open() {
            window.close_devtools();
        } else {
            window.open_devtools();
        }
        Ok(())
    }
    #[cfg(not(debug_assertions))]
    {
        let _ = window;
        Err("The inspector is only available in development builds.".into())
    }
}

/// Reload the main window's page (tray "Reload window", and the watchdog).
pub fn reload_main(app: &AppHandle, why: &str) {
    append_log(app, &format!("reloading window: {why}"));
    if let Some(win) = app.get_webview_window("main") {
        let _ = win.reload();
    }
}

/// Record focus changes from the window event handler.
pub fn on_focus(app: &AppHandle, focused: bool) {
    app.state::<FocusedSince>().0.store(if focused { now_ms() } else { 0 }, Ordering::SeqCst);
}

/// Start the renderer watchdog. Only acts while the window is visible AND
/// focused for a while - a hidden/background webview may legitimately have its
/// timers throttled, but a focused one that hasn't beaten in 30s is dead.
pub fn start_watchdog(app: &AppHandle) {
    let app = app.clone();
    std::thread::spawn(move || {
        let mut last_reload = 0u64;
        loop {
            std::thread::sleep(Duration::from_secs(5));
            let now = now_ms();
            let beat = app.state::<Heartbeat>().0.load(Ordering::SeqCst);
            let focused = app.state::<FocusedSince>().0.load(Ordering::SeqCst);
            if beat == 0 || focused == 0 {
                continue; // never booted yet / not in front
            }
            if now.saturating_sub(focused) < STALE_MS || now.saturating_sub(beat) < STALE_MS {
                continue;
            }
            if now.saturating_sub(last_reload) < MIN_RELOAD_GAP_MS {
                continue;
            }
            let Some(win) = app.get_webview_window("main") else { continue };
            if !win.is_visible().unwrap_or(false) || win.is_minimized().unwrap_or(false) {
                continue;
            }
            last_reload = now;
            reload_main(&app, &format!("no UI heartbeat for {}s while focused", (now - beat) / 1000));
            // Give the fresh page time to boot before judging it again.
            app.state::<Heartbeat>().0.store(now, Ordering::SeqCst);
        }
    });
}
