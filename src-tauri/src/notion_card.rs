//! One Notion card in full, for the Notion-style side panel: every property, the page's text and its
//! comments. Read-only.

use crate::notion::{client, client_name, plain, review_comment_body_from, send_with, token, upload_file, user_name, CommentPart, NotionErr, API, REVIEW_VERSION};
use serde::Serialize;
use serde_json::{json, Value};
use std::time::Duration;

#[derive(Serialize, Debug, PartialEq)]
pub struct CardProp {
    pub name: String,
    /// Notion's type ("rich_text", "people", "date"…).
    pub kind: String,
    /// Null when the property is empty. Shape depends on `kind`, see `prop_value`.
    pub value: Value,
}

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct CardComment {
    pub id: String,
    pub author: String,
    pub at: String,
    pub text: Value,
    pub files: Vec<CardFile>,
}

#[derive(Serialize, Debug, PartialEq)]
pub struct CardFile {
    pub name: String,
    pub url: String,
    pub image: bool,
}

#[derive(Serialize, Debug)]
pub struct NotionCard {
    pub title: String,
    pub props: Vec<CardProp>,
    pub blocks: Vec<Value>,
    pub comments: Vec<CardComment>,
}

/// Rich text as runs of text with their look: `{ text, href?, bold?, italic?, strike?, underline?, code?, mention? }`.
fn runs(v: &Value) -> Value {
    let out: Vec<Value> = v
        .as_array()
        .into_iter()
        .flatten()
        .filter(|r| !r["plain_text"].as_str().unwrap_or("").is_empty())
        .map(|r| {
            let mut o = json!({ "text": r["plain_text"] });
            if let Some(h) = r["href"].as_str() {
                o["href"] = json!(h);
            }
            for (k, name) in [("bold", "bold"), ("italic", "italic"), ("strikethrough", "strike"), ("underline", "underline"), ("code", "code")] {
                if r["annotations"][k].as_bool() == Some(true) {
                    o[name] = json!(true);
                }
            }
            if r["type"] == "mention" {
                o["mention"] = json!(true);
            }
            o
        })
        .collect();
    if out.is_empty() { Value::Null } else { Value::Array(out) }
}

fn option(o: &Value) -> Value {
    json!({ "name": o["name"], "color": o["color"] })
}

/// A property's value in a small, fixed shape:
/// text kinds -> runs; select / status / multi_select -> [{name, color}]; people / relation -> [name];
/// date -> {start, end}; checkbox -> bool; number -> number; the rest -> text.
fn prop_value(p: &Value, name_of: &mut dyn FnMut(&Value) -> String) -> Value {
    let kind = p["type"].as_str().unwrap_or("");
    let v = &p[kind];
    let list = |items: Vec<Value>| if items.is_empty() { Value::Null } else { Value::Array(items) };
    match kind {
        "title" | "rich_text" => runs(v),
        "select" | "status" => if v.is_null() { Value::Null } else { json!([option(v)]) },
        "multi_select" => list(v.as_array().into_iter().flatten().map(option).collect()),
        "people" => list(v.as_array().into_iter().flatten().map(|u| json!(name_of(u))).filter(|n| n != "").collect()),
        "created_by" | "last_edited_by" => json!([name_of(v)]),
        "date" => if v.is_null() { Value::Null } else { json!({ "start": v["start"], "end": v["end"] }) },
        "created_time" | "last_edited_time" => json!({ "start": v, "end": null }),
        "checkbox" | "number" => v.clone(),
        "files" => list(v.as_array().into_iter().flatten().map(|f| f["name"].clone()).collect()),
        // A formula or rollup is itself a typed value.
        "formula" => prop_value(v, name_of),
        "rollup" if v["type"] == "array" => list(v["array"].as_array().into_iter().flatten().map(|x| prop_value(x, name_of)).filter(|x| !x.is_null() && x.is_string()).collect()),
        "rollup" => prop_value(v, name_of),
        "string" | "url" | "email" | "phone_number" => v.as_str().filter(|s| !s.trim().is_empty()).map_or(Value::Null, |s| json!(s)),
        "boolean" => v.clone(),
        "unique_id" => if v["number"].is_null() { Value::Null } else { json!(format!("{}{}", v["prefix"].as_str().map(|p| format!("{p}-")).unwrap_or_default(), v["number"])) },
        _ => Value::Null,
    }
}

