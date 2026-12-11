//! Sharing permissions for Google Drive and Dropbox files and folders: who has access, inviting
//! people, changing or removing their access, and the link's general access. One model for both
//! providers (`ShareInfo`); each provider's API replies are mapped by pure functions (tested
//! below), the HTTP calls stay thin.

use crate::drive::{drive_access_token, dropbox_access_token};
use crate::rclone::supervisor::{RcConnection, RcloneState};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

/// The item being shared (as listed: rclone path, Drive file id, folder or file).
#[derive(Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct ShareItem {
    pub path: String,
    #[serde(default)]
    pub id: String,
    pub is_dir: bool,
}

/// Someone with access. `role`: "owner" | "editor" | "commenter" | "viewer".
#[derive(Serialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Person {
    /// The provider's handle for this person's access (Drive permission id / Dropbox account id
    /// or email for a pending invite).
    pub id: String,
    pub name: String,
    pub email: String,
    pub role: String,
    /// Invited but hasn't accepted yet (Dropbox).
    pub pending: bool,
    pub is_you: bool,
}

/// The link: "restricted" (only people added) or "anyone" (anyone with the link), and its role.
#[derive(Serialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct LinkAccess {
    pub access: String,
    pub role: String,
    pub url: String,
}

#[derive(Serialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ShareInfo {
    pub people: Vec<Person>,
    pub link: LinkAccess,
    /// You may invite / change / remove (Drive: canShare; Dropbox: you own or edit it).
    pub can_manage: bool,
    /// Roles this item can grant (Drive: viewer/commenter/editor; Dropbox: viewer/editor).
    pub roles: Vec<String>,
}

fn conn_of(rclone: &tauri::State<'_, RcloneState>) -> Result<RcConnection, String> {
    rclone
        .connection
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .clone()
        .ok_or_else(|| "rclone not started".to_string())
}

fn is_dropbox(account_id: &str) -> bool {
    account_id.starts_with("dropbox_")
}

fn client() -> reqwest::blocking::Client {
    reqwest::blocking::Client::builder()
        .timeout(std::time::Duration::from_secs(30))
        .build()
        .unwrap_or_else(|_| reqwest::blocking::Client::new())
}

/// Send, and turn a non-2xx into a readable error that keeps the provider's reason.
fn send(req: reqwest::blocking::RequestBuilder) -> Result<Value, String> {
    let resp = req.send().map_err(|e| e.to_string())?;
    let status = resp.status();
    let text = resp.text().unwrap_or_default();
    if !status.is_success() {
        let v: Value = serde_json::from_str(&text).unwrap_or(Value::Null);
        let why = v
            .pointer("/error/message")
            .and_then(|m| m.as_str())
            .or_else(|| v.get("error_summary").and_then(|m| m.as_str()))
            .map(str::to_string)
            .unwrap_or_else(|| text.chars().take(200).collect());
        return Err(friendly(status.as_u16(), &why));
    }
    if text.trim().is_empty() {
        return Ok(Value::Null);
    }
    serde_json::from_str(&text).map_err(|e| e.to_string())
}

/// Plain-language versions of the errors people actually hit.
fn friendly(status: u16, why: &str) -> String {
    let w = why.to_ascii_lowercase();
    if w.contains("missing_scope") || (w.contains("insufficient") && w.contains("scope")) {
        return "This account's connection doesn't allow changing sharing. Reconnect the account to grant it.".into();
    }
    if status == 403 || w.contains("insufficientfilepermissions") || w.contains("no_permission") || w.contains("access_denied") {
        return "You don't have permission to change who can access this.".into();
    }
    if w.contains("invalid_email") || w.contains("invalid email") || w.contains("invalidsharingrequest") {
        return format!("That email address can't be invited: {why}");
    }
    format!("Sharing failed ({status}): {why}")
}


