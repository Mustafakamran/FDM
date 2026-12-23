//! Every file and folder of the user's drives, kept current in the background, so search answers from
//! memory and folder sizes are always there.
//!
//! One thread per account. The first read lists everything in big pages (1000 to 2000 items a request, not
//! one request a folder); after that Google's and Dropbox's own "what changed since" feeds keep it current,
//! which costs next to nothing. What was read is saved with its place in that feed, so the next launch
//! starts from there. Nothing in an account is ever written.
//!
//! The same list fills the folder index (index.rs): sizes and file counts come from it.

use crate::index::{self, Entry};
use crate::rclone::supervisor::{rc_post, RcConnection, RcloneState};
use serde::Serialize;
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};
use std::io::{BufRead, Write};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex, RwLock};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Emitter, Manager};

const FORMAT: u64 = 1;
const DRIVE: &str = "https://www.googleapis.com/drive/v3";
const FIELDS: &str = "id,name,mimeType,size,modifiedTime,parents,sharedWithMeTime,ownedByMe,shared,trashed,shortcutDetails(targetId,targetMimeType)";
/// Pages of a listing that have nothing in them (only said within `google_all`).
const NOTHING: &str = "nothing on these pages";
const FOLDER: &str = "application/vnd.google-apps.folder";
const SHORTCUT: &str = "application/vnd.google-apps.shortcut";
/// How often Google is asked what changed. Dropbox says so by itself (long polling).
const DRIVE_EVERY: Duration = Duration::from_secs(45);
/// Everything read again now and then: Google's feed can miss changes in folders other people own.
const DRIVE_AGAIN: u64 = 24 * 3600;
/// Folders whose contents are asked for in one request.
const AT_ONCE: usize = 12;
/// ... and when only looking whether something is new.
const LOOK_AT_ONCE: usize = 3;
/// How often the shared folders in use are looked into, what "in use" is (something in it changed since, in
/// seconds), and how many at most.
const LOOK_EVERY: Duration = Duration::from_secs(600);
const IN_USE: u64 = 21 * 24 * 3600;
const LOOK_MOST: usize = 600;
/// Changes are shown at most this often, and saved less often still.
const SHOW_EVERY: Duration = Duration::from_secs(8);
const SAVE_EVERY: Duration = Duration::from_secs(150);
const MAX_ITEMS: usize = 3_000_000;

fn lock<T>(m: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|e| e.into_inner())
}
fn now() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0)
}

/// "2026-12-23" for seconds since 1970: the times of files begin like it.
fn day_of(secs: u64) -> String {
    let (y, m, d) = index::civil_from_days((secs / 86_400) as i64);
    format!("{y:04}-{m:02}-{d:02}")
}

// ---- what's known of an account --------------------------------------------

#[derive(Clone, Debug, PartialEq, Default)]
struct Item {
    /// The provider's id. The key is this too for Google; for Dropbox it's the lower-case path.
    id: Box<str>,
    name: Box<str>,
    /// Key of the folder it's in ("" when that isn't known, or for Dropbox's top level).
    parent: Box<str>,
    size: i64,
    time: Box<str>,
    mime: Box<str>,
    dir: bool,
    own: bool,
    /// In "Shared with me" itself.
    shared: bool,
    /// Others can see it, and may add to it.
    open: bool,
    /// What a shortcut leads to.
    target: Box<str>,
}

#[derive(Clone, Copy, PartialEq, Debug)]
enum Kind {
    Dropbox,
    /// A Google login: its My Drive and what's shared with it.
    Google,
    SharedDrive,
}
fn kind_of(account: &str) -> Option<Kind> {
    if account.starts_with("dropbox_") {
        Some(Kind::Dropbox)
    } else if account.starts_with("drive_") {
        Some(Kind::Google)
    } else if account.starts_with("teamdrive_") {
        Some(Kind::SharedDrive)
    } else {
        None
    }
}

#[derive(Default)]
struct Known {
    items: HashMap<Box<str>, Item>,
    /// The place in the provider's change feed; "" until everything was read once.
    cursor: String,
    /// Google: the id of the top folder.
    root: String,
    full_at: u64,
    /// `items` were put away, as nothing is happening: how many there are, and the file they're in.
    away: Option<(usize, std::path::PathBuf)>,
}

impl Known {
    fn count(&self) -> usize {
        self.away.as_ref().map_or(self.items.len(), |(n, _)| *n)
    }
    /// Out of memory until something changes. The file must have it all.
    fn put_away(&mut self, file: &std::path::Path) {
        if self.away.is_none() {
            self.away = Some((self.items.len(), file.into()));
            self.items = HashMap::new();
        }
    }
    fn bring_back(&mut self) -> Result<(), Stop> {
        if let Some((_, file)) = &self.away {
            self.items = read_from(file).ok_or(Stop::Again)?.items;
            self.away = None;
        }
        Ok(())
    }

    /// Take away a folder or file and everything in it.
    fn remove(&mut self, keys: &HashSet<Box<str>>) {
        let mut inside: HashMap<Box<str>, Vec<Box<str>>> = HashMap::new();
        if keys.iter().any(|k| self.items.get(k).is_some_and(|i| i.dir)) {
            for (k, i) in &self.items {
                if !i.parent.is_empty() {
                    inside.entry(i.parent.clone()).or_default().push(k.clone());
                }
            }
        }
        let mut todo: Vec<Box<str>> = keys.iter().cloned().collect();
        while let Some(k) = todo.pop() {
            if self.items.remove(&k).is_some() {
                todo.extend(inside.remove(&k).unwrap_or_default());
            }
        }
    }

    /// Google's answer to "what changed". Folders that weren't known come back: their contents have to be
    /// asked for (one just shared, or restored from the trash, arrives alone).
    fn google_changes(&mut self, changes: &[Value]) -> (bool, Vec<Box<str>>) {
        let mut gone = HashSet::new();
        let mut fresh = Vec::new();
        let mut any = false;
        for c in changes {
            let Some(id) = c["fileId"].as_str() else { continue };
            let file = &c["file"];
            if c["removed"].as_bool().unwrap_or(false) || file["trashed"].as_bool().unwrap_or(false) {
                if self.items.contains_key(id) {
                    gone.insert(Box::from(id));
                }
                continue;
            }
            let Some(item) = google_item(file) else { continue };
            gone.remove(id);
            match self.items.get(id) {
                Some(old) if *old == item => continue,
                None if item.dir => fresh.push(Box::from(id)),
                _ => {}
            }
            any = true;
            self.items.insert(id.into(), item);
        }
        if !gone.is_empty() {
            self.remove(&gone);
        }
        (any || !gone.is_empty(), fresh)
    }

    /// What a folder has in it now. Folders that weren't known come back.
    fn google_inside_is(&mut self, folder: &str, inside: Vec<Item>) -> (bool, Vec<Box<str>>) {
        let here: HashSet<&str> = inside.iter().map(|i| &*i.id).collect();
        let gone: HashSet<Box<str>> = self.items.iter().filter(|(k, i)| &*i.parent == folder && !here.contains(&***k)).map(|(k, _)| k.clone()).collect();
        let mut any = !gone.is_empty();
        if any {
            self.remove(&gone);
        }
        let mut fresh = Vec::new();
        for i in inside {
            match self.items.get(&i.id) {
                Some(old) if *old == i => continue,
                None if i.dir => fresh.push(i.id.clone()),
                _ => {}
            }
            any = true;
            self.items.insert(i.id.clone(), i);
        }
        (any, fresh)
    }

    /// The folders others can put things in where something changed after `since`, and the folders they're in;
    /// the latest first.
    fn in_use(&self, since: u64) -> Vec<Box<str>> {
        let since = day_of(since);
        let mut latest: HashMap<&str, &str> = HashMap::new();
        for (key, i) in &self.items {
            if *i.time < *since {
                continue;
            }
            // Up to the top, or to a folder that something later was found in.
            let mut at: &str = if i.dir { key } else { &i.parent };
            let mut steps = 0;
            while let Some(f) = self.items.get(at).filter(|_| steps < 100) {
                if latest.get(at).is_some_and(|t| *t >= &*i.time) {
                    break;
                }
                latest.insert(at, &i.time);
                at = &f.parent;
                steps += 1;
            }
        }
        let mut all: Vec<(&str, &str)> = latest.into_iter().filter(|(k, _)| self.items[*k].open).collect();
        all.sort_unstable_by(|a, b| b.1.cmp(a.1).then(a.0.cmp(b.0)));
        all.truncate(LOOK_MOST);
        all.into_iter().map(|(k, _)| k.into()).collect()
    }

