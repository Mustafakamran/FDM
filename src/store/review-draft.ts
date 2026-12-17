import { create } from "zustand";
import type { Mark, MarkKind, Point } from "../lib/frame-marks";

export type ReviewTool = MarkKind | "pin";
export const MARK_COLORS = ["#ff453a", "#ffd60a", "#32d74b", "#ffffff"];

interface ReviewDraftState {
  /** The tool in hand on the video, if any. */
  tool: ReviewTool | null;
  color: string;
  /** Marks drawn for the note being written, and the frame they're on. */
  shapes: Mark[];
  time: number;
  /** A pin just placed, waiting for its comment. */
  pin: { at: Point; time: number } | null;
  /** The note picked on the timeline, on the frame or in the list. */
  activeId: string | null;
  setTool: (tool: ReviewTool | null) => void;
  setColor: (color: string) => void;
  addShape: (m: Mark, time: number) => void;
  undo: () => void;
  clearShapes: () => void;
  setPin: (pin: { at: Point; time: number } | null) => void;
  setActive: (id: string | null) => void;
  reset: () => void;
}

const EMPTY = { tool: null, shapes: [], time: 0, pin: null, activeId: null };

/** What's being drawn or picked in the review right now, shared by the player and the side panel. */
export const useReviewDraft = create<ReviewDraftState>((set) => ({
  ...EMPTY,
  color: MARK_COLORS[0],
  setTool: (tool) => set({ tool, pin: null }),
  setColor: (color) => set({ color }),
  addShape: (m, time) => set((s) => ({ shapes: [...s.shapes, m], time: s.shapes.length ? s.time : time })),
  undo: () => set((s) => ({ shapes: s.shapes.slice(0, -1) })),
  clearShapes: () => set({ shapes: [] }),
  setPin: (pin) => set({ pin }),
  setActive: (activeId) => set({ activeId }),
  reset: () => set(EMPTY),
}));
