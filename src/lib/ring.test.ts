import { describe, it, expect } from "vitest";
import { placeTip } from "./ring";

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
