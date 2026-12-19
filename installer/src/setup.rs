//! What happens behind the window. The standard installer does the installing (files, Start menu,
//! uninstaller, registry); this runs it out of sight and watches how far it is.

use crate::payload::Payload;
use serde::Serialize;
use std::path::{Path, PathBuf};

pub const EXE: &str = "google-drive-downloader.exe";
const NAME: &str = "FDM";

/// What's on this PC already.
#[derive(Serialize, Clone, Debug, Default)]
pub struct Found {
    /// Where FDM goes: where it is now, else the usual place.
    pub dir: String,
    /// The version that's installed, if any.
    pub version: Option<String>,
    pub running: bool,
    pub login: bool,
    /// How FDM looks here, if it's been used on this PC.
    pub look: Option<Look>,
}

/// FDM keeps this beside its settings (`save_look` in src-tauri) so this window can match it.
#[derive(Serialize, serde::Deserialize, Clone, Debug, Default, PartialEq)]
#[serde(default)]
pub struct Look {
    /// "dark" or "light".
    pub theme: String,
    pub accent: String,
    pub contrast: bool,
}

/// None unless it's all something this window knows how to show. Pure.
pub fn read_look(raw: &str) -> Option<Look> {
    let l: Look = serde_json::from_str(raw).ok()?;
    let known = matches!(l.theme.as_str(), "dark" | "light") && matches!(l.accent.as_str(), "mono" | "blue" | "purple" | "rose" | "orange" | "teal");
    known.then_some(l)
}

/// The folder somebody picked, with FDM in a folder of its own inside it (its uninstaller clears the
/// folder it's in). Pure.
pub fn own_folder(picked: &str) -> String {
    let p = picked.trim_end_matches(['\\', '/']);
    let last = p.rsplit(['\\', '/']).next().unwrap_or("");
    if last.eq_ignore_ascii_case(NAME) { p.to_string() } else { format!("{p}\\{NAME}") }
}

/// The folder after `/D=`. As with the standard installer it comes last and without quotes, so whatever
/// follows belongs to it, spaces and all. Pure.
pub fn dir_arg(args: impl Iterator<Item = String>) -> Option<String> {
    let rest: Vec<String> = args.skip_while(|a| !a.starts_with("/D=")).collect();
    rest.first()?;
    Some(rest.join(" ")["/D=".len()..].to_string())
}

/// How far the copying is (0 to 1), from how much is in the folder. Installing over an older FDM,
/// the folder starts full, so there it goes by time. Pure.
pub fn copied(now: u64, at_start: u64, total: u64, secs: f64) -> f64 {
    let by_time = 1.0 - (-secs / 12.0).exp();
    if total == 0 || at_start > total / 5 { by_time.min(0.97) } else { (now as f64 / total as f64).clamp(0.0, 0.99) }
}

pub fn size_of(dir: &Path) -> u64 {
    std::fs::read_dir(dir).into_iter().flatten().flatten().map(|e| match e.metadata() {
        Ok(m) if m.is_dir() => size_of(&e.path()),
        Ok(m) => m.len(),
        Err(_) => 0,
    }).sum()
}

#[cfg(windows)]
pub use windows::*;

#[cfg(windows)]
mod windows {
    use super::*;
    use std::os::windows::process::CommandExt;
    use std::process::Command;
    use std::time::{Duration, Instant};
    use winreg::enums::*;
    use winreg::{RegKey, RegValue};

    const NO_WINDOW: u32 = 0x0800_0000;
    const UNINSTALL: &str = r"Software\Microsoft\Windows\CurrentVersion\Uninstall";
    const RUN: &str = r"Software\Microsoft\Windows\CurrentVersion\Run";
    const RUN_OK: &str = r"Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run";

    fn powershell(script: &str) -> String {
        Command::new("powershell")
            .args(["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", script])
            .creation_flags(NO_WINDOW)
            .output()
            .map(|o| String::from_utf8_lossy(&o.stdout).trim().to_string())
            .unwrap_or_default()
    }
    /// Programs running from FDM's folder: FDM itself and its helpers (rclone, ffmpeg…), nobody else's.
    fn ours(dir: &str) -> String {
        format!("Get-Process | Where-Object {{ $_.Path -and $_.Path.StartsWith('{}\\', 'OrdinalIgnoreCase') }}", dir.replace('\'', "''"))
    }