/// A piece of the page, flattened: `{ kind, text, depth, checked?, url? }`. Pictures and files keep their address.
fn block(b: &Value, depth: usize) -> Option<Value> {
    let kind = b["type"].as_str()?;
    let v = &b[kind];
    let file = || ["file", "external"].iter().find_map(|k| v[*k]["url"].as_str()).map(String::from);
    let mut o = json!({ "kind": kind, "depth": depth, "text": runs(&v["rich_text"]) });
    match kind {
        "to_do" => o["checked"] = v["checked"].clone(),
        "image" | "video" | "file" | "pdf" | "audio" => {
            o["url"] = json!(file()?);
            o["text"] = runs(&v["caption"]);
        }
        "bookmark" | "embed" | "link_preview" => o["url"] = json!(v["url"].as_str()?),
        "child_page" | "child_database" => o["text"] = json!([{ "text": v["title"] }]),
        "paragraph" | "heading_1" | "heading_2" | "heading_3" | "bulleted_list_item" | "numbered_list_item" | "toggle" | "quote" | "callout" | "code" | "divider" => {}
        _ => return None,
    }
    Some(o)
}

const MAX_BLOCKS: usize = 300;

type Http = reqwest::blocking::Client;

fn get(c: &Http, tok: &str, path: &str) -> Result<Value, NotionErr> {
    send_with(c.get(format!("{API}/{path}")), tok, REVIEW_VERSION, false)
}

fn page_blocks(c: &Http, tok: &str, id: &str, depth: usize, out: &mut Vec<Value>) -> Result<(), NotionErr> {
    let mut cursor = String::new();
    loop {
        let next = if cursor.is_empty() { String::new() } else { format!("&start_cursor={cursor}") };
        let r = get(c, tok, &format!("blocks/{id}/children?page_size=100{next}"))?;
        for b in r["results"].as_array().into_iter().flatten() {
            if out.len() >= MAX_BLOCKS {
                return Ok(());
            }
            out.extend(block(b, depth));
            let nested = !matches!(b["type"].as_str(), Some("child_page" | "child_database"));
            if nested && depth < 3 && b["has_children"].as_bool() == Some(true) {
                // A part that can't be read leaves a gap, not an empty panel.
                let _ = page_blocks(c, tok, b["id"].as_str().unwrap_or(""), depth + 1, out);
            }
        }
        match r["next_cursor"].as_str() {
            Some(n) if r["has_more"].as_bool() == Some(true) => cursor = n.to_string(),
            _ => return Ok(()),
        }
    }
}

/// The name a link's file had, from its address.
fn file_name(url: &str) -> String {
    let path = url.split(['?', '#']).next().unwrap_or(url);
    let last = path.rsplit('/').next().unwrap_or("");
    let b = last.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        let hex = (b[i] == b'%').then(|| b.get(i + 1..i + 3)).flatten().and_then(|h| std::str::from_utf8(h).ok()).and_then(|h| u8::from_str_radix(h, 16).ok());
        out.push(hex.unwrap_or(b[i]));
        i += if hex.is_some() { 3 } else { 1 };
    }
    String::from_utf8_lossy(&out).into_owned()
}

fn attachments(c: &Value) -> Vec<CardFile> {
    c["attachments"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|a| {
            let url = a["file"]["url"].as_str().or_else(|| a["url"].as_str())?.to_string();
            Some(CardFile { name: file_name(&url), image: a["category"] == "image", url })
        })
        .collect()
}

