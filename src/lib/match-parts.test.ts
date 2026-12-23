import { describe, it, expect } from "vitest";
import { matchParts, parentOf } from "./match-parts";

const marked = (name: string, q: string) => matchParts(name, q).map((p) => (p.hit ? `[${p.text}]` : p.text)).join("");

describe("what matched in a name", () => {
  it("marks all of it when it's there in one piece", () => {
    expect(marked("Vada & Corin wedding", "corin wed")).toBe("Vada & [Corin wed]ding");
  });
  it("marks each word otherwise, whatever their order", () => {
    expect(marked("Vada & Corin wedding", "wedding vada")).toBe("[Vada] & Corin [wedding]");
  });
  it("finds letters with accents typed without them", () => {
    expect(marked("Zoë & Kai 🎬 film", "zoe film")).toBe("[Zoë] & Kai 🎬 [film]");
  });
  it("leaves a name that only its folder matched", () => {
    expect(marked("C0001.MP4", "vada")).toBe("C0001.MP4");
  });
  it("overlapping words don't repeat letters", () => {
    expect(marked("Ceremony", "remony cere")).toBe("[Cere][mony]");
  });
});

it("says which folder something is in, and nothing at the top", () => {
  expect(parentOf("Clients/Vada & Corin/Day 1/A.mp4")).toBe("Vada & Corin / Day 1");
  expect(parentOf("A.mp4")).toBe("");
});
