import { loadJson, saveJson } from "../persisted";
import type { SortKey } from "./views";

export type ColumnId = "name" | "client" | "stage" | "status" | "render" | "assignee" | "manager" | "start" | "approved" | "drive" | "links" | "review" | "edited";
export interface Column { id: ColumnId; label: string; width: number; min: number; sort?: SortKey; descFirst?: boolean }

/** Every column, in the order the table starts with. */
export const COLUMNS: Column[] = [
  { id: "name", label: "Project", width: 230, min: 120, sort: "name" },
  { id: "client", label: "Client", width: 150, min: 70, sort: "client" },
  { id: "stage", label: "Stage", width: 120, min: 70, sort: "stage" },
  { id: "status", label: "Notion status", width: 156, min: 80 },
  { id: "render", label: "Latest render", width: 136, min: 84, sort: "render", descFirst: true },
  { id: "assignee", label: "Assignee", width: 140, min: 70, sort: "assignee" },
  { id: "manager", label: "Account manager", width: 146, min: 70, sort: "manager" },
  { id: "start", label: "Start date", width: 104, min: 70, sort: "start", descFirst: true },
  { id: "approved", label: "Approved date", width: 124, min: 70, sort: "approved", descFirst: true },
  { id: "drive", label: "Drive", width: 140, min: 70, sort: "drive" },
  { id: "links", label: "Links", width: 112, min: 60 },
  { id: "review", label: "Last review", width: 142, min: 80, sort: "review", descFirst: true },
  { id: "edited", label: "Edited", width: 104, min: 70, sort: "edited", descFirst: true },
];
const BY_ID = new Map(COLUMNS.map((c) => [c.id, c]));
const MAX = 640;

/** How this computer's table is set up. The project's name always comes first, and always shows. */
export interface ColumnSetup { order: ColumnId[]; widths: Partial<Record<ColumnId, number>>; hidden: ColumnId[] }
export const DEFAULT_SETUP: ColumnSetup = { order: COLUMNS.map((c) => c.id), widths: {}, hidden: [] };

const KEY = "projects_table_columns";
export const saveSetup = (s: ColumnSetup) => saveJson(KEY, s);
export const loadSetup = () => cleanSetup(loadJson<unknown>(KEY, null));

/** A saved setup made safe: unknown columns dropped, new ones added where they'd start. */
export function cleanSetup(v: unknown): ColumnSetup {
  const s = (v && typeof v === "object" ? v : {}) as Partial<ColumnSetup>;
  const order = [...new Set(Array.isArray(s.order) ? s.order : [])].filter((id) => BY_ID.has(id) && id !== "name");
  DEFAULT_SETUP.order.forEach((id, i) => {
    if (id !== "name" && !order.includes(id)) order.splice(Math.min(i - 1, order.length), 0, id);
  });
  const widths: ColumnSetup["widths"] = {};
  for (const [id, w] of Object.entries(s.widths ?? {})) if (BY_ID.has(id as ColumnId) && typeof w === "number") widths[id as ColumnId] = clampWidth(id as ColumnId, w);
  return { order: ["name", ...order], widths, hidden: (Array.isArray(s.hidden) ? s.hidden : []).filter((id) => BY_ID.has(id) && id !== "name") };
}

export function clampWidth(id: ColumnId, w: number): number {
  return Math.round(Math.min(MAX, Math.max(BY_ID.get(id)?.min ?? 60, Number.isFinite(w) ? w : 0)));
}
export const widthOf = (s: ColumnSetup, id: ColumnId) => s.widths[id] ?? BY_ID.get(id)!.width;
export const shownColumns = (s: ColumnSetup): Column[] => s.order.filter((id) => !s.hidden.includes(id)).map((id) => BY_ID.get(id)!);

/** `id` moved so it comes right before `before` (null: to the end). */
export function moveColumn(s: ColumnSetup, id: ColumnId, before: ColumnId | null): ColumnSetup {
  if (id === "name" || before === "name" || id === before) return s;
  const order = s.order.filter((x) => x !== id);
  order.splice(before ? order.indexOf(before) : order.length, 0, id);
  return { ...s, order };
}

export interface Slide {
  /** How far each column moves from its place, px. */
  shift: Partial<Record<ColumnId, number>>;
  /** Where the dragged one would rest, px from its place. */
  settle: number;
  /** The column it would come right before (null: last; itself: unmoved). */
  before: ColumnId | null;
}

/**
 * Columns while `id` is dragged `by` px: it follows the pointer (never over the project's name, never
 * past the end) and each column it has passed the middle of slides over by its width. Pure.
 */
export function slideColumns(cols: { id: ColumnId; w: number }[], id: ColumnId, by: number): Slide {
  const left: number[] = [];
  cols.reduce((x, c, i) => ((left[i] = x), x + c.w), 0);
  const from = cols.findIndex((c) => c.id === id);
  const w = cols[from].w;
  const last = cols.length - 1;
  const x = Math.min(left[last] + cols[last].w - w, Math.max(cols[0].w, left[from] + by));
  const shift: Slide["shift"] = { [id]: x - left[from] };
  let to = from;
  let settle = 0;
  cols.forEach((c, i) => {
    if (i === 0 || i === from) return;
    const middle = left[i] + c.w / 2;
    if (i > from && x + w > middle) {
      shift[c.id] = -w;
      settle += c.w;
      to = Math.max(to, i);
    } else if (i < from && x < middle) {
      shift[c.id] = w;
      settle -= c.w;
      to = Math.min(to, i);
    }
  });
  return { shift, settle, before: to === from ? id : to > from ? cols[to + 1]?.id ?? null : cols[to].id };
}
