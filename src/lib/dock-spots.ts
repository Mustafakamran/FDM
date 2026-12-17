import { loadRaw, saveRaw } from "./persisted";

/** The four places the floating Transfers drawer can sit. */
export const DOCK_SPOTS = ["bottom-left", "bottom-center", "bottom-right", "middle-right"] as const;
export type DockSpot = (typeof DOCK_SPOTS)[number];

/** Where the screens draw their cards (window px): right of the sidebar, under the top bar. */
export interface DockArea {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

/** Distance kept from the content area's edges. */
export const DOCK_INSET = 4;

/** Top-left corner of something `size` big, docked at `spot`. */
export function spotRect(spot: DockSpot, a: DockArea, size: { w: number; h: number }): { left: number; top: number } {
  const bottom = a.bottom - DOCK_INSET - size.h;
  const right = a.right - DOCK_INSET - size.w;
  switch (spot) {
    case "bottom-left":
      return { left: a.left + DOCK_INSET, top: bottom };
    case "bottom-center":
      return { left: Math.round((a.left + a.right - size.w) / 2), top: bottom };
    case "bottom-right":
      return { left: right, top: bottom };
    case "middle-right":
      return { left: right, top: Math.round((a.top + a.bottom - size.h) / 2) };
  }
}

/** The spot closest to where it was let go. */
export function nearestSpot(at: { left: number; top: number }, a: DockArea, size: { w: number; h: number }): DockSpot {
  let best: DockSpot = "bottom-right";
  let bestD = Infinity;
  for (const s of DOCK_SPOTS) {
    const r = spotRect(s, a, size);
    const d = Math.hypot(r.left - at.left, r.top - at.top);
    if (d < bestD) {
      best = s;
      bestD = d;
    }
  }
  return best;
}

const KEY = "transfer_dock_v1";

export function loadSpot(): DockSpot {
  const v = loadRaw(KEY, "");
  return DOCK_SPOTS.find((s) => s === v) ?? "bottom-right";
}

export function saveSpot(spot: DockSpot): void {
  saveRaw(KEY, spot);
}
