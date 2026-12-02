//! Local file system browsing for FDM's in-app file picker (save / choose
//! folder / open files) - replaces the native OS dialogs so the picker matches
//! the app. Read-only listing plus "new folder"; nothing here deletes.

use std::path::{Path, PathBuf};
use std::time::UNIX_EPOCH;

use serde::Serialize;
use tauri::{AppHandle, Manager};

#[derive(Serialize)]
pub struct LocalEntry {
    pub name: String,
    pub path: String,
    pub is_dir: bool,
    pub size: u64,
    /// Last modified, ms since epoch (0 = unknown).
    pub modified: u64,
    pub hidden: bool,
}

#[derive(Serialize)]
pub struct LocalListing {
    /// Canonical path of the listed folder ("" = the "This PC" drive list on Windows).
    pub path: String,
    /// Parent folder, None at a root.
    pub parent: Option<String>,
    pub entries: Vec<LocalEntry>,
}

#[derive(Serialize)]
pub struct Place {
    pub id: String,
    pub name: String,
    pub path: String,
}

#[derive(Serialize)]
pub struct Places {
    pub home: String,
    pub places: Vec<Place>,
    /// Mounted volumes (macOS /Volumes) or drive letters (Windows).
    pub volumes: Vec<Place>,
    pub sep: String,
}

pub(crate) fn is_hidden(name: &str, _meta: &std::fs::Metadata) -> bool {
    if name.starts_with('.') {
        return true;
    }
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        const FILE_ATTRIBUTE_HIDDEN: u32 = 0x2;
        const FILE_ATTRIBUTE_SYSTEM: u32 = 0x4;
        if _meta.file_attributes() & (FILE_ATTRIBUTE_HIDDEN | FILE_ATTRIBUTE_SYSTEM) != 0 {
            return true;
        }
    }
    false
}