/// `base?k=v&...` with the values percent-encoded (reqwest here is built without `query`).
fn with_q(base: &str, q: &[(&str, &str)]) -> String {
    let enc = |v: &str| {
        v.bytes()
            .map(|b| match b {
                b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => (b as char).to_string(),
                _ => format!("%{b:02X}"),
            })
            .collect::<String>()
    };
    let parts: Vec<String> = q.iter().map(|(k, v)| format!("{k}={}", enc(v))).collect();
    format!("{base}?{}", parts.join("&"))
}

// ---------------------------------------------------------------------------------------------
// Google Drive

const DRIVE: &str = "https://www.googleapis.com/drive/v3/files";

fn drive_role(r: &str) -> &'static str {
    match r {
        "owner" => "owner",
        "organizer" | "fileOrganizer" | "writer" => "editor",
        "commenter" => "commenter",
        _ => "viewer",
    }
}

fn drive_role_out(r: &str) -> &'static str {
    match r {
        "editor" => "writer",
        "commenter" => "commenter",
        _ => "reader",
    }
}

/// Drive's permissions list + file fields + your email → the shared model.
pub fn parse_drive(perms: &Value, file: &Value, me: &str) -> ShareInfo {
    let mut people = Vec::new();
    let mut link = LinkAccess { access: "restricted".into(), role: "viewer".into(), url: String::new() };
    for p in perms.get("permissions").and_then(|a| a.as_array()).into_iter().flatten() {
        if p.get("deleted").and_then(|d| d.as_bool()) == Some(true) {
            continue;
        }
        let kind = p.get("type").and_then(|t| t.as_str()).unwrap_or("");
        let role = drive_role(p.get("role").and_then(|r| r.as_str()).unwrap_or(""));
        let id = p.get("id").and_then(|i| i.as_str()).unwrap_or("").to_string();
        match kind {
            "anyone" => {
                link.access = "anyone".into();
                link.role = role.to_string();
            }
            "user" | "group" => {
                let email = p.get("emailAddress").and_then(|e| e.as_str()).unwrap_or("").to_string();
                let name = p.get("displayName").and_then(|n| n.as_str()).unwrap_or(&email).to_string();
                let is_you = !me.is_empty() && email.eq_ignore_ascii_case(me);
                people.push(Person { id, name, email, role: role.to_string(), pending: false, is_you });
            }
            "domain" => {
                let domain = p.get("domain").and_then(|d| d.as_str()).unwrap_or("").to_string();
                people.push(Person { id, name: format!("Anyone at {domain}"), email: domain, role: role.to_string(), pending: false, is_you: false });
            }
            _ => {}
        }
    }
    // Owner first, then you, then everyone else by name.
    people.sort_by_key(|p| (p.role != "owner", !p.is_you, p.name.to_ascii_lowercase()));
    link.url = file.get("webViewLink").and_then(|u| u.as_str()).unwrap_or("").to_string();
    let can_manage = file.pointer("/capabilities/canShare").and_then(|c| c.as_bool()).unwrap_or(false);
    ShareInfo { people, link, can_manage, roles: vec!["viewer".into(), "commenter".into(), "editor".into()] }
}

fn drive_get(conn: &RcConnection, account: &str, item: &ShareItem) -> Result<ShareInfo, String> {
    let fid = drive_id(item)?;
    let tok = drive_access_token(conn, account)?;
    let c = client();
    let perms = send(
        c.get(with_q(&format!("{DRIVE}/{fid}/permissions"), &[("supportsAllDrives", "true"), ("fields", "permissions(id,type,role,emailAddress,displayName,domain,deleted)")]))
            .bearer_auth(&tok),
    )?;
    let file = send(
        c.get(with_q(&format!("{DRIVE}/{fid}"), &[("supportsAllDrives", "true"), ("fields", "webViewLink,capabilities(canShare)")]))
            .bearer_auth(&tok),
    )?;
    let me = send(c.get(with_q(&"https://www.googleapis.com/drive/v3/about", &[("fields", "user(emailAddress)")])).bearer_auth(&tok))
        .ok()
        .and_then(|v| v.pointer("/user/emailAddress").and_then(|e| e.as_str()).map(str::to_string))
        .unwrap_or_default();
    Ok(parse_drive(&perms, &file, &me))
}

