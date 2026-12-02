//! External drives for Projects: list removable volumes, compare / copy /
//! verify a project folder between disks, and guarded permanent delete.

use std::collections::BTreeMap;
use std::path::{Component, Path, PathBuf};
use std::time::{Duration, Instant};

use serde::Serialize;
use tauri::{AppHandle, Emitter};

#[derive(Serialize, Clone, Debug)]
pub struct ExtDrive {
    pub name: String,
    pub path: String,
    pub total: u64,
    pub free: u64,
}

#[derive(Serialize, Debug, PartialEq)]
#[serde(tag = "kind", rename_all_fields = "camelCase")]
pub enum DirCompare {
    Missing,
    Identical,
    Subset { missing_bytes: u64 },
    Different { conflicts: Vec<String> },
}

#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct VerifyReport {
    pub ok: bool,
    pub missing: Vec<String>,
    pub size_mismatch: Vec<String>,
}

const CHUNK: usize = 8 * 1024 * 1024;
/// Files that are OS litter, not project content.
const IGNORED: &[&str] = &[".DS_Store", "Thumbs.db", "desktop.ini"];

/// Volume-label match: trim + case-insensitive equality, nothing fuzzier, so
/// twin drives ("Texas 2TB" vs "Texas 2") can never be confused.
pub fn drive_matches(volume: &str, tag: &str) -> bool {
    volume.trim().to_lowercase() == tag.trim().to_lowercase()
}

// ---------------------------------------------------------------- listing

/// Is this mount an external volume (not the boot disk)?
fn is_external(mount: &Path, removable: bool) -> bool {
    #[cfg(target_os = "macos")]
    {
        let _ = removable;
        // /Volumes/Macintosh HD is a symlink to "/", which sysinfo reports as "/".
        mount.starts_with("/Volumes") && mount != Path::new("/Volumes")
    }
    #[cfg(windows)]
    {
        let sys = std::env::var("SystemDrive").unwrap_or_else(|_| "C:".into()).to_uppercase();
        let m = mount.to_string_lossy().to_uppercase();
        !m.starts_with(&sys)
    }
    #[cfg(not(any(target_os = "macos", windows)))]
    {
        let _ = mount;
        removable
    }
}

fn label_of(name: &std::ffi::OsStr, mount: &Path) -> String {
    let n = name.to_string_lossy().trim().to_string();
    // macOS reports the BSD device name ("disk4s1") as the disk name; the
    // volume label is the mount folder's name there.
    let from_mount = mount.file_name().map(|s| s.to_string_lossy().to_string());
    if cfg!(target_os = "macos") || n.is_empty() {
        from_mount.unwrap_or(n)
    } else {
        n
    }
}

fn external_drives() -> Vec<ExtDrive> {
    let disks = sysinfo::Disks::new_with_refreshed_list();
    let mut out: Vec<ExtDrive> = disks
        .list()
        .iter()
        .filter(|d| is_external(d.mount_point(), d.is_removable()))
        .map(|d| {
            let mut name = label_of(d.name(), d.mount_point());
            if name.is_empty() {
                name = d.mount_point().to_string_lossy().to_string();
            }
            ExtDrive {
                name,
                path: d.mount_point().to_string_lossy().to_string(),
                total: d.total_space(),
                free: d.available_space(),
            }
        })
        .collect();
    out.sort_by(|a, b| a.path.cmp(&b.path));
    out.dedup_by(|a, b| a.path == b.path);
    out
}

#[tauri::command]
pub async fn list_external_drives() -> Vec<ExtDrive> {
    tauri::async_runtime::spawn_blocking(external_drives).await.unwrap_or_default()
}

// ---------------------------------------------------------------- compare

/// All regular files under `root` as (relative path with '/', size).
/// Symlinks and OS litter are skipped.
fn walk_files(root: &Path) -> Result<BTreeMap<String, u64>, String> {
    let mut out = BTreeMap::new();
    let mut stack = vec![root.to_path_buf()];
    while let Some(dir) = stack.pop() {
        let rd = std::fs::read_dir(&dir).map_err(|e| format!("{}: {e}", dir.display()))?;
        for ent in rd {
            let ent = ent.map_err(|e| e.to_string())?;
            let ft = ent.file_type().map_err(|e| e.to_string())?;
            let path = ent.path();
            if ft.is_dir() {
                stack.push(path);
            } else if ft.is_file() {
                if IGNORED.contains(&ent.file_name().to_string_lossy().as_ref()) {
                    continue;
                }
                let size = ent.metadata().map_err(|e| e.to_string())?.len();
                let rel = path
                    .strip_prefix(root)
                    .map_err(|e| e.to_string())?
                    .components()
                    .map(|c| c.as_os_str().to_string_lossy().to_string())
                    .collect::<Vec<_>>()
                    .join("/");
                out.insert(rel, size);
            }
        }
    }
    Ok(out)
}

