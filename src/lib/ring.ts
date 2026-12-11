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
