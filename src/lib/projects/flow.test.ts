import { describe, it, expect } from "vitest";
import { stepOf, nextAction, presenceOf, groupDriveContents } from "./flow";
import type { ExtDrive, NotionProject } from "../tauri/projects";
import type { LedgerEntry } from "./pipeline";

const proj = (over: Partial<NotionProject> = {}): NotionProject => ({
  id: "p", name: "Wynne & Bram", client: "Kestrel Films", rawLinks: [], briefLinks: [], accountManagerIds: [], accountManagerNames: [],
  assigneeIds: [], progress: "Not Downloaded", hardDrives: [], sizeGb: null, date: null, url: "u", ...over,
});
const drive = (name: string, path = `/Volumes/${name}`): ExtDrive => ({ name, path, total: 100, free: 50 });
const entry = (over: Partial<LedgerEntry> = {}): LedgerEntry => ({
  pageId: "p", client: "Kestrel Films", couple: "Wynne & Bram", projectDir: "/s/x", sources: [], drives: {}, ...over,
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
    dir("Lumen media", ["14. Odalys and Kellan Documentary - Highlight", "Reference"]),
    dir("Torin Larson", ["RIO & TAMSIN SUPER 8 REEL", "Briar + Lucan", "render"]),
    dir("Evander & Oswin", ["(Mira & Mra)", "song"]),
    { name: "Start_Here_Mac.app", path: "/V/Start_Here_Mac.app", isDir: true, children: [] },
    { name: "notes.txt", path: "/V/notes.txt", isDir: false, children: [] },
  ];
  const cards = [
    proj({ id: "s", name: "Odalys & Kellan1", client: "Lumen Media Production", progress: "delivered" }),
    proj({ id: "t", name: "RIO + TAMSIN SUPER 8 REEL", client: "Torin Larson", progress: "Downloaded" }),
  ];
  const groups = groupDriveContents(tree, cards, ["Lumen Media Production", "Torin Larson"]);

  it("groups client folders under the Notion client, whatever their spelling", () => {
    const lumen = groups.find((g) => g.kind === "client" && g.client === "Lumen Media Production");
    expect(lumen && lumen.kind === "client" && lumen.folderName).toBe("Lumen media");
    expect(lumen && lumen.kind === "client" && lumen.projects.map((x) => x.group?.cards[0].id)).toEqual(["s"]);
    expect(lumen && lumen.kind === "client" && lumen.other.map((c) => c.name)).toEqual(["Reference"]);
  });
  it("splits a client's folders into projects, working folders and not-in-Notion", () => {
    const torin = groups.find((g) => g.kind === "client" && g.client === "Torin Larson");
    if (!torin || torin.kind !== "client") throw new Error("no Torin Larson group");
    expect(torin.projects.map((x) => x.child.name)).toEqual(["RIO & TAMSIN SUPER 8 REEL"]);
    expect(torin.other.map((c) => c.name)).toEqual(["render"]);
    expect(torin.notInNotion.map((c) => c.name)).toEqual(["Briar + Lucan"]);
  });
  it("puts apps, installers and loose files in Misc, and keeps unknown client-like folders", () => {
    const misc = groups.find((g) => g.kind === "misc");
    expect(misc && misc.kind === "misc" && misc.entries.map((e) => e.name)).toEqual(["Adobe Premiere Pro 2026", "Start_Here_Mac.app", "notes.txt"]);
    const evander = groups.find((g) => g.kind === "unmatched");
    expect(evander && evander.kind === "unmatched" && evander.folderName).toBe("Evander & Oswin");
    expect(groups[groups.length - 1].kind).toBe("misc");
  });
});

describe("groupDriveContents: tally client folders by their projects", () => {
  const dir = (name: string, children: string[] = []) => ({
    name, path: `/V/${name}`, isDir: true, children: children.map((c) => ({ name: c, path: `/V/${name}/${c}`, isDir: true })),
  });
  const cards = [
    proj({ id: "a", name: "Marlow & Ezra Reels", client: "Northwind Weddings", progress: "success" }),
    proj({ id: "b", name: "Juno & Ezra", client: "Northwind Weddings", progress: "delivered" }),
  ];

  it("a folder named differently from its Notion client is placed by the projects inside it", () => {
    const g = groupDriveContents([dir("Jordan Ezra", ["Marlow and Ezra", "Juno & Ezra raw", "renders"])], cards, ["Northwind Weddings"]);
    expect(g).toHaveLength(1);
    const c = g[0];
    if (c.kind !== "client") throw new Error(`expected a client group, got ${c.kind}`);
    expect(c.client).toBe("Northwind Weddings");
    expect(c.folderName).toBe("Jordan Ezra");
    expect(c.projects.map((x) => x.child.name)).toEqual(["Marlow and Ezra", "Juno & Ezra raw"]);
    expect(c.other.map((x) => x.name)).toEqual(["renders"]);
  });

  it("an unknown folder with no sub-folders is 'Not a Notion client', never Misc", () => {
    const g = groupDriveContents([dir("Jordan Ezra")], cards, ["Northwind Weddings"]);
    expect(g.map((x) => x.kind)).toEqual(["unmatched"]);
  });

  it("projects that point at different clients leave the folder unmatched", () => {
    const mixed = [...cards, proj({ id: "c", name: "Priya & Dev", client: "Other Studio", progress: "success" })];
    const g = groupDriveContents([dir("Jordan Ezra", ["Marlow and Ezra", "Priya and Dev"])], mixed, ["Northwind Weddings", "Other Studio"]);
    expect(g[0].kind).toBe("unmatched");
  });
});

describe("presenceOf", () => {
  const scans = {
    "/Volumes/Ohio 8TB": [{ client: "Kestrel films", couple: "Wynne and Bram 30-9", path: "/Volumes/Ohio 8TB/Kestrel films/Wynne and Bram 30-9" }],
  };
  it("finds the folder on a connected drive by client + couple", () => {
    const got = presenceOf(proj({ hardDrives: ["Ohio 8TB"] }), [drive("Ohio 8TB")], scans, ["Kestrel Films"]);
    expect(got[0]).toMatchObject({ drive: "Ohio 8TB", state: "on", path: "/Volumes/Ohio 8TB/Kestrel films/Wynne and Bram 30-9" });
  });
  it("reports missing, offline and not-yet-scanned drives", () => {
    expect(presenceOf(proj({ name: "Ivy & Max", hardDrives: ["Ohio 8TB"] }), [drive("Ohio 8TB")], scans, [])[0].state).toBe("missing");
    expect(presenceOf(proj({ hardDrives: ["New York 4TB"] }), [], {}, [])[0].state).toBe("offline");
    expect(presenceOf(proj({ hardDrives: ["Ohio 8TB"] }), [drive("Ohio 8TB")], {}, [])[0].state).toBe("scanning");
    expect(presenceOf(proj({ hardDrives: [] }), [], {}, [])).toEqual([]);
  });
  it("a couple under another client folder is only a maybe", () => {
    const other = { "/Volumes/Ohio 8TB": [{ client: "Lumen media", couple: "Wynne and Bram", path: "/Volumes/Ohio 8TB/Lumen media/Wynne and Bram" }] };
    expect(presenceOf(proj({ hardDrives: ["Ohio 8TB"] }), [drive("Ohio 8TB")], other, ["Kestrel Films", "Lumen Media Production"])[0].state).toBe("maybe");
  });
});
