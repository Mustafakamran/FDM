import { describe, it, expect } from "vitest";
import { stepOf, nextAction, presenceOf, groupDriveContents } from "./flow";
import type { ExtDrive, NotionProject } from "../tauri/projects";
import type { LedgerEntry } from "./pipeline";

const proj = (over: Partial<NotionProject> = {}): NotionProject => ({
  id: "p", name: "Maggie & Tom", client: "Sharp Films", rawLinks: [], briefLinks: [], accountManagerIds: [], accountManagerNames: [],
  assigneeIds: [], progress: "Not Downloaded", hardDrives: [], sizeGb: null, date: null, url: "u", ...over,
});
const drive = (name: string, path = `/Volumes/${name}`): ExtDrive => ({ name, path, total: 100, free: 50 });
const entry = (over: Partial<LedgerEntry> = {}): LedgerEntry => ({
  pageId: "p", client: "Sharp Films", couple: "Maggie & Tom", projectDir: "/s/x", sources: [], drives: {}, ...over,
});
const DBX = "https://www.dropbox.com/scl/fo/a?rlkey=x";

describe("stepOf", () => {
  it("mirrors the Notion status", () => {
    expect(stepOf(proj({ progress: "Not Downloaded" }))).toBe("download");
    expect(stepOf(proj({ progress: " downloaded " }))).toBe("check");
    expect(stepOf(proj({ progress: "Copied" }))).toBe("check");
    expect(stepOf(proj({ progress: "copying " }))).toBe("check");
    expect(stepOf(proj({ progress: "In Revision" }))).toBe("editor");
    expect(stepOf(proj({ progress: "on Hold" }))).toBe("editor");
    expect(stepOf(proj({ progress: "Something New" }))).toBe("editor");
    expect(stepOf(proj({ progress: "" }))).toBe("editor");
  });
  it("puts projects FDM is working on under In FDM whatever Notion says", () => {
    const e = entry({ sources: [{ url: DBX, kind: "dropbox", dir: "/s/x/a", status: "queued" }] });
    expect(stepOf(proj({ progress: "Downloaded" }), e)).toBe("fdm");
    const finished = entry({
      sources: [{ url: DBX, kind: "dropbox", dir: "/s/x/a", status: "done" }],
      drives: { "Ohio 8TB": { status: "verified", path: "/V" } }, chosenDrives: ["Ohio 8TB"], localRemoved: true,
    });
    expect(stepOf(proj({ progress: "Copied" }), finished)).toBe("check");
  });
});

describe("nextAction", () => {
  it("never offers Download on a card Notion already marks Downloaded", () => {
    expect(nextAction(proj({ progress: "Downloaded", rawLinks: [DBX] }), undefined, [DBX], []).kind).toBe("none");
    expect(nextAction(proj({ progress: "In Progress", rawLinks: [DBX] }), undefined, [DBX], []).kind).toBe("none");
  });
  it("picks the button for a Not Downloaded card from its links", () => {
    expect(nextAction(proj(), undefined, [DBX], []).kind).toBe("dropbox");
    expect(nextAction(proj(), undefined, ["https://we.tl/t-abc"], []).kind).toBe("download");
    const mab = nextAction(proj(), undefined, ["https://mab.to/t/x"], []);
    expect(mab.kind).toBe("open-link");
    expect(mab.url).toBe("https://mab.to/t/x");
  });
  it("says why there is no button", () => {
    expect(nextAction(proj(), undefined, [], [], { commentsKnown: false }).kind).toBe("checking");
    expect(nextAction(proj(), undefined, [], [], { commentsKnown: true }).kind).toBe("no-link");
    expect(nextAction(proj({ client: " " }), undefined, [DBX], []).kind).toBe("client-missing");
  });
  it("offers Copy to the one connected drive once everything is downloaded", () => {
    const e = entry({ sources: [{ url: DBX, kind: "dropbox", dir: "/s/x/a", status: "done" }] });
    const a = nextAction(proj({ hardDrives: ["Ohio 8TB"] }), e, [DBX], [drive("Ohio 8TB")]);
    expect(a).toMatchObject({ kind: "copy", drive: "Ohio 8TB", label: "Copy to Ohio 8TB" });
    expect(nextAction(proj({ hardDrives: ["Texas 2TB", "Texas 2 2"] }), e, [DBX], [drive("Texas 2TB"), drive("Texas 2 2")]).kind).toBe("choose-drive");
    expect(nextAction(proj({ hardDrives: ["Ohio 8TB"] }), e, [DBX], []).kind).toBe("connect-drive");
  });
});

