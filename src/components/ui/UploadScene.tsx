import { useEffect, useRef, useState } from "react";
import { FileIcon } from "./FileIcon";

/**
 * The empty-folder upload scene: a paper plane and an open package.
 *
 * - At rest the plane glides a slow, wide figure-eight above the box, banking into its turns and
 *   leaving a short dotted flight path that fades behind it.
 * - While files are dragged over the folder it gets livelier, the flaps open and the box lights up.
 * - On drop (a new `delivery`) the dropped items pop up - as FDM's own file/folder icons - where
 *   they were let go. The plane swoops over, picks them up on its back, flies them to the box and
 *   drops them in (they sink in behind the box's front). Then it circles while they upload.
 * - When the upload is done (`delivery.done`) the box drops away and the plane flies off, then
 *   `onDelivered` fires so the folder can show what arrived.
 *
 * Positions come from live layout every frame; drawn by requestAnimationFrame straight into the
 * SVG (no React render per frame). Reduced motion: still picture, delivery completes instantly.
 */

export type Delivery = {
  id: number;
  names: string[];
  /** Where they were dropped, window coordinates (null = picked with the Upload button). */
  at: { x: number; y: number } | null;
  done: boolean;
};

const DOTS = 28;
const DOT_GAP = 9;
const PLANE_SCALE = 1.5;

type Stage = "fetch" | "carry" | "drop" | "wait" | "out";

