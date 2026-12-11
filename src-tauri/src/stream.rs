//! Local loopback streaming proxy for the in-app review player.
//!
//! Browser `<video>` can't authenticate to Drive/Dropbox, so a tiny loopback
//! HTTP server sits in front and forwards HTTP **Range** requests to the right
//! provider with the right token:
//!   - Drive / Drive-link → `files/{id}?alt=media` (+ Range),
//!   - Dropbox            → `files/download` (+ Range),
//!   - Dropbox-link       → `sharing/get_shared_link_file` (+ Range).
//!
//! Each response is capped to one CHUNK so memory stays bounded and the player
//! pulls the file progressively as the user scrubs — nothing is fully downloaded.
//! The URL carries a per-session secret so only this app's webview can use it.

use crate::provider;
use crate::rclone::config::{pick_free_port, random_secret};
use crate::rclone::supervisor::{RcConnection, RcloneState};
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use base64::Engine;
use std::collections::HashMap;
use std::fs::File;
use std::io::{Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Manager};
use tiny_http::{Header, Response, Server};

/// Bytes per range response. The player asks for more as it plays. Larger chunks
/// mean fewer round-trips for a big clip (a 10 GB file is ~1300 chunks at 8 MiB
/// vs ~2600 at 4 MiB) while keeping per-request memory bounded.
const CHUNK: u64 = 8 * 1024 * 1024;

/// Provider access tokens live ~3600s; reuse a cached one for this long before
/// refreshing (comfortably under the real lifetime).
const TOKEN_TTL: Duration = Duration::from_secs(3000);

/// Holds the proxy's base URL (http://127.0.0.1:port/secret) for the frontend,
/// plus the shared HTTP client + token cache that make streaming fast.
pub struct StreamState {
    pub base: Mutex<Option<String>>,
    /// ONE keep-alive HTTP client, built once and reused for every range fetch,
    /// so each 8 MiB chunk reuses the connection pool instead of paying a fresh
    /// TCP + TLS handshake per request (`Client::new()` per chunk was a major
    /// cause of the crawling playback throughput).
    client: reqwest::blocking::Client,
    /// Cached provider access token per token-owning account, with when it was
    /// fetched. Streaming a large clip pulls hundreds/thousands of chunks; the
    /// old code did a FULL OAuth refresh (config/dump + token POST) on EVERY
    /// chunk, which Google then throttled — throttling throughput to ~KB/s. With
    /// the cache the token is fetched roughly once per hour, not per chunk.
    token_cache: Mutex<HashMap<String, (String, Instant)>>,
}

impl Default for StreamState {
    fn default() -> Self {
        StreamState {
            base: Mutex::new(None),
            client: reqwest::blocking::Client::builder()
                .pool_max_idle_per_host(8)
                .build()
                .unwrap_or_default(),
            token_cache: Mutex::new(HashMap::new()),
        }
    }
}

/// Get a provider access token for `token_acct`, reusing a cached one while it's
/// still fresh. `force_refresh` bypasses the cache (used to recover from a 401).
fn cached_token(
    state: &StreamState,
    conn: &RcConnection,
    kind: provider::Kind,
    token_acct: &str,
    force_refresh: bool,
) -> Result<String, String> {
    if !force_refresh {
        if let Some((tok, at)) = state
            .token_cache
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .get(token_acct)
        {
            if at.elapsed() < TOKEN_TTL {
                return Ok(tok.clone());
            }
        }
    }
    let tok = provider::fetch_token(conn, kind, token_acct)?;
    if !tok.is_empty() {
        state
            .token_cache
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .insert(token_acct.to_string(), (tok.clone(), Instant::now()));
    }
    Ok(tok)
}

/// The streaming proxy base URL (frontend appends `/media?...`).
#[tauri::command]
pub fn stream_base(state: tauri::State<StreamState>) -> Result<String, String> {
    state
        .base
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .clone()
        .ok_or_else(|| "stream server not started".to_string())
}

/// Parse a `Range` header value (`bytes=START-END` / `bytes=START-`). Missing or
/// malformed → (0, None).
fn parse_range(h: Option<&str>) -> (u64, Option<u64>) {
    let v = match h {
        Some(v) => v.trim(),
        None => return (0, None),
    };
    let v = v.strip_prefix("bytes=").unwrap_or(v);
    let mut parts = v.splitn(2, '-');
    let start = parts.next().and_then(|s| s.trim().parse::<u64>().ok()).unwrap_or(0);
    let end = parts.next().and_then(|s| {
        let s = s.trim();
        if s.is_empty() {
            None
        } else {
            s.parse::<u64>().ok()
        }
    });
    (start, end)
}