describe("groupDriveContents", () => {
  const dir = (name: string, children: string[] = []) => ({
    name, path: `/V/${name}`, isDir: true, children: children.map((c) => ({ name: c, path: `/V/${name}/${c}`, isDir: true })),
  });
  const tree = [
    dir("Adobe Premiere Pro 2026", ["Adobe Premiere Pro 2026.app"]),
    dir("Aloha media", ["14. Shalisa and Ryan Documentary - Highlight", "Reference"]),
    dir("Devin Larson", ["TY & JESS SUPER 8 REEL", "Nicole + Michael", "render"]),
    dir("Stefan & Heimpal", ["(Lea & Lwo)", "song"]),
    { name: "Start_Here_Mac.app", path: "/V/Start_Here_Mac.app", isDir: true, children: [] },
    { name: "notes.txt", path: "/V/notes.txt", isDir: false, children: [] },
  ];
  const cards = [
    proj({ id: "s", name: "Shalisa & Ryan1", client: "Aloha Media Production", progress: "delivered" }),
    proj({ id: "t", name: "TY + JESS SUPER 8 REEL", client: "Devin Larson", progress: "Downloaded" }),
  ];
  const groups = groupDriveContents(tree, cards, ["Aloha Media Production", "Devin Larson"]);

  it("groups client folders under the Notion client, whatever their spelling", () => {
    const aloha = groups.find((g) => g.kind === "client" && g.client === "Aloha Media Production");
    expect(aloha && aloha.kind === "client" && aloha.folderName).toBe("Aloha media");
    expect(aloha && aloha.kind === "client" && aloha.projects.map((x) => x.group?.cards[0].id)).toEqual(["s"]);
    expect(aloha && aloha.kind === "client" && aloha.other.map((c) => c.name)).toEqual(["Reference"]);
  });
  it("splits a client's folders into projects, working folders and not-in-Notion", () => {
    const devin = groups.find((g) => g.kind === "client" && g.client === "Devin Larson");
    if (!devin || devin.kind !== "client") throw new Error("no Devin Larson group");
    expect(devin.projects.map((x) => x.child.name)).toEqual(["TY & JESS SUPER 8 REEL"]);
    expect(devin.other.map((c) => c.name)).toEqual(["render"]);
    expect(devin.notInNotion.map((c) => c.name)).toEqual(["Nicole + Michael"]);
  });
  it("puts apps, installers and loose files in Misc, and keeps unknown client-like folders", () => {
    const misc = groups.find((g) => g.kind === "misc");
    expect(misc && misc.kind === "misc" && misc.entries.map((e) => e.name)).toEqual(["Adobe Premiere Pro 2026", "Start_Here_Mac.app", "notes.txt"]);
    const stefan = groups.find((g) => g.kind === "unmatched");
    expect(stefan && stefan.kind === "unmatched" && stefan.folderName).toBe("Stefan & Heimpal");
    expect(groups[groups.length - 1].kind).toBe("misc");
  });
});

describe("groupDriveContents: tally client folders by their projects", () => {
  const dir = (name: string, children: string[] = []) => ({
    name, path: `/V/${name}`, isDir: true, children: children.map((c) => ({ name: c, path: `/V/${name}/${c}`, isDir: true })),
  });
  const cards = [
    proj({ id: "a", name: "Hailey & Drew Reels", client: "Northwind Weddings", progress: "success" }),
    proj({ id: "b", name: "Gemma & Drew", client: "Northwind Weddings", progress: "delivered" }),
  ];

  it("a folder named differently from its Notion client is placed by the projects inside it", () => {
    const g = groupDriveContents([dir("Jordan Drew", ["Hailey and Drew", "Gemma & Drew raw", "renders"])], cards, ["Northwind Weddings"]);
    expect(g).toHaveLength(1);
    const c = g[0];
    if (c.kind !== "client") throw new Error(`expected a client group, got ${c.kind}`);
    expect(c.client).toBe("Northwind Weddings");
    expect(c.folderName).toBe("Jordan Drew");
    expect(c.projects.map((x) => x.child.name)).toEqual(["Hailey and Drew", "Gemma & Drew raw"]);
    expect(c.other.map((x) => x.name)).toEqual(["renders"]);
  });

  it("an unknown folder with no sub-folders is 'Not a Notion client', never Misc", () => {
    const g = groupDriveContents([dir("Jordan Drew")], cards, ["Northwind Weddings"]);
    expect(g.map((x) => x.kind)).toEqual(["unmatched"]);
  });

  it("projects that point at different clients leave the folder unmatched", () => {
    const mixed = [...cards, proj({ id: "c", name: "Priya & Dev", client: "Other Studio", progress: "success" })];
    const g = groupDriveContents([dir("Jordan Drew", ["Hailey and Drew", "Priya and Dev"])], mixed, ["Northwind Weddings", "Other Studio"]);
    expect(g[0].kind).toBe("unmatched");
  });
});

describe("presenceOf", () => {
  const scans = {
    "/Volumes/Ohio 8TB": [{ client: "Sharp films", couple: "Maggie and Tom 30-9", path: "/Volumes/Ohio 8TB/Sharp films/Maggie and Tom 30-9" }],
  };
  it("finds the folder on a connected drive by client + couple", () => {
    const got = presenceOf(proj({ hardDrives: ["Ohio 8TB"] }), [drive("Ohio 8TB")], scans, ["Sharp Films"]);
    expect(got[0]).toMatchObject({ drive: "Ohio 8TB", state: "on", path: "/Volumes/Ohio 8TB/Sharp films/Maggie and Tom 30-9" });
  });
  it("reports missing, offline and not-yet-scanned drives", () => {
    expect(presenceOf(proj({ name: "Ivy & Max", hardDrives: ["Ohio 8TB"] }), [drive("Ohio 8TB")], scans, [])[0].state).toBe("missing");
    expect(presenceOf(proj({ hardDrives: ["New York 4TB"] }), [], {}, [])[0].state).toBe("offline");
    expect(presenceOf(proj({ hardDrives: ["Ohio 8TB"] }), [drive("Ohio 8TB")], {}, [])[0].state).toBe("scanning");
    expect(presenceOf(proj({ hardDrives: [] }), [], {}, [])).toEqual([]);
  });
  it("a couple under another client folder is only a maybe", () => {
    const other = { "/Volumes/Ohio 8TB": [{ client: "Aloha media", couple: "Maggie and Tom", path: "/Volumes/Ohio 8TB/Aloha media/Maggie and Tom" }] };
    expect(presenceOf(proj({ hardDrives: ["Ohio 8TB"] }), [drive("Ohio 8TB")], other, ["Sharp Films", "Aloha Media Production"])[0].state).toBe("maybe");
  });
});