fn card_comment(m: &Value, name_of: &mut dyn FnMut(&Value) -> String) -> CardComment {
    let named = m["display_name"]["resolved_name"].as_str().filter(|_| m["display_name"]["type"] == "custom");
    CardComment {
        id: m["id"].as_str().unwrap_or("").to_string(),
        author: named.map(String::from).unwrap_or_else(|| name_of(&m["created_by"])),
        at: m["created_time"].as_str().unwrap_or("").to_string(),
        text: runs(&m["rich_text"]),
        files: attachments(m),
    }
}

/// Notion takes at most 2000 characters in one piece of text: a longer comment goes in several.
fn in_pieces(parts: Vec<CommentPart>) -> Vec<CommentPart> {
    parts
        .into_iter()
        .flat_map(|p| match p {
            CommentPart::Text { text } => {
                let chars: Vec<char> = text.chars().collect();
                chars.chunks(1900).map(|c| CommentPart::Text { text: c.iter().collect() }).collect()
            }
            tag => vec![tag],
        })
        .collect()
}

/// A picture to post with a comment, as FDM drew it.
#[derive(serde::Deserialize)]
pub struct CommentPicture {
    name: String,
    base64: String,
}

/// Post a comment the user wrote on a card. Sent once: a lost answer is never tried again by itself.
#[tauri::command]
pub async fn notion_post_comment(page_id: String, parts: Vec<CommentPart>, author: Option<String>, picture: Option<CommentPicture>) -> Result<CardComment, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let parts = in_pieces(parts);
        if !parts.iter().any(|p| matches!(p, CommentPart::Mention { .. }) || matches!(p, CommentPart::Text { text } if !text.trim().is_empty())) {
            return Err("Write something first".to_string());
        }
        if parts.len() > 100 {
            return Err("This comment is too long for Notion".into());
        }
        let tok = token()?;
        let c = client();
        let upload = match &picture {
            Some(p) => {
                use base64::Engine;
                let png = base64::engine::general_purpose::STANDARD.decode(&p.base64).map_err(|e| e.to_string())?;
                if !png.starts_with(b"\x89PNG") || png.len() as u64 > MAX_IMAGE {
                    return Err("The picture couldn't be made".into());
                }
                Some(upload_file(&c, &tok, "picture", &p.name, "image/png", &png)?)
            }
            None => None,
        };
        let body = review_comment_body_from(&page_id, &parts, upload.as_deref(), author.as_deref());
        match send_with(c.post(format!("{API}/comments")).json(&body), &tok, REVIEW_VERSION, true) {
            Ok(m) => Ok(card_comment(&m, &mut |u| user_name(&c, &tok, u["id"].as_str().unwrap_or("")))),
            Err(e) if e.status == 403 => Err("Notion didn't allow the comment: turn on \"Insert comments\" for the FDM integration in Notion.".into()),
            Err(e) if e.status == 0 || e.status >= 502 => Err(format!("{} The comment may have been posted: check the card before sending again.", e.msg)),
            Err(e) => Err(e.msg),
        }
    })
    .await
    .map_err(|e| e.to_string())?
}

