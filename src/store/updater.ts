import { create } from "zustand";
import { check, type Update } from "@tauri-apps/plugin-updater";
import { relaunch } from "@tauri-apps/plugin-process";
import { invoke } from "@tauri-apps/api/core";

export type UpdatePhase =
  | "idle"
  | "checking"
  | "available"
  | "downloading"
  | "ready"
  | "uptodate"
  | "error";

// The pending Update handle is a class instance from the plugin - kept outside
// zustand state (not serializable / not for rendering).
let pending: Update | null = null;
// Dev preview of the update flow (Settings → Developer / dev menu): fake
// version + fake download progress, never touches the real updater.
let simulated = false;
let simCount = 0;

interface UpdaterState {
  phase: UpdatePhase;
  version: string;
  notes: string;
  downloaded: number;
  total: number;
  error: string;
  /** User closed the "update available" banner (until next check). */
  dismissed: boolean;
  /** True when a manual check is running, so Settings can show feedback. */
  manual: boolean;

  /** Look for an update. `manual` surfaces "up to date"/errors to the user. */
  check: (manual?: boolean) => Promise<void>;
  /** Download + install the pending update, then relaunch. */
  install: () => Promise<void>;
  dismiss: () => void;
  /** Dev: walk through the update UI with a fake release (nothing installs). */
  simulate: () => void;
}

export const useUpdater = create<UpdaterState>((set, get) => ({
  phase: "idle",
  version: "",
  notes: "",
  downloaded: 0,
  total: 0,
  error: "",
  dismissed: false,
  manual: false,

  check: async (manual = false) => {
    if (get().phase === "downloading") return; // never interrupt an install
    if (simulated) return; // don't let a poll stomp on a preview
    set({ phase: "checking", error: "", manual, dismissed: false });
    try {
      const update = await check();
      if (update) {
        pending = update;
        set({ phase: "available", version: update.version, notes: update.body ?? "" });
      } else {
        set({ phase: "uptodate" });
      }
    } catch (e) {
      // No updater runtime (e.g. dev/test) or network error. Stay quiet on auto.
      set({ phase: manual ? "error" : "idle", error: String(e) });
    } finally {
      set({ manual: false });
    }
  },

  install: async () => {
    if (simulated) {
      // Fake ~48 MB download over ~4s, "installed", then back to normal.
      const total = 48 * 1024 * 1024;
      set({ phase: "downloading", downloaded: 0, total, error: "" });
      await new Promise<void>((done) => {
        const t = window.setInterval(() => {
          const next = Math.min(total, get().downloaded + total / 40);
          set({ downloaded: next });
          if (next >= total) {
            window.clearInterval(t);
            done();
          }
        }, 100);
      });
      set({ phase: "ready" });
      await new Promise((r) => setTimeout(r, 2200));
      simulated = false;
      set({ phase: "idle", downloaded: 0, total: 0 });
      return;
    }
    if (!pending) return;
    set({ phase: "downloading", downloaded: 0, total: 0, error: "" });
    let prepared = false;
    try {
      // Download first, THEN stop FDM's helper processes, THEN install. On
      // Windows the installer replaces rclone.exe / rqbit.exe and the updater
      // ends this process right after launching it (skipping the normal quit
      // cleanup) - so a still-running rclone used to stay alive and locked.
      await pending.download((event) => {
        if (event.event === "Started") {
          set({ total: event.data.contentLength ?? 0 });
        } else if (event.event === "Progress") {
          set((s) => ({ downloaded: s.downloaded + event.data.chunkLength }));
        } else if (event.event === "Finished") {
          set({ phase: "ready" });
        }
      });
      set({ phase: "ready" });
      await invoke("prepare_for_update").catch(() => {});
      prepared = true;
      await pending.install();
      await relaunch();
    } catch (e) {
      set({ phase: "error", error: String(e) });
      // Helpers were already stopped - restart so FDM isn't left without rclone.
      if (prepared) await relaunch().catch(() => {});
    }
  },

  dismiss: () => {
    set({ dismissed: true });
    if (simulated && get().phase === "available") {
      simulated = false;
      set({ phase: "idle" });
    }
  },

  simulate: () => {
    if (get().phase === "downloading") return;
    simulated = true;
    set({ phase: "available", version: `9.9.${++simCount}`, notes: "Preview release", dismissed: false, error: "" });
  },
}));