fn drive_id(item: &ShareItem) -> Result<String, String> {
    // rclone reports a shortcut as "targetId\tshortcutId": share the target.
    let id = item.id.split('\t').next().unwrap_or("").trim().to_string();
    if id.is_empty() {
        return Err("This item has no Google Drive id.".into());
    }
    Ok(id)
}

// ---------------------------------------------------------------------------------------------
// Dropbox

const DBX: &str = "https://api.dropboxapi.com/2";

fn dbx_path(p: &str) -> String {
    format!("/{}", p.trim_start_matches('/'))
}

fn dbx_role(tag: &str) -> &'static str {
    match tag {
        "owner" => "owner",
        "editor" => "editor",
        _ => "viewer",
    }
}

fn dbx_call(c: &reqwest::blocking::Client, tok: &str, endpoint: &str, body: Value) -> Result<Value, String> {
    send(c.post(format!("{DBX}/{endpoint}")).bearer_auth(tok).json(&body))
}

/// Dropbox members (folder or file listing: users + pending invitees) → people.
pub fn parse_dropbox_members(v: &Value, my_account_id: &str) -> Vec<Person> {
    let mut people = Vec::new();
    for u in v.get("users").and_then(|a| a.as_array()).into_iter().flatten() {
        let role = dbx_role(u.pointer("/access_type/.tag").and_then(|t| t.as_str()).unwrap_or(""));
        let acc = u.pointer("/user/account_id").and_then(|a| a.as_str()).unwrap_or("").to_string();
        let email = u.pointer("/user/email").and_then(|e| e.as_str()).unwrap_or("").to_string();
        let name = u.pointer("/user/display_name").and_then(|n| n.as_str()).unwrap_or(&email).to_string();
        let is_you = !my_account_id.is_empty() && acc == my_account_id;
        people.push(Person { id: acc, name, email, role: role.to_string(), pending: false, is_you });
    }
    for i in v.get("invitees").and_then(|a| a.as_array()).into_iter().flatten() {
        let role = dbx_role(i.pointer("/access_type/.tag").and_then(|t| t.as_str()).unwrap_or(""));
        let email = i.pointer("/invitee/email").and_then(|e| e.as_str()).unwrap_or("").to_string();
        if email.is_empty() {
            continue;
        }
        people.push(Person { id: email.clone(), name: email.clone(), email, role: role.to_string(), pending: true, is_you: false });
    }
    people.sort_by_key(|p| (p.role != "owner", !p.is_you, p.name.to_ascii_lowercase()));
    people
}

/// A Dropbox shared link's settings → link access.
pub fn parse_dropbox_link(links: &Value) -> LinkAccess {
    let first = links.get("links").and_then(|a| a.as_array()).and_then(|a| a.first());
    let Some(l) = first else {
        return LinkAccess { access: "restricted".into(), role: "viewer".into(), url: String::new() };
    };
    let url = l.get("url").and_then(|u| u.as_str()).unwrap_or("").to_string();
    // Newer accounts report the audience; older ones the resolved visibility.
    let audience = l
        .pointer("/link_permissions/effective_audience/.tag")
        .or_else(|| l.pointer("/link_permissions/resolved_visibility/.tag"))
        .and_then(|t| t.as_str())
        .unwrap_or("public");
    let access = if audience == "public" { "anyone" } else { "restricted" };
    let role = match l.pointer("/link_permissions/link_access_level/.tag").and_then(|t| t.as_str()) {
        Some("editor") => "editor",
        _ => "viewer",
    };
    LinkAccess { access: access.into(), role: role.into(), url }
}

struct DbxTarget {
    /// Shared folder id when the folder is (or is inside) a shared folder.
    folder_id: Option<String>,
    /// The item itself is a shared folder's root (only then can its members be managed).
    is_root: bool,
}

