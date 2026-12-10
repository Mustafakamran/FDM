import { describe, it, expect } from "vitest";
import { dissolveSchedule, dissolveMask, pixelDissolve } from "./pixel-dissolve";

describe("pixel dissolve", () => {
  it("every block gets a moment in 0..1 to vanish, the same each time for the same seed", () => {
    const a = dissolveSchedule(20, 4, 7);
    expect(a).toHaveLength(80);
    expect(a.every((v) => v >= 0 && v <= 1)).toBe(true);
    expect(dissolveSchedule(20, 4, 7)).toEqual(a);
  });

  it("sweeps left to right: the left edge breaks up before the right", () => {
    const cols = 30;
    const rows = 6;
    const s = dissolveSchedule(cols, rows, 3);
    const colAvg = (c: number) => Array.from({ length: rows }, (_, r) => s[r * cols + c]).reduce((x, y) => x + y) / rows;
    expect(colAvg(0)).toBeLessThan(colAvg(cols - 1));
  });

  it("mask: whole at the start, empty at the end", () => {
    const s = dissolveSchedule(10, 2, 1);
    const full = dissolveMask(s, 10, 2, 0);
    const none = dissolveMask(s, 10, 2, 1);
    expect(full).toMatch(/^data:image\/svg\+xml,/);
    expect(decodeURIComponent(full)).toContain("<rect");
    expect(decodeURIComponent(none)).not.toContain("<rect");
  });

  it("with reduced motion it finishes right away", async () => {
    const el = document.createElement("div");
    window.matchMedia = ((q: string) => ({ matches: q.includes("reduce") })) as never;
    await expect(pixelDissolve(el)).resolves.toBeUndefined();
  });
});
