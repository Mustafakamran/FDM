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
  { id: "panel", label: "In the side panel" },
  { id: "video", label: "Over the video" },
];

/**
 * The review's audio meter: left and right peak level across Resolve's scale, a peak line that
 * holds, and a light per side that stays on after a clip (click the meter to reset). It sits across
 * the bottom of the side panel, or floats over the video (ReviewPlayer places and sizes that one).
 * The review player feeds it.
 */
export function AudioMeter({ floating = false }: { floating?: boolean }) {
  const status = useAudioMeter((s) => s.status);
  const layout = useAudioMeter((s) => s.layout);
  const canvas = useRef<HTMLCanvasElement>(null);
  const clipped = useRef<[boolean, boolean]>([false, false]);
  const [menu, setMenu] = useState(false);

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
      const mut = floating ? "rgba(255,255,255,0.7)" : getComputedStyle(c).getPropertyValue("--mut").trim() || "#888";
      const levels = readLevels();
      const now = performance.now();
      // The scale takes 11px under the bars; the bars share the rest, so a bigger meter has thicker bars.
      const scale = h >= 26;
      const GAP = Math.max(2, Math.round(h * 0.1));
      const BAR = Math.max(3, Math.floor((h - (scale ? 12 : 0) - GAP) / 2));
      const SIDE = 12, CLIP = 9;
      const x0 = SIDE, x1 = w - CLIP;
      const x = (db: number) => x0 + meterPosition(db) * (x1 - x0);
      g.font = "600 9px -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif";
      g.textBaseline = "middle";
      for (let ch = 0; ch < 2; ch++) {
        const db = levels ? levels[ch] : FLOOR_DB;
        held[ch] = holdPeak(held[ch], db, now);
        if (db >= CLIP_DB) clipped.current[ch] = true;
        const y = ch * (BAR + GAP);
        g.fillStyle = mut;
        g.textAlign = "left";
        g.fillText(ch ? "R" : "L", 0, y + BAR / 2 + 0.5);
        for (const [from, to, color] of ZONES) {
          g.fillStyle = color;
          g.globalAlpha = floating ? 0.28 : 0.18;
          g.fillRect(x(from), y, x(to) - x(from), BAR);
          if (db > from) {
            g.globalAlpha = 1;
            g.fillRect(x(from), y, x(Math.min(db, to)) - x(from), BAR);
          }
        }
        g.globalAlpha = 1;
        if (held[ch].db > FLOOR_DB + 1) {
          g.fillStyle = zoneColor(held[ch].db);
          g.fillRect(Math.round(x(held[ch].db)) - 1, y, 2, BAR);
        }
        g.globalAlpha = clipped.current[ch] ? 1 : floating ? 0.3 : 0.18;
        g.fillStyle = ZONES[2][2];
        g.fillRect(w - CLIP + 4, y, CLIP - 4, BAR);
        g.globalAlpha = 1;
      }
      if (scale) {
        g.fillStyle = mut;
        g.textAlign = "center";
        for (const m of MARKS) g.fillText(String(m), Math.min(x(m), x1 - 4), 2 * BAR + GAP + 7);
      }
      raf = requestAnimationFrame(draw);
    };
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, [floating]);

  const note = status === "unavailable" ? "Levels aren't available for this video" : status === "waiting" ? "Play the video to see levels" : null;
  return (
    <div
      className={`audio-meter ${floating ? "is-video" : "is-panel"}`}
      onClick={() => (clipped.current = [false, false])}
      onContextMenu={(e) => {
        e.preventDefault();
        setMenu(true);
      }}
      title={note ?? "Peak level, left and right. A red light means the sound clipped: click to reset."}
      aria-label="Audio levels"
    >
      <canvas ref={canvas} className={note ? "is-idle" : ""} aria-hidden />
      {note && <span className="audio-meter-note">{floating && status === "waiting" ? "Play to see levels" : note}</span>}
      <button
        className="audio-meter-more"
        aria-label="Meter placement"
        data-tip="Meter placement"
        onPointerDown={(e) => e.stopPropagation()}
        onClick={(e) => {
          e.stopPropagation();
          setMenu((m) => !m);
        }}
      >
        <MoreHorizontal size={13} />
      </button>
      {menu && (
        <>
          <div className="fixed inset-0 z-[60]" onPointerDown={(e) => e.stopPropagation()} onClick={(e) => (e.stopPropagation(), setMenu(false))} />
          <div className="audio-meter-menu" role="menu" onPointerDown={(e) => e.stopPropagation()}>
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
