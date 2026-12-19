//! What the Drives page can do to files on an external drive: rename, new folder, duplicate, compress,
//! move to the Trash, open, share, copy. Everything is limited to what is inside a connected external
//! drive, nothing overwrites anything, and nothing here deletes for good (see `delete_dir_guarded`).

use serde::Serialize;
use std::path::{Path, PathBuf};
use std::process::Command;
use tauri::AppHandle;

fn roots() -> Vec<PathBuf> {
    crate::extdrives::external_drives().into_iter().map(|d| PathBuf::from(d.path)).collect()
}

/// `path`, if it's something inside one of `roots` (never a drive itself). Its folder is resolved, so a
/// link can't lead out; the thing itself isn't, so acting on a link acts on the link.
fn inside(path: &str, roots: &[PathBuf]) -> Result<PathBuf, String> {
    let p = Path::new(path);
    let (Some(dir), Some(name)) = (p.parent(), p.file_name()) else {
        return Err("That isn't a file or folder on a connected drive.".into());
    };
    let dir = std::fs::canonicalize(dir).map_err(|_| "It isn't there any more. It may have been moved, or the drive disconnected.".to_string())?;
    let on_drive = roots.iter().filter_map(|r| std::fs::canonicalize(r).ok()).any(|r| dir.starts_with(&r));
    if !p.is_absolute() || !on_drive {
        return Err("That isn't a file or folder on a connected drive.".into());
    }
    let full = dir.join(name);
    if full.symlink_metadata().is_err() {
        return Err("It isn't there any more. It may have been moved, or the drive disconnected.".into());
    }
    Ok(full)
}

fn name_ok(raw: &str) -> Result<&str, String> {
    let name = raw.trim();
    let bad = if cfg!(windows) { &['/', '\\', ':', '*', '?', '"', '<', '>', '|'][..] } else { &['/', ':'][..] };
    if name.is_empty() {
        return Err("Enter a name.".into());
    }
    if name == "." || name == ".." || name.len() > 255 || name.contains(bad) || name.contains('\0') {
        return Err("That name can't be used.".into());
    }
    if cfg!(windows) && crate::transfer::sanitize_component(name) != name {
        return Err("Windows doesn't allow that name.".into());
    }
    Ok(name)
}

fn plain(e: std::io::Error) -> String {
    use std::io::ErrorKind as K;
    match e.kind() {
        K::PermissionDenied => "This drive doesn't allow that. It may be read-only, or the file is in use.".into(),
        K::ReadOnlyFilesystem => "This drive is read-only on this computer.".into(),
        K::StorageFull => "There isn't enough space on this drive.".into(),
        K::AlreadyExists => "Something with that name is already here.".into(),
        K::NotFound => "It isn't there any more. It may have been moved, or the drive disconnected.".into(),
        _ => e.to_string(),
    }
}

fn rename_in(path: &str, name: &str, roots: &[PathBuf]) -> Result<String, String> {
    let from = inside(path, roots)?;
    let to = from.with_file_name(name_ok(name)?);
    // The same file under another case ("film" → "Film") is there already, and fine.
    let same = from.file_name().map(|n| n.to_string_lossy().to_lowercase()) == to.file_name().map(|n| n.to_string_lossy().to_lowercase());
    if !same && to.symlink_metadata().is_ok() {
        return Err("Something with that name is already here.".into());
    }
    std::fs::rename(&from, &to).map_err(plain)?;
    Ok(to.to_string_lossy().into_owned())
}

/// "Film.mov" → "Film copy.mov", "Film copy 2.mov"…; folders and dotted names keep their dots.
fn copy_name(p: &Path) -> PathBuf {
    let is_dir = p.is_dir();
    let stem = if is_dir { p.file_name() } else { p.file_stem() }.unwrap_or_default().to_string_lossy().into_owned();
    let ext = if is_dir { None } else { p.extension().map(|e| format!(".{}", e.to_string_lossy())) }.unwrap_or_default();
    (1..)
        .map(|n| p.with_file_name(if n == 1 { format!("{stem} copy{ext}") } else { format!("{stem} copy {n}{ext}") }))
        .find(|c| c.symlink_metadata().is_err())
        .expect("a free name")
}