fn read_card(page_id: &str) -> Result<NotionCard, String> {
    if page_id.is_empty() || !page_id.chars().all(|c| c.is_ascii_hexdigit() || c == '-') {
        return Err("Not a Notion card".into());
    }
    let tok = token()?;
    let c = client();
    let msg = |e: NotionErr| e.msg;
    // The page, its text and its comments don't depend on each other.
    let (page, blocks, comments) = std::thread::scope(|s| {
        let blocks = s.spawn(|| {
            let mut out = Vec::new();
            page_blocks(&c, &tok, page_id, 0, &mut out).map(|_| out)
        });
        let comments = s.spawn(|| {
            let mut all: Vec<Value> = Vec::new();
            let mut next = String::new();
            loop {
                let r = get(&c, &tok, &format!("comments?block_id={page_id}&page_size=100{next}"))?;
                all.extend(r["results"].as_array().into_iter().flatten().cloned());
                match r["next_cursor"].as_str() {
                    Some(n) if r["has_more"].as_bool() == Some(true) => next = format!("&start_cursor={n}"),
                    _ => return Ok::<_, NotionErr>(all),
                }
            }
        });
        let page = get(&c, &tok, &format!("pages/{page_id}"));
        (page, blocks.join(), comments.join())
    });
    let page = page.map_err(msg)?;
    let blocks = blocks.map_err(|_| "Couldn't read the card's text")?.unwrap_or_default();
    let comments = comments.map_err(|_| "Couldn't read the card's comments")?.map_err(msg)?;

    let mut name_of = |u: &Value| match u["name"].as_str().filter(|n| !n.is_empty()) {
        Some(n) => n.to_string(),
        None => user_name(&c, &tok, u["id"].as_str().unwrap_or("")),
    };
    let mut title = String::new();
    let mut props = Vec::new();
    for (name, p) in page["properties"].as_object().into_iter().flatten() {
        let kind = p["type"].as_str().unwrap_or("").to_string();
        if kind == "title" {
            title = plain(&p["title"]).trim().to_string();
            continue;
        }
        let value = if kind == "relation" {
            let names: Vec<Value> = p["relation"].as_array().into_iter().flatten().take(6).filter_map(|r| client_name(&c, &tok, r["id"].as_str()?).ok()?.0).map(|n| json!(n)).collect();
            if names.is_empty() { Value::Null } else { json!(names) }
        } else {
            prop_value(p, &mut name_of)
        };
        props.push(CardProp { name: name.trim().to_string(), kind, value });
    }
    let comments = comments
        .iter()
        .map(|m| card_comment(m, &mut name_of))
        .collect();
    Ok(NotionCard { title, props, blocks, comments })
}

#[tauri::command]
pub async fn notion_card(page_id: String) -> Result<NotionCard, String> {
    tauri::async_runtime::spawn_blocking(move || read_card(&page_id)).await.map_err(|e| e.to_string())?
}

const MAX_IMAGE: u64 = 12 * 1024 * 1024;

/// Notion keeps uploads on its own storage. Nothing else is fetched on a card's say-so.
fn is_notion_file(url: &str) -> bool {
    let Ok(u) = reqwest::Url::parse(url) else { return false };
    let host = u.host_str().unwrap_or("");
    u.scheme() == "https"
        && (host == "prod-files-secure.s3.us-west-2.amazonaws.com"
            || (host == "s3.us-west-2.amazonaws.com" && u.path().starts_with("/secure.notion-static.com/"))
            || host == "file.notion.so"
            || host.ends_with(".notion-static.com")
            || host.ends_with(".notionusercontent.com"))
}

