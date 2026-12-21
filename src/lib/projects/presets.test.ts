import { beforeEach, describe, expect, it } from "vitest";
import { loadPresets, movePreset, placePreset, sameFilters, savePresets, type Preset } from "./presets";
import type { Filter } from "./filters";

const client: Filter = { prop: "client", op: "is", values: ["lumen media", "kestrel films"] };
const soon: Filter = { prop: "date", op: "is", values: ["next-week"] };
const list: Preset[] = ["a", "b", "c"].map((id) => ({ id, name: id, filters: [client] }));

beforeEach(() => localStorage.clear());

describe("presets", () => {
  it("starts with none, and gives back what was saved", () => {
    expect(loadPresets()).toEqual({ list: [], active: null });
    savePresets({ list, active: "b" });
    expect(loadPresets()).toEqual({ list, active: "b" });
  });

  it("survives broken storage and an open preset that's gone", () => {
    localStorage.setItem("projects_presets", JSON.stringify([null, { id: "x" }, { id: "y", name: "Y", filters: [{ prop: "nope" }, client] }]));
    localStorage.setItem("projects_preset", JSON.stringify("gone"));
    expect(loadPresets()).toEqual({ list: [{ id: "y", name: "Y", filters: [client] }], active: null });
  });

  it("order and empty filters don't count as a change; values, conditions and dates do", () => {
    expect(sameFilters([client, soon], [soon, { ...client, values: [...client.values].reverse() }])).toBe(true);
    expect(sameFilters([client], [client, { prop: "drive", op: "is", values: [] }])).toBe(true);
    expect(sameFilters([client], [{ ...client, op: "not" }])).toBe(false);
    expect(sameFilters([{ ...soon, values: ["custom"], from: "2026-12-01" }], [{ ...soon, values: ["custom"], from: "2026-12-02" }])).toBe(false);
  });

  it("goes right before or after another", () => {
    expect(placePreset(list, "c", "a", "before").map((p) => p.id)).toEqual(["c", "a", "b"]);
    expect(placePreset(list, "a", "b", "after").map((p) => p.id)).toEqual(["b", "a", "c"]);
    expect(placePreset(list, "a", "gone", "after")).toBe(list);
  });

  it("moves one place, and stays put at the ends", () => {
    expect(movePreset(list, "a", 1).map((p) => p.id)).toEqual(["b", "a", "c"]);
    expect(movePreset(list, "a", -1)).toBe(list);
    expect(movePreset(list, "c", 1)).toBe(list);
  });
});
