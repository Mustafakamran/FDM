import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { marqueeRadii } from "./marquee";

interface Box { x0: number; y0: number; x1: number; y1: number; leaving?: boolean; card?: { l: number; t: number; r: number; b: number; radius: number } }
/** How near the top or bottom edge a drag starts scrolling. */
const EDGE = 30;

/**
 * Drag a rectangle over a scrolling list to pick what it touches (elements with data-path). It can start
 * anywhere, rows included; near the edge the list scrolls along, and what scrolled past stays picked.
 */
export function useMarquee(onPick: (paths: string[], add: boolean) => void) {
  const [box, setBox] = useState<Box | null>(null);
  const pick = useRef(onPick);
  pick.current = onPick;
  const stop = useRef<(() => void) | null>(null);
  useEffect(() => () => stop.current?.(), []);

  const start = (e: React.MouseEvent<HTMLElement>) => {
    if (e.button !== 0 || (e.target as HTMLElement).closest("input,a,th,[data-rowbtn]")) return;
    const el = e.currentTarget;
    const add = e.shiftKey || e.metaKey || e.ctrlKey;
    let cardEl: HTMLElement | null = el;
    while (cardEl && !(parseFloat(getComputedStyle(cardEl).borderTopLeftRadius) > 0)) cardEl = cardEl.parentElement;
    const c = cardEl?.getBoundingClientRect();
    const card = c ? { l: c.left, t: c.top, r: c.right, b: c.bottom, radius: parseFloat(getComputedStyle(cardEl!).borderTopLeftRadius) } : undefined;
    const sx = e.clientX;
    const startY = e.clientY;
    const top0 = el.scrollTop;
    let last = { x: sx, y: startY };
    let moved = false;
    let raf = 0;
    const select = document.body.style.userSelect;

    const paint = () => {
      const r = el.getBoundingClientRect();
      // Where it began scrolls with the list.
      const sy = startY - (el.scrollTop - top0);
      const x0 = Math.min(sx, last.x), x1 = Math.max(sx, last.x);
      const y0 = Math.min(sy, last.y), y1 = Math.max(sy, last.y);
      const clampX = (v: number) => Math.max(r.left, Math.min(v, r.right));
      const clampY = (v: number) => Math.max(r.top, Math.min(v, r.bottom));
      setBox({ x0: clampX(x0), y0: clampY(y0), x1: clampX(x1), y1: clampY(y1), card });
      const hits: string[] = [];
      el.querySelectorAll<HTMLElement>("[data-path]").forEach((n) => {
        const b = n.getBoundingClientRect();
        if (b.right > x0 && b.left < x1 && b.bottom > y0 && b.top < y1) hits.push(n.dataset.path!);
      });
      pick.current(hits, add);
    };
    const scroll = () => {
      const r = el.getBoundingClientRect();
      const by = last.y < r.top + EDGE ? last.y - (r.top + EDGE) : last.y > r.bottom - EDGE ? last.y - (r.bottom - EDGE) : 0;
      if (by) {
        const was = el.scrollTop;
        el.scrollTop += Math.max(-22, Math.min(22, by / 2));
        if (el.scrollTop !== was) paint();
      }
      raf = requestAnimationFrame(scroll);
    };
    const move = (ev: MouseEvent) => {
      last = { x: ev.clientX, y: ev.clientY };
      if (!moved) {
        if (Math.hypot(last.x - sx, last.y - startY) < 5) return;
        moved = true;
        document.body.style.userSelect = "none";
        window.getSelection()?.removeAllRanges();
        raf = requestAnimationFrame(scroll);
      }
      ev.preventDefault();
      paint();
    };
    // Letting go over a row isn't a click on it.
    const noClick = (ev: MouseEvent) => {
      ev.stopPropagation();
      ev.preventDefault();
    };
    const end = () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("mousemove", move);
      window.removeEventListener("mouseup", end);
      stop.current = null;
      if (!moved) return;
      document.body.style.userSelect = select;
      window.addEventListener("click", noClick, { capture: true, once: true });
      setTimeout(() => window.removeEventListener("click", noClick, true), 0);
      setBox((b) => (b ? { ...b, leaving: true } : null));
      setTimeout(() => setBox((b) => (b?.leaving ? null : b)), 340);
    };
    stop.current = end;
    window.addEventListener("mousemove", move);
    window.addEventListener("mouseup", end);
  };

  const rect = box && createPortal(
    <div
      aria-hidden
      className="pointer-events-none fixed z-[55] border border-[var(--acc)] bg-[var(--acc)]/10 ease-out"
      style={{
        left: box.x0, top: box.y0, width: box.x1 - box.x0, height: box.y1 - box.y0,
        opacity: box.leaving ? 0 : 1,
        transition: box.leaving ? "opacity 320ms ease-out" : "none",
        borderRadius: marqueeRadii(box, box.card).map((v) => `${v}px`).join(" "),
      }}
    />,
    document.body,
  );
  return { start, rect };
}
