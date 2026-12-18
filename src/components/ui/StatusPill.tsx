import type { ReactNode, Ref } from "react";
import { ChevronDown } from "lucide-react";

interface Props {
  icon: ReactNode;
  title: string;
  /** What it's doing right now. Left out once it's finished. */
  detail?: string;
  /** How far along (0 to 1), or null while that isn't known. */
  fraction?: number | null;
  /** Still going: the ring around the icon shows how far. */
  running?: boolean;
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

/**
 * Work going on in the background, at the top centre: the same size and shape as the pop-up
 * notifications (ToastHost). It opens downwards to show the details.
 */
export function StatusPill({ icon, title, detail, fraction = null, running = true, open, onToggle, label, action, className = "", innerRef, children }: Props) {
  return (
    <div ref={innerRef} className={`sync-pill ${open ? "is-open" : ""} ${className}`} role="status" aria-live="polite">
      <div className="flex items-center">
        <button className="sync-pill-head" onClick={onToggle} aria-expanded={open} aria-label={label}>
          <Ring fraction={running ? fraction : 1} busy={running && fraction == null}>{icon}</Ring>
          <span className="min-w-0 flex-1">
            <span className="sync-pill-title">{title}</span>
            {detail && <span className="sync-pill-detail">{detail}</span>}
          </span>
          {running && fraction != null && <span className="sync-pill-pct">{Math.round(fraction * 100)}%</span>}
          <ChevronDown size={13} className={`shrink-0 text-[var(--mut)] transition-transform duration-200 ${open ? "rotate-180" : ""}`} aria-hidden />
        </button>
        {action && <span className="grid shrink-0 place-items-center pr-3">{action}</span>}
      </div>
      {/* Always there, so it can unfold and fold (grid rows), like the search results. */}
      <div className="sync-pill-body" aria-hidden={!open} inert={!open}>
        <div>{children}</div>
      </div>
    </div>
  );
}

/** Progress drawn around the icon; it spins while the total isn't known yet. */
function Ring({ fraction, busy, children }: { fraction: number | null; busy: boolean; children: ReactNode }) {
  const R = 13;
  const C = 2 * Math.PI * R;
  return (
    <span className="relative grid h-[30px] w-[30px] shrink-0 place-items-center" aria-hidden>
      <svg viewBox="0 0 30 30" className={`absolute inset-0 -rotate-90 ${busy ? "animate-spin" : ""}`}>
        <circle cx="15" cy="15" r={R} fill="none" stroke="var(--well)" strokeWidth="2.5" />
        <circle
          cx="15" cy="15" r={R} fill="none" stroke="var(--acc)" strokeWidth="2.5" strokeLinecap="round"
          strokeDasharray={`${(fraction ?? 0.28) * C} ${C}`}
          style={{ transition: "stroke-dasharray 0.4s var(--ease-out)" }}
        />
      </svg>
      {children}
    </span>
  );
}
