import { describe, expect, it } from "vitest";
import { lastReview, uploadsFor } from "./activity";
import type { NotionProject } from "../tauri/projects";
import type { FileReview } from "../../store/review";
import type { HistoryEntry } from "../../store/history";

const proj = (id: string, name: string, client = "Lumen Media"): NotionProject => ({
  id, name, client, rawLinks: [], briefLinks: [], accountManagerIds: [], accountManagerNames: [], assigneeIds: [],
  progress: "done", hardDrives: [], sizeGb: null, date: null, url: "",
});
const linked = (id: string, at: number, kind: "revisions" | "approved"): FileReview => ({
  status: "reviewed", comments: [], project: { id, name: "", client: "", url: "" }, sent: { at, kind },
});
const upload = (name: string, over: Partial<HistoryEntry> = {}): HistoryEntry => ({
  jobId: 1, name, accountId: "dropbox_marlin", dest: "Backup/Lumen/render", size: 1e9, status: "success", at: 5000, ...over,
});

describe("lastReview", () => {
  it("is the latest review sent from any file linked to the project", () => {
    const byFile = {
      "dropbox_marlin|a.mov": linked("p1", 1000, "revisions"),
      "local|/V/b.mp4": linked("p1", 2000, "approved"),
      "local|/V/c.mp4": linked("p2", 3000, "revisions"),
    };
    expect(lastReview("p1", byFile)).toEqual({ kind: "approved", at: 2000, file: "b.mp4", accountId: "local", path: "/V/b.mp4" });
  });
  it("is nothing when no review was sent for it", () => {
    expect(lastReview("p9", { "local|/V/x.mp4": { status: "in_progress", comments: [] } })).toBeNull();
  });
});

describe("uploadsFor", () => {
  const all = [proj("vc", "Vada & Corin"), proj("vr", "Vada & Remy")];
  it("finds the renders uploaded for this project, not for a similar one", () => {
    const ups = [upload("VADA & CORIN HLF FINAL.mp4")];
    expect(uploadsFor(all[0], ups, all)).toEqual([{ name: "VADA & CORIN HLF FINAL.mp4", accountId: "dropbox_marlin", path: "Backup/Lumen/render/VADA & CORIN HLF FINAL.mp4", at: 5000, size: 1e9 }]);
    expect(uploadsFor(all[1], ups, all)).toEqual([]);
  });
  it("leaves out uploads that aren't videos or didn't finish", () => {
    const ups = [upload("Vada & Corin notes.pdf"), upload("Vada & Corin HLF.mov", { status: "failed" })];
    expect(uploadsFor(all[0], ups, all)).toEqual([]);
  });
  it("lists the newest first", () => {
    const ups = [upload("Vada & Corin HLF v1.mov", { at: 1 }), upload("Vada & Corin HLF v2.mov", { at: 9 })];
    expect(uploadsFor(all[0], ups, all).map((u) => u.name)).toEqual(["Vada & Corin HLF v2.mov", "Vada & Corin HLF v1.mov"]);
  });
});
