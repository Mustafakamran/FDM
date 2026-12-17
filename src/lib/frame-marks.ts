/**
 * Marks drawn on a video frame: boxes, circles, arrows and free drawing. Points are 0-1 across the
 * picture itself (black bars excluded), so a mark lands on the same spot at any window size, in
 * full screen and on the frame in the PDF.
 */
export type Point = [number, number];
export type MarkKind = "rect" | "ellipse" | "arrow" | "pen";
export interface Mark {
  kind: MarkKind;
  color: string;
  /** Two corners (or ends) for a box, circle or arrow; the whole line for free drawing. */
  points: Point[];
}
export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Where a `vw` x `vh` picture sits in a `bw` x `bh` player (object-fit: contain). */
export function containRect(bw: number, bh: number, vw: number, vh: number): Box {
  if (!vw || !vh) return { x: 0, y: 0, w: bw, h: bh };
  const s = Math.min(bw / vw, bh / vh);
  const w = vw * s;
  const h = vh * s;
  return { x: (bw - w) / 2, y: (bh - h) / 2, w, h };
}

const clamp = (n: number) => Math.max(0, Math.min(1, n));
/** A position in the player -> a point on the picture. */
export function toFrame(x: number, y: number, r: Box): Point {
  return [clamp((x - r.x) / (r.w || 1)), clamp((y - r.y) / (r.h || 1))];
}

const n = (v: number) => String(Math.round(v * 100) / 100);

/** The mark as an SVG path on a `w` x `h` picture (the player and the PDF draw the same one). */
export function markPath(m: Mark, w: number, h: number): string {
  const p = m.points.map(([x, y]): Point => [x * w, y * h]);
  if (!p.length) return "";
  const [ax, ay] = p[0];
  const [bx, by] = p[p.length - 1];
  if (m.kind === "rect") return `M${n(Math.min(ax, bx))} ${n(Math.min(ay, by))}H${n(Math.max(ax, bx))}V${n(Math.max(ay, by))}H${n(Math.min(ax, bx))}Z`;
  if (m.kind === "ellipse") {
    const rx = n(Math.abs(bx - ax) / 2);
    const ry = n(Math.abs(by - ay) / 2);
    const l = n(Math.min(ax, bx));
    const r = n(Math.max(ax, bx));
    const cy = n((ay + by) / 2);
    return `M${l} ${cy}A${rx} ${ry} 0 1 1 ${r} ${cy}A${rx} ${ry} 0 1 1 ${l} ${cy}Z`;
  }
  if (m.kind === "arrow") {
    const a = Math.atan2(by - ay, bx - ax);
    const len = Math.min(Math.hypot(bx - ax, by - ay) * 0.4, Math.max(10, h * 0.045));
    const tip = (d: number) => `${n(bx - len * Math.cos(a + d))} ${n(by - len * Math.sin(a + d))}`;
    return `M${n(ax)} ${n(ay)}L${n(bx)} ${n(by)}M${tip(0.5)}L${n(bx)} ${n(by)}L${tip(-0.5)}`;
  }
  // Free drawing: curve through the midpoints, so a quick hand doesn't look like a polygon.
  let d = `M${n(ax)} ${n(ay)}`;
  for (let i = 1; i < p.length - 1; i++) d += `Q${n(p[i][0])} ${n(p[i][1])} ${n((p[i][0] + p[i + 1][0]) / 2)} ${n((p[i][1] + p[i + 1][1]) / 2)}`;
  return `${d}L${n(bx)} ${n(by)}`;
}

/** Line thickness for a picture `h` tall. */
export const markWidth = (h: number) => Math.max(3, h * 0.009);

/** Too small to be meant: a click, not a drag. */
export function isTinyMark(m: Mark): boolean {
  const xs = m.points.map((p) => p[0]);
  const ys = m.points.map((p) => p[1]);
  return Math.max(...xs) - Math.min(...xs) < 0.008 && Math.max(...ys) - Math.min(...ys) < 0.008;
}

/** The playhead is on the frame a note was written on. */
export const onFrame = (noteTime: number, now: number) => Math.abs(noteTime - now) < 0.05;

/** Draw marks on a captured frame. A thin dark edge keeps them readable on bright footage. */
export function paintMarks(ctx: CanvasRenderingContext2D, marks: Mark[], w: number, h: number) {
  ctx.save();
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  for (const m of marks) {
    const path = new Path2D(markPath(m, w, h));
    ctx.strokeStyle = "rgba(0,0,0,0.45)";
    ctx.lineWidth = markWidth(h) + 2;
    ctx.stroke(path);
    ctx.strokeStyle = m.color;
    ctx.lineWidth = markWidth(h);
    ctx.stroke(path);
  }
  ctx.restore();
}
