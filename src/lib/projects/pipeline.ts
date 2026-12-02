import type { DirCompare, ExtDrive } from "../tauri/projects";
import type { LinkKind } from "./links";

export type Stage = "idle" | "cloud-pending" | "downloading" | "downloaded" | "copying" | "on-drive" | "failed";

export interface SourceState {
  url: string;
  kind: LinkKind;
  /** Local folder this source downloads into (under projectDir). */
  dir: string;
  status: "todo" | "cloud-pending" | "queued" | "done" | "failed";
  /** ms epoch of the latest (re)queue; history older than this is ignored. */
  queuedAt?: number;
  error?: string;
  dropbox?: { accountId: string; path: string };
}

export interface DriveCopyState {
  status: "copying" | "verified" | "failed";
  path: string;
  error?: string;
}

export interface LedgerEntry {
  pageId: string;
  client: string;
  couple: string;
  projectDir: string;
  sources: SourceState[];
  drives: Record<string, DriveCopyState>;
  chosenDrives?: string[];
  localRemoved?: boolean;
  notionNote?: string;
  confirmedMatches?: Record<string, string>;
  /** Idempotence guards: the Notion write-back for each transition fires at most once. */
  notionDownloadedSent?: boolean;
  notionCopiedSent?: boolean;
  /** Auto-copy looked at this project once (never twice). */
  autoCopyHandled?: boolean;
  /** Auto-copy could not decide alone (several drives, conflict, need-space): the card asks the user. */
  needsDriveChoice?: boolean;
}

export function allSourcesDone(e: LedgerEntry): boolean {
  return e.sources.length > 0 && e.sources.every((s) => s.status === "done");
}

function chosenVerified(e: LedgerEntry): boolean {
  const chosen = e.chosenDrives ?? [];
  return chosen.length > 0 && chosen.every((n) => e.drives[n]?.status === "verified");
}

export function canRemoveLocal(e: LedgerEntry): boolean {
  return chosenVerified(e);
}

export function projectStage(e: LedgerEntry | undefined): Stage {
  if (!e) return "idle";
  const drives = Object.values(e.drives);
  if (drives.some((d) => d.status === "copying")) return "copying";
  if (chosenVerified(e)) return "on-drive";
  if (drives.some((d) => d.status === "failed") || e.sources.some((s) => s.status === "failed")) return "failed";
  if (e.sources.some((s) => s.status === "cloud-pending")) return "cloud-pending";
  if (e.sources.some((s) => s.status === "queued")) return "downloading";
  if (allSourcesDone(e)) return "downloaded";
  return "idle";
}

/** Notion sources the ledger never started (only for a project that already has ledger sources). Pure. */
export function newSourceUrls(sources: string[] | undefined, entry: LedgerEntry | undefined): string[] {
  if (!entry || entry.sources.length === 0) return [];
  const have = new Set(entry.sources.map((s) => s.url));
  return (sources ?? []).filter((u) => !have.has(u));
}

const norm = (s: string) => s.trim().toLowerCase();

/** Which of a project's Notion "Hard Drives" are plugged in. Label match is trim + case-insensitive equality only. */
export function targetDrives(hardDrives: string[], connected: ExtDrive[]): { connected: ExtDrive[]; missing: string[] } {
  const out: ExtDrive[] = [];
  const missing: string[] = [];
  for (const h of hardDrives) {
    const hit = connected.find((c) => norm(c.name) === norm(h));
    if (hit) {
      if (!out.includes(hit)) out.push(hit);
    } else missing.push(h);
  }
  return { connected: out, missing };
}

export interface CopyDecision {
  action: "skip" | "copy" | "finish" | "conflict" | "need-space";
  needBytes: number;
}

export function copyDecision(cmp: DirCompare, freeBytes: number): CopyDecision {
  switch (cmp.kind) {
    case "Identical":
      return { action: "skip", needBytes: 0 };
    case "Different":
      return { action: "conflict", needBytes: 0 };
    case "Subset":
      return cmp.missingBytes > freeBytes
        ? { action: "need-space", needBytes: cmp.missingBytes }
        : { action: "finish", needBytes: cmp.missingBytes };
    case "Missing":
      // Source size isn't part of the compare result; a too-full drive surfaces as a failed copy.
      return { action: "copy", needBytes: 0 };
  }
}

export interface OnDriveProject {
  pageId: string;
  progress: string;
  bytes: number;
  match: "strong" | "partial" | "none";
  confirmed: boolean;
}

/** Projects safe to delete from a drive to free `needBytes`: delivered ("success") and a strong/confirmed match only. */
export function suggestDeletions(needBytes: number, onDrive: OnDriveProject[]): { pageIds: string[]; frees: number } | null {
  const eligible = onDrive
    .filter((p) => norm(p.progress) === "success" && (p.match === "strong" || p.confirmed))
    .sort((a, b) => b.bytes - a.bytes);
  const pageIds: string[] = [];
  let frees = 0;
  for (const p of eligible) {
    if (frees >= needBytes) break;
    pageIds.push(p.pageId);
    frees += p.bytes;
  }
  return frees >= needBytes && pageIds.length > 0 ? { pageIds, frees } : null;
}