/// The export format for a Google Doc/Sheet/Slide that rclone listed with this extension.
fn export_mime(ext: &str) -> Option<&'static str> {
    Some(match ext.to_ascii_lowercase().as_str() {
        "docx" => "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        "xlsx" => "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "pptx" => "application/vnd.openxmlformats-officedocument.presentationml.presentation",
        "odt" => "application/vnd.oasis.opendocument.text",
        "ods" => "application/vnd.oasis.opendocument.spreadsheet",
        "pdf" => "application/pdf",
        "csv" => "text/csv",
        "txt" => "text/plain",
        "html" => "text/html",
        "svg" => "image/svg+xml",
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        _ => return None,
    })
}

/// Export a Google-native file (Docs/Sheets/Slides/Drawings) through the Drive API.
fn export_google_file(app: &AppHandle, acct: &str, fid: &str, mime: &str) -> Result<Vec<u8>, String> {
    let conn = app
        .state::<RcloneState>()
        .connection
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .clone()
        .ok_or_else(|| "rclone not started".to_string())?;
    let state = app.state::<StreamState>();
    let (token_acct, _) = provider::token_account(app, acct);
    // The mime types are plain ASCII with '/', '.', '+' and '-' - only '+' needs escaping.
    let url = format!("https://www.googleapis.com/drive/v3/files/{fid}/export?mimeType={}", mime.replace('+', "%2B"));
    let mut force = false;
    loop {
        let token = cached_token(&state, &conn, provider::Kind::Drive, &token_acct, force)?;
        let resp = state
            .client
            .get(&url)
            .bearer_auth(&token)
            .send()
            .map_err(|e| e.to_string())?;
        let status = resp.status();
        if status.as_u16() == 401 && !force {
            force = true;
            continue;
        }
        if !status.is_success() {
            let body = resp.text().unwrap_or_default();
            return Err(format!("Google couldn't convert this file ({status}): {}", body.chars().take(200).collect::<String>()));
        }
        return resp.bytes().map(|b| b.to_vec()).map_err(|e| e.to_string());
    }
}

fn mime_for_ext(ext: &str) -> &'static str {
    match ext.to_ascii_lowercase().as_str() {
        "mp4" | "m4v" => "video/mp4",
        "mov" => "video/quicktime",
        "webm" => "video/webm",
        "ogv" | "ogg" => "video/ogg",
        "mkv" => "video/x-matroska",
        "jpg" | "jpeg" => "image/jpeg",
        "png" => "image/png",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "bmp" => "image/bmp",
        "svg" => "image/svg+xml",
        "heic" | "heif" => "image/heic",
        _ => "application/octet-stream",
    }
}

/// If `dest_root` already has a file at the sanitized location a download of
/// `rel_path` would have landed at (the exact same sanitization the
/// downloader uses — see `transfer::safe_join`), return its path. Lets an
/// already-downloaded file play/preview straight from disk: instant, and
/// works with no internet connection at all (this loopback server only ever
/// binds 127.0.0.1, so serving local bytes through it needs no network).
fn local_file_for(dest_root: &str, rel_path: &str) -> Option<PathBuf> {
    if dest_root.is_empty() {
        return None;
    }
    let p = crate::transfer::safe_join(Path::new(dest_root), rel_path);
    p.is_file().then_some(p)
}

// ---- Which local folders the media server may read -------------------------------------------
//
// The server serves local copies of files FDM downloaded. A request names the folder (`dest=`),
// so without a check anyone holding the URL could read any file on the computer. Only folders FDM
// has downloaded into are allowed (remembered across restarts), and the file's real location -
// symlinks resolved - must sit inside one of them.

fn roots_file(app: &AppHandle) -> Option<PathBuf> {
    app.path().app_data_dir().ok().map(|d| d.join("media-roots.json"))
}

fn roots(app: &AppHandle) -> &'static std::sync::Mutex<Vec<PathBuf>> {
    static ROOTS: std::sync::OnceLock<std::sync::Mutex<Vec<PathBuf>>> = std::sync::OnceLock::new();
    ROOTS.get_or_init(|| {
        let list: Vec<PathBuf> = roots_file(app)
            .and_then(|f| std::fs::read_to_string(f).ok())
            .and_then(|s| serde_json::from_str::<Vec<String>>(&s).ok())
            .unwrap_or_default()
            .into_iter()
            .map(PathBuf::from)
            .collect();
        std::sync::Mutex::new(list)
    })
}

