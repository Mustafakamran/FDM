import { useCallback, useState } from "react";

/**
 * Where to place a row's hover actions, in three states (measured per row):
 *  - "fixed"  - the name clears the reserved zone, so anchor the cluster at a
 *               fixed ~64% centre (no shift row-to-row).
 *  - "inline" - the name passes the fixed centre but there's still room on the
 *               row after it: slide the cluster right, just past the name.
 *  - "flyout" - no room left on the row (very long name / narrow list): lift the
 *               cluster into a tab above the row.
 * Returns the computed `left` (px, cell-relative) for inline/flyout.
 */
export const ACTION_CENTER = 0.64;
export const ACTION_W = 156; // approx cluster width (widest: 6 file icons)
export function useActionMode(nameRef: React.RefObject<HTMLElement | null>, cellRef: React.RefObject<HTMLElement | null>) {
  // `left` is null until the row is first measured (see actionStyle).
  const [state, setState] = useState<{ mode: "fixed" | "inline" | "flyout"; left: number | null }>({ mode: "fixed", left: null });
  // Measured LAZILY - only when the pointer enters the row (the actions are
  // only visible on hover). Measuring every row on mount forced one layout
  // pass per row and made opening a big folder hitch for ~a second.
  const measure = useCallback(() => {
    const name = nameRef.current, cell = cellRef.current;
    if (!name || !cell) return;
    const cw = cell.clientWidth;
    const nameRight = name.getBoundingClientRect().right - cell.getBoundingClientRect().left;
    const center = ACTION_CENTER * cw;
    const fixedLeft = center - ACTION_W / 2;
    const PAD = 14, RPAD = 10;
    let next: { mode: "fixed" | "inline" | "flyout"; left: number };
    if (nameRight + PAD <= fixedLeft) next = { mode: "fixed", left: fixedLeft };
    else {
      const left = nameRight + PAD;
      next = left + ACTION_W <= cw - RPAD ? { mode: "inline", left } : { mode: "flyout", left: Math.max(RPAD, cw - ACTION_W - RPAD) };
    }
    setState((p) => (p.mode === next.mode && p.left === next.left ? p : next));
  }, [nameRef, cellRef]);
  return { ...state, measure };
}

/**
 * Style for the hover-action cluster. The row's hover highlight is switched on straight in the
 * DOM (use-row-hover), a frame before React has measured where the cluster goes - so until
 * then it's kept invisible at its usual spot instead of flashing at the row's start.
 */
export function actionStyle(a: { left: number | null }): React.CSSProperties {
  return a.left === null ? { left: `calc(${ACTION_CENTER * 100}% - ${ACTION_W / 2}px)`, visibility: "hidden" } : { left: a.left };
}
