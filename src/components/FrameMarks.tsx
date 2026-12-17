import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { ArrowUpRight, Circle, MapPin, Pencil, Square, Undo2, type LucideIcon } from "lucide-react";
import { containRect, isTinyMark, markPath, markWidth, onFrame, toFrame, type Box, type Mark, type Point } from "../lib/frame-marks";
import { isTyping, matches } from "../lib/shortcuts";
import { MARK_COLORS, useReviewDraft, type ReviewTool } from "../store/review-draft";
import { noteText, type ReviewComment } from "../store/review";

const TOOLS: { id: ReviewTool; label: string; icon: LucideIcon }[] = [
  { id: "pin", label: "Pin a comment", icon: MapPin },
  { id: "rect", label: "Box", icon: Square },
  { id: "ellipse", label: "Circle", icon: Circle },
  { id: "arrow", label: "Arrow", icon: ArrowUpRight },
  { id: "pen", label: "Draw", icon: Pencil },
];

const short = ([x, y]: Point): Point => [Math.round(x * 1e4) / 1e4, Math.round(y * 1e4) / 1e4];

function Shapes({ marks, box }: { marks: Mark[]; box: Box }) {
  return (
    <>
      {marks.map((m, i) => {
        const d = markPath(m, box.w, box.h);
        return (
          <g key={i} fill="none" strokeLinecap="round" strokeLinejoin="round">
            <path d={d} stroke="rgba(0,0,0,.45)" strokeWidth={markWidth(box.h) + 2} />
            <path d={d} stroke={m.color} strokeWidth={markWidth(box.h)} />
          </g>
        );
      })}
    </>
  );
}

/**
 * Pins and drawings over the video. A note's marks show while the player is paused on its frame;
 * with a tool in hand the picture becomes a canvas. Drawings go with the next comment written in
 * the side panel; a pin asks for its comment right there.
 */