    /// One page of Dropbox's listing or changes, which must be applied in order.
    fn dropbox_page(&mut self, entries: &[Value]) -> bool {
        let mut any = false;
        for e in entries {
            let Some(key) = e["path_lower"].as_str() else { continue };
            let known = self.items.get(key);
            match e[".tag"].as_str() {
                Some("deleted") => {
                    if known.is_some() {
                        self.remove(&HashSet::from([Box::from(key)]));
                        any = true;
                    }
                }
                Some(tag @ ("file" | "folder")) => {
                    let dir = tag == "folder";
                    let item = Item {
                        id: e["id"].as_str().unwrap_or("").into(),
                        name: e["name"].as_str().unwrap_or("").into(),
                        parent: key.rsplit_once('/').map(|(p, _)| p).unwrap_or("").into(),
                        size: if dir { -1 } else { e["size"].as_i64().unwrap_or(0) },
                        time: e["server_modified"].as_str().unwrap_or("").into(),
                        dir,
                        ..Item::default()
                    };
                    if known == Some(&item) {
                        continue;
                    }
                    // A file where a folder was: what was in the folder is gone.
                    if !dir && known.is_some_and(|k| k.dir) {
                        self.remove(&HashSet::from([Box::from(key)]));
                    }
                    self.items.insert(key.into(), item);
                    any = true;
                }
                _ => {}
            }
        }
        any
    }
}

/// `f` for each, a few at a time; the first failure ends it.
fn side_by_side<T: Sync, R: Send>(threads: usize, all: &[T], f: impl Fn(&T) -> Result<R, Stop> + Sync) -> Result<Vec<R>, Stop> {
    let next = AtomicU64::new(0);
    let out: Mutex<Vec<(usize, R)>> = Mutex::new(Vec::with_capacity(all.len()));
    let failed: Mutex<Option<Stop>> = Mutex::new(None);
    std::thread::scope(|s| {
        for _ in 0..threads.min(all.len()) {
            s.spawn(|| loop {
                let n = next.fetch_add(1, Ordering::SeqCst) as usize;
                let Some(one) = all.get(n).filter(|_| lock(&failed).is_none()) else { return };
                match f(one) {
                    Ok(r) => lock(&out).push((n, r)),
                    Err(e) => *lock(&failed) = Some(e),
                }
            });
        }
    });
    if let Some(e) = failed.into_inner().unwrap_or_else(|e| e.into_inner()) {
        return Err(e);
    }
    let mut out = out.into_inner().unwrap_or_else(|e| e.into_inner());
    out.sort_by_key(|(n, _)| *n);
    Ok(out.into_iter().map(|(_, r)| r).collect())
}

fn google_item(f: &Value) -> Option<Item> {
    let mime = f["mimeType"].as_str()?;
    Some(Item {
        id: f["id"].as_str()?.into(),
        name: f["name"].as_str()?.into(),
        parent: f["parents"][0].as_str().unwrap_or("").into(),
        size: f["size"].as_str().and_then(|s| s.parse().ok()).unwrap_or(-1),
        time: f["modifiedTime"].as_str().unwrap_or("").into(),
        mime: if mime == SHORTCUT { f["shortcutDetails"]["targetMimeType"].as_str().unwrap_or(mime) } else { mime }.into(),
        dir: mime == FOLDER,
        own: f["ownedByMe"].as_bool().unwrap_or(false),
        shared: f["sharedWithMeTime"].is_string(),
        open: f["shared"].as_bool().unwrap_or(false) || !f["ownedByMe"].as_bool().unwrap_or(false),
        target: f["shortcutDetails"]["targetId"].as_str().unwrap_or("").into(),
    })
}

/// The name rclone gives a Google item, which FDM's paths are made of: "/" can't be in one, and a Google
/// document gets the extension it downloads with. None for what can't be downloaded at all (a form, a site).
fn google_name(i: &Item) -> Option<String> {
    let mut n = i.name.replace('/', "／");
    if n == "." || n == ".." {
        n = n.replace('.', "．");
    }
    if let Some(doc) = i.mime.strip_prefix("application/vnd.google-apps.") {
        match doc {
            "folder" => {}
            "document" => n.push_str(".docx"),
            "spreadsheet" => n.push_str(".xlsx"),
            "presentation" => n.push_str(".pptx"),
            "drawing" => n.push_str(".svg"),
            _ => return None,
        }
    }
    Some(n)
}

// ---- from items to paths ----------------------------------------------------

/// Where a path counts from.
#[derive(Clone, Copy, PartialEq, Debug)]
enum Place {
    /// The account's own top level (for a Google login, Shared with me).
    Top,
    /// The login's My Drive.
    MyDrive,
    /// Another way to something that's listed already: for sizes, not for search.
    Again,
    /// Reachable, but in no folder the account can see: only its name is known.
    Loose,
}
struct Row {
    entry: Arc<Entry>,
    place: Place,
}

fn entry(i: &Item, name: String, path: String, key: &str) -> Arc<Entry> {
    let shortcut = !i.target.is_empty();
    let id = if shortcut { format!("{}\t{key}", i.target) } else { i.id.to_string() };
    let dir = i.dir || (shortcut && &*i.mime == FOLDER);
    Arc::new(Entry::new(name, path, if dir || shortcut { -1 } else { i.size }, dir, i.time.to_string(), i.mime.to_string(), id))
}

fn rows_of(kind: Kind, k: &Known) -> Vec<Row> {
    match kind {
        Kind::Dropbox => dropbox_rows(k),
        _ => google_rows(kind, k),
    }
}

fn dropbox_rows(k: &Known) -> Vec<Row> {
    // Only the last part of a path has its letters right, so paths are put together from names.
    fn path<'a>(k: &'a Known, key: &'a str, made: &mut HashMap<&'a str, String>) -> String {
        if key.is_empty() {
            return String::new();
        }
        if let Some(p) = made.get(key) {
            return p.clone();
        }
        let p = match k.items.get(key) {
            Some(i) => {
                let up = path(k, &i.parent, made);
                if up.is_empty() { i.name.to_string() } else { format!("{up}/{}", i.name) }
            }
            None => key.trim_start_matches('/').to_string(),
        };
        made.insert(key, p.clone());
        p
    }
    let mut made = HashMap::new();
    k.items
        .iter()
        .map(|(key, i)| {
            let up = path(k, &i.parent, &mut made);
            let full = if up.is_empty() { i.name.to_string() } else { format!("{up}/{}", i.name) };
            Row { entry: entry(i, i.name.to_string(), full, key), place: Place::Top }
        })
        .collect()
}

/// Google's items by the folder they're in, on their way to being rows.
struct Tree<'a> {
    kind: Kind,
    k: &'a Known,
    inside: HashMap<&'a str, Vec<&'a str>>,
    out: Vec<Row>,
    seen: HashSet<&'a str>,
}

