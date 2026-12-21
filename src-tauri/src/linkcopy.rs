//! "Copy to Dropbox": what's behind somebody's Dropbox link, copied into one of the user's own accounts.
//!
//! Dropbox has no call for a whole folder, so it goes file by file. Dropbox fetches each file itself
//! (`files/save_url`), without it passing through this computer; it gives up on one after 15 minutes, and
//! then FDM reads it from the link and uploads it in pieces. Nothing in the account is ever overwritten:
//! the copy gets a folder of its own, and running it again only fetches what's missing.

use crate::cloudcopy::{accounts_with_prefix, connection};
use crate::provider::{fetch_token, send_range, Kind};
use crate::rclone::supervisor::{RcConnection, RcloneState};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::{BTreeMap, HashMap, VecDeque};
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicU32, AtomicU64, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Manager};

const API: &str = "https://api.dropboxapi.com/2/";
const CONTENT: &str = "https://content.dropboxapi.com/2/";
/// Folders read, and files copied, at a time.
const LISTERS: usize = 6;
const COPIERS: usize = 4;
const MAX_FILES: usize = 50_000;
/// One piece of a file that goes through this computer.
const PIECE: u64 = 16 * 1024 * 1024;
/// Dropbox stops fetching a file after 15 minutes; a little longer and it isn't coming back.
const FETCH_LIMIT: Duration = Duration::from_secs(17 * 60);

fn lock<T>(m: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|e| e.into_inner())
}

// ---- talking to Dropbox ----------------------------------------------------

/// An account's access token, renewed before it runs out during a long copy.
struct Login {
    conn: RcConnection,
    account: String,
    cur: Mutex<(String, Instant)>,
}

impl Login {
    fn new(conn: &RcConnection, account: &str) -> Result<Self, String> {
        let t = fetch_token(conn, Kind::Dropbox, account)?;
        Ok(Login { conn: conn.clone(), account: account.into(), cur: Mutex::new((t, Instant::now())) })
    }
    fn token(&self, renew: bool) -> Result<String, String> {
        let mut c = lock(&self.cur);
        if renew || c.1.elapsed() > Duration::from_secs(45 * 60) {
            *c = (fetch_token(&self.conn, Kind::Dropbox, &self.account)?, Instant::now());
        }
        Ok(c.0.clone())
    }
}

#[derive(Debug, PartialEq)]
struct Refused {
    /// Dropbox's own summary, e.g. "path/insufficient_space/".
    why: String,
}

impl Refused {
    fn stopped() -> Self {
        Refused { why: STOPPED.into() }
    }
    fn is(&self, what: &str) -> bool {
        self.why.contains(what)
    }
}
const STOPPED: &str = "stopped";

/// Wait, unless it's stopped meanwhile.
fn pause(secs: f64, stop: &AtomicBool) {
    let until = Instant::now() + Duration::from_secs_f64(secs);
    while Instant::now() < until && !stop.load(Ordering::SeqCst) {
        std::thread::sleep(Duration::from_millis(100));
    }
}

/// Send until Dropbox gives a real answer: busy, too fast, or a dropped connection are waited out.
fn send(login: &Login, stop: &AtomicBool, make: &dyn Fn(&str) -> reqwest::blocking::RequestBuilder) -> Result<Value, Refused> {
    let mut renew = false;
    let mut last = String::new();
    for attempt in 0..8u32 {
        if stop.load(Ordering::SeqCst) {
            return Err(Refused::stopped());
        }
        let token = login.token(renew).map_err(|why| Refused { why })?;
        let mut wait = (0.6 * 2f64.powi(attempt as i32)).min(30.0);
        match make(&token).send() {
            Err(e) => last = if e.is_timeout() { "Dropbox didn't answer in time".into() } else { "Couldn't reach Dropbox".into() },
            Ok(r) => {
                let status = r.status();
                let after = r.headers().get("retry-after").and_then(|v| v.to_str().ok()).and_then(|v| v.parse::<f64>().ok());
                let body = r.text().unwrap_or_default();
                if status.is_success() {
                    return Ok(serde_json::from_str(&body).unwrap_or(Value::Null));
                }
                let why = serde_json::from_str::<Value>(&body).ok().and_then(|v| v["error_summary"].as_str().map(String::from)).unwrap_or_else(|| format!("HTTP {}", status.as_u16()));
                if status.as_u16() == 401 && !renew {
                    renew = true;
                    continue;
                }
                let busy = status.as_u16() == 429 || status.is_server_error() || why.contains("too_many_write_operations") || why.contains("too_many_requests");
                if !busy {
                    return Err(Refused { why });
                }
                last = why;
                if let Some(a) = after {
                    wait = a.clamp(0.5, 300.0);
                }
            }
        }
        pause(wait, stop);
    }
    Err(Refused { why: last })
}

