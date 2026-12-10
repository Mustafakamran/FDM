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

const smooth = (x: number) => x * x * (3 - 2 * x);
const easeInOut = (x: number) => (x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2);

/**
 * Dissolve `el` in place. A canvas laid over it (with room around it for the sparks) fades each
 * block into the backdrop on its own eased window - left to right with some scatter - while the
 * block lifts off as a small glowing spark in the accent colour that drifts and fades. No per-frame
 * images, so it runs the same in WebKit (Tauri) as in Chrome. Resolves when it's gone (and, with
 * `collapse`, when its space has closed up). Leaves the element invisible; the caller unmounts it.
 */
export function pixelDissolve(el: HTMLElement, opts: { duration?: number; collapse?: boolean; delay?: number } = {}): Promise<void> {
  const { duration = 950, collapse = false, delay = 0 } = opts;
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
  const n = cols * rows;
  const schedule = dissolveSchedule(cols, rows, (Math.random() * 1e9) | 0);
  // Each spark's drift: mostly up and to the right, a little scatter.
  const dx = new Float32Array(n);
  const dy = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    dx[i] = 6 + Math.random() * 14;
    dy[i] = -(4 + Math.random() * 16);
  }
  const bg = backdropOf(el);
  const accent = getComputedStyle(document.documentElement).getPropertyValue("--acc").trim() || "#fff";

  const PAD = 32;
  const W = rect.width + PAD * 2;
  const H = rect.height + PAD * 2;
  const dpr = window.devicePixelRatio || 1;
  const canvas = document.createElement("canvas");
  canvas.width = Math.ceil(W * dpr);
  canvas.height = Math.ceil(H * dpr);
  Object.assign(canvas.style, {
    position: "fixed",
    left: `${rect.left - PAD}px`,
    top: `${rect.top - PAD}px`,
    width: `${W}px`,
    height: `${H}px`,
    pointerEvents: "none",
    zIndex: "2147483000",
  });
  const ctx = canvas.getContext("2d")!;
  ctx.scale(dpr, dpr);
  const SPAN = 0.7; // blocks start across the first 70% of the run…
  const WIN = 0.3; // …and each takes 30% to go

  return new Promise((resolve) => {
    let start = 0;
    const frame = (now: number) => {
      if (!start) start = now;
      const raw = Math.min(1, (now - start) / duration);
      const t = easeInOut(raw);
      ctx.clearRect(0, 0, W, H);

      // 1. Blocks fade into the backdrop.
      ctx.shadowBlur = 0;
      ctx.fillStyle = bg;
      for (let i = 0; i < n; i++) {
        const p = Math.min(1, Math.max(0, (t - schedule[i] * SPAN) / WIN));
        if (p <= 0) continue;
        const c = i % cols;
        const r = (i / cols) | 0;
        ctx.globalAlpha = smooth(p);
        ctx.fillRect(PAD + c * BLOCK, PAD + r * BLOCK, BLOCK, BLOCK);
      }

      // 2. Glowing sparks lifting off the blocks that are going right now.
      ctx.fillStyle = accent;
      ctx.shadowColor = accent;
      ctx.shadowBlur = 10;
      for (let i = 0; i < n; i++) {
        const p = Math.min(1, Math.max(0, (t - schedule[i] * SPAN) / WIN));
        if (p <= 0 || p >= 1 || (i & 1) === 1) continue; // every other block sparks - keeps it airy
        const c = i % cols;
        const r = (i / cols) | 0;
        const e = 1 - (1 - p) * (1 - p); // ease-out drift
        const size = BLOCK * (1 - 0.55 * p);
        ctx.globalAlpha = Math.sin(Math.PI * p) * 0.9;
        ctx.fillRect(PAD + c * BLOCK + dx[i] * e + (BLOCK - size) / 2, PAD + r * BLOCK + dy[i] * e + (BLOCK - size) / 2, size, size);
      }
      ctx.globalAlpha = 1;

      if (raw < 1) {
        requestAnimationFrame(frame);
        return;
      }
      s.opacity = "0";
      canvas.remove();
      if (!collapse || typeof el.animate !== "function") return resolve();
      const cs = getComputedStyle(el);
      const anim = el.animate(
        [
          { height: `${el.offsetHeight}px`, marginTop: cs.marginTop, marginBottom: cs.marginBottom },
          { height: "0px", marginTop: "0px", marginBottom: "0px", paddingTop: "0px", paddingBottom: "0px" },
        ],
        { duration: 240, easing: "cubic-bezier(.2,.8,.2,1)", fill: "forwards" },
      );
      anim.onfinish = () => resolve();
    };
    const s = el.style;
    setTimeout(() => {
      document.body.append(canvas);
      requestAnimationFrame(frame);
    }, delay);
  });
}