export function UploadScene({
  zoneRef,
  anchorRef,
  dragging,
  delivery,
  onDelivered,
}: {
  zoneRef: React.RefObject<HTMLElement | null>;
  anchorRef: React.RefObject<HTMLElement | null>;
  dragging: boolean;
  delivery: Delivery | null;
  onDelivered?: () => void;
}) {
  const svgRef = useRef<SVGSVGElement>(null);
  const boxRef = useRef<SVGGElement>(null);
  const bodyRef = useRef<SVGGElement>(null);
  const glowRef = useRef<SVGCircleElement>(null);
  const planeRef = useRef<SVGGElement>(null);
  const dotsRef = useRef<SVGGElement>(null);
  const shadowRef = useRef<SVGEllipseElement>(null);
  const cargoRef = useRef<SVGGElement>(null);
  const clipRef = useRef<SVGPathElement>(null);
  const live = useRef({ dragging, delivery, onDelivered });
  live.current = { dragging, delivery, onDelivered };

  // The cargo keeps its names for the whole trip.
  const [cargo, setCargo] = useState<string[]>([]);
  useEffect(() => {
    if (delivery?.names.length) setCargo(delivery.names);
  }, [delivery?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    const pos = { x: NaN, y: NaN };
    const vel = { x: 0, y: 0 };
    let angle = -8;
    let bank = 0;
    let flip = 1; // 1 = upright flying right, -1 = mirrored so it stays upright flying left
    let glow = 0;
    const dots: { x: number; y: number; t: number }[] = [];
    let lastDot: { x: number; y: number } | null = null;
    let raf = 0;
    let last = performance.now();
    const t0 = last;

    // Delivery state.
    let dvId = -1;
    let stage: Stage | null = null;
    let stageAt = 0;
    const cg = { x: 0, y: 0, vx: 0, vy: 0, rot: 0, scale: 0, shown: false };
    let popAt = 0;
    let delivered = false;

    const go = (s: Stage, now: number) => {
      stage = s;
      stageAt = now;
    };

    const measure = () => {
      const zone = zoneRef.current;
      const anchor = anchorRef.current;
      if (!zone || !anchor) return null;
      const z = zone.getBoundingClientRect();
      const a = anchor.getBoundingClientRect();
      if (a.width === 0 || z.width === 0) return null;
      return { x: a.left - z.left + a.width / 2, y: a.top - z.top + a.height * 0.55, zl: z.left, zt: z.top, zw: z.width, zh: z.height };
    };

    const restartBounce = () => {
      const body = bodyRef.current;
      if (!body) return;
      body.classList.remove("is-landed");
      void body.getBoundingClientRect();
      body.classList.add("is-landed");
    };

    const draw = (now: number, b: { x: number; y: number }, boxScale: number, boxOpacity: number, planeOpacity: number) => {
      const box = boxRef.current;
      if (box) {
        box.setAttribute("transform", `translate(${b.x.toFixed(1)} ${(b.y + (1 - boxScale) * 30).toFixed(1)}) scale(${boxScale.toFixed(3)})`);
        box.setAttribute("opacity", boxOpacity.toFixed(3));
      }
      glowRef.current?.setAttribute("opacity", (0.35 + 0.65 * glow).toFixed(3));
      const open = stage === "fetch" || stage === "carry" || stage === "drop";
      svgRef.current?.classList.toggle("is-landing", open);
      svgRef.current?.classList.toggle("is-busy", stage === "wait");

      const plane = planeRef.current;
      if (plane) {
        // Roll: never thinner than a third (a sliver reads as a glitch, not a turn).
        const roll = Math.sign(flip || 1) * Math.max(0.34, Math.abs(flip));
        const sy = PLANE_SCALE * roll * (1 - Math.min(0.25, Math.abs(bank) * 0.25));
        plane.setAttribute("transform", `translate(${pos.x.toFixed(1)} ${pos.y.toFixed(1)}) rotate(${angle.toFixed(1)}) scale(${PLANE_SCALE} ${sy.toFixed(3)})`);
        plane.setAttribute("opacity", planeOpacity.toFixed(3));
      }

      // Cargo: the dropped items. Clipped by the box's front while it sinks in.
      const c = cargoRef.current;
      if (c) {
        c.setAttribute("transform", `translate(${cg.x.toFixed(1)} ${cg.y.toFixed(1)}) rotate(${cg.rot.toFixed(1)}) scale(${cg.scale.toFixed(3)})`);
        c.setAttribute("opacity", cg.shown ? "1" : "0");
        if (stage === "drop") {
          clipRef.current?.setAttribute(
            "d",
            `M -9999 -9999 H 9999 V 9999 H -9999 Z M ${b.x - 47} ${b.y} L ${b.x + 38} ${b.y} L ${b.x + 55} ${b.y - 10} L ${b.x + 55} ${b.y + 47} L ${b.x + 38} ${b.y + 60} L ${b.x - 47} ${b.y + 60} Z`,
          );
          c.setAttribute("clip-path", "url(#up-cargo-clip)");
        } else c.removeAttribute("clip-path");
      }

      const life = live.current.dragging ? 0.5 : 0.9;
      const els = dotsRef.current ? (Array.from(dotsRef.current.children) as SVGCircleElement[]) : [];
      for (let i = 0; i < els.length; i++) {
        const d = dots[dots.length - 1 - i];
        const el = els[i];
        const age = d ? (now - d.t) / 1000 / life : 1;
        if (!d || age >= 1) {
          el.setAttribute("opacity", "0");
          continue;
        }
        el.setAttribute("cx", d.x.toFixed(1));
        el.setAttribute("cy", d.y.toFixed(1));
        el.setAttribute("r", (2.2 * (1 - age * 0.7)).toFixed(2));
        el.setAttribute("opacity", ((1 - age) * 0.75 * planeOpacity).toFixed(3));
      }

      const sh = shadowRef.current;
      if (sh) {
        const ground = b.y + 70;
        const h = Math.max(0, ground - pos.y);
        const k = Math.max(0, 1 - h / 220);
        sh.setAttribute("cx", pos.x.toFixed(1));
        sh.setAttribute("cy", ground.toFixed(1));
        sh.setAttribute("rx", (5 + 13 * k).toFixed(1));
        sh.setAttribute("opacity", ((0.04 + 0.14 * k) * planeOpacity).toFixed(3));
      }
    };

    /** Where the cargo rides on the plane's back. */
    const seat = () => {
      const a = (angle * Math.PI) / 180;
      const lx = -2;
      const ly = -14 * Math.sign(flip || 1);
      return { x: pos.x + lx * Math.cos(a) - ly * Math.sin(a), y: pos.y + lx * Math.sin(a) + ly * Math.cos(a) };
    };
    /** The plane's heading, as an upright tilt (-60..60). */
    const upright = () => {
      let t = flip > 0 ? angle : angle - 180;
      while (t > 180) t -= 360;
      while (t < -180) t += 360;
      return Math.max(-60, Math.min(60, t));
    };

    const step = (now: number) => {
      raf = requestAnimationFrame(step);
      const dt = Math.min(0.04, (now - last) / 1000);
      last = now;
      const m = measure();
      if (!m) return;
      const { dragging: drag, delivery: dv } = live.current;

      // A new delivery starts the trip; losing it (failed / left the folder) resets.
      if (dv && dv.id !== dvId) {
        dvId = dv.id;
        delivered = false;
        const at = dv.at ? { x: dv.at.x - m.zl, y: dv.at.y - m.zt } : { x: m.x - 150, y: m.y - 150 };
        cg.x = Math.max(50, Math.min(m.zw - 50, at.x));
        cg.y = Math.max(50, Math.min(m.zh - 50, at.y));
        cg.vx = cg.vy = 0;
        cg.rot = -6;
        cg.scale = 0;
        cg.shown = true;
        popAt = now;
        go("fetch", now);
      } else if (!dv && stage) {
        stage = null;
        cg.shown = false;
        dvId = -1;
      }
      const since = (now - stageAt) / 1000;

      // Where the plane wants to be.
      let tx: number;
      let ty: number;
      let k = 55;
      const loopT = ((now - t0) / 1000) * 0.5;
      if (stage === "fetch") {
        tx = cg.x;
        ty = cg.y + 14;
        k = 120;
      } else if (stage === "carry") {
        tx = m.x - 2;
        ty = m.y - 62;
        k = 70;
      } else if (stage === "out") {
        tx = m.zw + 160;
        ty = m.y - 200;
        k = 26;
      } else if (drag) {
        tx = m.x + Math.sin(loopT * 1.6) * 80;
        ty = m.y - 96 + Math.sin(loopT * 3.2) * 12;
        k = 80;
      } else {
        tx = m.x + Math.sin(loopT) * 120;
        ty = m.y - 104 + Math.sin(2 * loopT) * 20;
      }
      if (Number.isNaN(pos.x)) {
        pos.x = tx;
        pos.y = ty;
      }
      const c = 2 * Math.sqrt(k);
      vel.x += ((tx - pos.x) * k - vel.x * c) * dt;
      vel.y += ((ty - pos.y) * k - vel.y * c) * dt;
      pos.x += vel.x * dt;
      pos.y += vel.y * dt;

      const speed = Math.hypot(vel.x, vel.y);
      if (speed > 8) {
        // Paper planes glide: head where it's going, but never steeper than ~35 degrees, and level
        // out as it slows (no hanging nose-up or diving straight down).
        let target = (Math.atan2(vel.y, vel.x) * 180) / Math.PI;
        const left = Math.abs(target) > 90;
        let pitch = left ? (target > 0 ? 180 - target : -180 - target) : target;
        pitch = Math.max(-35, Math.min(35, pitch)) * Math.min(1, speed / 140);
        target = left ? 180 - pitch : pitch;
        let d = target - angle;
        while (d > 180) d -= 360;
        while (d < -180) d += 360;
        const turn = d * Math.min(1, dt * 8);
        angle += turn;
        bank += (turn / Math.max(dt, 0.001) / 240 - bank) * Math.min(1, dt * 6);
      } else bank *= 0.9;
      // Roll over (rather than fly upside down) when heading left.
      const wantFlip = Math.cos((angle * Math.PI) / 180) >= 0 ? 1 : -1;
      flip += (wantFlip - flip) * Math.min(1, dt * 16);

      // Delivery stages.
      const dist = Math.hypot(pos.x - tx, pos.y - ty);
      if (stage === "fetch") {
        const p = Math.min(1, (now - popAt) / 1000 / 0.35);
        cg.scale = p < 1 ? 1.12 * Math.sin((p * Math.PI) / 2) - 0.12 * p * p : 1; // pop with a little overshoot
        if ((dist < 12 && since > 0.35) || since > 1.8) go("carry", now);
      } else if (stage === "carry") {
        const s = seat();
        const ease = Math.min(1, dt * (since < 0.2 ? 14 : 30)); // settle onto the plane
        cg.x += (s.x - cg.x) * ease;
        cg.y += (s.y - cg.y) * ease;
        cg.rot += (upright() * 0.8 - cg.rot) * Math.min(1, dt * 10);
        cg.scale += (0.78 - cg.scale) * Math.min(1, dt * 6);
        if ((dist < 14 && since > 0.4) || since > 2.4) {
          cg.vx = vel.x * 0.25;
          cg.vy = -60;
          go("drop", now);
        }
      } else if (stage === "drop") {
        cg.vy += 1500 * dt;
        cg.vx += (m.x + 4 - cg.x) * 10 * dt - cg.vx * 4 * dt;
        cg.x += cg.vx * dt;
        cg.y += cg.vy * dt;
        cg.rot += (0 - cg.rot) * Math.min(1, dt * 8);
        cg.scale += (0.55 - cg.scale) * Math.min(1, dt * 8);
        if (cg.y > m.y + 82) {
          cg.shown = false;
          restartBounce();
          go("wait", now);
        }
      } else if (stage === "wait" && dv?.done) go("out", now);

      let boxScale = 1;
      let boxOpacity = 1;
      let planeOpacity = 1;
      if (stage === "out") {
        // Box gives a last hop and drops away; the plane heads off.
        const e = (now - stageAt) / 1000;
        // Little hop, then it tucks away: shrinks and fades together, quickly.
        boxScale = e < 0.16 ? 1 + 0.07 * Math.sin((e / 0.16) * (Math.PI / 2)) : Math.max(0, 1.07 - ((e - 0.16) / 0.34) ** 2 * 1.07);
        boxOpacity = e < 0.3 ? 1 : Math.max(0, 1 - (e - 0.3) / 0.2);
        planeOpacity = Math.max(0, 1 - Math.max(0, e - 0.6) / 0.5);
        if (e > 1.1 && !delivered) {
          delivered = true;
          live.current.onDelivered?.();
        }
      }

      // Dotted path; a big jump starts a fresh one.
      if (!lastDot || Math.hypot(pos.x - lastDot.x, pos.y - lastDot.y) > 80) lastDot = { x: pos.x, y: pos.y };
      else if (Math.hypot(pos.x - lastDot.x, pos.y - lastDot.y) >= DOT_GAP) {
        lastDot = { x: pos.x, y: pos.y };
        const a = (angle * Math.PI) / 180;
        dots.push({ x: pos.x - Math.cos(a) * 14, y: pos.y - Math.sin(a) * 14, t: now });
        if (dots.length > DOTS) dots.shift();
      }

      const near = Math.max(0, 1 - Math.hypot(pos.x - m.x, pos.y - m.y) / 260);
      const want = drag || stage === "carry" || stage === "drop" ? 0.45 + 0.55 * near : stage === "wait" ? 0.35 : 0.15 * near;
      glow += (want - glow) * Math.min(1, dt * 6);

      draw(now, m, boxScale, boxOpacity, planeOpacity);
    };

    if (reduced) {
      const still = () => {
        raf = requestAnimationFrame(still);
        const m = measure();
        if (!m) return;
        pos.x = m.x - 70;
        pos.y = m.y - 100;
        draw(performance.now(), m, 1, 1, 1);
        const dv = live.current.delivery;
        if (dv?.done && dv.id !== dvId) {
          dvId = dv.id;
          live.current.onDelivered?.();
        }
      };
      still();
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

  const shown = cargo.slice(0, 3);
  return (
    <svg ref={svgRef} className={`up-scene ${dragging ? "is-drag" : ""}`} aria-hidden>
      <defs>
        <clipPath id="up-cargo-clip">
          <path ref={clipRef} clipRule="evenodd" />
        </clipPath>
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
          <path className="up-tape" d="M -10 0 L 4 0 L 4 22 L -3 18 L -10 22 Z" fill="var(--acc)" />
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

      {/* what was dropped, as FDM's own icons - rides the plane into the box */}
      <g ref={cargoRef} className="up-cargo" opacity="0">
        <g transform="translate(0 -26)">
          {shown
            .slice()
            .reverse()
            .map((n, i, arr) => {
              const depth = arr.length - 1 - i; // 0 = front
              const dir = isFolderName(n);
              const w = dir ? 34 : (34 * 40) / 48;
              const h = dir ? 34 * 0.84 : 34;
              return (
                <g key={`${n}-${depth}`} transform={`translate(${depth * 4} ${-depth * 3}) rotate(${depth * 7})`}>
                  <rect x="-27" y="-27" width="54" height="54" rx="13" fill="var(--raised)" stroke="var(--edge-strong)" strokeWidth="1" />
                  <g transform={`translate(${(-w / 2).toFixed(1)} ${(-h / 2).toFixed(1)})`}>
                    <FileIcon name={n} isDir={dir} size={34} />
                  </g>
                </g>
              );
            })}
          {cargo.length > 1 && (
            <g transform="translate(27 -27)">
              <circle r="9" fill="var(--acc)" />
              <text y="3.6" textAnchor="middle" className="up-cargo-count">
                {cargo.length}
              </text>
            </g>
          )}
        </g>
      </g>
    </svg>
  );
}

/** The OS only hands over paths; a name without an extension is most likely a folder. */
function isFolderName(name: string) {
  return !/\.[A-Za-z0-9]{1,8}$/.test(name);
}