pub fn compare_dirs(src: &Path, dst: &Path) -> Result<DirCompare, String> {
    if !src.is_dir() {
        return Err(format!("source folder not found: {}", src.display()));
    }
    if !dst.exists() {
        return Ok(DirCompare::Missing);
    }
    let s = walk_files(src)?;
    let d = walk_files(dst)?;
    let mut conflicts = Vec::new();
    for (rel, dsize) in &d {
        match s.get(rel) {
            Some(ssize) if dsize <= ssize => {}
            _ => conflicts.push(rel.clone()),
        }
    }
    if !conflicts.is_empty() {
        return Ok(DirCompare::Different { conflicts });
    }
    // Everything at dst is in src and not larger. Whatever is absent or shorter
    // gets (re)copied in full.
    let missing_bytes: u64 = s
        .iter()
        .filter(|(rel, ssize)| d.get(*rel).map_or(true, |dsize| dsize < *ssize))
        .map(|(_, ssize)| *ssize)
        .sum();
    let incomplete = s.iter().any(|(rel, ssize)| d.get(rel).map_or(true, |dsize| dsize < ssize));
    Ok(if incomplete { DirCompare::Subset { missing_bytes } } else { DirCompare::Identical })
}

pub fn verify_copy(src: &Path, dst: &Path) -> VerifyReport {
    let s = walk_files(src).unwrap_or_default();
    let d = walk_files(dst).unwrap_or_default();
    let mut missing = Vec::new();
    let mut size_mismatch = Vec::new();
    for (rel, ssize) in &s {
        match d.get(rel) {
            None => missing.push(rel.clone()),
            Some(dsize) if dsize != ssize => size_mismatch.push(rel.clone()),
            _ => {}
        }
    }
    VerifyReport { ok: missing.is_empty() && size_mismatch.is_empty(), missing, size_mismatch }
}

// ------------------------------------------------------------------- copy

/// Copy only files missing or shorter at `dst`; `on_progress(bytes_done,
/// bytes_total, relative_file)` fires after every chunk. Returns the verify report.
pub fn copy_project_blocking(
    src: &Path,
    dst: &Path,
    mut on_progress: impl FnMut(u64, u64, &str),
) -> Result<VerifyReport, String> {
    use std::io::{Read, Write};
    let s = walk_files(src)?;
    let d = if dst.exists() { walk_files(dst)? } else { BTreeMap::new() };
    let todo: Vec<(&String, u64)> = s
        .iter()
        .filter(|(rel, ssize)| d.get(*rel).map_or(true, |dsize| dsize < *ssize))
        .map(|(rel, ssize)| (rel, *ssize))
        .collect();
    let total: u64 = todo.iter().map(|(_, n)| n).sum();
    let mut done: u64 = 0;
    std::fs::create_dir_all(dst).map_err(|e| format!("{}: {e}", dst.display()))?;
    let mut buf = vec![0u8; CHUNK];
    for (rel, size) in todo {
        let from = src.join(rel);
        let to = dst.join(rel);
        if let Some(parent) = to.parent() {
            std::fs::create_dir_all(parent).map_err(|e| format!("{}: {e}", parent.display()))?;
        }
        let mut r = std::fs::File::open(&from).map_err(|e| format!("{}: {e}", from.display()))?;
        let mut w = std::fs::File::create(&to).map_err(|e| format!("{}: {e}", to.display()))?;
        let mut copied: u64 = 0;
        while copied < size {
            let n = r.read(&mut buf).map_err(|e| format!("{}: {e}", from.display()))?;
            if n == 0 {
                break; // source shrank underneath us; verify reports it
            }
            w.write_all(&buf[..n]).map_err(|e| format!("{}: {e}", to.display()))?;
            copied += n as u64;
            done += n as u64;
            on_progress(done, total, rel);
        }
        w.flush().map_err(|e| e.to_string())?;
        w.sync_all().map_err(|e| format!("{}: {e}", to.display()))?;
    }
    Ok(verify_copy(src, dst))
}

#[tauri::command]
pub async fn copy_project(app: AppHandle, job_id: String, src: String, dst: String) -> Result<VerifyReport, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let mut last = Instant::now() - Duration::from_secs(1);
        copy_project_blocking(Path::new(&src), Path::new(&dst), |bytes, total, file| {
            // <= 4 events/s, but always deliver the final one.
            if bytes >= total || last.elapsed() >= Duration::from_millis(250) {
                last = Instant::now();
                let _ = app.emit(
                    "project-copy-progress",
                    serde_json::json!({ "jobId": job_id, "bytes": bytes, "total": total, "file": file }),
                );
            }
        })
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn compare_project(src: String, dst: String) -> Result<DirCompare, String> {
    tauri::async_runtime::spawn_blocking(move || compare_dirs(Path::new(&src), Path::new(&dst)))
        .await
        .map_err(|e| e.to_string())?
}

