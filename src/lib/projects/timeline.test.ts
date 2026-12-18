import { describe, expect, it } from "vitest";
import { timelineFor } from "./timeline";
import type { NotionProject } from "../tauri/projects";
import type { LedgerEntry } from "./pipeline";

const p: NotionProject = {
  id: "p", name: "Vada & Corin", client: "Lumen Media", rawLinks: [], briefLinks: [], accountManagerIds: [], accountManagerNames: [],
  assigneeIds: [], progress: "approved", hardDrives: ["Atlas 2TB"], sizeGb: null, date: null, url: "",
};
const done: LedgerEntry = {
  pageId: "p", client: "Lumen Media", couple: "Vada & Corin", projectDir: "/s",
  sources: [{ url: "https://a", kind: "dropbox", dir: "/s/a", status: "done", queuedAt: 1 }],
  drives: { "Atlas 2TB": { status: "verified", path: "/V/Atlas 2TB/Lumen Media/Vada & Corin" } }, chosenDrives: ["Atlas 2TB"],
};

describe("timelineFor", () => {
  it("tells the project's story from Notion, FDM, the drive and reviews, in order", () => {
    const t = timelineFor(p, done, [{ drive: "Atlas 2TB", state: "on" }], { kind: "approved", at: 4, file: "VADA & CORIN HLF FINAL.mp4", accountId: "local", path: "/x" }, [
      { name: "VADA & CORIN HLF FINAL.mp4", accountId: "dropbox_marlin", path: "Renders/VADA & CORIN HLF FINAL.mp4", at: 3, size: 1 },
    ]);
    expect(t.map((e) => e.text)).toEqual(["Downloaded", "Copied to Atlas 2TB", "Render uploaded: VADA & CORIN HLF FINAL.mp4", "Approved", "Notion: approved"]);
    expect(t.map((e) => e.from)).toEqual(["FDM", "FDM", "FDM", "Review", "Notion"]);
  });

  it("says the footage is on the drive when FDM didn't copy it but the drive has it", () => {
    const t = timelineFor({ ...p, progress: "Not Downloaded" }, undefined, [{ drive: "Atlas 2TB", state: "on" }], null, []);
    expect(t.map((e) => [e.text, e.from])).toEqual([["On Atlas 2TB", "Drive"], ["Notion: Not Downloaded", "Notion"]]);
  });

  it("says revisions were sent", () => {
    const t = timelineFor(p, undefined, [], { kind: "revisions", at: 9, file: "a.mov", accountId: "local", path: "/a.mov" }, []);
    expect(t[0]).toMatchObject({ text: "Revisions sent", from: "Review", at: 9 });
  });
});
