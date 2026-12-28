import { useId } from "react";

/**
 * FDM "Sliced cube" glyph: an isometric box with a download arrow cut straight
 * down through its centre edge. Faces are one colour at three strengths (top
 * brightest), and the arrow is a mask cut-out so whatever is behind shows
 * through - works on any surface, any accent. `up`: the arrow the other way, for uploads.
 */
export function CubeGlyph({ size = 24, color = "currentColor", up = false }: { size?: number; color?: string; up?: boolean }) {
  const id = useId().replace(/:/g, "");
  return (
    <svg width={size} height={size} viewBox="10 8 80 84" aria-hidden="true">
      <defs>
        <mask id={`fdm-cut-${id}`} maskUnits="userSpaceOnUse" x="0" y="0" width="100" height="100">
          <rect width="100" height="100" fill="#fff" />
          <path d={up ? "M50 80V25M37 38 50 25 63 38" : "M50 20V76M39 65 50 76 61 65"} fill="none" stroke="#000" strokeWidth={up ? 9.5 : 8} strokeLinecap="round" strokeLinejoin="round" />
        </mask>
      </defs>
      <g fill={color} mask={`url(#fdm-cut-${id})`}>
        <path d="M50 12 83 31 50 50 17 31Z" />
        <path d="M17 31 50 50 50 88 17 69Z" opacity="0.66" />
        <path d="M50 50 83 31 83 69 50 88Z" opacity="0.4" />
      </g>
    </svg>
  );
}

/**
 * FDM brand mark (in-app): the sliced cube in the current accent colour, so it
 * follows the accent preset (the monochrome preset makes it ink-coloured,
 * matching the black-and-white app icon).
 */
export function LogoMark({ size = 32 }: { size?: number; radius?: number }) {
  return (
    <span className="flex shrink-0 items-center justify-center" style={{ width: size, height: size }}>
      <CubeGlyph size={size} color="var(--acc)" />
    </span>
  );
}

/** Mark + "FDM" wordmark. */
export function Logo({ size = 32, wordSize = 16 }: { size?: number; wordSize?: number }) {
  return (
    <span className="flex items-center gap-[11px]">
      <LogoMark size={size} />
      <span style={{ fontSize: wordSize, fontWeight: 700, letterSpacing: "-.02em" }} className="text-[var(--ink)]">
        FDM
      </span>
    </span>
  );
}
