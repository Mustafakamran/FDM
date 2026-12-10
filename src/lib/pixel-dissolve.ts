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

/** The colour behind `el` once it's gone: the first ancestor with a non-transparent background. */
export function backdropOf(el: HTMLElement): string {
  for (let n = el.parentElement; n; n = n.parentElement) {
    const bg = getComputedStyle(n).backgroundColor;
    if (bg && bg !== "transparent" && !/rgba\([^)]*,\s*0\)$/.test(bg)) return bg;
  }
  return getComputedStyle(document.documentElement).getPropertyValue("--panel").trim() || "#000";
}

const reduced = () => typeof window !== "undefined" && !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

/**
 * Dissolve `el` in place. A canvas laid exactly over it paints blocks in the backdrop colour as
 * each one's moment comes (with a flash of accent just before - the "data" sparks), while the
 * element jitters. No per-frame images, so it runs the same in WebKit (Tauri) as in Chrome.
 * Resolves when it's gone (and, with `collapse`, when its space has closed up). Leaves the
 * element invisible; the caller unmounts it.
 */
export function pixelDissolve(el: HTMLElement, opts: { duration?: number; collapse?: boolean; delay?: number } = {}): Promise<void> {
  const { duration = 640, collapse = false, delay = 0 } = opts;
  if (reduced() || typeof requestAnimationFrame === "undefined") {
    el.style.opacity = "0";
    return Promise.resolve();
  }
  const rect = el.getBoundingClientRect();
  const ctx0 = document.createElement("canvas").getContext?.("2d");
  if (!ctx0 || rect.width < 1 || rect.height < 1) {
    el.style.opacity = "0";
    return Promise.resolve();
  }
  const cols = Math.max(1, Math.ceil(rect.width / BLOCK));
  const rows = Math.max(1, Math.ceil(rect.height / BLOCK));
  const schedule = dissolveSchedule(cols, rows, (Math.random() * 1e9) | 0);
  const bg = backdropOf(el);
  const accent = getComputedStyle(document.documentElement).getPropertyValue("--acc").trim() || "#fff";

  const dpr = window.devicePixelRatio || 1;
  const canvas = document.createElement("canvas");
  canvas.width = Math.ceil(rect.width * dpr);
  canvas.height = Math.ceil(rect.height * dpr);
  Object.assign(canvas.style, {
    position: "fixed",
    left: `${rect.left}px`,
    top: `${rect.top}px`,
    width: `${rect.width}px`,
    height: `${rect.height}px`,
    pointerEvents: "none",
    zIndex: "2147483000",
    imageRendering: "pixelated",
  });
  const ctx = canvas.getContext("2d")!;
  ctx.scale(dpr, dpr);
  const s = el.style;

  return new Promise((resolve) => {
    let start = 0;
    const frame = (now: number) => {
      if (!start) start = now;
      const t = Math.min(1, (now - start) / duration);
      ctx.clearRect(0, 0, rect.width, rect.height);
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          const v = schedule[r * cols + c];
          if (v <= t) {
            ctx.fillStyle = bg;
          } else if (v - t < 0.07) {
            // About to go: flicker accent / backdrop.
            ctx.fillStyle = Math.random() < 0.5 ? accent : bg;
            ctx.globalAlpha = 0.55;
          } else continue;
          ctx.fillRect(c * BLOCK, r * BLOCK, BLOCK, BLOCK);
          ctx.globalAlpha = 1;
        }
      }
      const jitter = t > 0.1 && t < 0.85 && Math.random() < 0.35 ? Math.round((Math.random() - 0.5) * 6) : 0;
      s.transform = `translateX(${jitter}px)`;
      if (t < 1) {
        requestAnimationFrame(frame);
        return;
      }
      s.opacity = "0";
      s.transform = "";
      canvas.remove();
      if (!collapse || typeof el.animate !== "function") return resolve();
      const cs = getComputedStyle(el);
      const anim = el.animate(
        [
          { height: `${el.offsetHeight}px`, marginTop: cs.marginTop, marginBottom: cs.marginBottom },
          { height: "0px", marginTop: "0px", marginBottom: "0px", paddingTop: "0px", paddingBottom: "0px" },
        ],
        { duration: 200, easing: "cubic-bezier(.2,.8,.2,1)", fill: "forwards" },
      );
      anim.onfinish = () => resolve();
    };
    setTimeout(() => {
      document.body.append(canvas);
      requestAnimationFrame(frame);
    }, delay);
  });
}
