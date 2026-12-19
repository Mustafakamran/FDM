//! Video links (YouTube and the other sites yt-dlp knows).
//!
//! yt-dlp only works out where the video is; FDM then downloads it over HTTP itself, with several
//! connections, pause and resume, and ffmpeg joins picture and sound. Streams that aren't plain files
//! (live playlists, sites that tie the link to a cookie) are left to yt-dlp.
//!
//! The single-file yt-dlp in the app unpacks itself on every start (up to a minute on a Mac), and sites
//! change more often than FDM is released. So FDM keeps its own unpacked copy from yt-dlp's releases,
//! checked against their published SHA-256, and renews it. The one in the app is the spare.

use crate::download::NativeHandles;
use crate::transfer::{download_parts, download_ytdlp, no_window_command, sanitize_component, sidecar_path, Part};
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::atomic::Ordering;
use std::sync::Mutex;
use std::time::{Duration, SystemTime};
use tauri::{AppHandle, Manager};

const RELEASES: &str = "https://github.com/yt-dlp/yt-dlp/releases";
const CHECK_EVERY: Duration = Duration::from_secs(24 * 3600);
/// H.264 and AAC first: they play everywhere, editors included.
pub const FORMAT: &str = "bv*[ext=mp4][vcodec^=avc1]+ba[ext=m4a]/bv*[ext=mp4]+ba/b[ext=mp4]/b";

#[cfg(windows)]
const PACKAGE: (&str, &str) = ("yt-dlp_win.zip", "yt-dlp.exe");
#[cfg(not(windows))]
const PACKAGE: (&str, &str) = ("yt-dlp_macos.zip", "yt-dlp_macos");

/// QuickJS, which yt-dlp runs YouTube's player code with: address, SHA-256.
#[cfg(windows)]
const QJS: (&str, &str) = (
    "https://github.com/quickjs-ng/quickjs/releases/download/v0.18.0/qjs-windows-x86_64.exe",
    "ff03398d74ea6e6bd3a8e58058f7003225abcac229d7d57775b7aaae812a49c7",
);
#[cfg(all(not(windows), target_arch = "aarch64"))]
const QJS: (&str, &str) = (
    "https://github.com/quickjs-ng/quickjs/releases/download/v0.18.0/qjs-darwin-arm64",
    "91fe89916d3b0a6c01c4dc8382a99c3c1fd91ecfc214aa81ca051902bcce590d",
);
#[cfg(all(not(windows), not(target_arch = "aarch64")))]
const QJS: (&str, &str) = (
    "https://github.com/quickjs-ng/quickjs/releases/download/v0.18.0/qjs-darwin-x86_64",
    "fa2c5dc78095daff566b32fab995ced12927875253b84216b91b834af2ef2b74",
);

pub struct Tool {
    pub exe: PathBuf,
    pub qjs: Option<PathBuf>,
}

// ---- FDM's own copy of yt-dlp ----------------------------------------------

fn version_key(v: &str) -> Vec<u32> {
    v.split('.').map(|n| n.parse().unwrap_or(0)).collect()
}

fn is_version(v: &str) -> bool {
    v.split('.').count() >= 3 && v.chars().all(|c| c.is_ascii_digit() || c == '.') && v.split('.').all(|n| !n.is_empty())
}

/// The newest complete copy in `root`, and its version.
fn installed(root: &Path) -> Option<(String, PathBuf)> {
    std::fs::read_dir(root)
        .ok()?
        .flatten()
        .filter_map(|e| Some((e.file_name().into_string().ok()?, e.path().join(PACKAGE.1))))
        .filter(|(v, exe)| is_version(v) && exe.is_file())
        .max_by_key(|(v, _)| version_key(v))
}

/// The SHA-256 a release lists for `file`.
fn listed_sum(sums: &str, file: &str) -> Option<String> {
    sums.lines().find_map(|l| {
        let (sum, name) = l.split_once(char::is_whitespace)?;
        (name.trim().trim_start_matches('*') == file && sum.len() == 64).then(|| sum.to_ascii_lowercase())
    })
}

fn web() -> Result<reqwest::blocking::Client, String> {
    reqwest::blocking::Client::builder()
        .user_agent("FDM")
        .connect_timeout(Duration::from_secs(15))
        .timeout(Duration::from_secs(600))
        .build()
        .map_err(|e| e.to_string())
}

fn fetch(url: &str) -> Result<Vec<u8>, String> {
    let r = web()?.get(url).send().and_then(|r| r.error_for_status()).map_err(|e| e.to_string())?;
    Ok(r.bytes().map_err(|e| e.to_string())?.to_vec())
}

