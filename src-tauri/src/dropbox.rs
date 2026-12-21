//! Native Dropbox shared-link engine.
//!
//! rclone can't browse an arbitrary Dropbox *shared link* (there's no
//! `root_folder_id` equivalent the way Google Drive has), so links are listed
//! with the native Dropbox API (`files/list_folder` with `shared_link`,
//! recursive + paginated). Downloads go through the shared resumable engine in
//! `transfer.rs` (which uses `provider::send_range` on `get_shared_link_file`).
//!
//! A link account has NO rclone remote. Its id is `dropboxlink_<slug>` and its
//! metadata (the share URL + which connected Dropbox account's token to borrow)
//! lives in `dropbox_links.json` in the app data dir. Everything else — the
//! index, the browser, the download queue — treats it like any other account.

use crate::accounts::{parse_remote, remote_name, Account};
use crate::rclone::supervisor::{RcConnection, RcloneState};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::path::PathBuf;
use tauri::{AppHandle, Manager};

const LIST_FOLDER: &str = "https://api.dropboxapi.com/2/files/list_folder";
const LIST_FOLDER_CONTINUE: &str = "https://api.dropboxapi.com/2/files/list_folder/continue";
const GET_METADATA: &str = "https://api.dropboxapi.com/2/sharing/get_shared_link_metadata";

/// Stored metadata for one Dropbox shared-link account.
#[derive(Clone, Serialize, Deserialize)]
pub struct LinkInfo {
    /// The Dropbox share URL (e.g. https://www.dropbox.com/scl/fo/…?rlkey=…).
    pub url: String,
    /// A connected Dropbox account id whose OAuth token authorizes the API calls.
    pub base: String,
}

fn store_path(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app.path().app_data_dir().map_err(|e| format!("app_data_dir: {e}"))?;
    std::fs::create_dir_all(&dir).map_err(|e| format!("create dir: {e}"))?;
    Ok(dir.join("dropbox_links.json"))
}

fn load_store(app: &AppHandle) -> HashMap<String, LinkInfo> {
    store_path(app)
        .ok()
        .and_then(|p| std::fs::read_to_string(p).ok())
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default()
}

fn save_store(app: &AppHandle, store: &HashMap<String, LinkInfo>) -> Result<(), String> {
    let p = store_path(app)?;
    let data = serde_json::to_string_pretty(store).map_err(|e| e.to_string())?;
    std::fs::write(p, data).map_err(|e| e.to_string())
}

/// The link metadata for an account id, if it's a stored Dropbox link.
pub fn link_info(app: &AppHandle, account_id: &str) -> Option<LinkInfo> {
    if account_id.starts_with(REVIEW_PREFIX) {
        return load_review_links(app).get(account_id).cloned();
    }
    load_store(app).get(account_id).cloned()
}

/// Links opened from a project to review a render: playable like any other, but kept in their own
/// file so they never show among the user's Shared Links.
const REVIEW_PREFIX: &str = "dropboxlink_rv";

fn load_review_links(app: &AppHandle) -> HashMap<String, LinkInfo> {
    app.path()
        .app_data_dir()
        .ok()
        .and_then(|d| std::fs::read_to_string(d.join("review_links.json")).ok())
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default()
}

pub fn remember_review_link(app: &AppHandle, id: &str, url: &str, base: &str) -> Result<(), String> {
    static WRITING: std::sync::Mutex<()> = std::sync::Mutex::new(());
    let _one = WRITING.lock().unwrap_or_else(|e| e.into_inner());
    let mut all = load_review_links(app);
    if all.get(id).is_some_and(|i| i.url == url && i.base == base) {
        return Ok(());
    }
    all.insert(id.to_string(), LinkInfo { url: url.to_string(), base: base.to_string() });
    let path = app.path().app_data_dir().map_err(|e| e.to_string())?.join("review_links.json");
    // The player reads this file while a video plays: swap it in whole.
    let tmp = path.with_extension("tmp");
    std::fs::write(&tmp, serde_json::to_string_pretty(&all).map_err(|e| e.to_string())?).map_err(|e| e.to_string())?;
    std::fs::rename(&tmp, &path).map_err(|e| e.to_string())
}

/// All Dropbox-link accounts (so `list_accounts` can surface them alongside the
/// rclone remotes — they have no remote of their own).
pub fn link_accounts(app: &AppHandle) -> Vec<Account> {
    load_store(app).keys().filter_map(|id| parse_remote(id)).collect()
}

/// Forget a Dropbox link (on account removal).
pub fn remove_link(app: &AppHandle, account_id: &str) {
    let mut s = load_store(app);
    if s.remove(account_id).is_some() {
        let _ = save_store(app, &s);
    }
}

/// POST a JSON body to a Dropbox RPC endpoint with bearer auth; return parsed JSON.
fn api_post(token: &str, url: &str, body: &Value) -> Result<Value, String> {
    let client = reqwest::blocking::Client::new();
    let resp = client
        .post(url)
        .bearer_auth(token)
        .header("Content-Type", "application/json")
        .body(serde_json::to_string(body).map_err(|e| e.to_string())?)
        .send()
        .map_err(|e| e.to_string())?;
    let status = resp.status();
    let text = resp.text().map_err(|e| e.to_string())?;
    if !status.is_success() {
        return Err(format!("dropbox {url} {status}: {text}"));
    }
    serde_json::from_str(&text).map_err(|e| e.to_string())
}

