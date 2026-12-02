import { useState } from "react";
import { formatBytes } from "../../lib/format";

export interface StorageSegment {
  label: string;
  bytes: number;
  color: string;
}

const FREE_COLOR = "var(--well)";

/**
 * A storage bar in the spirit of macOS's: rounded segments split by a hairline, a free-space track at
 * the end, and a popover on every part (free included) with its size and share of the drive. Parts
 * with nothing in them are left out of the bar and the legend.
 */
export function StorageBar({ label, total, free, segments }: { label: string; total: number; free: number; segments: StorageSegment[] }) {
  const parts = [
    ...segments.filter((s) => s.bytes > 0),
    { label: "Free", bytes: Math.max(0, free), color: FREE_COLOR },
  ].filter((s) => s.bytes > 0);
  const [hover, setHover] = useState<number | null>(null);
  const share = (b: number) => (total > 0 ? (b / total) * 100 : 0);
  const pctText = (b: number) => {
    const p = share(b);
    return p > 0 && p < 1 ? "<1%" : `${Math.round(p)}%`;
  };

  // Popover anchored over the hovered part's middle.
  let left = 0;
  let anchor = 0;
  parts.forEach((p, i) => {
    if (i === hover) anchor = left + share(p.bytes) / 2;
    left += share(p.bytes);
  });
  const h = hover != null ? parts[hover] : null;

  return (
    <div className="flex flex-col gap-3">
      <div className="relative">
        <div
          className="flex h-[22px] gap-px overflow-hidden rounded-[7px] bg-[var(--well)] shadow-[inset_0_0_0_1px_var(--edge)]"
          role="img"
          aria-label={`${label}: ${formatBytes(total - free)} used of ${formatBytes(total)}`}
          onMouseLeave={() => setHover(null)}
        >
          {parts.map((p, i) => (
            <div
              key={p.label}
              aria-label={`${p.label}: ${formatBytes(p.bytes)}`}
              onMouseEnter={() => setHover(i)}
              className="h-full min-w-[3px] transition-[filter,opacity] duration-150"
              style={{
                width: `${share(p.bytes)}%`,
                background: p.color,
                opacity: hover != null && hover !== i ? 0.55 : 1,
                filter: hover === i ? "brightness(1.08)" : undefined,
              }}
            />
          ))}
        </div>
        {h && (
          <div
            role="tooltip"
            className="pointer-events-none absolute bottom-[calc(100%+8px)] z-20 min-w-[170px] -translate-x-1/2 rounded-[var(--r-inner)] bg-[var(--raised)] px-3 py-2.5 shadow-[var(--shadow-pop)]"
            style={{ left: `clamp(85px, ${anchor}%, calc(100% - 85px))` }}
          >
            <div className="flex items-center gap-2 text-[12.5px] font-medium text-[var(--ink)]">
              <i
                aria-hidden
                className="inline-block h-2.5 w-2.5 rounded-[3px]"
                style={{ background: h.color, boxShadow: h.color === FREE_COLOR ? "inset 0 0 0 1px var(--edge-strong)" : undefined }}
              />
              {h.label}
            </div>
            <div className="tnum mt-1 text-[15px] font-semibold tracking-[-0.01em] text-[var(--ink)]">{formatBytes(h.bytes)}</div>
            <div className="tnum text-[11.5px] text-[var(--faint)]">{pctText(h.bytes)} of {formatBytes(total)}</div>
          </div>
        )}
      </div>
      <ul className="flex flex-wrap gap-x-5 gap-y-1.5 text-[12.5px] text-[var(--mut)]">
        {parts.map((p) => (
          <li key={p.label} className="inline-flex items-center gap-2">
            <i
              aria-hidden
              className="inline-block h-2.5 w-2.5 rounded-[3px]"
              style={{ background: p.color, boxShadow: p.color === FREE_COLOR ? "inset 0 0 0 1px var(--edge-strong)" : undefined }}
            />
            {p.label}
            <span className="tnum font-medium text-[var(--ink)]">{formatBytes(p.bytes)}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
