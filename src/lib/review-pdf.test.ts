import { describe, it, expect } from "vitest";
import { buildReviewPdf, pdfAccent } from "./review-pdf";

const base = { fileName: "Film.mp4", source: "Dropbox · Marlin", status: "in_progress" as const, accent: "#3b5bdb", date: new Date(2026, 11, 11) };

describe("review PDF", () => {
  it("fits several text notes on one page", () => {
    const notes = Array.from({ length: 6 }, (_, i) => ({ time: i * 10, text: `Note ${i}` }));
    expect(buildReviewPdf({ ...base, notes }).getNumberOfPages()).toBe(1);
  });
  it("still makes a page with no notes", () => {
    expect(buildReviewPdf({ ...base, notes: [] }).getNumberOfPages()).toBe(1);
  });
  it("prints a light (dark-theme) accent as ink, keeps real colours", () => {
    expect(pdfAccent("#f3f3f3")).toBe("#1f1f23");
    expect(pdfAccent("rgb(59, 91, 219)")).toBe("#3b5bdb");
    expect(pdfAccent("")).toBe("#1f1f23");
  });
});
