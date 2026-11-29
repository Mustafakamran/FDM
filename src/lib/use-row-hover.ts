import { useEffect } from "react";

/**
 * Row hover driven by the REAL pointer position instead of CSS `:hover`.
 * WKWebView (Tauri/macOS) doesn't re-hit-test `:hover` when content scrolls
 * under a still cursor (trackpad momentum especially), so the row that WAS under
 * the cursor stays highlighted while it scrolls away. We remember the last
 * pointer position and re-resolve the `[data-hoverable]` element under it on
 * every move AND scroll, marking it with `data-hover` (styled via
 * `data-[hover]:` / `group-data-[hover]:`).
 */
export function useRowHover() {
  useEffect(() => {
    let x = -1;
    let y = -1;
    let cur: HTMLElement | null = null;
    let raf = 0;
    const set = (el: HTMLElement | null) => {
      if (el === cur) return;
      cur?.removeAttribute("data-hover");
      cur = el;
      cur?.setAttribute("data-hover", "");
    };
    const resolve = () => {
      raf = 0;
      if (x < 0) return set(null);
      const hit = document.elementFromPoint(x, y) as HTMLElement | null;
      set((hit?.closest("[data-hoverable]") as HTMLElement | null) ?? null);
    };
    const schedule = () => {
      if (!raf) raf = requestAnimationFrame(resolve);
    };
    const move = (e: MouseEvent) => {
      x = e.clientX;
      y = e.clientY;
      schedule();
    };
    const leave = (e: MouseEvent) => {
      if (!e.relatedTarget) {
        x = y = -1;
        schedule();
      }
    };
    // Rows re-render/unmount under the cursor (navigation, refresh) - re-check.
    const mo = new MutationObserver(() => {
      if (cur && !cur.isConnected) cur = null;
      schedule();
    });
    mo.observe(document.body, { childList: true, subtree: true });
    document.addEventListener("mousemove", move, { passive: true });
    document.addEventListener("scroll", schedule, { capture: true, passive: true });
    window.addEventListener("wheel", schedule, { passive: true });
    document.addEventListener("mouseout", leave);
    const blur = () => set(null);
    window.addEventListener("blur", blur);
    return () => {
      cancelAnimationFrame(raf);
      mo.disconnect();
      document.removeEventListener("mousemove", move);
      document.removeEventListener("scroll", schedule, { capture: true });
      window.removeEventListener("wheel", schedule);
      document.removeEventListener("mouseout", leave);
      window.removeEventListener("blur", blur);
      set(null);
    };
  }, []);
}
