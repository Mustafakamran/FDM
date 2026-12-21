import { listen } from "@tauri-apps/api/event";
import { create } from "zustand";
import { linkCopyList, linkCopyStart, linkCopyStop, type LinkCopy, type NotionProject } from "../lib/tauri/projects";

/** A link to show in the link browser, with what's known of it already. */
export interface OpenedLink { url: string; name?: string; project?: NotionProject }

interface LinkCopies {
  /** The link that's open in the link browser. */
  open: OpenedLink | null;
  show: (link: OpenedLink | null) => void;
  /** Copies going on. */
  running: LinkCopy[];
  start: (url: string, accountId: string, folder: string) => Promise<void>;
  stop: (id: number) => void;
  take: (c: LinkCopy) => void;
}

export const useLinkCopies = create<LinkCopies>((set) => ({
  open: null,
  show: (open) => set({ open }),
  running: [],
  start: async (url, accountId, folder) => {
    const c = await linkCopyStart(url, accountId, folder);
    // An event may have been quicker.
    set((s) => (s.running.some((x) => x.id === c.id) ? s : { running: [...s.running, c] }));
  },
  stop: (id) => void linkCopyStop(id).catch(() => {}),
  take: (c) => set((s) => {
    const rest = s.running.filter((x) => x.id !== c.id);
    if (c.state !== "running") return { running: rest };
    const at = s.running.findIndex((x) => x.id === c.id);
    return { running: at < 0 ? [...rest, c] : s.running.map((x) => (x.id === c.id ? c : x)) };
  }),
}));

/** Follow the copies; `onEnd` hears how each one ended. Returns how to stop. */
export function followLinkCopies(onEnd: (c: LinkCopy) => void): () => void {
  let off: (() => void) | undefined;
  let gone = false;
  void linkCopyList().then((l) => (l ?? []).forEach(useLinkCopies.getState().take)).catch(() => {});
  listen<LinkCopy>("link-copy", (e) => {
    useLinkCopies.getState().take(e.payload);
    if (e.payload.state !== "running") onEnd(e.payload);
  }).then((f) => (gone ? f() : (off = f))).catch(() => {});
  return () => { gone = true; off?.(); };
}
