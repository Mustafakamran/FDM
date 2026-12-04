//! Notion client for the Projects & Drives pipeline.
//!
//! Reads the editing database (cards -> download links), resolves the `Clients`
//! relation to names, pulls links from comments by given authors, and does a
//! guarded `progress` write-back. The integration token lives in the secrets
//! vault under `notion_token`; it is never logged.

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Mutex, OnceLock};
use tauri::{AppHandle, Emitter};
use std::time::Duration;

const API: &str = "https://api.notion.com/v1";
const NOTION_VERSION: &str = "2022-06-28";

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct NotionProject {
    pub id: String,
    pub name: String,
    pub client: String,
    pub raw_links: Vec<String>,
    pub brief_links: Vec<String>,
    pub account_manager_ids: Vec<String>,
    pub account_manager_names: Vec<String>,
    pub assignee_ids: Vec<String>,
    pub progress: String,
    pub hard_drives: Vec<String>,
    pub size_gb: Option<f64>,
    pub date: Option<String>,
    pub url: String,
    /// Page `last_edited_time` (ISO). Drives the delta sync.
    pub last_edited: String,
    /// Page `created_time` (ISO).
    pub created: String,
}

/// A link found in a comment, with who posted it (an Account Manager id).
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct CommentLink {
    pub url: String,
    pub author_id: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(tag = "outcome", rename_all = "camelCase")]
pub enum WriteOutcome {
    Updated,
    Skipped { current: String },
}

// ─── Pure parsing ────────────────────────────────────────────────────────────

fn push_unique(out: &mut Vec<String>, url: String) {
    if !url.is_empty() && !out.contains(&url) {
        out.push(url);
    }
}

/// Distinct http(s) URLs in order of appearance. A URL ends at whitespace or
/// `<>"')[]`; trailing punctuation is stripped, which unwraps markdown
/// `[url](url)` and `(url)` forms.
pub fn extract_links(text: &str) -> Vec<String> {
    let mut out = Vec::new();
    let mut rest = text;
    while let Some(pos) = ["https://", "http://"].iter().filter_map(|p| rest.find(p)).min() {
        let tail = &rest[pos..];
        let end = tail
            .find(|c: char| c.is_whitespace() || matches!(c, '<' | '>' | '"' | '\'' | ')' | ']' | '['))
            .unwrap_or(tail.len());
        let url = tail[..end].trim_end_matches(|c| matches!(c, '.' | ',' | ';' | ':' | '!' | '?'));
        if url.len() > "https://".len() {
            push_unique(&mut out, url.to_string());
        }
        rest = &tail[end.max(1)..];
    }
    out
}

fn plain(runs: &Value) -> String {
    runs.as_array()
        .map(|a| a.iter().filter_map(|r| r["plain_text"].as_str()).collect::<String>())
        .unwrap_or_default()
}

/// Links from rich_text runs: each run's `href` plus URLs inside `plain_text`.
fn run_links(runs: &Value) -> Vec<String> {
    let mut out = Vec::new();
    if let Some(a) = runs.as_array() {
        for r in a {
            if let Some(h) = r["href"].as_str() {
                for l in extract_links(h) {
                    push_unique(&mut out, l);
                }
            }
            for l in extract_links(r["plain_text"].as_str().unwrap_or("")) {
                push_unique(&mut out, l);
            }
        }
    }
    out
}

/// Property lookup tolerant of stray spaces in names (`Brief `, `Date `).
fn prop<'a>(page: &'a Value, name: &str) -> &'a Value {
    if let Some(props) = page["properties"].as_object() {
        if let Some(v) = props.get(name) {
            return v;
        }
        for (k, v) in props {
            if k.trim() == name.trim() {
                return v;
            }
        }
    }
    &Value::Null
}

fn people(p: &Value) -> (Vec<String>, Vec<String>) {
    let mut ids = Vec::new();
    let mut names = Vec::new();
    if let Some(a) = p["people"].as_array() {
        for u in a {
            if let Some(id) = u["id"].as_str() {
                ids.push(id.to_string());
                names.push(u["name"].as_str().unwrap_or("").to_string());
            }
        }
    }
    (ids, names)
}

fn relation_ids(p: &Value) -> Vec<String> {
    p["relation"]
        .as_array()
        .map(|a| a.iter().filter_map(|r| r["id"].as_str().map(String::from)).collect())
        .unwrap_or_default()
}

/// Leading number of a size string ("412.5 GB" -> 412.5); zero/unparseable -> None.
fn parse_size(s: &str) -> Option<f64> {
    let t = s.trim();
    let end = t.find(|c: char| !(c.is_ascii_digit() || c == '.' || c == ',')).unwrap_or(t.len());
    let n: f64 = t[..end].replace(',', "").parse().ok()?;
    if n > 0.0 {
        Some(n)
    } else {
        None
    }
}

