import { describe, expect, it } from "vitest";
import { projectState, stageOfStatus } from "./state";
import type { ExtDrive, NotionProject } from "../tauri/projects";
import type { LedgerEntry } from "./pipeline";
import type { Presence } from "./flow";

const proj = (over: Partial<NotionProject> = {}): NotionProject => ({
  id: "p", name: "Wynne & Bram", client: "Kestrel Films", rawLinks: [], briefLinks: [], accountManagerIds: [], accountManagerNames: [],
  assigneeIds: [], progress: "Not Downloaded", hardDrives: ["Atlas 2TB"], sizeGb: null, date: null, url: "u", ...over,
});
const entry = (over: Partial<LedgerEntry> = {}): LedgerEntry => ({
  pageId: "p", client: "Kestrel Films", couple: "Wynne & Bram", projectDir: "/s/x", sources: [], drives: {}, ...over,
});
const DBX = "https://www.dropbox.com/scl/fo/a?rlkey=x";
const atlas: ExtDrive = { name: "Atlas 2TB", path: "/Volumes/Atlas 2TB", total: 100, free: 50 };
const on: Presence[] = [{ drive: "Atlas 2TB", state: "on", path: "/Volumes/Atlas 2TB/Kestrel Films/Wynne & Bram" }];
const offline: Presence[] = [{ drive: "Atlas 2TB", state: "offline" }];

describe("stageOfStatus", () => {
  it("maps each Notion status to its stage, whatever the case or spacing", () => {
    expect(stageOfStatus("Not Downloaded")).toBe("download");
    expect(stageOfStatus("Downloaded")).toBe("on-drive");
    expect(stageOfStatus("copied")).toBe("on-drive");
    expect(stageOfStatus("First done")).toBe("review");
    expect(stageOfStatus("done")).toBe("review");
    expect(stageOfStatus("In Revision")).toBe("revision");
    expect(stageOfStatus(" APPROVED")).toBe("approved");
    expect(stageOfStatus("delivered")).toBe("finished");
    expect(stageOfStatus("success")).toBe("finished");
    expect(stageOfStatus("Editing")).toBe("editor");
  });
  it("puts a status FDM doesn't know with the editor, never to download", () => {
    expect(stageOfStatus("Waiting on client")).toBe("editor");
    expect(stageOfStatus("")).toBe("editor");
  });
});

describe("projectState", () => {
  it("a card an editor has worked on says nothing about downloads, whatever FDM last saw", () => {
    const e = entry({ sources: [{ url: DBX, kind: "dropbox", dir: "/s/x/a", status: "failed" }] });
    for (const progress of ["done", "first done", "Reviewed", "In Revision", "approved", "delivered"]) {
      const s = projectState(proj({ progress }), e, [DBX], [atlas], offline);
      expect([s.action.kind, s.note]).toEqual(["none", undefined]);
    }
  });

  it("with the editor, a failed download is a note, not a Download button", () => {
    const e = entry({ sources: [{ url: DBX, kind: "dropbox", dir: "/s/x/a", status: "failed" }] });
    const s = projectState(proj({ progress: "In Progress" }), e, [DBX], [atlas], offline);
    expect(s.stage).toBe("editor");
    expect(s.action.kind).toBe("none");
    expect(s.note).toMatchObject({ kind: "failed", retry: [DBX] });
  });

  it("a card somebody is downloading isn't with the editor, and FDM doesn't offer to download it too", () => {
    const s = projectState(proj({ progress: "Downloading" }), undefined, [DBX], [atlas], offline);
    expect(s.stage).toBe("download");
    expect(s.action.kind).toBe("none");
  });

  it("shows footage found on the drive as on the drive, even when Notion still says Not Downloaded", () => {
    const s = projectState(proj(), undefined, [DBX], [atlas], on);
    expect(s.stage).toBe("on-drive");
    expect(s.action).toMatchObject({ kind: "on-drive", label: "On Atlas 2TB" });
  });

  it("never offers Download on an approved card whose drive is unplugged", () => {
    const s = projectState(proj({ progress: "approved" }), undefined, [DBX], [], offline);
    expect(s.stage).toBe("approved");
    expect(s.action.kind).toBe("none");
  });

  it("shows FDM's work in progress whatever Notion says", () => {
    const e = entry({ sources: [{ url: DBX, kind: "dropbox", dir: "/s/x/a", status: "done" }], drives: { "Atlas 2TB": { status: "copying", path: "/V" } }, chosenDrives: ["Atlas 2TB"] });
    const s = projectState(proj({ progress: "approved" }), e, [DBX], [atlas], offline);
    expect(s.stage).toBe("fdm");
    expect(s.action.kind).toBe("busy");
  });

  it("offers the download on a Not Downloaded card that isn't on its drive", () => {
    const s = projectState(proj(), undefined, [DBX], [atlas], [{ drive: "Atlas 2TB", state: "missing" }]);
    expect(s.stage).toBe("download");
    expect(s.action.kind).toBe("dropbox");
  });

  it("uses the drive steps for a Downloaded card", () => {
    const s = projectState(proj({ progress: "Downloaded" }), undefined, [DBX], [atlas], [{ drive: "Atlas 2TB", state: "missing" }]);
    expect(s.stage).toBe("on-drive");
    expect(s.action.kind).toBe("none");
  });

  it("puts a card FDM is still handling under In FDM", () => {
    const e = entry({ sources: [{ url: DBX, kind: "dropbox", dir: "/s/x/a", status: "done" }] });
    const s = projectState(proj(), e, [DBX], [atlas], [{ drive: "Atlas 2TB", state: "missing" }]);
    expect(s.stage).toBe("fdm");
    expect(s.action).toMatchObject({ kind: "copy", drive: "Atlas 2TB" });
  });
});

describe("projectState, Review Focus fixes", () => {
  it("a project FDM still holds but can't see in Notion keeps its next step", () => {
    const e = entry({ sources: [{ url: DBX, kind: "dropbox", dir: "/s/x/a", status: "done" }] });
    const s = projectState(proj({ progress: "" }), e, [DBX], [atlas], [{ drive: "Atlas 2TB", state: "missing" }]);
    expect(s.stage).toBe("fdm");
    expect(s.action).toMatchObject({ kind: "copy", drive: "Atlas 2TB" });
  });

  it("footage downloaded but not copied yet stays visible when Notion moves on", () => {
    const e = entry({ sources: [{ url: DBX, kind: "dropbox", dir: "/s/x/a", status: "done" }] });
    const s = projectState(proj({ progress: "In Progress" }), e, [DBX], [atlas], [{ drive: "Atlas 2TB", state: "missing" }]);
    expect(s.stage).toBe("editor");
    expect(s.action.kind).toBe("none");
    expect(s.note).toMatchObject({ kind: "not-copied", text: "Not copied to Atlas 2TB yet", copy: { kind: "copy", drive: "Atlas 2TB" } });
  });
});
