//! Extra facts about a file for the viewer's Details sidebar - what Google Drive and Dropbox
//! report beyond name/size/date: who owns and last changed it, when it was created, the
//! video/photo dimensions and length, camera and capture time, where it was shot, a content
//! checksum, and whether it's shared.

use serde::Serialize;
use serde_json::Value;

#[derive(Debug, Default, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct FileFacts {
    pub created: Option<String>,
    pub modified_by: Option<String>,
    pub owner: Option<String>,
    pub width: Option<u64>,
    pub height: Option<u64>,
    pub duration_sec: Option<f64>,
    pub camera: Option<String>,
    pub taken_at: Option<String>,
    pub location: Option<String>,
    pub checksum: Option<String>,
    pub shared: Option<bool>,
    pub description: Option<String>,
    pub kind: Option<String>,
}

fn s(v: &Value, k: &str) -> Option<String> {
    v.get(k).and_then(|x| x.as_str()).filter(|x| !x.is_empty()).map(String::from)
}

fn num(v: &Value, k: &str) -> Option<f64> {
    v.get(k).and_then(|x| x.as_f64().or_else(|| x.as_str().and_then(|t| t.parse().ok())))
}

fn coords(lat: Option<f64>, lon: Option<f64>) -> Option<String> {
    match (lat, lon) {
        (Some(a), Some(b)) if a != 0.0 || b != 0.0 => Some(format!("{a:.5}, {b:.5}")),
        _ => None,
    }
}

/// From a Drive `files.get` response (fields: see `DRIVE_FIELDS`).
pub fn from_drive(v: &Value) -> FileFacts {
    let video = v.get("videoMediaMetadata");
    let image = v.get("imageMediaMetadata");
    let person = |k: &str| {
        v.get(k).and_then(|p| s(p, "displayName").or_else(|| s(p, "emailAddress")))
    };
    let camera = image.and_then(|i| {
        let make = s(i, "cameraMake").unwrap_or_default();
        let model = s(i, "cameraModel").unwrap_or_default();
        let c = format!("{make} {model}").trim().to_string();
        (!c.is_empty()).then_some(c)
    });
    FileFacts {
        created: s(v, "createdTime"),
        modified_by: person("lastModifyingUser"),
        owner: v.get("owners").and_then(|o| o.as_array()).and_then(|a| a.first()).and_then(|p| s(p, "displayName").or_else(|| s(p, "emailAddress"))),
        width: video.and_then(|m| num(m, "width")).or_else(|| image.and_then(|m| num(m, "width"))).map(|x| x as u64),
        height: video.and_then(|m| num(m, "height")).or_else(|| image.and_then(|m| num(m, "height"))).map(|x| x as u64),
        duration_sec: video.and_then(|m| num(m, "durationMillis")).map(|ms| ms / 1000.0),
        camera,
        taken_at: image.and_then(|i| s(i, "time")),
        location: image.and_then(|i| i.get("location")).and_then(|l| coords(num(l, "latitude"), num(l, "longitude"))),
        checksum: s(v, "md5Checksum").map(|m| format!("MD5 {m}")),
        shared: v.get("shared").and_then(|x| x.as_bool()),
        description: s(v, "description"),
        kind: s(v, "mimeType"),
    }
}

/// Fields asked of Drive for `from_drive`.
pub const DRIVE_FIELDS: &str = "createdTime,mimeType,description,shared,md5Checksum,owners(displayName,emailAddress),lastModifyingUser(displayName,emailAddress),videoMediaMetadata(width,height,durationMillis),imageMediaMetadata(width,height,cameraMake,cameraModel,time,location)";

/// From a Dropbox `files/get_metadata` response (with `include_media_info`), plus whether the
/// file has a share link.
pub fn from_dropbox(v: &Value, has_link: Option<bool>) -> FileFacts {
    let media = v.get("media_info").and_then(|m| m.get("metadata"));
    let dims = media.and_then(|m| m.get("dimensions"));
    let loc = media.and_then(|m| m.get("location"));
    FileFacts {
        created: s(v, "client_modified"),
        width: dims.and_then(|d| num(d, "width")).map(|x| x as u64),
        height: dims.and_then(|d| num(d, "height")).map(|x| x as u64),
        duration_sec: media.and_then(|m| num(m, "duration")).map(|ms| ms / 1000.0),
        taken_at: media.and_then(|m| s(m, "time_taken")),
        location: loc.and_then(|l| coords(num(l, "latitude"), num(l, "longitude"))),
        checksum: s(v, "content_hash").map(|h| format!("Dropbox {}", &h[..h.len().min(16)])),
        shared: has_link.or_else(|| v.get("sharing_info").map(|_| true)),
        ..Default::default()
    }
}

fn urlencoding_fields() -> String {
    DRIVE_FIELDS.replace(',', "%2C").replace('(', "%28").replace(')', "%29")
}