fn web() -> Result<reqwest::blocking::Client, String> {
    reqwest::blocking::Client::builder().connect_timeout(Duration::from_secs(20)).timeout(Duration::from_secs(300)).build().map_err(|e| e.to_string())
}

fn api(c: &reqwest::blocking::Client, login: &Login, stop: &AtomicBool, endpoint: &str, body: &Value) -> Result<Value, Refused> {
    send(login, stop, &|t| c.post(format!("{API}{endpoint}")).bearer_auth(t).json(body))
}

fn content(c: &reqwest::blocking::Client, login: &Login, stop: &AtomicBool, endpoint: &str, arg: &Value, bytes: &[u8]) -> Result<Value, Refused> {
    let arg = ascii(&arg.to_string());
    send(login, stop, &|t| {
        c.post(format!("{CONTENT}{endpoint}")).bearer_auth(t).header("Dropbox-API-Arg", &arg).header("Content-Type", "application/octet-stream").body(bytes.to_vec())
    })
}

/// JSON for a header: anything beyond ASCII as \u escapes ("Zoë").
fn ascii(s: &str) -> String {
    s.chars().fold(String::with_capacity(s.len()), |mut out, c| {
        if c.is_ascii() && c != '\u{7f}' {
            out.push(c);
        } else {
            let mut b = [0u16; 2];
            for u in c.encode_utf16(&mut b) {
                out.push_str(&format!("\\u{u:04x}"));
            }
        }
        out
    })
}

fn plain(why: &str) -> String {
    let has = |s: &str| why.contains(s);
    if has("insufficient_space") {
        "This Dropbox account is full.".into()
    } else if has("shared_link_access_denied") || has("access_denied") {
        "This link doesn't let anyone copy or download from it. Ask for a link that allows downloads.".into()
    } else if has("shared_link_not_found") || has("unsupported_link_type") {
        "The link has been removed, or isn't a Dropbox folder.".into()
    } else if has("missing_scope") || has("no_write_permission") {
        "FDM isn't allowed to add files to this account.".into()
    } else {
        why.trim_end_matches(['/', '.']).to_string()
    }
}

// ---- what's behind the link ------------------------------------------------

#[derive(Clone, Debug, PartialEq)]
struct Item {
    /// Below the link's folder, "" for a link to one file.
    rel: String,
    size: u64,
}

#[derive(Clone, Debug, Default, PartialEq)]
struct Tree {
    name: String,
    is_file: bool,
    files: Vec<Item>,
    /// Every folder, so empty ones come along too.
    folders: Vec<String>,
}

impl Tree {
    fn bytes(&self) -> u64 {
        self.files.iter().map(|f| f.size).sum()
    }
}

fn join(dir: &str, name: &str) -> String {
    if dir.is_empty() { name.to_string() } else { format!("{dir}/{name}") }
}

fn entries(c: &reqwest::blocking::Client, login: &Login, stop: &AtomicBool, body: Value) -> Result<Vec<Value>, Refused> {
    let mut page = api(c, login, stop, "files/list_folder", &body)?;
    let mut out = Vec::new();
    loop {
        out.extend(page["entries"].as_array().into_iter().flatten().cloned());
        if !page["has_more"].as_bool().unwrap_or(false) {
            return Ok(out);
        }
        page = api(c, login, stop, "files/list_folder/continue", &json!({ "cursor": page["cursor"] }))?;
    }
}

