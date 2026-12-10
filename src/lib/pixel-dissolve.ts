/**
 * Pixel dissolve - an element breaks into square blocks that blink out, sweeping left to right with
 * a little glitch jitter, then (optionally) its row closes up. Used when a folder is deleted or a
 * notification is cleared. Pure helpers (schedule + mask) are separate from the DOM driver so they
 * can be tested.
 */

const BLOCK = 6; // px per block

/** Tiny seeded PRNG (mulberry32) so a dissolve looks the same every run for the same seed. */
function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** When each block (row-major, cols × rows) vanishes, 0..1: a left→right sweep plus noise. */
export function dissolveSchedule(cols: number, rows: number, seed = 1): number[] {
  const rand = rng(seed);
  const out = new Array<number>(cols * rows);
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const sweep = cols > 1 ? c / (cols - 1) : 0;
      out[r * cols + c] = Math.min(1, Math.max(0, sweep * 0.55 + rand() * 0.45));
    }
  }
  return out;
}

/** SVG mask (data URL) of the blocks still showing at time t (0..1). Blocks about to go are
 *  half-transparent - the dithered edge. Horizontal runs are merged into one rect. */
export function dissolveMask(schedule: number[], cols: number, rows: number, t: number): string {
  const parts: string[] = [];
  for (let r = 0; r < rows; r++) {
    let c = 0;
    while (c < cols) {
      const v = schedule[r * cols + c];
      if (v <= t) {
        c++;
        continue;
      }
      const edge = v - t < 0.08;
      let end = c + 1;
      while (end < cols) {
        const w = schedule[r * cols + end];
        if (w <= t || w - t < 0.08 !== edge) break;
        end++;
      }
      parts.push(`<rect x="${c}" y="${r}" width="${end - c}" height="1"${edge ? ' fill-opacity=".45"' : ""}/>`);
      c = end;
    }
  }
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${cols} ${rows}" preserveAspectRatio="none" shape-rendering="crispEdges">${parts.join("")}</svg>`;
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}

const reduced = () => typeof window !== "undefined" && !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

/**
 * Dissolve `el` in place. Resolves when it's gone (and, with `collapse`, when its space has closed
 * up) - remove it from state then. Leaves the element invisible; the caller unmounts it.
 */
export function pixelDissolve(el: HTMLElement, opts: { duration?: number; collapse?: boolean; delay?: number } = {}): Promise<void> {
  const { duration = 640, collapse = false, delay = 0 } = opts;
  if (reduced() || typeof requestAnimationFrame === "undefined") {
    el.style.opacity = "0";
    return Promise.resolve();
  }
  const rect = el.getBoundingClientRect();
  const cols = Math.max(1, Math.ceil(rect.width / BLOCK));
  const rows = Math.max(1, Math.ceil(rect.height / BLOCK));
  const schedule = dissolveSchedule(cols, rows, (Math.random() * 1e9) | 0);
  const s = el.style;
  s.willChange = "mask-image, transform, filter";
  s.setProperty("mask-size", "100% 100%");
  s.setProperty("-webkit-mask-size", "100% 100%");
  s.setProperty("mask-repeat", "no-repeat");
  s.setProperty("-webkit-mask-repeat", "no-repeat");

  return new Promise((resolve) => {
    let start = 0;
    const frame = (now: number) => {
      if (!start) start = now;
      const t = Math.min(1, (now - start) / duration);
      const mask = `url("${dissolveMask(schedule, cols, rows, t)}")`;
      s.setProperty("mask-image", mask);
      s.setProperty("-webkit-mask-image", mask);
      // Glitch: stepped sideways jitter and a contrast spike that grows as it breaks up.
      const jitter = t > 0.1 && t < 0.9 && Math.random() < 0.35 ? Math.round((Math.random() - 0.5) * 6) : 0;
      s.transform = `translateX(${jitter}px)`;
      s.filter = `contrast(${1 + t * 0.6}) saturate(${1 + t})`;
      if (t < 1) {
        requestAnimationFrame(frame);
        return;
      }
      s.opacity = "0";
      if (!collapse) return resolve();
      const h = el.offsetHeight;
      const anim = el.animate(
        [
          { height: `${h}px`, marginTop: getComputedStyle(el).marginTop, marginBottom: getComputedStyle(el).marginBottom },
          { height: "0px", marginTop: "0px", marginBottom: "0px", paddingTop: "0px", paddingBottom: "0px" },
        ],
        { duration: 200, easing: "cubic-bezier(.2,.8,.2,1)", fill: "forwards" },
      );
      anim.onfinish = () => resolve();
    };
    setTimeout(() => requestAnimationFrame(frame), delay);
  });
}