/// A download is starting into `dest`: its files may be previewed from disk.
pub fn allow_media_root(app: &AppHandle, dest: &str) {
    if dest.trim().is_empty() {
        return;
    }
    let _ = std::fs::create_dir_all(dest); // the download is about to create it anyway
    let Ok(canon) = std::fs::canonicalize(dest) else { return };
    let mut list = roots(app).lock().unwrap_or_else(|e| e.into_inner());
    if list.iter().any(|r| canon.starts_with(r)) {
        return;
    }
    list.retain(|r| !r.starts_with(&canon));
    list.push(canon);
    if let Some(f) = roots_file(app) {
        let strs: Vec<String> = list.iter().map(|p| p.to_string_lossy().into_owned()).collect();
        if let Some(dir) = f.parent() {
            let _ = std::fs::create_dir_all(dir);
        }
        let _ = std::fs::write(f, serde_json::to_string(&strs).unwrap_or_default());
    }
}

/// `file` (already resolved under some folder) is inside a folder FDM downloaded into.
pub fn media_path_allowed(app: &AppHandle, file: &Path) -> bool {
    let Ok(real) = std::fs::canonicalize(file) else { return false };
    let list = roots(app).lock().unwrap_or_else(|e| e.into_inner());
    path_within(&real, &list)
}

fn path_within(real: &Path, roots: &[PathBuf]) -> bool {
    roots.iter().any(|r| real.starts_with(r))
}

// ---- Local files picked for review ------------------------------------------------------------
//
// Opening one of your own renders (File > Open, or dragging it in) allows that one file - its real
// path, symlinks resolved - for this session. Nothing else on the computer becomes readable.

fn local_files() -> &'static std::sync::Mutex<std::collections::HashSet<PathBuf>> {
    static FILES: std::sync::OnceLock<std::sync::Mutex<std::collections::HashSet<PathBuf>>> = std::sync::OnceLock::new();
    FILES.get_or_init(|| std::sync::Mutex::new(std::collections::HashSet::new()))
}

/// Size and last-modified time of a local file opened for review.
#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalMedia {
    pub size: u64,
    /// Seconds since the epoch, 0 when unknown.
    pub modified: u64,
}

/// Allow `path` (an absolute path to an existing file the user picked) to be read by the media
/// server, and report its size and date.
pub(crate) fn allow_local_file(path: &str) -> Result<LocalMedia, String> {
    let p = Path::new(path);
    if !p.is_absolute() {
        return Err("Pick a file on this computer.".into());
    }
    let real = std::fs::canonicalize(p).map_err(|_| "That file doesn't exist any more.".to_string())?;
    let meta = std::fs::metadata(&real).map_err(|e| e.to_string())?;
    if !meta.is_file() {
        return Err("That's a folder - pick a file.".into());
    }
    let modified = meta
        .modified()
        .ok()
        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
        .map(|d| d.as_secs())
        .unwrap_or(0);
    local_files().lock().unwrap_or_else(|e| e.into_inner()).insert(real);
    Ok(LocalMedia { size: meta.len(), modified })
}

/// The file at `path` was allowed by [`allow_local_file`] (compared by its real path).
fn local_file_allowed(path: &Path) -> Option<PathBuf> {
    let real = std::fs::canonicalize(path).ok()?;
    local_files().lock().unwrap_or_else(|e| e.into_inner()).contains(&real).then_some(real)
}

#[tauri::command]
pub fn allow_local_media(path: String) -> Result<LocalMedia, String> {
    allow_local_file(&path)
}

/// Read the inclusive byte range [start, end] from a local file.
fn read_local_range(path: &Path, start: u64, end: u64) -> Result<Vec<u8>, String> {
    let mut f = File::open(path).map_err(|e| e.to_string())?;
    f.seek(SeekFrom::Start(start)).map_err(|e| e.to_string())?;
    let len = (end - start + 1) as usize;
    let mut buf = vec![0u8; len];
    f.read_exact(&mut buf).map_err(|e| e.to_string())?;
    Ok(buf)
}

fn parse_query(q: &str) -> HashMap<String, String> {
    let mut m = HashMap::new();
    for pair in q.split('&') {
        if let Some((k, v)) = pair.split_once('=') {
            m.insert(k.to_string(), v.to_string());
        }
    }
    m
}

fn header(k: &str, v: &str) -> Header {
    Header::from_bytes(k.as_bytes(), v.as_bytes()).expect("valid header")
}

