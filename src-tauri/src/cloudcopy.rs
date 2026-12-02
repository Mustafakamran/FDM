//! Cloud-copy detection for Projects: has a Dropbox shared link already been
//! "Added to my Dropbox" in a connected account, and which connected Google
//! Drive account can read a given Drive folder.
//!
//! Per-account network/API failures are skipped (try the next account); only
//! global failures (rclone not started, can't list accounts) are returned as Err.

use crate::provider::{fetch_token, Kind};
use crate::rclone::supervisor::{rc_post, RcConnection, RcloneState};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::time::Duration;

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct LinkMeta {
    pub name: String,
    pub shared_folder_id: Option<String>,
    /// Top-level `id` of the link target (e.g. "id:abc123"); a mounted copy keeps it.
    pub id: Option<String>,
    pub is_folder: bool,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SavedCopy {
    pub account_id: String,
    pub path: String,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct DriveReader {
    pub account_id: String,
    pub name: String,
}

/// `["/<name>", "/<name> (1)", ... "/<name> (5)"]` — where Dropbox puts an
/// "Added to my Dropbox" copy (with auto-rename suffixes on collision).
pub fn dropbox_candidates(name: &str) -> Vec<String> {
    let mut v = vec![format!("/{name}")];
    v.extend((1..=5).map(|i| format!("/{name} ({i})")));
    v
}

/// Parse a `sharing/get_shared_link_metadata` response.
fn parse_link_meta(v: &Value) -> Option<LinkMeta> {
    let name = v.get("name")?.as_str()?.to_string();
    let is_folder = v.get(".tag").and_then(|t| t.as_str()) == Some("folder");
    let shared_folder_id = if is_folder {
        v.get("shared_folder_id")
            .and_then(|s| s.as_str())
            .filter(|s| !s.is_empty())
            .map(String::from)
    } else {
        None
    };
    let id = v.get("id").and_then(|s| s.as_str()).filter(|s| !s.is_empty()).map(String::from);
    Some(LinkMeta { name, shared_folder_id, id, is_folder })
}

/// Pick the saved path from a `files/get_metadata` response: `path_display`
/// preferred, then `path_lower`; None when both are missing.
fn metadata_path(v: &Value) -> Option<String> {
    ["path_display", "path_lower"]
        .iter()
        .find_map(|k| v.get(*k).and_then(|p| p.as_str()).filter(|p| !p.is_empty()))
        .map(String::from)
}

/// A `sharing/get_folder_metadata` response means "found" when `path_lower` is set.
fn folder_meta_path(v: &Value) -> Option<String> {
    v.get("path_lower")
        .and_then(|p| p.as_str())
        .filter(|p| !p.is_empty())
        .map(String::from)
}

/// A Drive `files.get` response is a folder when its mimeType says so.
fn drive_is_folder(v: &Value) -> Option<String> {
    if v.get("mimeType").and_then(|m| m.as_str()) == Some("application/vnd.google-apps.folder") {
        Some(v.get("name").and_then(|n| n.as_str()).unwrap_or("").to_string())
    } else {
        None
    }
}

fn http() -> Result<reqwest::blocking::Client, String> {
    reqwest::blocking::Client::builder()
        .timeout(Duration::from_secs(20))
        .build()
        .map_err(|e| e.to_string())
}

fn connection(state: &tauri::State<'_, RcloneState>) -> Result<RcConnection, String> {
    state
        .connection
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .clone()
        .ok_or_else(|| "rclone not started".to_string())
}

/// Connected plain accounts (`<prefix>_<slug>`), excluding link-type remotes
/// (`dropboxlink_*`, `drivelink_*`, `teamdrive_*`).
fn accounts_with_prefix(conn: &RcConnection, prefix: &str) -> Result<Vec<String>, String> {
    let resp = rc_post(conn, "config/listremotes", &json!({}))?;
    let want = format!("{prefix}_");
    Ok(resp
        .get("remotes")
        .and_then(|v| v.as_array())
        .map(|arr| {
            arr.iter()
                .filter_map(|v| v.as_str())
                .filter(|r| r.starts_with(&want) && r.len() > want.len())
                .map(String::from)
                .collect()
        })
        .unwrap_or_default())
}

/// POST a Dropbox API call; `Ok(Some(json))` on 200, `Ok(None)` on a non-200
/// (not found / no access), `Err` on transport failure.
fn dropbox_post(
    client: &reqwest::blocking::Client,
    token: &str,
    endpoint: &str,
    body: &Value,
) -> Result<Option<Value>, String> {
    let resp = client
        .post(format!("https://api.dropboxapi.com/2/{endpoint}"))
        .bearer_auth(token)
        .json(body)
        .send()
        .map_err(|e| e.to_string())?;
    if !resp.status().is_success() {
        return Ok(None);
    }
    resp.json::<Value>().map(Some).map_err(|e| e.to_string())
}

fn link_meta_blocking(conn: &RcConnection, url: &str) -> Result<LinkMeta, String> {
    let client = http()?;
    let accts = accounts_with_prefix(conn, "dropbox")?;
    if accts.is_empty() {
        return Err("No Dropbox account connected".into());
    }
    let mut last = "Couldn't read that Dropbox link".to_string();
    for acct in accts {
        let token = match fetch_token(conn, Kind::Dropbox, &acct) {
            Ok(t) => t,
            Err(e) => {
                last = e;
                continue;
            }
        };
        match dropbox_post(&client, &token, "sharing/get_shared_link_metadata", &json!({ "url": url })) {
            Ok(Some(v)) => {
                if let Some(m) = parse_link_meta(&v) {
                    return Ok(m);
                }
            }
            Ok(None) => {}
            Err(e) => last = e,
        }
    }
    Err(last)
}

fn find_saved_blocking(
    conn: &RcConnection,
    name: &str,
    shared_folder_id: Option<&str>,
    file_id: Option<&str>,
) -> Result<Option<SavedCopy>, String> {
    let client = http()?;
    let candidates = dropbox_candidates(name);
    for acct in accounts_with_prefix(conn, "dropbox")? {
        let Ok(token) = fetch_token(conn, Kind::Dropbox, &acct) else { continue };
        // a. The link's file id: a mounted copy keeps the same id.
        if let Some(fid) = file_id {
            if let Ok(Some(v)) = dropbox_post(&client, &token, "files/get_metadata", &json!({ "path": fid })) {
                if v.get("path_lower").is_some() {
                    if let Some(path) = metadata_path(&v) {
                        return Ok(Some(SavedCopy { account_id: acct, path }));
                    }
                }
            }
        }
        // b. Shared folder id.
        if let Some(sfid) = shared_folder_id {
            if let Ok(Some(v)) =
                dropbox_post(&client, &token, "sharing/get_folder_metadata", &json!({ "shared_folder_id": sfid }))
            {
                if let Some(path) = folder_meta_path(&v) {
                    return Ok(Some(SavedCopy { account_id: acct, path }));
                }
            }
        }
        // c. Name candidates.
        for path in &candidates {
            if let Ok(Some(_)) = dropbox_post(&client, &token, "files/get_metadata", &json!({ "path": path })) {
                return Ok(Some(SavedCopy { account_id: acct, path: path.clone() }));
            }
        }
    }
    Ok(None)
}

fn find_reader_blocking(conn: &RcConnection, folder_id: &str) -> Result<Option<DriveReader>, String> {
    // The id is interpolated into a URL path; Drive ids are [A-Za-z0-9_-].
    if folder_id.is_empty() || !folder_id.chars().all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-') {
        return Ok(None);
    }
    let client = http()?;
    for acct in accounts_with_prefix(conn, "drive")? {
        let Ok(token) = fetch_token(conn, Kind::Drive, &acct) else { continue };
        let resp = client
            .get(format!(
                "https://www.googleapis.com/drive/v3/files/{folder_id}?supportsAllDrives=true&fields=name,mimeType"
            ))
            .bearer_auth(&token)
            .send();
        let Ok(resp) = resp else { continue };
        if !resp.status().is_success() {
            continue;
        }
        let Ok(v) = resp.json::<Value>() else { continue };
        if let Some(name) = drive_is_folder(&v) {
            return Ok(Some(DriveReader { account_id: acct, name }));
        }
    }
    Ok(None)
}

#[tauri::command]
pub async fn dropbox_link_meta(state: tauri::State<'_, RcloneState>, url: String) -> Result<LinkMeta, String> {
    let conn = connection(&state)?;
    tauri::async_runtime::spawn_blocking(move || link_meta_blocking(&conn, &url))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn dropbox_find_saved(
    state: tauri::State<'_, RcloneState>,
    name: String,
    shared_folder_id: Option<String>,
    file_id: Option<String>,
) -> Result<Option<SavedCopy>, String> {
    let conn = connection(&state)?;
    tauri::async_runtime::spawn_blocking(move || {
        find_saved_blocking(&conn, &name, shared_folder_id.as_deref(), file_id.as_deref())
    })
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn drive_find_reader(
    state: tauri::State<'_, RcloneState>,
    folder_id: String,
) -> Result<Option<DriveReader>, String> {
    let conn = connection(&state)?;
    tauri::async_runtime::spawn_blocking(move || find_reader_blocking(&conn, &folder_id))
        .await
        .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn dropbox_candidates_lists_name_and_suffixes() {
        assert_eq!(
            dropbox_candidates("Manny & Gwen"),
            vec![
                "/Manny & Gwen",
                "/Manny & Gwen (1)",
                "/Manny & Gwen (2)",
                "/Manny & Gwen (3)",
                "/Manny & Gwen (4)",
                "/Manny & Gwen (5)",
            ]
        );
    }

    #[test]
    fn parses_folder_and_file_link_meta() {
        let f = json!({".tag":"folder","name":"Shoot","shared_folder_id":"123"});
        assert_eq!(
            parse_link_meta(&f),
            Some(LinkMeta { name: "Shoot".into(), shared_folder_id: Some("123".into()), id: None, is_folder: true })
        );
        let file = json!({".tag":"file","name":"a.mov","id":"id:x"});
        assert_eq!(
            parse_link_meta(&file),
            Some(LinkMeta { name: "a.mov".into(), shared_folder_id: None, id: Some("id:x".into()), is_folder: false })
        );
        assert_eq!(parse_link_meta(&json!({})), None);
    }

    #[test]
    fn parse_link_meta_extracts_id() {
        let v = json!({".tag":"folder","name":"Shoot","id":"id:abc123"});
        assert_eq!(parse_link_meta(&v).unwrap().id, Some("id:abc123".into()));
    }

    #[test]
    fn metadata_path_prefers_display_then_lower() {
        assert_eq!(
            metadata_path(&json!({"path_display":"/Shoot","path_lower":"/shoot"})),
            Some("/Shoot".into())
        );
        assert_eq!(metadata_path(&json!({"path_lower":"/shoot"})), Some("/shoot".into()));
        assert_eq!(metadata_path(&json!({"name":"x"})), None);
    }

    #[test]
    fn folder_meta_found_only_with_path_lower() {
        assert_eq!(folder_meta_path(&json!({"path_lower":"/shoot"})), Some("/shoot".into()));
        assert_eq!(folder_meta_path(&json!({"name":"Shoot"})), None);
    }

    #[test]
    fn drive_folder_detection() {
        let f = json!({"name":"Rushes","mimeType":"application/vnd.google-apps.folder"});
        assert_eq!(drive_is_folder(&f), Some("Rushes".into()));
        assert_eq!(drive_is_folder(&json!({"name":"a.mp4","mimeType":"video/mp4"})), None);
    }
}
