import { useEffect, useLayoutEffect, useRef, useState, type RefObject, type UIEvent } from "react";

/** How a page was left, until FDM closes: what was typed, opened and scrolled to. */
const kept = new Map<string, unknown>();
export const forgetKept = () => kept.clear();

/** useState that's still there when the page is opened again. */
export function useKept<T>(key: string, initial: T) {
  const state = useState<T>(() => (kept.has(key) ? (kept.get(key) as T) : initial));
  const value = state[0];
  useEffect(() => void kept.set(key, value), [key, value]);
  return state;
}

interface Place { top: number; left: number }
/** How long to wait for what fills a panel (comments, links) before giving up on a place further down. */
const WAIT_MS = 3000;
const EVERY_MS = 80;

/**
 * Every scrolling area inside `root` that has a `data-keep` name goes back to where it was when it
 * appears, or when its name changes. Give the result to the root's onScrollCapture.
 */
export function useKeptScroll(root: RefObject<HTMLElement | null>) {
  const seen = useRef(new WeakMap<HTMLElement, string>());
  /** Areas still too short to reach their place, and where they got to. */
  const waiting = useRef(new Map<HTMLElement, { key: string; want: Place; at: number; until: number }>());
  const timer = useRef<number | undefined>(undefined);

  const reach = useRef(() => {
    for (const [el, w] of waiting.current) {
      // Scrolled by hand meanwhile, or gone, or showing something else: leave it.
      if (!el.isConnected || el.dataset.keep !== w.key || Math.abs(el.scrollTop - w.at) > 2) {
        waiting.current.delete(el);
        continue;
      }
      el.scrollTop = w.want.top;
      w.at = el.scrollTop;
      if (Math.abs(w.at - w.want.top) <= 2 || Date.now() > w.until) waiting.current.delete(el);
    }
    window.clearTimeout(timer.current);
    if (waiting.current.size) timer.current = window.setTimeout(() => reach.current(), EVERY_MS);
  });

  useLayoutEffect(() => {
    let added = false;
    root.current?.querySelectorAll<HTMLElement>("[data-keep]").forEach((el) => {
      const key = el.dataset.keep!;
      if (seen.current.get(el) === key) return;
      seen.current.set(el, key);
      const want = (kept.get(`scroll:${key}`) as Place | undefined) ?? { top: 0, left: 0 };
      el.scrollLeft = want.left;
      waiting.current.set(el, { key, want, at: el.scrollTop, until: Date.now() + WAIT_MS });
      added = true;
    });
    if (added) reach.current();
  });
  // Leaving: a last scroll the browser hasn't told about yet counts too.
  useLayoutEffect(() => {
    const el = root.current;
    const waits = waiting.current;
    return () => {
      window.clearTimeout(timer.current);
      el?.querySelectorAll<HTMLElement>("[data-keep]").forEach((x) => {
        if (!waits.has(x)) kept.set(`scroll:${x.dataset.keep}`, { top: x.scrollTop, left: x.scrollLeft } satisfies Place);
      });
      // Shown again without being rebuilt: carry on waiting.
      if (waits.size) timer.current = window.setTimeout(() => reach.current(), EVERY_MS);
    };
  }, [root]);

  return (e: UIEvent<HTMLElement>) => {
    const el = e.target as HTMLElement;
    const key = el.dataset?.keep;
    if (!key || seen.current.get(el) !== key) return;
    const w = waiting.current.get(el);
    if (w && Math.abs(el.scrollTop - w.at) <= 2) return;
    waiting.current.delete(el);
    kept.set(`scroll:${key}`, { top: el.scrollTop, left: el.scrollLeft } satisfies Place);
  };
}
