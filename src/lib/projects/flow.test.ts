import { describe, it, expect } from "vitest";
import { stepOf, nextAction, presenceOf } from "./flow";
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
