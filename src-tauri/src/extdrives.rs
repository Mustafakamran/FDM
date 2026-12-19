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
    /// Nothing at the destination yet; `src_bytes` is what a copy would need.
    Missing { src_bytes: u64 },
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
    /// Source entries that were not copied (symlinks); never silently dropped.
    pub skipped: Vec<String>,
    /// Set when the source or destination could not be read.
    pub error: Option<String>,
}

const CHUNK: usize = 8 * 1024 * 1024;
/// Files that are OS litter, not project content.
const IGNORED: &[&str] = &[".DS_Store", "Thumbs.db", "desktop.ini"];

/// OS litter: Finder/Explorer metadata and macOS AppleDouble (`._*`) files.
fn is_ignored(name: &str) -> bool {
    IGNORED.contains(&name) || name.starts_with("._")
}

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
        let _ = removable;
        let sys =std::env::var("SystemDrive").unwrap_or_else(|_| "C:".into()).to_uppercase();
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

pub(crate) fn external_drives() -> Vec<ExtDrive> {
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

/// Regular files under `root` as (relative path with '/', size), plus the
/// relative paths of symlinks (which are never followed or copied). OS litter
/// is ignored.
fn walk_files(root: &Path) -> Result<(BTreeMap<String, u64>, Vec<String>), String> {
    let mut out = BTreeMap::new();
    let mut skipped = Vec::new();
    let mut stack = vec![root.to_path_buf()];
    let rel_of = |path: &Path| -> Result<String, String> {
        Ok(path
            .strip_prefix(root)
            .map_err(|e| e.to_string())?
            .components()
            .map(|c| c.as_os_str().to_string_lossy().to_string())
            .collect::<Vec<_>>()
            .join("/"))
    };
    while let Some(dir) = stack.pop() {
        let rd = std::fs::read_dir(&dir).map_err(|e| format!("{}: {e}", dir.display()))?;
        for ent in rd {
            let ent = ent.map_err(|e| e.to_string())?;
            let ft = ent.file_type().map_err(|e| e.to_string())?;
            let path = ent.path();
            if ft.is_symlink() {
                skipped.push(rel_of(&path)?);
            } else if ft.is_dir() {
                stack.push(path);
            } else if ft.is_file() {
                if is_ignored(ent.file_name().to_string_lossy().as_ref()) {
                    continue;
                }
                let size = ent.metadata().map_err(|e| e.to_string())?.len();
                out.insert(rel_of(&path)?, size);
            }
        }
    }
    skipped.sort();
    Ok((out, skipped))
}

pub fn compare_dirs(src: &Path, dst: &Path) -> Result<DirCompare, String> {
    if !src.is_dir() {
        return Err(format!("source folder not found: {}", src.display()));
    }
    let s = walk_files(src)?.0;
    if !dst.exists() {
        return Ok(DirCompare::Missing { src_bytes: s.values().sum() });
    }
    let d = walk_files(dst)?.0;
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
    let fail = |error: String| VerifyReport { ok: false, missing: vec![], size_mismatch: vec![], skipped: vec![], error: Some(error) };
    if !src.is_dir() {
        return fail(format!("source folder not found: {}", src.display()));
    }
    let (s, skipped) = match walk_files(src) {
        Ok(v) => v,
        Err(e) => return fail(format!("cannot read source: {e}")),
    };
    if s.is_empty() && skipped.is_empty() {
        return fail("source folder contains no files".into());
    }
    let d = if dst.exists() {
        match walk_files(dst) {
            Ok(v) => v.0,
            Err(e) => return fail(format!("cannot read destination: {e}")),
        }
    } else {
        BTreeMap::new()
    };
    let mut missing = Vec::new();
    let mut size_mismatch = Vec::new();
    for (rel, ssize) in &s {
        match d.get(rel) {
            None => missing.push(rel.clone()),
            Some(dsize) if dsize != ssize => size_mismatch.push(rel.clone()),
            _ => {}
        }
    }
    let ok = missing.is_empty() && size_mismatch.is_empty() && skipped.is_empty();
    let error = (!skipped.is_empty()).then(|| format!("{} symlink(s) in the source were not copied", skipped.len()));
    VerifyReport { ok, missing, size_mismatch, skipped, error }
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
    let s = walk_files(src)?.0;
    let d = if dst.exists() { walk_files(dst)?.0 } else { BTreeMap::new() };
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
        let mut r = std::io::Read::take(std::fs::File::open(&from).map_err(|e| format!("{}: {e}", from.display()))?, size);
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
        let mut last = Instant::now().checked_sub(Duration::from_secs(1)).unwrap_or_else(Instant::now);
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

fn normal_depth(p: &Path) -> usize {
    p.components().filter(|c| matches!(c, Component::Normal(_))).count()
}

/// Permanently delete `<allowed_root>/<Client>/<Couple>`. Fails closed:
/// - `allowed_root` must be a currently listed external drive root, or a real
///   directory at least 3 folders deep that is not the home folder;
/// - `path` must be strictly inside it, at least 2 folders below, contain no
///   `..`, and no component of it below the root may be a symlink (the
///   canonical path must equal the lexical join).
pub fn delete_dir_guarded(path: &Path, allowed_root: &Path, listed_roots: &[PathBuf]) -> Result<(), String> {
    if !path.is_absolute() || !allowed_root.is_absolute() {
        return Err("refusing to delete: paths must be absolute".into());
    }
    if path.components().any(|c| matches!(c, Component::ParentDir | Component::CurDir)) {
        return Err("refusing to delete a path containing . or ..".into());
    }
    let root = std::fs::canonicalize(allowed_root).map_err(|e| format!("{}: {e}", allowed_root.display()))?;
    let is_listed = listed_roots.iter().any(|r| std::fs::canonicalize(r).map(|c| c == root).unwrap_or(false));
    if !is_listed {
        if normal_depth(&root) < 3 {
            return Err(format!("refusing: {} is too shallow to be a project root", root.display()));
        }
        for var in ["HOME", "USERPROFILE"] {
            if let Some(h) = std::env::var_os(var).filter(|h| !h.is_empty()) {
                if std::fs::canonicalize(&h).map(|c| c == root).unwrap_or(false) {
                    return Err("refusing: the home folder is not a project root".into());
                }
            }
        }
    }
    let canon = std::fs::canonicalize(path).map_err(|e| format!("{}: {e}", path.display()))?;
    let rel = canon.strip_prefix(&root).map_err(|_| "refusing: path is outside the allowed root".to_string())?;
    if rel.components().count() < 2 {
        return Err("refusing: path must be at least two folders below the root (Client/Couple)".into());
    }
    let lexical_rel = path
        .strip_prefix(allowed_root)
        .map_err(|_| "refusing: path is outside the allowed root".to_string())?;
    if root.join(lexical_rel) != canon {
        return Err("refusing: path goes through a symlink".into());
    }
    let meta = std::fs::symlink_metadata(&canon).map_err(|e| format!("{}: {e}", canon.display()))?;
    if !meta.is_dir() {
        return Err("refusing: not a folder".into());
    }
    std::fs::remove_dir_all(&canon).map_err(|e| format!("{}: {e}", canon.display()))
}

#[tauri::command]
pub async fn delete_dir_permanently(path: String, allowed_root: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let roots: Vec<PathBuf> = external_drives().into_iter().map(|d| PathBuf::from(d.path)).collect();
        delete_dir_guarded(Path::new(&path), Path::new(&allowed_root), &roots)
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

#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ChildEntry {
    pub name: String,
    pub path: String,
    pub is_dir: bool,
}

#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct TopEntry {
    pub name: String,
    pub path: String,
    pub is_dir: bool,
    /// Sub-directories only (one level); empty for files.
    pub children: Vec<ChildEntry>,
}

/// A drive's top level (files and folders, hidden entries skipped, symlinks not followed) with one
/// level of sub-folders: enough to group the drive by client and spot apps/installers. No sizes.
pub fn drive_tree_of(drive: &Path) -> Vec<TopEntry> {
    let Ok(rd) = std::fs::read_dir(drive) else { return Vec::new() };
    let mut out: Vec<TopEntry> = rd
        .flatten()
        .filter_map(|e| {
            let name = e.file_name().to_string_lossy().to_string();
            let meta = e.metadata().ok()?;
            let ft = e.file_type().ok()?;
            if ft.is_symlink() || name.starts_with('$') || name == "System Volume Information" || crate::localfs::is_hidden(&name, &meta) {
                return None;
            }
            let path = e.path();
            let children = if ft.is_dir() {
                visible_subdirs(&path)
                    .into_iter()
                    .map(|(n, p)| ChildEntry { name: n, path: p.to_string_lossy().to_string(), is_dir: true })
                    .collect()
            } else {
                Vec::new()
            };
            Some(TopEntry { name, path: path.to_string_lossy().to_string(), is_dir: ft.is_dir(), children })
        })
        .collect();
    out.sort_by(|a, b| a.name.to_lowercase().cmp(&b.name.to_lowercase()));
    out
}

#[tauri::command]
pub async fn drive_tree(drive_path: String) -> Vec<TopEntry> {
    tauri::async_runtime::spawn_blocking(move || drive_tree_of(Path::new(&drive_path))).await.unwrap_or_default()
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
        assert_eq!(compare_dirs(&src, &dst).unwrap(), DirCompare::Missing { src_bytes: 30 });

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
        let v = serde_json::to_value(DirCompare::Missing { src_bytes: 9 }).unwrap();
        assert_eq!(v, serde_json::json!({"kind":"Missing","srcBytes":9}));
        let v = serde_json::to_value(VerifyReport { ok: false, missing: vec![], size_mismatch: vec!["b".into()], skipped: vec![], error: None }).unwrap();
        assert_eq!(v, serde_json::json!({"ok":false,"missing":[],"sizeMismatch":["b"],"skipped":[],"error":null}));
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
    fn appledouble_files_are_ignored_in_compare_copy_and_verify() {
        let t = tempfile::tempdir().unwrap();
        let src = t.path().join("src");
        let dst = t.path().join("dst");
        write(&src, "a.mov", 10);
        write(&src, "._a.mov", 4);
        write(&src, "sub/._b", 4);
        assert_eq!(compare_dirs(&src, &dst).unwrap(), DirCompare::Missing { src_bytes: 10 });
        // AppleDouble litter at the destination is not a conflict.
        write(&dst, "a.mov", 10);
        write(&dst, "._a.mov", 99);
        write(&dst, "._extra", 1);
        assert_eq!(compare_dirs(&src, &dst).unwrap(), DirCompare::Identical);
        assert!(verify_copy(&src, &dst).ok);
        let dst2 = t.path().join("dst2");
        let r = copy_project_blocking(&src, &dst2, |_, _, _| {}).unwrap();
        assert!(r.ok, "{r:?}");
        assert!(dst2.join("a.mov").exists());
        assert!(!dst2.join("._a.mov").exists());
        assert!(!dst2.join("sub").join("._b").exists());
    }

    #[test]
    fn drive_tree_top_level_with_one_level_of_dirs() {
        let t = tempfile::tempdir().unwrap();
        let r = t.path();
        write(r, "Alder media/14. A/x", 1);
        write(r, "Alder media/Reference/x", 1);
        write(r, "Alder media/notes.txt", 1);
        write(r, "Adobe.app/Contents/x", 1);
        write(r, ".Trashes/old/x", 1);
        write(r, "file.txt", 1);
        let tree = drive_tree_of(r);
        let names: Vec<&str> = tree.iter().map(|e| e.name.as_str()).collect();
        assert_eq!(names, ["Adobe.app", "Alder media", "file.txt"]);
        let lumen = &tree[1];
        assert!(lumen.is_dir);
        let kids: Vec<&str> = lumen.children.iter().map(|c| c.name.as_str()).collect();
        assert_eq!(kids, ["14. A", "Reference"]);
        assert!(lumen.children[0].path.ends_with("Alder media/14. A"));
        assert!(!tree[2].is_dir && tree[2].children.is_empty());
        let v = serde_json::to_value(&tree[1]).unwrap();
        assert_eq!(v["isDir"], true);
    }

    #[test]
    fn project_folders_two_levels_skip_hidden() {
        let t = tempfile::tempdir().unwrap();
        let r = t.path();
        write(r, "Anna/Couple One/x", 1);
        write(r, "Anna/.hidden/x", 1);
        write(r, "Fenn/Couple Two/x", 1);
        write(r, ".Trashes/old/x", 1);
        write(r, "$RECYCLE.BIN/s/x", 1);
        write(r, "loose-file", 1);
        let got: Vec<(String, String)> = project_folders(r).into_iter().map(|f| (f.client, f.couple)).collect();
        assert_eq!(got, vec![("Anna".into(), "Couple One".into()), ("Fenn".into(), "Couple Two".into())]);
    }

    #[test]
    fn verify_fails_on_unreadable_empty_or_symlinked_source() {
        let t = tempfile::tempdir().unwrap();
        let dst = t.path().join("dst");
        write(&dst, "a", 1);

        // missing source
        let r = verify_copy(&t.path().join("nope"), &dst);
        assert!(!r.ok && r.error.is_some());
        // empty source
        let empty = t.path().join("empty");
        fs::create_dir_all(&empty).unwrap();
        let r = verify_copy(&empty, &dst);
        assert!(!r.ok && r.error.is_some());

        // symlink in source: reported, not ok, even though every real file matches
        let src = t.path().join("src");
        write(&src, "a", 1);
        #[cfg(unix)]
        {
            std::os::unix::fs::symlink(src.join("a"), src.join("link")).unwrap();
            let r = verify_copy(&src, &dst);
            assert!(!r.ok);
            assert_eq!(r.skipped, vec!["link".to_string()]);
            assert!(r.missing.is_empty() && r.size_mismatch.is_empty());
        }
    }

    /// <tmp>/a/b/drive is always >= 3 folders deep, on any OS temp layout.
    fn deep_root(t: &Path) -> PathBuf {
        let root = t.join("a").join("b").join("drive");
        fs::create_dir_all(&root).unwrap();
        root
    }

    #[test]
    fn delete_guard_fails_closed() {
        let t = tempfile::tempdir().unwrap();
        let root = deep_root(t.path());
        let couple = root.join("Client").join("Couple");
        write(&couple, "x", 3);
        write(&root, "Client/keep", 3);
        let no_roots: Vec<PathBuf> = vec![];

        // allowed_root too shallow / home
        assert!(delete_dir_guarded(&couple, Path::new("/"), &no_roots).is_err());
        if let Some(h) = std::env::var_os("HOME") {
            let h = PathBuf::from(h);
            assert!(delete_dir_guarded(&h.join("Documents").join("x"), &h, &no_roots).is_err());
        }
        // path == root, one level below
        assert!(delete_dir_guarded(&root, &root, &no_roots).is_err());
        assert!(delete_dir_guarded(&root.join("Client"), &root, &no_roots).is_err());
        // .. escape
        assert!(delete_dir_guarded(&couple.join("..").join(".."), &root, &no_roots).is_err());
        assert!(delete_dir_guarded(&root.join("Client").join("..").join("..").join("..").join("x"), &root, &no_roots).is_err());
        // outside allowed root
        let other = t.path().join("other").join("Client").join("Couple");
        write(&other, "x", 1);
        assert!(delete_dir_guarded(&other, &root, &no_roots).is_err());
        assert!(other.exists() && root.join("Client/keep").exists() && couple.exists());

        delete_dir_guarded(&couple, &root, &no_roots).unwrap();
        assert!(!couple.exists());
        assert!(root.join("Client/keep").exists(), "sibling untouched");
    }

    #[cfg(unix)]
    #[test]
    fn delete_guard_refuses_symlinked_intermediate() {
        let t = tempfile::tempdir().unwrap();
        let root = deep_root(t.path());
        let real = t.path().join("elsewhere");
        write(&real, "Couple/x", 1);
        fs::create_dir_all(root.join("Client")).unwrap();
        // Client -> elsewhere (intermediate), and Couple itself a symlink
        std::os::unix::fs::symlink(&real, root.join("Client").join("Linked")).unwrap();
        std::os::unix::fs::symlink(&real, root.join("Via")).unwrap();
        let no_roots: Vec<PathBuf> = vec![];
        assert!(delete_dir_guarded(&root.join("Via").join("Couple"), &root, &no_roots).is_err());
        assert!(delete_dir_guarded(&root.join("Client").join("Linked"), &root, &no_roots).is_err());
        assert!(real.join("Couple/x").exists());
        // symlink that stays inside the root: canonical is in-root but != lexical
        write(&root, "Real/Couple/x", 1);
        std::os::unix::fs::symlink(root.join("Real"), root.join("Via2")).unwrap();
        assert!(delete_dir_guarded(&root.join("Via2").join("Couple"), &root, &no_roots).is_err());
        assert!(root.join("Real/Couple/x").exists());
    }

    #[test]
    fn delete_guard_accepts_listed_drive_root_even_if_shallow_rule_would_not() {
        // a listed root is trusted regardless of depth; still needs Client/Couple below it
        let t = tempfile::tempdir().unwrap();
        let root = deep_root(t.path());
        let couple = root.join("C").join("P");
        write(&couple, "x", 1);
        delete_dir_guarded(&couple, &root, &[root.clone()]).unwrap();
        assert!(!couple.exists());
    }
}
