//! Fast Dropbox video: play Dropbox's own ready-made stream in FDM's player.
//!
//! Dropbox transcodes every video it stores into an adaptive HLS stream (480p/720p/1080p,
//! H.264 + AAC). Playing that instead of the raw render (often a multi-GB file with its index
//! at the end) starts at once and seeks in about a second - measured 1.6s vs 19s.
//!
//! How: the file's share link (`drive::dropbox_link_for` - its existing link, or a new one
//! that's kept; links are never revoked since renders' links are usually with clients) opens a
//! page whose startup data (base64 protobuf) carries the `hls_master_playlist` URL. FDM reads
//! that URL and relays the playlist + segments through the loopback stream server (`/dbx`),
//! rewriting playlist URIs to point back at the relay. The relay is what lets the player use
//! it everywhere (Dropbox sends no CORS headers) and keeps frames capturable for review PDFs.
//!
//! This follows Dropbox's own web page, not a documented API: if the URL can't be found the
//! frontend just uses the regular player. Only `*.previews.dropboxusercontent.com` HTTPS URLs
//! are ever relayed.

use base64::engine::general_purpose::{STANDARD, URL_SAFE, URL_SAFE_NO_PAD};
use base64::Engine;
use std::collections::HashMap;
use std::sync::Mutex;
use std::time::{Duration, Instant};

/// A browser-like user agent: the share page serves its full player data to browsers.
pub const BROWSER_UA: &str =
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15";

/// How long a found master-playlist URL is reused before asking Dropbox again.
const MASTER_TTL: Duration = Duration::from_secs(20 * 60);

const MARKER: &[u8] = b"/p/hls_master_playlist/";

/// The share link as its viewer page: `dl=0`, never a forced download or raw file.
pub fn player_url(link: &str) -> Result<tauri::Url, String> {
    let mut u = tauri::Url::parse(link).map_err(|e| e.to_string())?;
    let host = u.host_str().unwrap_or_default();
    if u.scheme() != "https" || !(host == "dropbox.com" || host.ends_with(".dropbox.com")) {
        return Err("not a Dropbox link".into());
    }
    let kept: Vec<(String, String)> = u
        .query_pairs()
        .filter(|(k, _)| k != "dl" && k != "raw")
        .map(|(k, v)| (k.into_owned(), v.into_owned()))
        .collect();
    u.query_pairs_mut().clear().extend_pairs(kept).append_pair("dl", "0");
    Ok(u)
}

/// Only Dropbox's preview CDN, over HTTPS, is ever fetched by the relay.
pub fn allowed_upstream(url: &str) -> bool {
    tauri::Url::parse(url)
        .map(|u| u.scheme() == "https" && u.host_str().is_some_and(|h| h.ends_with(".previews.dropboxusercontent.com")))
        .unwrap_or(false)
}

/// Find the HLS master-playlist URL in a share page's HTML. It sits inside base64-encoded
/// protobuf startup data as a length-prefixed string.
pub fn extract_master_playlist(html: &str) -> Option<String> {
    let bytes = html.as_bytes();
    let mut i = 0;
    while i < bytes.len() {
        if !is_b64(bytes[i]) {
            i += 1;
            continue;
        }
        let start = i;
        while i < bytes.len() && is_b64(bytes[i]) {
            i += 1;
        }
        if i - start < 200 {
            continue;
        }
        let run = &html[start..i];
        for decoded in decode_any(run) {
            if let Some(url) = url_in_protobuf(&decoded) {
                return Some(url);
            }
        }
    }
    None
}

fn is_b64(b: u8) -> bool {
    b.is_ascii_alphanumeric() || matches!(b, b'+' | b'/' | b'-' | b'_' | b'=')
}

fn decode_any(run: &str) -> Vec<Vec<u8>> {
    let trimmed = run.trim_end_matches('=');
    let mut out = Vec::new();
    if let Ok(b) = STANDARD.decode(pad(trimmed)) {
        out.push(b);
    }
    if let Ok(b) = URL_SAFE.decode(pad(trimmed)) {
        out.push(b);
    }
    if out.is_empty() {
        if let Ok(b) = URL_SAFE_NO_PAD.decode(trimmed) {
            out.push(b);
        }
    }
    out
}

fn pad(s: &str) -> String {
    let mut p = s.to_string();
    while !p.len().is_multiple_of(4) {
        p.push('=');
    }
    p
}

