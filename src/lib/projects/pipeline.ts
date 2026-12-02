import type { DirCompare, DriveProjectFolder, ExtDrive, NotionProject, SavedSnapshot } from "../tauri/projects";
import { matchStrength, sameClientFolder } from "./match";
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
  /**
   * A running "Add to Dropbox" poll, persisted so it resumes after a restart. `snapshot` is which
   * name-candidate paths already existed before the browser opened (those are never taken as the copy).
   */
  dropboxPoll?: { name: string; id?: string | null; sharedFolderId?: string | null; snapshot: SavedSnapshot };
}

export interface DriveCopyState {
  status: "copying" | "verified" | "failed";
  path: string;
  error?: string;
  /**
   * Source urls this drive holds a verified copy of. A source that finishes after the drive verified is
   * not in here, so the drive needs a top-up. Absent (older ledgers) = covers every source.
   */
  covered?: string[];
}

export interface LedgerEntry {
  pageId: string;
  client: string;
  couple: string;
  projectDir: string;
  sources: SourceState[];
  drives: Record<string, DriveCopyState>;
  chosenDrives?: string[];
  /** The local staging copy is gone (sources added later download into a fresh, partial folder). */
  localRemoved?: boolean;
  /** The local copy was removed at least once: it never again holds the whole project. */
  localIncomplete?: boolean;
  notionNote?: string;
  confirmedMatches?: Record<string, string>;
  /** Idempotence guards: the Notion write-back for each transition fires at most once. */
  notionDownloadedSent?: boolean;
  notionCopiedSent?: boolean;
  /**
   * Became "downloaded" while Auto-copy was on and auto-copy hasn't acted yet. Persisted so a drive that
   * is plugged in later (or after a restart) still triggers the copy. Cleared once auto-copy acts.
   */
  autoCopyEligible?: boolean;
  /** Auto-copy could not decide alone (several drives, conflict, need-space): the card asks the user. */
  needsDriveChoice?: boolean;
}

export function allSourcesDone(e: LedgerEntry): boolean {
  return e.sources.length > 0 && e.sources.every((s) => s.status === "done");
}

/** Done sources that `driveName`'s verified copy doesn't include yet (a top-up is due). */
export function uncoveredSources(e: LedgerEntry, driveName: string): SourceState[] {
  const covered = e.drives[driveName]?.covered;
  if (!covered) return [];
  return e.sources.filter((s) => s.status === "done" && !covered.includes(s.url));
}

/** A chosen drive's copy is current: verified and holding every source of the project. */
function driveCurrent(e: LedgerEntry, name: string): boolean {
  const d = e.drives[name];
  if (d?.status !== "verified") return false;
  return !d.covered || e.sources.every((s) => d.covered!.includes(s.url));
}

function chosenVerified(e: LedgerEntry): boolean {
  const chosen = e.chosenDrives ?? [];
  return chosen.length > 0 && chosen.every((n) => driveCurrent(e, n));
}

/** Chosen drives whose verified copy is missing sources that finished later. */
export function topUpDrives(e: LedgerEntry): string[] {
  return (e.chosenDrives ?? []).filter((n) => e.drives[n]?.status === "verified" && uncoveredSources(e, n).length > 0);
}

