import { create } from "zustand";
import { invoke } from "@tauri-apps/api/core";
import { loadLazyChunks } from "../lib/lazy-chunks";

/** Where CI publishes the current UI bundle's manifest (a fixed, non-"latest" release). */
export const UI_MANIFEST_URL = "https://github.com/Mustafakamran/FDM/releases/download/ui-channel/ui.json";

interface UiManifest {
  build: number;
  api: number;
  url: string;
  signature: string;
  notes?: string;
}

/**
 * Instant UI updates (src-tauri/src/ui_update.rs): check for a newer UI bundle, install it in the
 * background (signature-checked in Rust), then offer a reload - no installer, no restart.
 */
interface UiUpdateState {
  phase: "idle" | "checking" | "ready";
  build: number;
  /** What changed, newest first - every update downloaded since the last reload. */
  notes: string[];
  check: () => Promise<void>;
  reload: () => void;
}

let checking = false;

/** Release notes as short items: one per line or per ";". */
export function splitNotes(notes: string): string[] {
  return notes
    .split(/[\n;]+/)
    .map((n) => n.trim())
    .filter(Boolean);
}

export const useUiUpdate = create<UiUpdateState>((set, get) => ({
  phase: "idle",
  build: 0,
  notes: [],

  // Keeps looking after one is ready: a newer bundle replaces it (Rust compares against the
  // installed one) and its notes join the list.
  check: async () => {
    if (checking) return;
    checking = true;
    const was = get().phase;
    if (was === "idle") set({ phase: "checking" });
    try {
      const m = await invoke<UiManifest | null>("ui_update_check", { url: UI_MANIFEST_URL });
      if (!m) {
        if (was === "idle") set({ phase: "idle" });
        return;
      }
      // Installing removes this UI's files while it's still running: load what it may need first.
      await loadLazyChunks();
      const build = await invoke<number>("ui_update_install", { manifest: m });
      // The install marks the new UI as "starting"; quitting before the reload would then look like
      // a failed start and the update would be thrown away for good. It hasn't been started yet -
      // the next launch marks it again and checks it properly.
      await invoke("ui_boot_ok").catch(() => {});
      const fresh = splitNotes(m.notes ?? "");
      set((s) => ({ phase: "ready", build, notes: [...fresh, ...s.notes.filter((n) => !fresh.includes(n))] }));
    } catch {
      // Offline, nothing published yet, or a bundle that didn't verify - keep the current UI.
      if (was === "idle") set({ phase: "idle" });
    } finally {
      checking = false;
    }
  },

  reload: () => window.location.reload(),
}));

/** How often to look for a new UI. The manifest is a tiny file, so this is cheap. */
const CHECK_EVERY_MS = 60_000;
/** Coming back to the window looks right away, but not more than this often. */
const FOCUS_GAP_MS = 15_000;

/**
 * Tell the app this UI started fine (so it keeps using a downloaded one), then look for new UIs:
 * shortly after launch, every minute, and whenever you come back to the window - so an update
 * shows up within about a minute of being sent.
 */
export function startUiUpdates(): () => void {
  void invoke("ui_boot_ok").catch(() => {});
  let lastAt = 0;
  const look = () => {
    lastAt = Date.now();
    void useUiUpdate.getState().check();
  };
  const onFocus = () => {
    if (!document.hidden && Date.now() - lastAt >= FOCUS_GAP_MS) look();
  };
  const first = window.setTimeout(look, 3_000);
  const every = window.setInterval(() => {
    if (!document.hidden) look();
  }, CHECK_EVERY_MS);
  window.addEventListener("focus", onFocus);
  document.addEventListener("visibilitychange", onFocus);
  return () => {
    window.clearTimeout(first);
    window.clearInterval(every);
    window.removeEventListener("focus", onFocus);
    document.removeEventListener("visibilitychange", onFocus);
  };
}