impl<'a> Tree<'a> {
    /// Everything from `tops` down. A folder never shows inside itself.
    fn walk(&mut self, tops: Vec<&'a str>, place: Place) {
        let mut here: HashSet<&'a str> = HashSet::new();
        let mut todo: Vec<(&'a str, String)> = tops.into_iter().map(|t| (t, String::new())).collect();
        while let Some((key, up)) = todo.pop() {
            let Some(i) = self.k.items.get(key) else { continue };
            if !here.insert(key) {
                continue;
            }
            self.seen.insert(key);
            // A shortcut to something that's listed itself: that one is found, not both.
            let doubled = !i.target.is_empty() && self.k.items.contains_key(&i.target);
            // My Drive is browsed without its shortcuts.
            if doubled && self.kind == Kind::Google && i.own {
                continue;
            }
            let Some(name) = google_name(i) else { continue };
            let path = if up.is_empty() { name.clone() } else { format!("{up}/{name}") };
            if i.dir {
                todo.extend(self.inside.get(key).into_iter().flatten().map(|c| (*c, path.clone())));
            }
            self.out.push(Row { entry: entry(i, name, path, key), place: if doubled { Place::Again } else { place } });
        }
    }
}

fn google_rows(kind: Kind, k: &Known) -> Vec<Row> {
    let mut inside: HashMap<&str, Vec<&str>> = HashMap::new();
    for (key, i) in &k.items {
        inside.entry(&i.parent).or_default().push(key);
    }
    let top = if k.root.is_empty() { vec![] } else { inside.get(k.root.as_str()).cloned().unwrap_or_default() };
    let mut t = Tree { kind, k, inside, out: Vec::with_capacity(k.items.len()), seen: HashSet::with_capacity(k.items.len()) };
    if kind == Kind::SharedDrive {
        t.walk(top, Place::Top);
        return t.out;
    }
    t.walk(top, Place::MyDrive);
    let shared: Vec<(&str, &Item)> = k.items.iter().filter(|(_, i)| i.shared && !i.own).map(|(key, i)| (&**key, i)).collect();
    let within = |i: &Item| k.items.contains_key(&i.parent);
    t.walk(shared.iter().filter(|(_, i)| !within(i)).map(|(key, _)| *key).collect(), Place::Top);
    // Shared by itself and inside a folder that's shared too: Shared with me lists it at the top as well.
    t.walk(shared.iter().filter(|(_, i)| within(i) && i.dir).map(|(key, _)| *key).collect(), Place::Again);
    let loose: Vec<&str> = k.items.iter().filter(|(key, i)| !t.seen.contains(&***key) && *i.parent != *k.root && !within(i)).map(|(key, _)| &**key).collect();
    t.walk(loose, Place::Loose);
    t.out
}

// ---- finding ------------------------------------------------------------------

/// Lower case, and letters without their accents: "zoe" finds "Zoë".
fn fold(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for c in s.chars().flat_map(char::to_lowercase) {
        out.push(match c {
            'à'..='å' | 'ā' | 'ă' | 'ą' => 'a',
            'ç' | 'ć' | 'č' => 'c',
            'ď' | 'đ' => 'd',
            'è'..='ë' | 'ē' | 'ė' | 'ę' | 'ě' => 'e',
            'ğ' => 'g',
            'ì'..='ï' | 'ī' | 'į' | 'ı' => 'i',
            'ł' => 'l',
            'ñ' | 'ń' | 'ň' => 'n',
            'ò'..='ö' | 'ø' | 'ō' | 'ő' => 'o',
            'ř' => 'r',
            'ś' | 'š' | 'ş' | 'ș' => 's',
            'ť' | 'ţ' | 'ț' => 't',
            'ù'..='ü' | 'ū' | 'ů' | 'ű' => 'u',
            'ý' | 'ÿ' => 'y',
            'ź' | 'ż' | 'ž' => 'z',
            // Accents written as a letter of their own (names from a Mac), and the line break between names.
            '\u{300}'..='\u{36f}' => continue,
            '\n' | '\r' => ' ',
            '’' | '‘' => '\'',
            c => c,
        });
    }
    out
}

/// An account's names, ready to be searched.
pub struct Names {
    rows: Vec<Row>,
    /// Every folded name, a line each.
    text: String,
    /// Where each line begins.
    at: Vec<u32>,
}

impl Names {
    fn new(rows: Vec<Row>) -> Self {
        let rows: Vec<Row> = rows.into_iter().filter(|r| r.place != Place::Again).collect();
        let mut text = String::with_capacity(rows.len() * 24);
        let mut at = Vec::with_capacity(rows.len());
        for r in &rows {
            at.push(text.len() as u32);
            text.push_str(&fold(r.entry.name()));
            text.push('\n');
        }
        Names { rows, text, at }
    }

    fn line(&self, i: usize) -> &str {
        let end = self.at.get(i + 1).map_or(self.text.len(), |e| *e as usize);
        &self.text[self.at[i] as usize..end - 1]
    }

    /// Each row that has every word, one of them in its name (the others may be in its folders' names), and
    /// how good a match it is: less is better.
    fn find(&self, words: &[String], whole: &str) -> Vec<(u8, usize)> {
        let mut out = Vec::new();
        for (n, word) in words.iter().enumerate() {
            let mut from = 0;
            while let Some(p) = self.text[from..].find(word.as_str()) {
                let hit = from + p;
                let i = self.at.partition_point(|a| *a as usize <= hit) - 1;
                from = self.at.get(i + 1).map_or(self.text.len(), |e| *e as usize);
                let name = self.line(i);
                // Found already by an earlier word.
                if words[..n].iter().any(|w| name.contains(w.as_str())) {
                    continue;
                }
                let missing: Vec<&String> = words.iter().filter(|w| !name.contains(w.as_str())).collect();
                if !missing.is_empty() {
                    let path = fold(self.rows[i].entry.path());
                    if !missing.iter().all(|w| path.contains(w.as_str())) {
                        continue;
                    }
                }
                let begins = |w: &str| name.match_indices(w).any(|(p, _)| p == 0 || !name[..p].chars().next_back().is_some_and(char::is_alphanumeric));
                let score = if !missing.is_empty() {
                    8
                } else if name == whole || name.rsplit_once('.').is_some_and(|(stem, _)| stem == whole) {
                    0
                } else if name.starts_with(whole) {
                    1
                } else if words.iter().all(|w| begins(w)) {
                    2
                } else {
                    4
                };
                out.push((score * 2 + !self.rows[i].entry.is_dir() as u8, i));
            }
        }
        out
    }
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "PascalCase")]
pub struct Hit {
    #[serde(flatten)]
    entry: Entry,
    account_id: String,
    provider: String,
    /// The path counts from the login's My Drive.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    my_drive: bool,
    /// The path is where it really is: no need to look it up.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    placed: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    files: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    link_folder_id: Option<String>,
}
#[derive(Serialize, Debug)]
pub struct Found {
    hits: Vec<Hit>,
    total: usize,
    /// Every drive was read once: what isn't here isn't there.
    complete: bool,
}

/// The best `limit` over all accounts, best first; the newest first among equals.
fn search(all: &[(String, Arc<Names>)], query: &str, limit: usize) -> (Vec<(usize, usize)>, usize) {
    let whole = fold(query.trim());
    let mut words: Vec<String> = whole.split_whitespace().map(String::from).collect();
    words.dedup();
    if words.is_empty() {
        return (vec![], 0);
    }
    let mut found: Vec<(u8, usize, usize)> = Vec::new();
    for (a, (_, names)) in all.iter().enumerate() {
        found.extend(names.find(&words, &whole).into_iter().map(|(s, i)| (s, a, i)));
    }
    let total = found.len();
    let time = |x: &(u8, usize, usize)| all[x.1].1.rows[x.2].entry.time();
    let order = |x: &(u8, usize, usize), y: &(u8, usize, usize)| x.0.cmp(&y.0).then_with(|| time(y).cmp(time(x))).then_with(|| (x.1, x.2).cmp(&(y.1, y.2)));
    if total > limit {
        found.select_nth_unstable_by(limit, order);
        found.truncate(limit);
    }
    found.sort_unstable_by(order);
    (found.into_iter().map(|(_, a, i)| (a, i)).collect(), total)
}

// ---- asking the providers -------------------------------------------------------

#[derive(Debug)]
enum Stop {
    /// The place in the change feed isn't good any more: read everything again.
    Again,
    /// Asked to stop.
    Over,
    Failed(String),
}

struct Asker {
    app: AppHandle,
    account: String,
    kind: Kind,
    http: reqwest::blocking::Client,
    token: Mutex<Option<(String, Instant)>>,
    over: Arc<Worker>,
}

fn connection(app: &AppHandle) -> Result<RcConnection, String> {
    lock(&app.state::<RcloneState>().connection).clone().ok_or_else(|| "starting up".to_string())
}

impl Asker {
    fn token(&self, renew: bool) -> Result<String, Stop> {
        let mut t = lock(&self.token);
        if let Some((tok, at)) = t.as_ref() {
            if !renew && at.elapsed() < Duration::from_secs(45 * 60) {
                return Ok(tok.clone());
            }
        }
        let conn = connection(&self.app).map_err(Stop::Failed)?;
        let tok = if self.kind == Kind::Dropbox { crate::drive::dropbox_access_token(&conn, &self.account) } else { crate::drive::drive_access_token(&conn, &self.account) }.map_err(Stop::Failed)?;
        *t = Some((tok.clone(), Instant::now()));
        Ok(tok)
    }

