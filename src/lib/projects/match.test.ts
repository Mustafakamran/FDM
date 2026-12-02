import { describe, expect, it } from "vitest";
import { matchStrength, normalizeName, safeFolderName } from "./match";

describe("normalizeName", () => {
  it("drops filler, digits, brackets and dedupes", () => {
    expect(normalizeName("10.03 Manny and Gwen wedding raw")).toEqual(["manny", "gwen"]);
    expect(normalizeName("Khora_Mauricio_2026")).toEqual(["khora", "mauricio"]);
    expect(normalizeName("Ann (draft) Ann")).toEqual(["ann"]);
  });
  it("maps & and + to filler 'and'", () => {
    expect(normalizeName("A+B & C")).toEqual([]);
    expect(normalizeName("Manny & Gwen")).toEqual(["manny", "gwen"]);
  });
  it("handles empty input", () => {
    expect(normalizeName("")).toEqual([]);
  });
});

describe("matchStrength", () => {
  it("strong when both partners present", () => {
    expect(matchStrength("Wedding of Manny & Gwen RAW", "10.03 Manny and Gwen wedding raw")).toBe("strong");
    expect(matchStrength("Khora & Mauricio", "Khora_Mauricio_2026")).toBe("strong");
    expect(matchStrength("Sharin and Ahmed (Pakistani wedding)w", "Sharin & Ahmed")).toBe("strong");
  });
  it("partial on a single shared token", () => {
    expect(matchStrength("Khora & Mauricio", "Khora")).toBe("partial");
  });
  it("none otherwise", () => {
    expect(matchStrength("Khora & Mauricio", "Lauren & Joseph")).toBe("none");
    expect(matchStrength("", "Khora")).toBe("none");
    expect(matchStrength("Khora", "")).toBe("none");
  });
  it("single-token notion name is never strong", () => {
    expect(matchStrength("Khora", "Khora wedding")).toBe("partial");
  });
});

describe("safeFolderName", () => {
  it("replaces illegal chars and trims trailing dots/spaces", () => {
    expect(safeFolderName('Jo/Ann: "Best" day?. ')).toBe("Jo-Ann- -Best- day-");
  });
  it("collapses runs of spaces", () => {
    expect(safeFolderName("a    b")).toBe("a b");
  });
  it("falls back to Untitled", () => {
    expect(safeFolderName("")).toBe("Untitled");
    expect(safeFolderName("  . . ")).toBe("Untitled");
  });
  it("truncates to 120 chars", () => {
    expect(safeFolderName("x".repeat(300))).toHaveLength(120);
  });
});