/** The local staging copy may go only when every source is done and on every remaining chosen drive. */
export function canRemoveLocal(e: LedgerEntry): boolean {
  return allSourcesDone(e) && chosenVerified(e);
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

/** Free space a copy must leave on the drive. */
export const SPACE_MARGIN = 1024 ** 3;

/**
 * What to do with one or more source folders vs their destinations on one drive.
 * `needBytes` is the bytes to copy, except for "need-space" where it is how much more room is needed
 * (bytes to copy + SPACE_MARGIN - free).
 */
export function planCopy(cmps: DirCompare[], freeBytes: number): CopyDecision {
  if (cmps.some((c) => c.kind === "Different")) return { action: "conflict", needBytes: 0 };
  let need = 0;
  for (const c of cmps) {
    if (c.kind === "Missing") need += c.srcBytes;
    else if (c.kind === "Subset") need += c.missingBytes;
  }
  if (cmps.every((c) => c.kind === "Identical")) return { action: "skip", needBytes: 0 };
  if (need + SPACE_MARGIN > freeBytes) return { action: "need-space", needBytes: need + SPACE_MARGIN - freeBytes };
  return { action: cmps.some((c) => c.kind === "Subset") ? "finish" : "copy", needBytes: need };
}

export function copyDecision(cmp: DirCompare, freeBytes: number): CopyDecision {
  return planCopy([cmp], freeBytes);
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

/**
 * Every project FDM knows, deduped by id with priority active > success > hidden > current.
 * A (possibly stale) success/hidden cache entry never overrides a fresh active one.
 */
export function mergeKnownProjects(
  active: NotionProject[], success: NotionProject[], hidden: NotionProject[], current?: NotionProject,
): NotionProject[] {
  const out = new Map<string, NotionProject>();
  for (const p of [...active, ...success, ...hidden, ...(current ? [current] : [])]) if (!out.has(p.id)) out.set(p.id, p);
  return [...out.values()];
}

export interface ClassifiedFolder<F extends DriveProjectFolder = DriveProjectFolder> {
  folder: F;
  project: NotionProject;
  match: "strong" | "partial";
  confirmed: boolean;
}
export interface FolderClasses<F extends DriveProjectFolder = DriveProjectFolder> {
  /** Success project + (exactly one strong match or user-confirmed): deletable. */
  safe: ClassifiedFolder<F>[];
  /** Partial match with exactly one success project, unconfirmed: ask the user. */
  confirm: ClassifiedFolder<F>[];
  /** No (or an ambiguous) match: never deletable. */
  unknown: Array<{ folder: F }>;
  /** Matched to a project that is not Success: never deletable. */
  other: ClassifiedFolder<F>[];
}

/** "<Couple> (<Client>)": the Notion card's own client, so a same-named couple of another client stands out. */
export const projectLabel = (p: Pick<NotionProject, "name" | "client">) => `${p.name} (${p.client.trim() || "no client"})`;

const isSuccess = (p: NotionProject) => norm(p.progress) === "success";

/**
 * Classify drive folders against Notion projects. `projects` must be every known project (active +
 * success + hidden + the one being copied) so the ambiguity guard sees them all. A folder strongly
 * matching 2+ projects, or only the excluded project, is never safe. Pure.
 */
export function classifyDriveFolders<F extends DriveProjectFolder>(
  folders: F[], projects: NotionProject[], confirmed: Record<string, string>, opts: { excludeProjectId?: string } = {},
): FolderClasses<F> {
  const out: FolderClasses<F> = { safe: [], confirm: [], unknown: [], other: [] };
  const ex = opts.excludeProjectId;
  for (const folder of folders) {
    const confirmedProject = confirmed[folder.path] ? projects.find((p) => p.id === confirmed[folder.path] && p.id !== ex) : undefined;
    if (confirmedProject) {
      (isSuccess(confirmedProject) ? out.safe : out.other).push({ folder, project: confirmedProject, match: "strong", confirmed: true });
      continue;
    }
    const strong = projects.filter((p) => matchStrength(p.name, folder.couple) === "strong");
    if (strong.length === 1 && strong[0].id !== ex) {
      const owner = strong[0];
      if (!isSuccess(owner)) {
        out.other.push({ folder, project: owner, match: "strong", confirmed: false });
      } else if (projects.some((p) => p.id !== owner.id && !isSuccess(p) && matchStrength(p.name, folder.couple) !== "none")) {
        // Also (partly) matches a project that isn't Success (active, hidden or the one being copied): the user must confirm.
        out.confirm.push({ folder, project: owner, match: "strong", confirmed: false });
      } else if (!sameClientFolder(folder.client, owner.client)) {
        // The couple matches but it sits under another (or no) client folder: the user must confirm.
        out.confirm.push({ folder, project: owner, match: "strong", confirmed: false });
      } else {
        out.safe.push({ folder, project: owner, match: "strong", confirmed: false });
      }
      continue;
    }
    if (strong.length > 0) {
      out.unknown.push({ folder });
      continue;
    }
    const partial = projects.filter((p) => p.id !== ex && matchStrength(p.name, folder.couple) === "partial");
    const partialSuccess = partial.filter(isSuccess);
    if (partialSuccess.length === 1) out.confirm.push({ folder, project: partialSuccess[0], match: "partial", confirmed: false });
    else if (partialSuccess.length === 0 && partial.length > 0) out.other.push({ folder, project: partial[0], match: "partial", confirmed: false });
    else out.unknown.push({ folder });
  }
  return out;
}
