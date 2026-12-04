export interface VirtualRange {
  /** First index to render (inclusive). */
  start: number;
  /** Last index to render (exclusive). */
  end: number;
}

/**
 * Visible row-index range for fixed-height row virtualization, padded by
 * `overscan` rows on each side so a fast scroll doesn't show a blank flash
 * before new rows mount. Degenerates to "render everything" whenever the
 * measurements aren't ready yet (rowHeight/viewportHeight of 0) or the list
 * already fits - callers never need a separate small-list code path.
 */
export function computeVirtualRange(
  scrollTop: number,
  viewportHeight: number,
  rowHeight: number,
  itemCount: number,
  overscan = 8,
): VirtualRange {
  if (itemCount <= 0 || rowHeight <= 0 || viewportHeight <= 0) return { start: 0, end: itemCount };
  const start = Math.max(0, Math.floor(scrollTop / rowHeight) - overscan);
  const end = Math.min(itemCount, Math.ceil((scrollTop + viewportHeight) / rowHeight) + overscan);
  return { start, end };
}

/** How many times a list may correct its row height before it stops (per folder). */
export const MAX_ROW_HEIGHT_FIXES = 3;

/**
 * The row height a virtual list should use, from the heights of the rows it has rendered: the most
 * common one (rounded to half a pixel), so an odd taller row - say one with a progress bar - first
 * in view doesn't decide it. Null when nothing should change: no rows, already right, or the list
 * has corrected itself enough times (re-measuring after each change could otherwise loop forever,
 * which React stops by crashing the app).
 */
export function nextRowHeight(current: number, heights: number[], fixesSoFar: number): number | null {
  if (fixesSoFar >= MAX_ROW_HEIGHT_FIXES) return null;
  const counts = new Map<number, number>();
  for (const h of heights) {
    if (!(h > 0)) continue;
    const k = Math.round(h * 2) / 2;
    counts.set(k, (counts.get(k) ?? 0) + 1);
  }
  let best: number | null = null;
  let n = 0;
  for (const [k, c] of counts) if (c > n) [best, n] = [k, c];
  if (best == null || Math.abs(best - current) <= 0.5) return null;
  return best;
}
