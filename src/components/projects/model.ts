import type { ExtDrive, NotionProject } from "../../lib/tauri/projects";
import type { LedgerEntry } from "../../lib/projects/pipeline";
import { entryActive, type Presence } from "../../lib/projects/flow";
import { projectState, type ProjectState, type Stage } from "../../lib/projects/state";
import { lastReview, uploadsByProject, type RenderUpload, type ReviewEvent } from "../../lib/projects/activity";
import type { RenderLink } from "../../lib/projects/renders";
import { dayOf } from "../../lib/projects/filters";
import type { FileReview } from "../../store/review";
import type { HistoryEntry } from "../../store/history";

export interface Row {
  p: NotionProject;
  entry?: LedgerEntry;
  stage: Stage;
  state: ProjectState;
  presence: Presence[];
  /** The last review sent to the card from FDM. */
  review: ReviewEvent | null;
  /** The newest render uploaded for it through FDM. */
  upload: RenderUpload | null;
  /** Every render uploaded for it, newest first. */
  uploads: RenderUpload[];
  /** The newest link that holds (or may hold) a render, posted on the card by the editor. */
  delivery?: RenderLink | null;
  /** The card left the shown list (Success, delivered…) while FDM still works on it: its Notion status. */
  orphanStatus?: string;
}

/** What buildRows needs to know besides the cards and the ledger. */
export interface RowContext {
  sources: (p: NotionProject) => string[];
  presence: (p: NotionProject) => Presence[];
  drives: ExtDrive[];
  commentsKnown: (id: string) => boolean;
  byFile: Record<string, FileReview>;
  uploads: HistoryEntry[];
  renders?: Record<string, RenderLink[]>;
}

export const STEPS: Array<{ id: Stage; title: string; desc: string; quiet?: boolean }> = [
  { id: "download", title: "To download", desc: "Notion: Not Downloaded" },
  { id: "fdm", title: "In FDM", desc: "Downloading or copying now" },
  { id: "on-drive", title: "On drive", desc: "Footage on its drive", quiet: true },
  { id: "editor", title: "With the editor", desc: "In Progress, on Hold", quiet: true },
  { id: "review", title: "Needs review", desc: "Done, waiting for you" },
  { id: "revision", title: "In revision", desc: "Revisions sent", quiet: true },
  { id: "approved", title: "Approved", desc: "Signed off", quiet: true },
  { id: "finished", title: "Finished", desc: "Last 30 days", quiet: true },
];

/** Before the editor has it, a teammate's link on the card is footage, not finished work. */
export const hasDeliveries = (s: Stage) => !["download", "fdm", "on-drive"].includes(s);

/**
 * Every row on the Projects page: each shown card, finished cards from the last 30 days, and any
 * project FDM is still working on whose card left the list (built from the ledger snapshot). Each
 * row's stage and action come from projectState: Notion, the drives and FDM together. Pure.
 */
export function buildRows(
  projects: NotionProject[], ledger: Record<string, LedgerEntry>, success: NotionProject[], ctx: RowContext, finished: NotionProject[] = [],
): Row[] {
  const renders = uploadsByProject(ctx.uploads, [...projects, ...finished]);
  const row = (p: NotionProject, entry: LedgerEntry | undefined, orphanStatus?: string): Row => {
    const presence = ctx.presence(p);
    const state = projectState(p, entry, ctx.sources(p), ctx.drives, presence, { commentsKnown: ctx.commentsKnown(p.id) });
    return { p, entry, stage: state.stage, state, presence, review: lastReview(p.id, ctx.byFile), upload: renders.get(p.id)?.[0] ?? null, uploads: renders.get(p.id) ?? [], delivery: hasDeliveries(state.stage) ? ctx.renders?.[p.id]?.[0] ?? null : null, orphanStatus };
  };
  const rows: Row[] = projects.map((p) => row(p, ledger[p.id]));
  const shown = new Set(projects.map((p) => p.id));
  for (const p of finished) {
    if (shown.has(p.id)) continue;
    shown.add(p.id);
    rows.push(row(p, ledger[p.id]));
  }
  for (const e of Object.values(ledger)) {
    if (shown.has(e.pageId) || !entryActive(e)) continue;
    const card = success.find((s) => s.id === e.pageId);
    const snap = e.snapshot;
    const p: NotionProject = card ?? {
      id: e.pageId, name: snap?.name ?? e.couple, client: snap?.client ?? e.client, rawLinks: [], briefLinks: [],
      accountManagerIds: [], accountManagerNames: [], assigneeIds: [], progress: "", hardDrives: snap?.hardDrives ?? [],
      sizeGb: null, date: null, url: snap?.notionUrl ?? "",
    };
    const r = row(p, e, card?.progress || "not in the list");
    // A card FDM can't see any more stays where FDM's work is.
    rows.push(card ? r : { ...r, stage: "fdm" });
  }
  return rows;
}

/** "just now", "4 min ago", "3 h ago", "2 days ago". */
export function ago(iso: string | undefined, now = Date.now()): string {
  const t = iso ? Date.parse(iso) : NaN;
  if (!Number.isFinite(t)) return "never";
  const s = Math.max(0, Math.round((now - t) / 1000));
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  const d = Math.round(s / 86400);
  return `${d} day${d === 1 ? "" : "s"} ago`;
}

/** "Dec 12", with the year when it isn't this one. A plain Notion date keeps the day it says. */
export function shortDay(iso: string | null | undefined, now = new Date()): string {
  const day = iso ? dayOf(iso) : "";
  if (!day) return "";
  const [y, m, d] = day.split("-").map(Number);
  return new Date(y, m - 1, d).toLocaleDateString("en-US", { month: "short", day: "numeric", ...(y === now.getFullYear() ? {} : { year: "numeric" }) });
}