/// Everything behind the link. Dropbox lists a link one folder at a time, so several at once.
fn read_link(c: &reqwest::blocking::Client, login: &Login, url: &str, stop: &AtomicBool) -> Result<Tree, String> {
    let meta = api(c, login, stop, "sharing/get_shared_link_metadata", &json!({ "url": url })).map_err(|e| plain(&e.why))?;
    let name = meta["name"].as_str().unwrap_or("Dropbox folder").to_string();
    if meta[".tag"] == "file" {
        return Ok(Tree { name, is_file: true, files: vec![Item { rel: String::new(), size: meta["size"].as_u64().unwrap_or(0) }], folders: vec![] });
    }
    // Waiting folders, and how many are being read: done when there are neither.
    let work = Mutex::new((VecDeque::from([String::new()]), 0usize));
    let found = Mutex::new(Tree { name, ..Default::default() });
    let failed: Mutex<Option<String>> = Mutex::new(None);
    std::thread::scope(|s| {
        for _ in 0..LISTERS {
            s.spawn(|| loop {
                if stop.load(Ordering::SeqCst) || lock(&failed).is_some() {
                    return;
                }
                let next = {
                    let mut w = lock(&work);
                    match w.0.pop_front() {
                        Some(d) => {
                            w.1 += 1;
                            Some(d)
                        }
                        None if w.1 == 0 => return,
                        None => None,
                    }
                };
                let Some(dir) = next else {
                    std::thread::sleep(Duration::from_millis(40));
                    continue;
                };
                let path = if dir.is_empty() { String::new() } else { format!("/{dir}") };
                match entries(c, login, stop, json!({ "path": path, "shared_link": { "url": url }, "limit": 2000 })) {
                    Ok(list) => {
                        let mut t = lock(&found);
                        let mut deeper = Vec::new();
                        for e in &list {
                            // From names: the path in the answer isn't always relative to the link.
                            let rel = join(&dir, e["name"].as_str().unwrap_or_default());
                            match e[".tag"].as_str() {
                                Some("folder") => {
                                    t.folders.push(rel.clone());
                                    deeper.push(rel);
                                }
                                Some("file") => t.files.push(Item { rel, size: e["size"].as_u64().unwrap_or(0) }),
                                _ => {}
                            }
                        }
                        if t.files.len() > MAX_FILES {
                            *lock(&failed) = Some(format!("This folder has more than {MAX_FILES} files. That's too many to copy at once."));
                        }
                        lock(&work).0.extend(deeper);
                    }
                    Err(e) => *lock(&failed) = Some(plain(&e.why)),
                }
                lock(&work).1 -= 1;
            });
        }
    });
    if let Some(e) = lock(&failed).take() {
        return Err(e);
    }
    let mut t = found.into_inner().unwrap_or_else(|e| e.into_inner());
    t.files.sort_by(|a, b| a.rel.cmp(&b.rel));
    t.folders.sort();
    Ok(t)
}

/// Counted a moment ago for the question; the copy starts from the same list.
fn read_before() -> &'static Mutex<HashMap<String, (Instant, Tree)>> {
    static M: OnceLock<Mutex<HashMap<String, (Instant, Tree)>>> = OnceLock::new();
    M.get_or_init(Default::default)
}

// ---- where copies went -----------------------------------------------------

/// A copy FDM made: known again when it's run once more, and when the link is opened.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
struct Kept {
    account: String,
    /// With its leading "/".
    path: String,
    whole: bool,
}

fn kept_file(app: &AppHandle) -> Option<PathBuf> {
    let dir = app.path().app_data_dir().ok()?;
    std::fs::create_dir_all(&dir).ok()?;
    Some(dir.join("link_copies.json"))
}
fn kept(app: &AppHandle) -> BTreeMap<String, Vec<Kept>> {
    kept_file(app).and_then(|p| std::fs::read_to_string(p).ok()).and_then(|s| serde_json::from_str(&s).ok()).unwrap_or_default()
}
static KEEPING: Mutex<()> = Mutex::new(());
fn keep(app: &AppHandle, url: &str, k: Kept) {
    let _one = lock(&KEEPING);
    let mut all = kept(app);
    let list = all.entry(crate::review_links::stable_url(url)).or_default();
    list.retain(|x| x.account != k.account);
    list.push(k);
    if let (Some(p), Ok(s)) = (kept_file(app), serde_json::to_string_pretty(&all)) {
        let _ = std::fs::write(p, s);
    }
}

