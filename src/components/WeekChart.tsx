import { useEffect, useMemo, useRef, useState } from "react";
import { BarChart3, LineChart } from "lucide-react";
import { formatBytes } from "../lib/format";
import { loadRaw, saveRaw } from "../lib/persisted";
import { CardHead } from "./ui";

const DAY = 86_400_000;
const VIEW_KEY = "week_chart_view";
const H = 190;

interface Day {
  label: string;
  full: string;
  bytes: number;
  files: number;
  today: boolean;
}

/**
 * Monotone cubic (Fritsch-Carlson) → bezier: curves through each day without overshooting, so a
 * day with nothing downloaded stays on the baseline instead of dipping below it.
 */
export function monotonePath(p: [number, number][]): string {
  const n = p.length;
  if (n < 2) return "";
  const dx: number[] = [], m: number[] = [];
  for (let i = 0; i < n - 1; i++) {
    dx.push(p[i + 1][0] - p[i][0]);
    m.push((p[i + 1][1] - p[i][1]) / dx[i]);
  }
  const t: number[] = [m[0]];
  for (let i = 1; i < n - 1; i++) t.push(m[i - 1] * m[i] <= 0 ? 0 : (m[i - 1] + m[i]) / 2);
  t.push(m[n - 2]);
  for (let i = 0; i < n - 1; i++) {
    if (m[i] === 0) {
      t[i] = 0;
      t[i + 1] = 0;
      continue;
    }
    const a = t[i] / m[i], b = t[i + 1] / m[i], h = a * a + b * b;
    if (h > 9) {
      const k = 3 / Math.sqrt(h);
      t[i] = k * a * m[i];
      t[i + 1] = k * b * m[i];
    }
  }
  let d = `M ${p[0][0]} ${p[0][1]}`;
  for (let i = 0; i < n - 1; i++) {
    const h = dx[i] / 3;
    d += ` C ${p[i][0] + h} ${p[i][1] + t[i] * h} ${p[i + 1][0] - h} ${p[i + 1][1] - t[i + 1] * h} ${p[i + 1][0]} ${p[i + 1][1]}`;
  }
  return d;
}

/**
 * Downloads over the last seven days, as bars or a line. Bars grow in and the line draws itself in
 * whenever the view appears; hovering a day shows its date, size and file count.
 */
