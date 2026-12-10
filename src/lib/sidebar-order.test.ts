import { describe, it, expect } from "vitest";
import { DEFAULT_SIDEBAR_ORDER, normalizeOrder, moveItem, dropIndex } from "./sidebar-order";

describe("sidebar order", () => {
  it("keeps the saved order, drops unknown items and adds new ones at the end", () => {
    expect(normalizeOrder(["transfers", "files", "gone"], ["files", "recent", "transfers"])).toEqual(["transfers", "files", "recent"]);
    expect(normalizeOrder(undefined, [...DEFAULT_SIDEBAR_ORDER])).toEqual(DEFAULT_SIDEBAR_ORDER);
  });

  it("moves an item to a new place", () => {
    expect(moveItem(["a", "b", "c", "d"], 0, 2)).toEqual(["b", "c", "a", "d"]);
    expect(moveItem(["a", "b", "c", "d"], 3, 0)).toEqual(["d", "a", "b", "c"]);
    expect(moveItem(["a", "b"], 1, 1)).toEqual(["a", "b"]);
  });

  it("works out where a dragged item lands from the pointer and the items' middles", () => {
    const mids = [10, 50, 90, 130];
    expect(dropIndex(mids, 0, 5)).toBe(0);
    expect(dropIndex(mids, 0, 60)).toBe(1);
    expect(dropIndex(mids, 0, 200)).toBe(3);
    expect(dropIndex(mids, 3, 40)).toBe(1);
  });
});