/// A picture on a card, as a data URL (the window may only show pictures FDM hands it).
#[tauri::command]
pub async fn notion_image(url: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        use base64::Engine;
        use std::io::Read;
        if !is_notion_file(&url) {
            return Err("Not a Notion file".to_string());
        }
        let c = reqwest::blocking::Client::builder().timeout(Duration::from_secs(30)).redirect(reqwest::redirect::Policy::none()).build().map_err(|e| e.to_string())?;
        let r = c.get(&url).send().map_err(|_| "Couldn't reach Notion")?;
        let mime = r.headers().get("content-type").and_then(|v| v.to_str().ok()).unwrap_or("").split(';').next().unwrap_or("").to_string();
        if !r.status().is_success() || !["image/png", "image/jpeg", "image/gif", "image/webp", "image/heic", "image/avif"].contains(&mime.as_str()) {
            return Err("This picture can't be shown here".into());
        }
        let mut body = Vec::new();
        r.take(MAX_IMAGE + 1).read_to_end(&mut body).map_err(|e| e.to_string())?;
        if body.len() as u64 > MAX_IMAGE {
            return Err("This picture is too large to show here".into());
        }
        Ok(format!("data:{mime};base64,{}", base64::engine::general_purpose::STANDARD.encode(body)))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_kind_of_property_gets_a_simple_value() {
        let mut name = |u: &Value| u["name"].as_str().unwrap_or("Guest").to_string();
        let mut v = |p: Value| prop_value(&p, &mut name);
        assert_eq!(v(json!({"type": "select", "select": {"name": "High", "color": "red", "id": "x"}})), json!([{"name": "High", "color": "red"}]));
        assert_eq!(v(json!({"type": "select", "select": null})), Value::Null);
        assert_eq!(v(json!({"type": "people", "people": [{"id": "1", "name": "Maren"}, {"id": "2"}]})), json!(["Maren", "Guest"]));
        assert_eq!(v(json!({"type": "people", "people": []})), Value::Null);
        assert_eq!(v(json!({"type": "date", "date": {"start": "2026-12-01", "end": null, "time_zone": null}})), json!({"start": "2026-12-01", "end": null}));
        assert_eq!(v(json!({"type": "number", "number": 2.5})), json!(2.5));
        assert_eq!(v(json!({"type": "checkbox", "checkbox": false})), json!(false));
        assert_eq!(v(json!({"type": "formula", "formula": {"type": "string", "string": "0%"}})), json!("0%"));
        assert_eq!(v(json!({"type": "formula", "formula": {"type": "string", "string": ""}})), Value::Null);
        assert_eq!(v(json!({"type": "rollup", "rollup": {"type": "number", "number": 0}})), json!(0));
        assert_eq!(v(json!({"type": "button", "button": {}})), Value::Null);
    }

    #[test]
    fn rich_text_keeps_its_look_and_links() {
        let r = runs(&json!([
            {"type": "text", "plain_text": "Start:", "href": null, "annotations": {"bold": true, "italic": false}},
            {"type": "text", "plain_text": ""},
            {"type": "mention", "plain_text": "@Maren", "href": null, "annotations": {}},
            {"type": "text", "plain_text": "link", "href": "https://we.tl/t-x", "annotations": {}}
        ]));
        assert_eq!(r, json!([{"text": "Start:", "bold": true}, {"text": "@Maren", "mention": true}, {"text": "link", "href": "https://we.tl/t-x"}]));
    }

    #[test]
    fn a_long_comment_goes_in_pieces_and_loses_nothing() {
        let long = "ü".repeat(4000);
        let out = in_pieces(vec![CommentPart::Mention { user: "u1".into() }, CommentPart::Text { text: long.clone() }]);
        assert_eq!(out.len(), 4);
        let back: String = out.iter().map(|p| if let CommentPart::Text { text } = p { text.as_str() } else { "" }).collect();
        assert_eq!(back, long);
    }

    #[test]
    fn page_parts_and_attachments() {
        let b = block(&json!({"type": "to_do", "to_do": {"checked": true, "rich_text": [{"plain_text": "PC 2"}]}}), 1).unwrap();
        assert_eq!((b["checked"].clone(), b["depth"].clone()), (json!(true), json!(1)));
        assert!(block(&json!({"type": "unsupported", "unsupported": {}}), 0).is_none());
        let f = attachments(&json!({"attachments": [{"category": "image", "file": {"url": "https://file.notion.so/a/My%20shot.png?sig=1"}}]}));
        assert_eq!(f, vec![CardFile { name: "My shot.png".into(), url: "https://file.notion.so/a/My%20shot.png?sig=1".into(), image: true }]);
    }

    #[test]
    fn only_notions_own_files_are_fetched() {
        assert!(is_notion_file("https://prod-files-secure.s3.us-west-2.amazonaws.com/a/b.png?X-Amz=1"));
        assert!(is_notion_file("https://file.notion.so/f/a.png"));
        for bad in ["http://file.notion.so/a.png", "https://evil.example/file.notion.so/a.png", "https://file.notion.so.evil.example/a", "http://127.0.0.1:53713/x", "https://s3.us-west-2.amazonaws.com/other/a.png"] {
            assert!(!is_notion_file(bad), "{bad}");
        }
    }
}
