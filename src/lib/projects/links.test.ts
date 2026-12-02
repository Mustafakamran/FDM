import { describe, expect, it } from "vitest";
import { classifyLink, driveFolderId } from "./links";

describe("classifyLink", () => {
  it("classifies known hosts incl. subdomains", () => {
    expect(classifyLink("https://www.dropbox.com/scl/fo/a?rlkey=x")).toBe("dropbox");
    expect(classifyLink("https://db.tt/abc")).toBe("dropbox");
    expect(classifyLink("https://drive.google.com/drive/folders/abc")).toBe("drive");
    expect(classifyLink("https://docs.google.com/document/d/abc")).toBe("drive");
    expect(classifyLink("https://we.tl/t-abc")).toBe("wetransfer");
    expect(classifyLink("https://wetransfer.com/downloads/x")).toBe("wetransfer");
    expect(classifyLink("https://mega.nz/folder/x#k")).toBe("mega");
    expect(classifyLink("https://mega.io/x")).toBe("mega");
    expect(classifyLink("https://app.frame.io/reviews/x")).toBe("frameio");
    expect(classifyLink("https://f.io/x")).toBe("frameio");
    expect(classifyLink("https://www.filemail.com/d/x")).toBe("filemail");
  });
  it("returns other for unknown, lookalike or unparsable", () => {
    expect(classifyLink("https://example.com/x")).toBe("other");
    expect(classifyLink("https://notdropbox.com/x")).toBe("other");
    expect(classifyLink("not a url")).toBe("other");
    expect(classifyLink("")).toBe("other");
  });
});

describe("driveFolderId", () => {
  it("extracts from /folders/<id>", () => {
    expect(driveFolderId("https://drive.google.com/drive/folders/1W3Hm9sqzJI_lQuhXkdtjfoFnHJyiZ-Nh?usp=drive_link")).toBe("1W3Hm9sqzJI_lQuhXkdtjfoFnHJyiZ-Nh");
    expect(driveFolderId("https://drive.google.com/drive/u/2/folders/abc_123")).toBe("abc_123");
  });
  it("extracts from ?id=", () => {
    expect(driveFolderId("https://drive.google.com/open?id=abc-123")).toBe("abc-123");
  });
  it("returns null for file links and non-Drive URLs", () => {
    expect(driveFolderId("https://drive.google.com/file/d/abc/view")).toBeNull();
    expect(driveFolderId("https://example.com/folders/abc")).toBeNull();
    expect(driveFolderId("garbage")).toBeNull();
  });
});
