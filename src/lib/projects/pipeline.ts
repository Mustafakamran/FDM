import type { DirCompare, DriveProjectFolder, ExtDrive, NotionProject, SavedSnapshot } from "../tauri/projects";
import { matchStrength } from "./match";
import { clientTokens, coupleKey, isMiscEntry, matchClient, sameDrive } from "./couples";
import type { LinkKind } from "./links";

export type Stage = "idle" | "cloud-pending" | "downloading" | "downloaded" | "copying" | "on-drive" | "failed";

export interface SourceState {
  url: string;
  kind: LinkKind;
  /** Local folder this source downloads into (under projectDir). */
  dir: string;
  /** "skipped": the user chose not to download this link (e.g. the same footage sent twice). */
  status: "todo" | "cloud-pending" | "queued" | "done" | "failed" | "skipped";
  /** ms epoch of the latest (re)queue; history older than this is ignored. */
  queuedAt?: number;
  error?: string;
  dropbox?: { accountId: string; path: string };
  /**
   * A running "Add to Dropbox" poll, persisted so it resumes after a restart. `snapshot` is which
   * name-candidate paths already existed before the browser opened (those are never taken as the copy).
   */
  dropboxPoll?: { name: string; id?: string | null; sharedFolderId?: string | null; snapshot: SavedSnapshot };
  /** Google Drive link: the copy of the folder FDM found in one of the user's accounts and downloads from. */
  found?: { accountId: string; accountLabel: string; path: string };
  /** Google Drive link: same-named folders in the user's accounts, waiting for the user to pick one (or skip). */
  choices?: { accountId: string; accountLabel: string; path: string; name: string }[];
  /** Google Drive link: downloaded through a Shared Link (no account had the folder). */
  viaLink?: boolean;
  /** Google Drive link: no account could open it; the folder must be shared first. */
  needsAccess?: boolean;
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
  /** Where the user chose to download this project: PC name and the folder picked on it. */
  location?: { pc: string; root: string };
  /** The "Downloading to PC > folder" comment has been posted on the Notion card. */
  locationNoteSent?: boolean;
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
  /**
   * The Notion card as it was when FDM started on it, so the project stays visible (In FDM) even if the
   * card later leaves the shown set (Success, delivered…) or is deleted.
   */
  snapshot?: { name: string; client: string; hardDrives: string[]; notionUrl: string };
}

