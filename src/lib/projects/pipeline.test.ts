import { describe, it, expect } from "vitest";
import {
  projectStage, allSourcesDone, targetDrives, copyDecision, suggestDeletions, canRemoveLocal, newSourceUrls,
  type LedgerEntry, type SourceState,
} from "./pipeline";
import type { ExtDrive } from "../tauri/projects";

const d = (name: string): ExtDrive => ({ name, path: `/Volumes/${name}`, total: 100, free: 50 });
const src = (status: SourceState["status"]): SourceState => ({ url: "u" + status, kind: "other", dir: "/d", status });
const v = () => ({ status: "verified" as const, path: "/x" });
function entry(over: Partial<LedgerEntry> = {}): LedgerEntry {
  return { pageId: "p", client: "c", couple: "n", projectDir: "/d", sources: [], drives: {}, ...over };
}

describe("targetDrives", () => {
  it("splits connected vs missing by trim+lowercase equality", () => {
    const r = targetDrives(["Texas 2TB", "Texas 2 2", "Downloading PC 1"], [d("Texas 2TB"), d("Texas 2 2")]);
    expect(r.connected.map((x) => x.name)).toEqual(["Texas 2TB", "Texas 2 2"]);
    expect(r.missing).toEqual(["Downloading PC 1"]);
  });
  it("never confuses twin drives", () => {
    const r = targetDrives(["Texas 2"], [d("Texas 2TB")]);
    expect(r.connected).toEqual([]);
    expect(r.missing).toEqual(["Texas 2"]);
  });
  it("is case/space tolerant", () => {
    expect(targetDrives([" texas 2tb "], [d("Texas 2TB")]).connected).toHaveLength(1);
  });
});

describe("copyDecision", () => {
  it("need-space when subset exceeds free", () => {
    expect(copyDecision({ kind: "Subset", missingBytes: 50 }, 10)).toEqual({ action: "need-space", needBytes: 50 });
  });
  it("finish when subset fits", () => {
    expect(copyDecision({ kind: "Subset", missingBytes: 5 }, 10).action).toBe("finish");
  });
  it("skip when identical", () => {
    expect(copyDecision({ kind: "Identical" }, 0).action).toBe("skip");
  });
  it("conflict on different", () => {
    expect(copyDecision({ kind: "Different", conflicts: ["a.mov"] }, 1e12).action).toBe("conflict");
  });
  it("missing: copy", () => {
    expect(copyDecision({ kind: "Missing" }, 10).action).toBe("copy");
  });
});

describe("suggestDeletions", () => {
  const base = { confirmed: false };
  it("only success + (strong|confirmed), largest first", () => {
    expect(suggestDeletions(100, [
      { pageId: "a", progress: "delivered", bytes: 500, match: "strong", ...base },
      { pageId: "b", progress: "success", bytes: 60, match: "partial", ...base },
      { pageId: "c", progress: "Success", bytes: 120, match: "strong", ...base },
    ])).toEqual({ pageIds: ["c"], frees: 120 });
  });
  it("accepts confirmed partial matches", () => {
    expect(suggestDeletions(50, [{ pageId: "b", progress: "success", bytes: 60, match: "partial", confirmed: true }]))
      .toEqual({ pageIds: ["b"], frees: 60 });
  });
  it("accumulates until covered", () => {
    expect(suggestDeletions(100, [
      { pageId: "a", progress: "success", bytes: 60, match: "strong", ...base },
      { pageId: "b", progress: "success", bytes: 70, match: "strong", ...base },
    ])).toEqual({ pageIds: ["b", "a"], frees: 130 });
  });
  it("null when it cannot cover", () => {
    expect(suggestDeletions(1000, [{ pageId: "a", progress: "success", bytes: 60, match: "strong", ...base }])).toBeNull();
  });
});

describe("canRemoveLocal", () => {
  it("false while any chosen drive is not verified", () => {
    expect(canRemoveLocal(entry({ chosenDrives: ["Texas 2TB", "Texas 2 2"], drives: { "Texas 2TB": v(), "Texas 2 2": { status: "copying", path: "" } } }))).toBe(false);
  });
  it("true when all chosen verified", () => {
    expect(canRemoveLocal(entry({ chosenDrives: ["A"], drives: { A: v() } }))).toBe(true);
  });
  it("false with no chosen drives", () => {
    expect(canRemoveLocal(entry({ drives: { A: v() } }))).toBe(false);
  });
});

describe("allSourcesDone / projectStage", () => {
  it("allSourcesDone needs at least one source, all done", () => {
    expect(allSourcesDone(entry())).toBe(false);
    expect(allSourcesDone(entry({ sources: [src("done"), src("done")] }))).toBe(true);
    expect(allSourcesDone(entry({ sources: [src("done"), src("queued")] }))).toBe(false);
  });
  it("idle without an entry", () => expect(projectStage(undefined)).toBe("idle"));
  it("downloaded when all done and no drives", () => {
    expect(projectStage(entry({ sources: [src("done")] }))).toBe("downloaded");
  });
  it("downloading when any queued", () => {
    expect(projectStage(entry({ sources: [src("done"), src("queued")] }))).toBe("downloading");
  });
  it("cloud-pending beats downloading", () => {
    expect(projectStage(entry({ sources: [src("cloud-pending"), src("queued")] }))).toBe("cloud-pending");
  });
  it("copying when any drive copying", () => {
    expect(projectStage(entry({ sources: [src("done")], chosenDrives: ["A"], drives: { A: { status: "copying", path: "" } } }))).toBe("copying");
  });
  it("on-drive when every chosen drive verified", () => {
    expect(projectStage(entry({ sources: [src("done")], chosenDrives: ["A", "B"], drives: { A: v(), B: v() } }))).toBe("on-drive");
  });
  it("failed on a failed drive or failed source", () => {
    expect(projectStage(entry({ sources: [src("done")], chosenDrives: ["A"], drives: { A: { status: "failed", path: "", error: "x" } } }))).toBe("failed");
    expect(projectStage(entry({ sources: [src("failed")] }))).toBe("failed");
  });
});

describe("newSourceUrls", () => {
  const e = entry({ sources: [src("done")] });
  it("lists Notion sources the ledger has never started", () => {
    expect(newSourceUrls(["udone", "other"], e)).toEqual(["other"]);
  });
  it("empty without a ledger entry or without ledger sources", () => {
    expect(newSourceUrls(["a"], undefined)).toEqual([]);
    expect(newSourceUrls(["a"], entry())).toEqual([]);
  });
  it("tolerates undefined sources", () => expect(newSourceUrls(undefined, e)).toEqual([]));
});