    /// Waits when told to slow down, and gets a new sign-in when the old one ran out.
    fn ask(&self, make: &dyn Fn(&str) -> reqwest::blocking::RequestBuilder) -> Result<Value, Stop> {
        let mut why = String::new();
        let mut renew = false;
        for attempt in 0..7u32 {
            if self.over.stop.load(Ordering::SeqCst) {
                return Err(Stop::Over);
            }
            let tok = self.token(renew)?;
            renew = false;
            match make(&tok).send() {
                Ok(r) => {
                    let code = r.status().as_u16();
                    let text = r.text().unwrap_or_default();
                    if (200..300).contains(&code) {
                        return serde_json::from_str(&text).map_err(|e| Stop::Failed(e.to_string()));
                    }
                    let slow = code == 429 || code >= 500 || (code == 403 && text.contains("ateLimit"));
                    if code == 401 && attempt < 2 {
                        renew = true;
                        continue;
                    }
                    why = format!("HTTP {code}: {}", text.chars().take(200).collect::<String>());
                    if !slow {
                        // "reset" is Dropbox's word for it; Google just doesn't know the token.
                        return Err(if text.contains("reset") || code == 410 { Stop::Again } else { Stop::Failed(why) });
                    }
                }
                Err(e) => why = e.without_url().to_string(),
            }
            self.over.nap(Duration::from_millis(800 * 2u64.pow(attempt)));
        }
        Err(Stop::Failed(why))
    }

    fn google(&self, path: &str, query: &[(&str, &str)]) -> Result<Value, Stop> {
        let q: String = query.iter().map(|(k, v)| format!("&{k}={}", crate::drive::enc(v))).collect();
        let url = format!("{DRIVE}/{path}?supportsAllDrives=true{q}");
        self.ask(&|tok| self.http.get(&url).bearer_auth(tok))
    }
    fn dropbox(&self, endpoint: &str, body: &Value) -> Result<Value, Stop> {
        let (url, body) = (format!("https://api.dropboxapi.com/2/files/{endpoint}"), body.to_string());
        self.ask(&|tok| self.http.post(&url).bearer_auth(tok).header("Content-Type", "application/json").body(body.clone()))
    }

    // -- Google --

    /// Which Shared Drive this account is, from its settings.
    fn shared_drive(&self) -> Result<String, Stop> {
        let conn = connection(&self.app).map_err(Stop::Failed)?;
        let conf = rc_post(&conn, "config/get", &json!({ "name": self.account })).map_err(Stop::Failed)?;
        conf["team_drive"].as_str().filter(|s| !s.is_empty()).map(String::from).ok_or_else(|| Stop::Failed("this Shared Drive has no id".into()))
    }

    /// Every page of a listing.
    fn google_list(&self, q: &str, drive: &str, page_of: &mut dyn FnMut(Vec<Item>) -> Result<(), Stop>) -> Result<(), Stop> {
        let fields = format!("nextPageToken,files({FIELDS})");
        let mut page = String::new();
        loop {
            let mut query = vec![("q", q), ("pageSize", "1000"), ("fields", fields.as_str())];
            if drive.is_empty() {
                query.push(("corpora", "user"));
            } else {
                query.extend([("corpora", "drive"), ("driveId", drive), ("includeItemsFromAllDrives", "true")]);
            }
            if !page.is_empty() {
                query.push(("pageToken", &page));
            }
            let v = self.google("files", &query)?;
            page_of(v["files"].as_array().into_iter().flatten().filter_map(google_item).collect())?;
            match v["nextPageToken"].as_str() {
                Some(n) => page = n.to_string(),
                None => return Ok(()),
            }
        }
    }

    /// What's directly in one folder.
    fn google_folder(&self, id: &str, drive: &str) -> Result<Vec<Item>, Stop> {
        let mut all = Vec::new();
        self.google_list(&format!("'{id}' in parents and trashed = false"), drive, &mut |items| {
            all.extend(items);
            Ok(())
        })?;
        Ok(all)
    }

    /// The contents of these folders, and of the folders in them. Google has to be asked for each by itself:
    /// about several at once it often answers "nothing" when they're someone else's.
    fn google_inside(&self, mut todo: Vec<Box<str>>, drive: &str, items: &mut HashMap<Box<str>, Item>, told: &dyn Fn(usize)) -> Result<(), Stop> {
        let mut done: HashSet<Box<str>> = HashSet::new();
        while !todo.is_empty() {
            let now: Vec<Box<str>> = todo.split_off(todo.len().saturating_sub(AT_ONCE * 8)).into_iter().filter(|id| done.insert(id.clone())).collect();
            for i in side_by_side(AT_ONCE, &now, |id| self.google_folder(id, drive))?.into_iter().flatten() {
                if i.dir && !done.contains(&i.id) {
                    todo.push(i.id.clone());
                }
                items.insert(i.id.clone(), i);
            }
            told(items.len());
            if items.len() > MAX_ITEMS {
                return Err(Stop::Failed("more files than FDM can keep in memory".into()));
            }
        }
        Ok(())
    }

    /// Google's feed says little about what others put in folders they share, so the ones in use are looked
    /// into now and then.
    fn google_look_over(&self, k: &mut Known) -> Result<bool, Stop> {
        k.bring_back()?;
        let ids = k.in_use(now().saturating_sub(IN_USE));
        let mut any = false;
        for part in ids.chunks(LOOK_AT_ONCE * 8) {
            let got = side_by_side(LOOK_AT_ONCE, part, |id| self.google_folder(id, ""))?;
            for (id, inside) in part.iter().zip(got) {
                let (changed, fresh) = k.google_inside_is(id, inside);
                any |= changed;
                if !fresh.is_empty() {
                    self.google_inside(fresh, "", &mut k.items, &|_| {})?;
                }
            }
        }
        Ok(any)
    }

    fn google_all(&self, told: &dyn Fn(usize)) -> Result<Known, Stop> {
        let drive = if self.kind == Kind::SharedDrive { self.shared_drive()? } else { String::new() };
        let mut q = vec![];
        if !drive.is_empty() {
            q.push(("driveId", drive.as_str()));
        }
        // Taken first: what changes while everything is read is in the feed after.
        let cursor = self.google("changes/startPageToken", &q)?["startPageToken"].as_str().unwrap_or("").to_string();
        let root = if drive.is_empty() { self.google("files/root", &[("fields", "id")])?["id"].as_str().unwrap_or("").to_string() } else { drive.clone() };
        let mut items = HashMap::new();
        // A login with a lot of deleted files gets page after page of nothing: its folders are walked instead.
        let mut empty = 0;
        let mut told_page = |page: Vec<Item>| {
            empty = if page.is_empty() { empty + 1 } else { 0 };
            if empty > 2 {
                return Err(Stop::Failed(NOTHING.into()));
            }
            items.extend(page.into_iter().map(|i: Item| (i.id.clone(), i)));
            told(items.len());
            if items.len() > MAX_ITEMS { Err(Stop::Failed("more files than FDM can keep in memory".into())) } else { Ok(()) }
        };
        match self.google_list("trashed = false", &drive, &mut told_page) {
            Err(Stop::Failed(why)) if why == NOTHING => {
                items.clear();
                let tops = [if drive.is_empty() { "sharedWithMe = true and trashed = false".to_string() } else { String::new() }, format!("'{root}' in parents and trashed = false")];
                for q in tops.iter().filter(|q| !q.is_empty()) {
                    self.google_list(q, &drive, &mut |page| {
                        items.extend(page.into_iter().map(|i| (i.id.clone(), i)));
                        Ok(())
                    })?;
                }
                let all = items.values().filter(|i| i.dir).map(|i| i.id.clone()).collect();
                self.google_inside(all, &drive, &mut items, told)?;
                return Ok(Known { items, cursor, root, full_at: now(), away: None });
            }
            r => r?,
        }
        if drive.is_empty() {
            // Of folders others can put things in, this has only what was opened or shared by itself.
            let partly: Vec<Box<str>> = items.values().filter(|i| i.dir && i.open).map(|i| i.id.clone()).collect();
            self.google_inside(partly, &drive, &mut items, told)?;
        }
        Ok(Known { items, cursor, root, full_at: now(), away: None })
    }

    fn google_since(&self, k: &mut Known) -> Result<bool, Stop> {
        let drive = if self.kind == Kind::SharedDrive { k.root.clone() } else { String::new() };
        let fields = format!("nextPageToken,newStartPageToken,changes(removed,fileId,file({FIELDS}))");
        let mut any = false;
        loop {
            let mut q = vec![("pageToken", k.cursor.as_str()), ("pageSize", "1000"), ("includeRemoved", "true"), ("fields", fields.as_str())];
            if !drive.is_empty() {
                q.extend([("driveId", drive.as_str()), ("includeItemsFromAllDrives", "true")]);
            }
            let v = match self.google("changes", &q) {
                Err(Stop::Failed(w)) if w.starts_with("HTTP 400") || w.starts_with("HTTP 404") => return Err(Stop::Again),
                r => r?,
            };
            let changes = v["changes"].as_array().map(|a| a.as_slice()).unwrap_or_default();
            if !changes.is_empty() {
                k.bring_back()?;
            }
            let (changed, fresh) = k.google_changes(changes);
            any |= changed;
            if !fresh.is_empty() {
                self.google_inside(fresh, &drive, &mut k.items, &|_| {})?;
            }
            if let Some(n) = v["nextPageToken"].as_str() {
                k.cursor = n.to_string();
                continue;
            }
            if let Some(n) = v["newStartPageToken"].as_str() {
                k.cursor = n.to_string();
            }
            return Ok(any);
        }
    }