    pub fn look() -> Found {
        let user = RegKey::predef(HKEY_CURRENT_USER);
        let key = user.open_subkey(format!("{UNINSTALL}\\{NAME}")).ok();
        let read = |n: &str| key.as_ref().and_then(|k| k.get_value::<String, _>(n).ok()).map(|s| s.trim_matches('"').to_string()).filter(|s| !s.is_empty());
        let installed = read("UninstallString").and_then(|u| Path::new(&u).parent().map(|p| p.to_string_lossy().into_owned())).filter(|d| Path::new(d).join(EXE).exists());
        let usual = format!("{}\\{NAME}", std::env::var("LOCALAPPDATA").unwrap_or_default());
        let old = msi();
        let version = installed.as_ref().and_then(|_| read("DisplayVersion")).or_else(|| old.as_ref().map(|m| m.version.clone()));
        let dir = installed.unwrap_or(usual);
        let open = |d: &str| powershell(&format!("({} | Measure-Object).Count", ours(d))).parse::<u32>().is_ok_and(|n| n > 0);
        let running = version.is_some() && (open(&dir) || old.is_some_and(|m| open(&m.dir)));
        let login = user.open_subkey(RUN).ok().and_then(|k| k.get_value::<String, _>(NAME).ok()).is_some();
        let look = std::env::var("APPDATA").ok().and_then(|a| std::fs::read_to_string(Path::new(&a).join("com.zz.google-drive-downloader").join("look.json")).ok()).and_then(|r| read_look(&r));
        Found { dir, version, running, login, look }
    }

    /// The .msi kind of FDM, installed for everybody.
    struct Msi {
        code: String,
        version: String,
        dir: String,
    }
    fn msi() -> Option<Msi> {
        let root = RegKey::predef(HKEY_LOCAL_MACHINE).open_subkey(UNINSTALL).ok()?;
        root.enum_keys().flatten().find_map(|code| {
            let e = root.open_subkey(&code).ok()?;
            let text = |n: &str| e.get_value::<String, _>(n).unwrap_or_default();
            let it = code.starts_with('{') && text("DisplayName") == NAME && e.get_value::<u32, _>("WindowsInstaller").is_ok_and(|w| w == 1);
            // Windows doesn't always list the folder; the .msi also notes it here.
            let noted = RegKey::predef(HKEY_CURRENT_USER).open_subkey(format!("Software\\zz\\{NAME}")).and_then(|k| k.get_value::<String, _>("InstallDir")).unwrap_or_default();
            let usual = format!("{}\\{NAME}", std::env::var("ProgramFiles").unwrap_or_default());
            let dir = [text("InstallLocation"), noted].into_iter().map(|d| d.trim_end_matches('\\').to_string()).find(|d| !d.is_empty() && Path::new(d).join(EXE).exists()).unwrap_or(usual);
            it.then(|| Msi { version: text("DisplayVersion"), dir, code })
        })
    }
    /// Remove it, or it would stay beside this FDM. Windows asks for permission.
    fn remove(old: &Msi) -> Result<(), String> {
        close(&old.dir);
        let s = Command::new("msiexec").args(["/x", &old.code, "/passive", "/norestart"]).status().map_err(|e| e.to_string())?;
        match s.code() {
            Some(0) | Some(3010) => Ok(()),
            _ => Err("The older FDM has to be removed first, and Windows asks for your permission for that.".into()),
        }
    }
    fn close(dir: &str) {
        powershell(&format!("{} | Stop-Process -Force; Start-Sleep -Milliseconds 600", ours(dir)));
    }

    /// `desktop`: None leaves the shortcuts as they are (an update).
    pub fn install(p: &Payload, me: &Path, dir: &str, desktop: Option<bool>, on: &dyn Fn(f64, &str)) -> Result<(), String> {
        let tmp = std::env::temp_dir().join(format!("fdm-setup-{}", std::process::id()));
        std::fs::create_dir_all(&tmp).map_err(|e| format!("Windows didn't let FDM use its temporary folder: {e}"))?;
        let done = run(p, me, dir, desktop, &tmp, on);
        let _ = std::fs::remove_dir_all(&tmp);
        done
    }