export function FrameMarks({
  videoRef,
  comments,
  current,
  playing,
  duration,
  editable,
  showTools,
  onPin,
}: {
  videoRef: RefObject<HTMLVideoElement | null>;
  comments: ReviewComment[];
  current: number;
  playing: boolean;
  duration: number;
  editable: boolean;
  showTools: boolean;
  onPin: (text: string, at: Point, time: number) => void;
}) {
  const { tool, color, shapes, time, pin, activeId, setTool, setColor, addShape, undo, setPin, setActive } = useReviewDraft();
  const layerRef = useRef<HTMLDivElement>(null);
  const [box, setBox] = useState<Box>({ x: 0, y: 0, w: 0, h: 0 });
  const [live, setLive] = useState<Mark | null>(null);

  useLayoutEffect(() => {
    const el = layerRef.current;
    if (!el) return;
    const measure = () => setBox(containRect(el.clientWidth, el.clientHeight, videoRef.current?.videoWidth ?? 0, videoRef.current?.videoHeight ?? 0));
    measure();
    const ro = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
    ro?.observe(el);
    return () => ro?.disconnect();
  }, [videoRef, duration]);

  // Esc puts the tool (or a half-written pin) down before it closes the viewer.
  useEffect(() => {
    if (!tool && !pin) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopPropagation();
      setTool(null);
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [tool, pin, setTool]);

  const pick = (t: ReviewTool) => {
    videoRef.current?.pause();
    setTool(tool === t ? null : t);
  };

  // Tool shortcuts, while the Review tab is open.
  useEffect(() => {
    if (!editable) return;
    const onKey = (e: KeyboardEvent) => {
      if (isTyping(e) || document.querySelector(".dlg-card")) return;
      const t = TOOLS.find((x) => matches(e, `review.${x.id}`));
      if (t) pick(t.id);
      else if (shapes.length && matches(e, "review.undo")) undo();
      else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const down = (e: React.PointerEvent) => {
    if (!tool || e.button !== 0) return;
    e.preventDefault();
    const layer = layerRef.current!.getBoundingClientRect();
    const at = (ev: { clientX: number; clientY: number }) => short(toFrame(ev.clientX - layer.left, ev.clientY - layer.top, box));
    const v = videoRef.current;
    v?.pause();
    const now = v?.currentTime ?? current;
    if (tool === "pin") {
      setTool(null);
      setPin({ at: at(e), time: now });
      return;
    }
    // One note is about one frame: with marks waiting on another frame, go back to it first.
    if (shapes.length && !onFrame(time, now)) {
      if (v) v.currentTime = time;
      return;
    }
    let mark: Mark = { kind: tool, color, points: [at(e), at(e)] };
    setLive(mark);
    const move = (ev: PointerEvent) => {
      const p = at(ev);
      if (mark.kind === "pen") {
        const last = mark.points[mark.points.length - 1];
        if (Math.hypot(p[0] - last[0], p[1] - last[1]) < 0.003) return;
        mark = { ...mark, points: [...mark.points, p] };
      } else mark = { ...mark, points: [mark.points[0], p] };
      setLive(mark);
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      setLive(null);
      if (!isTinyMark(mark)) addShape(mark, now);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };

  const here = playing ? [] : comments.filter((c) => onFrame(c.time, current));
  const drawing = !playing && shapes.length > 0 && onFrame(time, current) ? shapes : [];
  const px = ([x, y]: Point) => ({ left: box.x + x * box.w, top: box.y + y * box.h });

  return (
    <div ref={layerRef} className="pointer-events-none absolute inset-0 z-[2]">
      <div
        data-testid="frame-canvas"
        onPointerDown={down}
        className={tool ? "pointer-events-auto absolute cursor-crosshair touch-none" : "absolute"}
        style={{ left: box.x, top: box.y, width: box.w, height: box.h }}
      >
        <svg width={box.w} height={box.h} className="absolute inset-0 overflow-visible" aria-hidden>
          <Shapes marks={[...here.flatMap((c) => c.shapes ?? []), ...drawing, ...(live ? [live] : [])]} box={box} />
        </svg>
      </div>

      {here.map(
        (c) =>
          c.pin && (
            <button
              key={c.id}
              className={`frame-pin ${activeId === c.id ? "is-on" : ""} ${box.x + c.pin[0] * box.w > box.x + box.w * 0.6 ? "to-left" : ""}`}
              style={px(c.pin)}
              aria-label={`Pin: ${noteText(c)}`}
              onClick={() => setActive(activeId === c.id ? null : c.id)}
            >
              <span className="frame-pin-dot">{comments.indexOf(c) + 1}</span>
              <span className="frame-pin-text">{noteText(c)}</span>
            </button>
          ),
      )}

      {pin && <PinComposer key={pin.at.join()} style={px(pin.at)} toLeft={pin.at[0] > 0.6} up={pin.at[1] > 0.6} onCancel={() => setPin(null)} onAdd={(text) => { onPin(text, pin.at, pin.time); setPin(null); }} />}

      {editable && (
        <div role="toolbar" aria-label="Mark the frame" className={`frame-tools ${showTools || tool || shapes.length ? "" : "is-hidden"}`}>
          {TOOLS.map((t) => (
            <button key={t.id} onClick={() => pick(t.id)} aria-pressed={tool === t.id} aria-label={t.label} data-tip={t.label} className={tool === t.id ? "on" : ""}>
              <t.icon size={16} />
            </button>
          ))}
          <span className="frame-tools-sep" />
          {MARK_COLORS.map((c) => (
            <button key={c} onClick={() => setColor(c)} aria-pressed={color === c} aria-label={`Colour ${MARK_COLORS.indexOf(c) + 1}`} className={`frame-swatch ${color === c ? "on" : ""}`}>
              <span style={{ background: c }} />
            </button>
          ))}
          <span className="frame-tools-sep" />
          {/* Always there (dimmed when there's nothing to undo), so the tools never shift under the pointer. */}
          <button onClick={undo} disabled={!shapes.length} aria-label="Undo mark" data-tip="Undo mark">
            <Undo2 size={16} />
          </button>
        </div>
      )}
    </div>
  );
}

function PinComposer({ style, toLeft, up, onCancel, onAdd }: { style: { left: number; top: number }; toLeft: boolean; up: boolean; onCancel: () => void; onAdd: (text: string) => void }) {
  const [text, setText] = useState("");
  const add = () => text.trim() && onAdd(text.trim());
  return (
    <div className="pointer-events-auto absolute z-[3]" style={style}>
      <span className="frame-pin-dot is-new" aria-hidden />
      <div className={`animate-pop absolute w-[250px] rounded-[var(--r-win)] bg-[var(--raised)] p-2.5 text-[var(--ink)] shadow-[var(--shadow-pop)] ${toLeft ? "right-4" : "left-4"} ${up ? "bottom-0" : "top-0"}`}>
        <textarea
          autoFocus
          rows={2}
          aria-label="Pin comment"
          placeholder="Comment on this spot"
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (matches(e.nativeEvent, "review.send")) {
              e.preventDefault();
              add();
            }
          }}
          className="focus-accent w-full resize-none rounded-[var(--r-ctl)] bg-[var(--well)] px-2.5 py-2 text-[13px] text-[var(--ink)] placeholder:text-[var(--faint)]"
        />
        <div className="mt-2 flex justify-end gap-2">
          <button className="btn h-[28px] px-3 text-[12px]" onClick={onCancel}>
            Cancel
          </button>
          <button className="btn primary h-[28px] px-3 text-[12px]" onClick={add} disabled={!text.trim()}>
            Add
          </button>
        </div>
      </div>
    </div>
  );
}