fn dbx_target(c: &reqwest::blocking::Client, tok: &str, item: &ShareItem) -> Result<DbxTarget, String> {
    let meta = dbx_call(c, tok, "files/get_metadata", json!({ "path": dbx_path(&item.path) }))?;
    let own = meta.get("shared_folder_id").and_then(|s| s.as_str()).map(str::to_string);
    if let Some(id) = own {
        return Ok(DbxTarget { folder_id: Some(id), is_root: true });
    }
    let parent = meta.pointer("/sharing_info/parent_shared_folder_id").and_then(|s| s.as_str()).map(str::to_string);
    Ok(DbxTarget { folder_id: parent, is_root: false })
}

fn dropbox_get(conn: &RcConnection, account: &str, item: &ShareItem) -> Result<ShareInfo, String> {
    let tok = dropbox_access_token(conn, account)?;
    let c = client();
    let me = dbx_call(&c, &tok, "users/get_current_account", Value::Null)
        .ok()
        .and_then(|v| v.get("account_id").and_then(|a| a.as_str()).map(str::to_string))
        .unwrap_or_default();
    let mut people = Vec::new();
    let mut can_manage = true;
    if item.is_dir {
        let t = dbx_target(&c, &tok, item)?;
        if let (true, Some(id)) = (t.is_root, &t.folder_id) {
            let v = dbx_call(&c, &tok, "sharing/list_folder_members", json!({ "shared_folder_id": id }))?;
            people = parse_dropbox_members(&v, &me);
            // Viewers can't change members.
            can_manage = people.iter().any(|p| p.is_you && p.role != "viewer");
        }
    } else {
        let v = dbx_call(&c, &tok, "sharing/list_file_members", json!({ "file": dbx_path(&item.path) }))?;
        people = parse_dropbox_members(&v, &me);
    }
    let links = dbx_call(&c, &tok, "sharing/list_shared_links", json!({ "path": dbx_path(&item.path), "direct_only": true }))?;
    Ok(ShareInfo { people, link: parse_dropbox_link(&links), can_manage, roles: vec!["viewer".into(), "editor".into()] })
}

/// The shared folder id for a folder, sharing it first when it isn't yet (Dropbox only adds
/// members to shared folders).
fn dbx_share_folder(c: &reqwest::blocking::Client, tok: &str, item: &ShareItem) -> Result<String, String> {
    let t = dbx_target(c, tok, item)?;
    if let (true, Some(id)) = (t.is_root, t.folder_id) {
        return Ok(id);
    }
    let v = dbx_call(c, tok, "sharing/share_folder", json!({ "path": dbx_path(&item.path), "force_async": false }))?;
    if let Some(id) = v.get("shared_folder_id").and_then(|s| s.as_str()) {
        return Ok(id.to_string());
    }
    // A big folder shares as a background job: wait for it.
    let job = v.get("async_job_id").and_then(|s| s.as_str()).ok_or_else(|| "Dropbox didn't share the folder.".to_string())?.to_string();
    for _ in 0..30 {
        std::thread::sleep(std::time::Duration::from_secs(1));
        let s = dbx_call(c, tok, "sharing/check_share_job_status", json!({ "async_job_id": job }))?;
        match s.get(".tag").and_then(|t| t.as_str()) {
            Some("complete") => {
                return s.get("shared_folder_id").and_then(|x| x.as_str()).map(str::to_string).ok_or_else(|| "Dropbox didn't return the shared folder.".into())
            }
            Some("failed") => return Err("Dropbox couldn't share this folder.".into()),
            _ => {}
        }
    }
    Err("Dropbox is still sharing this folder - try again in a moment.".into())
}

fn dbx_member(id: &str) -> Value {
    if id.contains('@') {
        json!({ ".tag": "email", "email": id })
    } else {
        json!({ ".tag": "dropbox_id", "dropbox_id": id })
    }
}

// ---------------------------------------------------------------------------------------------
// Commands

