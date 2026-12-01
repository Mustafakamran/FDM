import { create } from "zustand";
import type { ReviewTarget } from "./app";

interface PreviewState {
  /** The file open in the viewer, plus the folder's other viewable files so
   *  ← / → can step through them. */
  current: { accountId: string; target: ReviewTarget; list: ReviewTarget[] } | null;
  open: (accountId: string, target: ReviewTarget, list?: ReviewTarget[]) => void;
  /** Move to the previous (-1) / next (+1) file in the list. */
  step: (dir: -1 | 1) => void;
  close: () => void;
}

/**
 * File viewer state - double-click (or Preview) on a file opens it in the
 * viewer overlay (PreviewOverlay.tsx). Distinct from the full reviewer
 * (right-click → Review), which lives in its own view.
 */
export const usePreview = create<PreviewState>((set, get) => ({
  current: null,
  open: (accountId, target, list) => set({ current: { accountId, target, list: list?.length ? list : [target] } }),
  step: (dir) => {
    const cur = get().current;
    if (!cur || cur.list.length < 2) return;
    const i = cur.list.findIndex((t) => t.path === cur.target.path);
    const next = cur.list[(i + dir + cur.list.length) % cur.list.length];
    set({ current: { ...cur, target: next } });
  },
  close: () => set({ current: null }),
}));