export function allSourcesDone(e: LedgerEntry): boolean {
  const wanted = e.sources.filter((s) => s.status !== "skipped");
  return wanted.length > 0 && wanted.every((s) => s.status === "done");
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
  // A link the user chose to skip never reaches any drive, so it can't hold the copy back.
  return !d.covered || e.sources.every((s) => s.status === "skipped" || d.covered!.includes(s.url));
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
    const hit = connected.find((c) => sameDrive(c.name, h));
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

/** Every card of one couple under one client: film, teaser, reels… share one raw-footage folder. */
export interface CoupleGroup {
  /** The cards' own client name (blank when the card has none). */
  client: string;
  key: string;
  cards: NotionProject[];
}

const clientId = (client: string) => clientTokens(client).join(" ");

/** Group cards by client (token-equal) + couple key. Pure. */
export function groupCouples(projects: NotionProject[]): CoupleGroup[] {
  const out = new Map<string, CoupleGroup>();
  for (const p of projects) {
    const key = coupleKey(p.name);
    const id = `${clientId(p.client)}|${key}`;
    const g = out.get(id);
    if (g) g.cards.push(p);
    else out.set(id, { client: p.client, key, cards: [p] });
  }
  return [...out.values()];
}

/**
 * The Notion client a top-level drive folder belongs to. By name first ("Lumen media" = "Lumen Media
 * Production"); otherwise tallied from the project folders inside it: when at least two match cards and
 * every match points at the same client, the folder is that client's ("Jordan Ezra" holding Northwind
 * Weddings' couples). Any disagreement, or fewer than two matches, is null. Pure.
 */
export function resolveFolderClient(folderName: string, childNames: string[], groups: CoupleGroup[], clients: string[]): string | null {
  const byName = matchClient(folderName, clients);
  if (byName) return byName;
  let voted: CoupleGroup | null = null;
  let votes = 0;
  for (const child of childNames) {
    const key = coupleKey(child);
    const hits = groups.filter(
      (g) => !!g.client.trim() && ((!!key && g.key === key) || g.cards.some((p) => matchStrength(p.name, child) === "strong")),
    );
    const ids = new Set(hits.map((h) => clientId(h.client)));
    if (ids.size > 1) return null;
    if (ids.size === 1) {
      if (voted && clientId(voted.client) !== clientId(hits[0].client)) return null;
      voted = hits[0];
      votes++;
    }
  }
  // One matching couple could be a coincidence (another client's folder holding a same-named couple):
  // it takes at least two agreeing projects to place a folder by its contents.
  return voted && votes >= 2 ? voted.client : null;
}

export interface ClassifiedFolder<F extends DriveProjectFolder = DriveProjectFolder> {
  folder: F;
  /** The card shown for the row: the first blocker when there is one, else the group's first card. */
  project: NotionProject;
  group: CoupleGroup;
  match: "strong" | "partial";
  confirmed: boolean;
  /** Cards of the group that are not Success: they still need this footage. */
  blockers: NotionProject[];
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
  const groups = groupCouples(projects);
  const groupOf = (p: NotionProject) => groups.find((g) => g.cards.includes(p))!;
  const clients = [...new Set(projects.map((p) => p.client).filter((c) => c.trim()))];
  // Cards whose client couldn't be read: a same-couple one might be this client's, so it counts against
  // the delete (we can't prove it belongs to someone else).
  const blankClient = projects.filter((p) => !p.client.trim());
  const item = (folder: F, group: CoupleGroup, match: "strong" | "partial", isConfirmed: boolean): ClassifiedFolder<F> => {
    const unknownTwins = group.key
      ? blankClient.filter((p) => !group.cards.includes(p) && coupleKey(p.name) === group.key && !isSuccess(p))
      : [];
    const blockers = [...group.cards.filter((p) => !isSuccess(p)), ...unknownTwins];
    return { folder, group, match, confirmed: isConfirmed, blockers, project: blockers[0] ?? group.cards[0] };
  };
  const hasExcluded = (g: CoupleGroup) => !!ex && g.cards.some((p) => p.id === ex);
  // Each top-level folder's client, by name or tallied from the projects inside it (computed once).
  const resolved = new Map<string, string | null>();
  const clientOf = (name: string) => {
    if (!resolved.has(name)) {
      const kids = folders.filter((f) => f.client === name).map((f) => f.couple);
      resolved.set(name, resolveFolderClient(name, kids, groups, clients));
    }
    return resolved.get(name)!;
  };

  for (const folder of folders) {
    // App bundles / installers / tooling at the drive root are never project folders.
    if (isMiscEntry(folder.client)) continue;
    // A user confirmation picks the card's whole couple group, judged by the same all-Success rule.
    const confirmedCard = confirmed[folder.path] ? projects.find((p) => p.id === confirmed[folder.path] && p.id !== ex) : undefined;
    if (confirmedCard) {
      const g = groupOf(confirmedCard);
      const it = item(folder, g, "strong", true);
      (it.blockers.length === 0 && !hasExcluded(g) ? out.safe : out.other).push(it);
      continue;
    }
    const fKey = coupleKey(folder.couple);
    const fClient = clientOf(folder.client);
    // An empty couple key ("2023", "Raw Footage") identifies nobody: never match on it.
    const candidates = groups.filter(
      (g) => (!!fKey && g.key === fKey) || g.cards.some((p) => matchStrength(p.name, folder.couple) === "strong"),
    );
    if (candidates.some(hasExcluded)) {
      out.unknown.push({ folder });
      continue;
    }
    const sameClient = fClient ? candidates.filter((g) => clientId(g.client) === clientId(fClient)) : [];
    if (sameClient.length > 1 || (sameClient.length === 0 && candidates.length > 1)) {
      out.unknown.push({ folder });
      continue;
    }
    if (sameClient.length === 1) {
      const g = sameClient[0];
      const it = item(folder, g, "strong", false);
      if (it.blockers.length) out.other.push(it);
      else if (projects.some((p) => !g.cards.includes(p) && !isSuccess(p) && matchStrength(p.name, folder.couple) !== "none"))
        out.confirm.push(it); // also (partly) matches another couple that isn't Success: the user decides
      else out.safe.push(it);
      continue;
    }
    if (candidates.length === 1) {
      // The couple matches but under another (or no) client folder: never safe without a confirmation.
      const it = item(folder, candidates[0], "strong", false);
      (it.blockers.length ? out.other : out.confirm).push(it);
      continue;
    }
    const partial = projects.filter((p) => p.id !== ex && matchStrength(p.name, folder.couple) === "partial");
    const partialGroups = [...new Set(partial.map(groupOf))];
    const successGroups = partialGroups.filter((g) => g.cards.every(isSuccess));
    if (successGroups.length === 1 && partialGroups.length === 1) out.confirm.push(item(folder, successGroups[0], "partial", false));
    else if (successGroups.length === 0 && partialGroups.length > 0) out.other.push(item(folder, partialGroups[0], "partial", false));
    else out.unknown.push({ folder });
  }
  return out;
}
