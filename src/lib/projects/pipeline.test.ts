import { describe, it, expect } from "vitest";
import {
  classifyDriveFolders, groupCouples, mergeKnownProjects, projectStage, allSourcesDone, targetDrives, copyDecision, suggestDeletions, canRemoveLocal, newSourceUrls,
  planCopy, SPACE_MARGIN, uncoveredSources, topUpDrives,
  type LedgerEntry, type SourceState,
} from "./pipeline";
import type { ExtDrive, NotionProject } from "../tauri/projects";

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
  const GB = 1024 ** 3;
  it("need-space when subset exceeds free: needBytes is the shortfall incl. the 1 GB margin", () => {
    expect(copyDecision({ kind: "Subset", missingBytes: 50 * GB }, 10 * GB)).toEqual({ action: "need-space", needBytes: 41 * GB });
    expect(SPACE_MARGIN).toBe(GB);
  });
  it("finish when subset fits", () => {
    expect(copyDecision({ kind: "Subset", missingBytes: 5 * GB }, 10 * GB)).toEqual({ action: "finish", needBytes: 5 * GB });
  });
  it("skip when identical", () => {
    expect(copyDecision({ kind: "Identical" }, 0).action).toBe("skip");
  });
  it("conflict on different", () => {
    expect(copyDecision({ kind: "Different", conflicts: ["a.mov"] }, 1e12).action).toBe("conflict");
  });
  it("missing: copy when the source fits", () => {
    expect(copyDecision({ kind: "Missing", srcBytes: 5 * GB }, 10 * GB)).toEqual({ action: "copy", needBytes: 5 * GB });
  });
  it("missing: a 400 GB project never starts on a drive with 150 GB free", () => {
    expect(copyDecision({ kind: "Missing", srcBytes: 400 * GB }, 150 * GB)).toEqual({ action: "need-space", needBytes: 251 * GB });
  });
  it("missing: the margin counts (exactly-full is not enough)", () => {
    expect(copyDecision({ kind: "Missing", srcBytes: 10 * GB }, 10 * GB).action).toBe("need-space");
  });
  it("planCopy sums several source folders; any conflict wins; all identical skips", () => {
    expect(planCopy([{ kind: "Missing", srcBytes: 2 * GB }, { kind: "Subset", missingBytes: 3 * GB }], 10 * GB)).toEqual({ action: "finish", needBytes: 5 * GB });
    expect(planCopy([{ kind: "Missing", srcBytes: 6 * GB }, { kind: "Missing", srcBytes: 6 * GB }], 10 * GB).action).toBe("need-space");
    expect(planCopy([{ kind: "Identical" }, { kind: "Different", conflicts: ["x"] }], 1e15).action).toBe("conflict");
    expect(planCopy([{ kind: "Identical" }, { kind: "Identical" }], 0).action).toBe("skip");
  });
});

describe("top-up coverage (sources added after a drive verified)", () => {
  const s1 = { ...src("done"), url: "s1" };
  const s2 = { ...src("done"), url: "s2" };
  const cov = (urls: string[]) => ({ status: "verified" as const, path: "/x", covered: urls });

  it("a source that finished after the drive verified makes the project downloaded again", () => {
    const e = entry({ sources: [s1, s2], chosenDrives: ["A"], drives: { A: cov(["s1"]) } });
    expect(projectStage(e)).toBe("downloaded");
    expect(uncoveredSources(e, "A").map((s) => s.url)).toEqual(["s2"]);
    expect(topUpDrives(e)).toEqual(["A"]);
    expect(canRemoveLocal(e)).toBe(false);
  });
  it("while the new source downloads the stage is downloading, not on-drive", () => {
    const e = entry({ sources: [s1, { ...s2, status: "queued" }], chosenDrives: ["A"], drives: { A: cov(["s1"]) } });
    expect(projectStage(e)).toBe("downloading");
    expect(uncoveredSources(e, "A")).toEqual([]);
  });
  it("on-drive again once every chosen drive covers every source", () => {
    const e = entry({ sources: [s1, s2], chosenDrives: ["A"], drives: { A: cov(["s1", "s2"]) } });
    expect(projectStage(e)).toBe("on-drive");
    expect(topUpDrives(e)).toEqual([]);
    expect(canRemoveLocal(e)).toBe(true);
  });
  it("older ledgers without `covered` count as covering everything", () => {
    const e = entry({ sources: [s1, s2], chosenDrives: ["A"], drives: { A: v() } });
    expect(projectStage(e)).toBe("on-drive");
    expect(uncoveredSources(e, "A")).toEqual([]);
  });
});

