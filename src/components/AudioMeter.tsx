import { useEffect, useRef } from "react";
import { CLIP_DB, FLOOR_DB, holdPeak, meterPosition, type Held } from "../lib/audio-meter";
import { readLevels, useAudioMeter } from "../store/audio-meter";

const MARKS = [-50, -30, -20, -10, -5, 0];
const ZONES = [
  [FLOOR_DB, -18, "#3fbf5a"],
  [-18, -6, "#e6c544"],
  [-6, 0, "#e5483a"],
] as const;
const SIDE = 12; // px for the L / R letters
const CLIP = 9; // px at the right for the clip lights
const BAR = 5;
const GAP = 4;

/**
 * The review's audio meter, docked at the top of the side panel: left and right peak level on
 * Resolve's scale, a peak line that holds, and a light at the end of each bar that stays on after
 * a clip. Click the meter to reset the lights. The review player feeds it (store/audio-meter).
 */
export function AudioMeter() {
  const status = useAudioMeter((s) => s.status);
  const canvas = useRef<HTMLCanvasElement>(null);
  const clipped = useRef<[boolean, boolean]>([false, false]);

  useEffect(() => {
    const c = canvas.current;
    const g = c?.getContext("2d");
    if (!c || !g) return;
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
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      g.clearRect(0, 0, w, h);
      const css = getComputedStyle(c);
      const mut = css.getPropertyValue("--mut").trim() || "#888";
      const x0 = SIDE;
      const x1 = w - CLIP;
      const x = (db: number) => x0 + meterPosition(db) * (x1 - x0);
      const levels = readLevels();
      const now = performance.now();
      g.font = "600 9px -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif";
      g.textBaseline = "middle";
      for (let ch = 0; ch < 2; ch++) {
        const y = ch * (BAR + GAP);
        const db = levels ? levels[ch] : FLOOR_DB;
        held[ch] = holdPeak(held[ch], db, now);
        if (db >= CLIP_DB) clipped.current[ch] = true;
        g.fillStyle = mut;
        g.textAlign = "left";
        g.fillText(ch ? "R" : "L", 0, y + BAR / 2 + 0.5);
        for (const [from, to, color] of ZONES) {
          g.fillStyle = color;
          g.globalAlpha = 0.18;
          g.fillRect(x(from), y, x(to) - x(from), BAR);
          if (db > from) {
            g.globalAlpha = 1;
            g.fillRect(x(from), y, x(Math.min(db, to)) - x(from), BAR);
          }
        }
        if (held[ch].db > FLOOR_DB + 1) {
          g.globalAlpha = 1;
          g.fillStyle = held[ch].db >= -6 ? ZONES[2][2] : held[ch].db >= -18 ? ZONES[1][2] : ZONES[0][2];
          g.fillRect(Math.round(x(held[ch].db)) - 1, y, 2, BAR);
        }
        g.globalAlpha = clipped.current[ch] ? 1 : 0.18;
        g.fillStyle = ZONES[2][2];
        g.fillRect(w - CLIP + 4, y, CLIP - 4, BAR);
        g.globalAlpha = 1;
      }
      // Scale
      const ty = 2 * BAR + GAP + 9;
      g.fillStyle = mut;
      g.textAlign = "center";
      for (const m of MARKS) g.fillText(String(m), Math.min(x(m), x1 - 4), ty);
      raf = requestAnimationFrame(draw);
    };
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, []);

  const note = status === "unavailable" ? "Levels aren't available for this video" : status === "waiting" ? "Play the video to see levels" : null;
  return (
    <div
      className="audio-meter"
      onClick={() => (clipped.current = [false, false])}
      title={note ?? "Peak level, left and right. A red light means the sound clipped: click to reset."}
      aria-label="Audio levels"
    >
      <canvas ref={canvas} className={note ? "is-idle" : ""} aria-hidden />
      {note && <span className="audio-meter-note">{note}</span>}
    </div>
  );
}
