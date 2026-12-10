import { useLayoutEffect, useState } from "react";
import ShinyText from "../reactbits/ShinyText";
import { useTheme } from "../../store/theme";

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
