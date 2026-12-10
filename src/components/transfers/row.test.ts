import { describe, it, expect } from "vitest";
import { queueForTab, carrySelection } from "./row";

const q = (id: string, blocked = false) => ({ id, blocked, paused: blocked }) as never;

describe("queueForTab", () => {
  const queue = [q("a"), q("b", true), q("c")];
  it("Failed lists downloads that need attention (retries used up)", () => {
    expect(queueForTab(queue, "failed").map((x: { id: string }) => x.id)).toEqual(["b"]);
  });
  it("Downloading leaves them out", () => {
    expect(queueForTab(queue, "downloading").map((x: { id: string }) => x.id)).toEqual(["a", "c"]);
  });
  it("All shows every queued download once; other tabs none", () => {
    expect(queueForTab(queue, "all")).toHaveLength(3);
    expect(queueForTab(queue, "completed")).toEqual([]);
    expect(queueForTab(queue, "uploading")).toEqual([]);
  });
});

describe("carrySelection", () => {
  const row = (id: string, name: string, extra: Record<string, unknown> = {}) => ({ id, name, accountId: "a", dest: "/d", ...extra }) as never;

  it("keeps a selected download selected when it finishes and becomes a history row", () => {
    const before = [row("j7", "clip.mov"), row("j8", "b.mov")];
    const after = [row("h99", "clip.mov"), row("j8", "b.mov")];
    expect([...carrySelection(new Set(["j7"]), before, after)]).toEqual(["h99"]);
  });

  it("follows a queued item when it starts downloading", () => {
    expect([...carrySelection(new Set(["q1"]), [row("q1", "a.mov")], [row("j3", "a.mov")])]).toEqual(["j3"]);
  });

  it("drops rows that are really gone, and never mixes an upload with a download of the same name", () => {
    expect([...carrySelection(new Set(["j1"]), [row("j1", "x.mov")], [])]).toEqual([]);
    expect([...carrySelection(new Set(["j1"]), [row("j1", "x.mov")], [row("uh2", "x.mov", { upload: true })])]).toEqual([]);
  });

  it("returns the same set when nothing changed", () => {
    const sel = new Set(["j8"]);
    const rows = [row("j8", "b.mov")];
    expect(carrySelection(sel, rows, rows)).toBe(sel);
  });
});
