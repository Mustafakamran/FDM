import { useEffect, useId, useRef } from "react";

const DUR = 520;
/** cubic-bezier(0.65, 0, 0.35, 1) - symmetric ease-in-out for the morph. */
function easeInOut(t: number): number {
  const x1 = 0.65, y1 = 0, x2 = 0.35, y2 = 1;
  const bx = (u: number) => 3 * u * (1 - u) ** 2 * x1 + 3 * u * u * (1 - u) * x2 + u ** 3;
  const by = (u: number) => 3 * u * (1 - u) ** 2 * y1 + 3 * u * u * (1 - u) * y2 + u ** 3;
  let lo = 0, hi = 1, u = t;
  for (let i = 0; i < 18; i++) {
    u = (lo + hi) / 2;
    if (bx(u) < t) lo = u;
    else hi = u;
  }
  return by(u);
}
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

/**
 * Sun ⇄ moon morph in our outline style (2px stroke). Sun: small ring + 8
 * rays. Moon: the ring grows while the rays pull in and fade, and a "bite"
 * circle slides over it - its edge drawn as the crescent's inner curve.
 * `moon` = show the moon. Animated per frame (rAF) so it's identical in
 * WebView2 and WKWebView (SVG geometry transitions differ between them).
 */
export function ThemeMorphIcon({ moon, size = 18 }: { moon: boolean; size?: number }) {
  const id = useId().replace(/:/g, "");
  const ring = useRef<SVGCircleElement>(null);
  const biteMask = useRef<SVGCircleElement>(null);
  const biteEdge = useRef<SVGCircleElement>(null);
  const clip = useRef<SVGCircleElement>(null);
  const rays = useRef<SVGGElement>(null);
  const t = useRef(moon ? 1 : 0);
  const raf = useRef(0);

  const paint = (k: number) => {
    const R = lerp(4.6, 8, k);
    const bx = lerp(27, 17.2, k);
    const by = lerp(-3, 6.8, k);
    const br = 6.2;
    ring.current?.setAttribute("r", String(R));
    clip.current?.setAttribute("r", String(R));
    for (const el of [biteMask.current, biteEdge.current]) {
      el?.setAttribute("cx", String(bx));
      el?.setAttribute("cy", String(by));
      el?.setAttribute("r", String(br));
    }
    const g = rays.current;
    if (g) {
      g.setAttribute("transform", `rotate(${k * 90} 12 12) translate(12 12) scale(${lerp(1, 0.55, k)}) translate(-12 -12)`);
      g.setAttribute("opacity", String(Math.max(0, 1 - k * 1.8)));
    }
  };

  useEffect(() => {
    paint(t.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const from = t.current;
    const to = moon ? 1 : 0;
    if (from === to) return;
    cancelAnimationFrame(raf.current);
    const t0 = performance.now();
    const span = Math.abs(to - from);
    const step = (now: number) => {
      const p = Math.min(1, (now - t0) / (DUR * span));
      t.current = from + (to - from) * easeInOut(p);
      paint(t.current);
      if (p < 1) raf.current = requestAnimationFrame(step);
    };
    raf.current = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [moon]);

  return (
    <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" aria-hidden>
      <defs>
        <mask id={`m${id}`} maskUnits="userSpaceOnUse" x="0" y="0" width="24" height="24">
          <rect width="24" height="24" fill="white" />
          <circle ref={biteMask} fill="black" stroke="none" />
        </mask>
        <clipPath id={`c${id}`}>
          <circle ref={clip} cx="12" cy="12" />
        </clipPath>
      </defs>
      <g ref={rays}>
        {Array.from({ length: 8 }, (_, i) => {
          const a = (i * Math.PI) / 4;
          return <line key={i} x1={12 + 7.7 * Math.cos(a)} y1={12 + 7.7 * Math.sin(a)} x2={12 + 9.9 * Math.cos(a)} y2={12 + 9.9 * Math.sin(a)} />;
        })}
      </g>
      <circle ref={ring} cx="12" cy="12" mask={`url(#m${id})`} />
      <circle ref={biteEdge} clipPath={`url(#c${id})`} />
    </svg>
  );
}