fn copy_all(from: &Path, to: &Path) -> std::io::Result<()> {
    let meta = from.symlink_metadata()?;
    if meta.file_type().is_symlink() {
        #[cfg(unix)]
        std::os::unix::fs::symlink(std::fs::read_link(from)?, to)?;
        return Ok(());
    }
    if meta.is_dir() {
        std::fs::create_dir(to)?;
        for e in std::fs::read_dir(from)? {
            let e = e?;
            copy_all(&e.path(), &to.join(e.file_name()))?;
        }
        return Ok(());
    }
    std::fs::copy(from, to).map(|_| ())
}

fn size_of(p: &Path) -> u64 {
    let Ok(m) = p.symlink_metadata() else { return 0 };
    if m.is_dir() {
        std::fs::read_dir(p).into_iter().flatten().flatten().map(|e| size_of(&e.path())).sum()
    } else {
        m.len()
    }
}

fn discard(p: &Path) {
    let _ = if p.is_dir() { std::fs::remove_dir_all(p) } else { std::fs::remove_file(p) };
}

fn duplicate_in(path: &str, roots: &[PathBuf], free: Option<u64>) -> Result<String, String> {
    let from = inside(path, roots)?;
    if free.is_some_and(|f| size_of(&from) > f) {
        return Err("There isn't enough space on this drive for a copy.".into());
    }
    let to = copy_name(&from);
    if let Err(e) = copy_all(&from, &to) {
        discard(&to); // only the half-made copy
        return Err(plain(e));
    }
    Ok(to.to_string_lossy().into_owned())
}

/// Space left on the drive `path` is on.
fn free_at(path: &str) -> Option<u64> {
    let p = std::fs::canonicalize(Path::new(path).parent()?).ok()?;
    crate::extdrives::external_drives().into_iter().filter(|d| p.starts_with(&d.path)).max_by_key(|d| d.path.len()).map(|d| d.free)
}

async fn off_thread<T: Send + 'static>(f: impl FnOnce() -> Result<T, String> + Send + 'static) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(f).await.map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn file_rename(path: String, name: String) -> Result<String, String> {
    off_thread(move || rename_in(&path, &name, &roots())).await
}

#[tauri::command]
pub async fn file_new_folder(parent: String, name: String) -> Result<String, String> {
    off_thread(move || {
        let dir = std::fs::canonicalize(&parent).map_err(plain)?;
        if !roots().iter().filter_map(|r| std::fs::canonicalize(r).ok()).any(|r| dir.starts_with(&r)) {
            return Err("That isn't a folder on a connected drive.".into());
        }
        let to = Path::new(&parent).join(name_ok(&name)?);
        std::fs::create_dir(&to).map_err(plain)?;
        Ok(to.to_string_lossy().into_owned())
    })
    .await
}

#[tauri::command]
pub async fn file_duplicate(path: String) -> Result<String, String> {
    off_thread(move || duplicate_in(&path, &roots(), free_at(&path))).await
}

