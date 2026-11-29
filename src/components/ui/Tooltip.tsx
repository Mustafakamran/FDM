import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

/**
 * Global custom-tooltip layer (TimerOS behaviour). Mount ONCE near the app root.
 *
 * Any element carrying `data-tip` - OR a native `title`, which is moved to
 * `data-tip` so the browser's own slow, un-themed tooltip never appears - gets a
 * themed tooltip that:
 *   - shows after 400ms of hover (150ms on keyboard focus),
 *   - FOLLOWS the cursor, offset below-right so the pointer never covers it,
 *     positioned straight on the DOM node per mousemove (no React render per
 *     move, so it never lags),
 *   - flips and clamps at the window edges,
 *   - vanishes instantly on click, key press, scroll, wheel or window blur.
 */

const HOVER_DELAY = 400;
const FOCUS_DELAY = 150;
const EDGE = 8;

export function TooltipLayer() {
  const [text, setText] = useState<string | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const mouse = useRef({ x: 0, y: 0 });

  const place = () => {
    const el = box.current;
    if (!el) return;
    const { x: mx, y: my } = mouse.current;
    const w = el.offsetWidth;
    const h = el.offsetHeight;
    let x = mx + 10;
    let y = my + 22;
    if (x + w > window.innerWidth - EDGE) x = mx - w - 8;
    if (y + h > window.innerHeight - EDGE) y = my - h - 10;
    x = Math.max(EDGE, Math.min(x, window.innerWidth - w - EDGE));
    y = Math.max(EDGE, Math.min(y, window.innerHeight - h - EDGE));
    el.style.transform = `translate3d(${Math.round(x)}px, ${Math.round(y)}px, 0)`;
  };

  // Position the freshly-mounted tooltip before the browser paints it (no
  // one-frame flash at the corner).
  useLayoutEffect(() => {
    if (text) place();
  }, [text]);

  useEffect(() => {
    let timer = 0;
    let cur: HTMLElement | null = null;
    let shown = false;
    let lastDown = 0;

    // Nearest tooltip target, normalizing a native `title` into `data-tip`.
    const target = (start: EventTarget | null): HTMLElement | null => {
      const el = start instanceof Element ? (start.closest("[data-tip], [title]") as HTMLElement | null) : null;
      if (!el) return null;
      const native = el.getAttribute("title");
      if (native) {
        el.setAttribute("data-tip", native);
        el.removeAttribute("title");
      }
      return el.getAttribute("data-tip")?.trim() ? el : null;
    };

    const over = (e: Event) => {
      const el = target(e.target);
      if (el === cur) return;
      cur = el;
      clearTimeout(timer);
      shown = false;
      setText(null);
      if (!el) return;
      const focus = e.type === "focusin";
      // A click focuses the button (WebView2) - don't re-show the tip the
      // mousedown just dismissed; focus tips are for keyboard navigation.
      if (focus && Date.now() - lastDown < 600) return;
      timer = window.setTimeout(() => {
        // The anchor may have unmounted during the delay - never show a stale tip.
        if (!el.isConnected) return;
        if (focus) {
          const r = el.getBoundingClientRect();
          mouse.current = { x: r.left + r.width / 2, y: r.bottom - 18 };
        }
        shown = true;
        setText(el.getAttribute("data-tip")?.trim() ?? null);
      }, focus ? FOCUS_DELAY : HOVER_DELAY);
    };
    const move = (e: MouseEvent) => {
      mouse.current = { x: e.clientX, y: e.clientY };
      if (shown) place();
    };
    const hide = (e?: Event) => {
      if (e?.type === "mousedown") lastDown = Date.now();
      clearTimeout(timer);
      cur = null;
      shown = false;
      setText(null);
    };
    // Leaving the window entirely (relatedTarget null) also dismisses.
    const out = (e: MouseEvent) => {
      if (!e.relatedTarget) hide();
    };

    document.addEventListener("mouseover", over);
    document.addEventListener("focusin", over);
    document.addEventListener("mousemove", move, { passive: true });
    document.addEventListener("mouseout", out);
    document.addEventListener("mousedown", hide);
    document.addEventListener("keydown", hide);
    document.addEventListener("scroll", hide, true);
    window.addEventListener("wheel", hide, { passive: true });
    window.addEventListener("blur", hide);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("mouseover", over);
      document.removeEventListener("focusin", over);
      document.removeEventListener("mousemove", move);
      document.removeEventListener("mouseout", out);
      document.removeEventListener("mousedown", hide);
      document.removeEventListener("keydown", hide);
      document.removeEventListener("scroll", hide, true);
      window.removeEventListener("wheel", hide);
      window.removeEventListener("blur", hide);
    };
  }, []);

  if (!text) return null;
  return createPortal(
    <div
      ref={box}
      role="tooltip"
      className="animate-tip pointer-events-none fixed left-0 top-0 z-[300] max-w-[260px] whitespace-normal [overflow-wrap:anywhere] rounded-[var(--r-sm)] bg-[var(--ink)] px-[8px] py-[4px] text-[11.5px] font-medium leading-[16px] text-[var(--outer-flat)] shadow-[0_8px_20px_-10px_rgba(0,0,0,0.45)] will-change-transform"
    >
      {text}
    </div>,
    document.body,
  );
}
