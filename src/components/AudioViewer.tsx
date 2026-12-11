import { useCallback, useEffect, useRef, useState } from "react";
import { Pause, Play, Repeat, RotateCcw, RotateCw, Volume2, VolumeX } from "lucide-react";
import { fmtTime, nextSpeed, peaks } from "../lib/waveform";

/** Above this the file isn't read whole for the waveform (it would take long and lots of memory). */
const WAVE_MAX_BYTES = 150 * 1024 * 1024;
const BAR = 3;
const GAP = 2;

/**
 * Audio viewer: a full-width waveform (bars rising from the bottom) you click or drag to seek (played part bright, the rest dim,
 * the spot under the pointer previewed with its time), with play, 10-second skips, loop, speed and
 * volume. The waveform is decoded from the file in the app; past WAVE_MAX_BYTES, or if the format
 * won't decode, a plain track bar stands in.
 */
export function AudioViewer({ url, size, onError }: { url: string; size: number; onError: (m: string) => void }) {
  const audioRef = useRef<HTMLAudioElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const [raw, setRaw] = useState<Float32Array[] | null>(null);
  const [waveState, setWaveState] = useState<"loading" | "ready" | "none">(size > WAVE_MAX_BYTES ? "none" : "loading");
  const [bars, setBars] = useState<number[]>([]);
  const [width, setWidth] = useState(0);
  const [height, setHeight] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [t, setT] = useState(0);
  const [dur, setDur] = useState(0);
  const [hover, setHover] = useState<number | null>(null);
  const [speed, setSpeed] = useState(1);
  const [loop, setLoop] = useState(false);
  const [vol, setVol] = useState(1);
  const [muted, setMuted] = useState(false);
  const dragging = useRef(false);

  // Decode once for the waveform (the <audio> element plays the stream itself).
  useEffect(() => {
    if (size > WAVE_MAX_BYTES) return;
    const ac = new AbortController();
    (async () => {
      try {
        const buf = await (await fetch(url, { signal: ac.signal })).arrayBuffer();
        const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        const ctx = new Ctx();
        const audio = await ctx.decodeAudioData(buf);
        void ctx.close();
        const chans = Array.from({ length: Math.min(2, audio.numberOfChannels) }, (_, i) => audio.getChannelData(i));
        setRaw(chans);
        setWaveState("ready");
      } catch {
        if (!ac.signal.aborted) setWaveState("none");
      }
    })();
    return () => ac.abort();
  }, [url, size]);

  // Track the waveform box size; bars follow the width.
  useEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => {
      setWidth(el.clientWidth);
      setHeight(el.clientHeight);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  useEffect(() => {
    if (raw && width) setBars(peaks(raw, Math.max(1, Math.floor(width / (BAR + GAP)))));
  }, [raw, width]);

  const progress = dur > 0 ? t / dur : 0;

  // Draw: bars rising from the bottom; played bright over a shaded band, the stretch to the
  // pointer half-bright, the rest dim.
  useEffect(() => {
    const c = canvasRef.current;
    if (!c || !width || !height) return;
    const dpr = window.devicePixelRatio || 1;
    c.width = Math.round(width * dpr);
    c.height = Math.round(height * dpr);
    const g = c.getContext("2d");
    if (!g) return;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, width, height);
    const playedX = progress * width;
    const hoverX = hover !== null ? hover * width : null;
    // The played part sits on a slightly lighter band.
    if (dur > 0 && playedX > 0) {
      g.fillStyle = "rgba(255,255,255,0.07)";
      g.fillRect(0, 0, playedX, height);
    }
    const list = bars.length ? bars : placeholder(Math.floor(width / (BAR + GAP)));
    list.forEach((v, i) => {
      const x = i * (BAR + GAP);
      const h = Math.max(2, v * (height * 0.86));
      const played = x + BAR <= playedX;
      const inHover = hoverX !== null && ((x >= playedX && x <= hoverX) || (x <= playedX && x >= hoverX));
      g.fillStyle = waveState === "loading" ? "rgba(255,255,255,0.10)" : played ? "rgba(255,255,255,0.95)" : inHover ? "rgba(255,255,255,0.55)" : "rgba(255,255,255,0.24)";
      roundBar(g, x, height - h, BAR, h);
    });
    // Playhead.
    if (dur > 0) {
      g.fillStyle = "rgba(255,255,255,0.9)";
      g.fillRect(Math.min(width - 1.5, playedX), 0, 1.5, height);
    }
  }, [bars, width, height, progress, hover, waveState, dur]);

  const audio = () => audioRef.current;
  const toggle = useCallback(() => {
    const a = audioRef.current;
    if (!a) return;
    if (a.paused) void a.play().catch(() => {});
    else a.pause();
  }, []);
  const seekFrac = (f: number) => {
    const a = audio();
    if (a && dur > 0) a.currentTime = Math.min(dur, Math.max(0, f * dur));
  };
  const fracAt = (clientX: number) => {
    const r = boxRef.current!.getBoundingClientRect();
    return Math.min(1, Math.max(0, (clientX - r.left) / r.width));
  };
  const skip = (s: number) => {
    const a = audio();
    if (a) a.currentTime = Math.min(dur || a.duration || 0, Math.max(0, a.currentTime + s));
  };

  // Space plays / pauses (unless typing somewhere).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== " " || (e.target as HTMLElement)?.closest("input,textarea,[contenteditable=true]")) return;
      e.preventDefault();
      toggle();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [toggle]);

  useEffect(() => {
    const a = audio();
    if (a) a.playbackRate = speed;
  }, [speed]);
  useEffect(() => {
    const a = audio();
    if (!a) return;
    a.volume = vol;
    a.muted = muted;
  }, [vol, muted]);

  return (
    <div className="audio-view animate-fade">
      <audio
        ref={audioRef}
        src={url}
        autoPlay
        loop={loop}
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onTimeUpdate={(e) => setT(e.currentTarget.currentTime)}
        onLoadedMetadata={(e) => setDur(e.currentTarget.duration)}
        onError={() => onError("The player couldn’t decode this audio. Download it to play in your app.")}
      />
      <div
        ref={boxRef}
        className="audio-wave"
        role="slider"
        aria-label="Seek"
        aria-valuemin={0}
        aria-valuemax={Math.round(dur)}
        aria-valuenow={Math.round(t)}
        onPointerDown={(e) => {
          dragging.current = true;
          e.currentTarget.setPointerCapture(e.pointerId);
          seekFrac(fracAt(e.clientX));
        }}
        onPointerMove={(e) => {
          const f = fracAt(e.clientX);
          setHover(f);
          if (dragging.current) seekFrac(f);
        }}
        onPointerUp={() => (dragging.current = false)}
        onPointerLeave={() => setHover(null)}
      >
        <canvas ref={canvasRef} style={{ width: "100%", height: "100%" }} />
        {waveState === "none" && <div className="audio-track"><span style={{ width: `${progress * 100}%` }} /></div>}
        {hover !== null && dur > 0 && (
          <span className="audio-hover-time" style={{ left: `${hover * 100}%` }}>
            {fmtTime(hover * dur)}
          </span>
        )}
      </div>

      <div className="audio-controls">
        <button className="audio-play" onClick={toggle} aria-label={playing ? "Pause" : "Play"}>
          {playing ? <Pause size={18} fill="currentColor" /> : <Play size={18} fill="currentColor" className="ml-0.5" />}
        </button>
        <span className="tnum text-[13px] text-white/85">
          {fmtTime(t)} <span className="text-white/40">/ {fmtTime(dur)}</span>
        </span>
        <span className="flex-1" />
        <button className="audio-btn" onClick={() => skip(-10)} aria-label="Back 10 seconds" data-tip="Back 10 s">
          <RotateCcw size={16} />
        </button>
        <button className="audio-btn" onClick={() => skip(10)} aria-label="Forward 10 seconds" data-tip="Forward 10 s">
          <RotateCw size={16} />
        </button>
        <button className={`audio-btn ${loop ? "is-on" : ""}`} onClick={() => setLoop((l) => !l)} aria-pressed={loop} aria-label="Loop" data-tip="Loop">
          <Repeat size={16} />
        </button>
        <button className="audio-btn tnum w-auto px-2 text-[12.5px] font-semibold" onClick={() => setSpeed((s) => nextSpeed(s))} aria-label="Playback speed" data-tip="Speed">
          {speed}×
        </button>
        <button className="audio-btn" onClick={() => setMuted((m) => !m)} aria-label={muted ? "Unmute" : "Mute"}>
          {muted || vol === 0 ? <VolumeX size={16} /> : <Volume2 size={16} />}
        </button>
        <input
          type="range"
          min={0}
          max={1}
          step={0.01}
          value={muted ? 0 : vol}
          onChange={(e) => {
            setVol(Number(e.target.value));
            setMuted(false);
          }}
          aria-label="Volume"
          className="audio-vol"
        />
      </div>
    </div>
  );
}

function roundBar(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number) {
  const r = Math.min(w / 2, h / 2);
  g.beginPath();
  g.moveTo(x + r, y);
  g.arcTo(x + w, y, x + w, y + h, r);
  g.arcTo(x + w, y + h, x, y + h, r);
  g.arcTo(x, y + h, x, y, r);
  g.arcTo(x, y, x + w, y, r);
  g.fill();
}

/** A soft wave shape to show while the real one is being read. */
function placeholder(n: number): number[] {
  return Array.from({ length: Math.max(0, n) }, (_, i) => 0.25 + 0.2 * Math.abs(Math.sin(i / 9)) + 0.1 * Math.abs(Math.sin(i / 3.3)));
}