/// A protobuf string field holding a master-playlist URL: read its varint length (the bytes
/// just before `https://`) so the URL is taken exactly, whatever byte follows it.
fn url_in_protobuf(b: &[u8]) -> Option<String> {
    let m = find(b, MARKER)?;
    let start = rfind(&b[..m], b"https://")?;
    // Varint ending right before `start`: last byte < 0x80, earlier ones >= 0x80.
    let mut j = start;
    if j == 0 || b[j - 1] & 0x80 != 0 {
        return None;
    }
    j -= 1;
    let mut parts = vec![b[j]];
    while j > 0 && b[j - 1] & 0x80 != 0 && parts.len() < 4 {
        j -= 1;
        parts.push(b[j]);
    }
    parts.reverse();
    let mut len: usize = 0;
    for (k, p) in parts.iter().enumerate() {
        len |= ((p & 0x7f) as usize) << (7 * k);
    }
    let url = b.get(start..start + len)?;
    let url = std::str::from_utf8(url).ok()?;
    (url.bytes().all(|c| (0x21..=0x7e).contains(&c)) && allowed_upstream(url)).then(|| url.to_string())
}

fn find(hay: &[u8], needle: &[u8]) -> Option<usize> {
    hay.windows(needle.len()).position(|w| w == needle)
}

fn rfind(hay: &[u8], needle: &[u8]) -> Option<usize> {
    hay.windows(needle.len()).rposition(|w| w == needle)
}

/// The relay URL for an upstream Dropbox preview URL.
pub fn relay_url(base: &str, upstream: &str) -> String {
    format!("{base}/dbx?u={}", URL_SAFE_NO_PAD.encode(upstream))
}

/// Decode a relay query (`u=<base64url>`) back to the upstream URL, if it's one we relay.
pub fn upstream_from_query(query: &str) -> Option<String> {
    let enc = query.split('&').find_map(|kv| kv.strip_prefix("u="))?;
    let url = String::from_utf8(URL_SAFE_NO_PAD.decode(enc).ok()?).ok()?;
    allowed_upstream(&url).then_some(url)
}

/// Point every URI in an HLS playlist (segment lines and `URI="..."` attributes) at the relay,
/// resolving relative ones against the playlist's own URL.
pub fn rewrite_playlist(text: &str, playlist_url: &str, base: &str) -> String {
    let resolve = |u: &str| -> String {
        tauri::Url::parse(playlist_url)
            .and_then(|p| p.join(u))
            .map(|x| x.to_string())
            .unwrap_or_else(|_| u.to_string())
    };
    let mut out = String::with_capacity(text.len() * 2);
    for line in text.lines() {
        let t = line.trim();
        if t.is_empty() {
            out.push_str(line);
        } else if !t.starts_with('#') {
            out.push_str(&relay_url(base, &resolve(t)));
        } else if let Some(i) = line.find("URI=\"") {
            let after = &line[i + 5..];
            match after.find('"') {
                Some(end) => {
                    out.push_str(&line[..i + 5]);
                    out.push_str(&relay_url(base, &resolve(&after[..end])));
                    out.push_str(&after[end..]);
                }
                None => out.push_str(line),
            }
        } else {
            out.push_str(line);
        }
        out.push('\n');
    }
    out
}

/// Found master playlists, per account + path, reused for a while (opening the same render
/// again is instant and doesn't re-fetch the share page).
#[derive(Default)]
pub struct DbxStreamCache(Mutex<HashMap<String, (String, Instant)>>);

fn fetch_master(link: &str) -> Result<Option<String>, String> {
    let page = player_url(link)?;
    let html = reqwest::blocking::Client::new()
        .get(page)
        .header("User-Agent", BROWSER_UA)
        .header("Accept-Language", "en")
        .send()
        .and_then(|r| r.error_for_status())
        .and_then(|r| r.text())
        .map_err(|e| e.to_string())?;
    Ok(extract_master_playlist(&html))
}

