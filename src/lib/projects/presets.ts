import { loadJson, saveJson } from "../persisted";
import { cleanFilters, filterActive, type Filter } from "./filters";

/** A set of filters the user named, like a view tab in Notion. FDM ships none. */
export interface Preset { id: string; name: string; filters: Filter[] }
/** The presets in their order, and the one that's open (null: none). */
export interface Presets { list: Preset[]; active: string | null }

const KEY = "projects_presets";
const ACTIVE_KEY = "projects_preset";

/** What was saved, whatever an older version left there. */
export function loadPresets(): Presets {
  const v = loadJson<unknown>(KEY, []);
  const list = (Array.isArray(v) ? v : [])
    .filter((p) => p && typeof p.id === "string" && typeof p.name === "string")
    .map((p): Preset => ({ id: p.id, name: p.name, filters: cleanFilters(p.filters) }));
  const active = loadJson<unknown>(ACTIVE_KEY, null);
  return { list, active: list.some((p) => p.id === active) ? (active as string) : null };
}

export function savePresets(p: Presets): void {
  saveJson(KEY, p.list);
  saveJson(ACTIVE_KEY, p.active);
}

/** Whether two lists narrow the page the same way: order and half-made filters don't matter. */
export function sameFilters(a: Filter[], b: Filter[]): boolean {
  const said = (l: Filter[]) =>
    l.filter(filterActive)
      .map((f) => JSON.stringify([f.prop, f.op, f.op === "is" || f.op === "not" ? [[...f.values].sort(), f.values[0] === "custom" ? [f.from ?? "", f.to ?? ""] : 0] : 0]))
      .sort().join("\n");
  return said(a) === said(b);
}

/** The list with one preset put next to another: before it, or after it. */
export function placePreset(list: Preset[], id: string, next: string, side: "before" | "after"): Preset[] {
  const moved = list.find((p) => p.id === id);
  const rest = list.filter((p) => p.id !== id);
  const at = rest.findIndex((p) => p.id === next);
  if (!moved || at < 0) return list;
  rest.splice(side === "before" ? at : at + 1, 0, moved);
  return rest;
}

/** The list with one preset moved a place. */
export function movePreset(list: Preset[], id: string, by: -1 | 1): Preset[] {
  const at = list.findIndex((p) => p.id === id);
  const to = at + by;
  if (at < 0 || to < 0 || to >= list.length) return list;
  const out = [...list];
  [out[at], out[to]] = [out[to], out[at]];
  return out;
}