pub fn parse_project(page: &Value, clients: &HashMap<String, String>) -> NotionProject {
    let (am_ids, am_names) = people(prop(page, "Account Manager"));
    let (assignee_ids, _) = people(prop(page, "assignee"));
    let client = relation_ids(prop(page, "Clients"))
        .iter()
        .find_map(|id| clients.get(id).filter(|n| !n.is_empty()).cloned())
        .unwrap_or_default();
    NotionProject {
        id: page["id"].as_str().unwrap_or("").to_string(),
        name: plain(&prop(page, "Name")["title"]),
        client,
        raw_links: run_links(&prop(page, "Raw Data")["rich_text"]),
        brief_links: run_links(&prop(page, "Brief")["rich_text"]),
        account_manager_ids: am_ids,
        account_manager_names: am_names,
        assignee_ids,
        progress: prop(page, "progress")["status"]["name"].as_str().unwrap_or("").to_string(),
        hard_drives: prop(page, "Hard Drive")["multi_select"]
            .as_array()
            .map(|a| a.iter().filter_map(|o| o["name"].as_str().map(String::from)).collect())
            .unwrap_or_default(),
        size_gb: parse_size(&plain(&prop(page, "Size in Gbs")["rich_text"])),
        date: prop(page, "Date")["date"]["start"].as_str().map(String::from),
        url: page["url"].as_str().unwrap_or("").to_string(),
        last_edited: page["last_edited_time"].as_str().unwrap_or("").to_string(),
        created: page["created_time"].as_str().unwrap_or("").to_string(),
    }
}

/// Write-back guard: only proceed when the card's current progress equals the
/// expected `from` (case-insensitive, trimmed).
pub fn guard_progress(current: &str, from: &str) -> bool {
    current.trim().eq_ignore_ascii_case(from.trim())
}

// ─── HTTP ────────────────────────────────────────────────────────────────────

fn client() -> reqwest::blocking::Client {
    reqwest::blocking::Client::builder()
        .timeout(Duration::from_secs(30))
        .build()
        .unwrap_or_else(|_| reqwest::blocking::Client::new())
}

fn token() -> Result<String, String> {
    crate::secrets::get_secret("notion_token")?
        .filter(|t| !t.trim().is_empty())
        .ok_or_else(|| "Notion isn't connected".to_string())
}

/// Error from a Notion call; `status` is the HTTP status (0 = transport/parse).
struct NotionErr {
    status: u16,
    msg: String,
}

const MAX_RETRIES: u32 = 4;
/// Pseudo-status for a request that never got an answer (no connection, DNS, timeout).
const TRANSPORT: u16 = 0;

/// Plain message for a request that never reached Notion, naming the underlying cause.
fn offline_msg(cause: &str) -> String {
    let base = "Couldn't reach Notion. Check your internet connection and sync again.";
    if cause.trim().is_empty() {
        base.to_string()
    } else {
        format!("{base} ({})", cause.trim())
    }
}

/// The innermost cause of a reqwest error ("dns error: ...", "operation timed out"), without the URL.
fn root_cause(e: &reqwest::Error) -> String {
    let mut src: Option<&dyn std::error::Error> = std::error::Error::source(e);
    let mut last = String::new();
    while let Some(s) = src {
        last = s.to_string();
        src = s.source();
    }
    last
}

/// Delay before retrying a failed call, or `None` if it shouldn't be retried.
/// Retries 429/502/503/504 and network failures (`TRANSPORT`) up to `MAX_RETRIES` times; honours `Retry-After`
/// (seconds) when present, else backs off 1s, 2s, 4s, 8s.
fn retry_delay(status: u16, retry_after: Option<&str>, attempt: u32) -> Option<Duration> {
    if attempt >= MAX_RETRIES || !matches!(status, TRANSPORT | 429 | 502 | 503 | 504) {
        return None;
    }
    if let Some(secs) = retry_after.and_then(|v| v.trim().parse::<u64>().ok()) {
        return Some(Duration::from_secs(secs.min(60)));
    }
    Some(Duration::from_secs(1u64 << attempt))
}

