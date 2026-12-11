import { describe, it, expect } from "vitest";
import { placeTip, ringSegments } from "./ring";

describe("ringSegments", () => {
  it("splits the ring by share of total capacity, in order, with small gaps", () => {
    const s = ringSegments([50, 25], 100, 0.01);
    expect(s).toHaveLength(2);
    expect(s[0].start).toBeCloseTo(0);
    expect(s[0].length).toBeCloseTo(0.5 - 0.01);
    expect(s[1].start).toBeCloseTo(0.5);
    expect(s[1].length).toBeCloseTo(0.25 - 0.01);
  });
  it("skips empty drives, never goes past a full ring, and handles no capacity", () => {
    expect(ringSegments([0, 10], 100, 0.01).map((x) => x.index)).toEqual([1]);
    const over = ringSegments([80, 80], 100, 0);
    expect(over[1].start + over[1].length).toBeLessThanOrEqual(1);
    expect(ringSegments([5], 0, 0.01)).toEqual([]);
  });
  it("keeps a tiny drive visible", () => {
    expect(ringSegments([0.0001], 100, 0.01)[0].length).toBeGreaterThan(0);
  });
});

describe("placeTip", () => {
  it("sits below-right of the cursor when there is room", () => {
    expect(placeTip(100, 100, 200, 40, 1000, 800)).toEqual({ left: 112, top: 112 });
  });
  it("flips to the left of the cursor near the right edge", () => {
    expect(placeTip(950, 100, 200, 40, 1000, 800)).toEqual({ left: 738, top: 112 });
  });
  it("flips above the cursor near the bottom edge", () => {
    expect(placeTip(100, 780, 200, 40, 1000, 800)).toEqual({ left: 112, top: 728 });
  });
  it("never leaves the window, even when wider than the space either side", () => {
    expect(placeTip(150, 100, 980, 40, 1000, 800)).toEqual({ left: 8, top: 112 });
  });
});
