import { describe, it, expect } from "vitest";
import { queueForTab, carrySelection, rowFill, panelRowFor, type TransferRow } from "./row";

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

describe("row progress fill", () => {
  const base = { pct: 40 } as TransferRow;
  it("live rows fill to their progress and animate", () => {
    expect(rowFill({ ...base, state: "downloading" })).toEqual({ pct: 40, live: true });
    expect(rowFill({ ...base, state: "uploading" })).toEqual({ pct: 40, live: true });
  });
  it("paused rows keep their fill, still", () => {
    expect(rowFill({ ...base, state: "paused" })).toEqual({ pct: 40, live: false });
  });
  it("no fill for finished, failed, queued, or rows that haven't started", () => {
    expect(rowFill({ ...base, state: "completed" })).toBeNull();
    expect(rowFill({ ...base, state: "failed" })).toBeNull();
    expect(rowFill({ ...base, state: "queued" })).toBeNull();
    expect(rowFill({ ...base, state: "downloading", pct: 0 })).toBeNull();
  });
});

describe("which transfer the details panel shows", () => {
  const r = (id: string, state: TransferRow["state"]) => ({ id, state }) as TransferRow;
  const rows = [r("done", "completed"), r("dl", "downloading"), r("up", "uploading")];
  it("the one you selected", () => {
    expect(panelRowFor(rows, new Set(["up"]))?.id).toBe("up");
  });
  it("nothing (or several) selected: the first transfer that's running", () => {
    expect(panelRowFor(rows, new Set())?.id).toBe("dl");
    expect(panelRowFor(rows, new Set(["done", "up"]))?.id).toBe("dl");
  });
  it("nothing running: the top row; no rows: nothing", () => {
    expect(panelRowFor([r("a", "completed"), r("b", "failed")], new Set())?.id).toBe("a");
    expect(panelRowFor([], new Set())).toBeUndefined();
  });
});
