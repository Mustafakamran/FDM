import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { ChevronsDownUp, ChevronsUpDown, Minus, Plus, Maximize2 } from "lucide-react";
import { timecode, type Clip, type Project, type Track } from "../lib/timeline/project";
import { FilterMenu } from "./ui/FilterMenu";
import { AppMark } from "./ui/FileIcon";
import { projectAppByName } from "../lib/file-types";

const RULER_H = 30;
const HEAD_W = 56;
/** Row heights: the minimum, and the most a row grows to when there's room to fill. */
const ROW_MIN: Record<Track["kind"], number> = { video: 40, subtitle: 26, audio: 36 };
const ROW_MAX: Record<Track["kind"], number> = { video: 84, subtitle: 34, audio: 76 };
const GAP_Y = 3;
/** Clip colours cycle per track, like an editing app's track colours. */
const PALETTE: Record<Track["kind"], string[]> = {
  video: ["#3d6fe3", "#d63a3a", "#e3ad1f", "#8a55d6", "#1fa8c9", "#e0682a"],
  audio: ["#2e9d4e", "#7c4fd0", "#e3622a", "#c93a52", "#1f9c8c", "#b38a1f"],
  subtitle: ["#e3a43a"],
};

/**
 * An editing project (DaVinci Resolve, Premiere, Final Cut) as a timeline: pick a timeline, see its
 * video / subtitle / audio tracks with every clip in place, zoom and scroll, hover a clip for its
 * timecodes and media path. The media the project uses is listed underneath.
 */
