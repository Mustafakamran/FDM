import { describe, it, expect } from "vitest";
import { splitComments } from "./renders";

const card = { accountManagerIds: ["am"], assigneeIds: ["ed"], rawLinks: ["https://www.dropbox.com/scl/fo/raw/x?rlkey=r&dl=0"], briefLinks: [] };
const box = (id: string, st = "1") => `https://www.dropbox.com/scl/fo/${id}/x?rlkey=k&st=${st}&dl=0`;
const day = (n: number) => `2026-12-${String(n).padStart(2, "0")}T10:00:00.000Z`;

describe("splitComments", () => {
  it("knows who shared a link through FDM by the name they gave there", () => {
    const named = { ...card, accountManagerNames: ["Tobin Ray"], assigneeNames: ["Corin Vale"] };
    const out = splitComments(named, [
      { url: box("cut"), authorId: "", author: "Corin", fdm: true, at: day(2) },
      { url: box("raw2"), authorId: "", author: "Tobin", fdm: true, at: day(3) },
      { url: box("other"), authorId: "", author: "Tob", fdm: true, at: day(1) },
    ]);
    expect(out.renders.map((r) => [r.url, r.by])).toEqual([[box("cut"), "Corin"], [box("other"), "Tob"]]);
    expect(out.footage.map((l) => l.url)).toEqual([box("raw2")]);
  });

  it("takes links from the editor and teammates as deliveries, newest first, and the manager's as footage", () => {
    const { footage, renders } = splitComments(card, [
      { url: "https://we.tl/t-more", authorId: "am", at: day(1) },
      { url: box("v1"), authorId: "ed", author: "Maren", at: day(2) },
      { url: box("v2"), authorId: "ops", author: "Tobin", at: day(3), note: "shorter now" },
    ]);
    expect(footage.map((l) => l.url)).toEqual(["https://we.tl/t-more"]);
    expect(renders.map((r) => [r.url, r.by, r.note])).toEqual([[box("v2"), "Tobin", "shorter now"], [box("v1"), "Maren", ""]]);
  });

  it("the same link posted again is one delivery with the newer time", () => {
    const { renders } = splitComments(card, [
      { url: box("v1", "aaa"), authorId: "ed", author: "Maren", at: day(2), note: "uploading" },
      { url: box("v2"), authorId: "ed", author: "Maren", at: day(3) },
      { url: box("v1", "bbb"), authorId: "ops", author: "Tobin", at: day(4) },
    ]);
    expect(renders.map((r) => [r.by, r.at, r.note])).toEqual([["Tobin", Date.parse(day(4)), "uploading"], ["Maren", Date.parse(day(3)), ""]]);
  });

  it("a manager passing the editor's link on doesn't make it footage, nor the other way round", () => {
    const out = splitComments(card, [
      { url: box("v1"), authorId: "ed", at: day(2) }, { url: box("v1"), authorId: "am", at: day(3) },
      { url: box("more"), authorId: "am", at: day(4) }, { url: box("more"), authorId: "ed", at: day(5) },
    ]);
    expect(out.renders.map((r) => r.url)).toEqual([box("v1")]);
    expect(out.footage.map((l) => l.url)).toEqual([box("more")]);
  });

  it("leaves out the card's own footage and links that hold no files", () => {
    const { renders } = splitComments(card, [
      { url: "https://www.dropbox.com/scl/fo/raw/x?rlkey=r&st=zz&dl=0", authorId: "ed", at: day(2) },
      { url: "https://youtu.be/abc", authorId: "ed", at: day(2) },
    ]);
    expect(renders).toEqual([]);
  });
});
