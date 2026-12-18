import { describe, it, expect } from "vitest";
import { findPeople, mentionAt, toParts } from "./mentions";

const P = [{ id: "1", name: "Maren Holt" }, { id: "2", name: "Tobin Ray" }, { id: "3", name: "Tobin Ray81" }, { id: "4", name: "Holly Marsh" }];

describe("tagging people in a comment", () => {
  it("notices the name being typed, not an email or a finished sentence", () => {
    expect(mentionAt("hi @ma", 6)).toEqual({ from: 3, query: "ma" });
    expect(mentionAt("@", 1)).toEqual({ from: 0, query: "" });
    expect(mentionAt("@maren ho", 9)).toEqual({ from: 0, query: "maren ho" });
    expect(mentionAt("me@site", 7)).toBeNull();
    expect(mentionAt("@Maren Holt please look", 23)).toBeNull();
  });

  it("finds people by any word of their name", () => {
    expect(findPeople(P, "ho").map((p) => p.name)).toEqual(["Holly Marsh", "Maren Holt"]);
    expect(findPeople(P, "xyz")).toEqual([]);
  });

  it("turns picked names into mentions and leaves the rest as typed", () => {
    expect(toParts(" @Tobin Ray81 see @Tobin Ray, thanks\n@Maren Holt ", [P[1], P[2]])).toEqual([{ user: "3" }, { text: " see " }, { user: "2" }, { text: ", thanks\n@Maren Holt" }]);
    expect(toParts("@Tobin Raymond", [P[1]])).toEqual([{ text: "@Tobin Raymond" }]);
    expect(toParts("   ", P)).toEqual([]);
  });
});
