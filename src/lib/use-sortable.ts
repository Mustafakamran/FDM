import { useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent } from "react";
import { dropIndex, moveItem } from "./sidebar-order";

/** Pointer travel (px) before a press becomes a drag, so ordinary clicks still click. */
const DRAG_THRESHOLD = 5;

interface Drag {
  from: number;
  to: number;
  startY: number;
  dy: number;
  mids: number[];
  heights: number[];
}

/**
 * Press-and-drag reordering for a vertical list (pointer events, so it works in the app's web view
 * where HTML drag-and-drop is taken by file drops). The dragged item follows the pointer; the
 * others slide aside to show where it lands; on release `onReorder` gets the new order.
 */
export function useSortable<T extends string>(order: T[], onReorder: (next: T[]) => void) {
  const els = useRef(new Map<T, HTMLElement>());
  const [drag, setDrag] = useState<Drag | null>(null);

  const start = (id: T, e: ReactPointerEvent) => {
    if (e.button !== 0) return;
    const from = order.indexOf(id);
    const startY = e.clientY;
    let current: Drag | null = null;

    const onMove = (ev: PointerEvent) => {
      const dy = ev.clientY - startY;
      if (!current) {
        if (Math.abs(dy) < DRAG_THRESHOLD) return;
        const rects = order.map((k) => els.current.get(k)?.getBoundingClientRect());
        current = {
          from,
          to: from,
          startY,
          dy,
          mids: rects.map((r) => (r ? r.top + r.height / 2 : 0)),
          heights: rects.map((r) => r?.height ?? 0),
        };
        document.body.classList.add("is-sorting");
      }
      // Keep the lifted item within the list: its middle stays between the first and last slots.
      const m = current.mids;
      const clamped = Math.min(Math.max(dy, m[0] - m[from]), m[m.length - 1] - m[from]);
      const to = dropIndex(m, from, m[from] + clamped);
      current = { ...current, dy: clamped, to };
      setDrag(current);
    };
    const onUp = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
      document.body.classList.remove("is-sorting");
      if (!current) return;
      // A drag isn't a click: swallow the click the release would send to the item.
      window.addEventListener("click", (c) => c.stopPropagation(), { capture: true, once: true });
      if (current.to !== current.from) onReorder(moveItem(order, current.from, current.to));
      setDrag(null);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
  };

  /** Props for one item: register it, start a drag on press, and place it while dragging. */
  const itemProps = (id: T) => {
    const i = order.indexOf(id);
    let style: CSSProperties | undefined;
    if (drag) {
      const gap = 2;
      if (i === drag.from) {
        style = { transform: `translateY(${drag.dy}px)`, zIndex: 5, position: "relative", transition: "none" };
      } else {
        const h = drag.heights[drag.from] + gap;
        const shift = drag.from < drag.to && i > drag.from && i <= drag.to ? -h : drag.from > drag.to && i >= drag.to && i < drag.from ? h : 0;
        style = { transform: `translateY(${shift}px)`, transition: "transform 0.22s var(--ease-out)" };
      }
    }
    return {
      ref: (el: HTMLElement | null) => {
        if (el) els.current.set(id, el);
        else els.current.delete(id);
      },
      onPointerDown: (e: ReactPointerEvent) => start(id, e),
      style,
      "data-dragging": drag?.from === i ? true : undefined,
    };
  };

  return { itemProps, dragging: drag != null };
}