/// The finished copy of this link, if FDM made one: (account, path without the leading "/").
pub fn copy_of(app: &AppHandle, url: &str) -> Vec<(String, String)> {
    kept(app).remove(&crate::review_links::stable_url(url)).unwrap_or_default().into_iter().filter(|k| k.whole).map(|k| (k.account, k.path.trim_start_matches('/').to_string())).collect()
}

/// Where in an account a copy goes: "" is its top level, otherwise "/Folder/Sub".
fn folder_path(chosen: &str) -> String {
    let p = chosen.trim().trim_matches('/');
    if p.is_empty() { String::new() } else { format!("/{p}") }
}

/// "/Name" in `dir`, or "/Name (1)"… when something else has that name.
fn free_path(dir: &str, name: &str, is_file: bool, taken: &dyn Fn(&str) -> Result<bool, Refused>) -> Result<String, Refused> {
    let (stem, ext) = match name.rfind('.').filter(|i| is_file && *i > 0) {
        Some(i) => name.split_at(i),
        None => (name, ""),
    };
    for n in 0..200 {
        let p = if n == 0 { format!("{dir}/{name}") } else { format!("{dir}/{stem} ({n}){ext}") };
        if !taken(&p)? {
            return Ok(p);
        }
    }
    Err(Refused { why: "Couldn't find a free name in this account".into() })
}

// ---- copying ---------------------------------------------------------------

struct Copying {
    id: u32,
    url: String,
    account: String,
    /// The folder in the account that gets the copy ("" for its top level).
    dir: String,
    name: Mutex<String>,
    path: Mutex<String>,
    files: AtomicU64,
    bytes: AtomicU64,
    done_files: AtomicU64,
    done_bytes: AtomicU64,
    /// Bytes that had to pass through this computer.
    here: AtomicU64,
    now: Mutex<String>,
    stop: AtomicBool,
    /// None while it runs.
    end: Mutex<Option<End>>,
}
#[derive(Clone)]
struct End {
    state: &'static str,
    error: Option<String>,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct LinkCopy {
    pub id: u32,
    pub url: String,
    pub account_id: String,
    pub name: String,
    /// In the account, without the leading "/".
    pub path: String,
    pub files: u64,
    pub bytes: u64,
    pub done_files: u64,
    pub done_bytes: u64,
    pub here_bytes: u64,
    pub now: String,
    /// "running", "done", "failed" or "stopped".
    pub state: String,
    pub error: Option<String>,
}

impl Copying {
    fn status(&self) -> LinkCopy {
        let end = lock(&self.end).clone();
        let n = |a: &AtomicU64| a.load(Ordering::SeqCst);
        LinkCopy {
            id: self.id,
            url: self.url.clone(),
            account_id: self.account.clone(),
            name: lock(&self.name).clone(),
            path: lock(&self.path).trim_start_matches('/').to_string(),
            files: n(&self.files),
            bytes: n(&self.bytes),
            done_files: n(&self.done_files),
            done_bytes: n(&self.done_bytes).min(n(&self.bytes)),
            here_bytes: n(&self.here),
            now: lock(&self.now).clone(),
            state: end.as_ref().map_or("running", |e| e.state).into(),
            error: end.and_then(|e| e.error),
        }
    }
}

fn copies() -> &'static Mutex<Vec<Arc<Copying>>> {
    static M: OnceLock<Mutex<Vec<Arc<Copying>>>> = OnceLock::new();
    M.get_or_init(Default::default)
}

/// The same address, asking for the file itself.
fn direct(url: &str) -> String {
    let (base, query) = url.split_once('?').unwrap_or((url, ""));
    let mut q: Vec<&str> = query.split('&').filter(|p| !p.is_empty() && !p.starts_with("dl=") && !p.starts_with("raw=")).collect();
    q.push("dl=1");
    format!("{base}?{}", q.join("&"))
}

struct Job<'a> {
    c: reqwest::blocking::Client,
    login: Login,
    url: &'a str,
    copy: &'a Copying,
}

