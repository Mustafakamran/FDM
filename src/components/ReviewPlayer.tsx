import { useCallback, useEffect, useRef, useState } from "react";
import Hls from "hls.js";
import {
  Play,
  Pause,
  Volume2,
  VolumeX,
  Maximize2,
  Minimize2,
  SkipBack,
  SkipForward,
  ChevronLeft,
  ChevronRight,
  Gauge,
  Settings,
} from "lucide-react";
import { timecode } from "../lib/review";
import { onFrame, type Point } from "../lib/frame-marks";
import { noteText, type ReviewComment } from "../store/review";
import { useReviewDraft } from "../store/review-draft";
import { FrameMarks } from "./FrameMarks";
import {
  playbackMode,
  qualityOptions,
  activeQualityLabel,
  conservativeStartLevel,
  AUTO_LEVEL,
  type QualityOption,
} from "../lib/hls";

/** ~1 frame at 30fps, fps isn't exposed by <video>, so frame-step is approximate. */
const FRAME = 1 / 30;
const SPEEDS = [0.25, 0.5, 1, 1.5, 2];

interface Props {
  videoRef: React.RefObject<HTMLVideoElement | null>;
  /** Direct `/media` proxy URL, the no-transcode fallback source. */
  src: string;
  /** HLS `master.m3u8` URL, the adaptive-bitrate path (null while still building). */
  hlsSrc: string | null;
  /** When true, drop crossOrigin (PDF frame-capture won't work, but playback will). */
  noCors: boolean;
  comments: ReviewComment[];
  /** The Review tab is open: show the pin and drawing tools. */
  reviewing?: boolean;
  onPin: (text: string, at: Point, time: number) => void;
  duration: number;
  onDuration: (d: number) => void;
  onTime: (t: number) => void;
  onError: () => void;
  /** Playing a provider's own ready-made stream: a quiet white wordmark in the top corner. */
  source?: "dropbox" | "drive";
}

