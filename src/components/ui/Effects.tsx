import { useEffect, useLayoutEffect, useRef, useState } from "react";
import ClickSpark, { type ClickSparkHandle } from "../reactbits/ClickSpark";
import ShinyText from "../reactbits/ShinyText";
import { useTheme } from "../../store/theme";

/** What gets sparks when pressed: primary actions (and anything marked `data-spark`). */
const SPARK_TARGETS = ".btn.primary, .s-upd4-btn, [data-spark]";

export function sparkTarget(el: Element | null): Element | null {
  const t = el?.closest?.(SPARK_TARGETS) ?? null;
  if (!t || t.matches(":disabled, [aria-disabled='true']")) return null;
  return t;
}

/** A theme colour (e.g. "--acc", "--ink") as a real value - canvas-based effects can't read CSS
 *  variables - kept in step with theme / accent / contrast changes. */
export function useCssColor(name: string, fallback = "#ffffff"): string {
  const { theme, accent, highContrast } = useTheme();
  const [color, setColor] = useState(fallback);
  useLayoutEffect(() => {
    setColor(getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback);
  }, [name, fallback, theme, accent, highContrast]);
  return color;
}

export const useAccentColor = () => useCssColor("--acc");

/** React Bits ShinyText in theme colours: the text in `--ink` with an accent sheen sweeping across. */
export function Shiny({ children, speed = 2.6, className }: { children: string; speed?: number; className?: string }) {
  const ink = useCssColor("--ink", "#1c1c1c");
  const acc = useCssColor("--acc");
  return (
    <ShinyText text={children} color={ink} shineColor={acc} speed={speed} delay={1.2} shineWidth={34} className={className} />
  );
}

/**
 * React Bits ClickSpark, app-wide but only where it means something: one click-through layer over
 * the whole window that bursts accent sparks when you press a primary button.
 */
export function ClickSparks() {
  const ref = useRef<ClickSparkHandle>(null);
  const color = useAccentColor();
  useEffect(() => {
    const on = (e: PointerEvent) => {
      if (e.button !== 0 || !sparkTarget(e.target as Element)) return;
      ref.current?.spark(e.clientX, e.clientY);
    };
    document.addEventListener("pointerdown", on, true);
    return () => document.removeEventListener("pointerdown", on, true);
  }, []);
  return (
    <ClickSpark
      ref={ref}
      sparkColor={color}
      sparkCount={9}
      sparkRadius={22}
      sparkSize={8}
      duration={420}
      easing="ease-out"
      glow={0.6}
      style={{ position: "fixed", inset: 0, width: "100vw", height: "100vh", pointerEvents: "none", zIndex: 2147483000 }}
    />
  );
}