impl Job<'_> {
    fn api(&self, endpoint: &str, body: Value) -> Result<Value, Refused> {
        api(&self.c, &self.login, &self.copy.stop, endpoint, &body)
    }

    /// Dropbox fetches the file by itself. Ok(false): it couldn't, or what came isn't the file.
    fn fetched(&self, f: &Item, to: &str) -> Result<bool, Refused> {
        let mut ask = json!({ "url": self.url });
        if !f.rel.is_empty() {
            ask["path"] = json!(format!("/{}", f.rel));
        }
        let meta = match self.api("sharing/get_shared_link_metadata", ask) {
            Err(e) if e.is(STOPPED) => return Err(e),
            r => r.unwrap_or(Value::Null),
        };
        let Some(link) = meta["url"].as_str() else { return Ok(false) };
        let mut r = match self.api("files/save_url", json!({ "path": to, "url": direct(link) })) {
            Ok(r) => r,
            Err(e) if e.is("insufficient_space") || e.is(STOPPED) => return Err(e),
            Err(_) => return Ok(false),
        };
        let job = r["async_job_id"].as_str().map(String::from);
        let began = Instant::now();
        let mut wait = 0.8;
        while let Some(id) = &job {
            if r[".tag"] == "complete" {
                break;
            }
            if r[".tag"] == "failed" {
                let why = r.to_string();
                return if why.contains("insufficient_space") { Err(Refused { why }) } else { Ok(false) };
            }
            if began.elapsed() > FETCH_LIMIT {
                return Ok(false);
            }
            pause(wait, &self.copy.stop);
            wait = f64::min(wait * 1.4, 6.0);
            r = self.api("files/save_url/check_job_status", json!({ "async_job_id": id }))?;
        }
        // A page about the file instead of the file has another size: take it away again (it's ours, made
        // just now) and go the other way.
        if r["size"].as_u64() == Some(f.size) {
            return Ok(true);
        }
        if let Some(p) = r["path_lower"].as_str() {
            let _ = self.api("files/delete_v2", json!({ "path": p }));
        }
        Ok(false)
    }

    /// Through this computer, a piece at a time.
    fn carried(&self, f: &Item, to: &str) -> Result<(), Refused> {
        let mut sent = 0;
        self.pieces(f, to, &mut sent).inspect_err(|_| {
            // It isn't there after all.
            self.copy.done_bytes.fetch_sub(sent, Ordering::SeqCst);
        })
    }

    fn pieces(&self, f: &Item, to: &str, sent: &mut u64) -> Result<(), Refused> {
        let stop = &self.copy.stop;
        let mut session = String::new();
        let mut at = 0u64;
        while at < f.size || session.is_empty() {
            let len = PIECE.min(f.size - at);
            let piece = if len == 0 { Vec::new() } else { self.read(f, at, len)? };
            if session.is_empty() {
                let r = content(&self.c, &self.login, stop, "files/upload_session/start", &json!({ "close": false }), &piece)?;
                session = r["session_id"].as_str().ok_or(Refused { why: "Dropbox didn't start the upload".into() })?.to_string();
            } else {
                let arg = json!({ "cursor": { "session_id": session, "offset": at }, "close": false });
                match content(&self.c, &self.login, stop, "files/upload_session/append_v2", &arg, &piece) {
                    // An answer that got lost: Dropbox has this piece already.
                    Err(e) if e.is("incorrect_offset") => {}
                    r => {
                        r?;
                    }
                }
            }
            at += len;
            self.copy.here.fetch_add(len, Ordering::SeqCst);
            self.copy.done_bytes.fetch_add(len, Ordering::SeqCst);
            *sent += len;
        }
        let arg = json!({ "cursor": { "session_id": session, "offset": at }, "commit": { "path": to, "mode": "add", "autorename": false, "mute": true } });
        let r = content(&self.c, &self.login, stop, "files/upload_session/finish", &arg, &[])?;
        match r["size"].as_u64() {
            Some(n) if n == f.size => Ok(()),
            _ => Err(Refused { why: "The copy came out incomplete".into() }),
        }
    }

    fn read(&self, f: &Item, at: u64, len: u64) -> Result<Vec<u8>, Refused> {
        let mut last = String::from("Couldn't read the file from the link");
        for attempt in 0..8 {
            if self.copy.stop.load(Ordering::SeqCst) {
                return Err(Refused::stopped());
            }
            let token = self.login.token(false).map_err(|why| Refused { why })?;
            match send_range(&self.c, &token, Kind::DropboxLink, "", &f.rel, self.url, at, at + len - 1, false) {
                Ok(r) if r.status().is_success() => match r.bytes() {
                    Ok(b) if b.len() as u64 == len => return Ok(b.to_vec()),
                    _ => last = "The connection dropped".into(),
                },
                Ok(r) => {
                    let code = r.status().as_u16();
                    let why = r.text().ok().and_then(|b| serde_json::from_str::<Value>(&b).ok()).and_then(|v| v["error_summary"].as_str().map(String::from)).unwrap_or_else(|| format!("HTTP {code}"));
                    if code == 409 || code == 403 {
                        return Err(Refused { why });
                    }
                    last = why;
                }
                Err(_) => last = "The connection dropped".into(),
            }
            pause((0.6 * 2f64.powi(attempt)).min(30.0), &self.copy.stop);
        }
        Err(Refused { why: last })
    }

    fn one(&self, f: &Item, to: &str) -> Result<(), Refused> {
        *lock(&self.copy.now) = if f.rel.is_empty() { lock(&self.copy.name).clone() } else { f.rel.clone() };
        // Nothing to fetch in an empty file.
        if f.size > 0 && self.fetched(f, to)? {
            self.copy.done_bytes.fetch_add(f.size, Ordering::SeqCst);
            return Ok(());
        }
        self.carried(f, to)
    }
}

