import { describe, it, expect } from "vitest";
import { formatUiBuild } from "./ui-build";

describe("formatUiBuild", () => {
  it("shows the day, month and time the interface was built", () => {
    const sec = new Date(2026, 11, 11, 1, 40).getTime() / 1000;
    expect(formatUiBuild(sec)).toBe("11 Dec 01:40");
  });
  it("is empty without a stamp", () => {
    expect(formatUiBuild(0)).toBe("");
  });
});
