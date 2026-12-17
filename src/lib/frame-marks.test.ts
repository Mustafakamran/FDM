import { describe, expect, it, vi } from "vitest";
import { containRect, isTinyMark, markPath, onFrame, paintMarks, toFrame, type Mark } from "./frame-marks";

const rect: Mark = { kind: "rect", color: "#f00", points: [[0.25, 0.5], [0.75, 0.25]] };

describe("marks on a video frame", () => {
  it("finds where the picture sits inside the player (black bars excluded)", () => {
    const wide = containRect(1000, 1000, 1920, 1080);
    expect([wide.x, wide.y, wide.w, wide.h].map((v) => Math.abs(Math.round(v * 100) / 100))).toEqual([0, 218.75, 1000, 562.5]);
    const tall = containRect(1000, 500, 1080, 1920);
    expect(tall.x).toBeCloseTo(359.375);
    expect(tall.w).toBeCloseTo(281.25);
    expect(tall.h).toBeCloseTo(500);
    expect(containRect(1000, 500, 0, 0)).toEqual({ x: 0, y: 0, w: 1000, h: 500 });
  });

  it("keeps positions relative to the picture, and inside it", () => {
    const r = { x: 100, y: 50, w: 200, h: 100 };
    expect(toFrame(200, 100, r)).toEqual([0.5, 0.5]);
    expect(toFrame(0, 999, r)).toEqual([0, 1]);
  });

  it("draws the same shape at any size", () => {
    expect(markPath(rect, 100, 100)).toBe("M25 25H75V50H25Z");
    expect(markPath(rect, 200, 400)).toBe("M50 100H150V200H50Z");
    expect(markPath({ ...rect, kind: "ellipse" }, 100, 100)).toContain("A25 12.5");
    expect(markPath({ kind: "pen", color: "#f00", points: [[0, 0], [0.5, 0.5], [1, 0]] }, 100, 100)).toMatch(/^M0 0/);
    expect(markPath({ kind: "arrow", color: "#f00", points: [[0, 0.5], [1, 0.5]] }, 100, 100)).toMatch(/^M0 50L100 50M/);
  });

  it("ignores an accidental click", () => {
    expect(isTinyMark({ ...rect, points: [[0.5, 0.5], [0.502, 0.501]] })).toBe(true);
    expect(isTinyMark(rect)).toBe(false);
  });

  it("shows a note's marks only on its own frame", () => {
    expect(onFrame(12, 12.01)).toBe(true);
    expect(onFrame(12, 12.2)).toBe(false);
  });

  it("paints marks onto the captured frame for the PDF", () => {
    vi.stubGlobal("Path2D", class { constructor(public d: string) {} });
    const strokes: unknown[] = [];
    const ctx = { save: vi.fn(), restore: vi.fn(), stroke(p: { d: string }) { strokes.push([this.strokeStyle, p.d]); }, strokeStyle: "", lineWidth: 0, lineCap: "", lineJoin: "" };
    paintMarks(ctx as unknown as CanvasRenderingContext2D, [rect], 100, 100);
    expect(strokes).toContainEqual(["#f00", "M25 25H75V50H25Z"]);
    vi.unstubAllGlobals();
  });
});
