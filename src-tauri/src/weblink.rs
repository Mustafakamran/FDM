//! Opening web links: in the default browser, and Notion pages in the Notion app when it's installed.
//!
//! Only plain `http(s)` URLs are accepted, and they're handed to the system as a single argument
//! (never through a shell), so a link can't run anything.

/// The URL, trimmed, if it's a plain web address with no spaces or control characters.
pub fn safe_web_url(url: &str) -> Option<String> {
    let u = url.trim();
    let lower = u.to_ascii_lowercase();
    let ok = (lower.starts_with("https://") || lower.starts_with("http://"))
        && u.len() > lower.find("://").unwrap() + 3
        && !u.chars().any(|c| c.is_whitespace() || c.is_control() || c == '"');
    ok.then(|| u.to_string())
}

/// The Notion app's address for a Notion page link (`notion://www.notion.so/...`), or None when the
/// link isn't a Notion page.
pub fn notion_app_url(url: &str) -> Option<String> {
    let u = safe_web_url(url)?;
    let rest = u.split_once("://")?.1;
    let host = rest.split(['/', '?', '#']).next().unwrap_or("").to_ascii_lowercase();
    let notion = host == "notion.so" || host == "www.notion.so" || host.ends_with(".notion.site") || host == "app.notion.com";
    if !notion {
        return None;
    }
    let path = &rest[host.len()..];
    Some(format!("notion://www.notion.so{path}"))
}

/// Hand a URL to the system's default handler. Errors when nothing could take it.
fn system_open(url: &str) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    {
        // `open` exits non-zero when no app handles the scheme (no Notion app), so wait for it.
        let st = std::process::Command::new("open").arg(url).status().map_err(|e| e.to_string())?;
        if st.success() { Ok(()) } else { Err(format!("no app opens {url}")) }
    }
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        // The URL handler without cmd.exe, so nothing in the link is read as a command.
        std::process::Command::new("rundll32")
            .arg("url.dll,FileProtocolHandler")
            .arg(url)
            .creation_flags(0x0800_0000)
            .spawn()
            .map(|_| ())
            .map_err(|e| e.to_string())
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        std::process::Command::new("xdg-open").arg(url).spawn().map(|_| ()).map_err(|e| e.to_string())
    }
}

/// Is the Notion app installed (so `notion://` links have somewhere to go)?
fn notion_app_installed() -> bool {
    #[cfg(target_os = "macos")]
    {
        let home = std::env::var("HOME").unwrap_or_default();
        ["/Applications/Notion.app".to_string(), format!("{home}/Applications/Notion.app")].iter().any(|p| std::path::Path::new(p).exists())
    }
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        std::process::Command::new("reg")
            .args(["query", r"HKCR\notion"])
            .creation_flags(0x0800_0000)
            .output()
            .map(|o| o.status.success())
            .unwrap_or(false)
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        false
    }
}

/// Open a web link in the default browser.
#[tauri::command(async)]
pub fn open_web_link(url: String) -> Result<(), String> {
    let u = safe_web_url(&url).ok_or_else(|| "That isn't a web link".to_string())?;
    system_open(&u)
}

/// Open a Notion page in the Notion app when it's installed, otherwise in the browser. Any other link
/// opens in the browser.
#[tauri::command(async)]
pub fn open_notion_link(url: String) -> Result<(), String> {
    let u = safe_web_url(&url).ok_or_else(|| "That isn't a web link".to_string())?;
    if let Some(app) = notion_app_url(&u) {
        if notion_app_installed() && system_open(&app).is_ok() {
            return Ok(());
        }
    }
    system_open(&u)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn accepts_only_plain_web_links() {
        assert_eq!(safe_web_url(" https://www.dropbox.com/scl/fo/a?rlkey=x "), Some("https://www.dropbox.com/scl/fo/a?rlkey=x".into()));
        assert_eq!(safe_web_url("HTTP://example.com"), Some("HTTP://example.com".into()));
        assert_eq!(safe_web_url("file:///etc/passwd"), None);
        assert_eq!(safe_web_url("javascript:alert(1)"), None);
        assert_eq!(safe_web_url("https://"), None);
        assert_eq!(safe_web_url("https://a.com/x\" & calc"), None);
        assert_eq!(safe_web_url("https://a.com/a b"), None);
        assert_eq!(safe_web_url("/Volumes/Drive/folder"), None);
    }

    #[test]
    fn turns_notion_page_links_into_notion_app_links() {
        assert_eq!(notion_app_url("https://www.notion.so/Wedding-abc123?pvs=4"), Some("notion://www.notion.so/Wedding-abc123?pvs=4".into()));
        assert_eq!(notion_app_url("https://notion.so/team/abc#x"), Some("notion://www.notion.so/team/abc#x".into()));
        assert_eq!(notion_app_url("https://acme.notion.site/Page-1"), Some("notion://www.notion.so/Page-1".into()));
        assert_eq!(notion_app_url("https://www.notion.so.evil.com/x"), None);
        assert_eq!(notion_app_url("https://www.dropbox.com/x"), None);
        assert_eq!(notion_app_url("notion://www.notion.so/x"), None);
    }
}
