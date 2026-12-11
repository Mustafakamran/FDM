import { describe, it, expect } from "vitest";
import { docKind, docTooBig, prettyJson, sheetRows } from "./doc-preview";

describe("docKind", () => {
  it("knows documents, sheets, text and fonts", () => {
    expect(docKind("Contract.DOCX")).toBe("docx");
    expect(docKind("budget.xlsx")).toBe("sheet");
    expect(docKind("old.xls")).toBe("sheet");
    expect(docKind("shotlist.csv")).toBe("sheet");
    expect(docKind("notes.txt")).toBe("text");
    expect(docKind("README.md")).toBe("text");
    expect(docKind("captions.srt")).toBe("text");
    expect(docKind("project.json")).toBe("text");
    expect(docKind("Brand.otf")).toBe("font");
    expect(docKind("Wedding.drp")).toBe("project");
    expect(docKind("Edit.prproj")).toBe("project");
    expect(docKind("Cut.fcpxml")).toBe("project");
    expect(docKind("export.xml")).toBe("project");
    expect(docKind("clip.mov")).toBeNull();
    expect(docKind("deck.pptx")).toBeNull();
  });
});

describe("docTooBig", () => {
  it("caps whole-file formats but not text (text reads only its start)", () => {
    expect(docTooBig("docx", 41 * 1024 * 1024)).toBe(true);
    expect(docTooBig("docx", 2 * 1024 * 1024)).toBe(false);
    expect(docTooBig("text", 5 * 1024 * 1024 * 1024)).toBe(false);
  });
});

describe("prettyJson", () => {
  it("indents valid JSON and leaves anything else alone", () => {
    expect(prettyJson('{"a":1}')).toBe('{\n  "a": 1\n}');
    expect(prettyJson("not json")).toBe("not json");
  });
});

describe("sheetRows", () => {
  it("pads short rows and caps rows and columns", () => {
    const rows = [["a", "b"], ["c"], ["d", "e", "f"]];
    const out = sheetRows(rows, 2, 2);
    expect(out.rows).toEqual([["a", "b"], ["c", ""]]);
    expect(out.cols).toBe(2);
    expect(out.moreRows).toBe(true);
    expect(out.moreCols).toBe(true);
  });
});
