/**
 * macOS-style overlay scrollbars: an element's scrollbar thumb is painted only while it scrolls,
 * then hides again after `idleMs`. The CSS hides every thumb unless its element has `is-scrolling`.
 * Returns a function that removes the listener.
 */
export function installAutoHideScrollbars(idleMs = 900): () => void {
  const timers = new WeakMap<Element, number>();
  const onScroll = (e: Event) => {
    const el = e.target instanceof Element ? e.target : document.scrollingElement;
    if (!el) return;
    el.classList.add("is-scrolling");
    const prev = timers.get(el);
    if (prev) window.clearTimeout(prev);
    timers.set(
      el,
      window.setTimeout(() => {
        el.classList.remove("is-scrolling");
        timers.delete(el);
      }, idleMs),
    );
  };
  // Scroll events don't bubble: listen in the capture phase to see every scroller.
  document.addEventListener("scroll", onScroll, { capture: true, passive: true });
  return () => document.removeEventListener("scroll", onScroll, { capture: true });
}
