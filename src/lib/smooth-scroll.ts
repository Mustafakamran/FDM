/**
 * Smooth scrolling for the whole app: the wheel sets where a list is going, and the list glides there.
 * One listener covers every scrolling area, nested ones included. Left alone: zooming (Ctrl / pinch),
 * sideways scrolling, and anything that handles the wheel itself (the picture viewer, the timeline).
 */
interface Glide {
  to: number;
  /** Where it is, with the fraction the browser rounds away. */
  at: number;
  /** What was last set: another value means something else scrolled it. */
  set: number;
  raf: number;
  last: number;
}
/** How long a glide takes to cover most of its way, for smoothness 0-100. */
export const glideMs = (smoothness: number) => 35 + Math.max(0, Math.min(100, smoothness)) * 1.7;

const LINE = 18;
const canMove = (el: HTMLElement, by: number, from = el.scrollTop) =>
  by > 0 ? from < el.scrollHeight - el.clientHeight - 1 : from > 1;

/** Start it; returns how to stop. `smoothness` is read as it goes, so the slider works live. */
export function startSmoothScroll(smoothness: () => number): () => void {
  const glides = new Map<HTMLElement, Glide>();
  // Wheel events come in bursts over one place: look for its scroller once per burst.
  let found: { target: EventTarget | null; dir: number; el: HTMLElement | null; at: number } | null = null;

  const scroller = (target: EventTarget | null, by: number, now: number): HTMLElement | null => {
    const dir = Math.sign(by);
    if (found && found.target === target && found.dir === dir && now - found.at < 160) {
      found.at = now;
      return found.el;
    }
    let el = target instanceof HTMLElement ? target : ((target as Element | null)?.parentElement ?? null);
    for (; el && el !== document.body && el !== document.documentElement; el = el.parentElement) {
      if (el.scrollHeight <= el.clientHeight + 1) continue;
      const css = getComputedStyle(el);
      if (!/auto|scroll|overlay/.test(css.overflowY)) continue;
      // At its end the wheel passes on to what's around it, unless the area keeps it to itself.
      if (canMove(el, by, glides.get(el)?.to) || /contain|none/.test(css.overscrollBehaviorY || "")) break;
    }
    if (el === document.body || el === document.documentElement) el = null;
    found = { target, dir, el, at: now };
    return el;
  };

  const step = (el: HTMLElement, now: number) => {
    const g = glides.get(el);
    if (!g) return;
    // Dragged scrollbar, arrow keys, a jump to a row: that wins.
    if (!el.isConnected || Math.abs(el.scrollTop - g.set) > 2) return void glides.delete(el);
    const dt = Math.min(64, Math.max(1, now - g.last));
    g.last = now;
    // The list may have grown or shrunk on the way.
    g.to = Math.max(0, Math.min(g.to, el.scrollHeight - el.clientHeight));
    g.at += (g.to - g.at) * (1 - Math.exp(-dt / (glideMs(smoothness()) / 1.6)));
    const done = Math.abs(g.to - g.at) < 0.5;
    if (done) g.at = g.to;
    el.scrollTo({ top: g.at, behavior: "instant" });
    g.set = el.scrollTop;
    if (done) glides.delete(el);
    else g.raf = requestAnimationFrame((t) => step(el, t));
  };

  const wheel = (e: WheelEvent) => {
    if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.shiftKey || !e.deltaY || Math.abs(e.deltaX) > Math.abs(e.deltaY)) return;
    const el = scroller(e.target, e.deltaY, e.timeStamp);
    if (!el) return;
    e.preventDefault();
    const by = e.deltaMode === 1 ? e.deltaY * LINE : e.deltaMode === 2 ? e.deltaY * el.clientHeight : e.deltaY;
    let g = glides.get(el);
    if (!g) {
      const top = el.scrollTop;
      g = { to: top, at: top, set: top, raf: 0, last: performance.now() };
      glides.set(el, g);
      g.raf = requestAnimationFrame((t) => step(el, t));
    } else if (Math.sign(by) !== Math.sign(g.to - g.at)) g.to = g.at; // turned round: answer at once
    g.to = Math.max(0, Math.min(g.to + by, el.scrollHeight - el.clientHeight));
  };

  window.addEventListener("wheel", wheel, { passive: false });
  return () => {
    window.removeEventListener("wheel", wheel);
    for (const g of glides.values()) cancelAnimationFrame(g.raf);
    glides.clear();
  };
}