/// Parallel sub-connections used to pull ONE range response. The single-connection
/// stream proxy topped out well below a Drive/Dropbox account's real throughput,
/// so a high-bitrate clip couldn't stream in real time even though the (parallel)
/// downloader saturates the link. Splitting each chunk across several concurrent
/// range requests — exactly how transfer.rs downloads — closes that gap. Kept at
/// the downloader's default so it's no more likely to hit a provider rate limit.
const STREAM_CONNECTIONS: u64 = 4;
/// Below this, a chunk is fetched on one connection (parallelism isn't worth the
/// thread + extra-request overhead for tiny ranges, e.g. the player's probe reads).
const SUBRANGE_MIN: u64 = 1024 * 1024;

/// Per-fetch failure. `auth` marks a 401 (a stale/revoked token → refresh + retry);
/// everything else is transient (rate limit, network, short read) and triggers the
/// single-connection fallback rather than a token refresh.
struct FetchErr {
    auth: bool,
    msg: String,
}

/// One range request on one connection. `exact`: require the response to contain
/// EXACTLY `end-start+1` bytes. Parallel sub-ranges MUST be exact — a short read
/// would misalign the concatenation into corrupt data (the cause of the ffmpeg
/// "partial file / invalid data" decode failures) — so a wrong length is rejected
/// and the caller falls back to a single contiguous fetch. The contiguous fallback
/// passes `exact=false`: one connection is inherently in-order, so a short read is
/// harmless (the response just carries fewer bytes and Content-Range is set from
/// the actual length by build_response).
#[allow(clippy::too_many_arguments)]
fn fetch_one(
    client: &reqwest::blocking::Client,
    token: &str,
    kind: provider::Kind,
    fid: &str,
    path: &str,
    link: &str,
    start: u64,
    end: u64,
    exact: bool,
) -> Result<Vec<u8>, FetchErr> {
    let resp = provider::send_range(client, token, kind, fid, path, link, start, end, false)
        .map_err(|e| FetchErr { auth: false, msg: e.to_string() })?;
    let status = resp.status();
    // Only a 401 means the token is bad; 403/429 are rate limits (retrying with a
    // fresh token wouldn't help), 5xx/network are transient — all fall back.
    if status.as_u16() == 401 {
        return Err(FetchErr { auth: true, msg: format!("401 {}", resp.text().unwrap_or_default()) });
    }
    if !status.is_success() {
        return Err(FetchErr { auth: false, msg: format!("range fetch {status}: {}", resp.text().unwrap_or_default()) });
    }
    let data = resp.bytes().map_err(|e| FetchErr { auth: false, msg: e.to_string() })?.to_vec();
    if exact {
        let want = (end - start + 1) as usize;
        if data.len() != want {
            return Err(FetchErr { auth: false, msg: format!("short range: got {} want {}", data.len(), want) });
        }
    }
    Ok(data)
}

/// Fetch [start, end] across up to STREAM_CONNECTIONS concurrent exact sub-ranges,
/// concatenated in order. Any sub-range that isn't exactly its requested length
/// fails the whole fetch (so the caller can fall back), guaranteeing the assembled
/// bytes are never misaligned.
#[allow(clippy::too_many_arguments)]
fn fetch_parallel(
    client: &reqwest::blocking::Client,
    token: &str,
    kind: provider::Kind,
    fid: &str,
    path: &str,
    link: &str,
    start: u64,
    end: u64,
) -> Result<Vec<u8>, FetchErr> {
    let total = end - start + 1;
    if total <= SUBRANGE_MIN || STREAM_CONNECTIONS <= 1 {
        return fetch_one(client, token, kind, fid, path, link, start, end, true);
    }
    let sub = total.div_ceil(STREAM_CONNECTIONS);
    let mut handles = Vec::new();
    let mut i = 0u64;
    while start + i * sub <= end {
        let s = start + i * sub;
        let e = (s + sub - 1).min(end);
        let (client, token, fid, path, link) =
            (client.clone(), token.to_string(), fid.to_string(), path.to_string(), link.to_string());
        handles.push(std::thread::spawn(move || fetch_one(&client, &token, kind, &fid, &path, &link, s, e, true)));
        i += 1;
    }
    let mut out = Vec::with_capacity(total as usize);
    for h in handles {
        let part = h.join().map_err(|_| FetchErr { auth: false, msg: "sub-fetch thread panicked".into() })??;
        out.extend_from_slice(&part);
    }
    Ok(out)
}

