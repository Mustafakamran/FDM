import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Minus, Plus, Maximize2 } from "lucide-react";
import { timecode, type Clip, type Project, type Track } from "../lib/timeline/project";
import { FilterMenu } from "./ui/FilterMenu";

const RULER_H = 28;
const HEAD_W = 52;
const ROW_H: Record<Track["kind"], number> = { video: 38, subtitle: 24, audio: 32 };
const COLORS: Record<Track["kind"], { fill: string; edge: string; text: string }> = {
  video: { fill: "#5b7cfa", edge: "#3f5fe0", text: "#fff" },
  subtitle: { fill: "#e3a43a", edge: "#c98a22", text: "#2b1d05" },
  audio: { fill: "#3fae7d", edge: "#2b8f63", text: "#fff" },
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
        <span className="proj-app">{project.app}</span>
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
  y: number;
  h: number;
}

function TimelineCanvas({ tracks, duration, fps, tcStart }: { tracks: Track[]; duration: number; fps: number; tcStart: number }) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [view, setView] = useState({ w: 0, h: 0, x: 0, y: 0 });
  const [zoom, setZoom] = useState(0); // px per frame; 0 until fitted
  const [hover, setHover] = useState<{ clip: Clip; track: Track; px: number; py: number } | null>(null);

  // Video tracks top-down from the highest, subtitles above them, audio below from A1.
  const rows = useMemo<Row[]>(() => {
    const vids = tracks.filter((k) => k.kind === "video").reverse();
    const subs = tracks.filter((k) => k.kind === "subtitle");
    const auds = tracks.filter((k) => k.kind === "audio");
    let y = RULER_H;
    return [...subs, ...vids, ...auds].map((track) => {
      const r = { track, y, h: ROW_H[track.kind] };
      y += r.h + 2;
      return r;
    });
  }, [tracks]);
  const contentH = (rows.length ? rows[rows.length - 1].y + rows[rows.length - 1].h : RULER_H) + 8;
  const fitZoom = useCallback((w: number) => Math.max(0.0005, (w - HEAD_W - 24) / Math.max(1, duration)), [duration]);
  const contentW = HEAD_W + duration * zoom + 40;

  // Track the visible area; fit the whole timeline on first measure.
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const measure = () => {
      setView((v) => ({ ...v, w: el.clientWidth, h: el.clientHeight }));
      setZoom((z) => (z === 0 ? fitZoom(el.clientWidth) : z));
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [fitZoom]);

  // Zoom around a point (in px from the scroll box's left), keeping the frame under it in place.
  const zoomTo = useCallback(
    (next: number, anchorPx?: number) => {
      const el = scrollRef.current;
      if (!el) return;
      const min = fitZoom(el.clientWidth);
      const z = Math.min(40, Math.max(min, next));
      const ax = anchorPx ?? el.clientWidth / 2;
      const frame = (el.scrollLeft + ax - HEAD_W) / zoom;
      setZoom(z);
      requestAnimationFrame(() => {
        el.scrollLeft = Math.max(0, frame * z + HEAD_W - ax);
      });
    },
    [zoom, fitZoom],
  );

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (!(e.ctrlKey || e.metaKey)) return;
      e.preventDefault();
      const r = el.getBoundingClientRect();
      zoomTo(zoom * Math.exp(-e.deltaY * 0.002), e.clientX - r.left);
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [zoom, zoomTo]);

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
    const css = getComputedStyle(c);
    const ink = css.getPropertyValue("--ink").trim() || "#1c1c1c";
    const mut = css.getPropertyValue("--mut").trim() || "#6b6b6b";
    const edge = css.getPropertyValue("--edge").trim() || "rgba(0,0,0,0.08)";
    const well = css.getPropertyValue("--well").trim() || "#f0f0f0";
    g.clearRect(0, 0, view.w, view.h);
    const x0 = view.x;
    const y0 = view.y;
    const toX = (f: number) => HEAD_W + f * zoom - x0;

    // Track lanes.
    for (const r of rows) {
      const y = r.y - y0;
      if (y + r.h < RULER_H || y > view.h) continue;
      g.fillStyle = well;
      g.fillRect(HEAD_W, y, view.w - HEAD_W, r.h);
    }

    // Clips.
    g.font = "500 11px -apple-system, BlinkMacSystemFont, 'Inter', sans-serif";
    g.textBaseline = "middle";
    const fFrom = (x0 - 0) / zoom - 1;
    const fTo = (x0 + view.w) / zoom + 1;
    for (const r of rows) {
      const y = r.y - y0;
      if (y + r.h < RULER_H || y > view.h) continue;
      const col = COLORS[r.track.kind];
      for (const clip of r.track.clips) {
        if (clip.start + clip.duration < fFrom || clip.start > fTo) continue;
        const x = toX(clip.start);
        const w = Math.max(1, clip.duration * zoom - 1);
        const isHover = hover?.clip === clip;
        g.fillStyle = col.fill;
        g.globalAlpha = isHover ? 1 : 0.88;
        roundRect(g, Math.max(HEAD_W, x), y + 2, Math.min(w, w - (HEAD_W - x > 0 ? HEAD_W - x : 0)), r.h - 4, 4);
        g.fill();
        g.globalAlpha = 1;
        if (isHover) {
          g.strokeStyle = ink;
          g.lineWidth = 1.5;
          g.stroke();
        }
        if (w > 34 && r.h >= 24) {
          g.save();
          g.beginPath();
          g.rect(Math.max(HEAD_W, x) + 5, y, Math.max(0, Math.min(x + w, view.w) - Math.max(HEAD_W, x) - 10), r.h);
          g.clip();
          g.fillStyle = col.text;
          g.fillText(clip.name, Math.max(HEAD_W, x) + 6, y + r.h / 2);
          g.restore();
        }
      }
    }

    // Track headers (fixed on the left).
    g.fillStyle = css.getPropertyValue("--panel").trim() || "#fff";
    g.fillRect(0, RULER_H, HEAD_W, view.h - RULER_H);
    g.font = "600 11px -apple-system, BlinkMacSystemFont, 'Inter', sans-serif";
    for (const r of rows) {
      const y = r.y - y0;
      if (y + r.h < RULER_H || y > view.h) continue;
      g.fillStyle = mut;
      g.fillText(r.track.name, 12, y + r.h / 2);
    }

    // Ruler (fixed on top).
    g.fillStyle = css.getPropertyValue("--panel").trim() || "#fff";
    g.fillRect(0, 0, view.w, RULER_H);
    g.fillStyle = edge;
    g.fillRect(0, RULER_H - 1, view.w, 1);
    const steps = [1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600];
    const stepSec = steps.find((s) => s * fps * zoom >= 90) ?? 7200;
    const stepF = stepSec * fps;
    g.font = "500 10.5px ui-monospace, SFMono-Regular, Menlo, monospace";
    for (let f = Math.max(0, Math.floor(fFrom / stepF) * stepF); f <= fTo; f += stepF) {
      const x = toX(f);
      if (x < HEAD_W - 1) continue;
      g.fillStyle = edge;
      g.fillRect(x, RULER_H - 8, 1, 8);
      g.fillStyle = mut;
      g.fillText(timecode(f + tcStart, fps), x + 4, RULER_H / 2);
    }
  }, [view, zoom, rows, hover, fps, tcStart]);

  const onMove = (e: React.MouseEvent) => {
    const el = scrollRef.current;
    if (!el || !zoom) return;
    const r = el.getBoundingClientRect();
    const px = e.clientX - r.left;
    const py = e.clientY - r.top;
    if (px < HEAD_W || py < RULER_H) return setHover(null);
    const frame = (px + el.scrollLeft - HEAD_W) / zoom;
    const y = py + el.scrollTop;
    const row = rows.find((rw) => y >= rw.y && y <= rw.y + rw.h);
    const clip = row?.track.clips.find((c) => frame >= c.start && frame <= c.start + c.duration);
    setHover(clip && row ? { clip, track: row.track, px, py } : null);
  };

  return (
    <div className="proj-timeline">
      <div className="proj-zoom">
        <button className="audio-btn proj-zbtn" onClick={() => zoomTo(zoom / 1.6)} aria-label="Zoom out" data-tip="Zoom out">
          <Minus size={15} />
        </button>
        <button className="audio-btn proj-zbtn" onClick={() => zoomTo(zoom * 1.6)} aria-label="Zoom in" data-tip="Zoom in">
          <Plus size={15} />
        </button>
        <button
          className="audio-btn proj-zbtn"
          onClick={() => {
            const el = scrollRef.current;
            if (el) {
              setZoom(fitZoom(el.clientWidth));
              el.scrollLeft = 0;
            }
          }}
          aria-label="Fit the whole timeline"
          data-tip="Fit"
        >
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
        onMouseMove={onMove}
        onMouseLeave={() => setHover(null)}
      >
        <div style={{ width: contentW, height: contentH, position: "relative" }}>
          <canvas ref={canvasRef} className="proj-canvas" style={{ width: view.w, height: view.h }} />
        </div>
      </div>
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