// ----------------------------------------------------------------- delete

/// The drive root a path lives on: a known root if it contains the path, else
/// `/Volumes/<x>` (mac), the Windows prefix root, or `/`.
fn root_of(path: &Path, roots: &[PathBuf]) -> PathBuf {
    if let Some(r) = roots.iter().filter(|r| path.starts_with(r)).max_by_key(|r| r.components().count()) {
        return r.clone();
    }
    let mut comps = path.components();
    let mut root = PathBuf::new();
    for c in comps.by_ref() {
        match c {
            Component::Prefix(_) | Component::RootDir => root.push(c.as_os_str()),
            _ => {
                if root == Path::new("/Volumes") {
                    root.push(c.as_os_str());
                }
                break;
            }
        }
    }
    root
}

/// Permanently delete a folder. Hard guards: absolute, no `..`, not a symlink,
/// not a drive root, and at least two path components below its drive root
/// (Client/Couple), never the user's home folder.
pub fn delete_dir_guarded(path: &Path, roots: &[PathBuf]) -> Result<(), String> {
    if !path.is_absolute() {
        return Err("refusing to delete a relative path".into());
    }
    if path.components().any(|c| matches!(c, Component::ParentDir | Component::CurDir)) {
        return Err("refusing to delete a path containing . or ..".into());
    }
    let root = root_of(path, roots);
    let below = path.strip_prefix(&root).map(|p| p.components().count()).unwrap_or(0);
    if below < 2 {
        return Err(format!("refusing to delete {} (not at least two folders below a drive root)", path.display()));
    }
    for var in ["HOME", "USERPROFILE"] {
        if let Some(h) = std::env::var_os(var) {
            if !h.is_empty() && Path::new(&h) == path {
                return Err("refusing to delete the home folder".into());
            }
        }
    }
    let meta = std::fs::symlink_metadata(path).map_err(|e| format!("{}: {e}", path.display()))?;
    if meta.file_type().is_symlink() || !meta.is_dir() {
        return Err("refusing to delete: not a real folder".into());
    }
    std::fs::remove_dir_all(path).map_err(|e| format!("{}: {e}", path.display()))
}

#[tauri::command]
pub async fn delete_dir_permanently(path: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let roots: Vec<PathBuf> = external_drives().into_iter().map(|d| PathBuf::from(d.path)).collect();
        delete_dir_guarded(Path::new(&path), &roots)
    })
    .await
    .map_err(|e| e.to_string())?
}

// ----------------------------------------------------- drive folder listing

#[derive(Serialize, Debug, PartialEq)]
pub struct DriveProjectFolder {
    pub client: String,
    pub couple: String,
    pub path: String,
}

fn visible_subdirs(dir: &Path) -> Vec<(String, PathBuf)> {
    let Ok(rd) = std::fs::read_dir(dir) else { return Vec::new() };
    let mut v: Vec<(String, PathBuf)> = rd
        .flatten()
        .filter_map(|e| {
            let name = e.file_name().to_string_lossy().to_string();
            let meta = e.metadata().ok()?;
            let ft = e.file_type().ok()?;
            if !ft.is_dir() || name.starts_with('$') || name == "System Volume Information" || crate::localfs::is_hidden(&name, &meta) {
                return None;
            }
            Some((name, e.path()))
        })
        .collect();
    v.sort_by(|a, b| a.0.to_lowercase().cmp(&b.0.to_lowercase()));
    v
}

pub fn project_folders(drive: &Path) -> Vec<DriveProjectFolder> {
    let mut out = Vec::new();
    for (client, cpath) in visible_subdirs(drive) {
        for (couple, ppath) in visible_subdirs(&cpath) {
            out.push(DriveProjectFolder { client: client.clone(), couple, path: ppath.to_string_lossy().to_string() });
        }
    }
    out
}