    fn run(p: &Payload, me: &Path, dir: &str, desktop: Option<bool>, tmp: &Path, on: &dyn Fn(f64, &str)) -> Result<(), String> {
        let inner = tmp.join("fdm.exe");
        p.extract(me, &inner, &|f| on(f * 0.12, "Getting ready")).map_err(|e| match e.kind() {
            std::io::ErrorKind::InvalidData | std::io::ErrorKind::UnexpectedEof => "This download is damaged. Download FDM again.".to_string(),
            std::io::ErrorKind::StorageFull => "There isn't enough space on this disk.".to_string(),
            _ => format!("Couldn't unpack FDM: {e}"),
        })?;
        let old = msi();
        if let Some(old) = &old {
            on(0.12, "Removing the older FDM");
            remove(old)?;
        }
        if Path::new(dir).join(EXE).exists() {
            on(0.13, "Closing FDM");
            close(dir);
        }

        let link = powershell("[Environment]::GetFolderPath('Desktop')");
        let link = Path::new(&link).join(format!("{NAME}.lnk"));
        let into = Path::new(dir);
        let before = size_of(into);
        let t = Instant::now();
        // `/D=` has to be the last one, without quotes, even with spaces in it.
        let mut job = Command::new(&inner);
        job.arg("/S");
        // Keeps the shortcuts as they are. Coming from the .msi there are none left, so it adds them.
        if desktop.is_none() && old.is_none() && Path::new(dir).join(EXE).exists() {
            job.arg("/UPDATE");
        }
        let mut job = job.raw_arg(format!("/D={dir}")).spawn().map_err(|e| format!("Windows blocked the installation: {e}"))?;
        let code = loop {
            if let Some(s) = job.try_wait().map_err(|e| e.to_string())? {
                break s.code().unwrap_or(-1);
            }
            if t.elapsed() > Duration::from_secs(900) {
                let _ = job.kill();
                return Err("Installing took too long. Restart the PC and try again.".into());
            }
            on(0.14 + 0.82 * copied(size_of(into), before, p.meta.installed_bytes, t.elapsed().as_secs_f64()), "Copying files");
            std::thread::sleep(Duration::from_millis(150));
        };
        on(0.97, "Adding shortcuts");
        if code != 0 || !into.join(EXE).exists() {
            return Err(match code {
                0 => "FDM's files aren't there after installing. An antivirus may have removed them.".into(),
                c => format!("Installing stopped (code {c}). If a newer FDM is installed, uninstall it first."),
            });
        }
        if desktop == Some(false) {
            let _ = std::fs::remove_file(&link);
        }
        // "Launch at login" stays on, also when FDM has moved.
        if let Ok(k) = RegKey::predef(HKEY_CURRENT_USER).open_subkey_with_flags(RUN, KEY_READ | KEY_SET_VALUE) {
            if k.get_value::<String, _>(NAME).is_ok() {
                let _ = k.set_value(NAME, &login_line(dir));
            }
        }
        on(1.0, "Finishing up");
        Ok(())
    }

    fn login_line(dir: &str) -> String {
        format!("{dir}\\{EXE} --minimized")
    }

    /// The same entry FDM's own "Launch at login" setting writes, so the two agree.
    pub fn at_login(dir: &str, yes: bool) -> std::io::Result<()> {
        let user = RegKey::predef(HKEY_CURRENT_USER);
        let (run, _) = user.create_subkey(RUN)?;
        if !yes {
            return match run.delete_value(NAME) {
                Err(e) if e.kind() != std::io::ErrorKind::NotFound => Err(e),
                _ => Ok(()),
            };
        }
        run.set_value(NAME, &login_line(dir))?;
        if let Ok(k) = user.open_subkey_with_flags(RUN_OK, KEY_SET_VALUE) {
            let _ = k.set_raw_value(NAME, &RegValue { vtype: REG_BINARY, bytes: vec![2, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0].into() });
        }
        Ok(())
    }