/// How a run ended: Ok when everything is there.
fn run(app: &AppHandle, conn: &RcConnection, copy: &Copying) -> Result<(), Refused> {
    let own = |why: String| Refused { why };
    let job = Job { c: web().map_err(own)?, login: Login::new(conn, &copy.account).map_err(own)?, url: &copy.url, copy };
    let before = lock(read_before()).remove(&copy.url).filter(|(at, _)| at.elapsed() < Duration::from_secs(15 * 60));
    let tree = match before {
        Some((_, t)) => t,
        None => read_link(&job.c, &job.login, &copy.url, &copy.stop).map_err(own)?,
    };
    if copy.stop.load(Ordering::SeqCst) {
        return Err(Refused::stopped());
    }
    *lock(&copy.name) = tree.name.clone();
    copy.files.store(tree.files.len() as u64, Ordering::SeqCst);
    copy.bytes.store(tree.bytes(), Ordering::SeqCst);

    let there = |p: &str| match job.api("files/get_metadata", json!({ "path": p })) {
        Ok(_) => Ok(true),
        Err(e) if e.is("not_found") => Ok(false),
        Err(e) => Err(e),
    };
    // Its own folder, or the one an earlier run began: never another folder that happens to have the name.
    let earlier = kept(app).remove(&crate::review_links::stable_url(&copy.url)).unwrap_or_default().into_iter().find(|k| k.account == copy.account && k.path.rsplit_once('/').is_some_and(|(d, _)| d.eq_ignore_ascii_case(&copy.dir)));
    let root = match earlier {
        Some(k) if there(&k.path)? => k.path,
        _ => free_path(&copy.dir, &tree.name, tree.is_file, &there)?,
    };
    *lock(&copy.path) = root.clone();
    keep(app, &copy.url, Kept { account: copy.account.clone(), path: root.clone(), whole: false });

    let mut have: HashMap<String, u64> = HashMap::new();
    if tree.is_file {
        if let Ok(m) = job.api("files/get_metadata", json!({ "path": root })) {
            have.insert(String::new(), m["size"].as_u64().unwrap_or(0));
        }
    } else {
        // Making it first also keeps the name ours.
        match job.api("files/create_folder_v2", json!({ "path": root, "autorename": false })) {
            Err(e) if !e.is("conflict") => return Err(e),
            Err(_) => {
                let skip = root.to_lowercase().len() + 1;
                for e in entries(&job.c, &job.login, &copy.stop, json!({ "path": root, "recursive": true, "limit": 2000 }))? {
                    if let (Some(p), Some(n)) = (e["path_lower"].as_str().and_then(|p| p.get(skip..)), e["size"].as_u64()) {
                        have.insert(p.to_string(), n);
                    }
                }
            }
            Ok(_) => {}
        }
        // Folders with files in them come with the files.
        for d in tree.folders.iter().filter(|d| !tree.files.iter().any(|f| f.rel.starts_with(&format!("{d}/"))) && !tree.folders.iter().any(|o| o.starts_with(&format!("{d}/")))) {
            match job.api("files/create_folder_v2", json!({ "path": format!("{root}/{d}"), "autorename": false })) {
                Err(e) if !e.is("conflict") => return Err(e),
                _ => {}
            }
        }
    }

    let queue: Mutex<VecDeque<&Item>> = Mutex::new(VecDeque::new());
    for f in &tree.files {
        if have.get(&f.rel.to_lowercase()) == Some(&f.size) {
            copy.done_files.fetch_add(1, Ordering::SeqCst);
            copy.done_bytes.fetch_add(f.size, Ordering::SeqCst);
        } else {
            lock(&queue).push_back(f);
        }
    }
    let fatal: Mutex<Option<Refused>> = Mutex::new(None);
    let failed: Mutex<Vec<(String, String)>> = Mutex::new(Vec::new());
    std::thread::scope(|s| {
        for _ in 0..COPIERS {
            s.spawn(|| loop {
                if copy.stop.load(Ordering::SeqCst) || lock(&fatal).is_some() {
                    return;
                }
                let Some(f) = lock(&queue).pop_front() else { return };
                let to = if f.rel.is_empty() { root.clone() } else { format!("{root}/{}", f.rel) };
                match job.one(f, &to) {
                    Ok(()) => {
                        copy.done_files.fetch_add(1, Ordering::SeqCst);
                    }
                    Err(e) if e.is(STOPPED) => return,
                    // These won't get better with the next file.
                    Err(e) if e.is("insufficient_space") || e.is("access_denied") || e.is("missing_scope") => {
                        *lock(&fatal) = Some(e);
                    }
                    Err(e) => lock(&failed).push((f.rel.clone(), e.why)),
                }
            });
        }
    });
    if let Some(e) = lock(&fatal).take() {
        return Err(e);
    }
    if copy.stop.load(Ordering::SeqCst) {
        return Err(Refused::stopped());
    }
    let failed = failed.into_inner().unwrap_or_else(|e| e.into_inner());
    if let Some((file, why)) = failed.first() {
        let n = failed.len();
        return Err(own(format!("{n} file{} couldn't be copied ({file}: {}). Copy again to fetch just {}.", if n == 1 { "" } else { "s" }, plain(why), if n == 1 { "that one" } else { "those" })));
    }
    keep(app, &copy.url, Kept { account: copy.account.clone(), path: root, whole: true });
    Ok(())
}

