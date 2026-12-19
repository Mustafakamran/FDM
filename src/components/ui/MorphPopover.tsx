import { useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";

const DURATION = 520; // ms, open and close
const EDGE = 12;
/** The app's corner scale (--r-scale): 1 on macOS, 0.5 on Windows (Windows 11's tighter corners). */
const cornerScale = () =>
  typeof document === "undefined" ? 1 : Number(getComputedStyle(document.documentElement).getPropertyValue("--r-scale")) || 1;
const FILLET_BASE = 12; // concave joint radius where the tab meets the panel
const PANEL_R_BASE = 16; // panel corner radius (--r-win)
/** The tab runs this far past the button before the panel spreads, so the
 *  panel opens clear of the neighbouring controls instead of flush with them. */
const NECK = 8;
/** Neck length at progress p: grows first, with the panel's drop. */
const neckAt = (p: number) => NECK * Math.max(0, Math.min(1, p / 0.3));

/** cubic-bezier(0.65, 0, 0.35, 1) - a symmetric ease-in-out, so size, position
 *  and corner radius all glide together like a shape morph - solved numerically. */
function ease(t: number): number {
  const x1 = 0.65, y1 = 0, x2 = 0.35, y2 = 1;
  const bx = (u: number) => 3 * u * (1 - u) ** 2 * x1 + 3 * u * u * (1 - u) * x2 + u ** 3;
  const by = (u: number) => 3 * u * (1 - u) ** 2 * y1 + 3 * u * u * (1 - u) * y2 + u ** 3;
  let lo = 0, hi = 1, u = t;
  for (let i = 0; i < 20; i++) {
    u = (lo + hi) / 2;
    if (bx(u) < t) lo = u;
    else hi = u;
  }
  return by(u);
}

/** z-index of the nearest ancestor that forms a z-indexed stacking context, or null. */
function ancestorZ(el: HTMLElement): number | null {
  for (let n = el.parentElement; n && n !== document.body; n = n.parentElement) {
    const cs = getComputedStyle(n);
    if (cs.position !== "static" && cs.zIndex !== "auto") return parseInt(cs.zIndex, 10) || 0;
  }
  return null;
}

const isFilled = (bg: string) => !!bg && bg !== "transparent" && !/rgba\(.*,\s*0\)$/.test(bg);

/** The element that actually paints the trigger (the anchor, or its button). */
function paintEl(anchor: HTMLElement): HTMLElement {
  if (isFilled(getComputedStyle(anchor).backgroundColor)) return anchor;
  return (anchor.querySelector("button") as HTMLElement | null) ?? anchor;
}

interface Geo {
  /** union box (page coords) */
  ox: number;
  oy: number;
  W: number;
  H: number;
  /** tab, in local coords (tab at the TOP of the local frame; flipped for placement="top") */
  tl: number;
  tr: number;
  th: number;
  rt: number;
  /** final panel horizontal extent (local) and height */
  px0: number;
  px1: number;
  ph: number;
}

/**
 * Outline of the merged shape at progress p (0 = just the button, 1 = open),
 * in local coords with the tab on top. Every radius is clamped to the space it
 * has, so the shape is valid (and nothing detached can appear) at every frame.
 */
/** Width lags height: the panel first drops straight down at the button's width
 *  (a clean extension of the button), then spreads - never a thin wide sliver. */
const spread = (p: number) => Math.max(0, Math.min(1, (p - 0.08) / 0.92));

function shapePath(g: Geo, p: number): string {
  const { tl, tr, th, rt } = g;
  const tw = tr - tl;
  const r = Math.min(rt, th / 2, tw / 2);
  // Panel grows from the tab's footprint to its final extent.
  const sp = spread(p);
  const x0 = tl + (g.px0 - tl) * sp;
  const x1 = tr + (g.px1 - tr) * sp;
  const h = g.ph * p;
  if (h < 0.5) {
    // Closed: exactly the button.
    return `M${tl + r},0 H${tr - r} A${r},${r} 0 0 1 ${tr},${r} V${th - r} A${r},${r} 0 0 1 ${tr - r},${th} H${tl + r} A${r},${r} 0 0 1 ${tl},${th - r} V${r} A${r},${r} 0 0 1 ${tl + r},0 Z`;
  }
  const y0 = th + neckAt(p); // panel top = tab bottom + neck
  const y1 = y0 + h;
  const gl = tl - x0; // panel overhang left of the tab
  const gr = x1 - tr; // ...and right of it
  // Corners round from the button's radius to the panel's as it grows.
  const PANEL_R = PANEL_R_BASE * cornerScale();
  const FILLET = FILLET_BASE * cornerScale();
  const R = Math.min(rt + (PANEL_R - rt) * p, h / 2, (x1 - x0) / 2);
  // Concave joints grow with the panel - never bigger than its height or overhang.
  const fl = Math.max(0, Math.min(FILLET, gl / 2, h / 2));
  const fr = Math.max(0, Math.min(FILLET, gr / 2, h / 2));
  let d = `M${tl + r},0 H${tr - r} A${r},${r} 0 0 1 ${tr},${r}`;
  // Right: down the tab edge, then out along the panel top if it overhangs.
  if (gr > 0.5) {
    const rr = Math.max(0, Math.min(R, gr - fr));
    d += ` V${y0 - fr}`;
    if (fr > 0.2) d += ` A${fr},${fr} 0 0 0 ${tr + fr},${y0}`;
    d += ` H${x1 - rr}`;
    if (rr > 0.2) d += ` A${rr},${rr} 0 0 1 ${x1},${y0 + rr}`;
  }
  d += ` V${y1 - R} A${R},${R} 0 0 1 ${x1 - R},${y1} H${x0 + R} A${R},${R} 0 0 1 ${x0},${y1 - R}`;
  // Left: up the panel side, then in along the panel top to the tab edge.
  if (gl > 0.5) {
    const rl = Math.max(0, Math.min(R, gl - fl));
    d += ` V${y0 + rl}`;
    if (rl > 0.2) d += ` A${rl},${rl} 0 0 1 ${x0 + rl},${y0}`;
    d += ` H${tl - fl}`;
    if (fl > 0.2) d += ` A${fl},${fl} 0 0 0 ${tl},${y0 - fl}`;
  }
  d += ` V${r} A${r},${r} 0 0 1 ${tl + r},0 Z`;
  return d;
}

/**
 * FDM's dropdown - ONE merged shape. The button and its dropdown are drawn as a
 * single outline (tab + concave joints + panel) in the dropdown colour, driven
 * frame-by-frame from one progress value: the panel grows straight out of the
 * button and retracts back into it, and the joints grow/shrink with it, so no
 * separate piece can ever detach, flicker or show on its own. The button never
 * moves - it sits on the shape (its own fill handed to the shape, label in ink;
 * see `[data-morph-open]` in index.css). Click outside (not the trigger) / Esc
 * closes.
 */
export function MorphPopover({
  anchorRef,
  open,
  onClose,
  width,
  align = "right",
  placement = "bottom",
  maxHeight = 560,
  className = "",
  children,
}: {
  anchorRef: RefObject<HTMLElement | null>;
  open: boolean;
  onClose: () => void;
  width: number;
  align?: "left" | "right";
  placement?: "bottom" | "top";
  maxHeight?: number;
  className?: string;
  children: ReactNode;
}) {
  const pathRef = useRef<SVGPathElement>(null);
  const contentWrapRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const innerRef = useRef<HTMLDivElement>(null);
  const [mounted, setMounted] = useState(false);
  const [tab, setTab] = useState<DOMRect | null>(null);
  const [rt, setRt] = useState(10);
  const [contentH, setContentH] = useState(0);
  const [z, setZ] = useState(120);
  const progress = useRef(0);
  const raf = useRef(0);
  const geoRef = useRef<Geo | null>(null);

  const triggerEl = () => (anchorRef.current ? paintEl(anchorRef.current) : null);
  const shellRef = useRef<HTMLDivElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const glassRef = useRef<HTMLDivElement>(null);
  // The trigger's own colours, snapshotted at open: the shape STARTS as exactly
  // this button (same fill) and blends to the dropdown colour as it grows, so
  // there is only ever one surface - no second background fading in or out.
  const fromBg = useRef("transparent");
  const fromFg = useRef("currentColor");
  // Hand the trigger's fill to the shape (instantly - at progress 0 the shape
  // looks identical to the button), or take it back.
  const handoff = (on: boolean) => {
    const t = triggerEl();
    if (!t) return;
    if (on) {
      const cs = getComputedStyle(t);
      fromBg.current = cs.backgroundColor || "transparent";
      fromFg.current = cs.color || "currentColor";
      t.style.transition = "none";
      t.setAttribute("data-morph-open", "");
    } else {
      t.removeAttribute("data-morph-open");
      t.style.removeProperty("color");
      t.style.zIndex = "";
      // Re-enable the button's own transitions after this frame.
      requestAnimationFrame(() => (t.style.transition = ""));
    }
  };
  const releaseTrigger = () => handoff(false);

  // Open: snapshot the trigger, hand its fill to the shape, mount on it.
  useEffect(() => {
    if (!open) return;
    const p = triggerEl();
    if (!p) return;
    setTab(p.getBoundingClientRect());
    const cs = getComputedStyle(p);
    setRt(parseFloat(cs.borderTopLeftRadius) || 10);
    const az = ancestorZ(p);
    if (az && az > 0) setZ(az - 1);
    else {
      setZ(120);
      if (cs.position === "static") p.style.position = "relative";
      p.style.zIndex = "121";
    }
    handoff(true);
    setMounted(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  // Content's natural height - measured on the inner, non-scrolling box: WebKit
  // leaves a scroll container's bottom padding out of scrollHeight, which made
  // the panel 1 padding short (last item flush with the far edge) on macOS.
  useLayoutEffect(() => {
    const el = innerRef.current;
    if (!el) return;
    const measure = () => setContentH(Math.ceil(el.getBoundingClientRect().height));
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [mounted]);

  // Final geometry.
  const geo: Geo | null = (() => {
    if (!mounted || !tab) return null;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const down = placement === "bottom";
    const w = Math.max(tab.width, Math.min(width, vw - EDGE * 2));
    const room = (down ? vh - tab.bottom - EDGE : tab.top - EDGE) - NECK;
    const ph = Math.max(40, Math.min(contentH || 0, maxHeight, Math.max(120, room)));
    const left = Math.max(EDGE, Math.min(align === "right" ? tab.right - w : tab.left, vw - w - EDGE));
    const ox = Math.min(left, tab.left);
    const W = Math.max(left + w, tab.right) - ox;
    const H = tab.height + NECK + ph;
    const oy = down ? tab.top : tab.top - NECK - ph;
    return { ox, oy, W, H, tl: tab.left - ox, tr: tab.right - ox, th: tab.height, rt, px0: left - ox, px1: left + w - ox, ph };
  })();
  geoRef.current = geo;

  // Paint one frame at progress p - direct DOM writes, no React render per frame.
  const paint = (p: number) => {
    const g = geoRef.current;
    const path = pathRef.current;
    const cw = contentWrapRef.current;
    if (!g || !path || !cw) return;
    const d = shapePath(g, p);
    path.setAttribute("d", d);
    // Frosted surfaces: the blur behind follows the same outline (its own layer is flipped like the path).
    if (glassRef.current) glassRef.current.style.clipPath = `path("${d}")`;
    // One surface: fill blends button colour → dropdown colour, the label
    // blends with it (white on accent → ink on the dropdown).
    const c = Math.round(Math.max(0, Math.min(1, p / 0.75)) * 100);
    path.style.fill = `color-mix(in srgb, var(--morph, var(--raised)) ${c}%, ${fromBg.current})`;
    // The label flips fast around the fill's midpoint so it never sits on a
    // same-grey background (fill and label cross over there).
    const tc = Math.round(Math.max(0, Math.min(1, (c / 100 - 0.38) / 0.2)) * 100);
    triggerEl()?.style.setProperty("color", `color-mix(in srgb, var(--ink) ${tc}%, ${fromFg.current})`, "important");
    if (svgRef.current) {
      svgRef.current.style.filter = `drop-shadow(0 0 0.6px var(--edge-strong)) drop-shadow(0 14px 24px rgba(0,0,0,${(0.2 * p).toFixed(3)}))`;
    }
    const sp = spread(p);
    const x0 = g.tl + (g.px0 - g.tl) * sp;
    const x1 = g.tr + (g.px1 - g.tr) * sp;
    const h = g.ph * p;
    cw.style.left = `${x0}px`;
    cw.style.width = `${x1 - x0}px`;
    cw.style.height = `${h}px`;
    const nk = neckAt(p);
    cw.style.top = placement === "bottom" ? `${g.th + nk}px` : `${g.H - g.th - nk - h}px`;
    // Content shows once there's room for it, and leaves first on close.
    cw.style.opacity = String(Math.max(0, Math.min(1, (p - 0.35) / 0.45)));
  };

  // Drive the morph toward open (1) or closed (0) from wherever it is now.
  useLayoutEffect(() => {
    if (!mounted) return;
    const target = open ? 1 : 0;
    const start = progress.current;
    cancelAnimationFrame(raf.current);
    if (start === target) {
      paint(target);
      if (!open) {
        releaseTrigger();
        setMounted(false);
      }
      return;
    }
    const span = Math.abs(target - start);
    const t0 = performance.now();
    const step = (now: number) => {
      const k = Math.min(1, (now - t0) / (DURATION * span));
      const p = start + (target - start) * ease(k);
      progress.current = k >= 1 ? target : p;
      paint(progress.current);
      if (k < 1) raf.current = requestAnimationFrame(step);
      else if (!open) {
        // Fully back on the button: the shape IS the button again (same shape,
        // same colour), so just hand the fill back and unmount - no crossfade.
        handoff(false);
        setMounted(false);
      }
    };
    paint(start);
    raf.current = requestAnimationFrame(step);
    return () => {
      cancelAnimationFrame(raf.current);
      window.clearTimeout(raf.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, mounted]);

  // Keep the shape right if the content height changes while open.
  useLayoutEffect(() => {
    if (mounted && progress.current === 1) paint(1);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [contentH]);

  // Dismiss: outside click (not the trigger), Esc, window resize.
  useEffect(() => {
    if (!open) return;
    const down = (e: MouseEvent) => {
      const t = e.target as Node;
      if (contentWrapRef.current?.contains(t) || anchorRef.current?.contains(t)) return;
      onClose();
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !e.defaultPrevented) onClose();
    };
    document.addEventListener("mousedown", down, true);
    document.addEventListener("keydown", key);
    window.addEventListener("resize", onClose);
    return () => {
      document.removeEventListener("mousedown", down, true);
      document.removeEventListener("keydown", key);
      window.removeEventListener("resize", onClose);
    };
  }, [open, onClose, anchorRef]);

  // Never leave the trigger restyled if we unmount mid-way.
  useEffect(
    () => () => {
      cancelAnimationFrame(raf.current);
      releaseTrigger();
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  if (!mounted || !geo) return null;
  const down = placement === "bottom";

  return createPortal(
    <div ref={shellRef} className="morph-shell pointer-events-none fixed" style={{ left: geo.ox, top: geo.oy, width: geo.W, height: geo.H, zIndex: z }}>
      <div ref={glassRef} aria-hidden className="morph-glass absolute inset-0" style={down ? undefined : { transform: "scaleY(-1)" }} />
      <svg
        width={geo.W}
        height={geo.H}
        className="absolute inset-0 overflow-visible"
        ref={svgRef}
        aria-hidden
      >
        <path ref={pathRef} transform={down ? undefined : `translate(0 ${geo.H}) scale(1 -1)`} />
      </svg>
      <div ref={contentWrapRef} role="dialog" className="pointer-events-auto absolute overflow-hidden" style={{ height: 0, opacity: 0 }}>
        <div
          ref={contentRef}
          className="absolute overflow-y-auto"
          style={{
            width: geo.px1 - geo.px0,
            maxHeight: geo.ph,
            [align]: 0,
            [down ? "top" : "bottom"]: 0,
          }}
        >
          <div ref={innerRef} className={`morph-body ${className}`}>
            {children}
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}
