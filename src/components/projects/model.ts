import type { NotionProject } from "../../lib/tauri/projects";
import type { LedgerEntry } from "../../lib/projects/pipeline";
import { entryActive, stepOf, type Step } from "../../lib/projects/flow";

export interface Row {
  p: NotionProject;
  entry?: LedgerEntry;
  step: Step;
  /** The card left the shown list (Success, delivered…) while FDM still works on it: its Notion status. */
  orphanStatus?: string;
}

export const STEPS: Array<{ id: Step; title: string; desc: string; quiet?: boolean }> = [
  { id: "download", title: "To download", desc: "Notion: Not Downloaded" },
  { id: "fdm", title: "In FDM", desc: "Downloading or copying now" },
  { id: "check", title: "Check the drive", desc: "Notion: Downloaded", quiet: true },
  { id: "editor", title: "With the editor", desc: "In Progress, Revision, Done…", quiet: true },
];

/**
 * Every row on the Projects page: each shown card, plus any project FDM is still working on whose card
 * left the shown list (built from the ledger snapshot). Pure.
 */
export function buildRows(projects: NotionProject[], ledger: Record<string, LedgerEntry>, success: NotionProject[]): Row[] {
  const rows: Row[] = projects.map((p) => ({ p, entry: ledger[p.id], step: stepOf(p, ledger[p.id]) }));
  const shown = new Set(projects.map((p) => p.id));
  for (const e of Object.values(ledger)) {
    if (shown.has(e.pageId) || !entryActive(e)) continue;
    const card = success.find((s) => s.id === e.pageId);
    const snap = e.snapshot;
    const p: NotionProject = card ?? {
      id: e.pageId, name: snap?.name ?? e.couple, client: snap?.client ?? e.client, rawLinks: [], briefLinks: [],
      accountManagerIds: [], accountManagerNames: [], assigneeIds: [], progress: "", hardDrives: snap?.hardDrives ?? [],
      sizeGb: null, date: null, url: snap?.notionUrl ?? "",
    };
    rows.push({ p, entry: e, step: "fdm", orphanStatus: card?.progress || "not in the list" });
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
