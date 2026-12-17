import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { loadSpot, nearestSpot, saveSpot, type DockArea, type DockSpot } from "./dock-spots";

/** Moving less than this is a click, not a drag. */
const DRAG_START_PX = 5;
/** How close to the window's edge it can be dragged. */
const EDGE = 8;
const SETTLE = { duration: 420, easing: "cubic-bezier(0.22, 1, 0.36, 1)" };

/** Where the screens draw their cards: the app's <main>, inside its 4px / 16px padding. */
function measureArea(): DockArea {
  const m = document.querySelector("main")?.getBoundingClientRect();
  return {
    left: Math.round(m?.width ? m.left + 4 : 0),
    right: window.innerWidth - 16,
    top: Math.round(m?.height ? m.top : 0),
    bottom: window.innerHeight - 16,
  };
}

/** The content area, following the sidebar as it collapses and the window as it resizes. */
function useDockArea(): DockArea {
  const [area, setArea] = useState<DockArea>(measureArea);
  useLayoutEffect(() => {
    const update = () =>
      setArea((a) => {
        const n = measureArea();
        return a.left === n.left && a.right === n.right && a.top === n.top && a.bottom === n.bottom ? a : n;
      });
    update();
    const ro = new ResizeObserver(update);
    const main = document.querySelector("main");
    if (main) ro.observe(main);
    window.addEventListener("resize", update);
    return () => {
      ro.disconnect();
      window.removeEventListener("resize", update);
    };
  }, []);
  return area;
}

/**
 * Dragging the Transfers drawer between its spots. It follows the pointer freely, then glides to
 * the closest spot on release (Esc puts it back). `frameRef` is the docked box that moves,
 * `shellRef` the visible surface inside it. Spread `handle` on what you grab; a plain click there
 * still reaches `onClick`.
 */
export function useDockDrag(frameRef: React.RefObject<HTMLElement | null>, shellRef: React.RefObject<HTMLElement | null>, onClick: () => void) {
  const area = useDockArea();
  const [spot, setSpot] = useState<DockSpot>(loadSpot);
  /** While dragging: the spot it would land on. */
  const [target, setTarget] = useState<DockSpot | null>(null);
  const moved = useRef(false);
  const stop = useRef<(() => void) | null>(null);
  useEffect(() => () => stop.current?.(), []);

  const onPointerDown = useCallback((e: React.PointerEvent<HTMLElement>) => {
    const frame = frameRef.current;
    const shell = shellRef.current;
    if (e.button !== 0 || !frame || !shell) return;
    moved.current = false;
    const grip = e.currentTarget;
    const { pointerId, clientX: x0, clientY: y0 } = e;
    let rest: DOMRect | null = null; // where it's docked
    let from = { x: 0, y: 0 }; // where it was (mid-glide it isn't at its dock yet)
    let at = { x: 0, y: 0 };

    const move = (ev: PointerEvent) => {
      if (ev.pointerId !== pointerId) return;
      if (!rest) {
        if (Math.hypot(ev.clientX - x0, ev.clientY - y0) < DRAG_START_PX) return;
        const seen = shell.getBoundingClientRect();
        frame.getAnimations?.().forEach((a) => a.cancel());
        rest = shell.getBoundingClientRect();
        from = { x: seen.left - rest.left, y: seen.top - rest.top };
        moved.current = true;
        grip.setPointerCapture?.(pointerId);
      }
      const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(v, Math.max(lo, hi)));
      const left = clamp(rest.left + from.x + ev.clientX - x0, EDGE, window.innerWidth - rest.width - EDGE);
      const top = clamp(rest.top + from.y + ev.clientY - y0, EDGE, window.innerHeight - rest.height - EDGE);
      at = { x: left - rest.left, y: top - rest.top };
      frame.style.transform = `translate(${at.x}px, ${at.y}px)`;
      setTarget(nearestSpot({ left, top }, measureArea(), { w: rest.width, h: rest.height }));
    };
    const finish = (drop: boolean) => {
      stop.current?.();
      if (!rest) return;
      const was = shell.getBoundingClientRect();
      const next = drop ? nearestSpot(was, measureArea(), { w: was.width, h: was.height }) : null;
      flushSync(() => {
        if (next) setSpot(next);
        setTarget(null);
      });
      if (next) saveSpot(next);
      // It's docked at the new spot now; glide there from where it was let go.
      frame.style.transform = "";
      const now = shell.getBoundingClientRect();
      if (!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) {
        frame.animate?.([{ transform: `translate(${was.left - now.left}px, ${was.top - now.top}px)` }, { transform: "translate(0, 0)" }], SETTLE);
      }
    };
    const up = (ev: PointerEvent) => ev.pointerId === pointerId && finish(true);
    const cancel = (ev: PointerEvent) => ev.pointerId === pointerId && finish(false);
    const key = (ev: KeyboardEvent) => {
      if (ev.key !== "Escape" || !rest) return;
      ev.preventDefault();
      ev.stopPropagation();
      finish(false);
    };
    stop.current?.();
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", cancel);
    window.addEventListener("keydown", key, true);
    stop.current = () => {
      stop.current = null;
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", cancel);
      window.removeEventListener("keydown", key, true);
    };
  }, [frameRef, shellRef]);

  const handle = {
    onPointerDown,
    // The click that ends a drag isn't a click on the button.
    onClick: () => {
      if (moved.current) moved.current = false;
      else onClick();
    },
  };
  return { area, spot, target, handle };
}