fn check_sum(bytes: &[u8], want: &str) -> Result<(), String> {
    let got: String = Sha256::digest(bytes).iter().map(|b| format!("{b:02x}")).collect();
    if got == want {
        Ok(())
    } else {
        Err("the video tool's download doesn't match its published checksum".into())
    }
}

/// The newest release's version, from where "latest" leads.
fn latest() -> Result<String, String> {
    let r = web()?.head(format!("{RELEASES}/latest")).send().map_err(|e| e.to_string())?;
    let v = r.url().path().rsplit('/').next().unwrap_or("").to_string();
    if is_version(&v) {
        Ok(v)
    } else {
        Err("couldn't find the newest video tool".into())
    }
}

/// Download release `v` into `root`. The folder only gets its name once everything in it is right.
fn install(root: &Path, v: &str) -> Result<PathBuf, String> {
    let io = |e: std::io::Error| e.to_string();
    let sums = String::from_utf8(fetch(&format!("{RELEASES}/download/{v}/SHA2-256SUMS"))?).map_err(|e| e.to_string())?;
    let want = listed_sum(&sums, PACKAGE.0).ok_or("the video tool has no published checksum")?;
    let zip = fetch(&format!("{RELEASES}/download/{v}/{}", PACKAGE.0))?;
    check_sum(&zip, &want)?;
    let new = root.join("new");
    let _ = std::fs::remove_dir_all(&new);
    std::fs::create_dir_all(&new).map_err(io)?;
    zip::ZipArchive::new(std::io::Cursor::new(zip)).and_then(|mut z| z.extract(&new)).map_err(|e| e.to_string())?;
    if !new.join(PACKAGE.1).is_file() {
        return Err("the video tool's download is incomplete".into());
    }
    runnable(&new.join(PACKAGE.1)).map_err(io)?;
    let dir = root.join(v);
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::rename(&new, &dir).map_err(io)?;
    // The first start is slow (the system looks it over): have that behind us.
    let _ = no_window_command(dir.join(PACKAGE.1)).arg("--version").output();
    Ok(dir.join(PACKAGE.1))
}

fn runnable(_p: &Path) -> std::io::Result<()> {
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(_p, std::fs::Permissions::from_mode(0o755))?;
    }
    Ok(())
}

fn qjs(root: &Path) -> Option<PathBuf> {
    let p = root.join(if cfg!(windows) { "qjs-0.18.0.exe" } else { "qjs-0.18.0" });
    if p.is_file() {
        return Some(p);
    }
    let bytes = fetch(QJS.0).ok()?;
    check_sum(&bytes, QJS.1).ok()?;
    let new = p.with_extension("new");
    std::fs::write(&new, bytes).ok()?;
    runnable(&new).ok()?;
    std::fs::rename(&new, &p).ok()?;
    Some(p)
}

static BUSY: Mutex<()> = Mutex::new(());

/// Get the newest release if this isn't it. True when there's a new one.
fn renew(root: &Path) -> Result<bool, String> {
    let _one = BUSY.lock().unwrap_or_else(|e| e.into_inner());
    let have = installed(root).map(|(v, _)| v);
    let v = latest()?;
    let _ = std::fs::write(root.join("checked"), "");
    if have.as_ref().is_some_and(|h| version_key(h) >= version_key(&v)) {
        return Ok(false);
    }
    install(root, &v)?;
    Ok(true)
}

/// Copies that were replaced. Not while one might be running: only at the start of a fresh check.
fn tidy(root: &Path) {
    let Some((newest, _)) = installed(root) else { return };
    for e in std::fs::read_dir(root).into_iter().flatten().flatten() {
        let name = e.file_name().to_string_lossy().into_owned();
        if is_version(&name) && name != newest {
            let _ = std::fs::remove_dir_all(e.path());
        }
    }
}

fn due(root: &Path) -> bool {
    let at = std::fs::metadata(root.join("checked")).and_then(|m| m.modified());
    !at.is_ok_and(|t| SystemTime::now().duration_since(t).is_ok_and(|d| d < CHECK_EVERY))
}

fn root(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app.path().app_local_data_dir().map_err(|e| e.to_string())?.join("video-tool");
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir)
}