fn send_raw(req: reqwest::blocking::RequestBuilder, tok: &str) -> Result<Value, NotionErr> {
    let mut next = Some(req.bearer_auth(tok).header("Notion-Version", NOTION_VERSION));
    let mut attempt: u32 = 0;
    while let Some(req) = next.take() {
        // Keep a clone for a possible retry; if the body can't be cloned, send once.
        let spare = req.try_clone();
        let resp = match req.send() {
            Ok(r) => r,
            Err(e) => {
                // Dropped Wi-Fi, waking from sleep, a slow DNS: try again before giving up.
                if let (Some(d), Some(again)) = (retry_delay(TRANSPORT, None, attempt), spare) {
                    attempt += 1;
                    std::thread::sleep(d);
                    next = Some(again);
                    continue;
                }
                return Err(NotionErr { status: TRANSPORT, msg: offline_msg(&root_cause(&e)) });
            }
        };
        let status = resp.status();
        if status.is_success() {
            return resp
                .json()
                .map_err(|e| NotionErr { status: 0, msg: format!("Bad Notion response: {e}") });
        }
        let code = status.as_u16();
        let retry_after = resp
            .headers()
            .get(reqwest::header::RETRY_AFTER)
            .and_then(|v| v.to_str().ok())
            .map(String::from);
        if let (Some(d), Some(again)) = (retry_delay(code, retry_after.as_deref(), attempt), spare) {
            attempt += 1;
            std::thread::sleep(d);
            next = Some(again);
            continue;
        }
        let detail = resp
            .json::<Value>()
            .ok()
            .and_then(|v| v["message"].as_str().map(String::from))
            .unwrap_or_default();
        let msg = match code {
            401 => "Token invalid".to_string(),
            403 | 404 => "Database not shared with the integration".to_string(),
            429 => "Notion rate limit hit, try again shortly".to_string(),
            c if detail.is_empty() => format!("Notion error (HTTP {c})"),
            c => format!("Notion error (HTTP {c}): {detail}"),
        };
        return Err(NotionErr { status: code, msg });
    }
    unreachable!("send_raw loop always returns")
}

fn send(req: reqwest::blocking::RequestBuilder, tok: &str) -> Result<Value, String> {
    send_raw(req, tok).map_err(|e| e.msg)
}

/// Statuses hidden from the default "active" list.
const INACTIVE: [&str; 5] = ["Lost", "Transfered", "Archived", "delivered", "success"];

/// Query body for a scope: "success" = progress equals success; anything else
/// = "active" (progress is none of `INACTIVE`). Newest first.
fn query_body(scope: &str, cursor: Option<&str>) -> Value {
    let filter = if scope.trim().eq_ignore_ascii_case("success") {
        json!({ "property": "progress", "status": { "equals": "success" } })
    } else if scope.trim().eq_ignore_ascii_case("hidden") {
        let conds: Vec<Value> = ["Lost", "Transfered", "Archived", "delivered"]
            .iter()
            .map(|s| json!({ "property": "progress", "status": { "equals": s } }))
            .collect();
        json!({ "or": conds })
    } else {
        let conds: Vec<Value> = INACTIVE
            .iter()
            .map(|s| json!({ "property": "progress", "status": { "does_not_equal": s } }))
            .collect();
        json!({ "and": conds })
    };
    let mut body = json!({
        "page_size": 100,
        "filter": filter,
        "sorts": [{ "timestamp": "created_time", "direction": "descending" }],
    });
    if let Some(cur) = cursor {
        body["start_cursor"] = json!(cur);
    }
    body
}

/// Cards edited at or after `since` (ISO), every status, oldest edit first. A card whose status moved
/// out of a scope is still returned, so the caller can move or drop it.
fn query_body_changed_since(since: &str, cursor: Option<&str>) -> Value {
    let mut body = json!({
        "page_size": 100,
        "filter": { "timestamp": "last_edited_time", "last_edited_time": { "on_or_after": since } },
        "sorts": [{ "timestamp": "last_edited_time", "direction": "ascending" }],
    });
    if let Some(cur) = cursor {
        body["start_cursor"] = json!(cur);
    }
    body
}

/// Every card (any status) whose title contains all of `words` — a couple's film, teaser, reels…
/// Used live right before a drive delete, so the decision never rests on a stale list.
fn query_body_couple(words: &[String], cursor: Option<&str>) -> Value {
    let conds: Vec<Value> = words
        .iter()
        .filter(|w| !w.trim().is_empty())
        .map(|w| json!({ "property": "Name", "title": { "contains": w.trim() } }))
        .collect();
    let mut body = json!({ "page_size": 100, "filter": { "and": conds } });
    if let Some(cur) = cursor {
        body["start_cursor"] = json!(cur);
    }
    body
}

/// Property names `parse_project` reads (exact, incl. trailing spaces).
const WANTED_PROPS: [&str; 10] = [
    "Name", "Raw Data", "Brief ", "Clients", "Account Manager", "assignee", "progress", "Hard Drive",
    "Size in Gbs", "Date ",
];

/// Property ids for `WANTED_PROPS` found in a database schema; missing names are skipped.
fn wanted_prop_ids(schema: &Value) -> Vec<String> {
    let Some(props) = schema["properties"].as_object() else { return Vec::new() };
    WANTED_PROPS
        .iter()
        .filter_map(|w| {
            props
                .iter()
                .find(|(k, _)| k.trim() == w.trim())
                .and_then(|(_, p)| p["id"].as_str())
                .map(String::from)
        })
        .collect()
}

fn prop_ids_cache() -> &'static Mutex<HashMap<String, Vec<String>>> {
    static CACHE: OnceLock<Mutex<HashMap<String, Vec<String>>>> = OnceLock::new();
    CACHE.get_or_init(|| Mutex::new(HashMap::new()))
}

