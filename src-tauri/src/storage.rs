//! Settings › Storage: how much each rebuildable cache takes, and clearing it.
//! Only caches live here. Reviews, settings, accounts and history are never touched.

use std::path::Path;
use tauri::{AppHandle, Manager};

#[derive(serde::Serialize)]
pub struct StorageSizes {
    /// Converted video pieces kept for the player.
    video: u64,
    /// Every account's file list.
    indexes: u64,
}

/// Total size of the files directly in `dir` whose name passes `keep`.
fn size_of(dir: &Path, keep: impl Fn(&str) -> bool) -> u64 {
    let Ok(entries) = std::fs::read_dir(dir) else { return 0 };
    entries
        .flatten()
        .filter(|e| keep(&e.file_name().to_string_lossy()))
        .filter_map(|e| e.metadata().ok())
        .filter(|m| m.is_file())
        .map(|m| m.len())
        .sum()
}

/// `index_<account>.json` and `catalog_<account>.jsonl`, the files index.rs and catalog.rs write. Nothing else in the app's data folder matches.
pub(crate) fn is_index_file(name: &str) -> bool {
    (name.starts_with("index_") && name.ends_with(".json")) || (name.starts_with("catalog_") && (name.ends_with(".jsonl") || name.ends_with(".tmp")))
}

#[tauri::command(async)]
pub fn storage_sizes(app: AppHandle) -> StorageSizes {
    let video = app.state::<crate::hls::HlsState>().rt.cached_bytes();
    let indexes = app.path().app_data_dir().map(|d| size_of(&d, is_index_file)).unwrap_or(0);
    StorageSizes { video, indexes }
}

/// Delete the converted video pieces. A video that's playing makes the ones it needs again.
#[tauri::command(async)]
pub fn storage_clear_video(app: AppHandle) {
    app.state::<crate::hls::HlsState>().rt.clear_segments();
}

/// Delete the file lists left by accounts that were removed (index_remove handles the connected ones).
#[tauri::command(async)]
pub fn storage_clear_indexes(app: AppHandle) -> Result<(), String> {
    crate::catalog::clear(&app);
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    remove_matching(&dir, is_index_file)
}

fn remove_matching(dir: &Path, keep: impl Fn(&str) -> bool) -> Result<(), String> {
    for e in std::fs::read_dir(dir).map_err(|e| e.to_string())?.flatten() {
        if keep(&e.file_name().to_string_lossy()) && e.path().is_file() {
            std::fs::remove_file(e.path()).map_err(|e| format!("Couldn't delete a file list: {e}"))?;
        }
    }
    Ok(())
}

/// Above this, the journal is folded back at startup.
#[cfg(any(target_os = "macos", test))]
const WAL_MAX: u64 = 64 * 1024 * 1024;

/// WebKit keeps the interface's saved data in SQLite with a journal that only ever grows (one Mac had
/// 1.4 GB of it for 5 MB of data), which slows every save. Fold it back into the database before the
/// window opens. SQLite does this itself, under its own locks, so nothing saved is lost; if anything
/// goes wrong the files stay as they were.
#[cfg(target_os = "macos")]
pub fn shrink_web_storage(identifier: &str) {
    let Some(home) = std::env::var_os("HOME") else { return };
    let root = Path::new(&home).join("Library/WebKit").join(identifier).join("WebsiteData/Default");
    for db in oversized(&root) {
        let _ = std::process::Command::new("/usr/bin/sqlite3")
            .arg(&db)
            .arg("PRAGMA wal_checkpoint(TRUNCATE);")
            .stdin(std::process::Stdio::null())
            .stdout(std::process::Stdio::null())
            .stderr(std::process::Stdio::null())
            .status();
    }
}

/// The localStorage databases under `root` (root/<origin>/<origin>/LocalStorage) with a journal over WAL_MAX.
#[cfg(any(target_os = "macos", test))]
fn oversized(root: &Path) -> Vec<std::path::PathBuf> {
    let dirs = |p: &Path| std::fs::read_dir(p).into_iter().flatten().flatten().map(|e| e.path()).filter(|p| p.is_dir()).collect::<Vec<_>>();
    dirs(root)
        .iter()
        .flat_map(|top| dirs(top))
        .map(|o| o.join("LocalStorage/localstorage.sqlite3"))
        .filter(|db| db.is_file() && std::fs::metadata(db.with_extension("sqlite3-wal")).is_ok_and(|m| m.len() > WAL_MAX))
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_file_lists_are_counted_and_deleted() {
        let d = tempfile::tempdir().unwrap();
        std::fs::write(d.path().join("index_a.json"), [0u8; 10]).unwrap();
        std::fs::write(d.path().join("catalog_b.jsonl"), [0u8; 5]).unwrap();
        std::fs::write(d.path().join("accounts.json"), [0u8; 7]).unwrap();
        std::fs::write(d.path().join("rclone.conf"), [0u8; 7]).unwrap();
        assert_eq!(size_of(d.path(), is_index_file), 15);
        remove_matching(d.path(), is_index_file).unwrap();
        let mut left: Vec<_> = std::fs::read_dir(d.path()).unwrap().flatten().map(|e| e.file_name().into_string().unwrap()).collect();
        left.sort();
        assert_eq!(left, ["accounts.json", "rclone.conf"]);
    }

    #[test]
    fn only_a_big_journal_is_folded_back() {
        let d = tempfile::tempdir().unwrap();
        for (origin, wal) in [("big", WAL_MAX + 1), ("small", 4096)] {
            let dir = d.path().join(origin).join(origin).join("LocalStorage");
            std::fs::create_dir_all(&dir).unwrap();
            std::fs::write(dir.join("localstorage.sqlite3"), b"db").unwrap();
            std::fs::File::create(dir.join("localstorage.sqlite3-wal")).unwrap().set_len(wal).unwrap();
        }
        let found = oversized(d.path());
        assert_eq!(found.len(), 1);
        assert!(found[0].ends_with("big/big/LocalStorage/localstorage.sqlite3"));
    }
}
