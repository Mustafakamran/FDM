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

pub(crate) const API: &str = "https://api.notion.com/v1";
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
    pub assignee_names: Vec<String>,
    /// The card's "start date" and "approved date" (ISO).
    pub start_date: Option<String>,
    pub approved_date: Option<String>,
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

/// A link found in a comment: who posted it, when, and what else the comment said.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct CommentLink {
    pub url: String,
    pub author_id: String,
    /// "" when Notion doesn't say.
    pub author: String,
    /// ISO time of the comment.
    pub at: String,
    pub note: String,
    /// Posted through FDM: Notion only knows it came from the integration, so `author` is the name given in FDM.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub fdm: bool,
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

pub(crate) fn plain(runs: &Value) -> String {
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

fn day(page: &Value, name: &str) -> Option<String> {
    prop(page, name)["date"]["start"].as_str().map(String::from)
}

pub fn parse_project(page: &Value, clients: &HashMap<String, String>) -> NotionProject {
    let (am_ids, am_names) = people(prop(page, "Account Manager"));
    let (assignee_ids, assignee_names) = people(prop(page, "assignee"));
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
        assignee_names,
        start_date: day(page, "start date"),
        approved_date: day(page, "approved date"),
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

pub(crate) fn client() -> reqwest::blocking::Client {
    reqwest::blocking::Client::builder()
        .timeout(Duration::from_secs(30))
        .build()
        .unwrap_or_else(|_| reqwest::blocking::Client::new())
}

pub(crate) fn token() -> Result<String, String> {
    crate::secrets::get_secret("notion_token")?
        .filter(|t| !t.trim().is_empty())
        .ok_or_else(|| "Notion isn't connected".to_string())
}

/// Error from a Notion call; `status` is the HTTP status (0 = transport/parse).
pub(crate) struct NotionErr {
    pub(crate) status: u16,
    pub(crate) msg: String,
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
    send_with(req, tok, NOTION_VERSION, false)
}

/// `once`: the request must never reach Notion twice (posting a comment), so only a rate limit -
/// which means it wasn't accepted - is tried again.
pub(crate) fn send_with(req: reqwest::blocking::RequestBuilder, tok: &str, version: &str, once: bool) -> Result<Value, NotionErr> {
    let retry_delay = |status: u16, after: Option<&str>, attempt: u32| {
        if once && status != 429 { None } else { retry_delay(status, after, attempt) }
    };
    let mut next = Some(req.bearer_auth(tok).header("Notion-Version", version));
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
const WANTED_PROPS: [&str; 12] = [
    "Name", "Raw Data", "Brief ", "Clients", "Account Manager", "assignee", "progress", "Hard Drive",
    "Size in Gbs", "Date ", "start date", "approved date",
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
pub(crate) fn client_name(c: &reqwest::blocking::Client, tok: &str, id: &str) -> Result<(Option<String>, bool), String> {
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
    let mut out: Vec<NotionProject> = pages.iter().map(|p| parse_project(p, &cache)).collect();
    for p in &mut out {
        for (ids, names) in [(&p.assignee_ids, &mut p.assignee_names), (&p.account_manager_ids, &mut p.account_manager_names)] {
            for (id, name) in ids.iter().zip(names.iter_mut()).filter(|(_, n)| n.is_empty()) {
                *name = user_name(&c, &tok, id);
            }
        }
    }
    Ok(out)
}

/// A person's name by id, looked up once per session: lists and comments leave out guests' names.
pub(crate) fn user_name(c: &reqwest::blocking::Client, tok: &str, id: &str) -> String {
    static CACHE: OnceLock<Mutex<HashMap<String, String>>> = OnceLock::new();
    let cache = CACHE.get_or_init(|| Mutex::new(HashMap::new()));
    if let Some(n) = cache.lock().unwrap_or_else(|e| e.into_inner()).get(id) {
        return n.clone();
    }
    let name = match send_raw(c.get(format!("{API}/users/{id}")), tok) {
        Ok(u) => u["name"].as_str().unwrap_or("").to_string(),
        Err(e) if e.status == TRANSPORT || e.status == 429 || e.status >= 500 => return String::new(), // ask again next time
        Err(_) => String::new(),
    };
    cache.lock().unwrap_or_else(|e| e.into_inner()).insert(id.to_string(), name.clone());
    name
}

/// Every link in one page of comments, in order.
fn collect_comment_links(resp: &Value, out: &mut Vec<CommentLink>) {
    for cm in resp["results"].as_array().into_iter().flatten() {
        let custom = cm["display_name"]["type"] == "custom";
        let by = cm["display_name"]["resolved_name"].as_str().unwrap_or("");
        let fdm = custom && (by == "FDM" || by.starts_with("FDM · "));
        if custom && !fdm {
            continue;
        }
        let note = note_text(&cm["rich_text"]);
        let links = if fdm { shared_links(cm, &note) } else { run_links(&cm["rich_text"]) };
        if fdm {
            out.extend(links.into_iter().map(|url| CommentLink {
                url,
                author_id: String::new(),
                author: by.trim_start_matches("FDM").trim_start_matches(" · ").to_string(),
                at: cm["created_time"].as_str().unwrap_or("").to_string(),
                note: note.clone(),
                fdm: true,
            }));
            continue;
        }
        for url in links {
            out.push(CommentLink {
                url,
                author_id: cm["created_by"]["id"].as_str().unwrap_or("").to_string(),
                author: cm["created_by"]["name"].as_str().unwrap_or("").to_string(),
                at: cm["created_time"].as_str().unwrap_or("").to_string(),
                note: note.clone(),
                fdm: false,
            });
        }
    }
}

/// The links somebody shared in a comment posted through FDM. A review sent from FDM links the file it's
/// about as plain words, with something said about it: that's no delivery. A shared link shows as its
/// folder's name, or (from older versions) is all the comment says.
fn shared_links(cm: &Value, note: &str) -> Vec<String> {
    let mut out = Vec::new();
    for r in cm["rich_text"].as_array().into_iter().flatten() {
        if let Some(h) = r["text"]["link"]["url"].as_str().or(r["href"].as_str()) {
            for l in extract_links(h) {
                push_unique(&mut out, l);
            }
        }
    }
    if out.is_empty() && note.is_empty() && cm["attachments"].as_array().is_none_or(|a| a.is_empty()) {
        out = run_links(&cm["rich_text"]);
    }
    // An address in the owner's own account, which nobody else can look into.
    out.retain(|l| !l.contains("dropbox.com/home"));
    out
}

/// What a comment says besides its links and who it tags, shortened.
fn note_text(runs: &Value) -> String {
    let mut s = String::new();
    for r in runs.as_array().into_iter().flatten() {
        if r["type"] != "mention" {
            s.push_str(r["plain_text"].as_str().unwrap_or(""));
        }
        s.push(' ');
    }
    let words: Vec<&str> = s.split_whitespace().filter(|w| !w.contains("http://") && !w.contains("https://")).collect();
    let text = words.join(" ");
    if text.chars().count() <= 240 {
        return text;
    }
    format!("{}…", text.chars().take(240).collect::<String>().trim_end())
}

fn comment_links_blocking(page_id: &str) -> Result<Vec<CommentLink>, String> {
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
        collect_comment_links(&r, &mut out);
        match (r["has_more"].as_bool().unwrap_or(false), r["next_cursor"].as_str()) {
            (true, Some(n)) => cursor = Some(n.to_string()),
            _ => break,
        }
    }
    for l in out.iter_mut().filter(|l| l.author.is_empty() && !l.author_id.is_empty()) {
        l.author = user_name(&c, &tok, &l.author_id);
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
pub async fn notion_comment_links(page_id: String) -> Result<Vec<CommentLink>, String> {
    tauri::async_runtime::spawn_blocking(move || comment_links_blocking(&page_id))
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
/// Who a comment is from. Without it Notion can show "Unnamed bot" even when the integration has a name.
fn display_name() -> Value {
    display_name_for(None)
}

/// "FDM", or "FDM · Mustafa" when the reviewer has given FDM their name.
fn display_name_for(author: Option<&str>) -> Value {
    let name = match author.map(str::trim).filter(|a| !a.is_empty()) {
        Some(a) => format!("FDM · {}", a.chars().take(60).collect::<String>()),
        None => "FDM".to_string(),
    };
    json!({ "type": "custom", "custom": { "name": name } })
}

fn comment_body(page_id: &str, text: &str) -> Value {
    let content: String = text.chars().take(2000).collect();
    serde_json::json!({
        "parent": { "page_id": page_id },
        "rich_text": [{ "type": "text", "text": { "content": content } }],
        "display_name": display_name(),
    })
}

/// Post a comment on a project card (e.g. where FDM is downloading it).
/// Needs the integration's "Insert comments" capability in Notion.
#[tauri::command]
pub async fn notion_add_comment(page_id: String, text: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let tok = token()?;
        let req = client().post(format!("{API}/comments")).json(&comment_body(&page_id, &text));
        match send_with(req, &tok, REVIEW_VERSION, true) {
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
// ---------------------------------------------------------------------------
// Sending a video review to its card: comment (with the PDF and @mentions) + progress
// ---------------------------------------------------------------------------

/// The version whose docs describe comment attachments and file uploads.
pub(crate) const REVIEW_VERSION: &str = "2026-03-11";
/// Notion's limit for a file sent in one piece.
const MAX_UPLOAD: usize = 20 * 1024 * 1024;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct Person {
    pub id: String,
    pub name: String,
}

/// What the send preview needs, read fresh from the card.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReviewCard {
    pub progress: String,
    pub editors: Vec<Person>,
    pub account_managers: Vec<Person>,
    /// Everyone who can be tagged: people on the card, in its comments, and the workspace's members.
    pub people: Vec<Person>,
    /// Every progress this database has, in Notion's order.
    pub statuses: Vec<StatusOption>,
}

/// One choice of the `progress` property, with Notion's colour name and group ("To-do", "Complete"…).
#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct StatusOption {
    pub name: String,
    pub color: String,
    pub group: String,
}

/// One piece of the comment, in order: text, or someone to tag.
#[derive(Debug, Clone, Deserialize)]
#[serde(untagged)]
pub enum CommentPart {
    Mention { user: String },
    Text {
        text: String,
        /// Where it leads: the words show as a link, not the address.
        #[serde(default)]
        link: Option<String>,
    },
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReviewComment {
    pub parts: Vec<CommentPart>,
    pub pdf_base64: Option<String>,
    pub pdf_name: Option<String>,
    /// The reviewer's name from Home ("Mustafa"): the comment shows as "FDM · Mustafa".
    #[serde(default)]
    pub author: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReviewSent {
    /// The comment is on the card. If the progress then failed, only that needs trying again.
    pub commented: bool,
    pub progress_error: Option<String>,
}

fn people_in(p: &Value) -> Vec<Person> {
    let (ids, names) = people(p);
    ids.into_iter().zip(names).map(|(id, name)| Person { id, name }).collect()
}

/// Add people, one entry per id; a name fills in an entry that had none.
fn add_people(out: &mut Vec<Person>, more: Vec<Person>) {
    for p in more {
        match out.iter_mut().find(|o| o.id == p.id) {
            Some(o) if o.name.is_empty() => o.name = p.name,
            Some(_) => {}
            None => out.push(p),
        }
    }
}

/// Everyone in a page of comments: who wrote them (no name in the reply) and who they tag.
fn comment_people(resp: &Value) -> Vec<Person> {
    let mut out = Vec::new();
    for cm in resp["results"].as_array().into_iter().flatten() {
        if let Some(id) = cm["created_by"]["id"].as_str() {
            add_people(&mut out, vec![Person { id: id.into(), name: String::new() }]);
        }
        for r in cm["rich_text"].as_array().into_iter().flatten() {
            if let Some(id) = r["mention"]["user"]["id"].as_str() {
                let name = r["plain_text"].as_str().unwrap_or("").trim_start_matches('@').trim().to_string();
                add_people(&mut out, vec![Person { id: id.into(), name }]);
            }
        }
    }
    out
}

/// The `progress` choices from a database's schema, group by group as Notion lists them.
fn status_options(schema: &Value) -> Vec<StatusOption> {
    let status = &prop(schema, "progress")["status"];
    let options: Vec<&Value> = status["options"].as_array().into_iter().flatten().collect();
    let make = |o: &Value, group: &str| {
        Some(StatusOption { name: o["name"].as_str()?.into(), color: o["color"].as_str().unwrap_or("default").into(), group: group.into() })
    };
    let mut out = Vec::new();
    for g in status["groups"].as_array().into_iter().flatten() {
        for id in g["option_ids"].as_array().into_iter().flatten() {
            if let Some(o) = options.iter().find(|o| o["id"] == *id) {
                out.extend(make(o, g["name"].as_str().unwrap_or("")));
            }
        }
    }
    // A choice in no group still has to be offered.
    for o in options {
        if !out.iter().any(|s: &StatusOption| Some(s.name.as_str()) == o["name"].as_str()) {
            out.extend(make(o, ""));
        }
    }
    out
}

/// A database's choices, read once per session.
fn statuses_of(c: &reqwest::blocking::Client, tok: &str, db: &str) -> Vec<StatusOption> {
    static CACHE: OnceLock<Mutex<HashMap<String, Vec<StatusOption>>>> = OnceLock::new();
    let cache = CACHE.get_or_init(|| Mutex::new(HashMap::new()));
    if let Some(v) = cache.lock().unwrap_or_else(|e| e.into_inner()).get(db) {
        return v.clone();
    }
    let list = send(c.get(format!("{API}/databases/{db}")), tok).map(|s| status_options(&s)).unwrap_or_default();
    if !list.is_empty() {
        cache.lock().unwrap_or_else(|e| e.into_inner()).insert(db.into(), list.clone());
    }
    list
}

fn review_card_blocking(page_id: &str) -> Result<ReviewCard, String> {
    let tok = token()?;
    let c = client();
    let page = send(c.get(format!("{API}/pages/{page_id}")), &tok)?;
    let editors = people_in(prop(&page, "assignee"));
    let account_managers = people_in(prop(&page, "Account Manager"));
    let mut all = Vec::new();
    for v in page["properties"].as_object().into_iter().flat_map(|p| p.values()) {
        if v["type"] == "people" {
            add_people(&mut all, people_in(v));
        }
    }
    // Extras for the "also tag" list: without them the card's own people still work.
    if let Ok(r) = send(c.get(format!("{API}/comments?block_id={page_id}&page_size=100")), &tok) {
        add_people(&mut all, comment_people(&r));
    }
    let mut bots: Vec<String> = Vec::new();
    if let Ok(r) = send(c.get(format!("{API}/users?page_size=100")), &tok) {
        for u in r["results"].as_array().into_iter().flatten() {
            let id = u["id"].as_str().unwrap_or("").to_string();
            if u["type"] == "person" {
                add_people(&mut all, vec![Person { id, name: u["name"].as_str().unwrap_or("").into() }]);
            } else {
                bots.push(id);
            }
        }
    }
    // Guests aren't in the members list: look the few unnamed ones up by id.
    for p in all.iter_mut().filter(|p| p.name.is_empty() && !bots.contains(&p.id)).take(12) {
        if let Ok(u) = send(c.get(format!("{API}/users/{}", p.id)), &tok) {
            if u["type"] == "person" {
                p.name = u["name"].as_str().unwrap_or("").into();
            }
        }
    }
    all.retain(|p| !p.name.is_empty());
    all.sort_by_key(|p| p.name.to_lowercase());
    let statuses = page["parent"]["database_id"].as_str().map(|db| statuses_of(&c, &tok, db)).unwrap_or_default();
    Ok(ReviewCard { progress: progress_of(&page), editors, account_managers, people: all, statuses })
}

#[cfg(test)]
fn review_comment_body(page_id: &str, parts: &[CommentPart], upload_id: Option<&str>) -> Value {
    review_comment_body_from(page_id, parts, upload_id, None)
}

pub(crate) fn review_comment_body_from(page_id: &str, parts: &[CommentPart], upload_id: Option<&str>, author: Option<&str>) -> Value {
    let mut body = json!({ "parent": { "page_id": page_id }, "rich_text": rich_parts(parts), "display_name": display_name_for(author) });
    if let Some(id) = upload_id {
        body["attachments"] = json!([{ "type": "file_upload", "file_upload_id": id }]);
    }
    body
}

/// Words and tags as Notion's rich text.
pub(crate) fn rich_parts(parts: &[CommentPart]) -> Vec<Value> {
    parts
        .iter()
        .filter_map(|p| match p {
            CommentPart::Mention { user } => Some(json!({ "type": "mention", "mention": { "type": "user", "user": { "id": user } } })),
            CommentPart::Text { text, .. } if text.is_empty() => None,
            CommentPart::Text { text, link } => {
                let content: String = text.chars().take(2000).collect();
                let mut t = json!({ "content": content });
                if let Some(url) = link.as_deref().filter(|u| u.starts_with("https://") || u.starts_with("http://")) {
                    t["link"] = json!({ "url": url });
                }
                Some(json!({ "type": "text", "text": t }))
            }
        })
        .collect()
}

/// A file as a multipart form with its one `file` field.
fn file_form(boundary: &str, name: &str, mime: &str, data: &[u8]) -> Vec<u8> {
    let safe: String = name.chars().map(|c| if c == '"' || c == '\\' || c.is_control() { '_' } else { c }).collect();
    let mut out = format!(
        "--{boundary}\r\nContent-Disposition: form-data; name=\"file\"; filename=\"{safe}\"\r\nContent-Type: {mime}\r\n\r\n"
    )
    .into_bytes();
    out.extend_from_slice(data);
    out.extend_from_slice(format!("\r\n--{boundary}--\r\n").as_bytes());
    out
}

/// Upload a file for a comment; answers with the id to attach. `what` names it in messages ("PDF", "picture").
pub(crate) fn upload_file(c: &reqwest::blocking::Client, tok: &str, what: &str, name: &str, mime: &str, data: &[u8]) -> Result<String, String> {
    let explain = |e: NotionErr| match e.status {
        403 => format!("Notion didn't allow the {what}: turn on \"Insert content\" for the FDM integration in Notion."),
        _ => format!("Couldn't upload the {what}: {}", e.msg),
    };
    let body = json!({ "filename": name, "content_type": mime });
    let made = send_with(c.post(format!("{API}/file_uploads")).json(&body), tok, REVIEW_VERSION, false).map_err(explain)?;
    let id = made["id"].as_str().ok_or_else(|| format!("Couldn't upload the {what}: Notion gave no upload id"))?.to_string();
    let boundary = format!("fdm-{id}");
    let req = c
        .post(format!("{API}/file_uploads/{id}/send"))
        .header("Content-Type", format!("multipart/form-data; boundary={boundary}"))
        .body(file_form(&boundary, name, mime, data));
    let sent = send_with(req, tok, REVIEW_VERSION, false).map_err(explain)?;
    if sent["status"] != "uploaded" {
        return Err(format!("Couldn't upload the {what}: Notion didn't finish receiving it"));
    }
    Ok(id)
}

fn send_review_blocking(page_id: &str, comment: Option<ReviewComment>, from: &str, to: &str) -> Result<ReviewSent, String> {
    use base64::Engine;
    // Which progress is the user's choice (Notion refuses one the database doesn't have).
    if to.trim().is_empty() {
        return Err("Pick a progress for the card first".into());
    }
    let tok = token()?;
    let c = reqwest::blocking::Client::builder().timeout(Duration::from_secs(180)).build().map_err(|e| e.to_string())?;
    // Nothing is posted unless the card still is what the preview showed.
    let current = read_progress(&c, &tok, page_id)?;
    if !guard_progress(&current, from) {
        return Err(format!("This card changed to \"{current}\" in Notion just now. Check it and send again."));
    }
    let mut commented = false;
    if let Some(cm) = comment {
        let upload = match &cm.pdf_base64 {
            Some(b64) => {
                let pdf = base64::engine::general_purpose::STANDARD.decode(b64).map_err(|e| e.to_string())?;
                if pdf.len() > MAX_UPLOAD {
                    return Err("The PDF is over Notion's 20 MB limit".into());
                }
                Some(upload_file(&c, &tok, "PDF", cm.pdf_name.as_deref().unwrap_or("review.pdf"), "application/pdf", &pdf)?)
            }
            None => None,
        };
        let body = review_comment_body_from(page_id, &cm.parts, upload.as_deref(), cm.author.as_deref());
        send_with(c.post(format!("{API}/comments")).json(&body), &tok, REVIEW_VERSION, true).map_err(|e| match e.status {
            403 => "Notion didn't allow the comment: turn on \"Insert comments\" for the FDM integration in Notion.".to_string(),
            TRANSPORT | 502..=504 => format!("{} The comment may have been posted - check the card before sending again.", e.msg),
            _ => e.msg,
        })?;
        commented = true;
    }
    let progress_error = if guard_progress(&current, to) {
        None
    } else {
        let body = json!({ "properties": { "progress": { "status": { "name": to } } } });
        send(c.patch(format!("{API}/pages/{page_id}")).json(&body), &tok).err()
    };
    Ok(ReviewSent { commented, progress_error })
}

/// A card's progress, editor, account manager and the people who can be tagged, read fresh.
#[tauri::command]
pub async fn notion_review_card(page_id: String) -> Result<ReviewCard, String> {
    tauri::async_runtime::spawn_blocking(move || review_card_blocking(&page_id)).await.map_err(|e| e.to_string())?
}

/// Post a review on its card (comment with tags and PDF), then move its progress `from` -> `to`.
/// Without a `comment` only the progress changes (trying again after the comment already went).
#[tauri::command]
pub async fn notion_send_review(page_id: String, comment: Option<ReviewComment>, from: String, to: String) -> Result<ReviewSent, String> {
    tauri::async_runtime::spawn_blocking(move || send_review_blocking(&page_id, comment, &from, &to)).await.map_err(|e| e.to_string())?
}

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
    fn review_comment_tags_people_and_carries_the_pdf() {
        use super::{review_comment_body, CommentPart};
        let parts: Vec<CommentPart> = serde_json::from_value(serde_json::json!([{ "user": "u1" }, { "text": " see the PDF" }, { "text": "" }])).unwrap();
        let b = review_comment_body("p1", &parts, Some("f1"));
        assert_eq!(b["parent"]["page_id"], "p1");
        assert_eq!(b["rich_text"], serde_json::json!([
            { "type": "mention", "mention": { "type": "user", "user": { "id": "u1" } } },
            { "type": "text", "text": { "content": " see the PDF" } }
        ]));
        assert_eq!(b["attachments"], serde_json::json!([{ "type": "file_upload", "file_upload_id": "f1" }]));
        assert!(review_comment_body("p1", &parts, None).get("attachments").is_none());
        assert_eq!(b["display_name"], serde_json::json!({ "type": "custom", "custom": { "name": "FDM" } }));
    }

    #[test]
    fn review_comment_is_signed_by_the_reviewer_when_fdm_knows_their_name() {
        use super::{review_comment_body_from, CommentPart};
        let parts: Vec<CommentPart> = serde_json::from_value(serde_json::json!([{ "text": "GTG" }])).unwrap();
        let b = review_comment_body_from("p1", &parts, None, Some("Mustafa"));
        assert_eq!(b["display_name"], serde_json::json!({ "type": "custom", "custom": { "name": "FDM · Mustafa" } }));
        let blank = review_comment_body_from("p1", &parts, None, Some("  "));
        assert_eq!(blank["display_name"], serde_json::json!({ "type": "custom", "custom": { "name": "FDM" } }));
        // An app that doesn't send a name (an older interface) still posts as FDM.
        let old: super::ReviewComment = serde_json::from_value(serde_json::json!({ "parts": [], "pdfBase64": null, "pdfName": null })).unwrap();
        assert!(old.author.is_none());
    }

    #[test]
    fn status_choices_come_in_notions_order_with_their_colours() {
        let schema = serde_json::json!({ "properties": { "progress ": { "type": "status", "status": {
            "options": [
                { "id": "1", "name": "approved", "color": "green" },
                { "id": "2", "name": "In Revision", "color": "blue" },
                { "id": "3", "name": "Loose", "color": "red" }
            ],
            "groups": [
                { "name": "In progress", "option_ids": ["2"] },
                { "name": "Complete", "option_ids": ["1", "gone"] }
            ]
        } } } });
        let got: Vec<(String, String, String)> = super::status_options(&schema).into_iter().map(|s| (s.name, s.color, s.group)).collect();
        let want = [("In Revision", "blue", "In progress"), ("approved", "green", "Complete"), ("Loose", "red", "")];
        assert_eq!(got, want.map(|(a, b, c)| (a.to_string(), b.to_string(), c.to_string())).to_vec());
        assert!(super::status_options(&serde_json::json!({})).is_empty());
    }

    #[test]
    fn pdf_form_is_one_file_field() {
        let f = super::file_form("B", "Remy \"&\" Jude.pdf", "application/pdf", b"%PDF");
        assert_eq!(
            String::from_utf8(f).unwrap(),
            "--B\r\nContent-Disposition: form-data; name=\"file\"; filename=\"Remy _&_ Jude.pdf\"\r\nContent-Type: application/pdf\r\n\r\n%PDF\r\n--B--\r\n"
        );
    }

    #[test]
    fn people_come_from_comment_authors_and_tags() {
        let r = serde_json::json!({ "results": [
            { "created_by": { "id": "a" }, "rich_text": [{ "plain_text": "@Ali Shah", "mention": { "type": "user", "user": { "id": "b" } } }] },
            { "created_by": { "id": "b" }, "rich_text": [{ "plain_text": "ok" }] }
        ]});
        let got: Vec<(String, String)> = super::comment_people(&r).into_iter().map(|p| (p.id, p.name)).collect();
        assert_eq!(got, vec![("a".into(), "".into()), ("b".into(), "Ali Shah".into())]);
    }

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
        let b = super::query_body_couple(&["lyra".to_string(), "casper".to_string()], Some("c"));
        let conds = b["filter"]["and"].as_array().unwrap();
        assert_eq!(conds.len(), 2);
        assert_eq!(conds[0]["property"], "Name");
        assert_eq!(conds[0]["title"]["contains"], "lyra");
        assert_eq!(conds[1]["title"]["contains"], "casper");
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
    fn comment_links_carry_who_when_and_what_was_said() {
        let page = serde_json::json!({"results": [
            {"created_by": {"id": "am1"}, "created_time": "2026-12-01T10:00:00.000Z", "rich_text": [{"type": "text", "plain_text": "see https://mab.to/t/x", "href": null}]},
            {"created_by": {"id": "ed1"}, "created_time": "2026-12-02T10:00:00.000Z", "rich_text": [
                {"type": "text", "plain_text": "https://www.dropbox.com/scl/fo/a/b?rlkey=k&dl=0", "href": "https://www.dropbox.com/scl/fo/a/b?rlkey=k&dl=0"},
                {"type": "mention", "plain_text": "@Tobin", "mention": {"user": {"id": "u2"}}},
                {"type": "text", "plain_text": " final is 6 min ", "href": null}]},
            {"created_by": {"id": "bot"}, "display_name": {"type": "custom", "resolved_name": "FDM"}, "rich_text": [{"plain_text": "https://www.dropbox.com/home/x", "href": null}]},
            {"created_by": {"id": "bot"}, "display_name": {"type": "custom", "resolved_name": "FDM · Mustafa"}, "rich_text": [{"plain_text": "GTG\nhttps://www.dropbox.com/scl/fi/cut/b.mp4?rlkey=k", "href": null}]},
            {"created_by": {"id": "bot"}, "display_name": {"type": "custom", "resolved_name": "FDM · Corin"}, "rich_text": [
                {"type": "mention", "plain_text": "@Tobin"}, {"type": "text", "plain_text": " v2, shorter\n", "href": null},
                {"type": "text", "plain_text": "Mia & Leo v2", "href": "https://www.dropbox.com/scl/fo/v2/b?rlkey=k", "text": {"link": {"url": "https://www.dropbox.com/scl/fo/v2/b?rlkey=k"}}}]},
            {"created_by": {"id": "bot"}, "display_name": {"type": "custom", "resolved_name": "FDM · Corin"}, "rich_text": [
                {"type": "mention", "plain_text": "@Tobin"}, {"type": "text", "plain_text": "\nhttps://www.dropbox.com/scl/fo/v1/b?rlkey=k", "href": null}]},
            {"created_by": {"id": "ed1"}, "rich_text": [{"plain_text": "no link here", "href": null}]}
        ]});
        let mut out = Vec::new();
        super::collect_comment_links(&page, &mut out);
        assert_eq!(out.len(), 4);
        // Through FDM: a shared link, wrapped or on its own, by the name given there. A review's link isn't one.
        assert_eq!((out[2].url.as_str(), out[2].author.as_str(), out[2].fdm), ("https://www.dropbox.com/scl/fo/v2/b?rlkey=k", "Corin", true));
        assert_eq!((out[3].url.as_str(), out[3].author.as_str()), ("https://www.dropbox.com/scl/fo/v1/b?rlkey=k", "Corin"));
        assert_eq!((out[0].author_id.as_str(), out[0].note.as_str()), ("am1", "see"));
        assert_eq!((out[1].author_id.as_str(), out[1].note.as_str()), ("ed1", "final is 6 min"));
        assert_eq!(serde_json::to_value(&out[1]).unwrap()["at"], "2026-12-02T10:00:00.000Z");
    }

    #[test]
    fn reads_the_assignee_and_the_start_and_approved_dates() {
        let page = serde_json::json!({"id": "p", "properties": {
            "assignee": {"people": [{"id": "e1", "name": "Maren"}]},
            "start date": {"date": {"start": "2026-12-01"}}, "approved date": {"date": null}
        }});
        let p = parse_project(&page, &HashMap::new());
        assert_eq!(p.assignee_names, vec!["Maren"]);
        assert_eq!(p.start_date.as_deref(), Some("2026-12-01"));
        assert_eq!(p.approved_date, None);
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
        let b = super::comment_body("page-1", "Downloading to PC1 > Desktop > Acme > Remy & Jude");
        assert_eq!(b["parent"]["page_id"], "page-1");
        assert_eq!(b["rich_text"][0]["type"], "text");
        assert_eq!(b["rich_text"][0]["text"]["content"], "Downloading to PC1 > Desktop > Acme > Remy & Jude");
        assert_eq!(b["display_name"], serde_json::json!({ "type": "custom", "custom": { "name": "FDM" } }));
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
        clients.insert("00000000-0000-4000-8000-0000000000c1".into(), "Kestrel Films".into());
        let p = parse_project(&page, &clients);
        assert_eq!(p.name, "Wedding of Orin & Talia RAW");
        assert_eq!(p.client, "Kestrel Films");
        assert_eq!(p.raw_links.len(), 2);
        assert_eq!(p.hard_drives, vec!["Illinois 2"]);
        assert_eq!(p.progress, "delivered");
        assert_eq!(p.account_manager_ids, vec!["00000000-0000-4000-8000-0000000000a1"]);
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
        clients.insert("b".to_string(), "Kestrel Films".to_string());
        assert_eq!(parse_project(&page, &clients).client, "Kestrel Films");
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
