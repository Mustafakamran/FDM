import { describe, it, expect } from "vitest";
import { applySearchFilters, NO_FILTERS, activeFilterCount } from "./search-filters";

const now = new Date("2026-12-11T12:00:00Z");
const hit = (Name: string, IsDir: boolean, ModTime: string, AccountId: string) =>
  ({ Name, IsDir, ModTime, AccountId, Path: Name, Size: 1, MimeType: "" }) as never;
const hits = [
  hit("Devin Larson", true, "2026-12-11T09:00:00Z", "dropbox_p"),
  hit("Phoebe & Devin.mp4", false, "2026-12-08T09:00:00Z", "drive_p"),
  hit("Devin brief.pdf", false, "2026-11-20T09:00:00Z", "drive_p"),
  hit("Devin stills.zip", false, "2025-06-01T09:00:00Z", "dropbox_t"),
  hit("devin.jpg", false, "", "dropbox_t"),
];
const names = (r: { Name: string }[]) => r.map((h) => h.Name);

describe("search filters", () => {
  it("no filters keeps everything", () => {
    expect(applySearchFilters(hits, NO_FILTERS, now)).toHaveLength(5);
    expect(activeFilterCount(NO_FILTERS)).toBe(0);
  });
  it("by drive (one or several)", () => {
    expect(names(applySearchFilters(hits, { ...NO_FILTERS, accounts: ["drive_p"] }, now))).toEqual(["Phoebe & Devin.mp4", "Devin brief.pdf"]);
    expect(applySearchFilters(hits, { ...NO_FILTERS, accounts: ["drive_p", "dropbox_p"] }, now)).toHaveLength(3);
  });
  it("by type", () => {
    expect(names(applySearchFilters(hits, { ...NO_FILTERS, kind: "folder" }, now))).toEqual(["Devin Larson"]);
    expect(names(applySearchFilters(hits, { ...NO_FILTERS, kind: "video" }, now))).toEqual(["Phoebe & Devin.mp4"]);
    expect(names(applySearchFilters(hits, { ...NO_FILTERS, kind: "document" }, now))).toEqual(["Devin brief.pdf"]);
    expect(names(applySearchFilters(hits, { ...NO_FILTERS, kind: "archive" }, now))).toEqual(["Devin stills.zip"]);
    expect(names(applySearchFilters(hits, { ...NO_FILTERS, kind: "image" }, now))).toEqual(["devin.jpg"]);
  });
  it("by when it was modified (unknown dates drop out of a time filter)", () => {
    expect(names(applySearchFilters(hits, { ...NO_FILTERS, modified: "today" }, now))).toEqual(["Devin Larson"]);
    expect(applySearchFilters(hits, { ...NO_FILTERS, modified: "7d" }, now)).toHaveLength(2);
    expect(applySearchFilters(hits, { ...NO_FILTERS, modified: "30d" }, now)).toHaveLength(3);
    expect(applySearchFilters(hits, { ...NO_FILTERS, modified: "year" }, now)).toHaveLength(3);
  });
  it("filters combine, and count as active", () => {
    const f = { accounts: ["drive_p"], kind: "video" as const, modified: "7d" as const };
    expect(names(applySearchFilters(hits, f, now))).toEqual(["Phoebe & Devin.mp4"]);
    expect(activeFilterCount(f)).toBe(3);
  });
});
