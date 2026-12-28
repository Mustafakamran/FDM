import { useEffect, useMemo, useState } from "react";
import { useTheme } from "../store/theme";
import { stylesIn, stylesReady } from "./styles-ready";

/** A chart's colours: the accent, a calmer second of its hue, a neutral third, and the quiet parts. */
export interface ChartLook {
  dark: boolean;
  main: string;
  /** The main line's own stroke and points, a touch stronger than its fill. */
  edge: string;
  second: string;
  third: string;
  grid: string;
  text: string;
  ink: string;
  font: string;
}

function toHsl(hex: string): [number, number, number] {
  const h = hex.replace("#", "");
  const full = h.length === 3 ? [...h].map((c) => c + c).join("") : h;
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(full.slice(i, i + 2), 16) / 255);
  const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min, l = (max + min) / 2;
  if (!d) return [0, 0, l];
  const s = d / (1 - Math.abs(2 * l - 1));
  const hue = max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [hue / 6, s, l];
}
function fromHsl(h: number, s: number, l: number): string {
  const part = (n: number) => {
    const k = (n + h * 12) % 12;
    return Math.round(255 * (l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(k - 3, 9 - k, 1)))).toString(16).padStart(2, "0");
  };
  return `#${part(0)}${part(8)}${part(4)}`;
}

/** `share` of one hex colour, the rest another. Pure. */
export function mix(a: string, b: string, share: number): string {
  const rgb = (x: string) => { const h = x.slice(1); const f = h.length === 3 ? [...h].map((c) => c + c).join("") : h; return [0, 2, 4].map((i) => parseInt(f.slice(i, i + 2), 16)); };
  const [p, q] = [rgb(a), rgb(b)];
  return `#${p.map((v, i) => Math.round(v * share + q[i] * (1 - share)).toString(16).padStart(2, "0")).join("")}`;
}

/** Pure. `accent` is a hex colour; anything else counts as the plain ink. */
export function chartLook(accent: string, dark: boolean, font = "sans-serif"): ChartLook {
  const ink = dark ? "#f3f3f3" : "#1c1c1c";
  const main = /^#([\da-f]{3}|[\da-f]{6})$/i.test(accent.trim()) ? accent.trim() : ink;
  const [h, s, l] = toHsl(main);
  const mono = s < 0.05;
  return {
    dark, main,
    edge: mono ? main : fromHsl(h, Math.min(1, s * 0.9), dark ? Math.max(0.6, l) : 0.42),
    second: mono ? (dark ? "#8a8a8a" : "#8f8f8f") : fromHsl(h, s * 0.55, dark ? 0.42 : 0.84),
    third: dark ? "#4a4a4a" : "#cccccc",
    grid: dark ? "#303030" : "#dedede",
    text: dark ? "#a1a1a1" : "#6b6b6b",
    ink, font,
  };
}

/** The colours right now; changes with the theme, the accent and high contrast. */
export function useChartLook(): ChartLook {
  const theme = useTheme((s) => s.theme);
  const accent = useTheme((s) => s.accent);
  const contrast = useTheme((s) => s.highContrast);
  // Drawn before the styles were there, there was no accent to read: look again once they are.
  const [styled, setStyled] = useState(stylesIn);
  useEffect(() => {
    if (styled) return;
    let alive = true;
    void stylesReady(60_000).then(() => alive && setStyled(true));
    return () => void (alive = false);
  }, [styled]);
  return useMemo(() => {
    void accent, void contrast, void styled;
    return chartLook(getComputedStyle(document.documentElement).getPropertyValue("--acc"), theme === "dark", getComputedStyle(document.body).fontFamily || undefined);
  }, [theme, accent, contrast, styled]);
}

export const calm = () => !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