    pub fn open(dir: &str) -> std::io::Result<()> {
        Command::new(Path::new(dir).join(EXE)).current_dir(dir).spawn().map(|_| ())
    }

    /// An update that didn't happen: back to the FDM that's still here.
    pub fn open_old(dir: &str) {
        if open(dir).is_err() {
            if let Some(m) = msi() {
                let _ = open(&m.dir);
            }
        }
    }

    /// No window can be shown (a PC without WebView2, which the standard installer then adds): hand over to it.
    pub fn plain(p: &Payload, me: &Path, update: bool) -> Result<(), String> {
        if let (true, Some(old)) = (update, msi()) {
            remove(&old)?;
        }
        let to = std::env::temp_dir().join(format!("FDM-{}-setup.exe", p.meta.version));
        p.extract(me, &to, &|_| {}).map_err(|e| e.to_string())?;
        Command::new(&to).args(if update { &["/P", "/R", "/UPDATE"][..] } else { &[] }).status().map(|_| ()).map_err(|e| e.to_string())
    }
}

/// Anywhere else it only pretends, to look at the window.
#[cfg(not(windows))]
mod pretend {
    use super::*;
    pub fn look() -> Found {
        Found { dir: r"C:\Users\Corin\AppData\Local\FDM".into(), version: std::env::var("FDM_PRETEND").ok(), running: std::env::var("FDM_PRETEND").is_ok(), login: false, look: std::env::var("FDM_LOOK").ok().and_then(|r| read_look(&r)) }
    }
    pub fn install(_: &Payload, _: &Path, _: &str, _: Option<bool>, on: &dyn Fn(f64, &str)) -> Result<(), String> {
        for i in 0..=100 {
            std::thread::sleep(std::time::Duration::from_millis(30));
            on(i as f64 / 100.0, if i < 12 { "Getting ready" } else if i < 95 { "Copying files" } else { "Adding shortcuts" });
        }
        if std::env::var("FDM_FAIL").is_ok() { Err("There isn't enough space on this disk.".into()) } else { Ok(()) }
    }
    pub fn at_login(_: &str, _: bool) -> std::io::Result<()> { Ok(()) }
    pub fn open(_: &str) -> std::io::Result<()> { Ok(()) }
    pub fn open_old(_: &str) {}
    pub fn plain(_: &Payload, _: &Path, _: bool) -> Result<(), String> { Ok(()) }
}
#[cfg(not(windows))]
pub use pretend::*;

pub fn me() -> PathBuf {
    std::env::current_exe().unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn fdm_always_gets_a_folder_of_its_own() {
        assert_eq!(own_folder(r"D:\Apps"), r"D:\Apps\FDM");
        assert_eq!(own_folder(r"D:\Apps\fdm\"), r"D:\Apps\fdm");
        assert_eq!(own_folder(r"D:\"), r"D:\FDM");
    }

    #[test]
    fn a_folder_with_spaces_is_one_folder() {
        let of = |l: &str| dir_arg(l.split(' ').map(String::from));
        assert_eq!(of(r"/S /D=C:\My Apps\FDM").as_deref(), Some(r"C:\My Apps\FDM"));
        assert_eq!(of("/S"), None);
    }

    #[test]
    fn only_a_look_it_can_show_is_used() {
        let l = read_look(r#"{"theme":"light","accent":"teal","contrast":false,"later":1}"#).unwrap();
        assert_eq!((l.theme.as_str(), l.accent.as_str(), l.contrast), ("light", "teal", false));
        for bad in ["", "{}", r#"{"theme":"light","accent":"red;}"}"#, r#"{"theme":"sepia","accent":"teal"}"#] {
            assert!(read_look(bad).is_none(), "{bad}");
        }
    }

    #[test]
    fn progress_goes_by_size_or_by_time_over_an_older_one() {
        assert_eq!(copied(50, 0, 100, 1.0), 0.5);
        assert!(copied(500, 0, 100, 1.0) < 1.0);
        let (a, b) = (copied(100, 100, 100, 1.0), copied(100, 100, 100, 20.0));
        assert!(a < b && b < 0.98);
    }
}