export function WeekChart({ history, now }: { history: { at: number; size: number }[]; now: Date }) {
  const days: Day[] = useMemo(() => {
    const start = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    return Array.from({ length: 7 }, (_, i) => {
      const from = start - (6 - i) * DAY;
      const items = history.filter((h) => h.at >= from && h.at < from + DAY);
      const d = new Date(from);
      return {
        label: d.toLocaleDateString(undefined, { weekday: "short" }),
        full: d.toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long" }),
        bytes: items.reduce((s, h) => s + h.size, 0),
        files: items.length,
        today: i === 6,
      };
    });
  }, [history, now]);
  const max = Math.max(1, ...days.map((d) => d.bytes));
  const total = days.reduce((s, d) => s + d.bytes, 0);

  const [view, setViewState] = useState<"bars" | "line">(() => (loadRaw(VIEW_KEY, "bars") === "line" ? "line" : "bars"));
  const setView = (v: "bars" | "line") => {
    setViewState(v);
    saveRaw(VIEW_KEY, v);
  };
  const [hover, setHover] = useState<number | null>(null);

  // Replay the entrance each time the view appears (bars grow, the line draws in).
  const [shown, setShown] = useState(false);
  useEffect(() => {
    setShown(false);
    let f2 = 0;
    const f1 = requestAnimationFrame(() => {
      f2 = requestAnimationFrame(() => setShown(true));
    });
    return () => {
      cancelAnimationFrame(f1);
      cancelAnimationFrame(f2);
    };
  }, [view]);

  const plot = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(600);
  useEffect(() => {
    const el = plot.current;
    if (!el) return;
    const measure = () => setW(Math.max(200, el.clientWidth));
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const colW = w / 7;
  const x = (i: number) => colW * i + colW / 2;
  const y = (b: number) => H - 6 - (b / max) * (H - 30);
  const pts = days.map((d, i) => [x(i), y(d.bytes)] as [number, number]);
  const line = monotonePath(pts);
  const area = `${line} L ${x(6)} ${H} L ${x(0)} ${H} Z`;
  const hd = hover != null ? days[hover] : null;

  return (
    <div className="ui-card">
      <CardHead
        title="Last 7 days"
        sub={`${formatBytes(total)} downloaded this week`}
        className="mb-4"
        actions={
          <div className="seg" role="group" aria-label="Chart style">
            <button className={view === "bars" ? "on" : ""} aria-pressed={view === "bars"} aria-label="Bars" onClick={() => setView("bars")}>
              <BarChart3 size={14} />
            </button>
            <button className={view === "line" ? "on" : ""} aria-pressed={view === "line"} aria-label="Line" onClick={() => setView("line")}>
              <LineChart size={14} />
            </button>
          </div>
        }
      />
      <div ref={plot} className="relative" style={{ height: H }} onMouseLeave={() => setHover(null)}>
        {[0, 1, 2, 3].map((g) => (
          <div key={g} className="absolute inset-x-0 border-t border-dashed border-[var(--edge)]" style={{ top: `${(g / 3) * 100}%` }} />
        ))}

        {view === "bars" ? (
          <div data-view="bars" className="absolute inset-0 flex items-end">
            {days.map((d, i) => (
              <div key={d.label} className="flex h-full flex-1 items-end justify-center px-[7px]">
                <div
                  className={`w-full max-w-[56px] rounded-[7px] transition-[height,opacity,filter] ease-[var(--ease-out)] ${d.bytes ? "bg-[var(--acc)]" : "bg-[var(--well)]"}`}
                  style={{
                    height: shown ? `${Math.max(d.bytes ? 4 : 2, (d.bytes / max) * 100)}%` : "0%",
                    transitionDuration: "900ms, 200ms, 200ms",
                    transitionDelay: shown ? `${i * 45}ms, 0ms, 0ms` : "0ms",
                    opacity: hover == null ? (d.today ? 1 : 0.82) : hover === i ? 1 : 0.4,
                    filter: hover === i ? "brightness(1.08)" : undefined,
                  }}
                />
              </div>
            ))}
          </div>
        ) : (
          <svg data-view="line" width={w} height={H} className="absolute inset-0 overflow-visible">
            <defs>
              <linearGradient id="week-fill" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0" stopColor="var(--acc)" stopOpacity="0.28" />
                <stop offset="1" stopColor="var(--acc)" stopOpacity="0" />
              </linearGradient>
            </defs>
            <path d={area} fill="url(#week-fill)" className="transition-opacity duration-700" style={{ opacity: shown ? 1 : 0 }} />
            <path
              d={line}
              fill="none"
              stroke="var(--acc)"
              strokeWidth={2.25}
              strokeLinecap="round"
              pathLength={1}
              strokeDasharray={1}
              style={{ strokeDashoffset: shown ? 0 : 1, transition: "stroke-dashoffset 1.1s var(--ease-out)" }}
            />
            {hover != null && (
              <line x1={x(hover)} x2={x(hover)} y1={0} y2={H} stroke="var(--edge-strong)" strokeDasharray="3 3" />
            )}
            {pts.map(([px, py], i) => (
              <circle
                key={i}
                cx={px}
                cy={py}
                r={hover === i ? 5 : days[i].today ? 4 : 3}
                fill={hover === i || days[i].today ? "var(--acc)" : "var(--panel)"}
                stroke="var(--acc)"
                strokeWidth={2}
                className="transition-[r,opacity] duration-300"
                style={{ opacity: shown ? 1 : 0, transitionDelay: shown ? `${300 + i * 60}ms` : "0ms" }}
              />
            ))}
          </svg>
        )}

        {/* Hover targets: one column per day, on top of either view. */}
        <div className="absolute inset-0 flex">
          {days.map((d, i) => (
            <div key={d.label} data-testid="week-day" className="h-full flex-1" onMouseEnter={() => setHover(i)} />
          ))}
        </div>

        {hd && hover != null && (
          <div
            role="tooltip"
            className="pointer-events-none absolute z-10 min-w-[150px] -translate-x-1/2 rounded-[var(--r-inner)] bg-[var(--raised)] px-3 py-2 shadow-[var(--shadow-pop)] transition-[left,top] duration-200 ease-[var(--ease-out)]"
            style={{
              left: `clamp(80px, ${x(hover)}px, calc(100% - 80px))`,
              top: Math.max(0, (view === "line" ? y(hd.bytes) : H - (hd.bytes / max) * H) - 70),
            }}
          >
            <div className="text-[12px] text-[var(--mut)]">{hd.full}</div>
            <div className="tnum mt-0.5 text-[15px] font-semibold text-[var(--ink)]">{formatBytes(hd.bytes)}</div>
            <div className="tnum text-[11.5px] text-[var(--faint)]">
              {hd.files} file{hd.files === 1 ? "" : "s"}
            </div>
          </div>
        )}
      </div>
      <div className="mt-2.5 flex">
        {days.map((d, i) => (
          <span
            key={d.label}
            className={`flex-1 text-center text-[12px] transition-colors ${d.today || hover === i ? "font-semibold text-[var(--ink)]" : "text-[var(--mut)]"}`}
          >
            {d.label}
          </span>
        ))}
      </div>
    </div>
  );
}