fn get_json(req: reqwest::blocking::RequestBuilder) -> Result<Value, String> {
    let resp = req.send().map_err(|e| e.to_string())?;
    if !resp.status().is_success() {
        return Err(format!("HTTP {}", resp.status()));
    }
    resp.json::<Value>().map_err(|e| e.to_string())
}

/// What the account's provider reports about this file (best effort; empty when unknown).
#[tauri::command]
pub async fn file_facts(
    rclone: tauri::State<'_, crate::rclone::supervisor::RcloneState>,
    account_id: String,
    path: String,
    file_id: String,
) -> Result<FileFacts, String> {
    let conn = rclone
        .connection
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .clone()
        .ok_or_else(|| "rclone not started".to_string())?;
    tauri::async_runtime::spawn_blocking(move || -> Result<FileFacts, String> {
        let client = reqwest::blocking::Client::new();
        if account_id.starts_with("dropbox_") {
            let tok = crate::drive::dropbox_access_token(&conn, &account_id)?;
            let p = if path.starts_with('/') { path.clone() } else { format!("/{path}") };
            let meta = get_json(
                client
                    .post("https://api.dropboxapi.com/2/files/get_metadata")
                    .bearer_auth(&tok)
                    .json(&serde_json::json!({ "path": p, "include_media_info": true })),
            )?;
            let links = get_json(
                client
                    .post("https://api.dropboxapi.com/2/sharing/list_shared_links")
                    .bearer_auth(&tok)
                    .json(&serde_json::json!({ "path": p, "direct_only": true })),
            )
            .ok();
            let has_link = links.and_then(|l| l.get("links").and_then(|a| a.as_array()).map(|a| !a.is_empty()));
            return Ok(from_dropbox(&meta, has_link));
        }
        if account_id.starts_with("drive") || account_id.starts_with("teamdrive_") || account_id.starts_with("mydrive_") {
            // rclone reports a shortcut's id as "targetId\tshortcutId" - the target is the file.
            let id = file_id.split('\t').next().unwrap_or("").trim().to_string();
            if id.is_empty() {
                return Ok(FileFacts::default());
            }
            let tok = crate::drive::drive_access_token(&conn, &account_id)?;
            let v = get_json(
                client
                    .get(format!("https://www.googleapis.com/drive/v3/files/{id}?supportsAllDrives=true&fields={}", urlencoding_fields()))
                    .bearer_auth(&tok),
            )?;
            return Ok(from_drive(&v));
        }
        Ok(FileFacts::default())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn drive_video_and_photo_facts() {
        let v = json!({
            "createdTime": "2026-10-29T01:40:00Z",
            "mimeType": "video/mp4",
            "shared": true,
            "md5Checksum": "abc123",
            "owners": [{ "displayName": "Mustafa", "emailAddress": "m@x" }],
            "lastModifyingUser": { "displayName": "Editor 02" },
            "videoMediaMetadata": { "width": 3840, "height": 2160, "durationMillis": "185000" }
        });
        let f = from_drive(&v);
        assert_eq!(f.owner.as_deref(), Some("Mustafa"));
        assert_eq!(f.modified_by.as_deref(), Some("Editor 02"));
        assert_eq!((f.width, f.height), (Some(3840), Some(2160)));
        assert_eq!(f.duration_sec, Some(185.0));
        assert_eq!(f.checksum.as_deref(), Some("MD5 abc123"));
        assert_eq!(f.shared, Some(true));

        let p = json!({ "imageMediaMetadata": { "width": 6000, "height": 4000, "cameraMake": "Sony", "cameraModel": "ILCE-7M4",
            "time": "2026:12:04 10:00:00", "location": { "latitude": 21.3, "longitude": -157.8 } } });
        let f = from_drive(&p);
        assert_eq!(f.camera.as_deref(), Some("Sony ILCE-7M4"));
        assert_eq!(f.location.as_deref(), Some("21.30000, -157.80000"));
        assert_eq!(f.width, Some(6000));
    }

    #[test]
    fn dropbox_media_info_facts() {
        let v = json!({
            "client_modified": "2026-07-25T08:59:00Z",
            "content_hash": "e3b0c44298fc1c149afbf4c8996fb924",
            "media_info": { ".tag": "metadata", "metadata": { ".tag": "video",
                "dimensions": { "width": 1920, "height": 1080 }, "duration": 61000, "time_taken": "2026-07-20T10:00:00Z" } }
        });
        let f = from_dropbox(&v, Some(true));
        assert_eq!((f.width, f.height), (Some(1920), Some(1080)));
        assert_eq!(f.duration_sec, Some(61.0));
        assert_eq!(f.taken_at.as_deref(), Some("2026-07-20T10:00:00Z"));
        assert_eq!(f.shared, Some(true));
        assert_eq!(f.checksum.as_deref(), Some("Dropbox e3b0c44298fc1c14"));
    }

    #[test]
    fn nothing_known_stays_empty() {
        assert_eq!(from_dropbox(&json!({}), None), FileFacts::default());
        assert_eq!(from_drive(&json!({})), FileFacts::default());
    }
}
