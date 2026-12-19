//! FDM Setup: one window in FDM's own look. See setup.rs for what it does, payload.rs for what it carries.
#![cfg_attr(all(windows, not(debug_assertions)), windows_subsystem = "windows")]

mod payload;
mod setup;

use payload::Payload;
use serde::Deserialize;
use std::sync::Arc;
use tao::dpi::LogicalSize;
use tao::event::{Event, WindowEvent};
use tao::event_loop::{ControlFlow, EventLoopBuilder};
use tao::window::WindowBuilder;
use wry::{WebContext, WebViewBuilder};

/// What the page asks for.
#[derive(Deserialize, Debug)]
#[serde(tag = "do", rename_all = "lowercase")]
enum Ask {
    Ready,
    Pick { dir: String },
    /// Without `desktop` it's an update.
    Install { dir: String, desktop: Option<bool> },
    /// The update is in: back to FDM.
    Reopen { dir: String },
    Finish { dir: String, login: bool },
    Drag,
    Min,
    Close,
}

enum Msg {
    Ask(Ask),
    /// Run in the page.
    Js(String),
}

fn arg(name: &str) -> Option<String> {
    let all: Vec<String> = std::env::args().collect();
    all.iter().position(|a| a == name).map(|i| all.get(i + 1).cloned().unwrap_or_default())
}

fn main() {
    let me = setup::me();
    // fdm-setup --pack <standard installer> <version> <installed bytes> <out>: what the build runs.
    if arg("--pack").is_some() {
        let a: Vec<String> = std::env::args().collect();
        let m = payload::pack(&me, a[2].as_ref(), &a[3], a[4].parse().expect("bytes"), a[5].as_ref()).expect("pack");
        println!("{} {}", m.version, m.sha256);
        return;
    }
    let found = Payload::find(&me);
    // Nobody at the PC: install with the usual choices and answer with an exit code.
    if std::env::args().any(|a| a.eq_ignore_ascii_case("/S")) {
        let dir = setup::dir_arg(std::env::args().skip(1)).unwrap_or_else(|| setup::look().dir);
        let ok = match found {
            Ok(Some(p)) => setup::install(&p, &me, &dir, Some(true), &|_, _| {}),
            _ => Err("This download is damaged. Download FDM again.".into()),
        };
        if let Err(e) = &ok {
            eprintln!("{e}");
        }
        std::process::exit(if ok.is_ok() { 0 } else { 1 });
    }
    // How FDM starts it to update itself: `/P /R /UPDATE /ARGS …`.
    let update = std::env::args().any(|a| a == "/UPDATE");
    let damaged = !matches!(found, Ok(Some(_))) && cfg!(windows);
    let payload = Arc::new(found.ok().flatten());
    let version = payload.as_ref().as_ref().map(|p| p.meta.version.clone()).unwrap_or_else(|| "0.0.0".into());

    let events = EventLoopBuilder::<Msg>::with_user_event().build();
    let to = events.create_proxy();
    let mut b = WindowBuilder::new().with_title("FDM Setup").with_inner_size(LogicalSize::new(540.0, 420.0)).with_resizable(false).with_decorations(false).with_visible(false);
    #[cfg(windows)]
    {
        use tao::platform::windows::WindowBuilderExtWindows;
        b = b.with_undecorated_shadow(true);
    }
    let window = b.build(&events).expect("window");
    #[cfg(windows)]
    round(&window);
    if let Some(m) = window.current_monitor() {
        let (s, w) = (m.size(), window.outer_size());
        window.set_outer_position(tao::dpi::PhysicalPosition::new(m.position().x + (s.width as i32 - w.width as i32) / 2, m.position().y + (s.height as i32 - w.height as i32) / 2));
    }

    // Not beside the download, which is where WebView2 would otherwise keep its files.
    let data = std::env::temp_dir().join("fdm-setup-window");
    let mut ctx = WebContext::new(Some(data.clone()));
    let tell = to.clone();
    let view = WebViewBuilder::new_with_web_context(&mut ctx)
        .with_html(include_str!("../ui/index.html"))
        .with_ipc_handler(move |r| {
            if let Ok(a) = serde_json::from_str(r.body()) {
                let _ = tell.send_event(Msg::Ask(a));
            }
        })
        .with_navigation_handler(|u| u.starts_with("about:") || u.starts_with("data:"))
        .build(&window);
    let view = match view {
        Ok(v) => v,
        Err(_) => {
            if let Some(p) = payload.as_ref() {
                let _ = setup::plain(p, &me, update);
            }
            return;
        }
    };

    let auto = std::env::args().any(|a| a == "--auto");
    let mut busy = false;
    let mut done = false;
    events.run(move |event, _, flow| {
        *flow = ControlFlow::Wait;
        match event {
            Event::WindowEvent { event: WindowEvent::CloseRequested, .. } if !busy => *flow = ControlFlow::Exit,
            Event::UserEvent(Msg::Js(js)) => {
                if js.starts_with("done(") || js.starts_with("failed(") {
                    busy = false;
                    done = js.starts_with("done(");
                }
                let _ = view.evaluate_script(&js);
            }
            Event::UserEvent(Msg::Ask(a)) => match a {
                Ask::Ready => {
                    let f = setup::look();
                    let _ = view.evaluate_script(&format!("start({}, {}, {}, {}, {})", serde_json::json!(f), serde_json::json!(version), damaged, auto, update));
                    window.set_visible(true);
                    window.set_focus();
                }
                Ask::Pick { dir } => {
                    let from = std::path::Path::new(&dir).ancestors().find(|p| p.is_dir()).map(|p| p.to_path_buf()).unwrap_or_default();
                    if let Some(d) = rfd::FileDialog::new().set_title("Choose where FDM goes").set_directory(from).set_parent(&window).pick_folder() {
                        let _ = view.evaluate_script(&format!("folder({})", serde_json::json!(setup::own_folder(&d.to_string_lossy()))));
                    }
                }
                Ask::Install { dir, desktop } if !busy => {
                    busy = true;
                    let (p, me, to) = (payload.clone(), me.clone(), to.clone());
                    std::thread::spawn(move || {
                        let empty = Payload::find(&me).ok().flatten();
                        let say = |f: f64, what: &str| {
                            let _ = to.send_event(Msg::Js(format!("progress({f:.3}, {})", serde_json::json!(what))));
                        };
                        let r = match p.as_ref().as_ref().or(empty.as_ref()) {
                            Some(p) => setup::install(p, &me, &dir, desktop, &say),
                            None => pretend(&me, &dir, desktop, &say),
                        };
                        let _ = to.send_event(Msg::Js(match r {
                            Ok(()) => "done()".into(),
                            Err(e) => format!("failed({})", serde_json::json!(e)),
                        }));
                    });
                }
                Ask::Reopen { dir } => {
                    let _ = setup::open(&dir);
                    *flow = ControlFlow::Exit;
                }
                Ask::Finish { dir, login } => {
                    let _ = setup::at_login(&dir, login);
                    let _ = setup::open(&dir);
                    *flow = ControlFlow::Exit;
                }
                Ask::Drag => {
                    let _ = window.drag_window();
                }
                Ask::Min => window.set_minimized(true),
                Ask::Close if !busy => {
                    if update && !done {
                        setup::open_old(&setup::look().dir);
                    }
                    *flow = ControlFlow::Exit
                }
                _ => {}
            },
            Event::LoopDestroyed => {
                let _ = std::fs::remove_dir_all(&data);
            }
            _ => {}
        }
    });
}

