import { describe, expect, it } from "vitest";
import { marqueeRadii, MARQUEE_RADIUS } from "./marquee";

const card = { l: 0, t: 0, r: 1000, b: 800, radius: 18 };

describe("marqueeRadii", () => {
  it("has softly rounded corners away from the card's edges", () => {
    expect(marqueeRadii({ x0: 300, y0: 300, x1: 500, y1: 500 }, card)).toEqual([MARQUEE_RADIUS, MARQUEE_RADIUS, MARQUEE_RADIUS, MARQUEE_RADIUS]);
  });
  it("takes on the card's rounding at a corner that reaches the card's corner", () => {
    const [tl, tr, br, bl] = marqueeRadii({ x0: 600, y0: 500, x1: 1000, y1: 800 }, card);
    expect(br).toBe(18);
    expect([tl, tr, bl]).toEqual([MARQUEE_RADIUS, MARQUEE_RADIUS, MARQUEE_RADIUS]);
  });
  it("rounds gradually as the corner closes in on the card's corner", () => {
    const far = marqueeRadii({ x0: 600, y0: 500, x1: 960, y1: 760 }, card)[2];
    const near = marqueeRadii({ x0: 600, y0: 500, x1: 990, y1: 790 }, card)[2];
    expect(far).toBe(MARQUEE_RADIUS);
    expect(near).toBeGreaterThan(MARQUEE_RADIUS);
    expect(near).toBeLessThan(18);
  });
  it("only rounds as much as the box is big", () => {
    expect(Math.max(...marqueeRadii({ x0: 995, y0: 795, x1: 1000, y1: 800 }, card))).toBeLessThanOrEqual(2.5);
  });
});