fn ms(t: std::io::Result<std::time::SystemTime>) -> u64 {
    t.ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

#[cfg(windows)]
fn drives() -> Vec<Place> {
    (b'A'..=b'Z')
        .filter_map(|c| {
            let root = format!("{}:\\", c as char);
            Path::new(&root).exists().then(|| Place { id: format!("drive-{}", c as char), name: format!("{}:", c as char), path: root })
        })
        .collect()
}

fn list_dir(path: &str, show_hidden: bool) -> Result<LocalListing, String> {
    #[cfg(windows)]
    if path.is_empty() {
        // "This PC": the drive letters.
        let entries = drives()
            .into_iter()
            .map(|d| LocalEntry { name: d.name, path: d.path, is_dir: true, size: 0, modified: 0, hidden: false })
            .collect();
        return Ok(LocalListing { path: String::new(), parent: None, entries });
    }
    let dir = PathBuf::from(if path.is_empty() { "/" } else { path });
    let read = std::fs::read_dir(&dir).map_err(|e| format!("{}: {e}", dir.display()))?;
    let mut entries = Vec::new();
    for ent in read.flatten() {
        let name = ent.file_name().to_string_lossy().into_owned();
        // Follow symlinks so a linked folder browses like a folder; skip broken links.
        let Ok(meta) = std::fs::metadata(ent.path()) else { continue };
        let hidden = is_hidden(&name, &meta);
        if hidden && !show_hidden {
            continue;
        }
        entries.push(LocalEntry {
            name,
            path: ent.path().to_string_lossy().into_owned(),
            is_dir: meta.is_dir(),
            size: if meta.is_dir() { 0 } else { meta.len() },
            modified: ms(meta.modified()),
            hidden,
        });
    }
    // On Windows a drive root's parent is the drive list ("").
    let parent = match dir.parent() {
        Some(p) => Some(p.to_string_lossy().into_owned()),
        None => {
            if cfg!(windows) {
                Some(String::new())
            } else {
                None
            }
        }
    };
    Ok(LocalListing { path: dir.to_string_lossy().into_owned(), parent, entries })
}

#[tauri::command]
pub async fn local_list(path: String, show_hidden: bool) -> Result<LocalListing, String> {
    tauri::async_runtime::spawn_blocking(move || list_dir(&path, show_hidden))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
pub fn local_places(app: AppHandle) -> Places {
    let p = app.path();
    let home = p.home_dir().map(|d| d.to_string_lossy().into_owned()).unwrap_or_default();
    let mut places = Vec::new();
    let mut add = |id: &str, name: &str, dir: tauri::Result<PathBuf>| {
        if let Ok(d) = dir {
            if d.exists() {
                places.push(Place { id: id.into(), name: name.into(), path: d.to_string_lossy().into_owned() });
            }
        }
    };
    add("home", "Home", p.home_dir());
    add("desktop", "Desktop", p.desktop_dir());
    add("downloads", "Downloads", p.download_dir());
    add("documents", "Documents", p.document_dir());
    add("videos", if cfg!(target_os = "macos") { "Movies" } else { "Videos" }, p.video_dir());
    add("pictures", "Pictures", p.picture_dir());

    #[cfg(target_os = "macos")]
    let volumes = std::fs::read_dir("/Volumes")
        .map(|rd| {
            rd.flatten()
                .filter(|e| e.path().is_dir())
                .map(|e| {
                    let name = e.file_name().to_string_lossy().into_owned();
                    Place { id: format!("vol-{name}"), name, path: e.path().to_string_lossy().into_owned() }
                })
                .collect()
        })
        .unwrap_or_default();
    #[cfg(windows)]
    let volumes = drives();
    #[cfg(not(any(target_os = "macos", windows)))]
    let volumes = vec![Place { id: "root".into(), name: "Computer".into(), path: "/".into() }];

    Places { home, places, volumes, sep: std::path::MAIN_SEPARATOR.to_string() }
}

/// Create `name` inside `parent`; returns the new folder's path.
#[tauri::command]
pub fn local_mkdir(parent: String, name: String) -> Result<String, String> {
    let name = name.trim();
    if name.is_empty() || name.contains(['/', '\\']) || name == "." || name == ".." {
        return Err("Invalid folder name".into());
    }
    let dir = Path::new(&parent).join(name);
    if dir.exists() {
        return Err("A folder with that name already exists".into());
    }
    std::fs::create_dir(&dir).map_err(|e| e.to_string())?;
    Ok(dir.to_string_lossy().into_owned())
}

/// A local image as a data URL for the picker's details preview. Only common
/// web-decodable formats, and only up to 25 MB (bigger files show the icon).
#[tauri::command]
pub async fn local_image_preview(path: String) -> Result<Option<String>, String> {
    use base64::Engine;
    tauri::async_runtime::spawn_blocking(move || {
        let ext = Path::new(&path).extension().and_then(|e| e.to_str()).unwrap_or("").to_ascii_lowercase();
        let mime = match ext.as_str() {
            "jpg" | "jpeg" => "image/jpeg",
            "png" => "image/png",
            "gif" => "image/gif",
            "webp" => "image/webp",
            "bmp" => "image/bmp",
            "svg" => "image/svg+xml",
            "heic" if cfg!(target_os = "macos") => "image/heic",
            _ => return Ok(None),
        };
        let meta = std::fs::metadata(&path).map_err(|e| e.to_string())?;
        if meta.len() > 25 * 1024 * 1024 {
            return Ok(None);
        }
        let bytes = std::fs::read(&path).map_err(|e| e.to_string())?;
        Ok(Some(format!("data:{mime};base64,{}", base64::engine::general_purpose::STANDARD.encode(bytes))))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[derive(Serialize)]
pub struct FolderSize {
    pub bytes: u64,
    pub files: u64,
    pub folders: u64,
}

fn walk_size(dir: &Path, acc: &mut FolderSize, depth: u32) {
    if depth > 64 {
        return;
    }
    let Ok(rd) = std::fs::read_dir(dir) else { return };
    for ent in rd.flatten() {
        // symlink_metadata: never follow links (no cycles, no double counting).
        let Ok(meta) = ent.path().symlink_metadata() else { continue };
        if meta.is_dir() {
            acc.folders += 1;
            walk_size(&ent.path(), acc, depth + 1);
        } else if meta.is_file() {
            acc.files += 1;
            acc.bytes += meta.len();
        }
    }
}

/// Total size of a folder (recursive): bytes, file and sub-folder counts.
/// A file path just returns its own size.
#[tauri::command]
pub async fn local_folder_size(path: String) -> Result<FolderSize, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let p = PathBuf::from(&path);
        let meta = std::fs::metadata(&p).map_err(|e| e.to_string())?;
        let mut acc = FolderSize { bytes: 0, files: 0, folders: 0 };
        if meta.is_dir() {
            walk_size(&p, &mut acc, 0);
        } else {
            acc.bytes = meta.len();
            acc.files = 1;
        }
        Ok(acc)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn lists_and_hides_dotfiles() {
        let tmp = std::env::temp_dir().join(format!("fdm-localfs-{}", std::process::id()));
        std::fs::create_dir_all(tmp.join("sub")).unwrap();
        std::fs::write(tmp.join("a.txt"), b"hello").unwrap();
        std::fs::write(tmp.join(".secret"), b"x").unwrap();
        let l = list_dir(tmp.to_str().unwrap(), false).unwrap();
        let names: Vec<_> = l.entries.iter().map(|e| e.name.as_str()).collect();
        assert!(names.contains(&"a.txt") && names.contains(&"sub"));
        assert!(!names.contains(&".secret"));
        assert_eq!(l.entries.iter().find(|e| e.name == "a.txt").unwrap().size, 5);
        assert!(l.entries.iter().find(|e| e.name == "sub").unwrap().is_dir);
        let all = list_dir(tmp.to_str().unwrap(), true).unwrap();
        assert!(all.entries.iter().any(|e| e.name == ".secret" && e.hidden));
        assert!(l.parent.is_some());
        std::fs::remove_dir_all(&tmp).ok();
    }

    #[test]
    fn folder_size_is_recursive() {
        let tmp = std::env::temp_dir().join(format!("fdm-size-{}", std::process::id()));
        std::fs::create_dir_all(tmp.join("a/b")).unwrap();
        std::fs::write(tmp.join("x.bin"), vec![0u8; 100]).unwrap();
        std::fs::write(tmp.join("a/b/y.bin"), vec![0u8; 50]).unwrap();
        let mut acc = FolderSize { bytes: 0, files: 0, folders: 0 };
        walk_size(&tmp, &mut acc, 0);
        assert_eq!((acc.bytes, acc.files, acc.folders), (150, 2, 2));
        std::fs::remove_dir_all(&tmp).ok();
    }

    #[test]
    fn mkdir_rejects_bad_names() {
        assert!(local_mkdir("/tmp".into(), "a/b".into()).is_err());
        assert!(local_mkdir("/tmp".into(), "  ".into()).is_err());
        assert!(local_mkdir("/tmp".into(), "..".into()).is_err());
    }
}
