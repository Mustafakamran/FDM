import { describe, it, expect } from "vitest";
import { typeAheadMatch, findMatches, nextBuffer } from "./type-ahead";

const names = ["Ayla", "Alessandra Kellan", "Alder Media", "Mirela & Bram", "Mayla & Kiran", "Émile", "sunset.mp4", "Studio"];

describe("type to jump", () => {
  it("jumps to the first name starting with what was typed", () => {
    expect(typeAheadMatch(names, "m", -1)).toBe(3);
    expect(typeAheadMatch(names, "may", -1)).toBe(4);
    expect(typeAheadMatch(names, "ST", -1)).toBe(7);
  });
  it("pressing the same letter again cycles through the matches", () => {
    expect(typeAheadMatch(names, "a", -1)).toBe(0);
    expect(typeAheadMatch(names, "aa", 0)).toBe(1);
    expect(typeAheadMatch(names, "aaa", 1)).toBe(2);
    expect(typeAheadMatch(names, "aaaa", 2)).toBe(0); // wraps
  });
  it("ignores accents and case; nothing found is -1", () => {
    expect(typeAheadMatch(names, "emi", -1)).toBe(5);
    expect(typeAheadMatch(names, "zz", -1)).toBe(-1);
  });
  it("the typed buffer resets after a pause", () => {
    expect(nextBuffer("ma", 1000, "y", 1300)).toBe("may");
    expect(nextBuffer("ma", 1000, "s", 2500)).toBe("s");
  });
});

describe("find in folder", () => {
  it("finds every name containing the text, in list order", () => {
    expect(findMatches(names, "an")).toEqual([1, 4]);
    expect(findMatches(names, "MEDIA")).toEqual([2]);
    expect(findMatches(names, "  ")).toEqual([]);
  });
});
