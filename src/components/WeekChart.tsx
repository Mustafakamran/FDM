import { useEffect, useId, useMemo, useRef, useState } from "react";
import { BarChart3, LineChart, TrendingDown, TrendingUp } from "lucide-react";
import { formatBytes } from "../lib/format";
import { loadRaw, saveRaw } from "../lib/persisted";
import { CardHead } from "./ui";

const DAY = 86_400_000;
const VIEW_KEY = "week_chart_view";
const H = 176;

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
 * Downloads over the last seven days, as bars or a line, with how the week compares to the one
 * before. Bars spring up one after another from soft column tracks; the line and its glow reveal
 * left to right. Hovering a day lights its column and shows its date, size and file count.
 */
export function WeekChart({ history, now }: { history: { at: number; size: number }[]; now: Date }) {
  const start = useMemo(() => new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime(), [now]);
  const days: Day[] = useMemo(() => {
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
  }, [history, start]);
  const total = days.reduce((s, d) => s + d.bytes, 0);
  // The seven days before this week, for the comparison chip.
  const before = useMemo(() => {
    const from = start - 13 * DAY;
    return history.filter((h) => h.at >= from && h.at < start - 6 * DAY).reduce((s, h) => s + h.size, 0);
  }, [history, start]);
  const change = before > 0 ? Math.round(((total - before) / before) * 100) : null;

  // Headroom above the tallest day so it never touches the top line.
  const peak = Math.max(...days.map((d) => d.bytes));
  const max = Math.max(1, peak * 1.18);

  const [view, setViewState] = useState<"bars" | "line">(() => (loadRaw(VIEW_KEY, "bars") === "line" ? "line" : "bars"));
  const setView = (v: "bars" | "line") => {
    setViewState(v);
    saveRaw(VIEW_KEY, v);
  };
  const [hover, setHover] = useState<number | null>(null);

  // Replay the entrance each time the view appears.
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

  const gid = useId().replace(/:/g, "");
  const colW = w / 7;
  const x = (i: number) => colW * i + colW / 2;
  const y = (b: number) => H - (b / max) * H;
  const pts = days.map((d, i) => [x(i), Math.min(H - 1.5, y(d.bytes))] as [number, number]);
  // Run the curve out to both edges of the plot (flat), so the fill has no hard side walls.
  const line = `M 0 ${pts[0][1]} L${monotonePath(pts).slice(1)} L ${w} ${pts[6][1]}`;
  const area = `${line} L ${w} ${H} L 0 ${H} Z`;
  const hd = hover != null ? days[hover] : null;
  // The hover card sits above the day; when the day is too tall for that, it sits beside it.
  const anchorY = hd ? (view === "line" ? pts[hover!][1] : y(hd.bytes)) : 0;
  const beside = !!hd && anchorY - 78 < -8;
  const besideLeft = hover != null && hover >= 4;
  const tipStyle: React.CSSProperties = !hd
    ? {}
    : beside
      ? {
          left: besideLeft ? x(hover!) - colW / 2 + 2 : x(hover!) + colW / 2 - 2,
          top: Math.max(0, anchorY),
          transform: besideLeft ? "translateX(-100%)" : "none",
        }
      : { left: `clamp(76px, ${x(hover!)}px, calc(100% - 76px))`, top: anchorY - 78 };

  return (
    <div className="ui-card">
      <CardHead
        title="Last 7 days"
        sub={`${formatBytes(total)} downloaded this week`}
        className="mb-5"
        actions={
          <>
            {change != null && (
              <span className={`wk-chip ${change >= 0 ? "is-up" : "is-down"}`}>
                {change >= 0 ? <TrendingUp size={13} /> : <TrendingDown size={13} />}
                {Math.abs(change)}% vs previous 7 days
              </span>
            )}
            <div className="seg" role="group" aria-label="Chart style">
              <button className={view === "bars" ? "on" : ""} aria-pressed={view === "bars"} aria-label="Bars" onClick={() => setView("bars")}>
                <BarChart3 size={14} />
              </button>
              <button className={view === "line" ? "on" : ""} aria-pressed={view === "line"} aria-label="Line" onClick={() => setView("line")}>
                <LineChart size={14} />
              </button>
            </div>
          </>
        }
      />
      <div ref={plot} className="wk-plot relative" style={{ height: H }} onMouseLeave={() => setHover(null)}>
        {/* Hairlines at the middle and the baseline - exact values live in the hover card. */}
        {[0.5, 1].map((g) => (
          <div key={g} className="wk-grid" style={{ top: `${g * 100}%` }} />
        ))}

        {/* The hovered day's column lights up behind either view. */}
        <div className="pointer-events-none absolute inset-y-[-8px] flex w-full">
          {days.map((d, i) => (
            <div key={d.label} className="h-full flex-1 px-[4px]">
              <div className="wk-col" style={{ opacity: hover === i ? 1 : 0 }} />
            </div>
          ))}
        </div>

        {view === "bars" ? (
          <div data-view="bars" className="absolute inset-0 flex items-end">
            {days.map((d, i) => (
              <div key={d.label} className="relative flex h-full flex-1 items-end justify-center px-[9px]">
                <div className="wk-track" />
                {d.bytes > 0 ? (
                  <div
                    className={`wk-bar ${d.today ? "is-today" : ""} ${hover === i ? "is-hover" : ""} ${hover != null && hover !== i ? "is-dim" : ""}`}
                    style={{
                      height: `${Math.max(3, (d.bytes / max) * 100)}%`,
                      transform: shown ? "scaleY(1)" : "scaleY(0)",
                      transitionDelay: shown ? `${i * 55}ms, 0ms, 0ms, 0ms` : "0ms",
                    }}
                  />
                ) : (
                  <div className="wk-zero" style={{ opacity: shown ? 1 : 0, transitionDelay: `${i * 55}ms` }} />
                )}
              </div>
            ))}
          </div>
        ) : (
          <>
            <div data-view="line" className="wk-reveal absolute inset-0" style={{ clipPath: shown ? "inset(-20px -20px -20px -20px)" : "inset(-20px 100% -20px -20px)" }}>
              <svg width={w} height={H} className="absolute inset-0 overflow-visible">
                <defs>
                  <linearGradient id={`wk-fill-${gid}`} x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0" stopColor="var(--acc)" stopOpacity="0.32" />
                    <stop offset="0.7" stopColor="var(--acc)" stopOpacity="0.06" />
                    <stop offset="1" stopColor="var(--acc)" stopOpacity="0" />
                  </linearGradient>
                  <filter id={`wk-glow-${gid}`} x="-10%" y="-40%" width="120%" height="180%">
                    <feGaussianBlur stdDeviation="5" />
                  </filter>
                </defs>
                <path d={area} fill={`url(#wk-fill-${gid})`} />
                <path d={line} fill="none" stroke="var(--acc)" strokeWidth={6} strokeOpacity={0.35} filter={`url(#wk-glow-${gid})`} />
                <path d={line} fill="none" stroke="var(--acc)" strokeWidth={2.5} strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            </div>
            <svg width={w} height={H} className="pointer-events-none absolute inset-0 overflow-visible">
              {hover != null && <line x1={x(hover)} x2={x(hover)} y1={pts[hover][1] + 8} y2={H} className="wk-guide" />}
              {pts.map(([px, py], i) =>
                days[i].today || hover === i ? (
                  <g key={i} className="wk-dot" style={{ opacity: shown ? 1 : 0, transitionDelay: shown && hover == null ? "900ms" : "0ms" }}>
                    {days[i].today && hover == null && <circle cx={px} cy={py} r={9} className="wk-pulse" />}
                    <circle cx={px} cy={py} r={hover === i ? 5.5 : 4.5} fill="var(--acc)" stroke="var(--panel)" strokeWidth={2.5} />
                  </g>
                ) : null,
              )}
            </svg>
          </>
        )}

        {/* Hover targets: one column per day, on top of either view. */}
        <div className="absolute inset-0 flex">
          {days.map((d, i) => (
            <div key={d.label} data-testid="week-day" className="h-full flex-1" onMouseEnter={() => setHover(i)} />
          ))}
        </div>

        {hd && hover != null && (
          <div role="tooltip" className="wk-tip" style={tipStyle}>
            <div className="text-[11.5px] text-[var(--mut)]">{hd.full}</div>
            <div className="tnum mt-[2px] text-[16px] font-semibold tracking-[-0.01em] text-[var(--ink)]">{formatBytes(hd.bytes)}</div>
            <div className="tnum text-[11.5px] text-[var(--faint)]">
              {hd.files} file{hd.files === 1 ? "" : "s"}
            </div>
          </div>
        )}
      </div>
      <div className="mt-3 flex">
        {days.map((d, i) => (
          <span key={d.label} className={`flex-1 text-center text-[12px] transition-colors ${d.today || hover === i ? "font-semibold text-[var(--ink)]" : "text-[var(--mut)]"}`}>
            {d.today ? "Today" : d.label}
          </span>
        ))}
      </div>
    </div>
  );
}
