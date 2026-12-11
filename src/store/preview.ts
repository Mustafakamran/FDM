import { create } from "zustand";
import type { ReviewTarget } from "./app";

interface PreviewState {
  /** The file open in the viewer, plus the folder's other viewable files so
   *  ← / → can step through them. */
  current: { accountId: string; target: ReviewTarget; list: ReviewTarget[] } | null;
  /** The viewer's right sidebar: file details, or the reviewer (comments + PDF). */
  tab: "details" | "review";
  open: (accountId: string, target: ReviewTarget, list?: ReviewTarget[], tab?: "details" | "review") => void;
  setTab: (tab: "details" | "review") => void;
  /** Move to the previous (-1) / next (+1) file in the list. */
  step: (dir: -1 | 1) => void;
  close: () => void;
}

/**
 * File viewer state - double-click (or Preview) on a file opens it in the
 * viewer overlay (PreviewOverlay.tsx). Review opens the same viewer with its Review
 * sidebar (comments + PDF export).
 */
export const usePreview = create<PreviewState>((set, get) => ({
  current: null,
  tab: "details",
  open: (accountId, target, list, tab) =>
    set((s) => ({ current: { accountId, target, list: list?.length ? list : [target] }, tab: tab ?? (s.current ? s.tab : "details") })),
  setTab: (tab) => set({ tab }),
  step: (dir) => {
    const cur = get().current;
    if (!cur || cur.list.length < 2) return;
    const i = cur.list.findIndex((t) => t.path === cur.target.path);
    const next = cur.list[(i + dir + cur.list.length) % cur.list.length];
    set({ current: { ...cur, target: next } });
  },
  close: () => set({ current: null }),
}));