// ---- commands --------------------------------------------------------------

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LinkPlan {
    pub name: String,
    pub files: u64,
    pub bytes: u64,
}

/// What a copy would bring: every file behind the link, counted.
#[tauri::command]
pub async fn link_copy_plan(state: tauri::State<'_, RcloneState>, url: String) -> Result<LinkPlan, String> {
    let conn = connection(&state)?;
    tauri::async_runtime::spawn_blocking(move || {
        let c = web()?;
        let mut why = "Connect a Dropbox account first.".to_string();
        for a in accounts_with_prefix(&conn, "dropbox")? {
            let got = Login::new(&conn, &a).and_then(|login| read_link(&c, &login, &url, &AtomicBool::new(false)));
            match got {
                Ok(t) => {
                    let plan = LinkPlan { name: t.name.clone(), files: t.files.len() as u64, bytes: t.bytes() };
                    lock(read_before()).insert(url, (Instant::now(), t));
                    return Ok(plan);
                }
                Err(e) => why = e,
            }
        }
        Err(why)
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Start copying the link into `account_id` (in `folder`, or its top level); progress arrives as `link-copy` events.
#[tauri::command]
pub async fn link_copy_start(app: AppHandle, state: tauri::State<'_, RcloneState>, url: String, account_id: String, folder: Option<String>) -> Result<LinkCopy, String> {
    let conn = connection(&state)?;
    if !account_id.starts_with("dropbox_") {
        return Err("Pick one of your Dropbox accounts.".into());
    }
    static NEXT: AtomicU32 = AtomicU32::new(1);
    let copy = {
        let mut all = lock(copies());
        if all.iter().any(|c| c.url == url && c.account == account_id && lock(&c.end).is_none()) {
            return Err("This is being copied already.".into());
        }
        let n = || AtomicU64::new(0);
        let copy = Arc::new(Copying {
            id: NEXT.fetch_add(1, Ordering::SeqCst), url, account: account_id, dir: folder_path(folder.as_deref().unwrap_or("")), name: Mutex::default(), path: Mutex::default(), files: n(), bytes: n(), done_files: n(), done_bytes: n(), here: n(),
            now: Mutex::default(), stop: AtomicBool::new(false), end: Mutex::new(None),
        });
        all.retain(|c| lock(&c.end).is_none());
        all.push(copy.clone());
        copy
    };
    let first = copy.status();
    let (c, a) = (copy.clone(), app.clone());
    std::thread::spawn(move || {
        let end = match run(&a, &conn, &c) {
            Ok(()) => End { state: "done", error: None },
            Err(e) if e.is(STOPPED) => End { state: "stopped", error: None },
            Err(e) => End { state: "failed", error: Some(plain(&e.why)) },
        };
        *lock(&c.end) = Some(end);
    });
    std::thread::spawn(move || loop {
        let s = copy.status();
        let over = s.state != "running";
        let _ = app.emit("link-copy", s);
        if over {
            return;
        }
        std::thread::sleep(Duration::from_millis(700));
    });
    Ok(first)
}

/// Copies still going (after the interface was reloaded).
#[tauri::command]
pub fn link_copy_list() -> Vec<LinkCopy> {
    lock(copies()).iter().map(|c| c.status()).filter(|s| s.state == "running").collect()
}

/// Stop one. What's copied stays, and copying again goes on from there.
#[tauri::command]
pub fn link_copy_stop(id: u32) {
    if let Some(c) = lock(copies()).iter().find(|c| c.id == id) {
        c.stop.store(true, Ordering::SeqCst);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn asks_for_the_file_itself_not_the_page_about_it() {
        assert_eq!(direct("https://www.dropbox.com/scl/fo/a/b/x.mov?rlkey=k&dl=0"), "https://www.dropbox.com/scl/fo/a/b/x.mov?rlkey=k&dl=1");
        assert_eq!(direct("https://www.dropbox.com/s/a/x.mov"), "https://www.dropbox.com/s/a/x.mov?dl=1");
    }

    #[test]
    fn never_into_a_folder_that_was_there_already() {
        let taken = |p: &str| Ok(["/Mia & Leo", "/Mia & Leo (1)", "/v1.2 cut.mov"].contains(&p));
        assert_eq!(free_path("", "Mia & Leo", false, &taken).unwrap(), "/Mia & Leo (2)");
        assert_eq!(free_path("", "Vada & Corin", false, &taken).unwrap(), "/Vada & Corin");
        assert_eq!(free_path("", "v1.2 cut.mov", true, &taken).unwrap(), "/v1.2 cut (1).mov");
        assert!(free_path("", "x", false, &|_| Err(Refused { why: "offline".into() })).is_err(), "not knowing isn't free");
    }

    #[test]
    fn goes_into_the_folder_that_was_chosen() {
        assert_eq!(folder_path(""), "");
        assert_eq!(folder_path(" /Clients/2026/ "), "/Clients/2026");
        let taken = |p: &str| Ok(p == "/Clients/Mia & Leo");
        assert_eq!(free_path("/Clients", "Mia & Leo", false, &taken).unwrap(), "/Clients/Mia & Leo (1)");
    }

    #[test]
    fn names_beyond_ascii_fit_in_a_header() {
        assert_eq!(ascii("{\"path\":\"/Zoë 🎬\"}"), "{\"path\":\"/Zo\\u00eb \\ud83c\\udfac\"}");
        let back: Value = serde_json::from_str(&ascii("{\"path\":\"/Zoë 🎬\"}")).unwrap();
        assert_eq!(back["path"], "/Zoë 🎬");
    }

    #[test]
    fn dropbox_reasons_read_like_sentences() {
        assert_eq!(plain("path/insufficient_space/.."), "This Dropbox account is full.");
        assert!(plain("shared_link_access_denied/").contains("doesn't let anyone"));
        assert_eq!(plain("other/"), "other");
    }
}