    // -- Dropbox --

    fn dropbox_all(&self, told: &dyn Fn(usize)) -> Result<Known, Stop> {
        let mut k = Known::default();
        let mut v = self.dropbox("list_folder", &json!({ "path": "", "recursive": true, "limit": 2000, "include_mounted_folders": true, "include_non_downloadable_files": true }))?;
        loop {
            k.dropbox_page(v["entries"].as_array().map(|a| a.as_slice()).unwrap_or_default());
            k.cursor = v["cursor"].as_str().unwrap_or("").to_string();
            told(k.items.len());
            if k.items.len() > MAX_ITEMS {
                return Err(Stop::Failed("more files than FDM can keep in memory".into()));
            }
            if !v["has_more"].as_bool().unwrap_or(false) {
                k.full_at = now();
                return Ok(k);
            }
            v = self.dropbox("list_folder/continue", &json!({ "cursor": k.cursor }))?;
        }
    }

    fn dropbox_since(&self, k: &mut Known) -> Result<bool, Stop> {
        let mut any = false;
        loop {
            let v = self.dropbox("list_folder/continue", &json!({ "cursor": k.cursor }))?;
            let entries = v["entries"].as_array().map(|a| a.as_slice()).unwrap_or_default();
            if !entries.is_empty() {
                k.bring_back()?;
            }
            any |= k.dropbox_page(entries);
            if let Some(c) = v["cursor"].as_str() {
                k.cursor = c.to_string();
            }
            if !v["has_more"].as_bool().unwrap_or(false) {
                return Ok(any);
            }
        }
    }

    /// Dropbox answers this one when something changes, or after a while.
    fn dropbox_wait(&self, cursor: &str) {
        let began = Instant::now();
        let r = self.http.post("https://notify.dropboxapi.com/2/files/list_folder/longpoll").timeout(Duration::from_secs(150))
            .header("Content-Type", "application/json").body(json!({ "cursor": cursor, "timeout": 30 }).to_string()).send();
        let v: Value = r.ok().and_then(|r| r.text().ok()).and_then(|t| serde_json::from_str(&t).ok()).unwrap_or_default();
        self.over.nap(Duration::from_secs(v["backoff"].as_u64().unwrap_or(0).min(600)));
        // Refused or offline: not at once again.
        if v["changes"].is_null() && began.elapsed() < Duration::from_secs(30) {
            self.over.nap(DRIVE_EVERY);
        }
    }
}

// ---- keeping it -------------------------------------------------------------------

fn file_of(app: &AppHandle, account: &str) -> Option<std::path::PathBuf> {
    let dir = app.path().app_data_dir().ok()?;
    std::fs::create_dir_all(&dir).ok()?;
    Some(dir.join(format!("catalog_{account}.jsonl")))
}

/// A line for the place in the feed, then one for each item; swapped in whole, so both always belong together.
fn write_to(path: &std::path::Path, k: &Known) -> std::io::Result<()> {
    let tmp = path.with_extension("tmp");
    let mut w = std::io::BufWriter::new(std::fs::File::create(&tmp)?);
    writeln!(w, "{}", json!({ "v": FORMAT, "cursor": k.cursor, "root": k.root, "fullAt": k.full_at }))?;
    for (key, i) in &k.items {
        let flags = i.dir as u8 | (i.own as u8) << 1 | (i.shared as u8) << 2 | (i.open as u8) << 3;
        let id: &str = if *key == i.id { "" } else { &i.id };
        serde_json::to_writer(&mut w, &(&**key, id, &*i.name, &*i.parent, i.size, &*i.time, &*i.mime, flags, &*i.target))?;
        w.write_all(b"\n")?;
    }
    w.flush()?;
    drop(w);
    std::fs::rename(tmp, path)
}

fn read_from(path: &std::path::Path) -> Option<Known> {
    let mut lines = std::io::BufReader::new(std::fs::File::open(path).ok()?).lines();
    let head: Value = serde_json::from_str(&lines.next()?.ok()?).ok()?;
    if head["v"].as_u64() != Some(FORMAT) {
        return None;
    }
    let mut items = HashMap::new();
    for line in lines {
        let (key, id, name, parent, size, time, mime, flags, target): (Box<str>, Box<str>, Box<str>, Box<str>, i64, Box<str>, Box<str>, u8, Box<str>) = serde_json::from_str(&line.ok()?).ok()?;
        let id = if id.is_empty() { key.clone() } else { id };
        items.insert(key, Item { id, name, parent, size, time, mime, dir: flags & 1 != 0, own: flags & 2 != 0, shared: flags & 4 != 0, open: flags & 8 != 0, target });
    }
    Some(Known { items, cursor: head["cursor"].as_str()?.into(), root: head["root"].as_str()?.into(), full_at: head["fullAt"].as_u64()?, away: None })
}

// ---- running ------------------------------------------------------------------------

#[derive(Default)]
struct Worker {
    stop: AtomicBool,
    /// Look now, and read everything if `whole`.
    wake: AtomicBool,
    whole: AtomicBool,
    /// Asked for on the account itself (Re-index): told as an index being made.
    tell: AtomicBool,
    /// Asked for all drives together, in Settings.
    show: AtomicBool,
}
impl Worker {
    /// Sleep, unless there's a reason to get up.
    fn nap(&self, long: Duration) {
        let till = Instant::now() + long;
        while Instant::now() < till && !self.stop.load(Ordering::SeqCst) && !self.wake.load(Ordering::SeqCst) {
            std::thread::sleep(Duration::from_millis(250).min(till.saturating_duration_since(Instant::now())));
        }
    }
}

#[derive(Serialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct State {
    pub account_id: String,
    /// "reading" for the first time or because it was asked for, "live", or "waiting" to try again (see
    /// `error`).
    pub state: String,
    pub items: usize,
    /// About how many there will be, from the last time (0: no idea).
    pub of: usize,
    /// When it was last known to be current (seconds since 1970).
    pub at: u64,
    pub error: String,
}

#[derive(Default)]
pub struct Catalog {
    names: RwLock<HashMap<String, Arc<Names>>>,
    states: Mutex<HashMap<String, State>>,
    /// Read to the end at least once.
    whole: Mutex<HashSet<String>>,
    workers: Mutex<HashMap<String, Arc<Worker>>>,
    /// Just deleted in FDM, until the provider's feed says so too: account and path.
    gone: Mutex<Vec<(String, String, Instant)>>,
    on: AtomicBool,
    /// First reads going on: two at a time.
    reading: AtomicU64,
}

fn set_state(app: &AppHandle, account: &str, f: impl FnOnce(&mut State)) {
    let c = app.state::<Catalog>();
    let mut all = lock(&c.states);
    let s = all.entry(account.to_string()).or_insert_with(|| State { account_id: account.into(), ..Default::default() });
    f(s);
    let s = s.clone();
    drop(all);
    let _ = app.emit("catalog-state", s);
}

/// Put what's known where search and the folder sizes read it.
fn show(app: &AppHandle, account: &str, kind: Kind, k: &Known) {
    let rows = rows_of(kind, k);
    let of = |want: &[Place]| rows.iter().filter(|r| want.contains(&r.place)).map(|r| r.entry.clone()).collect::<Vec<_>>();
    index::publish(app, account, of(&[Place::Top, Place::Again]));
    if kind == Kind::Google {
        index::publish(app, &crate::accounts::my_drive_remote_name(account), of(&[Place::MyDrive]));
    }
    let names = Arc::new(Names::new(rows));
    let c = app.state::<Catalog>();
    c.names.write().unwrap_or_else(|e| e.into_inner()).insert(account.to_string(), names);
    lock(&c.gone).retain(|(a, _, at)| a != account && at.elapsed() < Duration::from_secs(300));
    let _ = app.emit("catalog-changed", json!({ "accountId": account }));
}

