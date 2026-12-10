import { describe, it, expect } from "vitest";
import { BUSY_PHRASES, phrasesFor, nextPhraseIndex } from "./busy-phrases";

describe("busy phrases", () => {
  it("every kind of work has a few lines, each a short '…' phrase", () => {
    for (const [, list] of Object.entries(BUSY_PHRASES)) {
      expect(list.length).toBeGreaterThanOrEqual(3);
      for (const p of list) {
        expect(p.endsWith("…")).toBe(true);
        expect(p.length).toBeLessThanOrEqual(32);
      }
    }
  });

  it("lines fit what's happening, with a fallback", () => {
    expect(phrasesFor("new-folder")).toContain("Building a nest…");
    expect(phrasesFor("nope" as never)).toEqual(BUSY_PHRASES.working);
  });

  it("moves on to a different line each time", () => {
    for (let i = 0; i < 20; i++) {
      const next = nextPhraseIndex(2, 5, Math.random);
      expect(next).not.toBe(2);
      expect(next).toBeGreaterThanOrEqual(0);
      expect(next).toBeLessThan(5);
    }
    expect(nextPhraseIndex(0, 1, Math.random)).toBe(0);
  });
});
