/**
 * Split a ring into one arc per value, each its share of `total` (fractions of a full turn,
 * starting at 0). `gap` is trimmed from each arc so neighbours don't touch; tiny values keep a
 * visible sliver. `index` points back to the value.
 */
export function ringSegments(values: number[], total: number, gap: number): { index: number; start: number; length: number }[] {
  if (!(total > 0)) return [];
  const out: { index: number; start: number; length: number }[] = [];
  let at = 0;
  values.forEach((v, index) => {
    if (!(v > 0) || at >= 1) return;
    const share = Math.min(v / total, 1 - at);
    const length = Math.max(0.004, share - gap);
    out.push({ index, start: at, length: Math.min(length, 1 - at) });
    at += share;
  });
  return out;
}

/** Where to put a cursor tooltip (w×h) so it stays inside a vw×vh window:
 *  below-right of the cursor, flipped left/up when it would run off an edge. */
export function placeTip(
  x: number,
  y: number,
  w: number,
  h: number,
  vw: number,
  vh: number,
  gap = 12,
  margin = 8,
): { left: number; top: number } {
  let left = x + gap + w > vw - margin ? x - gap - w : x + gap;
  let top = y + gap + h > vh - margin ? y - gap - h : y + gap;
  left = Math.max(margin, Math.min(left, vw - margin - w));
  top = Math.max(margin, Math.min(top, vh - margin - h));
  return { left, top };
}
