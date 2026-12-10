import { describe, it, expect } from "vitest";
import { queueForTab } from "./row";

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