#[tauri::command]
pub async fn share_info(rclone: tauri::State<'_, RcloneState>, account_id: String, item: ShareItem) -> Result<ShareInfo, String> {
    let conn = conn_of(&rclone)?;
    tauri::async_runtime::spawn_blocking(move || {
        if is_dropbox(&account_id) {
            dropbox_get(&conn, &account_id, &item)
        } else {
            drive_get(&conn, &account_id, &item)
        }
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Invite people by email with a role, optionally with a message (and an email notification).
#[tauri::command]
pub async fn share_invite(
    rclone: tauri::State<'_, RcloneState>,
    account_id: String,
    item: ShareItem,
    emails: Vec<String>,
    role: String,
    message: String,
    notify: bool,
) -> Result<ShareInfo, String> {
    let conn = conn_of(&rclone)?;
    tauri::async_runtime::spawn_blocking(move || {
        let emails: Vec<String> = emails.into_iter().map(|e| e.trim().to_string()).filter(|e| !e.is_empty()).collect();
        if emails.is_empty() {
            return Err("Add at least one email address.".into());
        }
        if is_dropbox(&account_id) {
            let tok = dropbox_access_token(&conn, &account_id)?;
            let c = client();
            let level = if role == "editor" { "editor" } else { "viewer" };
            if item.is_dir {
                let id = dbx_share_folder(&c, &tok, &item)?;
                let members: Vec<Value> = emails.iter().map(|e| json!({ "member": dbx_member(e), "access_level": { ".tag": level } })).collect();
                let mut body = json!({ "shared_folder_id": id, "members": members, "quiet": !notify });
                if !message.trim().is_empty() {
                    body["custom_message"] = json!(message.trim());
                }
                dbx_call(&c, &tok, "sharing/add_folder_member", body)?;
            } else {
                let members: Vec<Value> = emails.iter().map(|e| dbx_member(e)).collect();
                let mut body = json!({ "file": dbx_path(&item.path), "members": members, "access_level": { ".tag": level }, "quiet": !notify });
                if !message.trim().is_empty() {
                    body["custom_message"] = json!(message.trim());
                }
                dbx_call(&c, &tok, "sharing/add_file_member", body)?;
            }
            dropbox_get(&conn, &account_id, &item)
        } else {
            let fid = drive_id(&item)?;
            let tok = drive_access_token(&conn, &account_id)?;
            let c = client();
            for email in &emails {
                let notify_s = notify.to_string();
                let msg = message.trim().to_string();
                let mut q: Vec<(&str, &str)> = vec![("supportsAllDrives", "true"), ("sendNotificationEmail", &notify_s)];
                if notify && !msg.is_empty() {
                    q.push(("emailMessage", &msg));
                }
                send(
                    c.post(with_q(&format!("{DRIVE}/{fid}/permissions"), &q))
                        .bearer_auth(&tok)
                        .json(&json!({ "type": "user", "role": drive_role_out(&role), "emailAddress": email })),
                )?;
            }
            drive_get(&conn, &account_id, &item)
        }
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Change someone's role, or remove their access (`role` = "remove").
#[tauri::command]
pub async fn share_update(
    rclone: tauri::State<'_, RcloneState>,
    account_id: String,
    item: ShareItem,
    person_id: String,
    role: String,
) -> Result<ShareInfo, String> {
    let conn = conn_of(&rclone)?;
    tauri::async_runtime::spawn_blocking(move || {
        let remove = role == "remove";
        if is_dropbox(&account_id) {
            let tok = dropbox_access_token(&conn, &account_id)?;
            let c = client();
            let level = if role == "editor" { "editor" } else { "viewer" };
            if item.is_dir {
                let t = dbx_target(&c, &tok, &item)?;
                let id = t.folder_id.filter(|_| t.is_root).ok_or_else(|| "This folder isn't shared.".to_string())?;
                if remove {
                    dbx_call(&c, &tok, "sharing/remove_folder_member", json!({ "shared_folder_id": id, "member": dbx_member(&person_id), "leave_a_copy": false }))?;
                } else {
                    dbx_call(&c, &tok, "sharing/update_folder_member", json!({ "shared_folder_id": id, "member": dbx_member(&person_id), "access_level": { ".tag": level } }))?;
                }
            } else if remove {
                dbx_call(&c, &tok, "sharing/remove_file_member_2", json!({ "file": dbx_path(&item.path), "member": dbx_member(&person_id) }))?;
            } else {
                dbx_call(&c, &tok, "sharing/change_file_member_access", json!({ "file": dbx_path(&item.path), "member": dbx_member(&person_id), "access_level": { ".tag": level } }))?;
            }
            dropbox_get(&conn, &account_id, &item)
        } else {
            let fid = drive_id(&item)?;
            let tok = drive_access_token(&conn, &account_id)?;
            let c = client();
            let url = format!("{DRIVE}/{fid}/permissions/{person_id}");
            if remove {
                send(c.delete(with_q(&url, &[("supportsAllDrives", "true")])).bearer_auth(&tok))?;
            } else {
                send(c.patch(with_q(&url, &[("supportsAllDrives", "true")])).bearer_auth(&tok).json(&json!({ "role": drive_role_out(&role) })))?;
            }
            drive_get(&conn, &account_id, &item)
        }
    })
    .await
    .map_err(|e| e.to_string())?
}

/// The link's general access: `access` "restricted" | "anyone", with `role` for anyone.
#[tauri::command]
pub async fn share_set_link(
    rclone: tauri::State<'_, RcloneState>,
    account_id: String,
    item: ShareItem,
    access: String,
    role: String,
) -> Result<ShareInfo, String> {
    let conn = conn_of(&rclone)?;
    tauri::async_runtime::spawn_blocking(move || {
        let anyone = access == "anyone";
        if is_dropbox(&account_id) {
            let tok = dropbox_access_token(&conn, &account_id)?;
            let c = client();
            let audience = if anyone { "public" } else { "no_one" };
            let links = dbx_call(&c, &tok, "sharing/list_shared_links", json!({ "path": dbx_path(&item.path), "direct_only": true }))?;
            let existing = parse_dropbox_link(&links).url;
            if existing.is_empty() {
                dbx_call(&c, &tok, "sharing/create_shared_link_with_settings", json!({ "path": dbx_path(&item.path), "settings": { "audience": { ".tag": audience }, "access": { ".tag": "viewer" } } }))?;
            } else {
                // Changing who the link works for - the link itself is kept, never revoked.
                dbx_call(&c, &tok, "sharing/modify_shared_link_settings", json!({ "url": existing, "settings": { "audience": { ".tag": audience } } }))?;
            }
            dropbox_get(&conn, &account_id, &item)
        } else {
            let fid = drive_id(&item)?;
            let tok = drive_access_token(&conn, &account_id)?;
            let c = client();
            let perms = send(
                c.get(with_q(&format!("{DRIVE}/{fid}/permissions"), &[("supportsAllDrives", "true"), ("fields", "permissions(id,type,role)")]))
                    .bearer_auth(&tok),
            )?;
            let anyone_id = perms
                .get("permissions")
                .and_then(|a| a.as_array())
                .and_then(|a| a.iter().find(|p| p.get("type").and_then(|t| t.as_str()) == Some("anyone")))
                .and_then(|p| p.get("id").and_then(|i| i.as_str()))
                .map(str::to_string);
            match (anyone, anyone_id) {
                (true, Some(id)) => {
                    send(c.patch(with_q(&format!("{DRIVE}/{fid}/permissions/{id}"), &[("supportsAllDrives", "true")])).bearer_auth(&tok).json(&json!({ "role": drive_role_out(&role) })))?;
                }
                (true, None) => {
                    send(c.post(with_q(&format!("{DRIVE}/{fid}/permissions"), &[("supportsAllDrives", "true")])).bearer_auth(&tok).json(&json!({ "type": "anyone", "role": drive_role_out(&role) })))?;
                }
                (false, Some(id)) => {
                    send(c.delete(with_q(&format!("{DRIVE}/{fid}/permissions/{id}"), &[("supportsAllDrives", "true")])).bearer_auth(&tok))?;
                }
                (false, None) => {}
            }
            drive_get(&conn, &account_id, &item)
        }
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn drive_people_roles_and_link() {
        let perms = json!({ "permissions": [
            { "id": "1", "type": "user", "role": "writer", "emailAddress": "ed@x.com", "displayName": "Ed" },
            { "id": "2", "type": "user", "role": "owner", "emailAddress": "me@x.com", "displayName": "Me" },
            { "id": "3", "type": "anyone", "role": "reader" },
            { "id": "4", "type": "user", "role": "commenter", "emailAddress": "c@x.com", "displayName": "Cam" },
            { "id": "5", "type": "user", "role": "reader", "emailAddress": "gone@x.com", "deleted": true }
        ]});
        let file = json!({ "webViewLink": "https://drive/x", "capabilities": { "canShare": true } });
        let s = parse_drive(&perms, &file, "ME@x.com");
        assert_eq!(s.people.iter().map(|p| p.name.as_str()).collect::<Vec<_>>(), vec!["Me", "Cam", "Ed"]);
        assert!(s.people[0].is_you);
        assert_eq!(s.people[0].role, "owner");
        assert_eq!(s.people[1].role, "commenter");
        assert_eq!(s.people[2].role, "editor");
        assert_eq!(s.link, LinkAccess { access: "anyone".into(), role: "viewer".into(), url: "https://drive/x".into() });
        assert!(s.can_manage);
    }

    #[test]
    fn drive_without_an_anyone_permission_is_restricted() {
        let s = parse_drive(&json!({ "permissions": [] }), &json!({}), "");
        assert_eq!(s.link.access, "restricted");
        assert!(!s.can_manage);
    }

    #[test]
    fn dropbox_members_and_pending_invites() {
        let v = json!({
            "users": [
                { "access_type": { ".tag": "editor" }, "user": { "account_id": "dbid:b", "email": "b@x.com", "display_name": "Bea" } },
                { "access_type": { ".tag": "owner" }, "user": { "account_id": "dbid:me", "email": "me@x.com", "display_name": "Me" } }
            ],
            "invitees": [ { "access_type": { ".tag": "viewer" }, "invitee": { ".tag": "email", "email": "new@x.com" } } ]
        });
        let p = parse_dropbox_members(&v, "dbid:me");
        assert_eq!(p.iter().map(|x| x.name.as_str()).collect::<Vec<_>>(), vec!["Me", "Bea", "new@x.com"]);
        assert!(p[0].is_you);
        assert!(p[2].pending);
        assert_eq!(p[2].id, "new@x.com");
    }

    #[test]
    fn dropbox_link_audience() {
        let public = json!({ "links": [ { "url": "https://db/l", "link_permissions": { "effective_audience": { ".tag": "public" }, "link_access_level": { ".tag": "viewer" } } } ] });
        assert_eq!(parse_dropbox_link(&public).access, "anyone");
        let members = json!({ "links": [ { "url": "https://db/l", "link_permissions": { "effective_audience": { ".tag": "no_one" } } } ] });
        assert_eq!(parse_dropbox_link(&members).access, "restricted");
        assert_eq!(parse_dropbox_link(&json!({ "links": [] })).url, "");
    }

    #[test]
    fn member_selector_by_email_or_id() {
        assert_eq!(dbx_member("a@b.com")[".tag"], "email");
        assert_eq!(dbx_member("dbid:x")[".tag"], "dropbox_id");
    }

    #[test]
    fn readable_errors() {
        assert!(friendly(403, "insufficientFilePermissions").contains("permission"));
        assert!(friendly(400, "missing_scope/sharing.write").contains("Reconnect"));
    }
}