/// Ids of the properties to fetch (cached per db). Empty on schema failure
/// (not cached), meaning "fetch everything".
fn needed_prop_ids(c: &reqwest::blocking::Client, tok: &str, db: &str) -> Vec<String> {
    if let Some(v) = prop_ids_cache().lock().unwrap_or_else(|e| e.into_inner()).get(db) {
        return v.clone();
    }
    match send(c.get(format!("{API}/databases/{db}")), tok) {
        Ok(schema) => {
            let ids = wanted_prop_ids(&schema);
            if !ids.is_empty() {
                prop_ids_cache().lock().unwrap_or_else(|e| e.into_inner()).insert(db.to_string(), ids.clone());
            }
            ids
        }
        Err(_) => Vec::new(),
    }
}

fn query_page(
    c: &reqwest::blocking::Client,
    tok: &str,
    db: &str,
    body: &Value,
    prop_ids: &[String],
) -> Result<Value, String> {
    let mut url = format!("{API}/databases/{db}/query");
    for (i, id) in prop_ids.iter().enumerate() {
        url.push(if i == 0 { '?' } else { '&' });
        url.push_str("filter_properties=");
        url.push_str(&encode_component(id));
    }
    send(c.post(url).json(body), tok)
}

/// Percent-encode everything except RFC 3986 unreserved characters.
fn encode_component(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for b in s.bytes() {
        if b.is_ascii_alphanumeric() || matches!(b, b'-' | b'.' | b'_' | b'~') {
            out.push(b as char);
        } else {
            out.push_str(&format!("%{b:02X}"));
        }
    }
    out
}

/// Title of a related page (a client). Auth failures (401/403) propagate; any
/// other failure yields `Ok((None, cacheable))` so one unreadable client doesn't
/// sink the list; `cacheable` is false for transient failures.
fn client_name(c: &reqwest::blocking::Client, tok: &str, id: &str) -> Result<(Option<String>, bool), String> {
    match send_raw(c.get(format!("{API}/pages/{id}")), tok) {
        Ok(p) => Ok((
            p["properties"]
                .as_object()
                .and_then(|props| props.values().find(|v| v["type"] == "title").map(|v| plain(&v["title"])))
                .filter(|n| !n.is_empty()),
            true,
        )),
        Err(e) if e.status == 401 || e.status == 403 => Err(e.msg),
        Err(e) => Ok((None, cache_negative(e.status))),
    }
}

/// Whether a failed lookup is a definitive "no" worth caching (404). Transport
/// errors (0), rate limits (429) and 5xx are transient and must be retried later.
fn cache_negative(status: u16) -> bool {
    status == 404
}

/// Process-lifetime client-name cache. `None` = looked up, no access/no title.
fn client_cache() -> &'static Mutex<HashMap<String, Option<String>>> {
    static CACHE: OnceLock<Mutex<HashMap<String, Option<String>>>> = OnceLock::new();
    CACHE.get_or_init(|| Mutex::new(HashMap::new()))
}

#[derive(Serialize, Clone, Copy)]
#[serde(rename_all = "camelCase")]
struct ListProgress {
    pages: usize,
    clients_done: usize,
    clients_total: usize,
}

fn list_projects_blocking(
    db: &str,
    body_for: &dyn Fn(Option<&str>) -> Value,
    on_progress: &(dyn Fn(ListProgress) + Sync),
) -> Result<Vec<NotionProject>, String> {
    let tok = token()?;
    let c = client();
    let prop_ids = needed_prop_ids(&c, &tok, db);
    let mut pages: Vec<Value> = Vec::new();
    let mut cursor: Option<String> = None;
    loop {
        let r = query_page(&c, &tok, db, &body_for(cursor.as_deref()), &prop_ids)?;
        if let Some(a) = r["results"].as_array() {
            pages.extend(a.iter().cloned());
        }
        on_progress(ListProgress { pages: pages.len(), clients_done: 0, clients_total: 0 });
        match (r["has_more"].as_bool().unwrap_or(false), r["next_cursor"].as_str()) {
            (true, Some(n)) => cursor = Some(n.to_string()),
            _ => break,
        }
    }
    let store = client_cache();
    let mut todo: Vec<String> = Vec::new();
    {
        let g = store.lock().unwrap_or_else(|e| e.into_inner());
        for p in &pages {
            for id in relation_ids(prop(p, "Clients")) {
                if !g.contains_key(&id) && !todo.contains(&id) {
                    todo.push(id);
                }
            }
        }
    }
    if !todo.is_empty() {
        let total = todo.len();
        let done = AtomicUsize::new(0);
        let n_pages = pages.len();
        on_progress(ListProgress { pages: n_pages, clients_done: 0, clients_total: total });
        let wanted = todo.clone();
        let queue = Mutex::new(todo);
        let fatal: Mutex<Option<String>> = Mutex::new(None);
        std::thread::scope(|s| {
            for _ in 0..3 {
                s.spawn(|| loop {
                    if fatal.lock().unwrap_or_else(|e| e.into_inner()).is_some() {
                        break;
                    }
                    let Some(id) = queue.lock().unwrap_or_else(|e| e.into_inner()).pop() else { break };
                    let res = client_name(&c, &tok, &id);
                    let d = done.fetch_add(1, Ordering::SeqCst) + 1;
                    on_progress(ListProgress { pages: n_pages, clients_done: d, clients_total: total });
                    match res {
                        Ok((name, cacheable)) => {
                            if cacheable {
                                store.lock().unwrap_or_else(|e| e.into_inner()).insert(id, name);
                            }
                        }
                        Err(e) => {
                            fatal.lock().unwrap_or_else(|e| e.into_inner()).get_or_insert(e);
                            break;
                        }
                    }
                });
            }
        });
        if let Some(e) = fatal.into_inner().unwrap_or_else(|e| e.into_inner()) {
            return Err(e);
        }
        // Second, slower pass for lookups Notion rate-limited or that timed out: a card listed with a blank
        // client can't be tied to its couple's other cards (delete safety depends on that).
        let retry: Vec<String> = {
            let g = store.lock().unwrap_or_else(|e| e.into_inner());
            wanted.into_iter().filter(|id| !g.contains_key(id)).collect()
        };
        for id in retry {
            std::thread::sleep(Duration::from_millis(400));
            let (name, cacheable) = client_name(&c, &tok, &id)?;
            if cacheable {
                store.lock().unwrap_or_else(|e| e.into_inner()).insert(id, name);
            }
        }
    }
    let cache: HashMap<String, String> = store
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .iter()
        .filter_map(|(k, v)| v.clone().map(|n| (k.clone(), n)))
        .collect();
    Ok(pages.iter().map(|p| parse_project(p, &cache)).collect())
}

