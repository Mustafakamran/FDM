/** The selection rectangle's own corner rounding. */
export const MARQUEE_RADIUS = 6;

/**
 * Corner radii (top-left, top-right, bottom-right, bottom-left) for the drag-select rectangle inside
 * a rounded card. Each corner is softly rounded; as it nears one of the card's own corners it eases
 * into the card's rounding, so it meets the curve instead of poking past it. Never more than half
 * the box. Pure.
 */
export function marqueeRadii(
  m: { x0: number; y0: number; x1: number; y1: number },
  card?: { l: number; t: number; r: number; b: number; radius: number },
): [number, number, number, number] {
  const cap = Math.max(0, Math.min(m.x1 - m.x0, m.y1 - m.y0) / 2);
  const ease = (x: number, y: number, cx: number, cy: number) => {
    if (!card || card.radius <= MARQUEE_RADIUS) return MARQUEE_RADIUS;
    const zone = card.radius * 2;
    const d = Math.max(Math.abs(x - cx), Math.abs(y - cy));
    const t = Math.min(1, Math.max(0, 1 - d / zone));
    const smooth = t * t * (3 - 2 * t);
    return MARQUEE_RADIUS + (card.radius - MARQUEE_RADIUS) * smooth;
  };
  const c = card ?? { l: 0, t: 0, r: 0, b: 0, radius: 0 };
  return [
    ease(m.x0, m.y0, c.l, c.t),
    ease(m.x1, m.y0, c.r, c.t),
    ease(m.x1, m.y1, c.r, c.b),
    ease(m.x0, m.y1, c.l, c.b),
  ].map((r) => Math.min(r, cap)) as [number, number, number, number];
}