/// Fetch byte range [start, end] (inclusive) for a file from its provider.
///
/// Strategy: try the fast parallel path first; if the token is stale (401),
/// refresh once and retry; on any OTHER failure (rate limit, transient network,
/// or a non-exact sub-range) fall back to a single contiguous connection, which
/// can't corrupt data and is far less likely to trip a provider rate limit. The
/// returned length may be shorter than requested — build_response sets the
/// Content-Range from the ACTUAL length so the HTTP response is always
/// self-consistent (no truncated-read errors on the client).
#[allow(clippy::too_many_arguments)]
fn fetch_range(
    app: &AppHandle,
    conn: &RcConnection,
    state: &StreamState,
    acct: &str,
    fid: &str,
    path: &str,
    start: u64,
    end: u64,
) -> Result<Vec<u8>, String> {
    let kind = provider::kind_of(acct);
    let (token_acct, link) = provider::token_account(app, acct);

    // Fast path: parallel, with one token refresh on a 401.
    let mut force = false;
    loop {
        let token = cached_token(state, conn, kind, &token_acct, force)?;
        match fetch_parallel(&state.client, &token, kind, fid, path, &link, start, end) {
            Ok(data) => return Ok(data),
            Err(e) if e.auth && !force && !token.is_empty() => {
                force = true;
                continue;
            }
            Err(_) => break, // fall through to the single-connection fallback
        }
    }

    // Robust fallback: one contiguous connection (accepts a short read).
    let mut force = false;
    loop {
        let token = cached_token(state, conn, kind, &token_acct, force)?;
        match fetch_one(&state.client, &token, kind, fid, path, &link, start, end, false) {
            Ok(data) => return Ok(data),
            Err(e) if e.auth && !force && !token.is_empty() => {
                force = true;
                continue;
            }
            Err(e) => return Err(e.msg),
        }
    }
}

/// Resolve a request into (data, start, end, total, content-type).
fn build_response(
    app: &AppHandle,
    secret: &str,
    url: &str,
    range_hdr: Option<&str>,
) -> Result<(Vec<u8>, u64, u64, u64, &'static str), String> {
    let prefix = format!("/{secret}/media?");
    let q = url.strip_prefix(&prefix).ok_or_else(|| "bad request path".to_string())?;
    let params = parse_query(q);

    let acct = params.get("acct").ok_or_else(|| "missing acct".to_string())?;
    let fid = params.get("fid").map(|s| s.as_str()).unwrap_or("");
    let ext = params.get("ext").map(|s| s.as_str()).unwrap_or("");
    let size: u64 = params
        .get("size")
        .and_then(|s| s.parse().ok())
        .ok_or_else(|| "missing size".to_string())?;
    // Google Docs / Sheets / Slides list as 0 bytes (rclone names them .docx/.xlsx/...): they
    // have no file to fetch, so ask Drive to export one in that format instead.
    if size == 0 {
        if let (provider::Kind::Drive, Some(mime)) = (provider::kind_of(acct), export_mime(ext)) {
            let fid = fid.split('\t').next().unwrap_or("").trim();
            if !fid.is_empty() {
                let data = export_google_file(app, acct, fid, mime)?;
                let total = data.len() as u64;
                if total == 0 {
                    return Err("empty export".into());
                }
                return Ok((data, 0, total - 1, total, mime));
            }
        }
        return Err("zero size".into());
    }
    // A local file opened for review: read it straight from disk, if it was allowed.
    if let Some(b64) = params.get("local").filter(|b| !b.is_empty()) {
        let raw = String::from_utf8(URL_SAFE_NO_PAD.decode(b64).map_err(|e| e.to_string())?).map_err(|e| e.to_string())?;
        let real = local_file_allowed(Path::new(&raw)).ok_or_else(|| "this file wasn't opened for review".to_string())?;
        let (start, end_opt) = parse_range(range_hdr);
        let start = start.min(size - 1);
        let end = end_opt.unwrap_or(u64::MAX).min(size - 1).min(start + CHUNK - 1).max(start);
        let data = read_local_range(&real, start, end)?;
        return Ok((data, start, end, size, mime_for_ext(ext)));
    }
    let path_b64 = params.get("path").ok_or_else(|| "missing path".to_string())?;
    let path = String::from_utf8(URL_SAFE_NO_PAD.decode(path_b64).map_err(|e| e.to_string())?)
        .map_err(|e| e.to_string())?;
    // Optional: the destination folder this exact item was already downloaded
    // to, if the frontend found a matching completed job in history. Present
    // → try local disk first (instant, works offline); absent or no match on
    // disk → fall through to the cloud fetch below, unchanged.
    let dest_root = match params.get("dest") {
        Some(b64) if !b64.is_empty() => {
            String::from_utf8(URL_SAFE_NO_PAD.decode(b64).map_err(|e| e.to_string())?)
                .map_err(|e| e.to_string())?
        }
        _ => String::new(),
    };

    let (start, end_opt) = parse_range(range_hdr);
    let start = start.min(size - 1);
    let end = end_opt
        .unwrap_or(u64::MAX)
        .min(size - 1)
        .min(start + CHUNK - 1)
        .max(start);

    if let Some(local_path) = local_file_for(&dest_root, &path).filter(|p| media_path_allowed(app, p)) {
        let data = read_local_range(&local_path, start, end)?;
        return Ok((data, start, end, size, mime_for_ext(ext)));
    }

    let conn = app
        .state::<RcloneState>()
        .connection
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .clone()
        .ok_or_else(|| "rclone not started".to_string())?;
    let state = app.state::<StreamState>();
    let data = fetch_range(app, &conn, &state, acct, fid, &path, start, end)?;
    if data.is_empty() {
        return Err("empty range response".into());
    }
    // Set the response's end from the ACTUAL bytes returned, not the requested
    // end. The fetch may return fewer bytes (a fallback short read); reporting the
    // real length keeps Content-Range == Content-Length so the client (the player
    // AND ffmpeg) never sees a truncated response — it just requests the next
    // range from where this one ended.
    let end = start + data.len() as u64 - 1;
    Ok((data, start, end, size, mime_for_ext(ext)))
}