/// Links in one page of comments, from the given authors only, first poster wins on duplicates.
fn collect_comment_links(resp: &Value, author_ids: &[String], out: &mut Vec<CommentLink>) {
    for cm in resp["results"].as_array().into_iter().flatten() {
        let by = cm["created_by"]["id"].as_str().unwrap_or("");
        if !author_ids.iter().any(|a| a == by) {
            continue;
        }
        for url in run_links(&cm["rich_text"]) {
            if !out.iter().any(|l| l.url == url) {
                out.push(CommentLink { url, author_id: by.to_string() });
            }
        }
    }
}

fn comment_links_blocking(page_id: &str, author_ids: &[String]) -> Result<Vec<CommentLink>, String> {
    let tok = token()?;
    let c = client();
    let mut out = Vec::new();
    let mut cursor: Option<String> = None;
    loop {
        let mut url = format!("{API}/comments?block_id={page_id}&page_size=100");
        if let Some(cur) = &cursor {
            url.push_str(&format!("&start_cursor={cur}"));
        }
        let r = send(c.get(url), &tok)?;
        collect_comment_links(&r, author_ids, &mut out);
        match (r["has_more"].as_bool().unwrap_or(false), r["next_cursor"].as_str()) {
            (true, Some(n)) => cursor = Some(n.to_string()),
            _ => break,
        }
    }
    Ok(out)
}

/// The only progress transitions FDM may write (case-insensitive, trimmed).
pub fn transition_allowed(from: &str, to: &str) -> bool {
    let (f, t) = (from.trim().to_ascii_lowercase(), to.trim().to_ascii_lowercase());
    matches!((f.as_str(), t.as_str()), ("not downloaded", "downloaded") | ("downloaded", "copied"))
}

/// A page's `progress` status name ("" when unset).
fn progress_of(page: &Value) -> String {
    prop(page, "progress")["status"]["name"].as_str().unwrap_or("").to_string()
}

/// Re-read one page's current `progress` from Notion. The write guard and the
/// pre-delete check share this.
fn read_progress(c: &reqwest::blocking::Client, tok: &str, page_id: &str) -> Result<String, String> {
    let page = send(c.get(format!("{API}/pages/{page_id}")), tok)?;
    Ok(progress_of(&page))
}

fn set_progress_blocking(page_id: &str, from: &str, to: &str) -> Result<WriteOutcome, String> {
    if !transition_allowed(from, to) {
        return Err(format!("Progress change not allowed: {from} -> {to}"));
    }
    let tok = token()?;
    let c = client();
    let current = read_progress(&c, &tok, page_id)?;
    if !guard_progress(&current, from) {
        return Ok(WriteOutcome::Skipped { current });
    }
    let body = json!({ "properties": { "progress": { "status": { "name": to } } } });
    send(c.patch(format!("{API}/pages/{page_id}")).json(&body), &tok)?;
    Ok(WriteOutcome::Updated)
}

fn test_blocking(db: &str) -> Result<usize, String> {
    let tok = token()?;
    let mut body = query_body("active", None);
    body["page_size"] = json!(1);
    let r = query_page(&client(), &tok, db, &body, &[])?;
    Ok(r["results"].as_array().map(|a| a.len()).unwrap_or(0))
}