/// Map a Dropbox list_folder entry to an rclone-shaped list item (so the indexer
/// can reuse its existing `parse_entry`). Its path is made of the folder that was
/// listed ("" = the link itself) and its name: Dropbox leaves `path_display` out for
/// somebody else's link, and it isn't always relative to the link when it's there.
fn map_entry(e: &Value, dir: &str) -> Option<Value> {
    let tag = e.get(".tag").and_then(|t| t.as_str())?;
    let name = e.get("name").and_then(|n| n.as_str()).filter(|n| !n.is_empty())?;
    let path = if dir.is_empty() { name.to_string() } else { format!("{dir}/{name}") };
    match tag {
        "folder" => Some(json!({
            "Name": name, "Path": path, "Size": -1, "IsDir": true, "ModTime": "", "MimeType": ""
        })),
        "file" => {
            let size = e.get("size").and_then(|s| s.as_i64()).unwrap_or(0);
            let mod_time = e.get("server_modified").and_then(|m| m.as_str()).unwrap_or("");
            Some(json!({
                "Name": name, "Path": path, "Size": size, "IsDir": false,
                "ModTime": mod_time, "MimeType": ""
            }))
        }
        _ => None,
    }
}

/// One folder of a shared link ("" = the link itself, "/Sub" inside it), every page of it.
fn list_dir(token: &str, url: &str, dir: &str) -> Result<Vec<Value>, String> {
    let mut out = Vec::new();
    let mut resp = api_post(
        token,
        LIST_FOLDER,
        &json!({
            "path": dir,
            "shared_link": { "url": url },
            "recursive": false,
            "include_deleted": false,
            "include_mounted_folders": true,
            "include_non_downloadable_files": true
        }),
    )?;
    loop {
        if let Some(entries) = resp.get("entries").and_then(|e| e.as_array()) {
            out.extend(entries.iter().cloned());
        }
        if !resp.get("has_more").and_then(|h| h.as_bool()).unwrap_or(false) {
            return Ok(out);
        }
        let cursor = resp
            .get("cursor")
            .and_then(|c| c.as_str())
            .ok_or_else(|| "list_folder: missing cursor".to_string())?
            .to_string();
        resp = api_post(token, LIST_FOLDER_CONTINUE, &json!({ "cursor": cursor }))?;
    }
}

/// List a shared link's whole tree, returning rclone-shaped entries.
///
/// Dropbox does NOT allow `recursive:true` on a `shared_link`, so we walk the
/// tree ourselves: list each folder non-recursively and enqueue subfolders by
/// their path relative to the link root, e.g. "/Sub".
pub fn list_entries(app: &AppHandle, conn: &RcConnection, account_id: &str) -> Result<Vec<Value>, String> {
    let info = link_info(app, account_id).ok_or_else(|| "no Dropbox link info".to_string())?;
    let token = crate::drive::dropbox_access_token(conn, &info.base)?;

    walk(&|dir| list_dir(&token, &info.url, dir))
}

/// Every folder from the link's top down; `list` reads one ("" or "/Sub").
fn walk(list: &dyn Fn(&str) -> Result<Vec<Value>, String>) -> Result<Vec<Value>, String> {
    let mut out: Vec<Value> = Vec::new();
    let mut queue = std::collections::VecDeque::from([String::new()]);
    while let Some(dir) = queue.pop_front() {
        let at = if dir.is_empty() { String::new() } else { format!("/{dir}") };
        for v in list(&at)?.iter().filter_map(|e| map_entry(e, &dir)) {
            if v["IsDir"] == true {
                queue.push_back(v["Path"].as_str().unwrap_or_default().to_string());
            }
            out.push(v);
        }
    }
    Ok(out)
}

/// One folder of an added link, straight from Dropbox: the browser shows it without waiting for the
/// whole link to be read.
#[tauri::command]
pub async fn dropbox_link_list(app: AppHandle, rclone: tauri::State<'_, RcloneState>, account_id: String, path: String) -> Result<Vec<Value>, String> {
    let conn = crate::cloudcopy::connection(&rclone)?;
    tauri::async_runtime::spawn_blocking(move || {
        let info = link_info(&app, &account_id).ok_or("This link was removed")?;
        let token = crate::drive::dropbox_access_token(&conn, &info.base)?;
        let path = path.trim_matches('/');
        let dir = if path.is_empty() { String::new() } else { format!("/{path}") };
        Ok(list_dir(&token, &info.url, &dir)?.iter().filter_map(|e| map_entry(e, path)).collect())
    })
    .await
    .map_err(|e| e.to_string())?
}

/// The web address of an added link.
#[tauri::command]
pub fn dropbox_link_url(app: AppHandle, account_id: String) -> Option<String> {
    link_info(&app, &account_id).map(|i| i.url)
}

