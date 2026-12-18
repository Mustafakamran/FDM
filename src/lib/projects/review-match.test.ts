import { describe, expect, it } from "vitest";
import { coupleWords, matchProjects, waitingForReview } from "./review-match";
import type { NotionProject } from "../tauri/projects";

const p = (id: string, name: string, client = "", progress = "In Progress") =>
  ({ id, name, client, progress, rawLinks: [], briefLinks: [], accountManagerIds: [], accountManagerNames: [], assigneeIds: [], hardDrives: [], sizeGb: null, date: null, url: "" }) as NotionProject;

const list = [
  p("lt", "Vada & Corin", "Kestrel Films"),
  p("ltt", "Vada & Corin Teaser", "Kestrel Films"),
  p("lg", "Vada & Fitz", "Lumen Media"),
  p("ml", "Mia & Leo", "Lumen Media"),
];
const ids = (path: string) => matchProjects(path, list).map((m) => m.project.id);

describe("which card a video belongs to", () => {
  it("finds the couple in the file name, whatever separates the words", () => {
    expect(ids("Exports/Corin_and_Vada_HLF_v2.mov").slice(0, 2)).toContain("lt");
    expect(ids("Exports/Corin_and_Vada_HLF_v2.mov")).not.toContain("ml");
  });
  it("puts the right deliverable first", () => {
    expect(ids("Vada & Corin Teaser FINAL.mp4")[0]).toBe("ltt");
    expect(ids("Vada & Corin Highlight.mp4")[0]).toBe("lt");
  });
  it("uses the folder when the file name says nothing", () => {
    expect(ids("Lumen Media/Mia & Leo/final v3.mov")[0]).toBe("ml");
  });
  it("finds the client's projects when the couple isn't named anywhere", () => {
    const dylan = [...list, p("dy", "Wedding (New Client)", "Dylan Castell (harbourportraits)"), p("ot", "Wedding", "Somebody Else")];
    expect(matchProjects("Dylan Castell/Exports/''HLF''.mp4", dylan).map((m) => m.project.id)).toEqual(["dy"]);
  });
  it("lists what's waiting for a review, latest first", () => {
    const w = [p("a", "A", "", "first done"), p("b", "B", "", "In Progress"), p("c", "C", "", "done")];
    w[0].lastEdited = "2026-12-01"; w[2].lastEdited = "2026-12-05";
    expect(waitingForReview(w).map((x) => x.id)).toEqual(["c", "a"]);
  });
  it("offers one-name matches last, and nothing when nothing fits", () => {
    expect(ids("Vada and Corin.mov").slice(-1)[0]).toBe("lg");
    expect(ids("C0001.mp4")).toEqual([]);
  });
});

describe("coupleWords", () => {
  it("takes the couple's names from a render's file name, without the film type or version", () => {
    expect(coupleWords("VADA & CORIN HLF FINAL.mp4")).toEqual(["vada", "corin"]);
    expect(coupleWords("Vada & Corin hlf revision done.mov")).toEqual(["vada", "corin"]);
    expect(coupleWords("Jude & Silas HLF .mp4")).toEqual(["jude", "silas"]);
  });
  it("finds nothing to search for in a file without names", () => {
    expect(coupleWords("REEL.mp4")).toEqual([]);
    expect(coupleWords("hlf.mp4")).toEqual([]);
  });
});