describe("classifyDriveFolders: client folder", () => {
  const np = (id: string, name: string, client: string): NotionProject => ({
    id, name, client, rawLinks: [], briefLinks: [], accountManagerIds: [], accountManagerNames: [],
    assigneeIds: [], progress: "success", hardDrives: [], sizeGb: null, date: null, url: "u",
  });
  const fo = (client: string, couple: string) => ({ client, couple, path: `/V/${client}/${couple}` });

  it("a strong couple match counts as safe only under the project's own client folder", () => {
    const p = [np("a", "Orin & Talia", "Kestrel Films")];
    expect(classifyDriveFolders([fo("kestrel films", "Orin and Talia")], p, {}).safe).toHaveLength(1);
    const other = classifyDriveFolders([fo("Lumen", "Orin and Talia")], p, {});
    expect(other.safe).toHaveLength(0);
    expect(other.confirm.map((i) => i.project.id)).toEqual(["a"]);
  });
  it("a project with a blank client is never safe without confirmation", () => {
    const p = [np("a", "Orin & Talia", "")];
    const r = classifyDriveFolders([fo("Untitled", "Orin and Talia")], p, {});
    expect(r.safe).toHaveLength(0);
    expect(r.confirm).toHaveLength(1);
  });
  it("client comparison is NFC and uses the sanitized client name", () => {
    const p = [np("a", "Orin & Talia", "René: Films")];
    expect(classifyDriveFolders([fo("René- Films", "Orin and Talia")], p, {}).safe).toHaveLength(1);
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
    expect(canRemoveLocal(entry({ sources: [src("done")], chosenDrives: ["A"], drives: { A: v() } }))).toBe(true);
    // ...but never while a source is unfinished
    expect(canRemoveLocal(entry({ sources: [src("done"), src("queued")], chosenDrives: ["A"], drives: { A: v() } }))).toBe(false);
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
  it("a link the user chose not to download doesn't hold the project back", () => {
    expect(allSourcesDone(entry({ sources: [src("done"), src("skipped")] }))).toBe(true);
    expect(allSourcesDone(entry({ sources: [src("skipped")] }))).toBe(false);
    expect(projectStage(entry({ sources: [src("done"), src("skipped")] }))).toBe("downloaded");
    // and it isn't offered again as a new link
    expect(newSourceUrls(["a", "b"], entry({ sources: [{ ...src("skipped"), url: "b" }, { ...src("done"), url: "a" }] }))).toEqual([]);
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

describe("classifyDriveFolders", () => {
  const np = (id: string, name: string, progress: string): NotionProject => ({
    id, name, client: "Kestrel", rawLinks: [], briefLinks: [], accountManagerIds: [], accountManagerNames: [],
    assigneeIds: [], progress, hardDrives: [], sizeGb: null, date: null, url: "u",
  });
  const f = (couple: string) => ({ client: "Kestrel", couple, path: `/V/Kestrel/${couple}` });
  const projects = [
    np("a", "Wedding of Orin & Talia RAW", "success"),
    np("b", "Selka & Ansel", "success"),
    np("c", "Ivy & Max", "Not Downloaded"),
  ];

  it("splits safe / confirm / unknown / other", () => {
    const r = classifyDriveFolders([f("Orin and Talia 10.03"), f("Selka"), f("Old stuff"), f("Ivy and Max")], projects, {});
    expect(r.safe.map((i) => i.project.id)).toEqual(["a"]);
    expect(r.confirm.map((i) => i.project.id)).toEqual(["b"]);
    expect(r.unknown.map((i) => i.folder.couple)).toEqual(["Old stuff"]);
    expect(r.other.map((i) => i.project.id)).toEqual(["c"]);
  });

  it("a confirmed match makes a partial folder safe", () => {
    const k = f("Selka");
    const r = classifyDriveFolders([k], projects, { [k.path]: "b" });
    expect(r.safe).toHaveLength(1);
    expect(r.safe[0].confirmed).toBe(true);
    expect(r.confirm).toHaveLength(0);
  });

  it("a confirmed match to a non-success project is never safe", () => {
    const k = f("Selka");
    const r = classifyDriveFolders([k], projects, { [k.path]: "c" });
    expect(r.safe).toHaveLength(0);
    expect(r.other.map((i) => i.project.id)).toEqual(["c"]);
  });

  it("two Success cards of the same couple form one group: the folder is safe for both", () => {
    const two = [...projects, np("d", "Orin & Talia Final", "success")];
    const r = classifyDriveFolders([f("Orin and Talia 10.03")], two, {});
    expect(r.safe).toHaveLength(1);
    expect(r.safe[0].group.cards.map((p) => p.id).sort()).toEqual(["a", "d"]);
  });

  it("a folder matching two different couples of the same client is never safe", () => {
    const diff = [np("a", "Orin & Talia", "success"), np("e", "Orin & Talulah", "success")];
    const r = classifyDriveFolders([f("Orin and Talia and Talulah")], diff, {});
    expect(r.safe).toHaveLength(0);
    expect(r.unknown).toHaveLength(1);
  });

  it("never offers the excluded project's own folder, even when it is the only strong match", () => {
    const r = classifyDriveFolders([f("Orin and Talia 10.03")], projects, {}, { excludeProjectId: "a" });
    expect(r.safe).toHaveLength(0);
    expect(r.unknown).toHaveLength(1);
  });
});

describe("classifyDriveFolders: stale cache, confirmed active, hidden", () => {
  const np = (id: string, name: string, progress: string): NotionProject => ({
    id, name, client: "S", rawLinks: [], briefLinks: [], accountManagerIds: [], accountManagerNames: [],
    assigneeIds: [], progress, hardDrives: [], sizeGb: null, date: null, url: "u",
  });
  const folder = (couple: string) => ({ client: "S", couple, path: `/V/S/${couple}` });

  it("mergeKnownProjects: fresh active wins over a stale success entry", () => {
    const merged = mergeKnownProjects([np("a", "Orin & Talia", "Editing")], [np("a", "Orin & Talia", "success")], []);
    expect(merged).toHaveLength(1);
    expect(merged[0].progress).toBe("Editing");
    const r = classifyDriveFolders([folder("Orin and Talia")], merged, {});
    expect(r.safe).toHaveLength(0);
    expect(r.other).toHaveLength(1);
  });

  it("mergeKnownProjects: keeps hidden and the current project, deduped by id", () => {
    const merged = mergeKnownProjects([np("a", "A A", "x")], [np("b", "B B", "success")], [np("c", "C C", "Lost"), np("a", "A A", "Lost")], np("d", "D D", "x"));
    expect(merged.map((p) => p.id).sort()).toEqual(["a", "b", "c", "d"]);
    expect(merged.find((p) => p.id === "a")!.progress).toBe("x");
  });

  it("a user-confirmed match to an active project keeps the folder out of safe", () => {
    const all = [np("a", "Orin & Talia", "success"), np("b", "Orin & Talia Reshoot", "Editing")];
    const f = folder("Orin and Talia");
    const r = classifyDriveFolders([f], all, { [f.path]: "b" });
    expect(r.safe).toHaveLength(0);
    expect(r.other.map((i) => i.project.id)).toEqual(["b"]);
  });

  it("a hidden (Lost/Archived) project in the pool makes a strong match ambiguous and is never deletable", () => {
    const f = folder("Orin and Talia");
    const withHidden = [np("a", "Orin & Talia", "success"), np("h", "Orin & Talia Footage", "Lost")];
    expect(classifyDriveFolders([f], withHidden, {}).safe).toHaveLength(0);
    const onlyHidden = classifyDriveFolders([f], [np("h", "Orin & Talia", "Archived")], {});
    expect(onlyHidden.safe).toHaveLength(0);
    expect(onlyHidden.other).toHaveLength(1);
    const delivered = classifyDriveFolders([f], [np("h", "Orin & Talia", "delivered")], { [f.path]: "h" });
    expect(delivered.safe).toHaveLength(0);
  });

  it("success eligibility is case-insensitive", () => {
    const r = classifyDriveFolders([folder("Orin and Talia")], [np("a", "Orin & Talia", " Success ")], {});
    expect(r.safe).toHaveLength(1);
  });

  it("a strong Success match that a non-Success project of another couple also partly matches needs confirmation", () => {
    const f = folder("Orin and Talia");
    const all = [np("a", "Orin & Talia", "success"), np("h", "Talia Hale", "Lost")];
    const r = classifyDriveFolders([f], all, {});
    expect(r.safe).toHaveLength(0);
    expect(r.confirm.map((i) => i.project.id)).toEqual(["a"]);
    expect(classifyDriveFolders([f], all, { [f.path]: "a" }).safe).toHaveLength(1);
  });
});

describe("classifyDriveFolders: couple groups", () => {
  const np = (id: string, name: string, client: string, progress: string): NotionProject => ({
    id, name, client, rawLinks: [], briefLinks: [], accountManagerIds: [], accountManagerNames: [],
    assigneeIds: [], progress, hardDrives: [], sizeGb: null, date: null, url: "u",
  });
  const fo = (client: string, couple: string) => ({ client, couple, path: `/V/${client}/${couple}` });
  const pe = np("a", "Casper & Lyra", "Harlow Pierce", "success");
  const reels = np("b", "Lyra & Casper 2 Social Media Reels", "Harlow Pierce", "delivered");
  const f = fo("Harlow Pierce", "Lyra & Casper - June 26th 2026");

  it("a folder whose couple still has a non-Success card is kept, naming the card", () => {
    const c = classifyDriveFolders([f], [pe, reels], {});
    expect(c.safe).toHaveLength(0);
    expect(c.other[0].blockers.map((p) => p.id)).toEqual(["b"]);
    expect(c.other[0].group.cards.map((p) => p.id).sort()).toEqual(["a", "b"]);
  });
  it("a same-couple card whose client couldn't be read still blocks the delete", () => {
    const unknownClientReels = { ...reels, client: "" };
    const c = classifyDriveFolders([f], [pe, unknownClientReels], {});
    expect(c.safe).toHaveLength(0);
    expect(c.other[0].blockers.map((p) => p.id)).toEqual(["b"]);
  });
  it("is safe once every card of the couple is Success", () => {
    const c = classifyDriveFolders([f], [pe, { ...reels, progress: "Success" }], {});
    expect(c.safe).toHaveLength(1);
    expect(c.safe[0].group.cards).toHaveLength(2);
  });
  it("matches a differently spelled client folder", () => {
    const al = np("c", "Odalys & Kellan", "Lumen Media Production", "success");
    expect(classifyDriveFolders([fo("Lumen media", "14. Odalys and Kellan Documentary - Highlight")], [al], {}).safe).toHaveLength(1);
  });
  it("the same couple under another client needs confirmation", () => {
    expect(classifyDriveFolders([fo("Mao Granada", "Casper and Lyra")], [pe, np("m", "X & Y", "Mao Granada", "success")], {}).confirm).toHaveLength(1);
  });
  it("a folder with no couple in its name never matches a card with no couple either", () => {
    const blank = np("x", "Raw Footage", "Lumen Media Production", "success");
    expect(classifyDriveFolders([fo("Lumen media", "2023")], [blank], {}).safe).toHaveLength(0);
  });
  it("app bundles and installers are never classified", () => {
    const c = classifyDriveFolders([fo("Adobe Premiere Pro 2026.app", "Contents")], [pe], {});
    expect(c.safe.length + c.confirm.length + c.other.length + c.unknown.length).toBe(0);
  });
  it("a client folder named differently in Notion counts as that client when its projects agree", () => {
    const marlow = np("h", "Marlow & Ezra Reels", "Northwind Weddings", "success");
    const juno = np("g", "Juno & Ezra", "Northwind Weddings", "success");
    const folders = [fo("Jordan Ezra", "Marlow and Ezra"), fo("Jordan Ezra", "Juno & Ezra raw")];
    expect(classifyDriveFolders(folders, [marlow, juno], {}).safe).toHaveLength(2);
    // A single matching couple is not enough to claim a folder for a client.
    expect(classifyDriveFolders([fo("Jordan Ezra", "Marlow and Ezra")], [marlow, juno], {}).safe).toHaveLength(0);
  });
  it("groupCouples groups by client and couple key", () => {
    const g = groupCouples([pe, reels, np("z", "Casper & Lyra", "Other Client", "success")]);
    expect(g.map((x) => x.cards.length).sort()).toEqual([1, 2]);
  });
});

describe("a skipped link", () => {
  it("a drive is current when it holds every source except skipped ones", () => {
    const e: LedgerEntry = {
      pageId: "p", client: "C", couple: "A & B", projectDir: "/s/x",
      sources: [
        { url: "https://a", kind: "dropbox", dir: "/s/x/a", status: "done" },
        { url: "https://b", kind: "dropbox", dir: "/s/x/b", status: "skipped" },
      ],
      drives: { Atlas: { status: "verified", path: "/V/Atlas/C/A & B", covered: ["https://a"] } },
      chosenDrives: ["Atlas"],
    };
    expect(projectStage(e)).toBe("on-drive");
    expect(canRemoveLocal(e)).toBe(true);
  });
});
