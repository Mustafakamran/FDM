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

/// Where a link's folder (or the folder holding its file) is in one of the user's own accounts.
#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct OwnFolder {
    pub account_id: String,
    /// Dropbox: the folder's path. Google Drive: "" (its place is found by `folder_id`).
    pub path: String,
    pub folder_id: String,
}

#[derive(Serialize, Clone, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct LinkContents {
    pub name: String,
    pub folder: Option<OwnFolder>,
    /// Newest first.
    pub files: Vec<LinkFile>,
}

/// The same link however it was copied: `st` and `dl` change on every copy.
pub(crate) fn stable_url(url: &str) -> String {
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

/// What a folder holds at its top level, to tell whether two folders are the same one.
fn fingerprint(entries: &[Value]) -> Vec<(String, i64)> {
    let mut v: Vec<(String, i64)> = entries.iter().map(|e| (text(e, "name").to_lowercase(), e["size"].as_i64().unwrap_or(-1))).collect();
    v.sort();
    v
}

/// One folder's entries, every page of them (up to MAX_FILES).
fn dropbox_list(client: &reqwest::blocking::Client, token: &str, args: Value) -> Result<Option<Vec<Value>>, String> {
    let Some(mut page) = dropbox_post(client, token, "files/list_folder", &args)? else { return Ok(None) };
    let mut out: Vec<Value> = Vec::new();
    loop {
        out.extend(page["entries"].as_array().into_iter().flatten().cloned());
        if !page["has_more"].as_bool().unwrap_or(false) || out.len() >= MAX_FILES {
            return Ok(Some(out));
        }
        page = dropbox_post(client, token, "files/list_folder/continue", &json!({ "cursor": page["cursor"] }))?
            .ok_or("Dropbox stopped listing this link's folder")?;
    }
}

/// The link's file or folder in this account, by the link's own path or id: never a guess.
fn dropbox_own_path(client: &reqwest::blocking::Client, token: &str, meta: &Value) -> Option<String> {
    ["path_lower", "id"].iter().filter_map(|k| meta[*k].as_str()).filter(|p| !p.is_empty()).find_map(|p| {
        let m = dropbox_post(client, token, "files/get_metadata", &json!({ "path": p })).ok().flatten()?;
        m["path_display"].as_str().map(|s| s.trim_start_matches('/').to_string())
    })
}

/// A folder with the link's name and exactly its contents, when Dropbox doesn't say it's this one
/// (a folder shared by a teammate and kept in the user's account).
fn dropbox_same_folder(client: &reqwest::blocking::Client, token: &str, name: &str, want: &[(String, i64)]) -> Option<String> {
    if want.is_empty() {
        return None;
    }
    let found = dropbox_post(client, token, "files/search_v2", &json!({ "query": name, "options": { "filename_only": true, "max_results": 20, "file_categories": ["folder"] } })).ok().flatten()?;
    found["matches"].as_array()?.iter().map(|m| &m["metadata"]["metadata"]).filter(|m| text(m, "name").eq_ignore_ascii_case(name)).take(5).find_map(|m| {
        let path = m["path_lower"].as_str()?;
        let here = dropbox_list(client, token, json!({ "path": path })).ok().flatten()?;
        (fingerprint(&here) == want).then(|| text(m, "path_display").trim_start_matches('/').to_string())
    })
}

fn parent(path: &str) -> String {
    path.rsplit_once('/').map(|(d, _)| d.to_string()).unwrap_or_default()
}

/// A Dropbox link, read by one of the user's accounts.
struct Opened {
    /// Every connected account and its token.
    accounts: Vec<(String, String)>,
    /// The one that reads the link (the owner, when there is one).
    reader: usize,
    meta: Value,
    name: String,
    is_file: bool,
    /// The account that has the folder (or file) itself, and where.
    own: Option<(usize, String)>,
    /// The link's top level; empty for a file.
    top: Vec<Value>,
}

/// `whose`: also find out whether one of the accounts has it, which asks each of them.
fn dropbox_open(app: &AppHandle, conn: &RcConnection, client: &reqwest::blocking::Client, url: &str, whose: bool) -> Result<Opened, String> {
    let names = accounts_with_prefix(conn, "dropbox")?;
    if names.is_empty() {
        return Err("Connect a Dropbox account to open this link in FDM".into());
    }
    let accounts: Vec<(String, String)> = names.into_iter().filter_map(|a| fetch_token(conn, Kind::Dropbox, &a).ok().map(|t| (a, t))).collect();
    // Any account can read the link; the one that has the folder itself is where it opens.
    let mut reader: Option<(usize, Value)> = None;
    let mut own: Option<(usize, String)> = None;
    for (i, acct) in accounts.iter().enumerate() {
        let Ok(Some(meta)) = dropbox_post(client, &acct.1, "sharing/get_shared_link_metadata", &json!({ "url": url })) else { continue };
        if !whose {
            reader = Some((i, meta));
            break;
        }
        if let Some(path) = dropbox_own_path(client, &acct.1, &meta) {
            own = Some((i, path));
            reader = Some((i, meta));
            break;
        }
        reader.get_or_insert((i, meta));
    }
    let Some((reader, meta)) = reader else {
        return Err("Dropbox couldn't open this link. It may have been removed or need access.".into());
    };
    let name = text(&meta, "name");
    let is_file = meta[".tag"] == "file";
    let top = if is_file { Vec::new() } else { dropbox_list(client, &accounts[reader].1, json!({ "path": "", "shared_link": { "url": url } }))?.ok_or("Dropbox couldn't list this link's folder")? };
    if whose && own.is_none() {
        // A copy FDM made of this link, as long as it's still there.
        own = crate::linkcopy::copy_of(app, url).into_iter().find_map(|(acct, path)| {
            let i = accounts.iter().position(|a| a.0 == acct)?;
            dropbox_post(client, &accounts[i].1, "files/get_metadata", &json!({ "path": format!("/{path}") })).ok().flatten()?;
            Some((i, path))
        });
    }
    if whose && own.is_none() && !is_file {
        let want = fingerprint(&top);
        own = accounts.iter().enumerate().find_map(|(i, a)| dropbox_same_folder(client, &a.1, &name, &want).map(|p| (i, p)));
    }
    Ok(Opened { accounts, reader, meta, name, is_file, own, top })
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LinkTop {
    name: String,
    is_file: bool,
    /// What the link can be browsed and played as; it's not one of the user's Shared Links.
    account_id: String,
    /// The first folder, the way rclone lists one.
    items: Vec<Value>,
}

/// A Dropbox link's name and first folder, as quickly as they can be had.
#[tauri::command]
pub async fn link_open(app: AppHandle, state: tauri::State<'_, RcloneState>, url: String) -> Result<LinkTop, String> {
    let conn = connection(&state)?;
    tauri::async_runtime::spawn_blocking(move || {
        let o = dropbox_open(&app, &conn, &http()?, &url, false)?;
        let id = link_id(&url);
        crate::dropbox::remember_review_link(&app, &id, &url, &o.accounts[o.reader].0)?;
        let list = if o.is_file { std::slice::from_ref(&o.meta) } else { &o.top[..] };
        let items = list.iter().map(|e| {
            let dir = e[".tag"] == "folder";
            json!({ "Name": text(e, "name"), "Path": text(e, "name"), "Size": if dir { -1 } else { e["size"].as_i64().unwrap_or(0) }, "IsDir": dir, "ModTime": text(e, "server_modified"), "MimeType": "" })
        }).collect();
        Ok(LinkTop { name: o.name, is_file: o.is_file, account_id: id, items })
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Where a Dropbox link's folder is in the user's own accounts, if it's in one.
#[tauri::command]
pub async fn link_own(app: AppHandle, state: tauri::State<'_, RcloneState>, url: String) -> Result<Option<OwnFolder>, String> {
    let conn = connection(&state)?;
    tauri::async_runtime::spawn_blocking(move || {
        let o = dropbox_open(&app, &conn, &http()?, &url, true)?;
        Ok(o.own.map(|(i, p)| OwnFolder { account_id: o.accounts[i].0.clone(), path: if o.is_file { parent(&p) } else { p }, folder_id: String::new() }))
    })
    .await
    .map_err(|e| e.to_string())?
}

fn dropbox_contents(app: &AppHandle, conn: &RcConnection, url: &str) -> Result<LinkContents, String> {
    let client = http()?;
    let Opened { accounts, reader, meta, name, is_file, own, top } = dropbox_open(app, conn, &client, url, true)?;
    let read_as = &accounts[reader];
    let own = own.map(|(i, p)| (&accounts[i], p));
    let list = |dir: &str| dropbox_list(&client, &read_as.1, json!({ "path": format!("/{dir}"), "shared_link": { "url": url } }));

    let id = match &own {
        Some((a, _)) => a.0.clone(),
        None => {
            let id = link_id(url);
            crate::dropbox::remember_review_link(app, &id, url, &read_as.0)?;
            id
        }
    };
    let file = |v: &Value, path: String| LinkFile {
        account_id: id.clone(),
        path,
        name: text(v, "name"),
        file_id: String::new(),
        size: v["size"].as_i64().unwrap_or(0),
        modified: text(v, "server_modified"),
    };
    let root = own.as_ref().map(|(_, p)| p.clone());
    let folder = own.as_ref().map(|(a, p)| OwnFolder { account_id: a.0.clone(), path: if is_file { parent(p) } else { p.clone() }, folder_id: String::new() });
    if is_file {
        return Ok(LinkContents { files: vec![file(&meta, root.unwrap_or_else(|| name.clone()))], name, folder });
    }
    let mut files = Vec::new();
    let mut queue: VecDeque<(String, Option<Vec<Value>>)> = VecDeque::from([(String::new(), Some(top))]);
    let mut read = 0;
    while let Some((dir, entries)) = queue.pop_front() {
        read += 1;
        if read > MAX_FOLDERS || files.len() >= MAX_FILES {
            break;
        }
        let entries = match entries {
            Some(e) => e,
            None => list(&dir)?.unwrap_or_default(),
        };
        for e in &entries {
            // Built from names: the path in the reply isn't always relative to the link.
            let rel = join(&dir, &text(e, "name"));
            match e[".tag"].as_str() {
                Some("folder") => queue.push_back((rel, None)),
                Some("file") => files.push(file(e, root.as_deref().map_or(rel.clone(), |r| join(r, &rel)))),
                _ => {}
            }
        }
    }
    Ok(LinkContents { name, folder, files })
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

fn drive_contents(conn: &RcConnection, url: &str) -> Result<LinkContents, String> {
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
        return Ok(LinkContents { name: text(&root, "name"), folder: None, files: vec![file(&root, id, text(&root, "name"))] });
    }
    let folder = Some(OwnFolder { account_id: acct.clone(), path: String::new(), folder_id: id.clone() });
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
    Ok(LinkContents { name: text(&root, "name"), folder, files: out })
}

/// What is behind a Dropbox or Google Drive link, and where that folder is in the user's own accounts.
#[tauri::command]
pub async fn review_link_files(app: AppHandle, state: tauri::State<'_, RcloneState>, url: String) -> Result<LinkContents, String> {
    let conn = connection(&state)?;
    tauri::async_runtime::spawn_blocking(move || {
        let mut c = if url.contains("dropbox.com/") { dropbox_contents(&app, &conn, &url)? } else { drive_contents(&conn, &url)? };
        c.files.sort_by(|a, b| b.modified.cmp(&a.modified));
        Ok(c)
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
    fn only_a_folder_with_the_same_contents_counts_as_the_same() {
        let a = [json!({"name": "Film.mp4", "size": 10}), json!({"name": "Songs"})];
        let same = [json!({"name": "songs"}), json!({"name": "film.MP4", "size": 10})];
        assert_eq!(fingerprint(&a), fingerprint(&same));
        assert_ne!(fingerprint(&a), fingerprint(&[json!({"name": "Film.mp4", "size": 11}), json!({"name": "Songs"})]));
        assert_eq!(parent("A/B/film.mp4"), "A/B");
        assert_eq!(parent("film.mp4"), "");
    }

    #[test]
    fn drive_ids_come_from_every_link_form() {
        for u in ["https://drive.google.com/drive/folders/1AbC_d-EfGhIj?usp=sharing", "https://drive.google.com/file/d/1AbC_d-EfGhIj/view", "https://drive.google.com/open?id=1AbC_d-EfGhIj&x=1"] {
            assert_eq!(drive_id(u).as_deref(), Some("1AbC_d-EfGhIj"));
        }
        assert_eq!(drive_id("https://drive.google.com/drive/my-drive"), None);
    }
}
