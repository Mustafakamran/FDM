import { describe, it, expect } from "vitest";
import { classifyDriveFolders } from "./pipeline";
import { clean, crumbs, folderStatuses, parentOf, pathsOfKind } from "./drive-files";
import type { NotionProject } from "../tauri/projects";

const mk = (id: string, name: string, progress: string): NotionProject => ({
  id, name, client: "Lumen Media", rawLinks: [], briefLinks: [], accountManagerIds: [], accountManagerNames: [],
  assigneeIds: [], progress, hardDrives: [], sizeGb: null, date: null, url: "u",
});
const at = (client: string, couple: string) => ({ client, couple, path: `/Volumes/Kestrel 2TB/${client}/${couple}` });
const cls = classifyDriveFolders(
  [at("Lumen Media", "Mia and Leo"), at("Lumen Media", "Vada and Corin"), at("Harbour reels", "Pier 9")],
  [mk("a", "Mia & Leo", "in progress"), mk("b", "Vada & Corin", "success")],
  {},
);

describe("drive files", () => {
  it("each project folder says where it stands in Notion", () => {
    const s = folderStatuses(cls);
    expect(s.get("/Volumes/Kestrel 2TB/Lumen Media/Mia and Leo")).toMatchObject({ kind: "use", text: "In progress", cards: [{ id: "a" }] });
    expect(s.get("/Volumes/Kestrel 2TB/Lumen Media/Vada and Corin")).toMatchObject({ kind: "safe", text: "Success" });
    expect(s.get("/Volumes/Kestrel 2TB/Harbour reels/Pier 9")).toMatchObject({ kind: "none", text: "Not in Notion" });
  });
  it("a client's folder counts its projects and is in use as long as one of them is", () => {
    const s = folderStatuses(cls);
    expect(s.get("/Volumes/Kestrel 2TB/Lumen Media")).toMatchObject({ kind: "use", text: "2 projects" });
    expect(s.get("/Volumes/Kestrel 2TB/Harbour reels")).toMatchObject({ kind: "none", text: "Not in Notion" });
  });
  it("only project folders count towards the storage bar", () => {
    expect(pathsOfKind(cls)).toEqual({
      use: ["/Volumes/Kestrel 2TB/Lumen Media/Mia and Leo"], safe: ["/Volumes/Kestrel 2TB/Lumen Media/Vada and Corin"],
      check: [], none: ["/Volumes/Kestrel 2TB/Harbour reels/Pier 9"],
    });
  });
  it("the way back to the drive, on Mac and Windows", () => {
    expect(crumbs("/Volumes/Kestrel 2TB", "/Volumes/Kestrel 2TB/Lumen Media/Mia and Leo", "Kestrel 2TB").map((c) => c.path)).toEqual([
      "/Volumes/Kestrel 2TB", "/Volumes/Kestrel 2TB/Lumen Media", "/Volumes/Kestrel 2TB/Lumen Media/Mia and Leo",
    ]);
    expect(crumbs("D:\\", "D:\\Lumen Media\\Audio", "Kestrel")).toEqual([
      { name: "Kestrel", path: "D:\\" }, { name: "Lumen Media", path: "D:\\Lumen Media" }, { name: "Audio", path: "D:\\Lumen Media\\Audio" },
    ]);
    expect(crumbs("D:\\", "D:\\", "Kestrel")).toHaveLength(1);
    expect(parentOf("D:\\Lumen Media")).toBe(clean("D:\\"));
  });
});