/// Into a zip beside it, with the system's own tool.
#[tauri::command]
pub async fn file_compress(path: String) -> Result<String, String> {
    off_thread(move || {
        let from = inside(&path, &roots())?;
        if free_at(&path).is_some_and(|f| size_of(&from) > f) {
            return Err("There isn't enough space on this drive for the zip.".into());
        }
        let name = from.file_name().unwrap_or_default().to_string_lossy().into_owned();
        let to = (1..)
            .map(|n| from.with_file_name(if n == 1 { format!("{name}.zip") } else { format!("{name} {n}.zip") }))
            .find(|c| c.symlink_metadata().is_err())
            .expect("a free name");
        let out = if cfg!(windows) {
            crate::transfer::no_window_command("tar.exe").args(["-a", "-c", "-f"]).arg(&to).arg("-C").arg(from.parent().unwrap_or(&from)).arg(&name).output()
        } else {
            Command::new("/usr/bin/ditto").args(["-c", "-k", "--sequesterRsrc", "--keepParent"]).arg(&from).arg(&to).output()
        }
        .map_err(plain)?;
        if !out.status.success() {
            discard(&to);
            let why = String::from_utf8_lossy(&out.stderr);
            return Err(if why.contains("No space") { "There isn't enough space on this drive for the zip.".into() } else { "It couldn't be compressed.".to_string() });
        }
        Ok(to.to_string_lossy().into_owned())
    })
    .await
}

#[derive(Serialize, Default)]
pub struct Trashed {
    pub done: Vec<String>,
    /// The first thing that went wrong.
    pub error: Option<String>,
}

/// Into the Trash / Recycle Bin, one by one: what worked stays done.
#[tauri::command]
pub async fn file_trash(paths: Vec<String>) -> Result<Trashed, String> {
    off_thread(move || {
        let roots = roots();
        #[allow(unused_mut)]
        let mut bin = trash::TrashContext::default();
        // Not through Finder: that would need a permission of its own, and make a sound for each.
        #[cfg(target_os = "macos")]
        {
            use trash::macos::{DeleteMethod, TrashContextExtMacos};
            bin.set_delete_method(DeleteMethod::NsFileManager);
        }
        let mut out = Trashed::default();
        for path in paths {
            match inside(&path, &roots).and_then(|p| bin.delete(&p).map_err(|e| format!("It couldn't be moved to the {}: {e}", if cfg!(windows) { "Recycle Bin" } else { "Trash" }))) {
                Ok(()) => out.done.push(path),
                Err(e) => {
                    out.error.get_or_insert(e);
                }
            }
        }
        Ok(out)
    })
    .await
}

/// With the app that's usual for it, or with `app` (a path from `file_apps`).
#[tauri::command]
pub async fn file_open(path: String, app: Option<String>) -> Result<(), String> {
    off_thread(move || {
        let p = inside(&path, &roots())?;
        #[cfg(target_os = "macos")]
        {
            let mut c = Command::new("/usr/bin/open");
            if let Some(a) = app {
                c.arg("-a").arg(a);
            }
            let out = c.arg(&p).output().map_err(plain)?;
            if !out.status.success() {
                return Err("No app on this computer opens this kind of file.".into());
            }
        }
        #[cfg(not(target_os = "macos"))]
        {
            let _ = app;
            crate::transfer::no_window_command("explorer.exe").arg(&p).spawn().map_err(plain)?;
        }
        Ok(())
    })
    .await
}

/// macOS's Quick Look, in its own window.
#[tauri::command]
pub async fn file_quick_look(path: String) -> Result<(), String> {
    off_thread(move || {
        let p = inside(&path, &roots())?;
        if !cfg!(target_os = "macos") {
            return Err("Quick Look is part of macOS.".into());
        }
        static OPEN: std::sync::Mutex<Option<std::process::Child>> = std::sync::Mutex::new(None);
        let mut open = OPEN.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(mut old) = open.take() {
            let _ = old.kill();
            let _ = old.wait();
        }
        use std::process::Stdio;
        *open = Some(Command::new("/usr/bin/qlmanage").arg("-p").arg(&p).stdout(Stdio::null()).stderr(Stdio::null()).spawn().map_err(plain)?);
        Ok(())
    })
    .await
}

#[derive(Serialize)]
pub struct OpenApp {
    pub name: String,
    pub path: String,
}

