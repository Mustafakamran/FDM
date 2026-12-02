import { describe, expect, it } from "vitest";
import { matchStrength, normalizeName, safeFolderName, sameClientFolder } from "./match";

describe("unicode normalization (NFC / NFD)", () => {
  const nfc = "José & Zoë";
  const nfd = "José and Zoë wedding";
  it("an NFD folder name matches its NFC Notion name", () => {
    expect(normalizeName(nfd)).toEqual(normalizeName(nfc));
    expect(matchStrength(nfc, nfd)).toBe("strong");
  });
  it("safeFolderName outputs NFC", () => {
    expect(safeFolderName("José")).toBe("José");
  });
  it("sameClientFolder compares NFC, trimmed, case-insensitive; blank never matches", () => {
    expect(sameClientFolder("rené films", "René Films ")).toBe(true);
    expect(sameClientFolder("René Films", "Other")).toBe(false);
    expect(sameClientFolder("Untitled", "")).toBe(false);
    expect(sameClientFolder("Jo-Ann", "Jo/Ann")).toBe(true);
  });
});

describe("safeFolderName hardening", () => {
  it("strips control characters", () => {
    expect(safeFolderName("a\u0000b\tc\u007f")).toBe("abc");
  });
  it("avoids Windows reserved names, with or without an extension", () => {
    expect(safeFolderName("CON")).toBe("CON_");
    expect(safeFolderName("nul")).toBe("nul_");
    expect(safeFolderName("com1.txt")).toBe("com1_.txt");
    expect(safeFolderName("LPT9")).toBe("LPT9_");
    expect(safeFolderName("Console")).toBe("Console");
    expect(safeFolderName("COM10")).toBe("COM10");
  });
  it("never splits a surrogate pair when truncating", () => {
    const out = safeFolderName("a" + "\u{1F600}".repeat(200));
    expect(Array.from(out)).toHaveLength(120);
    expect(out.endsWith("\u{1F600}")).toBe(true);
  });
  it("trims leading spaces too", () => {
    expect(safeFolderName("   Ana & Ben")).toBe("Ana & Ben");
  });
});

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
