import { useEffect, useRef, useState } from "react";
import { calm } from "./chart-look";

/** Counts to `value`: from nothing when it appears, from where it was after that. */
export function useAnimated(value: number, ms = 900): number {
  const [v, setV] = useState(() => (calm() ? value : 0));
  const from = useRef(v);
  useEffect(() => {
    if (calm()) return setV((from.current = value));
    const a = from.current;
    if (a === value) return;
    let raf = 0;
    const start = performance.now();
    const step = (now: number) => {
      const t = Math.min(1, Math.max(0, (now - start) / ms));
      from.current = t < 1 ? a + (value - a) * (1 - (1 - t) ** 3) : value;
      setV(from.current);
      if (t < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [value, ms]);
  return v;
}