/// Serve an HLS request (`/{secret}/hls/<path>?<query>`). On any error the response
/// is a 500 so hls.js can retry/drop a level — and the frontend can fall back to
/// direct `/media` if the whole HLS path is unavailable.
fn serve_hls(app: &AppHandle, base: &str, secret: &str, url: &str, req: tiny_http::Request) {
    let prefix = format!("/{secret}/hls/");
    let rest = match url.strip_prefix(&prefix) {
        Some(r) => r,
        None => {
            let _ = req.respond(
                Response::from_string("bad hls path")
                    .with_status_code(404)
                    .with_header(header("Access-Control-Allow-Origin", "*")),
            );
            return;
        }
    };
    let (path, query) = rest.split_once('?').unwrap_or((rest, ""));

    match crate::hls::handle(app, path, query, base) {
        Ok(crate::hls::HlsResponse::Playlist(text)) => {
            let _ = req.respond(
                Response::from_string(text)
                    .with_status_code(200)
                    .with_header(header("Content-Type", "application/vnd.apple.mpegurl"))
                    .with_header(header("Access-Control-Allow-Origin", "*")),
            );
        }
        Ok(crate::hls::HlsResponse::Segment(bytes)) => {
            let _ = req.respond(
                Response::from_data(bytes)
                    .with_status_code(200)
                    .with_header(header("Content-Type", "video/mp2t"))
                    .with_header(header("Access-Control-Allow-Origin", "*")),
            );
        }
        Err(e) => {
            let _ = req.respond(
                Response::from_string(e)
                    .with_status_code(500)
                    .with_header(header("Access-Control-Allow-Origin", "*")),
            );
        }
    }
}