#[tauri::command]
pub async fn notion_list_projects(
    app: AppHandle,
    database_id: String,
    scope: Option<String>,
) -> Result<Vec<NotionProject>, String> {
    let scope = scope.unwrap_or_else(|| "active".to_string());
    tauri::async_runtime::spawn_blocking(move || {
        list_projects_blocking(&database_id, &|cur| query_body(&scope, cur), &|p| {
            let _ = app.emit("notion-list-progress", p);
        })
    })
        .await
        .map_err(|e| e.to_string())?
}

/// Every card edited at or after `since` (ISO), any status: the delta sync.
#[tauri::command]
pub async fn notion_list_changed(
    app: AppHandle,
    database_id: String,
    since: String,
) -> Result<Vec<NotionProject>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        list_projects_blocking(&database_id, &|cur| query_body_changed_since(&since, cur), &|p| {
            let _ = app.emit("notion-list-progress", p);
        })
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Every card whose name contains all of `words` (any status), read live from Notion.
#[tauri::command]
pub async fn notion_find_couple_cards(
    database_id: String,
    words: Vec<String>,
) -> Result<Vec<NotionProject>, String> {
    if words.iter().all(|w| w.trim().is_empty()) {
        return Err("No couple name to look up".into());
    }
    tauri::async_runtime::spawn_blocking(move || {
        list_projects_blocking(&database_id, &|cur| query_body_couple(&words, cur), &|_| {})
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn notion_comment_links(page_id: String, author_ids: Vec<String>) -> Result<Vec<CommentLink>, String> {
    tauri::async_runtime::spawn_blocking(move || comment_links_blocking(&page_id, &author_ids))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn notion_set_progress(page_id: String, from: String, to: String) -> Result<WriteOutcome, String> {
    tauri::async_runtime::spawn_blocking(move || set_progress_blocking(&page_id, &from, &to))
        .await
        .map_err(|e| e.to_string())?
}

/// Body for a plain-text comment on a page (one text object, capped at Notion's 2000 characters).
fn comment_body(page_id: &str, text: &str) -> Value {
    let content: String = text.chars().take(2000).collect();
    serde_json::json!({
        "parent": { "page_id": page_id },
        "rich_text": [{ "type": "text", "text": { "content": content } }],
    })
}

/// Post a comment on a project card (e.g. where FDM is downloading it).
/// Needs the integration's "Insert comments" capability in Notion.
#[tauri::command]
pub async fn notion_add_comment(page_id: String, text: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let tok = token()?;
        let req = client().post(format!("{API}/comments")).json(&comment_body(&page_id, &text));
        match send_raw(req, &tok) {
            Ok(_) => Ok(()),
            Err(e) if e.status == 403 => {
                Err("Notion didn't allow the comment: turn on \"Insert comments\" for the FDM integration in Notion.".into())
            }
            Err(e) => Err(e.msg),
        }
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Read-only: one page's current `progress`, re-read right before a drive delete.
#[tauri::command]
pub async fn notion_get_progress(page_id: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let tok = token()?;
        read_progress(&client(), &tok, &page_id)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn notion_test(database_id: String) -> Result<usize, String> {
    tauri::async_runtime::spawn_blocking(move || test_blocking(&database_id))
        .await
        .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    #[test]
    fn query_body_scopes() {
        use super::query_body;
        let b = query_body("active", Some("cur"));
        let conds = b["filter"]["and"].as_array().unwrap();
        assert_eq!(conds.len(), 5);
        assert_eq!(conds[0]["property"], "progress");
        assert_eq!(conds[0]["status"]["does_not_equal"], "Lost");
        assert_eq!(conds[4]["status"]["does_not_equal"], "success");
        assert_eq!(b["sorts"][0]["timestamp"], "created_time");
        assert_eq!(b["sorts"][0]["direction"], "descending");
        assert_eq!(b["start_cursor"], "cur");
        let s = query_body("success", None);
        assert_eq!(s["filter"]["status"]["equals"], "success");
        assert!(s.get("start_cursor").is_none());
        assert_eq!(query_body("weird", None)["filter"]["and"].as_array().unwrap().len(), 5);
    }

    #[test]
    fn changed_since_body_has_no_status_filter() {
        let b = super::query_body_changed_since("2026-12-03T00:00:00Z", Some("c2"));
        assert_eq!(b["filter"]["timestamp"], "last_edited_time");
        assert_eq!(b["filter"]["last_edited_time"]["on_or_after"], "2026-12-03T00:00:00Z");
        assert!(b["filter"].get("and").is_none() && b["filter"].get("property").is_none());
        assert_eq!(b["sorts"][0]["timestamp"], "last_edited_time");
        assert_eq!(b["sorts"][0]["direction"], "ascending");
        assert_eq!(b["start_cursor"], "c2");
        assert_eq!(b["page_size"], 100);
    }

    #[test]
    fn couple_cards_body_requires_every_name_word() {
        let b = super::query_body_couple(&["emma".to_string(), "pablo".to_string()], Some("c"));
        let conds = b["filter"]["and"].as_array().unwrap();
        assert_eq!(conds.len(), 2);
        assert_eq!(conds[0]["property"], "Name");
        assert_eq!(conds[0]["title"]["contains"], "emma");
        assert_eq!(conds[1]["title"]["contains"], "pablo");
        assert_eq!(b["start_cursor"], "c");
        // Blank words are dropped; none at all means "no query".
        assert!(super::query_body_couple(&["".to_string()], None)["filter"]["and"].as_array().unwrap().is_empty());
    }

    #[test]
    fn parse_project_reads_timestamps() {
        let page = serde_json::json!({
            "id": "p1", "url": "u", "last_edited_time": "2026-12-03T10:00:00.000Z",
            "created_time": "2026-11-01T09:00:00.000Z", "properties": {}
        });
        let p = super::parse_project(&page, &std::collections::HashMap::new());
        assert_eq!(p.last_edited, "2026-12-03T10:00:00.000Z");
        assert_eq!(p.created, "2026-11-01T09:00:00.000Z");
        let v = serde_json::to_value(&p).unwrap();
        assert_eq!(v["lastEdited"], "2026-12-03T10:00:00.000Z");
    }

    #[test]
    fn comment_links_carry_their_author() {
        let page = serde_json::json!({"results": [
            {"created_by": {"id": "am1"}, "rich_text": [{"plain_text": "see https://mab.to/t/x", "href": null}]},
            {"created_by": {"id": "editor"}, "rich_text": [{"plain_text": "https://we.tl/t-ignored", "href": null}]},
            {"created_by": {"id": "am1"}, "rich_text": [{"plain_text": "again https://mab.to/t/x", "href": null}]}
        ]});
        let mut out = Vec::new();
        super::collect_comment_links(&page, &["am1".to_string()], &mut out);
        assert_eq!(out.len(), 1);
        assert_eq!(out[0].url, "https://mab.to/t/x");
        assert_eq!(out[0].author_id, "am1");
        assert_eq!(serde_json::to_value(&out[0]).unwrap()["authorId"], "am1");
    }

    #[test]
    fn encodes_prop_ids() {
        assert_eq!(super::encode_component("a%3A;[b]~"), "a%253A%3B%5Bb%5D~");
    }

    #[test]
    fn query_body_hidden_scope() {
        let b = super::query_body("hidden", None);
        let conds = b["filter"]["or"].as_array().unwrap();
        let names: Vec<&str> = conds.iter().map(|c| c["status"]["equals"].as_str().unwrap()).collect();
        assert_eq!(names, ["Lost", "Transfered", "Archived", "delivered"]);
        assert!(conds.iter().all(|c| c["property"] == "progress"));
        assert_eq!(b["sorts"][0]["timestamp"], "created_time");
        assert_eq!(b["sorts"][0]["direction"], "descending");
    }

    #[test]
    fn wanted_ids_ignore_whitespace_differences() {
        let schema = serde_json::json!({"properties": {
            "Brief": {"id": "b1"}, "Date": {"id": "d1"}, " Name ": {"id": "n1"}
        }});
        assert_eq!(super::wanted_prop_ids(&schema), vec!["n1", "b1", "d1"]);
    }

    #[test]
    fn wanted_ids_skip_missing() {
        use super::wanted_prop_ids;
        let schema = serde_json::json!({"properties": {
            "Name": {"id": "title"}, "Brief ": {"id": "a%3Ab"}, "Other": {"id": "zz"}, "progress": {"id": "p;[1]"}
        }});
        assert_eq!(wanted_prop_ids(&schema), vec!["title", "a%3Ab", "p;[1]"]);
        assert!(wanted_prop_ids(&serde_json::json!({})).is_empty());
    }

    #[test]
    fn negative_cache_only_for_definitive() {
        use super::cache_negative;
        assert!(cache_negative(404));
        for st in [0, 429, 500, 502, 503, 504] {
            assert!(!cache_negative(st), "{st}");
        }
    }

    #[test]
    fn retry_delay_rules() {
        use super::retry_delay;
        use std::time::Duration;
        assert_eq!(retry_delay(429, Some("2"), 0), Some(Duration::from_secs(2)));
        assert_eq!(retry_delay(429, None, 0), Some(Duration::from_secs(1)));
        assert_eq!(retry_delay(503, None, 2), Some(Duration::from_secs(4)));
        assert_eq!(retry_delay(502, Some("junk"), 3), Some(Duration::from_secs(8)));
        assert_eq!(retry_delay(429, Some("999"), 0), Some(Duration::from_secs(60)));
        assert_eq!(retry_delay(400, None, 0), None);
        assert_eq!(retry_delay(429, Some("2"), 4), None);
    }

    #[test]
    fn comment_body_is_a_plain_text_comment_on_the_page() {
        let b = super::comment_body("page-1", "Downloading to PC1 > Desktop > Acme > Sam & Alex");
        assert_eq!(b["parent"]["page_id"], "page-1");
        assert_eq!(b["rich_text"][0]["type"], "text");
        assert_eq!(b["rich_text"][0]["text"]["content"], "Downloading to PC1 > Desktop > Acme > Sam & Alex");
        // Notion caps one text object at 2000 characters.
        let long = "x".repeat(2500);
        assert_eq!(super::comment_body("p", &long)["rich_text"][0]["text"]["content"].as_str().unwrap().chars().count(), 2000);
    }

    #[test]
    fn network_failures_retry_then_explain_plainly() {
        use super::{offline_msg, retry_delay, TRANSPORT};
        use std::time::Duration;
        // A dropped connection / timeout backs off like a 503.
        assert_eq!(retry_delay(TRANSPORT, None, 0), Some(Duration::from_secs(1)));
        assert_eq!(retry_delay(TRANSPORT, None, 3), Some(Duration::from_secs(8)));
        assert_eq!(retry_delay(TRANSPORT, None, 4), None);
        // The message names the cause, not the request URL.
        let m = offline_msg("dns error: failed to lookup address information");
        assert!(m.starts_with("Couldn't reach Notion"), "{m}");
        assert!(m.contains("dns error"), "{m}");
        assert!(!m.contains("https://"), "{m}");
        assert_eq!(offline_msg(""), "Couldn't reach Notion. Check your internet connection and sync again.");
    }

    use super::*;

    #[test]
    fn extracts_all_links_once() {
        let t = "[https://www.dropbox.com/scl/fo/a?rlkey=x&dl=0](https://www.dropbox.com/scl/fo/a?rlkey=x&dl=0)<br /><br />see https://we.tl/t-abc. and (https://drive.google.com/drive/folders/1W3H?usp=drive_link)";
        assert_eq!(extract_links(t), vec![
            "https://www.dropbox.com/scl/fo/a?rlkey=x&dl=0",
            "https://we.tl/t-abc",
            "https://drive.google.com/drive/folders/1W3H?usp=drive_link",
        ]);
    }

    #[test]
    fn parses_fixture_page() {
        let page: serde_json::Value = serde_json::from_str(include_str!("../tests/fixtures/notion_page.json")).unwrap();
        let mut clients = HashMap::new();
        clients.insert("26ebed81-9e04-80d6-88bc-d3d9aa9c404b".into(), "Sharp Films".into());
        let p = parse_project(&page, &clients);
        assert_eq!(p.name, "Wedding of Manny & Gwen RAW");
        assert_eq!(p.client, "Sharp Films");
        assert_eq!(p.raw_links.len(), 2);
        assert_eq!(p.hard_drives, vec!["Illinois 2"]);
        assert_eq!(p.progress, "delivered");
        assert_eq!(p.account_manager_ids, vec!["189d872b-594c-8128-a153-00027f1d6c7e"]);
    }

    #[test]
    fn progress_of_reads_status_name_or_empty() {
        let page: serde_json::Value = serde_json::from_str(include_str!("../tests/fixtures/notion_page.json")).unwrap();
        assert_eq!(progress_of(&page), "delivered");
        assert_eq!(progress_of(&json!({"properties": {}})), "");
    }

    #[test]
    fn guard_requires_exact_from() {
        assert!(guard_progress(" Not Downloaded ", "not downloaded"));
        assert!(!guard_progress("On Hold", "Not Downloaded"));
        assert!(!guard_progress("Downloaded", "Not Downloaded"));
    }

    #[test]
    fn transition_allowlist() {
        assert!(transition_allowed("Not Downloaded", "Downloaded"));
        assert!(transition_allowed(" downloaded ", "COPIED"));
        assert!(!transition_allowed("Downloaded", "success"));
        assert!(!transition_allowed("x", "delivered"));
        assert!(!transition_allowed("Copied", "Downloaded"));
        assert!(!transition_allowed("Not Downloaded", "Copied"));
    }

    #[test]
    fn empty_client_name_does_not_shadow_later_relation() {
        let page = json!({"id":"p","properties":{"Clients":{"type":"relation","relation":[{"id":"a"},{"id":"b"}]}}});
        let mut clients = HashMap::new();
        clients.insert("a".to_string(), String::new());
        clients.insert("b".to_string(), "Sharp Films".to_string());
        assert_eq!(parse_project(&page, &clients).client, "Sharp Films");
    }

    #[test]
    fn parses_size_and_misc_fields() {
        let page: serde_json::Value = serde_json::from_str(include_str!("../tests/fixtures/notion_page.json")).unwrap();
        let p = parse_project(&page, &HashMap::new());
        assert_eq!(p.size_gb, Some(412.5));
        assert_eq!(p.date.as_deref(), Some("2026-11-20"));
        assert_eq!(p.brief_links, vec!["https://docs.google.com/document/d/1abc/edit"]);
        assert_eq!(p.client, "");
        assert_eq!(parse_size("0"), None);
    }
}
