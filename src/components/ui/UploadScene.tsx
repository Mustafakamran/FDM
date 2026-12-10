import { useEffect, useLayoutEffect, useRef, useState } from "react";

/**
 * The empty-folder upload scene: a paper plane and an open package.
 *
 * At rest the plane glides a slow figure-eight above the box, banking into its turns, with a tapered
 * fading tail and a shadow on the ground that shrinks as it climbs. While files are dragged over the
 * folder it chases the cursor on a spring (weight, overshoot, turning to face where it's going), the
 * flaps open wide and the box lights up from inside.
 *
 * The scene is drawn over the whole drop zone (so the plane can roam), anchored to `anchor` - the
 * spot in the layout where the box sits. Animated with requestAnimationFrame writing straight to the
 * SVG (no React re-render per frame); still under reduced motion.
 */
export function UploadScene({
  zoneRef,
  anchorRef,
  dragging,
  point,
}: {
  zoneRef: React.RefObject<HTMLElement | null>;
  anchorRef: React.RefObject<HTMLElement | null>;
  dragging: boolean;
  /** Drag position in window coordinates (null = not over the zone yet). */
  point: { x: number; y: number } | null;
}) {
  const [box, setBox] = useState({ x: 0, y: 0, ready: false });
  const planeRef = useRef<SVGGElement>(null);
  const tailRef = useRef<SVGPolygonElement>(null);
  const shadowRef = useRef<SVGEllipseElement>(null);
  const live = useRef({ dragging, point });
  live.current = { dragging, point };

  // Where the box goes (zone coordinates) - follows layout changes.
  // (The anchor sits after this component, so its ref may not be attached on the first pass -
  // try again next frame until both are there.)
  useLayoutEffect(() => {
    let ro: ResizeObserver | null = null;
    let raf = 0;
    const attach = () => {
      const zone = zoneRef.current;
      const anchor = anchorRef.current;
      if (!zone || !anchor) {
        raf = requestAnimationFrame(attach);
        return;
      }
      const measure = () => {
        const z = zone.getBoundingClientRect();
        const a = anchor.getBoundingClientRect();
        setBox({ x: a.left - z.left + a.width / 2, y: a.top - z.top + a.height * 0.4, ready: true });
      };
      measure();
      ro = new ResizeObserver(measure);
      ro.observe(zone);
      ro.observe(anchor);
    };
    attach();
    return () => {
      cancelAnimationFrame(raf);
      ro?.disconnect();
    };
  }, [zoneRef, anchorRef]);

  const boxRef = useRef(box);
  boxRef.current = box;

  useEffect(() => {
    const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    const pos = { x: boxRef.current.x - 40, y: boxRef.current.y - 70 };
    const vel = { x: 0, y: 0 };
    let angle = -10;
    const trail: { x: number; y: number }[] = [];
    let raf = 0;
    let last = performance.now();
    const t0 = last;
    let placed = false;

    const draw = () => {
      const b = boxRef.current;
      const plane = planeRef.current;
      if (plane) plane.setAttribute("transform", `translate(${pos.x.toFixed(1)} ${pos.y.toFixed(1)}) rotate(${angle.toFixed(1)}) scale(1.45)`);
      // Tapered tail: a ribbon that narrows to nothing at the oldest point.
      const tail = tailRef.current;
      if (tail) {
        if (trail.length < 3) tail.setAttribute("points", "");
        else {
          const left: string[] = [];
          const right: string[] = [];
          for (let i = 0; i < trail.length; i++) {
            const p = trail[i];
            const q = trail[Math.min(trail.length - 1, i + 1)];
            const o = trail[Math.max(0, i - 1)];
            const dx = q.x - o.x;
            const dy = q.y - o.y;
            const len = Math.hypot(dx, dy) || 1;
            const w = (i / (trail.length - 1)) * 2.6;
            const nx = (-dy / len) * w;
            const ny = (dx / len) * w;
            left.push(`${(p.x + nx).toFixed(1)},${(p.y + ny).toFixed(1)}`);
            right.unshift(`${(p.x - nx).toFixed(1)},${(p.y - ny).toFixed(1)}`);
          }
          tail.setAttribute("points", [...left, ...right].join(" "));
        }
      }
      // Ground shadow under the plane: smaller and fainter the higher it flies.
      const sh = shadowRef.current;
      if (sh) {
        const ground = b.y + 66;
        const h = Math.max(0, ground - pos.y);
        const k = Math.max(0, 1 - h / 200);
        sh.setAttribute("cx", pos.x.toFixed(1));
        sh.setAttribute("cy", ground.toFixed(1));
        sh.setAttribute("rx", (6 + 12 * k).toFixed(1));
        sh.setAttribute("opacity", (0.05 + 0.18 * k).toFixed(3));
      }
    };

    const step = (now: number) => {
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      const b = boxRef.current;
      if (!b.ready) {
        raf = requestAnimationFrame(step);
        return;
      }
      const { dragging: drag, point: pt } = live.current;
      const zone = zoneRef.current?.getBoundingClientRect();

      let tx: number;
      let ty: number;
      if (drag) {
        // Chase the cursor (or wait just above the box until the first position arrives).
        tx = pt && zone ? pt.x - zone.left - 18 : b.x;
        ty = pt && zone ? pt.y - zone.top - 14 : b.y - 40;
      } else {
        // Slow figure-eight above the box.
        const t = ((now - t0) / 1000) * 0.55;
        tx = b.x + Math.sin(t) * 92;
        ty = b.y - 58 + Math.sin(2 * t) * 14;
      }
      // First frame with a measured box: start already on the loop (no swoop in from a corner).
      if (!placed) {
        placed = true;
        pos.x = tx;
        pos.y = ty;
      }
      // Spring: a bit of weight and overshoot when chasing, smoother when gliding.
      const k = drag ? 150 : 40;
      const c = drag ? 17 : 11;
      vel.x += ((tx - pos.x) * k - vel.x * c) * dt;
      vel.y += ((ty - pos.y) * k - vel.y * c) * dt;
      pos.x += vel.x * dt;
      pos.y += vel.y * dt;

      const speed = Math.hypot(vel.x, vel.y);
      if (speed > 6) {
        const target = (Math.atan2(vel.y, vel.x) * 180) / Math.PI;
        let d = target - angle;
        while (d > 180) d -= 360;
        while (d < -180) d += 360;
        angle += d * Math.min(1, dt * 9);
      }
      trail.push({ x: pos.x, y: pos.y });
      if (trail.length > (drag ? 26 : 34)) trail.shift();
      draw();
      raf = requestAnimationFrame(step);
    };

    if (reduced) {
      draw();
      return;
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
  }, [zoneRef]);

  return (
    <svg className={`up-scene ${dragging ? "is-drag" : ""}`} aria-hidden>
      <defs>
        <radialGradient id="up-glow">
          <stop offset="0" stopColor="var(--acc)" stopOpacity="0.28" />
          <stop offset="1" stopColor="var(--acc)" stopOpacity="0" />
        </radialGradient>
        <radialGradient id="up-inside" cx="0.5" cy="0.2" r="0.9">
          <stop offset="0" stopColor="var(--acc)" stopOpacity="0.9" />
          <stop offset="1" stopColor="var(--acc)" stopOpacity="0" />
        </radialGradient>
        <linearGradient id="up-front" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="var(--raised)" />
          <stop offset="1" stopColor="color-mix(in srgb, var(--raised) 82%, var(--ink))" />
        </linearGradient>
      </defs>
      {box.ready && (
        <g transform={`translate(${box.x.toFixed(1)} ${box.y.toFixed(1)})`}>
          <circle className="up-glow" r="150" fill="url(#up-glow)" />
          {/* ground shadow */}
          <ellipse cx="4" cy="66" rx="70" ry="9" fill="var(--ink)" opacity="0.07" />
          {/* back flap */}
          <path className="up-flap up-flap-back" d="M -38 -8 L 46 -8 L 40 -30 L -32 -30 Z" />
          {/* opening (dark inside) + light from inside */}
          <path d="M -46 0 L 38 0 L 54 -10 L -30 -10 Z" fill="color-mix(in srgb, var(--ink) 55%, var(--panel))" />
          <path className="up-inside" d="M -46 0 L 38 0 L 54 -10 L -30 -10 Z" fill="url(#up-inside)" />
          {/* side face */}
          <path d="M 38 0 L 54 -10 L 54 46 L 38 58 Z" fill="color-mix(in srgb, var(--raised) 70%, var(--ink))" stroke="var(--edge-strong)" strokeWidth="1" strokeLinejoin="round" />
          {/* front face */}
          <rect x="-46" y="0" width="84" height="58" rx="5" fill="url(#up-front)" stroke="var(--edge-strong)" strokeWidth="1" />
          {/* tape + label */}
          <path d="M -10 0 L 4 0 L 4 22 L -3 18 L -10 22 Z" fill="var(--acc)" />
          <rect x="-34" y="34" width="26" height="4" rx="2" fill="var(--edge-strong)" />
          <rect x="-34" y="42" width="16" height="4" rx="2" fill="var(--edge-strong)" />
          {/* front flaps, hinged on the opening's edges */}
          <path className="up-flap up-flap-l" d="M -46 0 L -30 -10 L -50 -22 L -64 -10 Z" />
          <path className="up-flap up-flap-r" d="M 38 0 L 54 -10 L 72 -2 L 58 10 Z" />
        </g>
      )}
      <polygon ref={tailRef} className="up-tail" />
      <ellipse ref={shadowRef} ry="3" fill="var(--ink)" />
      <g ref={planeRef} className="up-plane-g">
        {/* folded paper plane, nose along +x */}
        <path d="M 18 0 L -14 -11 L -8 0 Z" fill="var(--raised)" stroke="color-mix(in srgb, var(--ink) 45%, transparent)" strokeWidth="0.9" strokeLinejoin="round" />
        <path d="M 18 0 L -8 0 L -12 5 Z" fill="var(--acc)" />
        <path d="M 18 0 L -8 0 L -5 9 Z" fill="color-mix(in srgb, var(--raised) 72%, var(--ink))" stroke="color-mix(in srgb, var(--ink) 45%, transparent)" strokeWidth="0.9" strokeLinejoin="round" />
      </g>
    </svg>
  );
}
