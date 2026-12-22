/** The look of FDM's glass (Settings › General): what floats over the page - menus, tooltips, notifications. */
export interface Glass {
  /** How soft what's behind gets, px. */
  blur: number;
  /** How much body the glass has, 0-100: less lets more through. */
  tint: number;
  /** Colours behind, as a percentage of their own strength. */
  colour: number;
  /** The light on its edge, 0-100. */
  edge: number;
  /** How thick it looks, 0-100: shade and glow just inside the edge. */
  depth: number;
  /** Tinted with the accent colour. */
  accent: boolean;
}
export type Material = "clear" | "regular" | "frosted" | "tinted";

export const MATERIALS: Record<Material, Glass> = {
  clear: { blur: 4, tint: 20, colour: 180, edge: 45, depth: 45, accent: false },
  regular: { blur: 5, tint: 60, colour: 140, edge: 35, depth: 35, accent: false },
  frosted: { blur: 24, tint: 60, colour: 150, edge: 20, depth: 10, accent: false },
  tinted: { blur: 12, tint: 46, colour: 190, edge: 35, depth: 30, accent: true },
};
export const GLASS_RANGE = {
  blur: [0, 40], tint: [0, 100], colour: [100, 300], edge: [0, 100], depth: [0, 100],
} as const;

/** Saved or typed values, kept within what each control allows. */
export function cleanGlass(g: Partial<Glass> | undefined): Glass {
  const base = MATERIALS.regular;
  const out = { ...base, accent: !!g?.accent };
  for (const k of Object.keys(GLASS_RANGE) as Array<keyof typeof GLASS_RANGE>) {
    const v = g?.[k];
    const [min, max] = GLASS_RANGE[k];
    out[k] = typeof v === "number" && Number.isFinite(v) ? Math.max(min, Math.min(max, Math.round(v))) : base[k];
  }
  return out;
}

/** Regular as it was up to December 2026. */
const OLD_REGULAR: Glass = { blur: 10, tint: 42, colour: 190, edge: 35, depth: 30, accent: false };
/** What was saved: someone who had Regular (every saved setting has it, touched or not) gets today's. */
export function savedGlass(g: Partial<Glass> | undefined): Glass {
  const out = cleanGlass(g);
  return (Object.keys(OLD_REGULAR) as Array<keyof Glass>).every((k) => out[k] === OLD_REGULAR[k]) ? MATERIALS.regular : out;
}

/** Which ready-made glass this is, if it's one. */
export const materialOf = (g: Glass): Material | null =>
  (Object.keys(MATERIALS) as Material[]).find((m) => (Object.keys(g) as Array<keyof Glass>).every((k) => MATERIALS[m][k] === g[k])) ?? null;

/** The CSS variables index.css draws it from. */
export const glassVars = (g: Glass): Record<string, string> => ({
  "--g-blur": `${g.blur}px`,
  "--g-tint": String(g.tint / 100),
  "--g-colour": String(g.colour / 100),
  "--g-edge": String(g.edge / 100),
  "--g-depth": String(g.depth / 100),
  "--g-accent": g.accent ? "30%" : "0%",
});
