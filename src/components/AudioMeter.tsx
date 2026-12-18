import { useEffect, useRef, useState } from "react";
import { CLIP_DB, FLOOR_DB, METER_MARKS, holdPeak, meterPosition, peakDb, type Held } from "../lib/audio-meter";
import type { MeterGraph } from "../lib/audio-graph";

const COLOR = { green: "#3fcf57", yellow: "#efd24a", red: "#e5483a" };
const LABELS = 22; // px for the scale, left of the bars
const BAR = 7;
const GAP = 3;
const PAD = 6;

/**
 * Peak meter for the review player, drawn like DaVinci Resolve's: two bars on the same scale, a
 * peak line that holds, and a light on top of each bar that stays on after a clip until clicked.
 * `graph` is null until the sound is connected; `unavailable` when it can't be for this video.
 */
export function AudioMeter({ graph, unavailable, onStart }: { graph: MeterGraph | null; unavailable: boolean; onStart: () => void }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [clipped, setClipped] = useState<[boolean, boolean]>([false, false]);
  const clipRef = useRef(clipped);
  clipRef.current = clipped;

  useEffect(() => {
    const c = canvas.current;
    if (!c) return;
    const ctx2d = c.getContext("2d");
    if (!ctx2d) return;
    const buf = graph ? new Float32Array(graph.analysers[0].fftSize) : null;
    const held: Held[] = [
      { db: FLOOR_DB, at: 0 },
      { db: FLOOR_DB, at: 0 },
    ];
    let raf = 0;
    const draw = () => {
      const dpr = window.devicePixelRatio || 1;
      const w = c.clientWidth;
      const h = c.clientHeight;
      if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) {
        c.width = Math.round(w * dpr);
        c.height = Math.round(h * dpr);
      }
      ctx2d.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx2d.clearRect(0, 0, w, h);
      const top = PAD + 8; // room for the clip lights
      const bottom = h - PAD;
      const span = bottom - top;
      const y = (db: number) => bottom - meterPosition(db) * span;

      // Scale
      ctx2d.font = "500 9px -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif";
      ctx2d.textAlign = "right";
      ctx2d.textBaseline = "middle";
      for (const m of METER_MARKS) {
        ctx2d.fillStyle = "rgba(255,255,255,0.5)";
        ctx2d.fillText(String(m), LABELS - 5, y(m));
        ctx2d.fillRect(LABELS - 3, Math.round(y(m)), 2, 1);
      }

      const now = performance.now();
      const clips: [boolean, boolean] = [...clipRef.current];
      let newClip = false;
      for (let ch = 0; ch < 2; ch++) {
        const x = LABELS + ch * (BAR + GAP);
        let db = FLOOR_DB;
        if (graph && buf) {
          graph.analysers[ch].getFloatTimeDomainData(buf);
          db = peakDb(buf);
        }
        if (db >= CLIP_DB && !clips[ch]) {
          clips[ch] = true;
          newClip = true;
        }
        held[ch] = holdPeak(held[ch], db, now);
        // Unlit meter, then the lit part in its zone colours.
        for (const [from, to, color] of [
          [FLOOR_DB, -18, COLOR.green],
          [-18, -6, COLOR.yellow],
          [-6, 0, COLOR.red],
        ] as const) {
          ctx2d.globalAlpha = 0.16;
          ctx2d.fillStyle = color;
          ctx2d.fillRect(x, y(to), BAR, y(from) - y(to));
          if (db > from) {
            ctx2d.globalAlpha = 1;
            ctx2d.fillRect(x, y(Math.min(db, to)), BAR, y(from) - y(Math.min(db, to)));
          }
        }
        // Segment lines, as on a hardware meter.
        ctx2d.globalAlpha = 0.35;
        ctx2d.fillStyle = "#000";
        for (let yy = bottom - 3; yy > top; yy -= 3) ctx2d.fillRect(x, yy, BAR, 1);
        // Peak hold
        if (held[ch].db > FLOOR_DB) {
          ctx2d.globalAlpha = 1;
          ctx2d.fillStyle = held[ch].db >= -6 ? COLOR.red : held[ch].db >= -18 ? COLOR.yellow : COLOR.green;
          ctx2d.fillRect(x, Math.round(y(held[ch].db)) - 1, BAR, 2);
        }
        ctx2d.globalAlpha = 1;
      }
      if (newClip) setClipped(clips);
      raf = requestAnimationFrame(draw);
    };
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, [graph]);

  const note = unavailable ? "No meter for this video" : graph ? null : "Click to show levels";
  return (
    <div className="audio-meter" onClick={() => !graph && !unavailable && onStart()} title={note ?? "Audio levels (peak, dBFS)"}>
      <div className="audio-meter-clips" style={{ left: LABELS + PAD }}>
        {clipped.map((on, ch) => (
          <button
            key={ch}
            className={`audio-meter-clip ${on ? "is-on" : ""}`}
            style={{ width: BAR, marginRight: ch === 0 ? GAP : 0 }}
            onClick={(e) => {
              e.stopPropagation();
              setClipped([false, false]);
            }}
            aria-label={on ? "Clipped. Click to reset" : "No clipping"}
            title={on ? "Clipped. Click to reset" : "No clipping"}
          />
        ))}
      </div>
      <canvas ref={canvas} className="audio-meter-canvas" aria-hidden />
      {note && <span className="audio-meter-note">{note}</span>}
    </div>
  );
}