/// FDM's copy (fetched the first time), or the one in the app when there's no getting it.
fn tool(app: &AppHandle) -> Result<Tool, String> {
    if let Ok(root) = root(app) {
        if installed(&root).is_none() {
            let _ = renew(&root);
        } else if due(&root) {
            let r = root.clone();
            std::thread::spawn(move || {
                tidy(&r);
                let _ = renew(&r);
            });
        }
        if let Some((_, exe)) = installed(&root) {
            return Ok(Tool { exe, qjs: qjs(&root) });
        }
    }
    Ok(Tool { exe: sidecar_path(app, "yt-dlp")?, qjs: None })
}

// ---- where the video is ----------------------------------------------------

#[derive(Debug, PartialEq)]
pub struct Stream {
    pub url: String,
    pub id: String,
    pub ext: String,
    pub headers: Vec<(String, String)>,
}

#[derive(Debug, PartialEq)]
pub struct Plan {
    pub title: String,
    pub streams: Vec<Stream>,
}

/// What FDM can download itself: every stream a plain file. None leaves it to yt-dlp.
pub fn plan(info: &Value) -> Option<Plan> {
    let text = |v: &Value, k: &str| v[k].as_str().unwrap_or("").to_string();
    let picked: Vec<&Value> = match info["requested_formats"].as_array() {
        Some(a) if !a.is_empty() => a.iter().collect(),
        _ => vec![info],
    };
    if picked.len() > 2 {
        return None;
    }
    let streams = picked
        .into_iter()
        .map(|f| {
            let url = text(f, "url");
            let plain = matches!(f["protocol"].as_str(), Some("https" | "http")) && url.starts_with("http");
            if !plain || f["cookies"].as_str().is_some_and(|c| !c.is_empty()) {
                return None;
            }
            let headers = f["http_headers"]
                .as_object()
                .map(|m| m.iter().filter_map(|(k, v)| Some((k.clone(), v.as_str()?.to_string()))).collect())
                .unwrap_or_default();
            Some(Stream { url, id: text(f, "format_id"), ext: text(f, "ext"), headers })
        })
        .collect::<Option<Vec<_>>>()?;
    let title: String = text(info, "title").chars().take(150).collect();
    let title = sanitize_component(title.trim());
    Some(Plan { title: if title.trim().is_empty() { "Video".into() } else { title }, streams })
}

fn resolve(t: &Tool, url: &str, referrer: Option<&str>, h: &NativeHandles) -> Result<Value, String> {
    let mut cmd = no_window_command(&t.exe);
    cmd.args(["--no-playlist", "--no-warnings", "--socket-timeout", "20", "-J", "-f", FORMAT]);
    if let Some(q) = &t.qjs {
        cmd.arg("--js-runtimes").arg(format!("quickjs:{}", q.display()));
    }
    if let Some(r) = referrer.filter(|r| !r.is_empty()) {
        cmd.args(["--add-header", &format!("Referer: {r}")]);
    }
    let mut child = cmd.arg("--").arg(url).stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped()).spawn().map_err(|e| format!("Couldn't start the video tool: {e}"))?;
    let read = |s: Option<Box<dyn std::io::Read + Send>>| {
        std::thread::spawn(move || {
            let mut b = Vec::new();
            if let Some(mut s) = s {
                let _ = s.read_to_end(&mut b);
            }
            b
        })
    };
    let out = read(child.stdout.take().map(|s| Box::new(s) as _));
    let err = read(child.stderr.take().map(|s| Box::new(s) as _));
    let status = loop {
        if h.cancelled.load(Ordering::SeqCst) {
            let _ = child.kill();
            let _ = child.wait();
            return Err("paused".into());
        }
        match child.try_wait().map_err(|e| e.to_string())? {
            Some(s) => break s,
            None => std::thread::sleep(Duration::from_millis(80)),
        }
    };
    let (out, err) = (out.join().unwrap_or_default(), err.join().unwrap_or_default());
    if !status.success() {
        return Err(reason(&String::from_utf8_lossy(&err)));
    }
    let v: Value = serde_json::from_slice(&out).map_err(|_| "This page's video couldn't be read.".to_string())?;
    if v.is_object() { Ok(v) } else { Err("There's no video on this page.".into()) }
}

/// yt-dlp's own last error, without its prefixes and bug-report advice.
pub fn reason(err: &str) -> String {
    let line = err.lines().rev().find_map(|l| l.trim().strip_prefix("ERROR:")).unwrap_or("").trim();
    let low = line.to_lowercase();
    if low.contains("timed out") || low.contains("too slow") || low.contains("resolve host") || low.contains("getaddrinfo") {
        return "The site didn't answer. Check your connection, then retry.".into();
    }
    if low.contains("unsupported url") {
        return "There's no video FDM can download on this page.".into();
    }
    let line = line.split_once("] ").filter(|_| line.starts_with('[')).map_or(line, |(_, r)| r);
    let line = line.split("; please report").next().unwrap_or(line);
    if line.is_empty() {
        return "This video couldn't be downloaded.".into();
    }
    line.chars().take(240).collect()
}

