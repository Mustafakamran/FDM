import { useRef, useState } from "react";
import { AudioMeter } from "./AudioMeter";
import { useAudioMeter, type MeterBox } from "../store/audio-meter";

const MIN_W = 140;
const MIN_H = 30;
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/**
 * The audio meter floating over the video: drag it anywhere, resize it from its corner. Its place
 * and size are kept as fractions of the video area, so it stays put when the window changes size.
 */
export function FloatingMeter({ area }: { area: React.RefObject<HTMLElement | null> }) {
  const saved = useAudioMeter((s) => s.box);
  const [box, setBox] = useState<MeterBox>(saved);
  const live = useRef(box);
  live.current = box;

  const start = (e: React.PointerEvent, mode: "move" | "size") => {
    const el = area.current;
    if (!el || e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    const r = el.getBoundingClientRect();
    const from = { x: e.clientX, y: e.clientY, box: live.current };
    const minW = MIN_W / r.width;
    const minH = MIN_H / r.height;
    // The latest box, kept here: the release can come before React has drawn the last move.
    let last = from.box;
    const move = (ev: PointerEvent) => {
      const dx = (ev.clientX - from.x) / r.width;
      const dy = (ev.clientY - from.y) / r.height;
      const b = from.box;
      last =
        mode === "move"
          ? { ...b, x: clamp(b.x + dx, 0, 1 - b.w), y: clamp(b.y + dy, 0, 1 - b.h) }
          : { ...b, w: clamp(b.w + dx, minW, 1 - b.x), h: clamp(b.h + dy, minH, 1 - b.y) };
      setBox(last);
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
      window.removeEventListener("blur", up);
      useAudioMeter.getState().setBox(last);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
    window.addEventListener("blur", up);
  };

  return (
    <div
      className="meter-float"
      style={{ left: `${box.x * 100}%`, top: `${box.y * 100}%`, width: `${box.w * 100}%`, height: `${box.h * 100}%` }}
      onPointerDown={(e) => start(e, "move")}
      onClick={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
    >
      <AudioMeter floating />
      <span className="meter-float-size" onPointerDown={(e) => start(e, "size")} aria-label="Resize meter" role="separator" />
    </div>
  );
}
