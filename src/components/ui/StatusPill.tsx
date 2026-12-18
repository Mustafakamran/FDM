import { useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode, type Ref } from "react";
import { ChevronDown } from "lucide-react";

interface Props {
  icon: ReactNode;
  title: string;
  /** What it's doing right now; with it comes the bar. Left out once it's finished. */
  detail?: string;
  /** How far along (0 to 1), or null while that isn't known. */
  fraction?: number | null;
  /** A quieter second line. It never widens the pill: whatever doesn't fit is cut off. */
  sub?: string;
  open: boolean;
  onToggle: () => void;
  label: string;
  /** A button of its own beside the chevron (Stop). */
  action?: ReactNode;
  className?: string;
  innerRef?: Ref<HTMLDivElement>;
  /** What unfolds beneath. */
  children: ReactNode;
}

/** The head's padding, gap and chevron around the label. */
const HEAD_EXTRA = 14 + 10 + 13 + 13;
const ACTION_W = 30;

/** Work going on in the background, as a pill at the top centre that opens to show the details. */
export function StatusPill({ icon, title, detail, fraction = null, sub, open, onToggle, label, action, className = "", innerRef, children }: Props) {
  // Closed, the pill is exactly as wide as what it says. Measured, so the width can glide from one
  // text to the next (and out to the open size) instead of jumping.
  const text = useRef<HTMLSpanElement>(null);
  const [fit, setFit] = useState<number>();
  useLayoutEffect(() => {
    const el = text.current;
    if (!el) return;
    const measure = () => setFit(el.offsetWidth);
    measure();
    const size = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
    size?.observe(el);
    return () => size?.disconnect();
  }, []);

  const extra = HEAD_EXTRA + (action ? ACTION_W : 0);
  // Opening only ever grows it, however long the label is.
  const openW = Math.max(440, (fit ?? 0) + extra);
  return (
    <div
      ref={innerRef}
      className={`sync-pill ${open ? "is-open" : ""} ${className}`}
      style={{ width: open ? openW : fit ? fit + extra : undefined, "--sync-open-w": `${openW}px` } as CSSProperties}
      role="status"
      aria-live="polite"
    >
      <div className="flex items-center">
        <button className={`sync-pill-head ${sub ? "has-sub" : ""}`} onClick={onToggle} aria-expanded={open} aria-label={label}>
          <span className="sync-pill-lines">
          <span ref={text} className="sync-pill-label">
            {icon}
            <span className="sync-pill-title">{title}</span>
            {detail && (
              <>
                <span className="sync-pill-detail">{detail}</span>
                <span className="sync-pill-bar" aria-hidden>
                  <span className={fraction == null ? "is-busy" : ""} style={fraction == null ? undefined : { width: `${Math.round(fraction * 100)}%` }} />
                </span>
              </>
            )}
          </span>
          {sub && <span className="sync-pill-sub">{sub}</span>}
          </span>
          <ChevronDown size={13} className={`shrink-0 text-[var(--mut)] transition-transform duration-200 ${open ? "rotate-180" : ""}`} aria-hidden />
        </button>
        {action && <span className="grid shrink-0 place-items-center pr-2">{action}</span>}
      </div>
      {/* Always there, so it can unfold and fold (grid rows), like the search results. */}
      <div className="sync-pill-body" aria-hidden={!open} inert={!open}>
        <div>{children}</div>
      </div>
    </div>
  );
}
