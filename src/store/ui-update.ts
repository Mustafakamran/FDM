import { create } from "zustand";
import { invoke } from "@tauri-apps/api/core";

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
  notes: string;
  check: () => Promise<void>;
  reload: () => void;
}

export const useUiUpdate = create<UiUpdateState>((set, get) => ({
  phase: "idle",
  build: 0,
  notes: "",

  check: async () => {
    if (get().phase !== "idle") return;
    set({ phase: "checking" });
    try {
      const m = await invoke<UiManifest | null>("ui_update_check", { url: UI_MANIFEST_URL });
      if (!m) return set({ phase: "idle" });
      const build = await invoke<number>("ui_update_install", { manifest: m });
      set({ phase: "ready", build, notes: m.notes ?? "" });
    } catch {
      // Offline, nothing published yet, or a bundle that didn't verify - keep the current UI.
      set({ phase: "idle" });
    }
  },

  reload: () => window.location.reload(),
}));

/** Tell the app this UI started fine (so it keeps using a downloaded one), then check now and then. */
export function startUiUpdates(): () => void {
  void invoke("ui_boot_ok").catch(() => {});
  const first = window.setTimeout(() => void useUiUpdate.getState().check(), 15_000);
  const every = window.setInterval(() => void useUiUpdate.getState().check(), 30 * 60_000);
  return () => {
    window.clearTimeout(first);
    window.clearInterval(every);
  };
}
