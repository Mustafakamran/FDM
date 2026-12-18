import { describe, it, expect } from "vitest";
import { cleanSetup, moveColumn, shownColumns, slideColumns, DEFAULT_SETUP, type ColumnId } from "./columns";

const cols = (["name", "client", "stage", "status"] as ColumnId[]).map((id, i) => ({ id, w: [200, 100, 60, 120][i] }));

describe("slideColumns", () => {
  it("a column follows the pointer, and others make room once it passes their middle", () => {
    expect(slideColumns(cols, "client", 20)).toEqual({ shift: { client: 20 }, settle: 0, before: "client" });
    expect(slideColumns(cols, "client", 40)).toEqual({ shift: { client: 40, stage: -100 }, settle: 60, before: "status" });
    expect(slideColumns(cols, "client", 130)).toEqual({ shift: { client: 130, stage: -100, status: -100 }, settle: 180, before: null });
  });

  it("goes the other way too, and never over the project's name or past the end", () => {
    expect(slideColumns(cols, "status", -70)).toEqual({ shift: { status: -70, stage: 120 }, settle: -60, before: "stage" });
    expect(slideColumns(cols, "status", -900)).toEqual({ shift: { status: -160, stage: 120, client: 120 }, settle: -160, before: "client" });
    expect(slideColumns(cols, "client", 900).shift.client).toBe(180);
  });

  it("lands where moveColumn puts it", () => {
    const { before } = slideColumns(cols, "client", 40);
    expect(moveColumn(DEFAULT_SETUP, "client", before).order.slice(0, 4)).toEqual(["name", "stage", "client", "status"]);
  });
});

it("a saved setup keeps its order, drops what's gone, and gains new columns", () => {
  const s = cleanSetup({ order: ["status", "gone", "client"], widths: { client: 5, gone: 9, status: 200 }, hidden: ["links", "name"] });
  expect(s.order[0]).toBe("name");
  expect(s.order.indexOf("status")).toBeLessThan(s.order.indexOf("client"));
  expect(s.order).toHaveLength(DEFAULT_SETUP.order.length);
  expect(s.widths).toEqual({ client: 70, status: 200 });
  expect(shownColumns(s).some((c) => c.id === "links" || c.id === "name")).toBe(true);
  expect(s.hidden).toEqual(["links"]);
});
