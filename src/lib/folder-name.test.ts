import { describe, it, expect } from "vitest";
import { nameClash } from "./folder-name";

const items = [
  { Name: "Raw", IsDir: true },
  { Name: "notes.txt", IsDir: false },
];

describe("new folder name check", () => {
  it("flags a name already used here, ignoring case and spaces around it", () => {
    expect(nameClash(items, "raw")).toBe("A folder named “Raw” is already here");
    expect(nameClash(items, "  Raw ")).toBe("A folder named “Raw” is already here");
    expect(nameClash(items, "NOTES.txt")).toBe("A file named “notes.txt” is already here");
  });
  it("is fine for new names, and stays quiet while empty", () => {
    expect(nameClash(items, "Selects")).toBeNull();
    expect(nameClash(items, "   ")).toBeNull();
  });
  it("catches characters folders can't have", () => {
    expect(nameClash(items, "a/b")).toBe("Names can't contain “/”");
  });
});
