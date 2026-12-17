import { create } from "zustand";
import { check, type Update } from "@tauri-apps/plugin-updater";
import { relaunch } from "@tauri-apps/plugin-process";
import { invoke } from "@tauri-apps/api/core";
import { recordAppUpdate } from "../lib/changelog";
import { useTransfers } from "./transfers";
import { explainUpdateError } from "../lib/update-error";

/**
 * idle → checking → (waiting while your transfers run) → downloading (quietly, in the background) → ready (waiting for the user to
 * restart) → installing. `notready`: a new version is out but not for this system yet. `uptodate` / `error` answer a check; an error while downloading is kept so
 * Settings can show it and retry.
 */
export type UpdatePhase = "idle" | "checking" | "waiting" | "downloading" | "ready" | "installing" | "uptodate" | "notready" | "error";

// The pending Update handle is a class instance from the plugin - kept outside
// zustand state (not serializable / not for rendering).
let pending: Update | null = null;
// Dev preview of the update flow (Settings → Developer / dev menu): fake
// version + fake download progress, never touches the real updater.
let simulated = false;
let simCount = 0;
let stopWaiting: (() => void) | null = null;

/** Transfers you started that are still moving - an update download waits for them. */
const transfersBusy = () => {
  const t = useTransfers.getState();
  return t.jobs.some((j) => !j.finished && !j.cancelled) || t.queue.some((q) => !q.paused);
};

interface UpdaterState {
  phase: UpdatePhase;
  version: string;
  notes: string;
  downloaded: number;
  total: number;
  /** What went wrong, in plain words; `errorDetail` is the original message. */
  error: string;
  errorDetail: string;
  /** "Later" on the ready card: hidden until the next version (Settings still shows it). */
  dismissed: boolean;
  /** True when a manual check is running, so Settings can show feedback. */
  manual: boolean;

  /** Look for an update; a new one starts downloading in the background right away. */
  check: (manual?: boolean) => Promise<void>;
  /** Install the downloaded update and restart FDM. */
  install: () => Promise<void>;
  /** Start a waiting update's download now, without waiting for transfers. */
  downloadNow: () => Promise<void>;
  dismiss: () => void;
  /** Dev: walk through the update UI with a fake release (nothing installs). */
  simulate: () => void;
}

export const useUpdater = create<UpdaterState>((set, get) => {
  /** Dev preview: fake a 48 MB download over ~4s. */
  const runSim = () => {
    const total = 48 * 1024 * 1024;
    set({ phase: "downloading", downloaded: 0, total });
    const t = window.setInterval(() => {
      const next = Math.min(total, get().downloaded + total / 40);
      set({ downloaded: next });
      if (next >= total) {
        window.clearInterval(t);
        set({ phase: "ready" });
      }
    }, 100);
  };

  /** Download the pending update in the background; ends at "ready". */
  const download = async () => {
    stopWaiting?.();
    stopWaiting = null;
    if (!pending) return;
    set({ phase: "downloading", downloaded: 0, total: 0, error: "" });
    try {
      await pending.download((event) => {
        if (event.event === "Started") set({ total: event.data.contentLength ?? 0 });
        else if (event.event === "Progress") set((s) => ({ downloaded: s.downloaded + event.data.chunkLength }));
      });
      set((s) => ({ phase: "ready", downloaded: s.total || s.downloaded, total: s.total || s.downloaded }));
    } catch (e) {
      fail(e);
    }
  };
  const fail = (e: unknown) => {
    const p = explainUpdateError(e);
    console.warn("Update:", p.detail);
    set({ phase: "error", error: p.text, errorDetail: p.detail });
  };

  return {
    phase: "idle",
    version: "",
    notes: "",
    downloaded: 0,
    total: 0,
    error: "",
    errorDetail: "",
    dismissed: false,
    manual: false,

    check: async (manual = false) => {
      const ph = get().phase;
      // Never interrupt a download or an install, and keep a downloaded update ready.
      if (ph === "downloading" || ph === "installing" || ph === "ready" || ph === "waiting" || simulated) return;
      set({ phase: "checking", error: "", manual });
      try {
        const update = await check();
        if (update) {
          const isNew = update.version !== get().version;
          pending = update;
          set({ version: update.version, notes: update.body ?? "", dismissed: isNew ? false : get().dismissed });
          if (transfersBusy()) {
            // Don't share the connection with your transfers - start once they're done.
            set({ phase: "waiting" });
            stopWaiting?.();
            stopWaiting = useTransfers.subscribe(() => {
              if (get().phase === "waiting" && !transfersBusy()) void download();
            });
          } else {
            await download();
          }
        } else {
          set({ phase: "uptodate" });
        }
      } catch (e) {
        // No updater runtime (e.g. dev/test) or network error. Stay quiet on auto.
        const p = explainUpdateError(e);
        if (p.notReady) set({ phase: "notready", error: "", errorDetail: p.detail });
        else if (manual) fail(e);
        else set({ phase: "idle" });
      } finally {
        set({ manual: false });
      }
    },

    install: async () => {
      if (simulated) {
        set({ phase: "installing" });
        await new Promise((r) => setTimeout(r, 2200));
        simulated = false;
        set({ phase: "idle", downloaded: 0, total: 0 });
        return;
      }
      if (!pending) return;
      if (get().phase !== "ready") await download();
      if (get().phase !== "ready") return;
      set({ phase: "installing" });
      let prepared = false;
      try {
        // Stop FDM's helper processes, THEN install. On Windows the installer replaces rclone.exe /
        // rqbit.exe and the updater ends this process right after launching it (skipping the normal
        // quit cleanup) - so a still-running rclone used to stay alive and locked.
        await invoke("prepare_for_update").catch(() => {});
        prepared = true;
        // Remember this version's notes so What's new shows them after the restart.
        recordAppUpdate(get().version, get().notes);
        await pending.install();
        await relaunch();
      } catch (e) {
        fail(e);
        // Helpers were already stopped - restart so FDM isn't left without rclone.
        if (prepared) await relaunch().catch(() => {});
      }
    },

    downloadNow: async () => {
      if (simulated && get().phase === "waiting") return runSim();
      if (get().phase === "waiting" || get().phase === "error") await download();
    },

    dismiss: () => set({ dismissed: true }),

    simulate: () => {
      const ph = get().phase;
      if (ph === "downloading" || ph === "installing") return;
      simulated = true;
      set({ version: `9.9.${++simCount}`, notes: "Preview release", downloaded: 0, total: 0, dismissed: false, error: "" });
      // With transfers running, preview the "waiting" card first (Download now continues it).
      if (transfersBusy()) set({ phase: "waiting" });
      else runSim();
    },
  };
});
