import { describe, it, expect } from "vitest";
import { ringSegments } from "./ring";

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