/// Relay Dropbox's ready-made stream (`/{secret}/dbx?u=<base64url upstream>`): fetch the
/// playlist or segment from Dropbox's preview CDN, pointing playlist URIs back at this relay.
/// See `dropbox_player`. Only `*.previews.dropboxusercontent.com` is ever fetched.
fn serve_dbx(app: &AppHandle, base: &str, url: &str, req: tiny_http::Request) {
    let fail = |req: tiny_http::Request, code: u16, msg: String| {
        let _ = req.respond(
            Response::from_string(msg)
                .with_status_code(code)
                .with_header(header("Access-Control-Allow-Origin", "*")),
        );
    };
    let query = url.split_once('?').map(|(_, q)| q).unwrap_or("");
    let Some(upstream) = crate::dropbox_player::upstream_from_query(query) else {
        return fail(req, 400, "bad dbx url".into());
    };
    let state = app.state::<StreamState>();
    let mut get = state.client.get(&upstream).header("User-Agent", crate::dropbox_player::BROWSER_UA);
    if let Some(r) = req.headers().iter().find(|h| h.field.equiv("Range")) {
        get = get.header("Range", r.value.as_str());
    }
    let resp = match get.send() {
        Ok(r) if r.status().is_success() => r,
        Ok(r) => return fail(req, 502, format!("dropbox {}", r.status())),
        Err(e) => return fail(req, 502, e.to_string()),
    };
    let status = resp.status().as_u16();
    let ctype = resp
        .headers()
        .get("content-type")
        .and_then(|v| v.to_str().ok())
        .unwrap_or("application/octet-stream")
        .to_string();
    let range = resp.headers().get("content-range").and_then(|v| v.to_str().ok()).map(String::from);
    let is_playlist = ctype.contains("mpegurl") || upstream.contains("/p/hls_playlist/") || upstream.contains("/p/hls_master_playlist/");
    if is_playlist {
        let text = match resp.text() {
            Ok(t) => t,
            Err(e) => return fail(req, 502, e.to_string()),
        };
        let body = crate::dropbox_player::rewrite_playlist(&text, &upstream, base);
        let _ = req.respond(
            Response::from_string(body)
                .with_status_code(200)
                .with_header(header("Content-Type", "application/vnd.apple.mpegurl"))
                .with_header(header("Access-Control-Allow-Origin", "*")),
        );
        return;
    }
    let bytes = match resp.bytes() {
        Ok(b) => b,
        Err(e) => return fail(req, 502, e.to_string()),
    };
    let mut out = Response::from_data(bytes.to_vec())
        .with_status_code(status)
        .with_header(header("Content-Type", &ctype))
        .with_header(header("Access-Control-Allow-Origin", "*"));
    if let Some(r) = range {
        out = out
            .with_header(header("Content-Range", &r))
            .with_header(header("Accept-Ranges", "bytes"))
            .with_header(header("Access-Control-Expose-Headers", "Content-Range, Content-Length, Accept-Ranges"));
    }
    let _ = req.respond(out);
}

fn serve(app: AppHandle, base: String, secret: String, req: tiny_http::Request) {
    let url = req.url().to_string();

    if url.starts_with(&format!("/{secret}/dbx?")) {
        serve_dbx(&app, &base, &url, req);
        return;
    }

    // Dispatch HLS requests; the legacy /media path below is unchanged (it is both
    // the legacy player source and the ffmpeg cloud input).
    if url.starts_with(&format!("/{secret}/hls/")) {
        serve_hls(&app, &base, &secret, &url, req);
        return;
    }

    let range_hdr = req
        .headers()
        .iter()
        .find(|h| h.field.equiv("Range"))
        .map(|h| h.value.as_str().to_string());

    let response = match build_response(&app, &secret, &url, range_hdr.as_deref()) {
        Ok((data, start, end, total, ctype)) => Response::from_data(data)
            .with_status_code(206)
            .with_header(header("Content-Type", ctype))
            .with_header(header("Accept-Ranges", "bytes"))
            .with_header(header("Content-Range", &format!("bytes {start}-{end}/{total}")))
            .with_header(header("Access-Control-Allow-Origin", "*"))
            // The page is another origin: let it read the total size from Content-Range.
            .with_header(header("Access-Control-Expose-Headers", "Content-Range, Content-Length, Accept-Ranges")),
        Err(e) => Response::from_string(e)
            .with_status_code(404)
            .with_header(header("Access-Control-Allow-Origin", "*")),
    };
    let _ = req.respond(response);
}