/// Windows 11's own window corners (8px), like FDM's window. Windows 10 has square ones and ignores this.
#[cfg(windows)]
fn round(window: &tao::window::Window) {
    use tao::platform::windows::WindowExtWindows;
    use windows_sys::Win32::Graphics::Dwm::{DwmSetWindowAttribute, DWMWA_WINDOW_CORNER_PREFERENCE, DWMWCP_ROUND};
    let want = DWMWCP_ROUND;
    unsafe {
        DwmSetWindowAttribute(window.hwnd() as _, DWMWA_WINDOW_CORNER_PREFERENCE as u32, &want as *const _ as _, std::mem::size_of_val(&want) as u32);
    }
}

#[cfg(windows)]
fn pretend(_: &std::path::Path, _: &str, _: Option<bool>, _: &dyn Fn(f64, &str)) -> Result<(), String> {
    Err("This download is damaged. Download FDM again.".into())
}
#[cfg(not(windows))]
fn pretend(me: &std::path::Path, dir: &str, desktop: Option<bool>, on: &dyn Fn(f64, &str)) -> Result<(), String> {
    let out = std::env::temp_dir().join("fdm-setup-pretend");
    payload::pack(me, me, "0.0.0", 0, &out).map_err(|e| e.to_string())?;
    let p = Payload::find(&out).ok().flatten().ok_or("no payload")?;
    setup::install(&p, me, dir, desktop, on)
}
