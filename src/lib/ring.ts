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
