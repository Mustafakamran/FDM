import React from "react";
import ReactDOM from "react-dom/client";
import { invoke } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import "./index.css";
import { installUiHealth } from "./lib/ui-health";
import { installAutoHideScrollbars } from "./lib/scrollbars";
import { hydrateBigCache } from "./lib/big-cache";
import { installContextMenuGuard } from "./lib/context-menu";
import { loadMonoFont, stylesReady } from "./lib/styles-ready";
import { useCopyMenu } from "./components/ui/CopyText";
import { ErrorBoundary } from "./components/ErrorBoundary";

// Which system we're on, for platform-specific styling (Windows uses Windows 11's tighter corners).
document.documentElement.dataset.os = /mac/i.test(navigator.platform || navigator.userAgent) ? "mac" : "win";

// Before anything else: heartbeat + error log + devtools shortcut, so they
// survive even a crash of the React tree.
installUiHealth();
// Scrollbars appear only while something scrolls (like macOS overlay scrollbars).
installAutoHideScrollbars();
// No web-view right-click menu (Reload / Inspect Element) outside text fields.
installContextMenuGuard({ dev: import.meta.env.DEV, onCopy: (x, y, choices) => useCopyMenu.getState().open(x, y, choices) });

loadMonoFont();

async function boot() {
  // DEV-only: opened in a plain browser (no Tauri backend), mock the backend so
  // the UI renders with sample data for design work. Tree-shaken from builds.
  // App is imported AFTER the mock because some modules touch the window API at
  // load time.
  if (import.meta.env.DEV) {
    // Never let a dev-only mock stop the app from rendering.
    try {
      const mock = await import("./dev/preview-mock");
      if (!("__TAURI_INTERNALS__" in window)) mock.installPreviewMock();
      // Tauri dev app with the dev menu's "Use mock data" on.
      else if (localStorage.getItem(mock.DEV_MOCK_KEY) === "1") mock.installTauriDevMock();
      // Mock off: clear any fake transfers an earlier mock session left in history.
      else mock.purgeMockHistory();
    } catch (e) {
      console.error("[FDM] dev mock failed to install - continuing with the real backend", e);
    }
  }
  // Big caches come out of the database before the stores read them (never holding up the window long).
  await Promise.race([hydrateBigCache(["projects_cache_v1"]), new Promise((r) => setTimeout(r, 1500))]);
  localStorage.removeItem("browse_listings_v2"); // left behind by an old version
  const { default: App } = await import("./App");
  await stylesReady();
  ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
    <React.StrictMode>
      <ErrorBoundary>
        <App />
      </ErrorBoundary>
    </React.StrictMode>,
  );
}
void boot();

// The window starts hidden (tauri.conf.json `visible: false`) so Windows never
// shows its default black backbuffer before WebView2 has painted anything.
// Two rAFs guarantee a real paint has landed before we reveal it, so the
// window appears with themed content already on screen - no flash.
// Requires `core:window:allow-show` in capabilities/default.json; if this
// reveal ever fails anyway, the Rust-side failsafe (lib.rs setup) force-shows
// the window after a few seconds so the app can never sit invisible.
//
// EXCEPT a `--minimized` autostart-at-login launch: `start_hidden` is true then,
// so we leave the window hidden in the tray (and the Rust failsafe skips it too).
// On a normal launch we reveal, then tell Rust we did (mark_revealed) so its
// failsafe knows the reveal succeeded and never fights a later close-to-tray.
requestAnimationFrame(() => {
  requestAnimationFrame(() => {
    void (async () => {
      try {
        if (await invoke<boolean>("start_hidden")) return; // stay in the tray
      } catch {
        /* not in Tauri (dev/browser) - fall through and show */
      }
      try {
        await getCurrentWindow().show();
        void invoke("mark_revealed").catch(() => {});
      } catch (e) {
        console.error("window.show() failed (Rust failsafe will reveal):", e);
      }
    })();
  });
});
