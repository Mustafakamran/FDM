import { useEffect, useRef, useState } from "react";
import { FileIcon } from "./FileIcon";

/**
 * The empty-folder upload scene: a paper plane and an open package.
 *
 * At rest the plane glides a slow, wide figure-eight above the box, banking into its turns and
 * leaving a short dotted flight path that fades behind it. While files are dragged over the folder
 * it flies just ahead of the cursor (never under the drag image), the flaps open and the box glows
 * brighter the closer the plane gets. When the OS tells us what's being dragged, the plane folds
 * into FDM's own icon for it (file type by extension, or a folder) and that's what follows the
 * cursor. On drop (`landTick` changes) it dives into the box, the box
 * gives a little bounce, and a moment later the plane takes off again.
 *
 * Everything is positioned every frame from live layout (the box follows its anchor however the
 * text around it changes), drawn by requestAnimationFrame straight into the SVG - no React render
 * per frame. Still under reduced motion.
 */

const DOTS = 28;
const DOT_GAP = 9; // px of flight between dots
const PLANE_SCALE = 1.5;

export function UploadScene({
  zoneRef,
  anchorRef,
  dragging,
  point,
  landTick = 0,
  names = [],
}: {
  zoneRef: React.RefObject<HTMLElement | null>;
  anchorRef: React.RefObject<HTMLElement | null>;
  dragging: boolean;
  /** Drag position in window coordinates (null = not over the zone yet). */
  point: { x: number; y: number } | null;
  /** Bumped when files are dropped - the plane lands in the box. */
  landTick?: number;
  /** Names of what's being dragged (from the OS) - shown as our own file/folder icons. */
  names?: string[];
}) {
  // Keep the last names through the drop so the icon can land in the box.
  const [carried, setCarried] = useState<string[]>(names);
  useEffect(() => {
    if (names.length) setCarried(names);
  }, [names]);
  const cardRef = useRef<HTMLDivElement>(null);
  const boxRef = useRef<SVGGElement>(null);
  const bodyRef = useRef<SVGGElement>(null);
  const glowRef = useRef<SVGCircleElement>(null);
  const planeRef = useRef<SVGGElement>(null);
  const dotsRef = useRef<SVGGElement>(null);
  const shadowRef = useRef<SVGEllipseElement>(null);
  const live = useRef({ dragging, point, landTick, has: names.length > 0 });
  live.current = { dragging, point, landTick, has: names.length > 0 };

  useEffect(() => {
    const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    const pos = { x: NaN, y: NaN };
    const vel = { x: 0, y: 0 };
    let angle = -8;
    let bank = 0;
    let glow = 0;
    let carry = 0; // 0 = paper plane, 1 = the dragged item's icon
    const dots: { x: number; y: number; t: number }[] = [];
    let lastDot: { x: number; y: number } | null = null;
    let raf = 0;
    let last = performance.now();
    const t0 = last;
    let seenTick = live.current.landTick;
    let landAt = -1; // time the current landing started (-1 = not landing)

    /** Box centre in zone coordinates, read from layout right now. */
    const measure = () => {
      const zone = zoneRef.current;
      const anchor = anchorRef.current;
      if (!zone || !anchor) return null;
      const z = zone.getBoundingClientRect();
      const a = anchor.getBoundingClientRect();
      if (a.width === 0 || z.width === 0) return null;
      return { x: a.left - z.left + a.width / 2, y: a.top - z.top + a.height * 0.55, zl: z.left, zt: z.top };
    };

    const dotEls = () => (dotsRef.current ? (Array.from(dotsRef.current.children) as SVGCircleElement[]) : []);

    const draw = (now: number, b: { x: number; y: number }, scale: number, opacity: number) => {
      boxRef.current?.setAttribute("transform", `translate(${b.x.toFixed(1)} ${b.y.toFixed(1)})`);
      glowRef.current?.setAttribute("opacity", (0.35 + 0.65 * glow).toFixed(3));
      const plane = planeRef.current;
      if (plane) {
        // Banking: squash the plane across its width as it turns - reads as a roll.
        const ps = scale * (1 - 0.6 * carry);
        const sy = PLANE_SCALE * ps * (1 - Math.min(0.55, Math.abs(bank) * 0.5));
        plane.setAttribute(
          "transform",
          `translate(${pos.x.toFixed(1)} ${pos.y.toFixed(1)}) rotate(${angle.toFixed(1)}) scale(${(PLANE_SCALE * ps).toFixed(3)} ${sy.toFixed(3)})`,
        );
        plane.setAttribute("opacity", (opacity * (1 - carry)).toFixed(3));
      }
      // The dragged item's icon, tilting a little with its sideways speed.
      const card = cardRef.current;
      if (card) {
        const tilt = Math.max(-10, Math.min(10, vel.x / 60));
        const cs = scale * (0.55 + 0.45 * carry);
        card.style.transform = `translate(${pos.x.toFixed(1)}px, ${pos.y.toFixed(1)}px) translate(-50%, -50%) rotate(${tilt.toFixed(1)}deg) scale(${cs.toFixed(3)})`;
        card.style.opacity = (opacity * carry).toFixed(3);
      }
      // Dotted flight path: each dot shrinks and fades with age.
      const life = live.current.dragging ? 0.45 : 0.9;
      const els = dotEls();
      for (let i = 0; i < els.length; i++) {
        const d = dots[dots.length - 1 - i];
        const el = els[i];
        if (!d) {
          el.setAttribute("opacity", "0");
          continue;
        }
        const age = (now - d.t) / 1000 / life;
        if (age >= 1) {
          el.setAttribute("opacity", "0");
          continue;
        }
        el.setAttribute("cx", d.x.toFixed(1));
        el.setAttribute("cy", d.y.toFixed(1));
        el.setAttribute("r", (2.2 * (1 - age * 0.7)).toFixed(2));
        el.setAttribute("opacity", ((1 - age) * 0.75 * opacity * (1 - 0.5 * carry)).toFixed(3));
      }
      // Ground shadow: smaller and fainter the higher the plane flies.
      const sh = shadowRef.current;
      if (sh) {
        const ground = b.y + 70;
        const h = Math.max(0, ground - pos.y);
        const k = Math.max(0, 1 - h / 220);
        sh.setAttribute("cx", pos.x.toFixed(1));
        sh.setAttribute("cy", ground.toFixed(1));
        sh.setAttribute("rx", (5 + 13 * k).toFixed(1));
        sh.setAttribute("opacity", ((0.04 + 0.14 * k) * opacity).toFixed(3));
      }
    };

    const step = (now: number) => {
      raf = requestAnimationFrame(step);
      const dt = Math.min(0.04, (now - last) / 1000);
      last = now;
      const m = measure();
      if (!m) return;
      const { dragging: drag, point: pt, landTick: tick, has } = live.current;

      if (tick !== seenTick) {
        seenTick = tick;
        landAt = now;
        const body = bodyRef.current;
        if (body) {
          body.classList.remove("is-landed");
          void body.getBoundingClientRect(); // restart the bounce
          body.classList.add("is-landed");
        }
      }
      const landing = landAt >= 0 ? (now - landAt) / 1000 : -1;
      if (landing > 1.6) landAt = -1;

      // Where the plane wants to be.
      let tx: number;
      let ty: number;
      if (landing >= 0 && landing < 0.75) {
        tx = m.x + 6;
        ty = m.y - 8;
      } else if (drag && pt) {
        // Just above-left of the cursor, clear of the OS drag image.
        tx = pt.x - m.zl - 46;
        ty = pt.y - m.zt - 40;
      } else if (drag) {
        tx = m.x;
        ty = m.y - 92;
      } else {
        const t = ((now - t0) / 1000) * 0.5;
        tx = m.x + Math.sin(t) * 120;
        ty = m.y - 104 + Math.sin(2 * t) * 20;
      }

      // Took off again after a landing: come in from the left edge, out of sight.
      if (landing >= 0.75 && landing < 0.8) {
        pos.x = -40;
        pos.y = m.y - 140;
        vel.x = 260;
        vel.y = 0;
        dots.length = 0;
        lastDot = null;
      }
      if (Number.isNaN(pos.x)) {
        pos.x = tx;
        pos.y = ty;
      }

      // Critically damped spring - follows with weight, never loops around the target.
      const k = landing >= 0 && landing < 0.75 ? 140 : drag ? 210 : 55;
      const c = 2 * Math.sqrt(k);
      vel.x += ((tx - pos.x) * k - vel.x * c) * dt;
      vel.y += ((ty - pos.y) * k - vel.y * c) * dt;
      pos.x += vel.x * dt;
      pos.y += vel.y * dt;

      const speed = Math.hypot(vel.x, vel.y);
      if (speed > 8) {
        const target = (Math.atan2(vel.y, vel.x) * 180) / Math.PI;
        let d = target - angle;
        while (d > 180) d -= 360;
        while (d < -180) d += 360;
        const turn = d * Math.min(1, dt * 8);
        angle += turn;
        bank += ((turn / Math.max(dt, 0.001) / 240) - bank) * Math.min(1, dt * 6);
      } else {
        bank *= 0.9;
      }

      // Dots every DOT_GAP px travelled; a big jump starts a fresh path (no streaks).
      if (!lastDot || Math.hypot(pos.x - lastDot.x, pos.y - lastDot.y) > 80) {
        lastDot = { x: pos.x, y: pos.y };
      } else if (Math.hypot(pos.x - lastDot.x, pos.y - lastDot.y) >= DOT_GAP) {
        lastDot = { x: pos.x, y: pos.y };
        dots.push({ x: pos.x - Math.cos((angle * Math.PI) / 180) * 14, y: pos.y - Math.sin((angle * Math.PI) / 180) * 14, t: now });
        if (dots.length > DOTS) dots.shift();
      }

      // Plane <-> icon: fold into the icon while carrying something, keep it through the landing.
      const carrying = (drag && has) || (landing >= 0 && landing < 0.75 && carry > 0.2);
      carry += ((carrying ? 1 : 0) - carry) * Math.min(1, dt * (carrying ? 7 : 10));

      // Box glow follows how close the plane is.
      const near = Math.max(0, 1 - Math.hypot(pos.x - m.x, pos.y - m.y) / 260);
      const want = drag ? 0.45 + 0.55 * near : 0.15 * near;
      glow += (want - glow) * Math.min(1, dt * 6);

      // Landing: shrink into the box and vanish; fade back in after take-off.
      let scale = 1;
      let opacity = 1;
      if (landing >= 0 && landing < 0.75) {
        const dist = Math.hypot(pos.x - tx, pos.y - ty);
        scale = Math.max(0.35, Math.min(1, dist / 90));
        opacity = Math.min(1, dist / 30);
      } else if (landing >= 0.75) {
        opacity = Math.min(1, (landing - 0.75) / 0.5);
      }
      draw(now, m, scale, opacity);
    };

    if (reduced) {
      // Still picture: plane parked above the box.
      const place = () => {
        const m = measure();
        if (!m) {
          raf = requestAnimationFrame(place);
          return;
        }
        pos.x = m.x - 70;
        pos.y = m.y - 100;
        draw(performance.now(), m, 1, 1);
      };
      place();
      return () => cancelAnimationFrame(raf);
    }

    raf = requestAnimationFrame(step);
    const onVis = () => {
      cancelAnimationFrame(raf);
      if (!document.hidden) {
        last = performance.now();
        raf = requestAnimationFrame(step);
      }
    };
    document.addEventListener("visibilitychange", onVis);
    return () => {
      cancelAnimationFrame(raf);
      document.removeEventListener("visibilitychange", onVis);
    };
  }, [zoneRef, anchorRef]);

  const shown = carried.slice(0, 3);
  return (
    <>
    <svg className={`up-scene ${dragging ? "is-drag" : ""}`} aria-hidden>
      <defs>
        <radialGradient id="up-glow">
          <stop offset="0" stopColor="var(--acc)" stopOpacity="0.3" />
          <stop offset="0.6" stopColor="var(--acc)" stopOpacity="0.08" />
          <stop offset="1" stopColor="var(--acc)" stopOpacity="0" />
        </radialGradient>
        <radialGradient id="up-inside" cx="0.5" cy="0.1" r="1">
          <stop offset="0" stopColor="var(--acc)" stopOpacity="1" />
          <stop offset="1" stopColor="var(--acc)" stopOpacity="0" />
        </radialGradient>
        <linearGradient id="up-front" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="var(--raised)" />
          <stop offset="1" stopColor="color-mix(in srgb, var(--raised) 84%, var(--ink))" />
        </linearGradient>
        <linearGradient id="up-side" x1="0" y1="0" x2="1" y2="0">
          <stop offset="0" stopColor="color-mix(in srgb, var(--raised) 74%, var(--ink))" />
          <stop offset="1" stopColor="color-mix(in srgb, var(--raised) 64%, var(--ink))" />
        </linearGradient>
      </defs>

      {/* the package - positioned every frame by the animation loop */}
      <g ref={boxRef}>
        <circle ref={glowRef} r="170" fill="url(#up-glow)" opacity="0.35" />
        <ellipse cx="4" cy="64" rx="74" ry="9" fill="var(--ink)" opacity="0.08" />
        <g ref={bodyRef} className="up-body">
          <path className="up-flap up-flap-back" d="M -36 -10 L 50 -10 L 44 -34 L -30 -34 Z" />
          <path d="M -46 0 L 38 0 L 54 -10 L -30 -10 Z" fill="color-mix(in srgb, var(--ink) 50%, var(--panel))" />
          <path className="up-inside" d="M -46 0 L 38 0 L 54 -10 L -30 -10 Z" fill="url(#up-inside)" />
          <path d="M 38 0 L 54 -10 L 54 46 L 38 58 Z" fill="url(#up-side)" stroke="var(--edge-strong)" strokeWidth="1" strokeLinejoin="round" />
          <rect x="-46" y="0" width="84" height="58" rx="4" fill="url(#up-front)" stroke="var(--edge-strong)" strokeWidth="1" />
          <path d="M -10 0 L 4 0 L 4 22 L -3 18 L -10 22 Z" fill="var(--acc)" />
          <rect x="-34" y="36" width="26" height="4" rx="2" fill="var(--edge-strong)" />
          <rect x="-34" y="44" width="16" height="4" rx="2" fill="var(--edge-strong)" />
          <path className="up-flap up-flap-l" d="M -46 0 L -30 -10 L -50 -22 L -64 -10 Z" />
          <path className="up-flap up-flap-r" d="M 38 0 L 54 -10 L 72 -2 L 58 10 Z" />
        </g>
      </g>

      <ellipse ref={shadowRef} ry="3" fill="var(--ink)" opacity="0" />
      <g ref={dotsRef} className="up-dots">
        {Array.from({ length: DOTS }, (_, i) => (
          <circle key={i} r="2" opacity="0" />
        ))}
      </g>
      <g ref={planeRef} className="up-plane-g" opacity="0">
        {/* folded paper plane, nose along +x */}
        <path d="M 18 0 L -14 -11 L -8 0 Z" fill="var(--raised)" stroke="color-mix(in srgb, var(--ink) 40%, transparent)" strokeWidth="0.8" strokeLinejoin="round" />
        <path d="M 18 0 L -8 0 L -12 5 Z" fill="var(--acc)" />
        <path d="M 18 0 L -8 0 L -5 9 Z" fill="color-mix(in srgb, var(--raised) 74%, var(--ink))" stroke="color-mix(in srgb, var(--ink) 40%, transparent)" strokeWidth="0.8" strokeLinejoin="round" />
      </g>
    </svg>
    <div ref={cardRef} className="up-scene up-card" style={{ opacity: 0 }} aria-hidden>
      {shown
        .slice()
        .reverse()
        .map((n, i, arr) => {
          const depth = arr.length - 1 - i; // 0 = front
          return (
            <div key={`${n}-${depth}`} className="up-card-sheet" style={{ transform: `translate(${depth * 5}px, ${-depth * 4}px) rotate(${depth * 6}deg)` }}>
              <FileIcon name={n} isDir={isFolderName(n)} size={34} />
            </div>
          );
        })}
      {carried.length > 1 && <span className="up-card-count">{carried.length}</span>}
    </div>
    </>
  );
}

/** The OS only hands over paths; a name without an extension is most likely a folder. */
function isFolderName(name: string) {
  return !/\.[A-Za-z0-9]{1,8}$/.test(name);
}
