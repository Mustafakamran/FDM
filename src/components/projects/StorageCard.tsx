import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { ChevronDown } from "lucide-react";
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
 * The drive's storage, like the card in macOS's Storage settings: its name and what's used, one joined bar
 * with the free space at the end, and what the colours are. Pointing at a part shows its size and share.
 * Folded, it's one slim line. Parts with nothing in them are left out.
 */
export function StorageCard({ label, title, total, free, segments, open, onToggle, note }: {
  label: string;
  /** Tooltip on the name. */
  title?: string;
  total: number;
  free: number;
  segments: StorageSegment[];
  open: boolean;
  onToggle: () => void;
  /** Beside the colours, e.g. how far measuring is. */
  note?: ReactNode;
}) {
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
  const tip = hover != null && h != null;
  // A fixed position goes stale once the page scrolls: hide the popover then.
  useEffect(() => {
    if (!tip) return;
    const close = () => setHover(null);
    window.addEventListener("scroll", close, true);
    window.addEventListener("resize", close);
    return () => {
      window.removeEventListener("scroll", close, true);
      window.removeEventListener("resize", close);
    };
  }, [tip]);
  const HALF = 85; // half the popover's min width: keep it from hanging past the bar's ends
  const x = Math.min(Math.max((rect.width * anchor) / 100, HALF), Math.max(HALF, rect.width - HALF));
  const tipStyle = {
    "--x": `${Math.round(anchor * 100) / 100}%`,
    position: "fixed",
    left: rect.left + x,
    top: rect.top - 8,
    opacity: tip ? 1 : 0,
    transform: `translate(-50%, -100%) translateY(${tip ? 0 : 4}px)`,
    transition: `${glide && tip ? "left 0.28s var(--side-ease), " : ""}opacity 0.16s ease, transform 0.16s ease`,
  } as CSSProperties;

  // The little bounce is an answer to a click: not when the page opens.
  const [moved, setMoved] = useState(false);
  const toggle = () => {
    setMoved(true);
    onToggle();
  };
  const used = <span className="tnum shrink-0 text-[13px] text-[var(--mut)]">{formatBytes(Math.max(0, total - free))} of {formatBytes(total)} used</span>;
  return (
    <div
      className={`storage-card ${open ? "is-open" : ""} ${moved ? "has-moved" : ""}`}
      // A double-click anywhere on it, except on what does something by itself.
      onDoubleClick={(e) => { if (!(e.target as HTMLElement).closest("button,[data-part]")) toggle(); }}
    >
      <div className="flex h-[34px] items-center gap-3">
        {open ? (
          <div data-copy={label} title={title} className="min-w-0 flex-1 select-text truncate text-[13.5px] font-semibold text-[var(--ink)]">{label}</div>
        ) : (
          <button className="storage-bar is-mini min-w-0 flex-1" aria-label={`Show what fills ${label}`} onClick={toggle}>
            {parts.map((p) => <span key={p.label} className="storage-part" style={{ flex: `${p.bytes} 1 0`, background: p.color }} />)}
          </button>
        )}
        {used}
        <button className="icon-btn -mr-1.5 !h-[26px] !w-[26px]" aria-expanded={open} aria-label={open ? "Fold storage" : "Unfold storage"} data-tip={open ? "Fold" : "What fills this drive"} onClick={toggle}>
          <ChevronDown size={15} className={`transition-transform duration-300 ${open ? "rotate-180" : ""}`} />
        </button>
      </div>
      <div className="storage-fold" inert={!open}>
        <div className="min-h-0 overflow-hidden">
          <div
            ref={barRef}
            className="storage-bar"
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
                data-part={p.onPick ? "" : undefined}
                className={`storage-part ${p.onPick ? "cursor-pointer" : ""}`}
                style={{
                  flex: `${p.bytes} 1 0`,
                  background: p.color,
                  opacity: (hover != null ? hover !== i : anyPicked && !p.picked) ? 0.45 : 1,
                  filter: hover === i ? "brightness(1.08)" : undefined,
                }}
              />
            ))}
          </div>
          <ul className="-mx-1.5 flex flex-wrap items-center pb-2.5 pt-2 text-[12.5px] text-[var(--mut)]">
            {parts.map((p, i) => {
              const body = (
                <>
                  <i aria-hidden className="inline-block h-2 w-2 rounded-full" style={{ background: p.color, boxShadow: p.color === FREE_COLOR ? "inset 0 0 0 1px var(--edge-strong)" : undefined }} />
                  {p.label}
                </>
              );
              return (
                <li key={p.label} onMouseEnter={() => enter(i)} onMouseLeave={() => setHover(null)}>
                  {p.onPick ? (
                    <button aria-pressed={!!p.picked} aria-label={`${p.label}, ${formatBytes(p.bytes)}`} onClick={p.onPick} className={`storage-key ${p.picked ? "is-on" : ""}`}>{body}</button>
                  ) : (
                    <span className="storage-key">{body}</span>
                  )}
                </li>
              );
            })}
            {note && <li role="status" className="tnum px-1.5 text-[12px] text-[var(--faint)]">{note}</li>}
          </ul>
        </div>
      </div>
        {h &&
          createPortal(
          <div
            role="tooltip"
            aria-hidden={!tip}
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
  );
}
