import { useEffect, useRef, useState, type CSSProperties } from "react";
import { createPortal } from "react-dom";
import { formatBytes } from "../../lib/format";

export interface StorageSegment {
  label: string;
  bytes: number;
  color: string;
  /** Picks this part (the legend and the bar are then buttons). */
  onPick?: () => void;
  picked?: boolean;
}

const FREE_COLOR = "var(--well)";

/**
 * A storage bar in the spirit of macOS's: rounded parts with a little air between them, the free space
 * at the end, and a popover on every part (free included) with its size and share of the drive. Parts
 * with nothing in them are left out of the bar and the legend.
 */
export function StorageBar({ label, total, free, segments }: { label: string; total: number; free: number; segments: StorageSegment[] }) {
  const parts: StorageSegment[] = [
    ...segments.filter((s) => s.bytes > 0),
    { label: "Free", bytes: Math.max(0, free), color: FREE_COLOR },
  ].filter((s) => s.bytes > 0);
  const anyPicked = parts.some((p) => p.picked);
  const [hover, setHover] = useState<number | null>(null);
  // The last part hovered: the popover keeps showing it while it fades out, so it never empties mid-fade.
  const [shown, setShown] = useState<number | null>(null);
  // Glide only from one part to the next; the first hover lands in place instead of sweeping in.
  const [glide, setGlide] = useState(false);
  // The bar's place on screen: the popover is drawn over the whole window (a portal), so no scrolling
  // or rounded parent can cut it off.
  const barRef = useRef<HTMLDivElement>(null);
  const [rect, setRect] = useState<{ left: number; top: number; width: number }>({ left: 0, top: 0, width: 0 });
  const enter = (i: number) => {
    const r = barRef.current?.getBoundingClientRect();
    if (r) setRect({ left: r.left, top: r.top, width: r.width });
    setGlide(hover != null);
    setHover(i);
    setShown(i);
  };
  const share = (b: number) => (total > 0 ? (b / total) * 100 : 0);
  const pctText = (b: number) => {
    const p = share(b);
    return p > 0 && p < 1 ? "<1%" : `${Math.round(p)}%`;
  };

  // Popover anchored over the shown part's middle; it glides there rather than reappearing.
  let left = 0;
  let anchor = 0;
  parts.forEach((p, i) => {
    if (i === shown) anchor = left + share(p.bytes) / 2;
    left += share(p.bytes);
  });
  const h = shown != null ? parts[shown] : null;
  const open = hover != null && h != null;
  // A fixed position goes stale once the page scrolls: hide the popover then.
  useEffect(() => {
    if (!open) return;
    const close = () => setHover(null);
    window.addEventListener("scroll", close, true);
    window.addEventListener("resize", close);
    return () => {
      window.removeEventListener("scroll", close, true);
      window.removeEventListener("resize", close);
    };
  }, [open]);
  const HALF = 85; // half the popover's min width: keep it from hanging past the bar's ends
  const x = Math.min(Math.max((rect.width * anchor) / 100, HALF), Math.max(HALF, rect.width - HALF));
  const tipStyle = {
    "--x": `${Math.round(anchor * 100) / 100}%`,
    position: "fixed",
    left: rect.left + x,
    top: rect.top - 8,
    opacity: open ? 1 : 0,
    transform: `translate(-50%, -100%) translateY(${open ? 0 : 4}px)`,
    transition: `${glide && open ? "left 0.28s var(--side-ease), " : ""}opacity 0.16s ease, transform 0.16s ease`,
  } as CSSProperties;

  return (
    <div className="flex flex-col gap-3">
      <div className="relative">
        <div
          ref={barRef}
          className="flex h-[22px] gap-[3px]"
          role="img"
          aria-label={`${label}: ${formatBytes(total - free)} used of ${formatBytes(total)}`}
          onMouseLeave={() => setHover(null)}
        >
          {parts.map((p, i) => (
            <div
              key={p.label}
              aria-label={`${p.label}: ${formatBytes(p.bytes)}`}
              onMouseEnter={() => enter(i)}
              onClick={p.onPick}
              className={`storage-part ${p.onPick ? "cursor-pointer" : ""}`}
              style={{
                flex: `${p.bytes} 1 0`,
                background: p.color,
                boxShadow: p.color === FREE_COLOR ? "inset 0 0 0 1px var(--edge)" : undefined,
                opacity: (hover != null ? hover !== i : anyPicked && !p.picked) ? 0.45 : 1,
                filter: hover === i ? "brightness(1.08)" : undefined,
              }}
            />
          ))}
        </div>
        {h &&
          createPortal(
          <div
            role="tooltip"
            aria-hidden={!open}
            className="pointer-events-none z-[60] min-w-[170px] rounded-[var(--r-inner)] bg-[var(--raised)] px-3 py-2.5 shadow-[var(--shadow-pop)]"
            style={tipStyle}
          >
            <div className="flex items-center gap-2 text-[12.5px] font-medium text-[var(--ink)]">
              <i
                aria-hidden
                className="inline-block h-2.5 w-2.5 rounded-[3px] transition-[background] duration-200"
                style={{ background: h.color, boxShadow: h.color === FREE_COLOR ? "inset 0 0 0 1px var(--edge-strong)" : undefined }}
              />
              {h.label}
            </div>
            <div className="tnum mt-1 text-[15px] font-semibold tracking-[-0.01em] text-[var(--ink)]">{formatBytes(h.bytes)}</div>
            <div className="tnum text-[11.5px] text-[var(--faint)]">{pctText(h.bytes)} of {formatBytes(total)}</div>
          </div>,
            document.body,
          )}
      </div>
      <ul className="-mx-2 -mb-1 flex flex-wrap gap-x-1 gap-y-1 text-[12.5px] text-[var(--mut)]">
        {parts.map((p) => {
          const body = (
            <>
              <i
                aria-hidden
                className="inline-block h-2.5 w-2.5 rounded-[3px]"
                style={{ background: p.color, boxShadow: p.color === FREE_COLOR ? "inset 0 0 0 1px var(--edge-strong)" : undefined }}
              />
              {p.label}
              <span className="tnum font-medium text-[var(--ink)]">{formatBytes(p.bytes)}</span>
            </>
          );
          return (
            <li key={p.label}>
              {p.onPick ? (
                <button aria-pressed={!!p.picked} onClick={p.onPick} className={`storage-key ${p.picked ? "is-on" : ""}`}>{body}</button>
              ) : (
                <span className="storage-key">{body}</span>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