fn work(app: AppHandle, account: String, kind: Kind, me: Arc<Worker>) {
    let c = app.state::<Catalog>();
    let Some(file) = file_of(&app, &account) else { return };
    let mut known = read_from(&file).filter(|k| !k.cursor.is_empty());
    match &known {
        Some(k) => {
            show(&app, &account, kind, k);
            lock(&c.whole).insert(account.clone());
            set_state(&app, &account, |s| (s.items, s.state) = (k.items.len(), "live".into()));
        }
        None => {
            // An index from before this is old but quick: search has something until the first read is done.
            let mut of = 0;
            if let Some(old) = index::load_from_disk(&app, &account) {
                of = old.len();
                let rows = old.into_iter().map(|e| Row { entry: Arc::new(e), place: Place::Loose }).collect();
                c.names.write().unwrap_or_else(|e| e.into_inner()).insert(account.clone(), Arc::new(Names::new(rows)));
            }
            set_state(&app, &account, |s| (s.of, s.state) = (of, "reading".into()));
        }
    }
    let http = match reqwest::blocking::Client::builder().timeout(Duration::from_secs(90)).build() {
        Ok(h) => h,
        Err(_) => return,
    };
    let ask = Asker { app: app.clone(), account: account.clone(), kind, http, token: Mutex::new(None), over: me.clone() };
    let (mut unshown, mut unsaved, mut shown, mut saved, mut failures) = (false, false, Instant::now() - SHOW_EVERY, Instant::now(), 0u32);
    let mut checked_root = kind != Kind::Google;
    let mut looked: Option<Instant> = None;
    while !me.stop.load(Ordering::SeqCst) {
        me.wake.store(false, Ordering::SeqCst);
        let whole = me.whole.swap(false, Ordering::SeqCst);
        let told_of = whole && me.tell.load(Ordering::SeqCst);
        let old = |k: &Known| kind != Kind::Dropbox && now().saturating_sub(k.full_at) > DRIVE_AGAIN;
        let result = match known.as_mut() {
            Some(k) if !whole && !old(k) => (|| {
                // Another login under the same name has other files.
                if !checked_root {
                    if ask.google("files/root", &[("fields", "id")])?["id"].as_str() != Some(&k.root) {
                        return Err(Stop::Again);
                    }
                    checked_root = true;
                }
                if kind == Kind::Dropbox {
                    return ask.dropbox_since(k);
                }
                let mut any = ask.google_since(k)?;
                if kind == Kind::Google && looked.is_none_or(|t| t.elapsed() > LOOK_EVERY) {
                    any |= ask.google_look_over(k)?;
                    looked = Some(Instant::now());
                }
                Ok(any)
            })(),
            _ => {
                // One after the other: a first read of a Google login is many requests. (Dropbox's are few.)
                while kind != Kind::Dropbox && c.reading.fetch_update(Ordering::SeqCst, Ordering::SeqCst, |n| (n < 2).then_some(n + 1)).is_err() {
                    if me.stop.load(Ordering::SeqCst) {
                        return;
                    }
                    std::thread::sleep(Duration::from_millis(300));
                }
                let (tell, show) = (me.tell.swap(false, Ordering::SeqCst), me.show.swap(false, Ordering::SeqCst));
                if let Some(k) = known.as_ref().filter(|_| show) {
                    set_state(&app, &account, |s| (s.items, s.of, s.state) = (0, k.count(), "reading".into()));
                }
                let show = show || known.is_none();
                let told = |n: usize| {
                    if show {
                        set_state(&app, &account, |s| (s.items, s.state) = (n, "reading".into()));
                    }
                    if tell {
                        index::told(&app, &account, n);
                    }
                };
                let got = if kind == Kind::Dropbox { ask.dropbox_all(&told) } else { ask.google_all(&told) };
                if kind != Kind::Dropbox {
                    c.reading.fetch_sub(1, Ordering::SeqCst);
                }
                got.map(|k| {
                    known = Some(k);
                    checked_root = true;
                    looked = Some(Instant::now());
                    lock(&c.whole).insert(account.clone());
                    // Asked for, or the first: shown and saved right away.
                    shown = Instant::now() - SHOW_EVERY;
                    saved = Instant::now() - SAVE_EVERY;
                    true
                })
            }
        };
        // Ended while it was asking: its account may be read by another by now.
        if me.stop.load(Ordering::SeqCst) {
            return;
        }
        match result {
            Ok(changed) => {
                failures = 0;
                unshown |= changed;
                unsaved |= changed;
                if let Some(k) = known.as_mut() {
                    if unshown && shown.elapsed() >= SHOW_EVERY {
                        show(&app, &account, kind, k);
                        (unshown, shown) = (false, Instant::now());
                    }
                    if unsaved && saved.elapsed() >= SAVE_EVERY && write_to(&file, k).is_ok() {
                        (unsaved, saved) = (false, Instant::now());
                        // The old index held the same, older.
                        index::forget_file(&app, &account);
                    }
                    set_state(&app, &account, |s| *s = State { account_id: account.clone(), state: "live".into(), items: k.count(), at: now(), ..Default::default() });
                    if !unshown && !unsaved {
                        k.put_away(&file);
                    }
                }
                if unshown {
                    me.nap(SHOW_EVERY.saturating_sub(shown.elapsed()) + Duration::from_millis(100));
                } else if kind == Kind::Dropbox {
                    ask.dropbox_wait(&known.as_ref().map(|k| k.cursor.clone()).unwrap_or_default());
                } else {
                    me.nap(DRIVE_EVERY);
                }
            }
            Err(Stop::Over) => return,
            Err(Stop::Again) => {
                me.whole.store(true, Ordering::SeqCst);
                me.nap(Duration::from_secs(2));
            }
            Err(Stop::Failed(why)) => {
                failures += 1;
                if told_of {
                    // A Re-index that's waited for ends here; nothing else hears about it.
                    index::told_failed(&app, &account, &why);
                }
                let had = known.is_some();
                set_state(&app, &account, |s| (s.state, s.error) = (if had { "live".into() } else { "waiting".into() }, why));
                // What was asked for is still to be done.
                if whole {
                    me.whole.store(true, Ordering::SeqCst);
                }
                me.nap(Duration::from_secs((15u64 << failures.min(7)).min(1800)));
            }
        }
    }
}

/// Keeps a thread going for each account that's there, and ends the ones of accounts that aren't.
pub fn start(app: AppHandle) {
    std::thread::spawn(move || loop {
        let c = app.state::<Catalog>();
        if let Ok(conn) = connection(&app) {
            let here: Option<Vec<String>> = rc_post(&conn, "config/listremotes", &json!({})).ok().and_then(|v| v["remotes"].as_array().map(|a| a.iter().filter_map(|r| r.as_str().map(String::from)).collect()));
            if let Some(here) = here {
                let on = c.on.load(Ordering::SeqCst);
                let mut workers = lock(&c.workers);
                let gone: Vec<String> = workers.keys().filter(|a| !on || !here.contains(a)).cloned().collect();
                for a in gone {
                    if let Some(w) = workers.remove(&a) {
                        w.stop.store(true, Ordering::SeqCst);
                    }
                    forget(&app, &a, !here.contains(&a));
                }
                if on {
                    for a in here {
                        let Some(kind) = kind_of(&a) else { continue };
                        workers.entry(a.clone()).or_insert_with(|| {
                            let me = Arc::new(Worker::default());
                            let (app, w) = (app.clone(), me.clone());
                            let _ = std::thread::Builder::new().name("catalog".into()).spawn(move || work(app, a, kind, w));
                            me
                        });
                    }
                }
            }
        }
        std::thread::sleep(Duration::from_secs(if lock(&c.workers).is_empty() { 1 } else { 10 }));
    });
}

fn forget(app: &AppHandle, account: &str, file_too: bool) {
    let c = app.state::<Catalog>();
    c.names.write().unwrap_or_else(|e| e.into_inner()).remove(account);
    lock(&c.states).remove(account);
    lock(&c.whole).remove(account);
    if file_too {
        if let Some(f) = file_of(app, account) {
            let _ = std::fs::remove_file(f);
        }
    }
}

/// The account of a catalogue that covers this one, once it was read to the end.
pub fn covers(app: &AppHandle, account: &str) -> Option<String> {
    let base = account.strip_prefix("my").filter(|b| b.starts_with("drive_")).unwrap_or(account);
    let c = app.state::<Catalog>();
    (c.on.load(Ordering::SeqCst) && lock(&c.whole).contains(base)).then(|| base.to_string())
}

