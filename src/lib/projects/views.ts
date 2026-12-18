import type { Row } from "../../components/projects/model";
import { displayDriveName } from "./couples";
import { stageOfStatus, type Stage } from "./state";
import type { StatusOption } from "../tauri/projects";

/** How the Projects page shows its projects. */
export type ProjectsLayout = "list" | "table" | "board";

export type SortKey = "name" | "client" | "stage" | "drive" | "manager" | "review" | "edited" | "render" | "assignee" | "start" | "approved";
export interface Sort { key: SortKey; desc: boolean }

const ORDER: Stage[] = ["download", "fdm", "on-drive", "editor", "review", "revision", "approved", "finished"];

const VALUE: Record<SortKey, (r: Row) => string | number> = {
  name: (r) => r.p.name.trim().toLowerCase(),
  client: (r) => r.p.client.trim().toLowerCase(),
  stage: (r) => ORDER.indexOf(r.stage) + 1,
  drive: (r) => (r.presence[0] ? displayDriveName(r.presence[0].drive).toLowerCase() : ""),
  manager: (r) => (r.p.accountManagerNames[0] ?? "").trim().toLowerCase(),
  review: (r) => r.review?.at ?? 0,
  edited: (r) => Date.parse(r.p.lastEdited ?? "") || 0,
  render: (r) => Math.max(r.delivery?.at ?? 0, r.upload?.at ?? 0),
  assignee: (r) => (r.p.assigneeNames?.[0] ?? "").trim().toLowerCase(),
  start: (r) => Date.parse(r.p.startDate ?? "") || 0,
  approved: (r) => Date.parse(r.p.approvedDate ?? "") || 0,
};

/** Rows in a column's order. Rows with nothing in that column stay at the bottom either way; ties go by name. */
export function sortRows(rows: Row[], { key, desc }: Sort): Row[] {
  const keyed = rows.map((r) => ({ r, v: VALUE[key](r), n: VALUE.name(r) as string }));
  const cmp = (a: string | number, b: string | number) => (typeof a === "number" ? a - (b as number) : a < (b as string) ? -1 : a > (b as string) ? 1 : 0);
  return keyed
    .sort((a, b) => {
      if (!a.v !== !b.v) return a.v ? -1 : 1;
      return cmp(a.v, b.v) * (desc ? -1 : 1) || cmp(a.n, b.n);
    })
    .map((x) => x.r);
}

/** The stages people move a card through. The rest follow from the footage, so a card can't be dropped there. */
const DROP: Partial<Record<Stage, string[]>> = {
  editor: ["in progress"],
  review: ["done", "first done"],
  revision: ["in revision"],
  approved: ["approved"],
};
export const canDropOn = (s: Stage) => s in DROP;

/** A card can be dragged once its footage is handled and Notion still lists it. */
export const canDrag = (r: Row) => !r.orphanStatus && (r.stage === "on-drive" || canDropOn(r.stage));

/** The database's own name for a stage's status, or null when it has none. */
export function statusFor(stage: Stage, options: StatusOption[]): string | null {
  const norm = (s: string) => s.trim().toLowerCase();
  for (const want of DROP[stage] ?? []) {
    const hit = options.find((o) => norm(o.name) === want && stageOfStatus(o.name) === stage);
    if (hit) return hit.name;
  }
  return null;
}