export function ReviewPlayer({ videoRef, src, hlsSrc, noCors, comments, duration, onDuration, onTime, onError, source, reviewing = false, onPin }: Props) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const barRef = useRef<HTMLDivElement>(null);
  const hideTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hlsRef = useRef<Hls | null>(null);
  const manifestTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const directRef = useRef(false); // true once we've fallen back to direct /media
  const attemptedPlay = useRef(false);

  const [playing, setPlaying] = useState(false);
  const [current, setCurrent] = useState(0);
  const [buffered, setBuffered] = useState(0);
  const [volume, setVolume] = useState(1);
  const [muted, setMuted] = useState(false);
  const [speed, setSpeed] = useState(1);
  const [speedOpen, setSpeedOpen] = useState(false);
  const [fs, setFs] = useState(false);
  const [show, setShow] = useState(true);
  const [hover, setHover] = useState<number | null>(null);
  const [hoverNote, setHoverNote] = useState<string | null>(null);
  const activeNote = useReviewDraft((s) => s.activeId);
  const marking = useReviewDraft((s) => s.tool !== null || s.pin !== null || s.shapes.length > 0);
  const [loading, setLoading] = useState(true); // until the first frame is ready
  const [failed, setFailed] = useState(false); // HLS + direct both failed

  // Quality menu, populated only when hls.js drives playback (so it exposes levels).
  const [levels, setLevels] = useState<{ height: number }[]>([]);
  const [curLevel, setCurLevel] = useState(AUTO_LEVEL); // user selection (-1 = Auto)
  const [loadingLevel, setLoadingLevel] = useState(AUTO_LEVEL); // what ABR is loading
  const [qualityOpen, setQualityOpen] = useState(false);

  const v = () => videoRef.current;

  // First frame is ready: drop the spinner and try to autoplay (browsers may block
  // autoplay-with-audio, that's fine, the Play button stays). Runs on `canplay`.
  const markReady = useCallback(() => {
    setLoading(false);
    setFailed(false);
    if (!attemptedPlay.current) {
      attemptedPlay.current = true;
      v()?.play().catch(() => {});
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Attach the video source: hls.js (ABR + quality menu) → native HLS → direct
  // /media. On a fatal hls.js error, OR if the manifest never parses (e.g. the
  // transcoder is hung/unavailable), we tear down and fall back to direct so a
  // review session never hard-breaks. Re-runs when the source URLs change.
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    setLoading(true);
    setFailed(false);
    directRef.current = false;
    attemptedPlay.current = false;

    const clearManifestTimer = () => {
      if (manifestTimer.current) {
        clearTimeout(manifestTimer.current);
        manifestTimer.current = null;
      }
    };

    // Direct-source fallback shared by every failure path.
    const useDirect = () => {
      clearManifestTimer();
      if (hlsRef.current) {
        hlsRef.current.destroy();
        hlsRef.current = null;
      }
      setLevels([]);
      setCurLevel(AUTO_LEVEL);
      setLoadingLevel(AUTO_LEVEL);
      directRef.current = true;
      if (video.src !== src) video.src = src;
      video.load();
    };

    const mode = hlsSrc
      ? playbackMode({
          hlsSupported: Hls.isSupported(),
          nativeHls: !!video.canPlayType("application/vnd.apple.mpegurl"),
        })
      : "direct";

    if (mode === "hls" && hlsSrc) {
      // Tuned for a just-in-time transcode backend: pull several segments ahead
      // so hls.js drives backend prefetch (large forward buffer), keep a modest
      // back-buffer, and tolerate small gaps. `startLevel` picks a CHEAP
      // rendition for first paint (set per-manifest below); ABR stays on after,
      // and capLevelToPlayerSize stays off so a large window isn't forced to a
      // high level before the transcoder is warm.
      const hls = new Hls({
        enableWorker: true,
        maxBufferLength: 60,
        maxMaxBufferLength: 120,
        backBufferLength: 30,
        maxBufferHole: 0.5,
        capLevelToPlayerSize: false,
      });
      hlsRef.current = hls;
      let recoveries = 0; // cap retries so a dead HLS path always falls back
      hls.loadSource(hlsSrc);
      hls.attachMedia(video);
      // If the manifest never parses (transcoder hung/unavailable), don't sit on a
      // frozen frame forever, fall back to direct play.
      manifestTimer.current = setTimeout(useDirect, 12000);

      hls.on(Hls.Events.MANIFEST_PARSED, (_e, data) => {
        clearManifestTimer();
        setLevels(data.levels.map((l) => ({ height: l.height })));
        setCurLevel(AUTO_LEVEL);
        // Start cheap: prefer the lowest rendition at/below 720p (a mid level),
        // falling back to the very lowest. This forces a fast first segment from
        // the transcoder; after the manifest is parsed we hand control back to
        // ABR (currentLevel = -1) so quality ramps up automatically.
        const start = conservativeStartLevel(data.levels.map((l) => ({ height: l.height })));
        hls.startLevel = start;
        hls.nextLevel = start; // honour the cheap pick for the first fragment
        hls.currentLevel = AUTO_LEVEL; // re-enable ABR for everything after
      });
      hls.on(Hls.Events.LEVEL_SWITCHED, (_e, data) => setLoadingLevel(data.level));
      hls.on(Hls.Events.ERROR, (_e, data) => {
        if (!data.fatal) return;
        // Try hls.js's own recovery for transient media/network faults a couple
        // of times; if it keeps failing (e.g. ffmpeg unavailable), tear down and
        // fall back to the direct /media URL so review never hard-breaks.
        if (recoveries < 2 && data.type === Hls.ErrorTypes.NETWORK_ERROR) {
          recoveries++;
          hls.startLoad();
        } else if (recoveries < 2 && data.type === Hls.ErrorTypes.MEDIA_ERROR) {
          recoveries++;
          hls.recoverMediaError();
        } else {
          useDirect();
        }
      });
    } else if (mode === "native" && hlsSrc) {
      // Native HLS (e.g. WKWebView): ABR is automatic; no manual level menu.
      directRef.current = true; // a native-HLS load error is a real failure
      video.src = hlsSrc;
      video.load();
    } else {
      useDirect();
    }

    return () => {
      clearManifestTimer();
      if (hlsRef.current) {
        hlsRef.current.destroy();
        hlsRef.current = null;
      }
    };
    // noCors re-keys the <video> (remount), so the source must be re-attached too.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [src, hlsSrc, noCors]);

  // Apply a manual quality selection (or restore Auto) to the live hls.js instance.
  const selectLevel = useCallback((level: number) => {
    setCurLevel(level);
    setQualityOpen(false);
    if (hlsRef.current) hlsRef.current.currentLevel = level;
  }, []);

  const seek = useCallback(
    (t: number) => {
      const el = v();
      if (!el || !Number.isFinite(t)) return;
      el.currentTime = Math.max(0, Math.min(t, el.duration || t));
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  const togglePlay = useCallback(() => {
    const el = v();
    if (!el) return;
    if (el.paused) el.play().catch(() => {});
    else el.pause();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const flashControls = useCallback(() => {
    setShow(true);
    if (hideTimer.current) clearTimeout(hideTimer.current);
    hideTimer.current = setTimeout(() => {
      if (v() && !v()!.paused) setShow(false);
    }, 2500);
  }, [videoRef]);

  // Keyboard shortcuts (ignored while typing in the comment box).
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      const el = document.activeElement;
      if (el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || (el as HTMLElement).isContentEditable)) return;
      const vid = v();
      if (!vid) return;
      switch (e.key) {
        case " ":
        case "k":
          e.preventDefault();
          togglePlay();
          break;
        case "j":
          seek(vid.currentTime - 10);
          break;
        case "l":
          seek(vid.currentTime + 10);
          break;
        case "ArrowLeft":
          e.preventDefault();
          seek(vid.currentTime - (e.shiftKey ? 1 : 5));
          break;
        case "ArrowRight":
          e.preventDefault();
          seek(vid.currentTime + (e.shiftKey ? 1 : 5));
          break;
        case ",":
          seek(vid.currentTime - FRAME);
          break;
        case ".":
          seek(vid.currentTime + FRAME);
          break;
        case "Home":
          seek(0);
          break;
        case "End":
          seek(vid.duration);
          break;
        case "m":
          vid.muted = !vid.muted;
          break;
        case "f":
          toggleFullscreen();
          break;
        default:
          return;
      }
      flashControls();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [seek, togglePlay, flashControls]);

  useEffect(() => {
    const onFs = () => setFs(document.fullscreenElement === wrapRef.current);
    document.addEventListener("fullscreenchange", onFs);
    return () => document.removeEventListener("fullscreenchange", onFs);
  }, []);

  function toggleFullscreen() {
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    else wrapRef.current?.requestFullscreen().catch(() => {});
  }

  // The scrub bar's rect doesn't change mid-drag or mid-hover, but naively
  // calling getBoundingClientRect() on every pointermove/mousemove forces a
  // synchronous layout reflow per pixel of movement - very noticeable jank
  // while scrubbing. Cache it once per drag/hover session instead, refreshed
  // only at the start of each (pointerdown / mouseenter).
  const barRectRef = useRef<DOMRect | null>(null);
  function refreshBarRect() {
    barRectRef.current = barRef.current?.getBoundingClientRect() ?? null;
  }
  function timeFromRect(clientX: number): number {
    const r = barRectRef.current;
    if (!r || !duration) return 0;
    const p = Math.max(0, Math.min(1, (clientX - r.left) / r.width));
    return p * duration;
  }

  function onScrubDown(e: React.PointerEvent) {
    e.preventDefault();
    (e.target as HTMLElement).setPointerCapture(e.pointerId);
    refreshBarRect();
    seek(timeFromRect(e.clientX));
    const move = (ev: PointerEvent) => seek(timeFromRect(ev.clientX));
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  }

  const pct = (t: number) => (duration > 0 ? `${Math.min(100, (t / duration) * 100)}%` : "0%");

  const qualities: QualityOption[] = levels.length ? qualityOptions(levels) : [];

  return (
    <div
      ref={wrapRef}
      className="group relative flex h-full w-full items-center justify-center overflow-hidden rounded-[var(--r-ctl)] bg-black"
      onPointerMove={flashControls}
      onMouseLeave={() => playing && setShow(false)}
    >
      {source && <SourceMark source={source} />}
      {/* eslint-disable-next-line jsx-a11y/media-has-caption */}
      {/* src is attached imperatively (hls.js or fallback) by the source effect. */}
      <video
        key={noCors ? "nocors" : "cors"}
        ref={videoRef}
        {...(noCors ? {} : { crossOrigin: "anonymous" as const })}
        className="h-full w-full object-contain"
        preload="auto"
        onClick={togglePlay}
        onDoubleClick={toggleFullscreen}
        onCanPlay={markReady}
        onLoadedMetadata={(e) => onDuration(e.currentTarget.duration || 0)}
        onDurationChange={(e) => onDuration(e.currentTarget.duration || 0)}
        onTimeUpdate={(e) => {
          setCurrent(e.currentTarget.currentTime);
          onTime(e.currentTarget.currentTime);
        }}
        onSeeked={(e) => {
          setCurrent(e.currentTarget.currentTime);
          onTime(e.currentTarget.currentTime);
        }}
        onPlay={() => {
          setPlaying(true);
          flashControls();
          const d = useReviewDraft.getState();
          d.setTool(null);
          d.setActive(null);
        }}
        onPause={() => {
          setPlaying(false);
          setShow(true);
        }}
        onProgress={(e) => {
          const b = e.currentTarget.buffered;
          if (b.length) setBuffered(b.end(b.length - 1));
        }}
        onVolumeChange={(e) => {
          setVolume(e.currentTarget.volume);
          setMuted(e.currentTarget.muted);
        }}
        onError={() => {
          // A <video> error only means failure once we're on the direct source;
          // on the HLS path, hls.js's own error handler drives the fallback.
          if (directRef.current) setFailed(true);
          onError();
        }}
      />

      {/* Loading spinner until the first frame is ready */}
      {loading && !failed && (
        <div className="absolute inset-0 grid place-items-center bg-black/25">
          <div className="h-9 w-9 animate-spin rounded-full border-2 border-white/30 border-t-white" />
        </div>
      )}

      {/* Playback failed on every source */}
      {failed && (
        <div className="absolute inset-0 grid place-items-center px-8 text-center">
          <p className="text-sm text-white/85">
            Couldn’t play this video. The transcoder may be unavailable, try reopening, or download the file to review it locally.
          </p>
        </div>
      )}

      {/* Center play affordance when paused */}
      {!playing && !loading && !failed && !marking && !comments.some((c) => (c.pin || c.shapes?.length) && onFrame(c.time, current)) && (
        <button
          onClick={togglePlay}
          aria-label="Play"
          className="absolute grid h-16 w-16 place-items-center rounded-full bg-black/45 text-white backdrop-blur-sm transition hover:bg-black/65"
        >
          <Play size={28} className="ml-1" />
        </button>
      )}

      <FrameMarks videoRef={videoRef} comments={comments} current={current} playing={playing} duration={duration} editable={reviewing && !failed} showTools={show} onPin={onPin} />

      {/* Controls */}
      <div
        className={`absolute inset-x-0 bottom-0 z-[3] bg-gradient-to-t from-black/85 via-black/45 to-transparent px-3 pb-2 pt-8 transition-opacity duration-200 ${
          show ? "opacity-100" : "pointer-events-none opacity-0"
        }`}
      >
        {/* Scrubber */}
        <div
          ref={barRef}
          onPointerDown={onScrubDown}
          onMouseEnter={refreshBarRect}
          onMouseMove={(e) => setHover(timeFromRect(e.clientX))}
          onMouseLeave={() => setHover(null)}
          className="group/bar relative mb-2 flex h-4 cursor-pointer items-center"
        >
          <div className="relative h-1.5 w-full rounded-full bg-white/25">
            <div className="absolute inset-y-0 left-0 rounded-full bg-white/35" style={{ width: pct(buffered) }} />
            <div className="absolute inset-y-0 left-0 rounded-full bg-[var(--accent)]" style={{ width: pct(current) }} />
            {/* playhead */}
            <div
              className="absolute top-1/2 h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-full bg-white opacity-0 shadow group-hover/bar:opacity-100"
              style={{ left: pct(current) }}
            />
            {/* comment markers */}
            {comments.map((c, i) => {
              const at = duration > 0 ? c.time / duration : 0;
              const open = hoverNote === c.id || (activeNote === c.id && !playing && onFrame(c.time, current));
              return (
                <button
                  key={c.id}
                  aria-label={`Comment at ${timecode(c.time)}: ${noteText(c)}`}
                  onPointerDown={(e) => {
                    e.stopPropagation();
                    v()?.pause();
                    seek(c.time);
                    useReviewDraft.getState().setActive(c.id);
                  }}
                  onMouseEnter={() => setHoverNote(c.id)}
                  onMouseLeave={() => setHoverNote(null)}
                  className={`note-marker ${open ? "is-open" : ""}`}
                  style={{ left: pct(c.time) }}
                >
                  <span className="note-marker-dot" />
                  {open && (
                    <span className={`note-bubble ${at < 0.2 ? "at-start" : at > 0.8 ? "at-end" : ""}`}>
                      <span className="tnum note-bubble-time">
                        {i + 1}. {timecode(c.time)}
                      </span>
                      <span className="line-clamp-4">{noteText(c)}</span>
                    </span>
                  )}
                </button>
              );
            })}
          </div>
          {/* hover time tooltip */}
          {hover !== null && !hoverNote && (
            <div
              className="tnum pointer-events-none absolute -top-7 -translate-x-1/2 rounded bg-black/80 px-1.5 py-0.5 text-[11px] text-white"
              style={{ left: pct(hover) }}
            >
              {timecode(hover)}
            </div>
          )}
        </div>

        {/* Buttons */}
        <div className="flex items-center gap-1 text-white">
          <Ctrl onClick={togglePlay} label={playing ? "Pause (k)" : "Play (k)"}>
            {playing ? <Pause size={18} /> : <Play size={18} />}
          </Ctrl>
          <Ctrl onClick={() => seek((v()?.currentTime ?? 0) - 10)} label="Back 10s (j)">
            <SkipBack size={17} />
          </Ctrl>
          <Ctrl onClick={() => seek((v()?.currentTime ?? 0) + 10)} label="Forward 10s (l)">
            <SkipForward size={17} />
          </Ctrl>
          <Ctrl onClick={() => seek((v()?.currentTime ?? 0) - FRAME)} label="Previous frame (,)">
            <ChevronLeft size={18} />
          </Ctrl>
          <Ctrl onClick={() => seek((v()?.currentTime ?? 0) + FRAME)} label="Next frame (.)">
            <ChevronRight size={18} />
          </Ctrl>

          {/* Volume */}
          <Ctrl onClick={() => v() && (v()!.muted = !v()!.muted)} label="Mute (m)">
            {muted || volume === 0 ? <VolumeX size={18} /> : <Volume2 size={18} />}
          </Ctrl>
          <input
            type="range"
            min={0}
            max={1}
            step={0.05}
            value={muted ? 0 : volume}
            onChange={(e) => {
              const el = v();
              if (el) {
                el.volume = Number(e.target.value);
                el.muted = Number(e.target.value) === 0;
              }
            }}
            aria-label="Volume"
            title="Volume"
            className="h-1 w-16 cursor-pointer accent-[var(--accent)]"
          />

          <span className="tnum ml-2 text-xs text-white/90">
            {timecode(current)} <span className="text-white/50">/ {timecode(duration)}</span>
          </span>

          <div className="ml-auto flex items-center gap-1">
            {/* Quality (hls.js only, native/direct have no manual level menu) */}
            {qualities.length > 0 && (
              <div className="relative">
                <button
                  onClick={() => setQualityOpen((o) => !o)}
                  className="flex items-center gap-1 rounded px-2 py-1 text-xs text-white hover:bg-white/15"
                  aria-label="Quality"
                  title="Quality"
                >
                  <Settings size={16} /> {activeQualityLabel(curLevel, loadingLevel, levels)}
                </button>
                {qualityOpen && (
                  <div className="absolute bottom-9 right-0 overflow-hidden rounded-[var(--r-sm)] bg-black/90 py-1 text-xs text-white shadow-lg">
                    {qualities.map((q) => (
                      <button
                        key={q.level}
                        onClick={() => selectLevel(q.level)}
                        className={`block w-24 px-3 py-1.5 text-left hover:bg-white/15 ${
                          q.level === curLevel ? "text-[var(--accent)]" : ""
                        }`}
                      >
                        {q.label}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* Speed */}
            <div className="relative">
              <button
                onClick={() => setSpeedOpen((o) => !o)}
                className="flex items-center gap-1 rounded px-2 py-1 text-xs text-white hover:bg-white/15"
                aria-label="Playback speed"
                title="Playback speed"
              >
                <Gauge size={16} /> {speed}×
              </button>
              {speedOpen && (
                <div className="absolute bottom-9 right-0 overflow-hidden rounded-[var(--r-sm)] bg-black/90 py-1 text-xs text-white shadow-lg">
                  {SPEEDS.map((s) => (
                    <button
                      key={s}
                      onClick={() => {
                        const el = v();
                        if (el) el.playbackRate = s;
                        setSpeed(s);
                        setSpeedOpen(false);
                      }}
                      className={`block w-20 px-3 py-1.5 text-left hover:bg-white/15 ${s === speed ? "text-[var(--accent)]" : ""}`}
                    >
                      {s}×
                    </button>
                  ))}
                </div>
              )}
            </div>
            <Ctrl onClick={toggleFullscreen} label="Fullscreen (f)">
              {fs ? <Minimize2 size={17} /> : <Maximize2 size={17} />}
            </Ctrl>
          </div>
        </div>
      </div>
    </div>
  );
}

function Ctrl({ onClick, label, children }: { onClick: () => void; label: string; children: React.ReactNode }) {
  return (
    <button
      onClick={onClick}
      aria-label={label}
      title={label}
      className="flex h-8 w-8 items-center justify-center rounded text-white/90 hover:bg-white/15 hover:text-white"
    >
      {children}
    </button>
  );
}

/**
 * Which provider's ready-made stream is playing: a white wordmark in the top-right corner,
 * out of the way of the controls and their menus.
 */
function SourceMark({ source }: { source: "dropbox" | "drive" }) {
  return (
    <div className="src-mark" aria-label={source === "dropbox" ? "Playing Dropbox's stream" : "Playing Google Drive's stream"}>
      {source === "dropbox" ? (
        <svg viewBox="0 0 24 24" width="14" height="14" aria-hidden fill="currentColor">
          <path d="M6 2 0 5.9l6 3.9 6-3.9zm12 0-6 3.9 6 3.9 6-3.9zM0 13.7l6 3.9 6-3.9-6-3.9zm18-3.9-6 3.9 6 3.9 6-3.9zM6 18.9l6 3.9 6-3.9-6-3.9z" />
        </svg>
      ) : (
        <svg viewBox="0 0 24 24" width="14" height="14" aria-hidden fill="currentColor">
          <path d="M8.1 2h7.8l7.8 13.5-3.9 6.5H4.2L.3 15.5zm.9 1.6L2.2 15.5l2.9 4.9L12 8.4zM10.3 15.1h11l-2.5 4.4H7.7zM15 3.6H9.6l6.8 11.6h5.4z" />
        </svg>
      )}
      <span>{source === "dropbox" ? "Dropbox" : "Google Drive"}</span>
    </div>
  );
}