/// Have an account looked at now: only what changed, or all of it.
pub fn look_now(app: &AppHandle, account: &str, whole: bool) {
    wake(app, account, whole, |w| &w.tell);
}
fn wake(app: &AppHandle, account: &str, whole: bool, who: fn(&Worker) -> &AtomicBool) {
    if let Some(w) = lock(&app.state::<Catalog>().workers).get(account) {
        who(w).store(whole, Ordering::SeqCst);
        w.whole.store(whole, Ordering::SeqCst);
        w.wake.store(true, Ordering::SeqCst);
    }
}

/// Deleted in FDM: not to be found any more, without waiting for the provider to say so.
pub fn dropped(app: &AppHandle, account: &str, path: &str) {
    lock(&app.state::<Catalog>().gone).push((account.to_string(), path.to_string(), Instant::now()));
    if let Some(base) = covers(app, account) {
        look_now(app, &base, false);
    }
}

/// Settings > Storage > Clear: what was saved goes, and every drive is read again from the start.
pub fn clear(app: &AppHandle) {
    let workers: Vec<_> = lock(&app.state::<Catalog>().workers).drain().collect();
    for (a, w) in workers {
        w.stop.store(true, Ordering::SeqCst);
        forget(app, &a, true);
    }
}

// ---- commands -------------------------------------------------------------------------

/// Everything on the user's drives with these words in its name, from memory.
#[tauri::command]
pub async fn catalog_search(app: AppHandle, query: String, accounts: Vec<String>, limit: usize) -> Result<Found, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let c = app.state::<Catalog>();
        let mut all: Vec<(String, Arc<Names>)> = c.names.read().unwrap_or_else(|e| e.into_inner()).iter().filter(|(a, _)| accounts.is_empty() || accounts.contains(a)).map(|(a, n)| (a.clone(), n.clone())).collect();
        all.sort_by(|a, b| a.0.cmp(&b.0));
        let (best, total) = search(&all, &query, limit);
        let gone: Vec<(String, String)> = lock(&c.gone).iter().map(|(a, p, _)| (a.clone(), p.clone())).collect();
        let whole = lock(&c.whole).clone();
        let hits = best
            .into_iter()
            .filter_map(|(a, i)| {
                let (account, names) = &all[a];
                let row = &names.rows[i];
                let my_drive = row.place == Place::MyDrive;
                let shown_as = if my_drive { crate::accounts::my_drive_remote_name(account) } else { account.clone() };
                let path = row.entry.path();
                if gone.iter().any(|(g, p)| *g == shown_as && (path == p || path.strip_prefix(p.as_str()).is_some_and(|r| r.starts_with('/')))) {
                    return None;
                }
                let mut entry = (*row.entry).clone();
                let mut files = None;
                if entry.is_dir() && row.place != Place::Loose {
                    if let Some((size, n)) = index::facts(&app, &shown_as, path) {
                        entry.set_size(size);
                        files = Some(n);
                    }
                }
                // A shortcut: opened by what it leads to.
                let link = entry.is_dir().then(|| entry.id().split_once('\t').map(|(t, _)| t.to_string())).flatten();
                Some(Hit {
                    provider: if account.starts_with("dropbox") { "dropbox" } else { "drive" }.into(),
                    account_id: account.clone(),
                    my_drive,
                    placed: row.place != Place::Loose && link.is_none(),
                    files,
                    link_folder_id: link,
                    entry,
                })
            })
            .collect();
        let expected = lock(&c.workers).keys().filter(|a| accounts.is_empty() || accounts.contains(a)).cloned().collect::<Vec<_>>();
        Ok(Found { hits, total, complete: !expected.is_empty() && expected.iter().all(|a| whole.contains(a)) })
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub fn catalog_state(app: AppHandle) -> Vec<State> {
    let mut v: Vec<State> = lock(&app.state::<Catalog>().states).values().cloned().collect();
    v.sort_by(|a, b| a.account_id.cmp(&b.account_id));
    v
}

/// The switch in Settings. Off: nothing is read or kept in memory; what was saved stays for next time.
#[tauri::command]
pub fn catalog_on(app: AppHandle, on: bool) {
    app.state::<Catalog>().on.store(on, Ordering::SeqCst);
}