export function ProjectView({ project }: { project: Project }) {
  const [at, setAt] = useState(0);
  const t = project.timelines[Math.min(at, project.timelines.length - 1)];
  const clipCount = t.tracks.reduce((n, k) => n + k.clips.length, 0);
  const [showMedia, setShowMedia] = useState(false);

  return (
    <div className="proj-view animate-fade">
      <div className="proj-head">
        <span className="proj-app">
          {projectAppByName(project.app) && (
            <svg viewBox="-8 -8 16 16" width={14} height={14} fill={projectAppByName(project.app)!.color} stroke={projectAppByName(project.app)!.color} aria-hidden>
              <AppMark app={projectAppByName(project.app)!} />
            </svg>
          )}
          {project.app}
        </span>
        {project.timelines.length > 1 ? (
          <FilterMenu
            label="Timeline"
            icon={null}
            value={String(at)}
            on
            options={project.timelines.map((x, i) => ({ value: String(i), label: x.name }))}
            onChange={(v) => setAt(Number(v))}
          />
        ) : (
          <span className="text-[13px] font-semibold text-[var(--ink)]">{t.name}</span>
        )}
        <span className="proj-facts tnum">
          {timecode(t.duration, t.fps)} · {t.fps} fps{t.width ? ` · ${t.width}×${t.height}` : ""} · {clipCount.toLocaleString()} clips
        </span>
      </div>
      <TimelineCanvas key={`${at}-${t.name}`} tracks={t.tracks} duration={t.duration} fps={t.fps} tcStart={t.tcStart} />
      {project.media.length > 0 && (
        <div className={`proj-media ${showMedia ? "is-open" : ""}`}>
          <button className="proj-media-toggle" onClick={() => setShowMedia((s) => !s)} aria-expanded={showMedia}>
            Media files <span className="text-[var(--mut)]">· {project.media.length.toLocaleString()}</span>
          </button>
          {showMedia && (
            <ul className="proj-media-list">
              {project.media.map((m) => (
                <li key={m.path}>
                  <span className="truncate font-medium text-[var(--ink)]">{m.name}</span>
                  <span className="min-w-0 flex-1 truncate text-[var(--mut)]" title={m.path}>
                    {m.path}
                  </span>
                  {m.uses > 0 && <span className="tnum shrink-0 text-[var(--mut)]">{m.uses}×</span>}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}

interface Row {
  track: Track;
  color: string;
  y: number;
  h: number;
}

/** Every clip start and end, sorted: the edit points the up / down keys jump between. */
export function editPoints(tracks: Track[]): number[] {
  const s = new Set<number>([0]);
  for (const t of tracks) for (const c of t.clips) s.add(c.start).add(c.start + c.duration);
  return [...s].sort((a, b) => a - b);
}

/**
 * Lay the tracks out top to bottom - subtitles, video from the highest down, then audio from A1 -
 * growing each row (up to its maximum) so the tracks fill the height available.
 */
export function layoutRows(tracks: Track[], available: number, vZoom = 1): Row[] {
  const vids = tracks.filter((k) => k.kind === "video");
  const auds = tracks.filter((k) => k.kind === "audio");
  const ordered = [...tracks.filter((k) => k.kind === "subtitle"), ...[...vids].reverse(), ...auds];
  const minTotal = ordered.reduce((n, k) => n + ROW_MIN[k.kind] + GAP_Y, 0);
  const grow = minTotal > 0 ? Math.max(1, available / minTotal) : 1;
  const sized = ordered.map((track) => {
    const list = track.kind === "video" ? vids : track.kind === "audio" ? auds : [track];
    const color = PALETTE[track.kind][list.indexOf(track) % PALETTE[track.kind].length];
    return { track, color, h: Math.floor(Math.min(ROW_MAX[track.kind], ROW_MIN[track.kind] * grow) * vZoom) };
  });
  // When the tracks don't fill the height, put the line between video and audio in the middle
  // (as editing apps do) rather than leaving everything stuck at the top.
  const total = sized.reduce((n, r) => n + r.h + GAP_Y, 0);
  const above = sized.filter((r) => r.track.kind !== "audio").reduce((n, r) => n + r.h + GAP_Y, 0);
  const pad = Math.max(0, Math.min(available - total, available / 2 - above));
  let y = RULER_H + 6 + Math.floor(pad);
  return sized.map((r) => {
    const row = { ...r, y };
    y += r.h + GAP_Y;
    return row;
  });
}

function TimelineCanvas({ tracks, duration, fps, tcStart }: { tracks: Track[]; duration: number; fps: number; tcStart: number }) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [view, setView] = useState({ w: 0, h: 0, x: 0, y: 0 });
  const [zoom, setZoom] = useState(0); // px per frame; 0 until fitted
  const [head, setHead] = useState(0); // playhead, in frames
  const [hover, setHover] = useState<{ clip: Clip; track: Track; px: number; py: number } | null>(null);
  const pan = useRef<{ x: number; y: number; sl: number; st: number } | null>(null);
  const scrub = useRef(false);
  const inside = useRef(false);
  const fitted = useRef(true);
  const [vZoom, setVZoom] = useState(1); // track height multiplier (vertical zoom)
  const vZoomRef = useRef(1);
  vZoomRef.current = vZoom;

  const rows = useMemo(() => layoutRows(tracks, Math.max(0, view.h - RULER_H - 20), vZoom), [tracks, view.h, vZoom]);
  const points = useMemo(() => editPoints(tracks), [tracks]);
  const contentH = (rows.length ? rows[rows.length - 1].y + rows[rows.length - 1].h : RULER_H) + 8;
  const fitZoom = useCallback((w: number) => Math.max(0.0005, (w - HEAD_W - 24) / Math.max(1, duration)), [duration]);
  const contentW = HEAD_W + duration * zoom + 24; // == the box width when fitted, so no scrollbar then

  // Track the visible area; fit the whole timeline on first measure.
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const measure = () => {
      setView((v) => ({ ...v, w: el.clientWidth, h: el.clientHeight }));
      // Fitted stays fitted as the window or side panel changes size.
      setZoom((z) => (z === 0 || fitted.current ? fitZoom(el.clientWidth) : z));
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [fitZoom]);

  // Smooth motion: zoom and scroll head for targets and ease towards them a little every frame.
  // Bursts of wheel events add to the target, so fast scrolling still moves fast.
  const zoomRef = useRef(zoom);
  zoomRef.current = zoom;
  const motion = useRef<{ z: number | null; anchorPx: number; anchorFrame: number; v: number | null; anchorPy: number; x: number | null; y: number | null; raf: number }>({
    z: null,
    v: null,
    anchorPy: 0,
    anchorPx: 0,
    anchorFrame: 0,
    x: null,
    y: null,
    raf: 0,
  });
  const step = useCallback(() => {
    const el = scrollRef.current;
    const m = motion.current;
    m.raf = 0;
    if (!el) return;
    const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    const ease = reduce ? 1 : 0.28;
    let more = false;
    if (m.z !== null) {
      const cur = zoomRef.current;
      let nz = cur * Math.pow(m.z / cur, ease);
      if (Math.abs(Math.log(m.z / nz)) < 0.003) nz = m.z;
      else more = true;
      // Render the new width now so the scroll position can follow in the same frame.
      flushSync(() => setZoom(nz));
      zoomRef.current = nz;
      el.scrollLeft = Math.max(0, m.anchorFrame * nz + HEAD_W - m.anchorPx);
      // Draw this frame with the scroll position that goes with the new zoom (no one-frame lag).
      flushSync(() => setView((v) => ({ ...v, x: el.scrollLeft, y: el.scrollTop })));
      if (nz === m.z) m.z = null;
    }
    if (m.v !== null) {
      const cur = vZoomRef.current;
      let nv = cur + (m.v - cur) * ease;
      if (Math.abs(m.v - nv) < 0.004) nv = m.v;
      else more = true;
      // Keep the track under the pointer in place as the rows grow or shrink.
      const contentY = el.scrollTop + m.anchorPy - RULER_H;
      flushSync(() => setVZoom(nv));
      vZoomRef.current = nv;
      el.scrollTop = Math.max(0, (contentY * nv) / cur - m.anchorPy + RULER_H);
      flushSync(() => setView((vv) => ({ ...vv, x: el.scrollLeft, y: el.scrollTop })));
      if (nv === m.v) m.v = null;
    }
    for (const axis of ["x", "y"] as const) {
      const target = m[axis];
      if (target === null) continue;
      const key = axis === "x" ? "scrollLeft" : "scrollTop";
      const max = axis === "x" ? el.scrollWidth - el.clientWidth : el.scrollHeight - el.clientHeight;
      const t = Math.min(Math.max(0, max), Math.max(0, target));
      const d = t - el[key];
      if (Math.abs(d) < 0.5) {
        el[key] = t;
        m[axis] = null;
      } else {
        el[key] += d * ease;
        more = true;
      }
    }
    if (more) m.raf = requestAnimationFrame(step);
  }, []);
  const kick = useCallback(() => {
    if (!motion.current.raf) motion.current.raf = requestAnimationFrame(step);
  }, [step]);
  const stopMotion = useCallback(() => {
    const m = motion.current;
    cancelAnimationFrame(m.raf);
    Object.assign(m, { z: null, v: null, x: null, y: null, raf: 0 });
  }, []);
  useEffect(() => stopMotion, [stopMotion]);

  // Zoom around a point (in px from the scroll box's left), keeping the frame under it in place.
  // `next` may be a function of the zoom being headed for, so a burst of wheel events compounds.
  const zoomTo = useCallback(
    (next: number | ((z: number) => number), anchorPx?: number, anchorFrame?: number) => {
      const el = scrollRef.current;
      const cur = zoomRef.current;
      const m = motion.current;
      if (!el || !cur) return;
      const min = fitZoom(el.clientWidth);
      const from = m.z ?? cur;
      const z = Math.min(40, Math.max(min, typeof next === "function" ? next(from) : next));
      fitted.current = z <= min;
      const ax = anchorPx ?? Math.min(el.clientWidth - 20, Math.max(HEAD_W, HEAD_W + head * cur - el.scrollLeft));
      m.anchorPx = ax;
      m.anchorFrame = anchorFrame ?? (el.scrollLeft + ax - HEAD_W) / cur;
      m.z = z;
      m.x = null; // the zoom decides the horizontal position while it runs
      kick();
    },
    [fitZoom, head, kick],
  );
  /** Vertical zoom: make the tracks taller or shorter (1 = fill the height), around a point (px from the top). */
  const vZoomTo = useCallback(
    (next: (v: number) => number, anchorPy?: number) => {
      const el = scrollRef.current;
      const m = motion.current;
      if (!el) return;
      m.v = Math.min(5, Math.max(1, next(m.v ?? vZoomRef.current)));
      m.anchorPy = anchorPy ?? el.clientHeight / 2;
      m.y = null;
      kick();
    },
    [kick],
  );
  const fit = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    zoomTo(fitZoom(el.clientWidth), HEAD_W, 0);
    vZoomTo(() => 1, RULER_H);
  }, [fitZoom, zoomTo, vZoomTo]);

  /** Glide the view by (dx, dy) px. */
  const scrollBy = useCallback(
    (dx: number, dy: number) => {
      const el = scrollRef.current;
      const m = motion.current;
      if (!el) return;
      if (dx) m.x = (m.x ?? el.scrollLeft) + dx;
      if (dy) m.y = (m.y ?? el.scrollTop) + dy;
      kick();
    },
    [kick],
  );

  // Move the playhead, gliding it into view if it would go off screen.
  const moveHead = useCallback(
    (f: number) => {
      const el = scrollRef.current;
      const nf = Math.min(duration, Math.max(0, Math.round(f)));
      setHead(nf);
      if (!el || !zoom) return;
      const x = HEAD_W + nf * zoom - el.scrollLeft;
      if (x < HEAD_W + 20 || x > el.clientWidth - 20) {
        motion.current.x = Math.max(0, nf * zoom - (el.clientWidth - HEAD_W) / 2);
        kick();
      }
    },
    [duration, zoom, kick],
  );

  // Wheel, as in editing apps: scroll along the timeline; Shift scrolls the other way;
  // Option / Alt, Ctrl / Cmd or a pinch zooms at the pointer. A mouse wheel glides; a trackpad
  // (small, frequent steps that are already smooth) moves directly so it never lags.
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      const r = el.getBoundingClientRect();
      const d = e.deltaMode === 1 ? e.deltaY * 30 : e.deltaMode === 2 ? e.deltaY * el.clientWidth : e.deltaY;
      const coarse = e.deltaMode !== 0 || Math.abs(d) >= 40;
      if (e.shiftKey && (e.ctrlKey || e.metaKey || e.altKey)) {
        // Shift + Option / Cmd / Ctrl: track height. (Shift can turn a mouse wheel's step sideways.)
        e.preventDefault();
        const dv = e.deltaY || e.deltaX;
        const dd = e.deltaMode === 1 ? dv * 30 : dv;
        vZoomTo((v) => v * Math.exp(-dd * 0.003), e.clientY - r.top);
        return;
      }
      if (e.ctrlKey || e.metaKey || e.altKey) {
        e.preventDefault();
        const k = e.ctrlKey && !e.metaKey && !coarse ? 0.012 : 0.0025;
        zoomTo((z) => z * Math.exp(-d * k), e.clientX - r.left);
        return;
      }
      if (Math.abs(e.deltaX) > Math.abs(e.deltaY)) return; // a sideways trackpad swipe scrolls natively
      e.preventDefault();
      const tall = el.scrollHeight > el.clientHeight + 1;
      const vertical = e.shiftKey === !tall;
      if (coarse) scrollBy(vertical ? 0 : d * 1.5, vertical ? d : 0);
      else if (vertical) el.scrollTop += d;
      else el.scrollLeft += d;
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [zoomTo, vZoomTo, scrollBy]);

  // Keys from editing apps, while the pointer is over the timeline: + / - (with or without
  // Cmd / Ctrl) zoom, \\ or Shift+Z fit, arrows step the playhead a frame (Shift: 5), up / down
  // jump between edit points, Home / End go to the start / end.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!inside.current || (e.target as HTMLElement)?.closest("input,textarea,[contenteditable=true]")) return;
      const k = e.key;
      let done = true;
      if (k === "=" || k === "+") zoomTo((z) => z * 1.6);
      else if (k === "-" || k === "_") zoomTo((z) => z / 1.6);
      else if (k === "\\" || (e.shiftKey && (k === "Z" || k === "z"))) fit();
      else if (k === "ArrowLeft") moveHead(head - (e.shiftKey ? 5 : 1));
      else if (k === "ArrowRight") moveHead(head + (e.shiftKey ? 5 : 1));
      else if (k === "ArrowUp") moveHead([...points].reverse().find((p) => p < head) ?? 0);
      else if (k === "ArrowDown") moveHead(points.find((p) => p > head) ?? duration);
      else if (k === "Home") moveHead(0);
      else if (k === "End") moveHead(duration);
      else done = false;
      if (done) {
        // Keep the viewer's own arrow keys (next / previous file) and the app's zoom out of it.
        e.preventDefault();
        e.stopPropagation();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [zoom, zoomTo, fit, moveHead, head, points, duration]);

  // Draw only what's visible; the canvas stays the size of the viewport.
  useEffect(() => {
    const c = canvasRef.current;
    if (!c || !view.w || !view.h || !zoom) return;
    const dpr = window.devicePixelRatio || 1;
    c.width = Math.round(view.w * dpr);
    c.height = Math.round(view.h * dpr);
    const g = c.getContext("2d");
    if (!g) return;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    const x0 = view.x;
    const y0 = view.y;
    const toX = (f: number) => HEAD_W + f * zoom - x0;
    const fFrom = x0 / zoom - 1;
    const fTo = (x0 + view.w) / zoom + 1;
    g.clearRect(0, 0, view.w, view.h);

    // Background: the area past the end of the timeline is a touch darker.
    g.fillStyle = "#101012";
    g.fillRect(0, 0, view.w, view.h);
    const endX = toX(duration);
    if (endX < view.w) {
      g.fillStyle = "#0b0b0c";
      g.fillRect(Math.max(HEAD_W, endX), RULER_H, view.w, view.h);
    }

    // Track lanes, with a firmer line between the video and the audio tracks.
    let audioTop = -1;
    for (const r of rows) {
      const y = r.y - y0;
      if (r.track.kind === "audio" && audioTop < 0) audioTop = y;
      if (y + r.h < RULER_H || y > view.h) continue;
      g.fillStyle = "rgba(255,255,255,0.025)";
      g.fillRect(HEAD_W, y, view.w - HEAD_W, r.h);
    }
    if (audioTop > RULER_H) {
      g.fillStyle = "rgba(255,255,255,0.14)";
      g.fillRect(0, audioTop - 2, view.w, 1);
    }

    // Grid lines under the ruler ticks.
    const steps = [1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600];
    const stepSec = steps.find((s) => s * fps * zoom >= 110) ?? 7200;
    const stepF = stepSec * fps;
    const firstTick = Math.max(0, Math.floor(fFrom / stepF) * stepF);
    g.fillStyle = "rgba(255,255,255,0.04)";
    for (let f = firstTick; f <= fTo; f += stepF) {
      const x = toX(f);
      if (x >= HEAD_W) g.fillRect(Math.round(x), RULER_H, 1, view.h);
    }

    // Clips: solid track colour, a darker cut line at each edge, the name inside.
    g.textBaseline = "middle";
    for (const r of rows) {
      const y = r.y - y0;
      if (y + r.h < RULER_H || y > view.h) continue;
      g.font = `600 ${r.h >= 50 ? 12 : 11}px -apple-system, BlinkMacSystemFont, 'Inter', sans-serif`;
      for (const clip of r.track.clips) {
        if (clip.start + clip.duration < fFrom || clip.start > fTo) continue;
        const x = toX(clip.start);
        const w = Math.max(1.5, clip.duration * zoom);
        const vx = Math.max(HEAD_W, x);
        const vw = Math.min(x + w, view.w + 4) - vx;
        if (vw <= 0) continue;
        const isHover = hover?.clip === clip;
        g.fillStyle = r.color;
        g.globalAlpha = isHover ? 1 : 0.92;
        roundRect(g, vx, y + 1, vw, r.h - 2, 3);
        g.fill();
        g.globalAlpha = 1;
        // Lighter top band, like a clip's title strip.
        if (r.h >= 34 && vw > 4) {
          g.fillStyle = "rgba(255,255,255,0.12)";
          g.fillRect(vx + 1, y + 2, vw - 2, Math.min(16, r.h * 0.32));
        }
        // Inside the clip: a waveform for audio, frame thumbnails for video (a stand-in look -
        // the project file has no audio or pictures, only names and times).
        if (r.h >= 34 && vw > 6 && r.track.kind !== "subtitle") {
          const band = Math.min(16, r.h * 0.32);
          const top = y + 2 + band;
          const bodyH = r.h - 4 - band;
          g.save();
          roundRect(g, vx, y + 1, vw, r.h - 2, 3);
          g.clip();
          if (r.track.kind === "audio") drawWave(g, clip, x, vx, vw, top, bodyH, zoom, fps);
          else drawFrames(g, x, vx, vw, top, bodyH);
          g.restore();
        }
        // Cut lines.
        g.fillStyle = "rgba(0,0,0,0.35)";
        if (x >= HEAD_W) g.fillRect(x, y + 1, 1, r.h - 2);
        if (x + w <= view.w) g.fillRect(x + w - 1, y + 1, 1, r.h - 2);
        if (isHover) {
          g.strokeStyle = "#fff";
          g.lineWidth = 1.5;
          roundRect(g, vx + 0.75, y + 1.75, vw - 1.5, r.h - 3.5, 3);
          g.stroke();
        }
        if (vw > 30 && r.h >= 22) {
          g.save();
          g.beginPath();
          g.rect(vx + 5, y, Math.max(0, vw - 10), r.h);
          g.clip();
          g.fillStyle = r.track.kind === "subtitle" ? "#2b1d05" : "#fff";
          g.fillText(clip.name, vx + 7, r.h >= 34 ? y + 2 + Math.min(16, r.h * 0.32) / 2 : y + r.h / 2);
          g.restore();
        }
      }
    }

    // Track headers (fixed on the left): a chip in the track's colour.
    g.fillStyle = "#18181b";
    g.fillRect(0, RULER_H, HEAD_W, view.h - RULER_H);
    g.fillStyle = "rgba(255,255,255,0.08)";
    g.fillRect(HEAD_W - 1, RULER_H, 1, view.h - RULER_H);
    g.font = "700 11px -apple-system, BlinkMacSystemFont, 'Inter', sans-serif";
    for (const r of rows) {
      const y = r.y - y0;
      if (y + r.h < RULER_H || y > view.h) continue;
      g.fillStyle = r.color;
      roundRect(g, 8, y + r.h / 2 - 3, 3, 6, 1.5);
      g.fill();
      g.fillStyle = "rgba(255,255,255,0.72)";
      g.fillText(r.track.name, 17, y + r.h / 2);
    }

    // Ruler (fixed on top).
    g.fillStyle = "#18181b";
    g.fillRect(0, 0, view.w, RULER_H);
    g.fillStyle = "rgba(255,255,255,0.08)";
    g.fillRect(0, RULER_H - 1, view.w, 1);
    g.font = "500 10.5px ui-monospace, SFMono-Regular, Menlo, monospace";
    for (let f = firstTick; f <= fTo; f += stepF) {
      const x = toX(f);
      if (x < HEAD_W - 1) continue;
      g.fillStyle = "rgba(255,255,255,0.22)";
      g.fillRect(Math.round(x), RULER_H - 9, 1, 9);
      for (let q = 1; q < 4; q++) {
        const qx = toX(f + (stepF * q) / 4);
        if (qx > HEAD_W) g.fillRect(Math.round(qx), RULER_H - 4, 1, 4);
      }
      g.fillStyle = "rgba(255,255,255,0.5)";
      g.fillText(timecode(f + tcStart, fps), x + 5, RULER_H / 2 - 2);
    }

    // Playhead: a glowing white line with its timecode on the ruler.
    const hx = toX(head);
    if (hx >= HEAD_W - 1 && hx <= view.w + 1) {
      g.save();
      g.shadowColor = "rgba(255,255,255,0.85)";
      g.shadowBlur = 8;
      g.fillStyle = "#fff";
      g.fillRect(Math.round(hx) - 0.5, RULER_H - 2, 1.5, view.h);
      g.restore();
      const label = timecode(head + tcStart, fps);
      g.font = "600 10.5px ui-monospace, SFMono-Regular, Menlo, monospace";
      const lw = g.measureText(label).width + 12;
      const lx = Math.min(view.w - lw - 2, Math.max(HEAD_W, hx - lw / 2));
      g.fillStyle = "#fff";
      roundRect(g, lx, 4, lw, RULER_H - 10, 4);
      g.fill();
      g.fillStyle = "#111";
      g.fillText(label, lx + 6, RULER_H / 2 - 1);
    }
    // Corner above the track headers.
    g.fillStyle = "#18181b";
    g.fillRect(0, 0, HEAD_W, RULER_H);
  }, [view, zoom, rows, hover, fps, tcStart, head, duration]);

  const frameAt = (clientX: number) => {
    const el = scrollRef.current!;
    const r = el.getBoundingClientRect();
    return (clientX - r.left + el.scrollLeft - HEAD_W) / zoom;
  };

  const onDown = (e: React.PointerEvent) => {
    const el = scrollRef.current;
    if (!el || !zoom) return;
    const r = el.getBoundingClientRect();
    // Middle button (or Option / Alt + drag) pans; left button scrubs the playhead.
    if (e.button === 1 || (e.button === 0 && e.altKey)) {
      e.preventDefault();
      stopMotion();
      pan.current = { x: e.clientX, y: e.clientY, sl: el.scrollLeft, st: el.scrollTop };
      el.setPointerCapture(e.pointerId);
      return;
    }
    if (e.button === 0 && e.clientX - r.left >= HEAD_W) {
      scrub.current = true;
      el.setPointerCapture(e.pointerId);
      setHead(Math.min(duration, Math.max(0, Math.round(frameAt(e.clientX)))));
    }
  };

  const onMove = (e: React.PointerEvent) => {
    const el = scrollRef.current;
    if (!el || !zoom) return;
    if (pan.current) {
      el.scrollLeft = pan.current.sl - (e.clientX - pan.current.x);
      el.scrollTop = pan.current.st - (e.clientY - pan.current.y);
      return;
    }
    if (scrub.current) {
      setHead(Math.min(duration, Math.max(0, Math.round(frameAt(e.clientX)))));
      setHover(null);
      return;
    }
    const r = el.getBoundingClientRect();
    const px = e.clientX - r.left;
    const py = e.clientY - r.top;
    if (px < HEAD_W || py < RULER_H) return setHover(null);
    const frame = frameAt(e.clientX);
    const y = py + el.scrollTop;
    const row = rows.find((rw) => y >= rw.y && y <= rw.y + rw.h);
    const clip = row?.track.clips.find((c) => frame >= c.start && frame <= c.start + c.duration);
    setHover(clip && row ? { clip, track: row.track, px, py } : null);
  };

  const onUp = () => {
    pan.current = null;
    scrub.current = false;
  };

  return (
    <div
      className="proj-timeline"
      onPointerEnter={() => (inside.current = true)}
      onPointerLeave={() => (inside.current = false)}
    >
      <div className="proj-zoom">
        <button className="audio-btn proj-zbtn" onClick={() => zoomTo((z) => z / 1.6)} aria-label="Zoom out" data-tip="Zoom out">
          <Minus size={15} />
        </button>
        <button className="audio-btn proj-zbtn" onClick={() => zoomTo((z) => z * 1.6)} aria-label="Zoom in" data-tip="Zoom in">
          <Plus size={15} />
        </button>
        <span className="proj-zsep" />
        <button className="audio-btn proj-zbtn" onClick={() => vZoomTo((v) => v / 1.4)} aria-label="Shorter tracks" data-tip="Shorter tracks">
          <ChevronsDownUp size={15} />
        </button>
        <button className="audio-btn proj-zbtn" onClick={() => vZoomTo((v) => v * 1.4)} aria-label="Taller tracks" data-tip="Taller tracks">
          <ChevronsUpDown size={15} />
        </button>
        <span className="proj-zsep" />
        <button className="audio-btn proj-zbtn" onClick={fit} aria-label="Fit the whole timeline" data-tip="Fit">
          <Maximize2 size={14} />
        </button>
      </div>
      <div
        ref={scrollRef}
        className="proj-scroll"
        onScroll={(e) => {
          // Read now: React clears currentTarget before a queued state update runs.
          const { scrollLeft: x, scrollTop: y } = e.currentTarget;
          setView((v) => ({ ...v, x, y }));
        }}
        onPointerDown={onDown}
        onPointerMove={onMove}
        onPointerUp={onUp}
        onPointerCancel={onUp}
        onMouseDown={(e) => e.button === 1 && e.preventDefault()}
        onMouseLeave={() => setHover(null)}
      >
        <div style={{ width: contentW, height: contentH, position: "relative" }}>
          <canvas ref={canvasRef} className="proj-canvas" style={{ width: view.w, height: view.h }} />
        </div>
      </div>
      <OverlayBar axis="h" scroller={scrollRef} pos={view.x} size={contentW} box={view.w} start={HEAD_W} />
      <OverlayBar axis="v" scroller={scrollRef} pos={view.y} size={contentH} box={view.h} start={RULER_H} />
      {hover && (
        <div className="proj-tip" style={{ left: Math.min(hover.px + 14, Math.max(0, view.w - 280)), top: hover.py + 16 }}>
          <div className="font-semibold">{hover.clip.name}</div>
          <div className="tnum text-white/75">
            {timecode(hover.clip.start + tcStart, fps)} → {timecode(hover.clip.start + hover.clip.duration + tcStart, fps)} · {timecode(hover.clip.duration, fps)}
          </div>
          {hover.clip.path && <div className="mt-0.5 break-all text-white/60">{hover.clip.path}</div>}
        </div>
      )}
    </div>
  );
}

/**
 * A thin scrollbar floating over the timeline (never taking space, so nothing shifts when it
 * appears). Drag it to scroll; hidden when everything fits.
 */
function OverlayBar({
  axis,
  scroller,
  pos,
  size,
  box,
  start,
}: {
  axis: "h" | "v";
  scroller: React.RefObject<HTMLDivElement | null>;
  pos: number;
  size: number;
  box: number;
  start: number;
}) {
  const drag = useRef<{ p: number; s: number } | null>(null);
  const [dragging, setDragging] = useState(false);
  if (!box || size <= box + 1) return null;
  const track = box - start - 12;
  const len = Math.max(28, (track * box) / size);
  const at = start + 4 + ((track - len) * pos) / Math.max(1, size - box);
  const style = axis === "h" ? { left: at, width: len } : { top: at, height: len };
  return (
    <div
      className={`proj-bar is-${axis} ${dragging ? "is-dragging" : ""}`}
      style={style}
      onPointerDown={(e) => {
        const el = scroller.current;
        if (!el) return;
        e.stopPropagation();
        e.currentTarget.setPointerCapture(e.pointerId);
        drag.current = { p: axis === "h" ? e.clientX : e.clientY, s: axis === "h" ? el.scrollLeft : el.scrollTop };
        setDragging(true);
      }}
      onPointerMove={(e) => {
        const el = scroller.current;
        const d = drag.current;
        if (!el || !d) return;
        const moved = ((axis === "h" ? e.clientX : e.clientY) - d.p) * ((size - box) / Math.max(1, track - len));
        if (axis === "h") el.scrollLeft = d.s + moved;
        else el.scrollTop = d.s + moved;
      }}
      onPointerUp={() => {
        drag.current = null;
        setDragging(false);
      }}
    />
  );
}

/** A steady pseudo-random number 0..1 for (seed, i). */
function hash(seed: number, i: number): number {
  let h = (seed ^ Math.imul(i, 0x9e3779b1)) >>> 0;
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b) >>> 0;
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35) >>> 0;
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
}
function seedOf(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}
/** Loudness 0..1 at time t (seconds into the source): smooth, so it holds still while zooming. */
export function waveAt(seed: number, t: number): number {
  const a = t * 5;
  const i = Math.floor(a);
  const f = a - i;
  const smooth = hash(seed, i) * (1 - f) + hash(seed, i + 1) * f;
  const detail = hash(seed + 1, Math.floor(t * 30));
  const swell = 0.6 + 0.4 * Math.sin(t * 0.7 + (seed % 100));
  return Math.min(1, Math.max(0.06, (0.25 + 0.6 * smooth + 0.25 * detail) * swell));
}

/** Bars rising from the bottom of the clip body, tied to source time so they don't shimmer. */
function drawWave(g: CanvasRenderingContext2D, clip: Clip, x: number, vx: number, vw: number, top: number, h: number, zoom: number, fps: number) {
  const seed = seedOf(clip.path ?? clip.name);
  const src = clip.sourceIn ?? 0;
  const STEP = 3;
  g.fillStyle = "rgba(255,255,255,0.42)";
  // Bars sit on a grid fixed to the clip's start, so scrolling never slides them.
  const first = Math.floor((vx - x) / STEP) * STEP + x;
  for (let px = first; px < vx + vw; px += STEP) {
    const t = (src + (px - x + STEP / 2) / zoom) / fps;
    const v = waveAt(seed, t);
    const bh = Math.max(1, v * (h - 2));
    g.fillRect(px, top + h - 1 - bh, 2, bh);
  }
}

/** Frame thumbnails along a video clip: a dark tile with a small picture mark, 16:9. */
function drawFrames(g: CanvasRenderingContext2D, x: number, vx: number, vw: number, top: number, h: number) {
  // Thumbnails stay a sensible size on tall tracks, centred in the clip.
  const th = Math.min(h - 3, 54);
  const tw = Math.round((th * 16) / 9);
  if (tw < 14 || th < 10) return;
  top += (h - 3 - th) / 2;
  const first = Math.floor((vx - x) / tw) * tw + x;
  for (let tx = first; tx < vx + vw; tx += tw) {
    g.fillStyle = "rgba(0,0,0,0.24)";
    g.fillRect(tx + 1.5, top + 1, tw - 3, th);
    // Mountains and a sun, like a photo placeholder.
    const cx = tx + tw / 2;
    const cy = top + 1 + th / 2;
    const s = Math.min(th * 0.42, tw * 0.3);
    g.fillStyle = "rgba(255,255,255,0.22)";
    g.beginPath();
    g.moveTo(cx - s, cy + s * 0.55);
    g.lineTo(cx - s * 0.25, cy - s * 0.35);
    g.lineTo(cx + s * 0.2, cy + s * 0.15);
    g.lineTo(cx + s * 0.5, cy - s * 0.1);
    g.lineTo(cx + s, cy + s * 0.55);
    g.closePath();
    g.fill();
    g.beginPath();
    g.arc(cx + s * 0.45, cy - s * 0.45, s * 0.16, 0, Math.PI * 2);
    g.fill();
  }
}

function roundRect(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  const rr = Math.max(0, Math.min(r, w / 2, h / 2));
  g.beginPath();
  g.moveTo(x + rr, y);
  g.arcTo(x + w, y, x + w, y + h, rr);
  g.arcTo(x + w, y + h, x, y + h, rr);
  g.arcTo(x, y + h, x, y, rr);
  g.arcTo(x, y, x + w, y, rr);
  g.closePath();
}