// ---- download --------------------------------------------------------------

/// A name nothing in `dir` has yet: "Title.mp4", "Title (2).mp4"…
fn free_name(dir: &Path, title: &str, ext: &str) -> PathBuf {
    (1..)
        .map(|n| dir.join(if n == 1 { format!("{title}.{ext}") } else { format!("{title} ({n}).{ext}") }))
        .find(|p| !p.exists())
        .expect("a free name")
}

/// Join the streams into one mp4, without re-encoding.
fn join(ffmpeg: &Path, parts: &[PathBuf], to: &Path) -> Result<(), String> {
    let tmp = to.with_extension("mp4.fdmpart");
    let mut cmd = no_window_command(ffmpeg);
    cmd.args(["-y", "-v", "error", "-nostdin"]);
    for p in parts {
        cmd.arg("-i").arg(p);
    }
    for i in 0..parts.len() {
        cmd.args(["-map", &i.to_string()]);
    }
    let out = cmd.args(["-c", "copy", "-movflags", "+faststart", "-f", "mp4"]).arg(&tmp).output().map_err(|e| e.to_string())?;
    if !out.status.success() {
        let _ = std::fs::remove_file(&tmp);
        return Err(format!("Couldn't join the video and its sound: {}", String::from_utf8_lossy(&out.stderr).lines().last().unwrap_or("")));
    }
    std::fs::rename(&tmp, to).map_err(|e| e.to_string())
}

fn over_http(ffmpeg: &Path, p: &Plan, dir: &Path, connections: usize, h: &NativeHandles) -> Result<(), String> {
    let parts: Vec<Part> = p
        .streams
        .iter()
        .map(|s| Part { url: s.url.clone(), headers: s.headers.clone(), dest: dir.join(format!("{}.f{}.{}", p.title, sanitize_component(&s.id), sanitize_component(&s.ext))) })
        .collect();
    download_parts(&parts, connections, h)?;
    let files: Vec<PathBuf> = parts.into_iter().map(|p| p.dest).collect();
    if let ([one], "mp4") = (files.as_slice(), p.streams[0].ext.as_str()) {
        return std::fs::rename(one, free_name(dir, &p.title, "mp4")).map_err(|e| e.to_string());
    }
    match join(ffmpeg, &files, &free_name(dir, &p.title, "mp4")) {
        Ok(()) => {
            for f in &files {
                let _ = std::fs::remove_file(f);
            }
            Ok(())
        }
        // It doesn't fit an mp4, but it's whole: keep it as it came.
        Err(_) if files.len() == 1 => std::fs::rename(&files[0], free_name(dir, &p.title, &p.streams[0].ext)).map_err(|e| e.to_string()),
        Err(e) => Err(e),
    }
}