/// Look at every drive now.
#[tauri::command]
pub fn catalog_look(app: AppHandle, whole: bool) {
    let all: Vec<String> = lock(&app.state::<Catalog>().workers).keys().cloned().collect();
    for a in all {
        wake(&app, &a, whole, |w| &w.show);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn g(id: &str, name: &str, parent: &str, more: Value) -> Value {
        let mut v = json!({ "id": id, "name": name, "mimeType": "video/mp4", "size": "10", "modifiedTime": "2026-12-01T00:00:00Z", "parents": [parent] });
        for (k, x) in more.as_object().unwrap() {
            v[k] = x.clone();
        }
        v
    }
    fn dir(id: &str, name: &str, parent: &str, more: Value) -> Value {
        let mut m = more;
        m["mimeType"] = json!(FOLDER);
        g(id, name, parent, m)
    }
    fn mine() -> Value {
        json!({ "ownedByMe": true })
    }
    fn with_me() -> Value {
        json!({ "sharedWithMeTime": "2026-11-01T00:00:00Z" })
    }
    fn login(files: Vec<Value>) -> Known {
        Known { items: files.iter().filter_map(google_item).map(|i| (i.id.clone(), i)).collect(), cursor: "1".into(), root: "root".into(), full_at: 1, away: None }
    }
    fn paths(rows: &[Row], place: Place) -> Vec<String> {
        let mut v: Vec<String> = rows.iter().filter(|r| r.place == place).map(|r| r.entry.path().to_string()).collect();
        v.sort();
        v
    }

    #[test]
    fn a_google_login_is_my_drive_and_whats_shared_with_it() {
        let k = login(vec![
            dir("a", "Clients", "root", mine()),
            g("b", "cut.mp4", "a", mine()),
            g("doc", "Brief", "a", json!({ "ownedByMe": true, "mimeType": "application/vnd.google-apps.document" })),
            g("form", "Survey", "a", json!({ "ownedByMe": true, "mimeType": "application/vnd.google-apps.form" })),
            dir("s", "Mia/Leo RAW", "theirs", with_me()),
            dir("s2", "Day 2", "s", with_me()),
            g("s3", "C0001.MP4", "s2", json!({})),
            g("x", "sent by link.mp4", "unknown", json!({})),
            g("sc", "To Day 2", "a", json!({ "ownedByMe": true, "mimeType": SHORTCUT, "shortcutDetails": { "targetId": "s2", "targetMimeType": FOLDER } })),
        ]);
        let rows = rows_of(Kind::Google, &k);
        assert_eq!(paths(&rows, Place::MyDrive), ["Clients", "Clients/Brief.docx", "Clients/cut.mp4"]);
        assert_eq!(paths(&rows, Place::Top), ["Mia／Leo RAW", "Mia／Leo RAW/Day 2", "Mia／Leo RAW/Day 2/C0001.MP4"]);
        // Shared with me shows it at the top too; search must not.
        assert_eq!(paths(&rows, Place::Again), ["Day 2", "Day 2/C0001.MP4"]);
        assert_eq!(paths(&rows, Place::Loose), ["sent by link.mp4"]);
    }

    #[test]
    fn a_folder_inside_itself_ends() {
        let k = login(vec![dir("a", "A", "b", with_me()), dir("b", "B", "a", with_me()), dir("c", "C", "root", mine())]);
        assert!(rows_of(Kind::Google, &k).len() <= 6);
    }

    #[test]
    fn googles_changes_add_move_and_take_away_whole_folders() {
        let mut k = login(vec![dir("a", "A", "root", mine()), dir("b", "B", "a", mine()), g("f", "f.mp4", "b", mine())]);
        let same = json!({ "fileId": "f", "file": g("f", "f.mp4", "b", mine()) });
        assert_eq!(k.google_changes(&[same]), (false, vec![]));
        let (any, fresh) = k.google_changes(&[
            json!({ "fileId": "b", "file": dir("b", "B", "root", mine()) }),
            json!({ "fileId": "new", "file": dir("new", "New", "root", mine()) }),
        ]);
        assert!(any);
        // Its contents have to be asked for; a folder that moved has them already.
        assert_eq!(fresh, vec![Box::from("new")]);
        assert_eq!(paths(&rows_of(Kind::Google, &k), Place::MyDrive), ["A", "B", "B/f.mp4", "New"]);
        // Only the folder is named when it's deleted.
        let mut trashed = dir("b", "B", "root", mine());
        trashed["trashed"] = json!(true);
        k.google_changes(&[json!({ "fileId": "b", "file": trashed }), json!({ "fileId": "A?", "removed": true })]);
        assert_eq!(paths(&rows_of(Kind::Google, &k), Place::MyDrive), ["A", "New"]);
        assert!(!k.items.contains_key("f"));
    }

    fn d(tag: &str, path: &str) -> Value {
        json!({ ".tag": tag, "name": path.rsplit('/').next(), "path_lower": path.to_lowercase(), "path_display": path, "id": format!("id:{path}"), "size": 5, "server_modified": "2026-12-01T00:00:00Z" })
    }

    #[test]
    fn dropboxs_pages_apply_in_order_and_paths_keep_their_letters() {
        let mut k = Known::default();
        assert!(k.dropbox_page(&[d("folder", "/Clients"), d("folder", "/Clients/Mia & Leo"), d("file", "/Clients/Mia & Leo/Cut.mp4"), d("file", "/Notes.txt")]));
        let mut lower = d("file", "/clients/mia & leo/Second.mp4");
        lower["path_display"] = json!("/clients/mia & leo/Second.mp4");
        assert!(k.dropbox_page(&[lower]));
        assert_eq!(paths(&rows_of(Kind::Dropbox, &k), Place::Top), ["Clients", "Clients/Mia & Leo", "Clients/Mia & Leo/Cut.mp4", "Clients/Mia & Leo/Second.mp4", "Notes.txt"]);
        assert!(!k.dropbox_page(&[d("file", "/Notes.txt")]), "nothing new");
        // Renaming a folder: it goes, and comes back with its contents under the new name.
        assert!(k.dropbox_page(&[json!({ ".tag": "deleted", "path_lower": "/clients/mia & leo" }), d("folder", "/Clients/Mia"), d("file", "/Clients/Mia/Cut.mp4")]));
        assert_eq!(paths(&rows_of(Kind::Dropbox, &k), Place::Top), ["Clients", "Clients/Mia", "Clients/Mia/Cut.mp4", "Notes.txt"]);
    }

    fn names(list: &[(&str, bool, &str)]) -> Arc<Names> {
        Arc::new(Names::new(list.iter().map(|(p, dir, t)| Row { entry: Arc::new(Entry::new(p.rsplit('/').next().unwrap().into(), p.to_string(), 1, *dir, t.to_string(), String::new(), String::new())), place: Place::Top }).collect()))
    }
    fn found(all: &[(String, Arc<Names>)], q: &str) -> Vec<String> {
        search(all, q, 50).0.into_iter().map(|(a, i)| all[a].1.rows[i].entry.path().to_string()).collect()
    }

    #[test]
    fn finds_by_any_words_the_best_first() {
        let all = vec![("a".to_string(), names(&[
            ("Clients/Mia & Leo", true, ""),
            ("Clients/Mia & Leo/Ceremony.mp4", false, "2026-12-01"),
            ("Clients/Mia & Leo/Mia prep.mp4", false, "2026-12-02"),
            ("Clients/Bohemia.mp4", false, "2026-12-09"),
            ("Zoë & Kai", true, ""),
            ("mia", true, ""),
        ]))];
        assert_eq!(found(&all, "MIA"), ["mia", "Clients/Mia & Leo", "Clients/Mia & Leo/Mia prep.mp4", "Clients/Bohemia.mp4"]);
        // One word in the name, the other in the folder's.
        assert_eq!(found(&all, "leo ceremony"), ["Clients/Mia & Leo/Ceremony.mp4"]);
        assert_eq!(found(&all, "zoe kai"), ["Zoë & Kai"]);
        assert_eq!(found(&all, "nothing"), Vec::<String>::new());
        assert_eq!(found(&all, "  "), Vec::<String>::new());
        assert_eq!(search(&all, "mia", 2).1, 4, "counts all, gives the best");
        // The last name in the list, up to its end.
        assert_eq!(found(&all, "ia").len(), 4);
    }

    #[test]
    fn a_million_names_are_searched_in_a_blink() {
        let rows = (0..1_000_000).map(|n| Row { entry: Arc::new(Entry::new(format!("A{:03}_C{n:07}_1201.MP4", n % 997), format!("Client {}/Day {}/A{:03}_C{n:07}_1201.MP4", n % 400, n % 3, n % 997), 1, false, "2026".into(), String::new(), String::new())), place: Place::Top }).collect();
        let all = vec![("a".to_string(), Arc::new(Names::new(rows)))];
        for q in ["c0999999", "a001", "mp4", "client 17 a002", "zzzz"] {
            let t = Instant::now();
            let (hits, total) = search(&all, q, 300);
            println!("{q}: {total} in {:?}, {} shown", t.elapsed(), hits.len());
            assert!(cfg!(debug_assertions) || t.elapsed() < Duration::from_millis(400));
        }
    }

    #[test]
    fn a_shared_folder_in_use_is_looked_into() {
        let at = |t: &str, more: Value| {
            let mut m = more;
            m["modifiedTime"] = json!(t);
            m
        };
        let old = "2026-01-01T00:00:00Z";
        let mut k = login(vec![
            dir("client", "Client", "", at(old, with_me())),
            dir("day", "Day 1", "client", at(old, json!({}))),
            g("a", "A.mp4", "day", at("2026-12-20T00:00:00Z", json!({}))),
            dir("done", "Done", "client", at(old, json!({}))),
            g("b", "B.mp4", "done", at(old, json!({}))),
            // Mine alone: the feed tells everything about it.
            dir("own", "Own", "root", at("2026-12-21T00:00:00Z", mine())),
        ]);
        let since = 1_796_083_200; // 2026-12-01
        assert_eq!(day_of(since), "2026-12-01");
        assert_eq!(k.in_use(since).iter().map(|s| &**s).collect::<Vec<_>>(), ["client", "day"]);

        let item = |v: Value| google_item(&v).unwrap();
        let same = k.items["a"].clone();
        assert_eq!(k.google_inside_is("day", vec![same.clone()]), (false, vec![]));
        let (any, fresh) = k.google_inside_is("day", vec![same, item(dir("new", "New", "day", json!({}))), item(g("c", "C.mp4", "day", json!({})))]);
        assert_eq!((any, fresh), (true, vec!["new".into()]), "a new folder's contents are to be asked for");
        assert!(k.google_inside_is("client", vec![k.items["done"].clone()]).0);
        let mut left: Vec<&str> = k.items.keys().map(|k| &**k).collect();
        left.sort();
        assert_eq!(left, ["b", "client", "done", "own"], "a folder that's gone takes what was in it along");
    }

    #[test]
    fn side_by_side_keeps_the_order_and_stops_at_a_failure() {
        let all: Vec<u32> = (0..100).collect();
        assert_eq!(side_by_side(7, &all, |n| Ok(n * 2)).unwrap(), all.iter().map(|n| n * 2).collect::<Vec<_>>());
        assert!(matches!(side_by_side(7, &all, |n| if *n == 40 { Err(Stop::Over) } else { Ok(()) }), Err(Stop::Over)));
        assert!(side_by_side(7, &[], |_: &u32| Ok(())).unwrap().is_empty());
    }

    #[test]
    fn whats_saved_comes_back() {
        let mut k = login(vec![dir("a", "A \"quoted\"\n", "root", mine()), g("f", "ü.mp4", "a", with_me())]);
        k.items.insert("/x".into(), Item { id: "id:1".into(), name: "x".into(), ..Item::default() });
        let p = std::env::temp_dir().join(format!("fdm-catalog-{}.jsonl", std::process::id()));
        write_to(&p, &k).unwrap();
        let back = read_from(&p).unwrap();
        std::fs::write(&p, "{\"v\":0}\n").unwrap();
        let mut k2 = login(vec![dir("a", "A", "root", mine()), g("f", "F.mp4", "a", mine()), g("h", "H.mp4", "a", mine())]);
        write_to(&p, &k2).unwrap();
        k2.cursor = "later".into();
        k2.put_away(&p);
        assert_eq!((k2.items.len(), k2.count()), (0, 3));
        k2.bring_back().unwrap();
        assert_eq!((k2.items.len(), k2.count(), k2.cursor.as_str()), (3, 3, "later"));
        std::fs::write(&p, "{\"v\":0}\n").unwrap();
        assert!(read_from(&p).is_none(), "another format is read anew");
        let _ = std::fs::remove_file(&p);
        assert_eq!((back.items, back.cursor, back.root, back.full_at), (k.items, k.cursor, k.root, k.full_at));
    }
}
