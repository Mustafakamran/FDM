import type { Row } from "../../components/projects/model";
import type { StatusOption } from "../tauri/projects";
import { displayDriveName } from "./couples";
import { bucketOf } from "./cache";

/** What the Projects page can be filtered by (the Notion fields FDM reads). */
export type FilterProp = "progress" | "client" | "manager" | "assignee" | "drive" | "date" | "start" | "approved";
export type FilterOp = "is" | "not" | "empty" | "filled";
export interface Filter {
  prop: FilterProp;
  op: FilterOp;
  /** Any of these. For a date: one DATE_RANGES id, or "custom" with from / to. */
  values: string[];
  from?: string;
  to?: string;
}
export interface FilterChoice { value: string; label: string; count: number; group?: string }

export const DATE_PROPS: FilterProp[] = ["date", "start", "approved"];
export const isDateProp = (p: FilterProp) => DATE_PROPS.includes(p);

export const DATE_RANGES: Array<{ id: string; label: string }> = [
  { id: "today", label: "Today" },
  { id: "yesterday", label: "Yesterday" },
  { id: "tomorrow", label: "Tomorrow" },
  { id: "this-week", label: "This week" },
  { id: "next-week", label: "Next week" },
  { id: "week", label: "Past 7 days" },
  { id: "30d", label: "Past 30 days" },
  { id: "month", label: "This month" },
  { id: "last-month", label: "Last month" },
  { id: "next-month", label: "Next month" },
  { id: "custom", label: "Between two dates" },
];

const norm = (s: string) => s.trim().replace(/\s+/g, " ").toLowerCase();

const LABELS: Record<FilterProp, (r: Row) => string[]> = {
  progress: (r) => [r.orphanStatus ?? r.p.progress],
  client: (r) => [r.p.client],
  manager: (r) => r.p.accountManagerNames,
  assignee: (r) => r.p.assigneeNames ?? [],
  drive: (r) => r.p.hardDrives.map(displayDriveName),
  date: (r) => [r.p.date ?? ""],
  start: (r) => [r.p.startDate ?? ""],
  approved: (r) => [r.p.approvedDate ?? ""],
};
const labelsOf = (r: Row, prop: FilterProp) => LABELS[prop](r).map((s) => s.trim()).filter(Boolean);

/** YYYY-MM-DD on this computer's calendar. A plain Notion date stays the day it says. */
export function dayOf(iso: string | Date): string {
  if (typeof iso === "string" && /^\d{4}-\d{2}-\d{2}$/.test(iso)) return iso;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/** The day weeks start on where this computer is (0 Sunday, 1 Monday); Monday when it doesn't say. */
function weekStart(): number {
  try {
    const here = new Intl.Locale(navigator.language) as Intl.Locale & { getWeekInfo?: () => { firstDay: number }; weekInfo?: { firstDay: number } };
    return ((here.getWeekInfo?.() ?? here.weekInfo)?.firstDay ?? 1) % 7;
  } catch {
    return 1;
  }
}

/** The first and last day a date filter covers; "" leaves that side open. */
export function rangeOf(f: Filter, now = new Date(), firstDay = weekStart()): [string, string] | null {
  const day = (offset: number) => dayOf(new Date(now.getFullYear(), now.getMonth(), now.getDate() + offset));
  const month = (by: number): [string, string] => [dayOf(new Date(now.getFullYear(), now.getMonth() + by, 1)), dayOf(new Date(now.getFullYear(), now.getMonth() + by + 1, 0))];
  const first = -((now.getDay() - firstDay + 7) % 7);
  switch (f.values[0]) {
    case "today": return [day(0), day(0)];
    case "yesterday": return [day(-1), day(-1)];
    case "tomorrow": return [day(1), day(1)];
    case "this-week": return [day(first), day(first + 6)];
    case "next-week": return [day(first + 7), day(first + 13)];
    case "week": return [day(-6), day(0)];
    case "30d": return [day(-29), day(0)];
    case "month": return month(0);
    case "last-month": return month(-1);
    case "next-month": return month(1);
    case "custom": return f.from || f.to ? [f.from ?? "", f.to ?? ""] : null;
    default: return null;
  }
}

/** A filter with nothing picked yet narrows nothing. */
export function filterActive(f: Filter): boolean {
  if (f.op === "empty" || f.op === "filled") return true;
  return isDateProp(f.prop) ? rangeOf(f) !== null : f.values.length > 0;
}

/** Rows that pass every filter. Pure. */
export function applyFilters(rows: Row[], filters: Filter[], now = new Date()): Row[] {
  const tests = filters.filter(filterActive).map((f) => {
    const wanted = new Set(f.values.map(norm));
    const range = isDateProp(f.prop) ? rangeOf(f, now) : null;
    return (r: Row) => {
      const have = labelsOf(r, f.prop);
      if (f.op === "empty") return have.length === 0;
      if (f.op === "filled") return have.length > 0;
      const hit = range
        ? have.some((v) => {
            const d = dayOf(v);
            return (!range[0] || d >= range[0]) && (!range[1] || d <= range[1]);
          })
        : have.some((v) => wanted.has(norm(v)));
      return f.op === "is" ? hit : !hit;
    };
  });
  return tests.length ? rows.filter((r) => tests.every((t) => t(r))) : rows;
}

/** What a filter offers: every value on the page with how many projects have it; statuses in Notion's order and groups. */
export function choicesFor(prop: FilterProp, rows: Row[], statuses: StatusOption[] = []): FilterChoice[] {
  const found = new Map<string, FilterChoice>();
  for (const r of rows) {
    const mine = new Set<string>();
    for (const label of labelsOf(r, prop)) {
      const k = norm(label);
      if (mine.has(k)) continue;
      mine.add(k);
      const c = found.get(k);
      if (c) c.count++;
      else found.set(k, { value: k, label, count: 1 });
    }
  }
  if (prop !== "progress") return [...found.values()].sort((a, b) => a.label.localeCompare(b.label, undefined, { sensitivity: "base" }));
  const out: FilterChoice[] = [];
  for (const s of statuses) {
    const k = norm(s.name);
    const c = found.get(k);
    found.delete(k);
    // Lost, Transfered and Archived cards never show on the page, so they aren't offered.
    if (c || bucketOf(s.name) !== "drop" || k === "delivered") out.push({ value: k, label: s.name.trim(), count: c?.count ?? 0, group: s.group });
  }
  return [...out, ...found.values()];
}

/** A saved list of filters, whatever an older version left there. */
export function cleanFilters(v: unknown): Filter[] {
  if (!Array.isArray(v)) return [];
  return v.filter((f): f is Filter => !!f && typeof f === "object" && f.prop in LABELS && ["is", "not", "empty", "filled"].includes(f.op) && Array.isArray(f.values));
}
