import { describe, it, expect } from "vitest";
import { dissolveSchedule, backdropOf, pixelDissolve } from "./pixel-dissolve";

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

  it("paints over with whatever is behind the element (first non-transparent ancestor)", () => {
    const outer = document.createElement("div");
    outer.style.backgroundColor = "rgb(10, 20, 30)";
    const mid = document.createElement("div");
    const el = document.createElement("div");
    el.style.backgroundColor = "rgb(200, 0, 0)"; // its own (hover/selected) colour goes with it
    outer.append(mid);
    mid.append(el);
    document.body.append(outer);
    expect(backdropOf(el)).toBe("rgb(10, 20, 30)");
    outer.remove();
  });

  it("with reduced motion it finishes right away", async () => {
    const el = document.createElement("div");
    window.matchMedia = ((q: string) => ({ matches: q.includes("reduce") })) as never;
    await expect(pixelDissolve(el)).resolves.toBeUndefined();
  });
});