/// The apps that open this file, the usual one first (macOS).
#[tauri::command]
pub async fn file_apps(path: String) -> Result<Vec<OpenApp>, String> {
    off_thread(move || {
        let p = inside(&path, &roots())?;
        #[cfg(target_os = "macos")]
        return Ok(mac::apps(&p));
        #[cfg(not(target_os = "macos"))]
        {
            let _ = p;
            Ok(Vec::new())
        }
    })
    .await
}

/// The files themselves on the clipboard, to paste in Finder, a chat or an email.
#[tauri::command]
pub async fn file_copy(app: AppHandle, paths: Vec<String>) -> Result<(), String> {
    let files = off_thread(move || {
        let roots = roots();
        paths.iter().map(|p| inside(p, &roots)).collect::<Result<Vec<_>, _>>()
    })
    .await?;
    #[cfg(target_os = "macos")]
    return app.run_on_main_thread(move || mac::copy(&files)).map_err(|e| e.to_string());
    #[cfg(not(target_os = "macos"))]
    {
        let _ = app;
        off_thread(move || {
            let list = files.iter().map(|f| format!("'{}'", f.to_string_lossy().trim_start_matches(r"\\?\").replace('\'', "''"))).collect::<Vec<_>>().join(",");
            let ok = crate::transfer::no_window_command("powershell").args(["-NoProfile", "-Command", &format!("Set-Clipboard -LiteralPath {list}")]).status().map_err(plain)?.success();
            if ok { Ok(()) } else { Err("The files couldn't be copied.".into()) }
        })
        .await
    }
}

#[derive(Serialize)]
pub struct ShareTarget {
    pub name: String,
    /// Its icon, as a data URL.
    pub icon: Option<String>,
}

/// Where these can be shared to on this Mac: AirDrop, Mail, Messages, and what apps add.
#[tauri::command]
pub async fn file_share_targets(app: AppHandle, paths: Vec<String>) -> Result<Vec<ShareTarget>, String> {
    let files = off_thread(move || {
        let roots = roots();
        paths.iter().map(|p| inside(p, &roots)).collect::<Result<Vec<_>, _>>()
    })
    .await?;
    #[cfg(target_os = "macos")]
    {
        let (tx, rx) = std::sync::mpsc::channel();
        app.run_on_main_thread(move || {
            let _ = tx.send(mac::targets(&files));
        })
        .map_err(|e| e.to_string())?;
        return off_thread(move || rx.recv_timeout(std::time::Duration::from_secs(10)).map_err(|_| "The share list didn't arrive.".to_string())).await;
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (app, files);
        Ok(Vec::new())
    }
}

/// Share to one of `file_share_targets`, by its name: that app takes over from there.
#[tauri::command]
pub async fn file_share_to(app: AppHandle, paths: Vec<String>, target: String) -> Result<(), String> {
    let files = off_thread(move || {
        let roots = roots();
        paths.iter().map(|p| inside(p, &roots)).collect::<Result<Vec<_>, _>>()
    })
    .await?;
    #[cfg(target_os = "macos")]
    return app.run_on_main_thread(move || mac::share_to(&files, &target)).map_err(|e| e.to_string());
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (app, files, target);
        Err("Sharing from here is part of macOS.".into())
    }
}

/// The system's own Share menu, at (x, y) in the window (macOS).
#[tauri::command]
pub async fn file_share(window: tauri::WebviewWindow, paths: Vec<String>, x: f64, y: f64) -> Result<(), String> {
    let files = off_thread(move || {
        let roots = roots();
        paths.iter().map(|p| inside(p, &roots)).collect::<Result<Vec<_>, _>>()
    })
    .await?;
    #[cfg(target_os = "macos")]
    {
        let w = window.clone();
        return window.run_on_main_thread(move || mac::share(&w, &files, x, y)).map_err(|e| e.to_string());
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (window, files, x, y);
        Err("Sharing from here is part of macOS.".into())
    }
}

#[cfg(target_os = "macos")]
mod mac {
    use super::OpenApp;
    use objc2::rc::{autoreleasepool, Retained};
    use objc2::runtime::AnyObject;
    use objc2::{class, msg_send};
    use objc2_foundation::{NSArray, NSPoint, NSRect, NSSize, NSString, NSURL};
    use std::path::{Path, PathBuf};

    fn urls(files: &[PathBuf]) -> Retained<NSArray<NSURL>> {
        let v: Vec<_> = files.iter().map(|f| NSURL::fileURLWithPath(&NSString::from_str(&f.to_string_lossy()))).collect();
        NSArray::from_retained_slice(&v)
    }

    pub fn apps(p: &Path) -> Vec<OpenApp> {
        autoreleasepool(|_| {
            let url = NSURL::fileURLWithPath(&NSString::from_str(&p.to_string_lossy()));
            // SAFETY: documented NSWorkspace calls (macOS 12+), usable from any thread; results may be nil.
            let (usual, all): (Option<Retained<NSURL>>, Option<Retained<NSArray<NSURL>>>) = unsafe {
                let ws: Retained<AnyObject> = msg_send![class!(NSWorkspace), sharedWorkspace];
                (msg_send![&*ws, URLForApplicationToOpenURL: &*url], msg_send![&*ws, URLsForApplicationsToOpenURL: &*url])
            };
            let mut out: Vec<OpenApp> = Vec::new();
            for u in usual.into_iter().chain(all.into_iter().flat_map(|a| a.to_vec())) {
                let Some(path) = u.path().map(|s| s.to_string()) else { continue };
                let name = Path::new(&path).file_stem().unwrap_or_default().to_string_lossy().into_owned();
                if !name.is_empty() && !out.iter().any(|a| a.name == name) {
                    out.push(OpenApp { name, path });
                }
            }
            out.truncate(14);
            out
        })
    }

    pub fn copy(files: &[PathBuf]) {
        let list = urls(files);
        // SAFETY: on the main thread; NSURL is a pasteboard writer.
        unsafe {
            let board: Retained<AnyObject> = msg_send![class!(NSPasteboard), generalPasteboard];
            let _: isize = msg_send![&*board, clearContents];
            let _: bool = msg_send![&*board, writeObjects: &*list];
        }
    }

    /// The sharing services for these files, in macOS's order.
    ///
    /// # Safety
    /// On the main thread.
    unsafe fn services(files: &[PathBuf]) -> Vec<(String, Retained<AnyObject>)> {
        let list = urls(files);
        let all: Option<Retained<NSArray<AnyObject>>> = msg_send![class!(NSSharingService), sharingServicesForItems: &*list];
        all.into_iter()
            .flat_map(|a| a.to_vec())
            .filter_map(|s| {
                let title: Option<Retained<NSString>> = msg_send![&*s, title];
                Some((title?.to_string(), s)).filter(|(t, _)| !t.is_empty())
            })
            .collect()
    }

    /// An image as a small PNG.
    ///
    /// # Safety
    /// `image` is an NSImage.
    unsafe fn png(image: &AnyObject) -> Option<String> {
        use base64::Engine;
        // Drawn small first: app icons come in every size up to 1024, megabytes of them.
        let size = NSSize::new(32.0, 32.0);
        let small: objc2::rc::Allocated<AnyObject> = msg_send![class!(NSImage), alloc];
        let small: Retained<AnyObject> = msg_send![small, initWithSize: size];
        let _: () = msg_send![&*small, lockFocus];
        let _: () = msg_send![image, drawInRect: NSRect::new(NSPoint::new(0.0, 0.0), size)];
        let _: () = msg_send![&*small, unlockFocus];
        let tiff: Option<Retained<AnyObject>> = msg_send![&*small, TIFFRepresentation];
        let rep: Option<Retained<AnyObject>> = msg_send![class!(NSBitmapImageRep), imageRepWithData: &*tiff?];
        let none: Retained<AnyObject> = msg_send![class!(NSDictionary), dictionary];
        const PNG: usize = 4; // NSBitmapImageFileTypePNG
        let data: Option<Retained<AnyObject>> = msg_send![&*rep?, representationUsingType: PNG, properties: &*none];
        let data = data?;
        let len: usize = msg_send![&*data, length];
        let bytes: *const u8 = msg_send![&*data, bytes];
        if bytes.is_null() || len == 0 {
            return None;
        }
        Some(format!("data:image/png;base64,{}", base64::engine::general_purpose::STANDARD.encode(std::slice::from_raw_parts(bytes, len))))
    }

    pub fn targets(files: &[PathBuf]) -> Vec<super::ShareTarget> {
        autoreleasepool(|_| {
            // SAFETY: on the main thread; `image` of a sharing service is an NSImage or nil.
            unsafe {
                services(files)
                    .into_iter()
                    .map(|(name, s)| {
                        let image: Option<Retained<AnyObject>> = msg_send![&*s, image];
                        super::ShareTarget { name, icon: image.and_then(|i| png(&i)) }
                    })
                    .collect()
            }
        })
    }

    pub fn share_to(files: &[PathBuf], target: &str) {
        let list = urls(files);
        // SAFETY: on the main thread, with items the service was listed for.
        unsafe {
            if let Some((_, s)) = services(files).into_iter().find(|(n, _)| n == target) {
                let _: () = msg_send![&*s, performWithItems: &*list];
            }
        }
    }

    pub fn share(w: &tauri::WebviewWindow, files: &[PathBuf], x: f64, y: f64) {
        let Ok(view) = w.ns_view() else { return };
        let list = urls(files);
        // SAFETY: on the main thread, with the window's own live view. The picker keeps itself while open.
        unsafe {
            let view = &*(view as *const AnyObject);
            let bounds: NSRect = msg_send![view, bounds];
            let flipped: bool = msg_send![view, isFlipped];
            let at = NSPoint::new(x, if flipped { y } else { bounds.size.height - y });
            let picker: objc2::rc::Allocated<AnyObject> = msg_send![class!(NSSharingServicePicker), alloc];
            let picker: Retained<AnyObject> = msg_send![picker, initWithItems: &*list];
            // NSMinYEdge / NSMaxYEdge: below the point, whichever way up the view is.
            let edge: usize = if flipped { 3 } else { 1 };
            let _: () = msg_send![&*picker, showRelativeToRect: NSRect::new(at, NSSize::new(1.0, 1.0)), ofView: view, preferredEdge: edge];
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn drive() -> (tempfile::TempDir, Vec<PathBuf>) {
        let t = tempfile::tempdir().unwrap();
        std::fs::create_dir_all(t.path().join("drive/Lumen Media/Mia and Leo")).unwrap();
        std::fs::write(t.path().join("drive/Lumen Media/Mia and Leo/cam1.mp4"), "video").unwrap();
        std::fs::write(t.path().join("outside.txt"), "x").unwrap();
        let roots = vec![t.path().join("drive")];
        (t, roots)
    }
    fn at(t: &tempfile::TempDir, p: &str) -> String {
        t.path().join(p).to_string_lossy().into_owned()
    }

    #[test]
    fn only_things_inside_a_connected_drive() {
        let (t, roots) = drive();
        assert!(inside(&at(&t, "drive/Lumen Media"), &roots).is_ok());
        assert!(inside(&at(&t, "drive"), &roots).is_err(), "the drive itself");
        assert!(inside(&at(&t, "outside.txt"), &roots).is_err());
        assert!(inside(&at(&t, "drive/../outside.txt"), &roots).is_err());
        assert!(inside("drive/Lumen Media", &roots).is_err(), "relative");
        assert!(inside(&at(&t, "drive/gone"), &roots).is_err());
    }

    #[cfg(unix)]
    #[test]
    fn a_link_never_leads_out() {
        let (t, roots) = drive();
        std::fs::create_dir(t.path().join("secret")).unwrap();
        std::fs::write(t.path().join("secret/a"), "x").unwrap();
        std::os::unix::fs::symlink(t.path().join("secret"), t.path().join("drive/link")).unwrap();
        assert!(inside(&at(&t, "drive/link/a"), &roots).is_err());
        // The link itself can be renamed: what it points to stays.
        rename_in(&at(&t, "drive/link"), "other", &roots).unwrap();
        assert!(t.path().join("secret/a").exists());
    }

    #[test]
    fn renaming_never_overwrites() {
        let (t, roots) = drive();
        std::fs::write(t.path().join("drive/a.txt"), "a").unwrap();
        std::fs::write(t.path().join("drive/b.txt"), "b").unwrap();
        assert!(rename_in(&at(&t, "drive/a.txt"), "b.txt", &roots).is_err());
        assert_eq!(std::fs::read_to_string(t.path().join("drive/b.txt")).unwrap(), "b");
        assert!(rename_in(&at(&t, "drive/a.txt"), "../a.txt", &roots).is_err());
        assert!(rename_in(&at(&t, "drive/a.txt"), "  ", &roots).is_err());
        let to = rename_in(&at(&t, "drive/a.txt"), " A.txt ", &roots).unwrap();
        assert!(to.ends_with("A.txt"));
    }

    #[test]
    fn duplicates_get_a_name_of_their_own() {
        let (t, roots) = drive();
        let f = at(&t, "drive/Lumen Media/Mia and Leo/cam1.mp4");
        assert!(duplicate_in(&f, &roots, None).unwrap().ends_with("cam1 copy.mp4"));
        assert!(duplicate_in(&f, &roots, None).unwrap().ends_with("cam1 copy 2.mp4"));
        let d = duplicate_in(&at(&t, "drive/Lumen Media/Mia and Leo"), &roots, None).unwrap();
        assert_eq!(std::fs::read_to_string(Path::new(&d).join("cam1.mp4")).unwrap(), "video");
        assert!(duplicate_in(&f, &roots, Some(2)).unwrap_err().contains("space"));
    }

    /// The real Trash, zip and app list, on a real drive made for it:
    /// `FDM_LIVE_DRIVE=/Volumes/<test drive> cargo test live_files -- --ignored --nocapture`
    #[cfg(target_os = "macos")]
    #[test]
    #[ignore]
    fn live_files() {
        let root = PathBuf::from(std::env::var("FDM_LIVE_DRIVE").expect("FDM_LIVE_DRIVE"));
        let run = |f| tauri::async_runtime::block_on(f);
        let p = |n: &str| root.join(n).to_string_lossy().into_owned();
        std::fs::create_dir(root.join("Mia and Leo")).unwrap();
        std::fs::write(root.join("Mia and Leo/note.txt"), "hello").unwrap();
        std::fs::write(root.join("a.txt"), "a").unwrap();
        let zip = tauri::async_runtime::block_on(file_compress(p("Mia and Leo"))).unwrap();
        assert!(Path::new(&zip).exists());
        println!("{:?}", tauri::async_runtime::block_on(file_apps(p("a.txt"))).unwrap().iter().map(|a| a.name.clone()).collect::<Vec<_>>());
        let shared = mac::targets(&[root.join("a.txt")]);
        println!("{:?}", shared.iter().map(|s| (s.name.clone(), s.icon.as_ref().map(|i| i.len()))).collect::<Vec<_>>());
        let t = tauri::async_runtime::block_on(file_trash(vec![p("a.txt"), p("Mia and Leo"), p("gone")])).unwrap();
        assert_eq!(t.done.len(), 2);
        assert!(t.error.unwrap().contains("isn't there"));
        assert!(!root.join("a.txt").exists() && !root.join("Mia and Leo").exists());
        assert!(run(file_trash(vec![root.to_string_lossy().into_owned()])).unwrap().done.is_empty(), "never the drive itself");
    }
}
