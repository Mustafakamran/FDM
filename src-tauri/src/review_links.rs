//! The videos behind a link an editor posted on a project's Notion card, so they can be reviewed in
//! FDM. Read-only: nothing is added to the user's Dropbox or Drive, shared, or made public.
//!
//! A file that is already in one of the user's accounts is returned as that account's file. Otherwise
//! a Dropbox link plays through a remembered link id (`dropboxlink_rv<hash>`, see `dropbox::link_info`)
//! that never shows among the Shared Links.

use crate::cloudcopy::{accounts_with_prefix, connection, dropbox_post, http};
use crate::provider::{fetch_token, Kind};
use crate::rclone::supervisor::{RcConnection, RcloneState};
use serde::Serialize;
use serde_json::{json, Value};
use std::collections::VecDeque;
use tauri::AppHandle;

/// A link is a delivery folder, not a library: stop well before walking somebody's whole archive.
const MAX_FOLDERS: usize = 40;
const MAX_FILES: usize = 400;

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct LinkFile {
    pub account_id: String,
    pub path: String,
    pub name: String,
    pub file_id: String,
    pub size: i64,
    /// ISO, "" when unknown.
    pub modified: String,
}

/// The same link however it was copied: `st` and `dl` change on every copy.
fn stable_url(url: &str) -> String {
    let (base, query) = url.trim().split_once('?').unwrap_or((url.trim(), ""));
    let mut keep: Vec<&str> = query.split('&').filter(|p| !p.is_empty() && !matches!(p.split('=').next(), Some("st" | "dl" | "raw" | "e"))).collect();
    keep.sort_unstable();
    if keep.is_empty() { base.to_string() } else { format!("{base}?{}", keep.join("&")) }
}

/// FNV-1a: the id has to be the same on every run (reviews are saved under it).
fn link_id(url: &str) -> String {
    let h = stable_url(url).bytes().fold(0xcbf2_9ce4_8422_2325u64, |h, b| (h ^ b as u64).wrapping_mul(0x0100_0000_01b3));
    format!("dropboxlink_rv{h:016x}")
}

fn text(v: &Value, k: &str) -> String {
    v[k].as_str().unwrap_or("").to_string()
}

fn join(dir: &str, name: &str) -> String {
    if dir.is_empty() { name.to_string() } else { format!("{dir}/{name}") }
}

fn dropbox_files(app: &AppHandle, conn: &RcConnection, url: &str) -> Result<Vec<LinkFile>, String> {
    let client = http()?;
    let accounts = accounts_with_prefix(conn, "dropbox")?;
    if accounts.is_empty() {
        return Err("Connect a Dropbox account to open this link in FDM".into());
    }
    let mut found: Option<(String, String, Value)> = None;
    // The account that has the file itself comes first; any other can still read the link.
    let mut own: Option<String> = None;
    for acct in accounts {
        let Ok(token) = fetch_token(conn, Kind::Dropbox, &acct) else { continue };
        let Ok(Some(meta)) = dropbox_post(&client, &token, "sharing/get_shared_link_metadata", &json!({ "url": url })) else { continue };
        // `path_lower` is only there when it's in this account; make sure it really opens there.
        let here = meta["path_lower"].as_str().filter(|p| !p.is_empty()).and_then(|p| {
            let m = dropbox_post(&client, &token, "files/get_metadata", &json!({ "path": p })).ok().flatten()?;
            m["path_display"].as_str().map(|s| s.trim_start_matches('/').to_string())
        });
        if here.is_some() {
            own = here;
            found = Some((acct, token, meta));
            break;
        }
        if found.is_none() {
            found = Some((acct, token, meta));
        }
    }
    let Some((acct, token, meta)) = found else {
        return Err("Dropbox couldn't open this link. It may have been removed or need access.".into());
    };
    let id = if own.is_some() { acct.clone() } else { link_id(url) };
    if own.is_none() {
        crate::dropbox::remember_review_link(app, &id, url, &acct)?;
    }
    let file = |v: &Value, path: String| LinkFile {
        account_id: id.clone(),
        path,
        name: text(v, "name"),
        file_id: String::new(),
        size: v["size"].as_i64().unwrap_or(0),
        modified: text(v, "server_modified"),
    };
    if meta[".tag"] == "file" {
        let path = own.unwrap_or_else(|| text(&meta, "name"));
        return Ok(vec![file(&meta, path)]);
    }
    let mut out = Vec::new();
    let mut queue = VecDeque::from([String::new()]);
    let mut read = 0;
    while let Some(dir) = queue.pop_front() {
        read += 1;
        if read > MAX_FOLDERS || out.len() >= MAX_FILES {
            break;
        }
        let path = if dir.is_empty() { String::new() } else { format!("/{dir}") };
        let mut page = dropbox_post(&client, &token, "files/list_folder", &json!({ "path": path, "shared_link": { "url": url } }))?
            .ok_or("Dropbox couldn't list this link's folder")?;
        loop {
            for e in page["entries"].as_array().into_iter().flatten() {
                // Built from names: the path in the reply isn't always relative to the link.
                let rel = join(&dir, &text(e, "name"));
                match e[".tag"].as_str() {
                    Some("folder") => queue.push_back(rel),
                    Some("file") => out.push(file(e, own.as_deref().map_or(rel.clone(), |root| join(root, &rel)))),
                    _ => {}
                }
            }
            if !page["has_more"].as_bool().unwrap_or(false) || out.len() >= MAX_FILES {
                break;
            }
            page = dropbox_post(&client, &token, "files/list_folder/continue", &json!({ "cursor": page["cursor"] }))?
                .ok_or("Dropbox stopped listing this link's folder")?;
        }
    }
    Ok(out)
}