/// The relay URL of Dropbox's ready-made stream for a file in a connected Dropbox account,
/// or None when there isn't one (not transcoded yet, not a video, or the page changed) - then
/// the regular player is used.
#[tauri::command]
pub async fn dropbox_fast_stream(
    rclone: tauri::State<'_, crate::rclone::supervisor::RcloneState>,
    stream: tauri::State<'_, crate::stream::StreamState>,
    cache: tauri::State<'_, DbxStreamCache>,
    account_id: String,
    path: String,
) -> Result<Option<String>, String> {
    if !account_id.starts_with("dropbox_") {
        return Ok(None);
    }
    let base = stream.base.lock().unwrap_or_else(|e| e.into_inner()).clone().ok_or("stream server not running")?;
    let key = format!("{account_id}\n{path}");
    if let Some((m, at)) = cache.0.lock().unwrap_or_else(|e| e.into_inner()).get(&key) {
        if at.elapsed() < MASTER_TTL {
            return Ok(Some(relay_url(&base, m)));
        }
    }
    let conn = rclone
        .connection
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .clone()
        .ok_or_else(|| "rclone not started".to_string())?;
    let master = tauri::async_runtime::spawn_blocking(move || -> Result<Option<String>, String> {
        let link = crate::drive::dropbox_link_for(&conn, &account_id, &path)?;
        fetch_master(&link)
    })
    .await
    .map_err(|e| e.to_string())??;
    Ok(master.map(|m| {
        cache.0.lock().unwrap_or_else(|e| e.into_inner()).insert(key, (m.clone(), Instant::now()));
        relay_url(&base, &m)
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    const MASTER: &str = "https://uc1a2b.previews.dropboxusercontent.com/p/hls_master_playlist/AbC-dEf_123/p.m3u8?is_prewarmed=true";

    /// Startup data the way the share page carries it: protobuf bytes (a length-prefixed URL
    /// among other fields), base64-encoded, inside a script.
    fn page_with(url: &str, b64: fn(&[u8]) -> String) -> String {
        let mut pb = vec![0x0a, 0x03, b'a', b'b', b'c'];
        pb.extend(std::iter::repeat(0x42).take(180)); // other fields
        pb.push(0x12);
        let len = url.len();
        if len < 128 {
            pb.push(len as u8);
        } else {
            pb.push((len as u8 & 0x7f) | 0x80);
            pb.push((len >> 7) as u8);
        }
        pb.extend_from_slice(url.as_bytes());
        pb.push(0x22); // the next field's tag happens to be printable ('"')
        pb.extend_from_slice(b"next");
        format!("<script>window.x = \"{}\";</script>", b64(&pb))
    }

    #[test]
    fn finds_the_master_playlist_exactly() {
        let html = page_with(MASTER, |b| STANDARD.encode(b));
        assert_eq!(extract_master_playlist(&html).as_deref(), Some(MASTER));
        let html = page_with(MASTER, |b| URL_SAFE_NO_PAD.encode(b));
        assert_eq!(extract_master_playlist(&html).as_deref(), Some(MASTER));
        // A long URL (two-byte length) is read exactly too.
        let long = format!("{MASTER}&pad={}", "x".repeat(300));
        let html = page_with(&long, |b| STANDARD.encode(b));
        assert_eq!(extract_master_playlist(&html).as_deref(), Some(long.as_str()));
    }

    #[test]
    fn nothing_when_the_page_has_no_stream() {
        assert_eq!(extract_master_playlist("<html>no player data</html>"), None);
        let html = page_with("https://evil.example/p/hls_master_playlist/x/p.m3u8", |b| STANDARD.encode(b));
        assert_eq!(extract_master_playlist(&html), None);
    }

    #[test]
    fn relays_only_dropbox_preview_urls() {
        assert!(allowed_upstream(MASTER));
        assert!(!allowed_upstream("http://uc1.previews.dropboxusercontent.com/p/x"));
        assert!(!allowed_upstream("https://previews.dropboxusercontent.com.evil.example/p/x"));
        assert!(!allowed_upstream("https://www.dropbox.com/x"));
        let r = relay_url("http://127.0.0.1:9/s", MASTER);
        let q = r.split_once('?').unwrap().1;
        assert_eq!(upstream_from_query(q).as_deref(), Some(MASTER));
        assert_eq!(upstream_from_query(&format!("u={}", URL_SAFE_NO_PAD.encode("https://evil.example/x"))), None);
    }

    #[test]
    fn rewrites_segment_lines_and_uri_attributes() {
        let pl = "#EXTM3U\n#EXT-X-MEDIA:TYPE=AUDIO,URI=\"https://a.previews.dropboxusercontent.com/p/hls_playlist/A/p.m3u8?type=audio\",DEFAULT=YES\n#EXT-X-STREAM-INF:BANDWIDTH=1\nseg/p.m3u8?type=video\n";
        let out = rewrite_playlist(pl, "https://a.previews.dropboxusercontent.com/p/hls_master_playlist/M/p.m3u8", "http://127.0.0.1:9/s");
        let lines: Vec<&str> = out.lines().collect();
        assert_eq!(lines[0], "#EXTM3U");
        assert!(lines[1].starts_with("#EXT-X-MEDIA:TYPE=AUDIO,URI=\"http://127.0.0.1:9/s/dbx?u="));
        assert!(lines[1].ends_with("\",DEFAULT=YES"));
        assert_eq!(lines[2], "#EXT-X-STREAM-INF:BANDWIDTH=1");
        let q = lines[3].split_once('?').unwrap().1;
        assert_eq!(
            upstream_from_query(q).as_deref(),
            Some("https://a.previews.dropboxusercontent.com/p/hls_master_playlist/M/seg/p.m3u8?type=video")
        );
    }

    #[test]
    fn share_link_opens_the_viewer() {
        let u = player_url("https://www.dropbox.com/scl/fi/abc/Film.mov?rlkey=k1&dl=1").unwrap();
        assert_eq!(u.as_str(), "https://www.dropbox.com/scl/fi/abc/Film.mov?rlkey=k1&dl=0");
        assert!(player_url("https://evil.example/scl/fi/abc?dl=0").is_err());
    }
}
