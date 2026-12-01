/**
 * TimerOS panel glyph: a window outline with a filled pane on one side. The
 * pane is full while its panel is open and slides narrower when it's closed,
 * so every panel toggle (sidebar, details, transfers drawer) reads the same.
 */
export function PaneGlyph({ side = "left", open, size = 17 }: { side?: "left" | "right" | "bottom"; open: boolean; size?: number }) {
  const pane =
    side === "left"
      ? { x: 3.5, y: 4.5, width: 4, height: 9 }
      : side === "right"
        ? { x: 10.5, y: 4.5, width: 4, height: 9 }
        : { x: 3.5, y: 9.75, width: 11, height: 3.75 };
  return (
    <svg className={`pane-ico pane-${side} ${open ? "" : "c"}`} width={size} height={size} viewBox="0 0 18 18" fill="none" aria-hidden>
      <rect x="1.75" y="2.75" width="14.5" height="12.5" rx="3" stroke="currentColor" strokeWidth="1.5" />
      <rect className="pane" {...pane} rx="1.2" fill="currentColor" />
    </svg>
  );
}
