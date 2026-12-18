import { useEffect, useRef, useState } from "react";
import { MoreHorizontal } from "lucide-react";
import { CLIP_DB, FLOOR_DB, holdPeak, meterPosition, type Held } from "../lib/audio-meter";
import { readLevels, useAudioMeter, type MeterLayout } from "../store/audio-meter";

const MARKS = [-50, -30, -20, -10, -5, 0];
const ZONES = [
  [FLOOR_DB, -18, "#3fbf5a"],
  [-18, -6, "#e6c544"],
  [-6, 0, "#e5483a"],
] as const;
const zoneColor = (db: number) => (db >= -6 ? ZONES[2][2] : db >= -18 ? ZONES[1][2] : ZONES[0][2]);

export const LAYOUTS: { id: MeterLayout; label: string }[] = [
  { id: "bottom", label: "Across the bottom" },
  { id: "wide", label: "Tall, full width" },
  { id: "right", label: "Slim, on the right" },
  { id: "left", label: "Slim, on the left" },
];

/**
 * The review's audio meter in the side panel: left and right peak level on Resolve's scale, a peak
 * line that holds, and a light per side that stays on after a clip (click the meter to reset).
 * Four layouts (store/audio-meter): across the bottom, tall at full width, or a slim rail on
 * either side. The review player feeds it.
 */
export function AudioMeter() {
  const status = useAudioMeter((s) => s.status);
  const layout = useAudioMeter((s) => s.layout);
  const canvas = useRef<HTMLCanvasElement>(null);
  const clipped = useRef<[boolean, boolean]>([false, false]);
  const [menu, setMenu] = useState(false);
  const vertical = layout !== "bottom";
  const slim = layout === "left" || layout === "right";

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
      const mut = getComputedStyle(c).getPropertyValue("--mut").trim() || "#888";
      const levels = readLevels();
      const now = performance.now();
      const dbs = [0, 1].map((ch) => {
        const db = levels ? levels[ch] : FLOOR_DB;
        held[ch] = holdPeak(held[ch], db, now);
        if (db >= CLIP_DB) clipped.current[ch] = true;
        return db;
      });
      g.textBaseline = "middle";
      g.fillStyle = mut;

      if (!vertical) {
        // Across: L and R bars, the scale underneath, clip lights at the right end.
        const BAR = 5, GAP = 4, SIDE = 12, CLIP = 9;
        const x0 = SIDE, x1 = w - CLIP;
        const x = (db: number) => x0 + meterPosition(db) * (x1 - x0);
        g.font = "600 9px -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif";
        for (let ch = 0; ch < 2; ch++) {
          const y = ch * (BAR + GAP);
          g.fillStyle = mut;
          g.textAlign = "left";
          g.fillText(ch ? "R" : "L", 0, y + BAR / 2 + 0.5);
          for (const [from, to, color] of ZONES) {
            g.fillStyle = color;
            g.globalAlpha = 0.18;
            g.fillRect(x(from), y, x(to) - x(from), BAR);
            if (dbs[ch] > from) {
              g.globalAlpha = 1;
              g.fillRect(x(from), y, x(Math.min(dbs[ch], to)) - x(from), BAR);
            }
          }
          g.globalAlpha = 1;
          if (held[ch].db > FLOOR_DB + 1) {
            g.fillStyle = zoneColor(held[ch].db);
            g.fillRect(Math.round(x(held[ch].db)) - 1, y, 2, BAR);
          }
          g.globalAlpha = clipped.current[ch] ? 1 : 0.18;
          g.fillStyle = ZONES[2][2];
          g.fillRect(w - CLIP + 4, y, CLIP - 4, BAR);
          g.globalAlpha = 1;
        }
        g.fillStyle = mut;
        g.textAlign = "center";
        for (const m of MARKS) g.fillText(String(m), Math.min(x(m), x1 - 4), 2 * BAR + GAP + 9);
      } else {
        // Upright: scale on the left, two bars, clip lights on top.
        const LABELS = slim ? 20 : 26;
        const GAP = slim ? 2 : 6;
        // Both bars share the width beside the scale: a full-width meter is two broad columns.
        const BAR = (w - LABELS - GAP) / 2;
        const left = LABELS;
        const top = 10, bottom = h - 4;
        const y = (db: number) => bottom - meterPosition(db) * (bottom - top);
        g.font = `600 ${slim ? 8 : 9.5}px -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif`;
        g.textAlign = "right";
        const marks = slim && h < 260 ? [0, -10, -20, -50] : MARKS;
        for (const m of marks) g.fillText(String(m), LABELS - 3, y(m));
        for (let ch = 0; ch < 2; ch++) {
          const x = left + ch * (BAR + GAP);
          for (const [from, to, color] of ZONES) {
            g.fillStyle = color;
            g.globalAlpha = 0.18;
            g.fillRect(x, y(to), BAR, y(from) - y(to));
            if (dbs[ch] > from) {
              g.globalAlpha = 1;
              const t = y(Math.min(dbs[ch], to));
              g.fillRect(x, t, BAR, y(from) - t);
            }
          }
          g.globalAlpha = 1;
          if (held[ch].db > FLOOR_DB + 1) {
            g.fillStyle = zoneColor(held[ch].db);
            g.fillRect(x, Math.round(y(held[ch].db)) - 1, BAR, 2);
          }
          g.globalAlpha = clipped.current[ch] ? 1 : 0.18;
          g.fillStyle = ZONES[2][2];
          g.fillRect(x, 1, BAR, 5);
          g.globalAlpha = 1;
          g.fillStyle = mut;
        }
      }
      raf = requestAnimationFrame(draw);
    };
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, [vertical, slim]);

  const note = status === "unavailable" ? (slim ? "No levels" : "Levels aren't available for this video") : status === "waiting" ? (slim ? "Play" : "Play the video to see levels") : null;
  return (
    <div
      className={`audio-meter is-${layout}`}
      onClick={() => (clipped.current = [false, false])}
      onContextMenu={(e) => {
        e.preventDefault();
        setMenu(true);
      }}
      title={note ?? "Peak level, left and right. A red light means the sound clipped: click to reset."}
      aria-label="Audio levels"
    >
      <canvas ref={canvas} className={note ? "is-idle" : ""} aria-hidden />
      {note && <span className="audio-meter-note">{note}</span>}
      <button
        className="audio-meter-more"
        aria-label="Meter layout"
        data-tip="Meter layout"
        onClick={(e) => {
          e.stopPropagation();
          setMenu((m) => !m);
        }}
      >
        <MoreHorizontal size={13} />
      </button>
      {menu && (
        <>
          <div className="fixed inset-0 z-[60]" onClick={(e) => (e.stopPropagation(), setMenu(false))} />
          <div className="audio-meter-menu" role="menu">
            {LAYOUTS.map((l) => (
              <button
                key={l.id}
                role="menuitemradio"
                aria-checked={layout === l.id}
                className={layout === l.id ? "on" : ""}
                onClick={(e) => {
                  e.stopPropagation();
                  useAudioMeter.getState().setLayout(l.id);
                  setMenu(false);
                }}
              >
                {l.label}
              </button>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
