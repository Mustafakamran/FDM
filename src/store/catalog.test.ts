import { expect, it, vi } from "vitest";
vi.mock("@tauri-apps/api/core", () => ({ invoke: () => Promise.resolve(null) }));
import { catalogLine, wholeFraction, type CatalogState } from "./catalog";

const s = (accountId: string, more: Partial<CatalogState> = {}): CatalogState => ({ accountId, state: "live", items: 1000, at: 1000, error: "", ...more });
const line = (...all: CatalogState[]) => catalogLine(Object.fromEntries(all.map((x) => [x.accountId, x])), 1_030_000);

it("says how far the list of the drives is", () => {
  expect(line()).toBe("Starting");
  expect(line(s("a"), s("b"))).toBe("2,000 items on 2 drives, up to date");
  expect(line(s("a", { at: 1030 - 600 }))).toBe("1,000 items on 1 drive, checked 10 minutes ago");
  expect(line(s("a"), s("b", { state: "reading" }))).toBe("1 of 2 drives, 2,000 items");
  expect(line(s("a"), s("b", { state: "waiting", items: 0, error: "x" }))).toBe("1,000 items on 2 drives, 1 drive can't be reached right now");
});

it("counts each drive the same, and a drive by how many items it had last time", () => {
  const all = [s("a"), s("b", { state: "reading", items: 250, of: 500 }), s("c", { state: "reading", items: 9 }), s("d", { state: "reading", items: 700, of: 500 })];
  expect(wholeFraction(Object.fromEntries(all.map((x) => [x.accountId, x])))).toBeCloseTo((1 + 0.5 + 0 + 0.99) / 4);
  expect(wholeFraction({})).toBe(0);
});
