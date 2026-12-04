import { describe, it, expect } from "vitest";
import { clientTokens, matchClient, coupleKey, isMiscEntry, isWorkingFolder, displayDriveName, sameDrive, preferredDriveName } from "./couples";

describe("clientTokens", () => {
  it("drops filler words, case and punctuation", () => {
    expect(clientTokens("Aloha Media Production")).toEqual(["aloha"]);
    expect(clientTokens("aloha media")).toEqual(["aloha"]);
    expect(clientTokens("Mao Granada")).toEqual(["granada", "mao"]);
    expect(clientTokens("Sharp Films, LLC")).toEqual(["sharp"]);
  });
});

describe("matchClient", () => {
  it("maps differently spelled client folders to the Notion client", () => {
    expect(matchClient("Aloha media", ["Aloha Media Production", "Devin Larson"])).toBe("Aloha Media Production");
    expect(matchClient("aloha MEDIA production", ["Aloha Media Production"])).toBe("Aloha Media Production");
    expect(matchClient("Mao Granada", ["Mao Granada"])).toBe("Mao Granada");
  });
  it("refuses ambiguous or unknown folders", () => {
    expect(matchClient("Texas", ["Texas Brains", "Texas Ranch"])).toBeNull();
    expect(matchClient("Stefan & Heimpal", ["Mao Granada"])).toBeNull();
    expect(matchClient("", ["Mao Granada"])).toBeNull();
  });
  it("prefers an exact token match over a subset", () => {
    expect(matchClient("Texas Brains", ["Texas", "Texas Brains"])).toBe("Texas Brains");
  });
});

describe("coupleKey", () => {
  it("ignores order and deliverable words", () => {
    expect(coupleKey("Pablo & Emma")).toBe("emma+pablo");
    expect(coupleKey("Emma & Pablo 2 Social Media Reels")).toBe("emma+pablo");
    expect(coupleKey("Emma & Pablo - June 26th 2026")).toBe("emma+pablo");
    expect(coupleKey("10.03 Khora and Mauricio wedding raw")).toBe("khora+mauricio");
    expect(coupleKey("Gabby & Leo | premiere pro")).toBe("gabby+leo");
    expect(coupleKey("TY + JESS SUPER 8 REEL")).toBe("jess+ty");
    expect(coupleKey("Sharin and Ahmed (Pakistani wedding)")).toBe("ahmed+sharin");
  });
  it("falls back to name tokens without a connector", () => {
    expect(coupleKey("Szurek Wedding'26")).toBe("szurek");
  });
});

describe("isMiscEntry", () => {
  it("flags apps, installers and tooling", () => {
    expect(isMiscEntry("Adobe Premiere Pro 2026.app")).toBe(true);
    expect(isMiscEntry("Start_Here_Mac.app")).toBe(true);
    expect(isMiscEntry("Adobe Premiere Pro 2026")).toBe(true);
    expect(isMiscEntry("Install.dmg")).toBe(true);
    expect(isMiscEntry("$RECYCLE.BIN")).toBe(true);
    expect(isMiscEntry("Aloha media")).toBe(false);
  });
});

describe("displayDriveName", () => {
  it("writes drive names one consistent way", () => {
    expect(displayDriveName("alabama 2tb")).toBe("Alabama 2TB");
    expect(displayDriveName("New York 2Tb X")).toBe("New York 2TB X");
    expect(displayDriveName("ohio 8TB")).toBe("Ohio 8TB");
    expect(displayDriveName("downloading PC 2")).toBe("Downloading PC 2");
    expect(displayDriveName("extreme pro")).toBe("Extreme Pro");
    expect(displayDriveName("Montana 2 2")).toBe("Montana 2 2");
    expect(displayDriveName("  texas   2 tb ")).toBe("Texas 2 TB");
    expect(displayDriveName("SSD 500gb")).toBe("SSD 500GB");
  });
});

describe("isWorkingFolder", () => {
  it("matches working-folder words", () => {
    expect(isWorkingFolder("renders shawyz")).toBe(true);
    expect(isWorkingFolder("Reference")).toBe(true);
    expect(isWorkingFolder("srt")).toBe(true);
    expect(isWorkingFolder("Nicole + Michael")).toBe(false);
  });
});

describe("drive names", () => {
  it("match whatever the spacing or case (exFAT labels can't fit 'Virginia 2 2')", () => {
    expect(sameDrive("Virginia2 2", "Virginia 2 2")).toBe(true);
    expect(sameDrive("virginia 2 2 ", "VIRGINIA22")).toBe(true);
    expect(sameDrive("Virginia 2", "Virginia 2 2")).toBe(false);
    expect(sameDrive("", "  ")).toBe(false);
  });

  it("show the Notion spelling when a card names the drive differently", () => {
    expect(preferredDriveName("Virginia2 2", ["Ohio 8TB", "Virginia 2 2", "virginia 2 2"])).toBe("Virginia 2 2");
    expect(preferredDriveName("alabama 2tb", [])).toBe("Alabama 2TB");
  });
});
