import { describe, expect, it } from "vitest";
import { fileKind, fileType, projectApp, projectAppByName, typeText } from "./file-types";

describe("typeText (Type column)", () => {
  it("shows the upper-case extension for files", () => {
    expect(typeText("clip.mp4", false)).toBe("MP4");
    expect(typeText("A001.R3D", false)).toBe("R3D");
    expect(typeText("archive.tar.gz", false)).toBe("GZ");
  });
  it("says Folder for directories regardless of name", () => {
    expect(typeText("photos.jpg", true)).toBe("Folder");
  });
  it("falls back to File when there is no extension", () => {
    expect(typeText("README", false)).toBe("File");
    expect(typeText("trailing.", false)).toBe("File");
  });
  it("treats a leading-dot name as having no extension", () => {
    expect(typeText(".DS_Store", false)).toBe("File");
  });
});

describe("fileType", () => {
  it("keeps the category label for grouping and exposes ext", () => {
    const t = fileType("shot.JPG", false);
    expect(t.label).toBe("Image");
    expect(t.ext).toBe("JPG");
  });
  it("uses the extension as label for unknown types", () => {
    const t = fileType("look.cube", false);
    expect(t.label).toBe("CUBE");
    expect(t.ext).toBe("CUBE");
  });
  it("folders have no ext", () => {
    expect(fileType("x", true)).toMatchObject({ label: "Folder", ext: "" });
  });
});

describe("fileKind (icon glyph)", () => {
  it("maps known extensions to a kind", () => {
    expect(fileKind("a.braw")).toBe("video");
    expect(fileKind("a.wav")).toBe("audio");
    expect(fileKind("a.pdf")).toBe("pdf");
    expect(fileKind("a.zip")).toBe("archive");
  });
  it("falls back to other", () => {
    expect(fileKind("a.xyz")).toBe("other");
    expect(fileKind("noext")).toBe("other");
  });
});

describe("project files", () => {
  it("know which editing app they belong to", () => {
    expect(projectApp("Wedding.prproj")?.mark).toBe("pr");
    expect(projectApp("Wedding.prproj")?.label).toBe("PROJ");
    expect(projectApp("Iris & AJ.drp")?.app).toBe("DaVinci Resolve");
    expect(projectApp("cut.fcpxml")?.mark).toBe("fcp");
    expect(projectApp("comp.aep")?.mark).toBe("ae");
    expect(projectApp("notes.xml")).toBeNull();
    expect(projectAppByName("Final Cut Pro 7 XML")?.mark).toBe("fcp");
  });
  it("are labelled Project", () => {
    expect(fileType("a.drp", false).label).toBe("Project");
    expect(fileKind("a.prproj")).toBe("project");
  });
});
