import { beforeEach, describe, expect, it } from "vitest";
import { loadSpot, nearestSpot, saveSpot, spotRect, type DockArea } from "./dock-spots";

// A 1400x900 window, content from x=260 (after the sidebar) to the window's padding.
const area: DockArea = { left: 260, right: 1384, top: 58, bottom: 884 };
const pill = { w: 120, h: 34 };

describe("dock spots", () => {
  it("sit inside the content area: after the sidebar, centred on it, and at its right edge", () => {
    expect(spotRect("bottom-left", area, pill)).toEqual({ left: 264, top: 846 });
    expect(spotRect("bottom-center", area, pill)).toEqual({ left: 762, top: 846 });
    expect(spotRect("bottom-right", area, pill)).toEqual({ left: 1260, top: 846 });
    expect(spotRect("middle-right", area, pill)).toEqual({ left: 1260, top: 454 });
  });

  it("a drop goes to the closest one", () => {
    expect(nearestSpot({ left: 300, top: 700 }, area, pill)).toBe("bottom-left");
    expect(nearestSpot({ left: 700, top: 300 }, area, pill)).toBe("bottom-center");
    expect(nearestSpot({ left: 1200, top: 800 }, area, pill)).toBe("bottom-right");
    expect(nearestSpot({ left: 1250, top: 60 }, area, pill)).toBe("middle-right");
    for (const s of ["bottom-left", "bottom-center", "bottom-right", "middle-right"] as const) {
      expect(nearestSpot(spotRect(s, area, pill), area, pill)).toBe(s);
    }
  });
});

describe("the remembered spot", () => {
  beforeEach(() => localStorage.clear());
  it("starts bottom-right, then keeps the last one", () => {
    expect(loadSpot()).toBe("bottom-right");
    saveSpot("middle-right");
    expect(loadSpot()).toBe("middle-right");
  });
  it("ignores a value it doesn't know", () => {
    localStorage.setItem("transfer_dock_v1", "top-left");
    expect(loadSpot()).toBe("bottom-right");
  });
});