/// Start the loopback streaming server on a free port. Idempotent-ish: call once
/// at setup. Stores the base URL in `StreamState`.
pub fn start_stream_server(app: &AppHandle) -> Result<(), String> {
    let port = pick_free_port().map_err(|e| e.to_string())?;
    let secret = random_secret(24);
    let server = Server::http(format!("127.0.0.1:{port}")).map_err(|e| e.to_string())?;
    let base = format!("http://127.0.0.1:{port}/{secret}");
    *app.state::<StreamState>().base.lock().unwrap_or_else(|e| e.into_inner()) = Some(base.clone());

    let app = app.clone();
    std::thread::spawn(move || {
        for req in server.incoming_requests() {
            let app = app.clone();
            let base = base.clone();
            let secret = secret.clone();
            std::thread::spawn(move || serve(app, base, secret, req));
        }
    });
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn google_files_export_in_the_listed_format() {
        assert!(export_mime("DOCX").unwrap().contains("wordprocessingml"));
        assert!(export_mime("xlsx").unwrap().contains("spreadsheetml"));
        assert_eq!(export_mime("pdf"), Some("application/pdf"));
        assert_eq!(export_mime("mov"), None);
    }

    #[test]
    fn parses_range_variants() {
        assert_eq!(parse_range(Some("bytes=0-")), (0, None));
        assert_eq!(parse_range(Some("bytes=100-199")), (100, Some(199)));
        assert_eq!(parse_range(Some("bytes=500-")), (500, None));
        assert_eq!(parse_range(None), (0, None));
        assert_eq!(parse_range(Some("garbage")), (0, None));
    }

    #[test]
    fn maps_mime_types() {
        assert_eq!(mime_for_ext("MP4"), "video/mp4");
        assert_eq!(mime_for_ext("mov"), "video/quicktime");
        assert_eq!(mime_for_ext("webm"), "video/webm");
        assert_eq!(mime_for_ext("mxf"), "application/octet-stream");
    }

    #[test]
    fn parses_query_pairs() {
        let m = parse_query("acct=drive_x&size=123&ext=mp4");
        assert_eq!(m.get("acct").unwrap(), "drive_x");
        assert_eq!(m.get("size").unwrap(), "123");
        assert_eq!(m.get("ext").unwrap(), "mp4");
    }

    #[test]
    fn maps_image_mime_types() {
        assert_eq!(mime_for_ext("JPG"), "image/jpeg");
        assert_eq!(mime_for_ext("png"), "image/png");
        assert_eq!(mime_for_ext("heic"), "image/heic");
    }

    #[test]
    fn media_reads_stay_inside_download_folders() {
        let roots = vec![PathBuf::from("/Users/me/Downloads/FDM")];
        assert!(path_within(Path::new("/Users/me/Downloads/FDM/Client/clip.mov"), &roots));
        assert!(!path_within(Path::new("/Users/me/.ssh/id_rsa"), &roots));
        assert!(!path_within(Path::new("/Users/me/Downloads/FDMx/file"), &roots));
    }

    #[test]
    fn local_file_for_finds_an_already_downloaded_file() {
        let root = std::env::temp_dir().join(format!("fdm-stream-test-{}-a", std::process::id()));
        std::fs::create_dir_all(&root).unwrap();
        std::fs::write(root.join("clip.mp4"), b"hello world").unwrap();

        let found = local_file_for(root.to_str().unwrap(), "clip.mp4").unwrap();
        assert!(found.is_file());

        std::fs::remove_dir_all(&root).ok();
    }

    #[test]
    fn local_file_for_returns_none_when_not_downloaded_or_no_dest() {
        let root = std::env::temp_dir().join(format!("fdm-stream-test-{}-b", std::process::id()));
        std::fs::create_dir_all(&root).unwrap();

        assert!(local_file_for(root.to_str().unwrap(), "missing.mp4").is_none());
        assert!(local_file_for("", "clip.mp4").is_none());

        std::fs::remove_dir_all(&root).ok();
    }

    #[test]
    fn only_a_picked_local_file_becomes_readable() {
        let root = std::env::temp_dir().join(format!("fdm-stream-test-{}-local", std::process::id()));
        std::fs::create_dir_all(&root).unwrap();
        let picked = root.join("Render v2: final?.mov");
        let other = root.join("secret.txt");
        std::fs::write(&picked, b"0123456789").unwrap();
        std::fs::write(&other, b"nope").unwrap();

        assert!(local_file_allowed(&picked).is_none());
        let info = allow_local_file(picked.to_str().unwrap()).unwrap();
        assert_eq!(info.size, 10);
        assert!(info.modified > 0);
        assert!(local_file_allowed(&picked).is_some());
        assert!(local_file_allowed(&other).is_none(), "a neighbouring file stays unreadable");
        assert!(allow_local_file("relative/clip.mov").is_err());
        assert!(allow_local_file(root.to_str().unwrap()).is_err(), "folders can't be allowed");

        std::fs::remove_dir_all(&root).ok();
    }

    #[test]
    fn read_local_range_reads_the_requested_bytes() {
        let root = std::env::temp_dir().join(format!("fdm-stream-test-{}-c", std::process::id()));
        std::fs::create_dir_all(&root).unwrap();
        let path = root.join("data.bin");
        std::fs::write(&path, b"0123456789").unwrap();

        assert_eq!(read_local_range(&path, 2, 4).unwrap(), b"234");
        assert_eq!(read_local_range(&path, 0, 9).unwrap(), b"0123456789");

        std::fs::remove_dir_all(&root).ok();
    }
}