pub fn download(app: &AppHandle, url: &str, dir: &Path, referrer: Option<&str>, connections: usize, h: &NativeHandles) -> Result<(), String> {
    std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    let ffmpeg = sidecar_path(app, "ffmpeg")?;
    let mut t = tool(app)?;
    let info = match resolve(&t, url, referrer, h) {
        // The site may have changed: a newer yt-dlp often knows.
        Err(e) if e != "paused" => {
            if !root(app).and_then(|r| renew(&r)).unwrap_or(false) {
                return Err(e);
            }
            t = tool(app)?;
            resolve(&t, url, referrer, h)?
        }
        r => r?,
    };
    if let Some(p) = plan(&info) {
        match over_http(&ffmpeg, &p, dir, connections, h) {
            Err(e) if e != "paused" && !e.starts_with("Couldn't join") => {}
            done => return done,
        }
    }
    download_ytdlp(&t, &ffmpeg, url, dir, referrer, h)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn f(id: &str, ext: &str, protocol: &str) -> Value {
        json!({ "format_id": id, "ext": ext, "protocol": protocol, "url": format!("https://cdn.example/{id}"), "http_headers": { "User-Agent": "UA" } })
    }

    #[test]
    fn picture_and_sound_are_two_plain_files() {
        let p = plan(&json!({ "title": "Vada & Corin: the film", "requested_formats": [f("299", "mp4", "https"), f("140", "m4a", "https")] })).unwrap();
        assert_eq!(p.title, "Vada & Corin_ the film");
        assert_eq!(p.streams.iter().map(|s| s.id.as_str()).collect::<Vec<_>>(), ["299", "140"]);
        assert_eq!(p.streams[0].headers, [("User-Agent".to_string(), "UA".to_string())]);
    }

    #[test]
    fn one_file_with_both_is_fine_too() {
        let mut v = f("0", "mp4", "https");
        v["title"] = json!("Clip");
        assert_eq!(plan(&v).unwrap().streams.len(), 1);
    }

    #[test]
    fn playlists_and_cookie_links_are_left_to_ytdlp() {
        assert!(plan(&json!({ "title": "x", "requested_formats": [f("1", "mp4", "m3u8_native"), f("2", "m4a", "https")] })).is_none());
        let mut v = f("0", "mp4", "https");
        v["cookies"] = json!("a=b; Domain=.example");
        assert!(plan(&v).is_none());
    }

    #[test]
    fn versions_compare_by_date_not_by_text() {
        assert!(version_key("2026.12.2") < version_key("2026.12.12"));
        assert!(version_key("2026.12.12") < version_key("2026.12.12.1"));
        assert!(is_version("2026.12.12") && !is_version("latest") && !is_version("new") && !is_version(".."));
    }

    #[test]
    fn the_newest_complete_copy_is_used() {
        let t = tempfile::tempdir().unwrap();
        for (v, whole) in [("2026.06.09", true), ("2026.12.12", true), ("2027.01.01", false), ("new", true)] {
            std::fs::create_dir_all(t.path().join(v)).unwrap();
            if whole {
                std::fs::write(t.path().join(v).join(PACKAGE.1), "x").unwrap();
            }
        }
        assert_eq!(installed(t.path()).unwrap().0, "2026.12.12");
    }

    #[test]
    fn checksums() {
        let sums = format!("{}  yt-dlp\n{}  yt-dlp_macos.zip\n", "a".repeat(64), "B".repeat(64));
        assert_eq!(listed_sum(&sums, "yt-dlp_macos.zip"), Some("b".repeat(64)));
        assert_eq!(listed_sum(&sums, "yt-dlp_mac"), None);
        assert!(check_sum(b"abc", "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad").is_ok());
        assert!(check_sum(b"abd", "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad").is_err());
    }

    #[test]
    fn errors_read_like_sentences() {
        assert_eq!(reason("WARNING: x\nERROR: [youtube] abc: Private video; please report this issue on"), "abc: Private video");
        assert_eq!(reason("ERROR: [vimeo] 1: Operation too slow."), "The site didn't answer. Check your connection, then retry.");
        assert_eq!(reason(""), "This video couldn't be downloaded.");
    }

    #[test]
    fn a_second_video_of_the_same_name_keeps_the_first() {
        let t = tempfile::tempdir().unwrap();
        std::fs::write(t.path().join("Film.mp4"), "").unwrap();
        assert!(free_name(t.path(), "Film", "mp4").ends_with("Film (2).mp4"));
    }

    /// The whole way, on the real thing: `FDM_LIVE=<folder> cargo test live_video -- --ignored --nocapture`
    #[test]
    #[ignore]
    fn live_video() {
        let dir = PathBuf::from(std::env::var("FDM_LIVE").expect("FDM_LIVE"));
        let root = dir.join("tool");
        std::fs::create_dir_all(&root).unwrap();
        let at = std::time::Instant::now();
        if installed(&root).is_none() {
            assert!(renew(&root).unwrap());
        }
        println!("tool ready after {:?}", at.elapsed());
        let t = Tool { exe: installed(&root).unwrap().1, qjs: qjs(&root) };
        assert!(t.qjs.is_some());
        let h = crate::download::NativeJobsState::default().create("ytdlp", "x", "x", 0);
        let at = std::time::Instant::now();
        let info = resolve(&t, "https://www.youtube.com/watch?v=aqz-KE-bpKQ", None, &h).unwrap();
        println!("found after {:?}", at.elapsed());
        let p = plan(&info).unwrap();
        let at = std::time::Instant::now();
        let ffmpeg = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("binaries/ffmpeg-aarch64-apple-darwin");
        over_http(&ffmpeg, &p, &dir, 4, &h).unwrap();
        println!("{} bytes in {:?}", h.transferred.load(Ordering::SeqCst), at.elapsed());
    }
}
