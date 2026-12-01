import { invoke } from "@tauri-apps/api/core";

/**
 * UI health plumbing, installed in main.tsx BEFORE React renders so it keeps
 * working even if the React tree crashes:
 *  - heartbeat to the Rust watchdog (reloads the page if the renderer dies),
 *  - uncaught errors / rejections written to ui.log,
 *  - the developer-tools shortcut (when enabled in Settings → Advanced).
 */

export const DEVTOOLS_KEY = "fdm_devtools_enabled";
const isMac = typeof navigator !== "undefined" && /Mac/i.test(navigator.platform);
/** Human label for the devtools shortcut on this platform. */
export const DEVTOOLS_SHORTCUT = isMac ? "⌥⌘I" : "Ctrl+Shift+I";

export function devtoolsEnabled(): boolean {
  try {
    return localStorage.getItem(DEVTOOLS_KEY) === "1";
  } catch {
    return false;
  }
}
export function setDevtoolsEnabled(on: boolean) {
  try {
    if (on) localStorage.setItem(DEVTOOLS_KEY, "1");
    else localStorage.removeItem(DEVTOOLS_KEY);
  } catch {
    /* storage blocked - shortcut just stays off */
  }
}
export function toggleDevtools() {
  void invoke("open_devtools").catch(() => {});
}

export function logUiError(message: string) {
  void invoke("log_ui_error", { message }).catch(() => {});
}

function describe(e: unknown): string {
  if (e instanceof Error) return `${e.name}: ${e.message}\n${e.stack ?? ""}`;
  try {
    return typeof e === "string" ? e : JSON.stringify(e);
  } catch {
    return String(e);
  }
}

let installed = false;
export function installUiHealth() {
  if (installed || typeof window === "undefined") return;
  installed = true;

  const beat = () => void invoke("ui_heartbeat").catch(() => {});
  beat();
  window.setInterval(beat, 5000);
  window.addEventListener("focus", beat);
  document.addEventListener("visibilitychange", () => document.visibilityState === "visible" && beat());

  window.addEventListener("error", (e) => {
    logUiError(`error: ${e.message} @ ${e.filename}:${e.lineno}:${e.colno}\n${e.error ? describe(e.error) : ""}`);
  });
  window.addEventListener("unhandledrejection", (e) => {
    logUiError(`unhandled rejection: ${describe(e.reason)}`);
  });

  // Devtools shortcut: ⌥⌘I (macOS) / Ctrl+Shift+I (Windows). Capture phase so
  // nothing in the app can swallow it.
  window.addEventListener(
    "keydown",
    (e) => {
      if (e.key.toLowerCase() !== "i" && e.code !== "KeyI") return;
      const combo = isMac ? e.metaKey && e.altKey : e.ctrlKey && e.shiftKey;
      if (!combo || !(import.meta.env.DEV || devtoolsEnabled())) return;
      e.preventDefault();
      toggleDevtools();
    },
    true,
  );
}
