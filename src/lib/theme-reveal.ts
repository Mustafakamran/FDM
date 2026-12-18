import { flushSync } from "react-dom";

/**
 * Switch theme with a circular reveal: the new theme grows out of the toggle
 * button over the old one (View Transitions API - WebView2 and WKWebView on
 * macOS 15+). Falls back to an instant switch where unsupported or when the
 * user prefers reduced motion.
 */
export function switchThemeWithReveal(btn: HTMLElement, next: "light" | "dark", apply: (t: "light" | "dark") => void) {
  const doc = document as Document & { startViewTransition?: (cb: () => void) => { ready: Promise<void> } };
  if (!doc.startViewTransition || window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
    apply(next);
    return;
  }
  const r = btn.getBoundingClientRect();
  const x = r.left + r.width / 2;
  const y = r.top + r.height / 2;
  const end = Math.hypot(Math.max(x, window.innerWidth - x), Math.max(y, window.innerHeight - y));
  const vt = doc.startViewTransition(() => flushSync(() => apply(next)));
  vt.ready
    .then(() => {
      document.documentElement.animate(
        { clipPath: [`circle(0px at ${x}px ${y}px)`, `circle(${end}px at ${x}px ${y}px)`] },
        { duration: 800, easing: "cubic-bezier(0.32, 0.72, 0, 1)", pseudoElement: "::view-transition-new(root)" },
      );
    })
    .catch(() => {});
}
