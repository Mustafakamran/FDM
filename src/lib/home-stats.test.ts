import { describe, it, expect } from "vitest";
import { dayKey, downloadStreak, heatmap, milestone } from "./home-stats";

const now = new Date(2026, 11, 11, 15, 0); // Fri 11 Dec 2026, local
const at = (d: number, h = 10) => new Date(2026, 11, d, h).getTime();

describe("download streak", () => {
  it("counts consecutive days ending today (or yesterday)", () => {
    expect(downloadStreak([at(11), at(10), at(10, 18), at(9), at(7)].map((t) => ({ at: t })), now)).toBe(3);
    expect(downloadStreak([at(10), at(9)].map((t) => ({ at: t })), now)).toBe(2); // today not started yet
    expect(downloadStreak([at(8)].map((t) => ({ at: t })), now)).toBe(0);
    expect(downloadStreak([], now)).toBe(0);
  });
});

describe("heat-map", () => {
  it("one cell per day for N weeks, ending this week, with that day's bytes", () => {
    const cells = heatmap([{ at: at(11), size: 500 }, { at: at(11, 12), size: 500 }, { at: at(1), size: 10 }], now, 4);
    expect(cells).toHaveLength(4 * 7);
    const today = cells.find((c) => c.key === dayKey(now.getTime()))!;
    expect(today.bytes).toBe(1000);
    expect(today.level).toBe(4); // the busiest day
    expect(cells.find((c) => c.key === dayKey(at(1)))!.level).toBe(1);
    expect(cells.filter((c) => c.future).length).toBe(1); // Saturday 12th
  });
});

describe("milestones", () => {
  it("names the badge reached, the next one, and progress to it", () => {
    const m = milestone(414 * 1e9);
    expect(m.reached?.label).toBe("100 GB");
    expect(m.next?.label).toBe("500 GB");
    expect(m.progress).toBeCloseTo(0.785, 2);
    expect(milestone(0).reached).toBeNull();
    expect(milestone(2e15).next).toBeNull();
  });
});
