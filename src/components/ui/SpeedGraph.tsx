import { useEffect, useId, useRef, useState } from "react";
import { formatSpeed } from "../../lib/format";

/** Slots across the graph (one per sample); constant so the curve never re-spaces as it fills. */
const CAP = 40;

/**
 * The graph's vertical scale, eased toward `target` over `dtMs` (critically damped feel, ~250 ms
 * half-life): a new peak lifts the ceiling smoothly instead of squashing the curve in one frame.
 */
export function easeScale(current: number, target: number, dtMs: number): number {
  const k = 1 - Math.exp(-dtMs / 360);
  return current + (target - current) * k;
}

/** Catmull-Rom spline → cubic bezier, so the curve is smooth rather than a chain of segments. */
function smoothPath(p: readonly (readonly [number, number])[]): string {
  if (p.length < 2) return "";
  let d = `M ${p[0][0].toFixed(1)} ${p[0][1].toFixed(1)}`;
  for (let i = 0; i < p.length - 1; i++) {
    const p0 = p[i - 1] ?? p[i], p1 = p[i], p2 = p[i + 1], p3 = p[i + 2] ?? p2;
    const c1x = p1[0] + (p2[0] - p0[0]) / 6, c1y = p1[1] + (p2[1] - p0[1]) / 6;
    const c2x = p2[0] - (p3[0] - p1[0]) / 6, c2y = p2[1] - (p3[1] - p1[1]) / 6;
    d += ` C ${c1x.toFixed(1)} ${c1y.toFixed(1)} ${c2x.toFixed(1)} ${c2y.toFixed(1)} ${p2[0].toFixed(1)} ${p2[1].toFixed(1)}`;
  }
  return d;
}

/** The rolling buffer on a fixed grid: left-padded with the first sample while it fills. */
function toBuffer(samples: number[]): number[] {
  const n = samples.length;
  return n >= CAP ? samples.slice(-CAP) : [...Array(CAP - n).fill(samples[0] ?? 0), ...samples];
}

/** Line + area paths for a buffer at width `w`, height `h` and vertical ceiling `top`. */
function paths(buf: number[], w: number, h: number, top: number) {
  const st = w / (buf.length - 1);
  const y = (s: number) => h - 2 - (Math.max(0, s) / Math.max(1, top)) * (h - 10);
  const pts: [number, number][] = buf.map((s, i) => [i * st, y(s)]);
  pts.push([buf.length * st, y(buf[buf.length - 1])]); // one step past the edge, hidden by the drift
  const line = smoothPath(pts);
  const wide = buf.length * st;
  return { line, area: `${line} L ${wide.toFixed(1)} ${h} L 0 ${h} Z`, step: st, headY: y(buf[buf.length - 1]) };
}

/**
 * Live speed graph: a smooth line with a soft gradient fill and a gently pulsing live dot. Drawn
 * imperatively each animation frame (no React re-render per frame): the curve drifts left
 * continuously between samples so it reads as real time, and the vertical scale eases toward new
 * peaks instead of jumping. Hovering shows the speed at that moment.
 */
