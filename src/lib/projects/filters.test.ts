import { describe, it, expect } from "vitest";
import { applyFilters, choicesFor, cleanFilters, type Filter } from "./filters";
import type { Row } from "../../components/projects/model";
import type { NotionProject } from "../tauri/projects";

const row = (id: string, p: Partial<NotionProject>): Row => ({
  p: { id, name: id, client: "", rawLinks: [], briefLinks: [], accountManagerIds: [], accountManagerNames: [], assigneeIds: [], progress: "", hardDrives: [], sizeGb: null, date: null, url: "", ...p },
  stage: "editor", state: { stage: "editor", action: { kind: "none", label: "" } }, presence: [], review: null, upload: null, uploads: [],
} as Row);
const rows = [
  row("a", { progress: "done", client: "Lumen Media", assigneeNames: ["Maren", "Tobin"], startDate: "2026-12-19" }),
  row("b", { progress: "In Progress", client: "Kestrel Films", assigneeNames: ["Tobin"], startDate: "2026-12-12T22:00:00.000+05:00" }),
  row("c", { progress: "copying ", client: "Lumen Media", startDate: null }),
];
const NOW = new Date(2026, 11, 19, 15);
const ids = (f: Filter[]) => applyFilters(rows, f, NOW).map((r) => r.p.id);

describe("applyFilters", () => {
  it("is any of, is not, empty and not empty, and every filter has to match", () => {
    expect(ids([{ prop: "progress", op: "is", values: ["done", "copying"] }])).toEqual(["a", "c"]);
    expect(ids([{ prop: "progress", op: "not", values: ["done"] }])).toEqual(["b", "c"]);
    expect(ids([{ prop: "assignee", op: "is", values: ["tobin"] }])).toEqual(["a", "b"]);
    expect(ids([{ prop: "assignee", op: "empty", values: [] }])).toEqual(["c"]);
    expect(ids([{ prop: "assignee", op: "filled", values: [] }, { prop: "client", op: "is", values: ["kestrel films"] }])).toEqual(["b"]);
  });

  it("a filter with nothing picked yet hides nothing", () => {
    expect(ids([{ prop: "client", op: "is", values: [] }, { prop: "start", op: "is", values: ["custom"] }])).toEqual(["a", "b", "c"]);
  });

  it("dates: named ranges and your own, both ends included", () => {
    expect(ids([{ prop: "start", op: "is", values: ["today"] }])).toEqual(["a"]);
    expect(ids([{ prop: "start", op: "is", values: ["month"] }])).toEqual(["a", "b"]);
    expect(ids([{ prop: "start", op: "is", values: ["last-month"] }])).toEqual([]);
    expect(ids([{ prop: "start", op: "is", values: ["custom"], from: "2026-12-19" }])).toEqual(["a"]);
    expect(ids([{ prop: "start", op: "is", values: ["custom"], to: "2026-12-18" }])).toEqual(["b"]);
  });
});

describe("choicesFor", () => {
  it("counts what's on the page, and lists statuses in Notion's order without the ones that never show", () => {
    expect(choicesFor("client", rows)).toEqual([{ value: "kestrel films", label: "Kestrel Films", count: 1 }, { value: "lumen media", label: "Lumen Media", count: 2 }]);
    const st = (name: string, group: string) => ({ name, color: "", group });
    const got = choicesFor("progress", rows, [st("copying ", "To-do"), st("on Hold", "To-do"), st("In Progress", "In progress"), st("Lost", "Complete"), st("done", "Complete")]);
    expect(got.map((c) => [c.label, c.count, c.group])).toEqual([["copying", 1, "To-do"], ["on Hold", 0, "To-do"], ["In Progress", 1, "In progress"], ["done", 1, "Complete"]]);
  });
});

it("cleanFilters drops anything it doesn't know", () => {
  const ok: Filter = { prop: "client", op: "is", values: ["x"] };
  expect(cleanFilters([ok, { prop: "gone", op: "is", values: [] }, null, 3])).toEqual([ok]);
  expect(cleanFilters("nope")).toEqual([]);
});