/// The id a link goes by: the one it has already, else its name's, numbered when another link has that.
fn id_for(store: &HashMap<String, LinkInfo>, label: &str, url: &str) -> String {
    let same = crate::review_links::stable_url(url);
    if let Some((id, _)) = store.iter().find(|(_, i)| crate::review_links::stable_url(&i.url) == same) {
        return id.clone();
    }
    let first = remote_name("dropboxlink", label);
    (1..).map(|n| if n == 1 { first.clone() } else { format!("{first}_{n}") }).find(|id| !store.contains_key(id)).unwrap_or(first)
}

/// Core: register a Dropbox shared-link as a `dropboxlink_*` account (verify the
/// borrowed token resolves it, then store {url, base}). Shared by the
/// `add_dropbox_link` command.
pub fn create_dropbox_link(
    app: &AppHandle,
    conn: &RcConnection,
    base_account_id: &str,
    label: &str,
    url: &str,
) -> Result<Account, String> {
    if parse_remote(base_account_id).map(|a| a.provider) != Some("dropbox".to_string()) {
        return Err("base account must be a Dropbox account".into());
    }
    let url = url.trim().to_string();
    if !url.contains("dropbox.com") {
        return Err("not a Dropbox share link".into());
    }
    // Fail fast: verify the borrowed token can actually resolve the link.
    let token = crate::drive::dropbox_access_token(conn, base_account_id)?;
    api_post(&token, GET_METADATA, &json!({ "url": url }))
        .map_err(|e| format!("couldn't open that link: {e}"))?;

    let mut store = load_store(app);
    let remote = id_for(&store, label, &url);
    store.insert(remote.clone(), LinkInfo { url, base: base_account_id.to_string() });
    save_store(app, &store)?;
    parse_remote(&remote).ok_or_else(|| format!("bad remote name: {remote}"))
}

/// Add a Dropbox shared-folder link as a browseable account. Reuses a connected
/// Dropbox account's token (no extra sign-in, nothing copied into your Dropbox).
#[tauri::command]
pub async fn add_dropbox_link(app: AppHandle, rclone: tauri::State<'_, RcloneState>, base_account_id: String, label: String, url: String) -> Result<Account, String> {
    let conn = crate::cloudcopy::connection(&rclone)?;
    tauri::async_runtime::spawn_blocking(move || create_dropbox_link(&app, &conn, &base_account_id, &label, &url))
        .await
        .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_link_added_again_is_the_same_one_and_another_with_its_name_is_not() {
        let link = |u: &str| LinkInfo { url: u.into(), base: "dropbox_a".into() };
        let store = HashMap::from([
            ("dropboxlink_raw".to_string(), link("https://www.dropbox.com/scl/fo/one/x?rlkey=k&st=1&dl=0")),
            ("dropboxlink_raw_2".to_string(), link("https://www.dropbox.com/scl/fo/two/x?rlkey=k")),
        ]);
        assert_eq!(id_for(&store, "Anything", "https://www.dropbox.com/scl/fo/one/x?rlkey=k&st=9&e=1&dl=0"), "dropboxlink_raw");
        assert_eq!(id_for(&store, "RAW", "https://www.dropbox.com/scl/fo/three/x?rlkey=k"), "dropboxlink_raw_3");
        assert_eq!(id_for(&store, "Day one", "https://www.dropbox.com/scl/fo/three/x?rlkey=k"), "dropboxlink_day_one");
    }

    #[test]
    fn a_link_that_leaves_its_paths_out_is_read_to_the_bottom() {
        // What Dropbox answers for somebody else's link: names only.
        let list = |dir: &str| {
            Ok(match dir {
                "" => vec![json!({ ".tag": "folder", "name": "PARTY" }), json!({ ".tag": "file", "name": "notes.txt", "size": 3 })],
                "/PARTY" => vec![json!({ ".tag": "folder", "name": "AUDIO" })],
                "/PARTY/AUDIO" => vec![json!({ ".tag": "file", "name": "a.wav", "size": 1234, "server_modified": "2026-01-02T03:04:05Z", "path_display": "/Work/PARTY/AUDIO/a.wav" })],
                other => return Err(format!("asked for {other}")),
            })
        };
        let all = walk(&list).unwrap();
        assert_eq!(all.iter().map(|v| v["Path"].as_str().unwrap()).collect::<Vec<_>>(), ["PARTY", "notes.txt", "PARTY/AUDIO", "PARTY/AUDIO/a.wav"]);
        assert_eq!((all[0]["IsDir"].clone(), all[0]["Size"].clone()), (json!(true), json!(-1)));
        assert_eq!((all[3]["Size"].clone(), all[3]["ModTime"].clone()), (json!(1234), json!("2026-01-02T03:04:05Z")));
    }

    #[test]
    fn skips_what_has_no_name_and_unknown_tags() {
        assert!(map_entry(&json!({ ".tag": "folder", "name": "" }), "").is_none());
        assert!(map_entry(&json!({ ".tag": "deleted", "name": "x" }), "").is_none());
    }
}