/** The y of an SVG path at x (in the graph's own coordinates, after the group's drift). */
function lineYAt(path: SVGPathElement | null, group: SVGGElement | null, x: number): number | null {
  if (!path || typeof path.getTotalLength !== "function" || typeof path.getPointAtLength !== "function") return null;
  const tx = Number(/translate\(\s*(-?[\d.]+)/.exec(group?.getAttribute("transform") ?? "")?.[1] ?? 0);
  const target = x - tx;
  let lo = 0;
  let hi = path.getTotalLength();
  if (!hi) return null;
  for (let i = 0; i < 24; i++) {
    const mid = (lo + hi) / 2;
    if (path.getPointAtLength(mid).x < target) lo = mid;
    else hi = mid;
  }
  return path.getPointAtLength((lo + hi) / 2).y;
}

export function SpeedGraph({
  samples,
  height = 56,
  color = "var(--dl)",
  speed,
  peak,
  format = formatSpeed,
  seriesLabel,
}: {
  samples: number[];
  /** How values read (default bytes/s → "2.00 MB/s"; the speed test passes Mbps). */
  format?: (v: number) => string;
  /** Names the series in the hover label instead of "Ns ago" (for a finished measurement). */
  seriesLabel?: string;
  height?: number;
  color?: string;
  /** Current speed (bytes/s) for the overlay label; enables the overlay. */
  speed?: number;
  /** Peak speed (bytes/s) for the overlay label. */
  peak?: number;
}) {
  const uid = useId().replace(/[:]/g, "");
  const ref = useRef<HTMLDivElement>(null);
  const gRef = useRef<SVGGElement>(null);
  const lineRef = useRef<SVGPathElement>(null);
  const glowRef = useRef<SVGPathElement>(null);
  const areaRef = useRef<SVGPathElement>(null);
  const headRef = useRef<SVGGElement>(null);
  const [w, setW] = useState(320);
  const [hoverX, setHoverX] = useState<number | null>(null);
  /** Where the DRAWN line is under the pointer (it's smoothed and drifts), read from the path itself. */
  const [hoverLineY, setHoverLineY] = useState<number | null>(null);

  const anchor = useRef(performance.now());
  const interval = useRef(1000);
  const scale = useRef(0);
  const latest = useRef({ samples, w, height });
  latest.current = { samples, w, height };

  useEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const measure = () => setW(Math.max(80, el.clientWidth));
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Re-anchor the drift on each new sample and learn the real poll interval (EMA).
  const n = samples.length;
  const last = samples[n - 1] ?? 0;
  useEffect(() => {
    const now = performance.now();
    const dt = now - anchor.current;
    if (dt > 120 && dt < 6000) interval.current = interval.current * 0.6 + dt * 0.4;
    anchor.current = now;
  }, [n, last]);

  useEffect(() => {
    let raf = 0;
    let prev = performance.now();
    const tick = (now: number) => {
      const { samples: s, w: width, height: h } = latest.current;
      if (s.length >= 2) {
        const buf = toBuffer(s);
        const target = Math.max(...buf, 1) * 1.15;
        scale.current = scale.current ? easeScale(scale.current, target, now - prev) : target;
        const p = paths(buf, width, h, scale.current);
        lineRef.current?.setAttribute("d", p.line);
        glowRef.current?.setAttribute("d", p.line);
        areaRef.current?.setAttribute("d", p.area);
        headRef.current?.setAttribute("transform", `translate(${width - 3} ${p.headY.toFixed(1)})`);
        const drift = Math.min(1, (now - anchor.current) / interval.current);
        gRef.current?.setAttribute("transform", `translate(${(-drift * p.step).toFixed(2)},0)`);
      }
      prev = now;
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, []);

  if (n < 2) {
    return (
      <div ref={ref} style={{ height }} className="flex items-center justify-center text-[11px] text-[var(--faint)]">
        Waiting for data…
      </div>
    );
  }

  // First paint (and tests) use the target scale; the animation loop takes over from there.
  const buf = toBuffer(samples);
  const initial = paths(buf, w, height, scale.current || Math.max(...buf, 1) * 1.15);
  const hoverIdx = hoverX == null ? null : Math.min(buf.length - 1, Math.max(0, Math.round((hoverX / w) * (buf.length - 1))));
  const hoverVal = hoverIdx == null ? null : buf[hoverIdx];
  const agoS = hoverIdx == null ? 0 : Math.round(((buf.length - 1 - hoverIdx) * interval.current) / 1000);
  // Where the line is at the hovered moment (same scale as the drawn curve): the tooltip and a dot
  // sit on it - above the point, or below it when the point is near the top.
  const topScale = scale.current || Math.max(...buf, 1) * 1.15;
  const hoverY = hoverLineY ?? (hoverVal == null ? 0 : height - 2 - (Math.max(0, hoverVal) / Math.max(1, topScale)) * (height - 10));
  // The value shown is the line's own height there, so the number matches the point it labels.
  const shownVal = hoverLineY != null ? ((height - 2 - hoverLineY) / Math.max(1, height - 10)) * topScale : hoverVal;
  // Above the point when there's room; otherwise beside it (never on top of the peak).
  const tipAbove = hoverY >= 34;
  const tipSide = hoverX != null && hoverX > w - 170 ? "left" : "right";

  return (
    <div
      ref={ref}
      style={{ height }}
      className="speed-graph relative w-full overflow-hidden"
      onMouseMove={(e) => {
        const r = e.currentTarget.getBoundingClientRect();
        const x = Math.min(r.width, Math.max(0, e.clientX - r.left));
        setHoverX(x);
        setHoverLineY(lineYAt(lineRef.current, gRef.current, x));
      }}
      onMouseLeave={() => {
        setHoverX(null);
        setHoverLineY(null);
      }}
    >
      <svg width={w} height={height} className="block overflow-visible" shapeRendering="geometricPrecision">
        <defs>
          <linearGradient id={`fill-${uid}`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor={color} stopOpacity="0.32" />
            <stop offset="0.7" stopColor={color} stopOpacity="0.07" />
            <stop offset="1" stopColor={color} stopOpacity="0" />
          </linearGradient>
        </defs>
        <line x1={0} x2={w} y1={height - 1} y2={height - 1} stroke="var(--edge)" strokeDasharray="2 4" />
        <g ref={gRef}>
          <path ref={areaRef} data-part="area" d={initial.area} fill={`url(#fill-${uid})`} />
          {/* A wide faint copy under the line = its soft glow. */}
          <path ref={glowRef} d={initial.line} fill="none" stroke={color} strokeWidth={6} strokeOpacity={0.14} strokeLinejoin="round" strokeLinecap="round" />
          <path
            ref={lineRef}
            data-part="line"
            d={initial.line}
            fill="none"
            stroke={color}
            strokeWidth={1.75}
            strokeLinejoin="round"
            strokeLinecap="round"
          />
        </g>
        {hoverX != null && <line x1={hoverX} x2={hoverX} y1={0} y2={height} stroke="var(--edge-strong)" strokeDasharray="2 3" />}
        {hoverX != null && hoverVal != null && <circle data-part="hover-dot" cx={hoverX} cy={hoverY} r={3.25} fill={color} stroke="var(--raised)" strokeWidth={1.5} />}
        {/* The live head of the curve, with a soft pulse. */}
        <g ref={headRef} data-part="head" transform={`translate(${w - 3} ${initial.headY.toFixed(1)})`}>
          <circle r={6} fill={color} className="speed-graph-pulse" />
          <circle r={2.75} fill={color} />
        </g>
      </svg>
      {hoverVal != null && hoverX != null && (
        <div
          role="tooltip"
          className={`tnum pointer-events-none absolute z-10 whitespace-nowrap rounded-[var(--r-sm)] bg-[var(--raised)] px-2 py-1 text-[11px] text-[var(--ink)] shadow-[var(--shadow-pop)] ${
            tipAbove ? "-translate-x-1/2" : tipSide === "left" ? "-translate-x-full -translate-y-1/2" : "-translate-y-1/2"
          }`}
          style={
            tipAbove
              ? { left: `clamp(76px, ${hoverX}px, calc(100% - 76px))`, top: hoverY - 32 }
              : { left: tipSide === "left" ? hoverX - 12 : hoverX + 12, top: Math.min(height - 14, Math.max(14, hoverY)) }
          }
        >
          <span className="font-semibold">{format(Math.max(0, shownVal ?? hoverVal))}</span>
          <span className="text-[var(--faint)]"> · {seriesLabel ?? (agoS <= 0 ? "now" : `${agoS}s ago`)}</span>
        </div>
      )}
      {speed !== undefined && hoverX == null && (
        <div className="pointer-events-none absolute inset-x-0 top-0 flex items-start justify-between px-1.5 pt-0.5 text-[10px]">
          <span className="font-semibold" style={{ color }}>{format(Math.max(0, speed))}</span>
          {peak ? <span className="text-[var(--faint)]">peak {format(peak)}</span> : null}
        </div>
      )}
    </div>
  );
}
