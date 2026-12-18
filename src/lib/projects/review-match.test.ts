import { describe, expect, it } from "vitest";
import { coupleWords, matchProjects, waitingForReview } from "./review-match";
import type { NotionProject } from "../tauri/projects";

const p = (id: string, name: string, client = "", progress = "In Progress") =>
  ({ id, name, client, progress, rawLinks: [], briefLinks: [], accountManagerIds: [], accountManagerNames: [], assigneeIds: [], hardDrives: [], sizeGb: null, date: null, url: "" }) as NotionProject;

const list = [
  p("lt", "Lori & Teven", "Sharp Films"),
  p("ltt", "Lori & Teven Teaser", "Sharp Films"),
  p("lg", "Lori & Greg", "Aloha Media"),
  p("ml", "Mia & Leo", "Aloha Media"),
];
const ids = (path: string) => matchProjects(path, list).map((m) => m.project.id);

describe("which card a video belongs to", () => {
  it("finds the couple in the file name, whatever separates the words", () => {
    expect(ids("Exports/Teven_and_Lori_HLF_v2.mov").slice(0, 2)).toContain("lt");
    expect(ids("Exports/Teven_and_Lori_HLF_v2.mov")).not.toContain("ml");
  });
  it("puts the right deliverable first", () => {
    expect(ids("Lori & Teven Teaser FINAL.mp4")[0]).toBe("ltt");
    expect(ids("Lori & Teven Highlight.mp4")[0]).toBe("lt");
  });
  it("uses the folder when the file name says nothing", () => {
    expect(ids("Aloha Media/Mia & Leo/final v3.mov")[0]).toBe("ml");
  });
  it("finds the client's projects when the couple isn't named anywhere", () => {
    const dylan = [...list, p("dy", "Wedding (New Client)", "Dylan Gianella (dylensportraits)"), p("ot", "Wedding", "Somebody Else")];
    expect(matchProjects("Dylan Gianella/Exports/''HLF''.mp4", dylan).map((m) => m.project.id)).toEqual(["dy"]);
  });
  it("lists what's waiting for a review, latest first", () => {
    const w = [p("a", "A", "", "first done"), p("b", "B", "", "In Progress"), p("c", "C", "", "done")];
    w[0].lastEdited = "2026-12-01"; w[2].lastEdited = "2026-12-05";
    expect(waitingForReview(w).map((x) => x.id)).toEqual(["c", "a"]);
  });
  it("offers one-name matches last, and nothing when nothing fits", () => {
    expect(ids("Lori and Teven.mov").slice(-1)[0]).toBe("lg");
    expect(ids("C0001.mp4")).toEqual([]);
  });
});

describe("coupleWords", () => {
  it("takes the couple's names from a render's file name, without the film type or version", () => {
    expect(coupleWords("LORI & TEVEN HLF FINAL.mp4")).toEqual(["lori", "teven"]);
    expect(coupleWords("Lori & Teven hlf revision done.mov")).toEqual(["lori", "teven"]);
    expect(coupleWords("Alex & Daniel HLF .mp4")).toEqual(["alex", "daniel"]);
  });
  it("finds nothing to search for in a file without names", () => {
    expect(coupleWords("REEL.mp4")).toEqual([]);
    expect(coupleWords("hlf.mp4")).toEqual([]);
  });
});