#[tauri::command]
pub async fn drive_project_folders(drive_path: String) -> Vec<DriveProjectFolder> {
    tauri::async_runtime::spawn_blocking(move || project_folders(Path::new(&drive_path))).await.unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    fn write(dir: &Path, rel: &str, len: usize) {
        let p = dir.join(rel);
        fs::create_dir_all(p.parent().unwrap()).unwrap();
        fs::write(p, vec![7u8; len]).unwrap();
    }

    #[test]
    fn twin_names_never_cross_match() {
        assert!(drive_matches("Texas 2TB", " texas 2tb "));
        assert!(!drive_matches("Texas 2TB", "Texas 2 2"));
        assert!(!drive_matches("New York 4Tb", "New York"));
    }

    #[test]
    fn compare_classifies() {
        let t = tempfile::tempdir().unwrap();
        let src = t.path().join("src");
        write(&src, "a", 10);
        write(&src, "sub/b", 20);

        let dst = t.path().join("dst");
        assert_eq!(compare_dirs(&src, &dst).unwrap(), DirCompare::Missing);

        write(&dst, "a", 10);
        write(&dst, "sub/b", 20);
        assert_eq!(compare_dirs(&src, &dst).unwrap(), DirCompare::Identical);

        fs::remove_file(dst.join("sub/b")).unwrap();
        assert_eq!(compare_dirs(&src, &dst).unwrap(), DirCompare::Subset { missing_bytes: 20 });

        // interrupted copy: shorter file counts as subset, re-copied in full
        write(&dst, "sub/b", 5);
        assert_eq!(compare_dirs(&src, &dst).unwrap(), DirCompare::Subset { missing_bytes: 20 });

        write(&dst, "sub/b", 20);
        write(&dst, "a", 11);
        assert_eq!(
            compare_dirs(&src, &dst).unwrap(),
            DirCompare::Different { conflicts: vec!["a".into()] }
        );

        write(&dst, "a", 10);
        write(&dst, "extra", 1);
        assert_eq!(
            compare_dirs(&src, &dst).unwrap(),
            DirCompare::Different { conflicts: vec!["extra".into()] }
        );
    }

    #[test]
    fn compare_serializes_to_expected_json() {
        let v = serde_json::to_value(DirCompare::Subset { missing_bytes: 3 }).unwrap();
        assert_eq!(v, serde_json::json!({"kind":"Subset","missingBytes":3}));
        let v = serde_json::to_value(DirCompare::Missing).unwrap();
        assert_eq!(v, serde_json::json!({"kind":"Missing"}));
        let v = serde_json::to_value(VerifyReport { ok: false, missing: vec![], size_mismatch: vec!["b".into()] }).unwrap();
        assert_eq!(v, serde_json::json!({"ok":false,"missing":[],"sizeMismatch":["b"]}));
    }

    #[test]
    fn interrupted_copy_resumes_and_verifies() {
        let t = tempfile::tempdir().unwrap();
        let src = t.path().join("src");
        let dst = t.path().join("dst");
        write(&src, "a", 1 << 20);
        write(&src, "b", 1 << 20);
        write(&dst, "a", 1 << 20);
        write(&dst, "b", 100);
        let a_before = fs::metadata(dst.join("a")).unwrap().modified().unwrap();

        let r = verify_copy(&src, &dst);
        assert!(!r.ok);
        assert_eq!(r.size_mismatch, vec!["b".to_string()]);

        let mut files: Vec<String> = Vec::new();
        let mut last = (0, 0);
        let r = copy_project_blocking(&src, &dst, |b, tot, f| {
            if files.last().map(|x| x != f).unwrap_or(true) {
                files.push(f.to_string());
            }
            last = (b, tot);
        })
        .unwrap();
        assert!(r.ok, "{r:?}");
        assert_eq!(files, vec!["b".to_string()]);
        assert_eq!(last, (1 << 20, 1 << 20));
        assert_eq!(fs::metadata(dst.join("b")).unwrap().len(), 1 << 20);
        assert_eq!(fs::metadata(dst.join("a")).unwrap().modified().unwrap(), a_before);
    }

    #[test]
    fn project_folders_two_levels_skip_hidden() {
        let t = tempfile::tempdir().unwrap();
        let r = t.path();
        write(r, "Anna/Couple One/x", 1);
        write(r, "Anna/.hidden/x", 1);
        write(r, "Ben/Couple Two/x", 1);
        write(r, ".Trashes/old/x", 1);
        write(r, "$RECYCLE.BIN/s/x", 1);
        write(r, "loose-file", 1);
        let got: Vec<(String, String)> = project_folders(r).into_iter().map(|f| (f.client, f.couple)).collect();
        assert_eq!(got, vec![("Anna".into(), "Couple One".into()), ("Ben".into(), "Couple Two".into())]);
    }

    #[test]
    fn delete_refuses_drive_root() {
        let t = tempfile::tempdir().unwrap();
        let root = t.path().to_path_buf();
        let couple = root.join("Client").join("Couple");
        write(&couple, "x", 3);
        write(&root, "Client/keep", 3);

        assert!(delete_dir_guarded(&root, &[root.clone()]).is_err());
        assert!(delete_dir_guarded(&root.join("Client"), &[root.clone()]).is_err());
        assert!(root.join("Client/keep").exists());
        assert!(delete_dir_guarded(&couple.join("..").join(".."), &[root.clone()]).is_err());

        delete_dir_guarded(&couple, &[root.clone()]).unwrap();
        assert!(!couple.exists());
        assert!(root.join("Client/keep").exists(), "sibling untouched");
    }
}