/// The file or folder id in a Google Drive link.
fn drive_id(url: &str) -> Option<String> {
    let after = |mark: &str| url.split_once(mark).map(|(_, r)| r);
    let raw = after("/folders/").or_else(|| after("/d/")).or_else(|| after("?id=")).or_else(|| after("&id="))?;
    let id: String = raw.chars().take_while(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_')).collect();
    (id.len() >= 10).then_some(id)
}

const DRIVE: &str = "https://www.googleapis.com/drive/v3/files";
const FIELDS: &str = "id,name,mimeType,size,modifiedTime,shortcutDetails(targetId,targetMimeType)";
const FOLDER: &str = "application/vnd.google-apps.folder";

fn drive_files(conn: &RcConnection, url: &str) -> Result<Vec<LinkFile>, String> {
    let id = drive_id(url).ok_or("This isn't a Google Drive file or folder link")?;
    let client = http()?;
    let get = |token: &str, path: &str, query: &[(&str, &str)]| -> Option<Value> {
        let query: String = query.iter().map(|(k, v)| format!("&{k}={}", crate::drive::enc(v))).collect();
        let r = client.get(format!("{DRIVE}{path}?supportsAllDrives=true{query}")).bearer_auth(token).send().ok()?;
        if r.status().is_success() { r.json().ok() } else { None }
    };
    let accounts = accounts_with_prefix(conn, "drive")?;
    if accounts.is_empty() {
        return Err("Connect a Google Drive account to open this link in FDM".into());
    }
    let Some((acct, token, root)) = accounts.into_iter().find_map(|a| {
        let t = fetch_token(conn, Kind::Drive, &a).ok()?;
        let v = get(&t, &format!("/{id}"), &[("fields", FIELDS)])?;
        Some((a, t, v))
    }) else {
        return Err("None of your Google accounts can open this link".into());
    };
    let file = |v: &Value, id: String, path: String| LinkFile {
        account_id: acct.clone(),
        path,
        name: text(v, "name"),
        file_id: id,
        size: v["size"].as_str().and_then(|s| s.parse().ok()).unwrap_or(0),
        modified: text(v, "modifiedTime"),
    };
    if root["mimeType"] != FOLDER {
        return Ok(vec![file(&root, id, text(&root, "name"))]);
    }
    let mut out = Vec::new();
    let mut queue = VecDeque::from([(id, text(&root, "name"))]);
    let mut seen = std::collections::HashSet::new();
    while let Some((folder, dir)) = queue.pop_front() {
        if !seen.insert(folder.clone()) {
            continue;
        }
        if seen.len() > MAX_FOLDERS || out.len() >= MAX_FILES {
            break;
        }
        let q = format!("'{folder}' in parents and trashed = false");
        let fields = format!("nextPageToken,files({FIELDS})");
        let mut cursor = String::new();
        loop {
            let mut query = vec![("q", q.as_str()), ("fields", fields.as_str()), ("pageSize", "200"), ("includeItemsFromAllDrives", "true")];
            if !cursor.is_empty() {
                query.push(("pageToken", cursor.as_str()));
            }
            let page = get(&token, "", &query).ok_or("Google Drive couldn't list this link's folder")?;
            for f in page["files"].as_array().into_iter().flatten() {
                let (mut fid, mut mime) = (text(f, "id"), text(f, "mimeType"));
                if let Some(target) = f["shortcutDetails"]["targetId"].as_str() {
                    fid = target.to_string();
                    mime = text(&f["shortcutDetails"], "targetMimeType");
                }
                let path = join(&dir, &text(f, "name"));
                if mime == FOLDER {
                    queue.push_back((fid, path));
                } else {
                    out.push(file(f, fid, path));
                }
            }
            match page["nextPageToken"].as_str() {
                Some(n) if out.len() < MAX_FILES => cursor = n.to_string(),
                _ => break,
            }
        }
    }
    Ok(out)
}

/// Every file behind a Dropbox or Google Drive link, newest first.
#[tauri::command]
pub async fn review_link_files(app: AppHandle, state: tauri::State<'_, RcloneState>, url: String) -> Result<Vec<LinkFile>, String> {
    let conn = connection(&state)?;
    tauri::async_runtime::spawn_blocking(move || {
        let mut files = if url.contains("dropbox.com/") { dropbox_files(&app, &conn, &url)? } else { drive_files(&conn, &url)? };
        files.sort_by(|a, b| b.modified.cmp(&a.modified));
        Ok(files)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_link_keeps_its_id_however_it_was_copied() {
        let a = link_id("https://www.dropbox.com/scl/fo/abc/xyz?rlkey=k1&st=m6978o4n&dl=0");
        assert_eq!(a, link_id(" https://www.dropbox.com/scl/fo/abc/xyz?rlkey=k1&st=yihd72u8&dl=1 "));
        assert_ne!(a, link_id("https://www.dropbox.com/scl/fo/abd/xyz?rlkey=k1"));
        assert_eq!(crate::provider::kind_of(&a), Kind::DropboxLink);
    }

    #[test]
    fn drive_ids_come_from_every_link_form() {
        for u in ["https://drive.google.com/drive/folders/1AbC_d-EfGhIj?usp=sharing", "https://drive.google.com/file/d/1AbC_d-EfGhIj/view", "https://drive.google.com/open?id=1AbC_d-EfGhIj&x=1"] {
            assert_eq!(drive_id(u).as_deref(), Some("1AbC_d-EfGhIj"));
        }
        assert_eq!(drive_id("https://drive.google.com/drive/my-drive"), None);
    }
}
