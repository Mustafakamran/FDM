import { create } from "zustand";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { loadJson, saveJson } from "../lib/persisted";
import { clearBig, loadBig, saveBig } from "../lib/big-cache";
import {
  notionListProjects, notionListChanged, notionCommentLinks, notionFindCoupleCards, notionAddComment, notionSetProgress, notionGetProgress, listExternalDrives, compareProject, copyProject,
  deleteDirPermanently, dropboxLinkMeta, dropboxFindSaved, dropboxSavedSnapshot, driveFindReader, driveProjectFolders,
  type NotionProject, type ExtDrive, type ProjectCopyProgress, type NotionListProgress, type DirCompare, type SavedSnapshot,
  type DriveProjectFolder,
} from "../lib/tauri/projects";
import { driveFolderPath, openWebLink } from "../lib/tauri/commands";
import type { RenderLink } from "../lib/projects/renders";
import { buildView, type CacheView } from "../lib/projects/view";
import { loadView } from "../lib/projects/view-load";
import { classifyLink, driveFolderId } from "../lib/projects/links";
import { safeFolderName } from "../lib/projects/match";
import { clientTokens, coupleKey, driveKey, sameDrive } from "../lib/projects/couples";
import {
  allSourcesDone, canRemoveLocal, copyDecision, newSourceUrls, planCopy, projectStage, targetDrives, topUpDrives,
  type DriveCopyState, type LedgerEntry, type Stage, type SourceState,
} from "../lib/projects/pipeline";
import {
  applyDelta, bucketOf, DELTA_OVERLAP_MS, emptyCache, isTemplateCard, needsFull, oldCache, staleComments, type CommentCache, type ProjectsCache,
} from "../lib/projects/cache";
import { formatBytes } from "../lib/format";
import { useSettings, effectiveStaging } from "./settings";
import { useTransfers, classifyTransferUrl } from "./transfers";
import { useHistory } from "./history";
import { downloadShortcutFolder, downloadViaSharedLink } from "../lib/drive-link";
import { lookupDriveFolder, liveLookupDeps, type DriveHit } from "../lib/projects/drive-lookup";
import { useApp } from "./app";
import { useAccountMeta, accountLabel } from "./account-meta";
import { useIndex } from "./index-store";
import { locationNote, projectDirIn, type SaveLocation } from "../lib/projects/location";

export const LEDGER_KEY = "projects_ledger_v1";
/** The last Notion listing + comment links, so opening Projects never re-reads the whole database. */
export const PROJECTS_CACHE_KEY = "projects_cache_v1";
/** Folder path -> Notion page id the user confirmed it belongs to (works for projects with no ledger entry). */
export const CONFIRMED_KEY = "projects_confirmed_matches_v1";
const POLL_MS = 4000;
const POLL_TIMEOUT_MS = 10 * 60 * 1000;
const COMMENT_CONCURRENCY = 2;
export const DRIVE_POLL_MS = 10_000;
/** A queued download with nothing left in Transfers and no record of finishing (stopped and deleted). */
export const DOWNLOAD_STOPPED = "Stopped before it finished. Download again when you're ready.";
/** How long a just-queued source may have nothing in Transfers yet (links still being resolved). */
const QUEUE_GRACE_MS = 15_000;
/** Where a link's folder already is among the user's accounts (see checkLink). */
export interface LinkPresence {
  provider: "drive" | "dropbox";
  exact: DriveHit | null;
  byName: DriveHit[];
}
/** Dropbox presence answers, per link, so opening a project doesn't ask Dropbox again each time. */
const presenceCache = new Map<string, { at: number; name: string; saved: { accountId: string; path: string } | null }>();
const PRESENCE_TTL_MS = 5 * 60_000;
export const NO_ACCESS =
  "None of your Google accounts can open this link. Ask for the folder to be shared with one of your accounts (or set to Anyone with the link), then try again.";
export const CLIENT_MISSING = "Client is missing in Notion (or couldn't be read). Refresh, then try again.";
export const COPY_INTERRUPTED = "Copy was interrupted — copy again to finish";
export const DOWNLOAD_INTERRUPTED = "Download was interrupted — download again";
/** Bumped by every refresh(); a superseded refresh stops merging its background comment results. */
let refreshGen = 0;
/** The Full resync that's running. A quick sync asked for meanwhile waits for it: starting one would throw its result away. */
let fullRun: { dbId: string; done: Promise<void> } | null = null;

/** Active Dropbox "save it to your account" polls, keyed by `pageId|url`. */
const dropboxPolls = new Map<string, ReturnType<typeof setInterval>>();
/** Projects with a copyTo running: a second one into the same destination is refused. */
const copyInFlight = new Set<string>();

/** Stop every pending Dropbox poll (app teardown / tests). */
export function cancelDropboxPolls() {
  for (const t of dropboxPolls.values()) clearInterval(t);
  dropboxPolls.clear();
}

type Ledger = Record<string, LedgerEntry>;

export interface CopyProgress { bytes: number; total: number; file: string }

/** Listen for backend copy progress and feed it into the store. Returns a cleanup (safe before the listener resolves). */
export function listenCopyProgress(): () => void {
  let un: UnlistenFn | null = null;
  let dead = false;
  try {
    void listen<ProjectCopyProgress>("project-copy-progress", (ev) => {
      // jobId is `${pageId}:${drive}:${ts}`; Notion page ids contain no colon.
      const pageId = ev.payload.jobId.split(":")[0];
      useProjects.setState((s) => ({
        copyProgress: { ...s.copyProgress, [pageId]: { bytes: ev.payload.bytes, total: ev.payload.total, file: ev.payload.file } },
      }));
    })
      .then((fn) => { if (dead) fn(); else un = fn; })
      .catch(() => {});
  } catch {
    /* no Tauri runtime (plain browser) */
  }
  return () => {
    dead = true;
    un?.();
    un = null;
  };
}

const errMsg = (e: unknown) => (e instanceof Error ? e.message : String(e));
const norm = (s: string) => s.trim().toLowerCase();
/** Slash-normalised, trailing-slash-free path for prefix comparison. */
const normPath = (p: string) => p.replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
const isUnder = (path: string, dir: string) => {
  const p = normPath(path);
  const d = normPath(dir);
  return !!d && (p === d || p.startsWith(d + "/"));
};
const trimEnd = (p: string) => p.replace(/[\\/]+$/, "");
const driveDest = (drive: ExtDrive, e: Pick<LedgerEntry, "client" | "couple">) =>
  `${trimEnd(drive.path)}/${safeFolderName(e.client)}/${safeFolderName(e.couple)}`;
/** A source folder's path relative to the project folder (its basename if it somehow isn't under it). */
const relToProject = (projectDir: string, dir: string) => {
  const base = trimEnd(projectDir).replace(/\\/g, "/");
  const d = trimEnd(dir).replace(/\\/g, "/");
  return d.toLowerCase().startsWith(base.toLowerCase() + "/") ? d.slice(base.length + 1) : d.split("/").pop() || d;
};

/**
 * Ledger as loaded at startup: a copy that was running when the app quit is reported as failed (the
 * next copy resumes, copying only what is missing or short). Pure.
 */
export function recoverLedger(ledger: Ledger): Ledger {
  const out: Ledger = {};
  for (const [id, e] of Object.entries(ledger)) {
    let drives = e.drives;
    if (Object.values(e.drives).some((d) => d.status === "copying")) {
      drives = Object.fromEntries(
        Object.entries(e.drives).map(([n, d]) => [n, d.status === "copying" ? { ...d, status: "failed" as const, error: COPY_INTERRUPTED } : d]),
      );
    }
    out[id] = drives === e.drives ? e : { ...e, drives };
  }
  return out;
}

/** Confirmed folder->project matches from the standalone map and any ledger entry (the map wins). */
export function allConfirmedMatches(st: Pick<ProjectsState, "ledger" | "confirmedMatches">): Record<string, string> {
  const out: Record<string, string> = {};
  for (const e of Object.values(st.ledger)) Object.assign(out, e.confirmedMatches ?? {});
  return Object.assign(out, st.confirmedMatches ?? {});
}

export interface ProjectsState {
  projects: NotionProject[];
  /** True only after an active-list load succeeded since the last refresh began. Classification must wait for it. */
  projectsLoaded: boolean;
  sources: Record<string, string[]>;
  loading: boolean;
  /** Live progress of the Notion list call (pages read, clients looked up); null when idle. */
  listProgress: NotionListProgress | null;
  /** A full sync's steps, as they happen (the sync pill lists them). */
  syncLog: SyncLogEntry[];
  /** Delivered ("success") projects, loaded on demand for delete suggestions and cached for the session. */
  successProjects: NotionProject[] | null;
  loadSuccessProjects: (force?: boolean) => Promise<NotionProject[]>;
  /** Lost / Transfered / Archived / delivered projects: only ever used to widen the ambiguity guard. Cached per session. */
  hiddenProjects: NotionProject[] | null;
  loadHiddenProjects: (force?: boolean) => Promise<NotionProject[]>;
  confirmedMatches: Record<string, string>;
  confirmMatch: (folderPath: string, pageId: string) => void;
  /** True while comment links are still being fetched in the background after a refresh. */
  commentsLoading: boolean;
  error: string | null;
  ledger: Ledger;
  drives: ExtDrive[];
  /** Live copy progress per project (page id), from `project-copy-progress` events. */
  copyProgress: Record<string, CopyProgress>;
  syncLedger: () => void;
  /** Link url -> who posted it ("Shayan Ismail"), per page, for links that came from comments. */
  commentAuthors: Record<string, Record<string, string>>;
  /** Work the editors delivered: links they posted on the card, newest first (per page id). */
  renders: Record<string, RenderLink[]>;
  /** Per page: comment links have been fetched at least once (so "no link" is final). */
  commentsKnown: Record<string, boolean>;
  /** The last successful sync: when, how many cards changed, and whether it was a full listing. */
  lastSync: { at: string; changed: number; full: boolean } | null;
  /** The sync running right now. */
  syncing: "quick" | "full" | null;
  /**
   * Show the cached projects at once, then ask Notion only for cards edited since the last sync. A full
   * listing (active + success) runs without a cache, after 24 h, for another database, or with `full`.
   */
  /** quiet: a background check - a failure doesn't show an error (the next check tries again). */
  sync: (opts?: { full?: boolean; quiet?: boolean }) => Promise<void>;
  /** A status FDM itself set (a review sent, a status picked): on screen and in the saved list at once. */
  noteProgress: (id: string, progress: string) => void;
  /** Forget the saved Notion list and read it all again. Downloads, copies and confirmed folders stay. */
  clearNotionCache: () => Promise<void>;
  /** Alias of `sync()`. */
  refresh: () => Promise<void>;
  /** Re-read one card's comment links (opening its details: comments don't change last_edited). */
  refreshComments: (pageId: string) => Promise<void>;
  /**
   * Re-list external drives. `quiet` (the background poll) never sets `error` and skips no-op updates.
   * The drives' folders are rescanned when a drive comes or goes (and on every non-quiet call).
   */
  refreshDrives: (opts?: { quiet?: boolean }) => Promise<void>;
  /** Project folders (`<Client>/<Couple>`) per connected drive path, for drive presence. */
  scans: Record<string, DriveProjectFolder[]>;
  rescanDrives: () => Promise<void>;
  /** Every client name across active, success and hidden cards. */
  knownClients: () => string[];
  /** Sources found in Notion that were never started, for a project that already has ledger sources. */
  newSources: (p: NotionProject) => string[];
  startSource: (p: NotionProject, url: string) => Promise<void>;
  addToDropbox: (p: NotionProject, url: string) => Promise<void>;
  /**
   * Start a project in a chosen location: its folder becomes <location>/<client>/<couple>, and (if
   * `note`) "Downloading to PC > folder" is posted on the Notion card once.
   */
  beginProject: (p: NotionProject, loc: SaveLocation, note: boolean) => Promise<void>;
  /**
   * Where a Drive folder link already is among the user's Google accounts (FDM's index, no network):
   * an exact folder, or same-couple folders. Null for a link that isn't a Drive folder.
   */
  checkDriveLink: (p: NotionProject, url: string) => Promise<{ exact: DriveHit | null; byName: DriveHit[] } | null>;
  /**
   * Whether a link's folder is already in one of the user's accounts: Drive folders from FDM's index
   * (no network), Dropbox links by the link's own id via the Dropbox accounts (answers kept a few
   * minutes). Null for hosts FDM can't check.
   */
  checkLink: (p: NotionProject, url: string) => Promise<LinkPresence | null>;
  /** Record links the user chose not to download (e.g. the same footage sent as Drive and Dropbox). */
  skipSources: (p: NotionProject, urls: string[]) => void;
  /** Download a Drive link from a same-named folder the user picked in one of their accounts. */
  useDriveFolder: (p: NotionProject, url: string, hit: DriveHit) => Promise<void>;
  /** Download a Drive link through a Shared Link (skipping any same-named suggestions). */
  useSharedLink: (p: NotionProject, url: string) => Promise<void>;
  copyTo: (p: NotionProject, driveNames: string[]) => Promise<void>;
  /** Stop requiring `driveName` (e.g. it failed): local removal then depends only on the remaining chosen drives. */
  dropDrive: (p: NotionProject, driveName: string) => void;
  removeLocal: (p: NotionProject) => Promise<void>;
  /**
   * Permanently delete a project folder from a drive. Re-reads the project's Notion progress right before
   * and refuses unless it is still success. Resolves to the error message, or null on success. `silent`
   * skips the global `error` (the caller shows it itself).
   */
  /** `pageId` may be every card of the folder's couple group; each is re-read and must still be success. */
  deleteFromDrive: (
    drive: ExtDrive, folderPath: string, pageId: string | string[],
    /** `couple`: also ask Notion live for every card of this couple (key + client) and refuse if one isn't Success. */
    opts?: { silent?: boolean; couple?: { key: string; client: string } },
  ) => Promise<string | null>;
  /** Forget a user-confirmed folder match (after the folder is deleted). */
  unconfirmMatch: (folderPath: string) => void;
}

/** The store's Dropbox poll starter, for resumeAfterRestart (set while the store is created). */
let resumePoll: ((pageId: string, url: string, poll: NonNullable<SourceState["dropboxPoll"]>, dir: string) => void) | null = null;

/** Statuses FDM itself set lately, so a sync that read Notion just before can't put the old one back. */
const ownWrites = new Map<string, { progress: string; at: number }>();

export interface SyncLogEntry {
  text: string;
  at: number;
  done: boolean;
}

export const useProjects = create<ProjectsState>((set, get) => {
  // ---------------------------------------------------------------- ledger
  const persist = () => { saveJson(LEDGER_KEY, get().ledger); };

  function patchEntry(pageId: string, fn: (e: LedgerEntry) => LedgerEntry) {
    const cur = get().ledger[pageId];
    if (!cur) return;
    set({ ledger: { ...get().ledger, [pageId]: fn(cur) } });
    persist();
  }

  function patchSource(pageId: string, url: string, patch: Partial<SourceState>) {
    patchEntry(pageId, (e) => ({ ...e, sources: e.sources.map((s) => (s.url === url ? { ...s, ...patch } : s)) }));
  }

  function projectDirFor(p: NotionProject): string {
    const root = effectiveStaging();
    if (!root) throw new Error("Choose a download folder first (Settings → Notion).");
    return `${trimEnd(root)}/${safeFolderName(p.client)}/${safeFolderName(p.name)}`;
  }

  /** Ensure a ledger entry and a source row for `url`; returns the source. */
  function ensureSource(p: NotionProject, url: string): SourceState {
    let entry = get().ledger[p.id];
    if (!entry) {
      entry = { pageId: p.id, client: p.client, couple: p.name, projectDir: projectDirFor(p), sources: [], drives: {} };
    }
    if (!entry.snapshot) {
      entry = { ...entry, snapshot: { name: p.name, client: p.client, hardDrives: [...p.hardDrives], notionUrl: p.url } };
    }
    let src = entry.sources.find((s) => s.url === url);
    if (!src) {
      src = { url, kind: classifyLink(url), dir: "", status: "todo" };
      // A source added after the local copy was removed downloads into a fresh (partial) local folder.
      entry = { ...entry, sources: [...entry.sources, src], localRemoved: false };
    }
    set({ ledger: { ...get().ledger, [p.id]: entry } });
    persist();
    return src;
  }

  /** The user's own Google Drive accounts (not Shared Links), in sidebar order. */
  function driveAccounts() {
    return useApp.getState().accounts.filter((a) => a.provider === "drive" && !a.id.startsWith("drivelink_"));
  }
  function labelOf(a: { id: string; label: string }) {
    return accountLabel(useAccountMeta.getState().byId[a.id]?.label, a);
  }
  /** An account's display name by id (any account: Drive, Dropbox, Shared Drives, Shared Links). */
  function labelById(id: string) {
    const a = useApp.getState().accounts.find((x) => x.id === id);
    return a ? labelOf(a) : id;
  }
  /** Load an account's saved index from disk so it can be searched (never starts a crawl). */
  async function loadIndex(accountId: string) {
    const a = useApp.getState().accounts.find((x) => x.id === accountId);
    if (a) await useIndex.getState().ensureLoaded(a);
  }
  /** Download a Drive link's folder from the copy found in one of the user's accounts. */
  async function queueFromAccount(p: NotionProject, url: string, hit: DriveHit) {
    // A live Drive search hit carries only its name: find the folder's real path from its id first.
    const path = hit.provider === "drive" && hit.id ? await driveFolderPath(hit.accountId, hit.id) : hit.path;
    hit = { ...hit, path };
    const dir = sourceDir(p, url, hit.name);
    const found = { accountId: hit.accountId, accountLabel: hit.accountLabel, path: hit.path };
    patchSource(p.id, url, { dir, status: "queued", queuedAt: Date.now(), found, choices: undefined, error: undefined, needsAccess: undefined, viaLink: undefined });
    useTransfers.getState().enqueue(hit.accountId, [{ path: hit.path, name: hit.name, isDir: true, size: 0, id: "" }], dir);
  }

  /** Per-source folder under projectDir, made unique within the project. */
  function sourceDir(p: NotionProject, url: string, name: string): string {
    const entry = get().ledger[p.id]!;
    const base = `${entry.projectDir}/${safeFolderName(name)}`;
    const taken = new Set(entry.sources.filter((s) => s.url !== url && s.dir).map((s) => normPath(s.dir)));
    let dir = base;
    for (let i = 2; taken.has(normPath(dir)); i++) dir = `${base} (${i})`;
    return dir;
  }

  // ----------------------------------------------------- Notion write-back
  /** Each transition fires at most once per project (flag set before the await). */
  async function writeBack(pageId: string) {
    if (!useSettings.getState().notionWriteBack) return;
    const e = get().ledger[pageId];
    if (!e) return;
    const send = async (from: "Not Downloaded" | "Downloaded", to: "Downloaded" | "Copied") => {
      try {
        const r = await notionSetProgress(pageId, from, to);
        if (r.outcome === "Skipped") {
          patchEntry(pageId, (x) => ({ ...x, notionNote: `Status is ${r.current} in Notion — not updated` }));
        } else {
          // Show the new Notion status straight away (the next refresh re-reads it anyway).
          set({ projects: get().projects.map((p) => (p.id === pageId ? { ...p, progress: to } : p)) });
        }
      } catch (err) {
        patchEntry(pageId, (x) => ({ ...x, notionNote: `Notion update failed: ${errMsg(err)}` }));
        set({ error: errMsg(err) });
      }
    };
    // Flags are set before each await so a transition can never fire twice.
    if ((allSourcesDone(e) || projectStage(e) === "on-drive") && !e.notionDownloadedSent) {
      patchEntry(pageId, (x) => ({ ...x, notionDownloadedSent: true }));
      await send("Not Downloaded", "Downloaded");
    }
    const cur = get().ledger[pageId];
    if (cur && projectStage(cur) === "on-drive" && !cur.notionCopiedSent) {
      patchEntry(pageId, (x) => ({ ...x, notionCopiedSent: true }));
      await send("Downloaded", "Copied");
    }
  }

  // --------------------------------------------------------- dropbox poll
  const timers = dropboxPolls;

  /** Poll for the "Added to my Dropbox" copy. Name hits only count for paths that weren't in `snapshot`. */
  function startPoll(pageId: string, url: string, poll: NonNullable<SourceState["dropboxPoll"]>, dir: string) {
    const key = `${pageId}|${url}`;
    if (timers.has(key)) return;
    const startedAt = Date.now();
    let busy = false;
    const stop = () => {
      const t = timers.get(key);
      if (t) clearInterval(t);
      timers.delete(key);
    };
    const tick = async () => {
      if (busy) return;
      busy = true;
      try {
        const hit = await dropboxFindSaved(poll.name, poll.sharedFolderId, poll.id, poll.snapshot);
        if (hit) {
          stop();
          patchSource(pageId, url, { dropbox: hit, dropboxPoll: undefined, status: "queued", queuedAt: Date.now(), error: undefined });
          useTransfers.getState().enqueue(hit.accountId, [{ path: hit.path, name: poll.name, isDir: true, size: 0, id: "" }], dir);
        } else if (Date.now() - startedAt >= POLL_TIMEOUT_MS) {
          stop();
          patchSource(pageId, url, { status: "failed", dropboxPoll: undefined, error: "Not found in your connected Dropbox accounts" });
        }
      } catch (err) {
        // Keep polling (transient), but surface the latest error on the source.
        patchSource(pageId, url, { error: errMsg(err) });
        if (Date.now() - startedAt >= POLL_TIMEOUT_MS) {
          stop();
          patchSource(pageId, url, { status: "failed", dropboxPoll: undefined, error: errMsg(err) });
        }
      } finally {
        busy = false;
      }
    };
    timers.set(key, setInterval(() => void tick(), POLL_MS));
  }

  // ----------------------------------------------------------- history sync
  /** Re-derive source status from finished downloads, then fire due Notion write-backs. */
  function syncLedger() {
    const state = get();
    const history = useHistory.getState().items;
    const { queue, jobs, inflight } = useTransfers.getState();
    let changed = false;
    const ledger: Ledger = { ...state.ledger };
    for (const [id, entry] of Object.entries(ledger)) {
      let touched = false;
      const sources = entry.sources.map((s) => {
        // A "stopped" source is re-checked too: its finish may have been recorded a moment later.
        const stopped = s.status === "failed" && s.error === DOWNLOAD_STOPPED;
        if ((s.status !== "queued" && !stopped) || !s.dir) return s;
        const pending =
          queue.some((q) => isUnder(q.dest, s.dir)) ||
          inflight.some((q) => isUnder(q.dest, s.dir)) ||
          jobs.some((j) => !j.finished && isUnder(j.dest, s.dir));
        if (pending) return s;
        // History is append-only: ignore entries from before this (re)queue.
        const mine = history.filter((h) => isUnder(h.dest, s.dir) && h.at >= (s.queuedAt ?? 0));
        if (mine.length === 0) {
          // Nothing queued, running or recorded: the transfer was stopped and deleted (that removes
          // its history), or never started. Stop showing it as downloading.
          if (stopped || Date.now() - (s.queuedAt ?? 0) < QUEUE_GRACE_MS) return s;
          touched = true;
          return { ...s, status: "failed" as const, error: DOWNLOAD_STOPPED };
        }
        // Any failed/cancelled file means the source is incomplete: never report it as done.
        const bad = mine.find((h) => h.status !== "success");
        touched = true;
        if (!bad) return { ...s, status: "done" as const, error: undefined };
        return { ...s, status: "failed" as const, error: bad?.error || (bad?.status === "cancelled" ? "Cancelled" : "Download failed") };
      });
      if (touched) {
        ledger[id] = { ...entry, sources };
        changed = true;
      }
    }
    if (changed) {
      set({ ledger });
      persist();
    }
    for (const id of Object.keys(get().ledger)) {
      const e = get().ledger[id];
      if (allSourcesDone(e) && !e.notionDownloadedSent) void writeBack(id);
    }
  }

  // ------------------------------------------------------------- copy one drive
  /**
   * Copy + verify the project to one drive. A drive that already holds a verified copy only gets the
   * sources that finished after it (each `<projectDir>/<source>` -> `<drive>/<Client>/<Couple>/<source>`),
   * never a whole-project compare against a drive that has more than local.
   */
  async function copyToDrive(p: NotionProject, name: string) {
    const entry = get().ledger[p.id]!;
    const prev: DriveCopyState | undefined = entry.drives[name];
    const covered = prev?.covered;
    const record = (patch: Partial<DriveCopyState> & { status: DriveCopyState["status"] }) =>
      patchEntry(p.id, (e) => ({ ...e, drives: { ...e.drives, [name]: { path: e.drives[name]?.path ?? "", covered: e.drives[name]?.covered, ...patch } } }));
    const drive = get().drives.find((d) => sameDrive(d.name, name));
    if (!drive) {
      record({ status: "failed", error: "Drive isn't connected" });
      return;
    }
    const dst = driveDest(drive, entry);
    const done = entry.sources.filter((s) => s.status === "done");
    // Top-up: the drive verified earlier and keeps that copy; only the later sources go.
    const topUp = !!covered && covered.length > 0;
    const units = topUp
      ? done.filter((s) => !covered!.includes(s.url)).map((s) => ({ src: s.dir, dst: `${dst}/${relToProject(entry.projectDir, s.dir)}` }))
      : [{ src: entry.projectDir, dst }];
    const allUrls = [...new Set([...(covered ?? []), ...done.map((s) => s.url)])];
    if (units.length === 0) {
      record({ status: "verified", path: dst, error: undefined, covered: allUrls });
      return;
    }
    if (!topUp && (entry.localRemoved || entry.localIncomplete)) {
      record({ status: "failed", path: dst, error: "The local copy was removed, so the whole project can't be copied to this drive" });
      return;
    }
    record({ status: "copying", path: dst, error: undefined });
    try {
      const cmps: DirCompare[] = [];
      for (const u of units) cmps.push(await compareProject(u.src, u.dst));
      const decision = planCopy(cmps, drive.free);
      if (decision.action === "skip") {
        record({ status: "verified", path: dst, covered: allUrls });
      } else if (decision.action === "conflict") {
        const files = cmps.flatMap((c) => (c.kind === "Different" ? c.conflicts : [])).slice(0, 3).join(", ");
        record({ status: "failed", path: dst, error: `Different files already at the destination${files ? ` (${files})` : ""}` });
      } else if (decision.action === "need-space") {
        record({ status: "failed", path: dst, error: `Not enough free space on ${drive.name} (${formatBytes(decision.needBytes)} more needed)` });
      } else {
        let problem: string | null = null;
        for (let i = 0; i < units.length && !problem; i++) {
          if (cmps[i].kind === "Identical") continue;
          const report = await copyProject(`${p.id}:${drive.name}:${Date.now()}`, units[i].src, units[i].dst);
          if (!report.ok) {
            problem = report.error
              ?? `Verification failed: ${report.missing.length} missing, ${report.sizeMismatch.length} size mismatch`;
          }
        }
        if (problem) record({ status: "failed", path: dst, error: problem });
        else record({ status: "verified", path: dst, covered: allUrls });
      }
    } catch (err) {
      record({ status: "failed", path: dst, error: errMsg(err) });
      set({ error: errMsg(err) });
    }
  }

  resumePoll = startPoll;

  // ------------------------------------------------------------- Notion cache
  function loadCache(dbId: string): ProjectsCache | null {
    const c = loadBig<ProjectsCache | null>(PROJECTS_CACHE_KEY, null);
    return c && c.dbId === dbId && Array.isArray(c.projects) ? c : null;
  }


  let showSeq = 0;
  let showing: Promise<void> | null = null;

  /** What was there before, wherever nothing changed: only the rows that did change redraw. */
  const keep = <T,>(was: Record<string, T>, now: Record<string, T>): Record<string, T> => {
    let same = Object.keys(was).length === Object.keys(now).length;
    const out: Record<string, T> = {};
    for (const [id, v] of Object.entries(now)) {
      out[id] = id in was && JSON.stringify(was[id]) === JSON.stringify(v) ? was[id] : v;
      if (out[id] !== was[id]) same = false;
    }
    return same ? was : out;
  };

  const applyView = (cache: ProjectsCache, view: CacheView) => {
    const st = get();
    // The cards themselves come from the cache: the worker's are copies.
    const projects = cache.projects.filter((p) => !isTemplateCard(p));
    const sameCards = projects.length === st.projects.length && projects.every((p, i) => p === st.projects[i]);
    set({
      projects: sameCards ? st.projects : projects,
      sources: keep(st.sources, view.sources),
      commentAuthors: keep(st.commentAuthors, view.commentAuthors),
      renders: keep(st.renders, view.renders),
      commentsKnown: keep(st.commentsKnown, view.commentsKnown),
      successProjects: cache.success,
      // An older cache without the hidden list leaves it to the lazy loader (the next full listing fills it).
      ...(Array.isArray(cache.hidden) ? { hiddenProjects: cache.hidden } : {}),
      projectsLoaded: true,
    });
  };

  /**
   * Put a cache on screen. The links are sorted in a background worker; if a newer cache is shown
   * meanwhile, this waits for that one instead.
   */
  function showCache(cache: ProjectsCache): Promise<void> {
    const mine = ++showSeq;
    const view = loadView(cache);
    if (!(view instanceof Promise)) {
      applyView(cache, view);
      return Promise.resolve();
    }
    const run: Promise<void> = view.then((v) => {
      if (mine !== showSeq) return showing ?? undefined;
      showing = null;
      applyView(cache, v);
    });
    showing = run;
    return run;
  }

  /** One card changed: redo that card alone, at once (all of them would hold the window up). */
  function showCard(cache: ProjectsCache, id: string) {
    const only = (l: NotionProject[] | undefined) => (l ?? []).filter((p) => p.id === id);
    const v = buildView({ ...cache, projects: only(cache.projects), success: only(cache.success), hidden: only(cache.hidden) });
    const st = get();
    applyView(cache, {
      sources: { ...st.sources, ...v.sources },
      commentAuthors: { ...st.commentAuthors, ...v.commentAuthors },
      renders: { ...st.renders, ...v.renders },
      commentsKnown: { ...st.commentsKnown, ...v.commentsKnown },
    });
    // Anything still being sorted is from before this change.
    if (showing) void showCache(cache).catch(() => {});
  }

  /** Fetch comment links for `ids` (2 at a time), saving each into the cache as it arrives. */
  async function fetchComments(gen: number, ids: string[]) {
    if (ids.length === 0) return;
    set({ commentsLoading: true });
    const failures: string[] = [];
    let next = 0;
    // Answers are saved together every moment or so, not one by one: each save writes the whole list
    // and redraws the page, which a couple of hundred cards in a row turned into seconds of lag.
    const got = new Map<string, CommentCache>();
    let saved = Date.now();
    let written = 0;
    const save = () => {
      saved = Date.now();
      const fresh = got.size ? loadCache(useSettings.getState().notionDbId) : null;
      if (!fresh) return;
      const news = [...got].some(([id, c]) => {
        const old = fresh.comments[id];
        return !old?.fetchedAt || JSON.stringify(old.links) !== JSON.stringify(c.links);
      });
      const updated: ProjectsCache = { ...fresh, comments: { ...fresh.comments, ...Object.fromEntries(got) } };
      written += got.size;
      got.clear();
      saveBig(PROJECTS_CACHE_KEY, updated);
      if (news) void showCache(updated).catch(() => {});
    };
    const worker = async () => {
      while (next < ids.length && gen === refreshGen) {
        const id = ids[next++];
        const dbId = useSettings.getState().notionDbId;
        const cache = loadCache(dbId);
        const p = cache && [...cache.projects, ...cache.success, ...(cache.hidden ?? [])].find((x) => x.id === id);
        if (!cache || !p) continue;
        try {
          const links = (await notionCommentLinks(p.id)) ?? [];
          if (gen !== refreshGen) return;
          got.set(id, { links, fetchedAt: Date.now(), pageEdited: p.lastEdited ?? "" });
          if (got.size + written === ids.length || Date.now() - saved > 3000) save();
        } catch (err) {
          failures.push(`${p.name}: ${errMsg(err)}`);
        }
      }
    };
    await Promise.all(Array.from({ length: COMMENT_CONCURRENCY }, worker));
    if (gen !== refreshGen) return;
    save();
    set({
      commentsLoading: false,
      ...(failures.length ? { error: `Couldn't read Notion comments for ${failures.length} project(s): ${failures[0]}` } : {}),
    });
    syncLedger();
  }

  // ------------------------------------------------------------- the store
  return {
    projects: [],
    projectsLoaded: false,
    sources: {},
    commentAuthors: {},
    renders: {},
    commentsKnown: {},
    lastSync: null,
    syncing: null,
    loading: false,
    listProgress: null,
    syncLog: [],
    successProjects: null,
    hiddenProjects: null,
    confirmedMatches: loadJson<Record<string, string>>(CONFIRMED_KEY, {}),
    confirmMatch: (folderPath, pageId) => {
      const next = { ...get().confirmedMatches, [folderPath]: pageId };
      set({ confirmedMatches: next });
      saveJson(CONFIRMED_KEY, next);
    },
    noteProgress: (id, progress) => {
      ownWrites.set(id, { progress, at: Date.now() });
      set((st) => ({ projects: st.projects.map((p) => (p.id === id ? { ...p, progress } : p)) }));
      const cache = loadCache(useSettings.getState().notionDbId);
      const card = cache && [...cache.projects, ...cache.success, ...(cache.hidden ?? [])].find((p) => p.id === id);
      if (!cache || !card) return;
      const { cache: next } = applyDelta(cache, [{ ...card, progress }]);
      saveBig(PROJECTS_CACHE_KEY, next);
      showCard(next, id);
    },
    commentsLoading: false,
    error: null,
    ledger: recoverLedger(loadJson<Ledger>(LEDGER_KEY, {})),
    drives: [],
    copyProgress: {},
    syncLedger,

    sync: async (opts = {}) => {
      const dbId = useSettings.getState().notionDbId;
      if (fullRun && fullRun.dbId === dbId) return fullRun.done;
      if (!dbId) {
        set({ error: "Set the Notion database in Settings first." });
        return;
      }
      const gen = ++refreshGen;
      const startedAt = Date.now();
      let cache = loadCache(dbId);
      const full = !!opts.full || needsFull(cache, dbId, startedAt);
      let finished = () => {};
      if (full) {
        const run = { dbId, done: new Promise<void>((r) => (finished = r)) };
        fullRun = run;
        void run.done.then(() => {
          if (fullRun === run) fullRun = null;
        });
      }
      // Show what we had straight away; Notion only has to tell us what changed.
      if (cache) void showCache(cache).catch(() => {});
      set({ loading: !cache, syncing: full ? "full" : "quick", commentsLoading: false, listProgress: null, ...(opts.quiet ? {} : { error: null }), ...(full ? { syncLog: [] } : {}) });
      // A step of a full sync: shown as running, then replaced by what it found.
      const step = (now: string) => full && gen === refreshGen && set((st) => ({ syncLog: [...st.syncLog, { text: now, at: Date.now(), done: false }] }));
      const stepDone = (text: string) => full && gen === refreshGen && set((st) => ({ syncLog: st.syncLog.map((l, i) => (i === st.syncLog.length - 1 ? { ...l, text, done: true } : l)) }));
      const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
      let unlisten: UnlistenFn | null = null;
      // A full listing is three calls: keep counting across them.
      let read = 0;
      const all = async (scope: "active" | "success" | "hidden") => {
        const list = (await notionListProjects(dbId, scope)) ?? [];
        read += list.length;
        return list;
      };
      try {
        try {
          unlisten = await listen<NotionListProgress>("notion-list-progress", (ev) => {
            if (gen === refreshGen) set({ listProgress: { ...ev.payload, pages: ev.payload.pages + read } });
          });
        } catch {
          /* no Tauri runtime */
        }
        let changed = 0;
        try {
          if (full) {
            const before = new Map([...(cache?.projects ?? []), ...(cache?.success ?? []), ...(cache?.hidden ?? [])].map((x) => [x.id, JSON.stringify(x)]));
            step("Reading active projects");
            const active = await all("active");
            stepDone(`Read ${plural(active.length, "active project", "active projects")}`);
            step("Reading finished projects");
            const success = await all("success");
            stepDone(`Read ${plural(success.length, "finished project", "finished projects")}`);
            step("Reading delivered, lost or archived");
            const hidden = await all("hidden");
            stepDone(`Read ${hidden.length} delivered, lost or archived`);
            changed = [...active, ...success, ...hidden].filter((p) => before.get(p.id) !== JSON.stringify(p)).length;
            // Links already found stay on screen while every card's comments are read again.
            const reread = opts.full || oldCache(cache);
            const comments = Object.fromEntries(Object.entries(cache?.comments ?? {}).map(([id, c]) => [id, reread ? { ...c, fetchedAt: 0 } : c]));
            cache = {
              ...emptyCache(dbId),
              comments,
              projects: active.filter((p) => bucketOf(p.progress) === "shown"),
              success: success.filter((p) => bucketOf(p.progress) === "success"),
              hidden: hidden.filter((p) => bucketOf(p.progress) === "drop"),
              fullAt: new Date(startedAt).toISOString(),
              syncedAt: new Date(startedAt).toISOString(),
            };
          } else {
            const since = new Date(Date.parse(cache!.syncedAt) - DELTA_OVERLAP_MS).toISOString();
            const delta = (await notionListChanged(dbId, since)) ?? [];
            const applied = applyDelta(cache!, delta);
            cache = { ...applied.cache, syncedAt: new Date(startedAt).toISOString() };
            changed = applied.changedCount;
            // applyDelta keeps the hidden list (delivered, Archived, Lost, Transfered) current too: a twin
            // card that just became delivered still blocks its couple's folder from looking all-Success.
          }
        } finally {
          unlisten?.();
          unlisten = null;
          if (gen === refreshGen) set({ listProgress: null });
        }
        if (gen !== refreshGen) return;
        // Statuses FDM set while this sync was reading Notion are newer than what it read. (Not ones from
        // the moment it started: a refused move puts the old status back, then asks Notion for the truth.)
        const mine = [...ownWrites.entries()].filter(([, w]) => w.at > startedAt);
        if (mine.length) {
          const all = [...cache.projects, ...cache.success, ...(cache.hidden ?? [])];
          const cards = mine.flatMap(([id, w]) => all.filter((c) => c.id === id).map((c) => ({ ...c, progress: w.progress })));
          cache = { ...applyDelta(cache, cards).cache, syncedAt: cache.syncedAt };
        }
        for (const [id, w] of ownWrites) if (Date.now() - w.at > 10 * 60_000) ownWrites.delete(id);
        saveBig(PROJECTS_CACHE_KEY, cache);
        await showCache(cache);
        if (gen !== refreshGen) return;
        step("Saving");
        stepDone(`Saved: ${plural(changed, "card changed", "cards changed")}`);
        set({ loading: false, lastSync: { at: cache.syncedAt, changed, full } });
        syncLedger();
        // Comments are slow (one call per card): check them in the background so the sync is
        // reported as soon as the cards are read. commentsLoading shows that it's still going.
        void fetchComments(gen, staleComments(cache, Date.now())).catch(() => {});
      } catch (err) {
        // The cache (and its sync time) stays as it was: the next sync asks for the same window again.
        if (gen === refreshGen) set({ loading: false, commentsLoading: false, ...(opts.quiet ? {} : { error: errMsg(err) }) });
        stepDone(`Stopped: ${errMsg(err)}`);
      } finally {
        if (gen === refreshGen) set({ syncing: null });
        finished();
      }
    },

    clearNotionCache: async () => {
      // A full sync that's running builds a fresh list anyway, and its result must not be lost.
      if (!fullRun) clearBig(PROJECTS_CACHE_KEY);
      await get().sync({ full: true });
    },

    refresh: () => get().sync(),

    refreshComments: async (pageId) => {
      await fetchComments(refreshGen, [pageId]);
    },

    loadSuccessProjects: async (force = false) => {
      const cached = get().successProjects;
      if (cached && !force) return cached;
      const dbId = useSettings.getState().notionDbId;
      if (!dbId) return [];
      // A refresh that began mid-flight cleared the cache: never let the stale result repopulate it.
      for (;;) {
        const gen = refreshGen;
        const list = await notionListProjects(dbId, "success");
        if (gen === refreshGen) {
          set({ successProjects: list });
          return list;
        }
      }
    },

    loadHiddenProjects: async (force = false) => {
      const cached = get().hiddenProjects;
      if (cached && !force) return cached;
      const dbId = useSettings.getState().notionDbId;
      if (!dbId) return [];
      for (;;) {
        const gen = refreshGen;
        const list = await notionListProjects(dbId, "hidden");
        if (gen === refreshGen) {
          set({ hiddenProjects: list });
          return list;
        }
      }
    },

    refreshDrives: async (opts) => {
      try {
        const drives = (await listExternalDrives()) ?? [];
        if (opts?.quiet && JSON.stringify(drives) === JSON.stringify(get().drives)) return;
        const paths = (ds: ExtDrive[]) => ds.map((d) => normPath(d.path)).sort().join("|");
        const changedSet = paths(drives) !== paths(get().drives);
        set({ drives });
        // Free space changes every poll during a copy; folder names only change when a drive comes or goes.
        if (changedSet || !opts?.quiet) await get().rescanDrives();
      } catch (err) {
        if (!opts?.quiet) set({ error: errMsg(err) });
      }
    },

    scans: {},

    rescanDrives: async () => {
      const scans: Record<string, DriveProjectFolder[]> = {};
      for (const d of get().drives) {
        try {
          scans[d.path] = (await driveProjectFolders(d.path)) ?? [];
        } catch {
          scans[d.path] = [];
        }
      }
      set({ scans });
    },

    knownClients: () => {
      const { projects, successProjects, hiddenProjects } = get();
      return [...new Set([...projects, ...(successProjects ?? []), ...(hiddenProjects ?? [])].map((p) => p.client).filter((c) => c.trim()))];
    },

    newSources: (p) => {
      return newSourceUrls(get().sources[p.id], get().ledger[p.id]);
    },

    startSource: async (p, url) => {
      if (!p.client.trim()) {
        set({ error: CLIENT_MISSING });
        return;
      }
      try {
        const src = ensureSource(p, url);
        if (src.status === "queued" || src.status === "done") return;
        const kind = src.kind;
        if (kind === "dropbox") {
          if (src.dropbox) {
            const meta = await dropboxLinkMeta(url);
            const dir = src.dir || sourceDir(p, url, meta.name);
            patchSource(p.id, url, { dir, status: "queued", queuedAt: Date.now(), error: undefined });
            useTransfers.getState().enqueue(src.dropbox.accountId, [{ path: src.dropbox.path, name: meta.name, isDir: true, size: 0, id: "" }], dir);
            return;
          }
          await get().addToDropbox(p, url);
          return;
        }
        if (kind === "drive") {
          const id = driveFolderId(url);
          if (!id) {
            patchSource(p.id, url, { status: "failed", error: "Only Google Drive folder links can be downloaded" });
            return;
          }
          // 1. Already in one of the user's Google accounts (FDM's index)? Download from there.
          const accts = driveAccounts();
          const found = await lookupDriveFolder(id, p.name, accts.map((a) => ({ id: a.id, label: labelOf(a) })), liveLookupDeps(loadIndex, labelById));
          if (found.exact) return await queueFromAccount(p, url, found.exact);
          // 2. An account can open the link directly.
          const reader = await driveFindReader(id);
          if (reader) {
            const dir = sourceDir(p, url, reader.name);
            patchSource(p.id, url, { dir, error: undefined, needsAccess: undefined });
            const problem = await downloadShortcutFolder(reader.accountId, reader.name, id, dir);
            // "queued" only once it really is in Transfers (until then it isn't "stopped" either).
            patchSource(p.id, url, problem ? { status: "failed", error: problem } : { status: "queued", queuedAt: Date.now() });
            return;
          }
          // 3. A same-named folder: the user decides (it could be another couple's footage).
          if (found.byName.length > 0) {
            patchSource(p.id, url, { status: "todo", choices: found.byName, error: undefined, needsAccess: undefined });
            return;
          }
          // 4. Not in any account: go through a Shared Link.
          await get().useSharedLink(p, url);
          return;
        }
        const dir = sourceDir(p, url, classifyTransferUrl(url).name);
        patchSource(p.id, url, { dir, status: "queued", queuedAt: Date.now(), error: undefined });
        useTransfers.getState().enqueueUrl(url, dir);
      } catch (err) {
        if (get().ledger[p.id]) patchSource(p.id, url, { status: "failed", error: errMsg(err) });
        set({ error: errMsg(err) });
      }
    },

    beginProject: async (p, loc, note) => {
      const prev = get().ledger[p.id];
      const projectDir = projectDirIn(loc.path, p.client, p.name);
      const entry: LedgerEntry = prev
        ? { ...prev, projectDir: prev.sources.some((s) => s.dir) ? prev.projectDir : projectDir, location: prev.location ?? { pc: loc.pc, root: loc.path } }
        : { pageId: p.id, client: p.client, couple: p.name, projectDir, sources: [], drives: {}, location: { pc: loc.pc, root: loc.path } };
      set({ ledger: { ...get().ledger, [p.id]: entry } });
      persist();
      if (!note || entry.locationNoteSent) return;
      try {
        await notionAddComment(p.id, locationNote(loc.pc, entry.projectDir));
        patchEntry(p.id, (e) => ({ ...e, locationNoteSent: true }));
      } catch (err) {
        patchEntry(p.id, (e) => ({ ...e, notionNote: `Couldn't add the location to Notion: ${errMsg(err)}` }));
      }
    },

    checkDriveLink: async (p, url) => {
      const id = driveFolderId(url);
      if (!id) return null;
      return lookupDriveFolder(id, p.name, driveAccounts().map((a) => ({ id: a.id, label: labelOf(a) })), liveLookupDeps(loadIndex, labelById));
    },

    checkLink: async (p, url) => {
      const kind = classifyLink(url);
      if (kind === "drive") {
        const r = await get().checkDriveLink(p, url);
        return r ? { provider: "drive", ...r } : null;
      }
      if (kind !== "dropbox") return null;
      // Dropbox's own answer (the link's name and any copy with its id) is a network call: keep it a
      // few minutes. The index search below is local and always runs fresh.
      let remote = presenceCache.get(url);
      if (!remote || Date.now() - remote.at >= PRESENCE_TTL_MS) {
        const meta = await dropboxLinkMeta(url);
        // Only an id match is the same folder: a same-named one may be another couple's footage.
        const saved = await dropboxFindSaved(meta.name, meta.sharedFolderId, meta.id, null);
        remote = { at: Date.now(), name: meta.name, saved };
        presenceCache.set(url, remote);
      }
      const { name, saved } = remote;
      const acct = saved && useApp.getState().accounts.find((a) => a.id === saved.accountId);
      if (saved) {
        return { provider: "dropbox", exact: { accountId: saved.accountId, accountLabel: acct ? labelOf(acct) : saved.accountId, path: saved.path, name }, byName: [] };
      }
      // No copy with the link's id (e.g. the footage was copied in): look in FDM's index of the
      // Dropbox accounts for folders named for the same couple. Suggestions, never assumed.
      const boxes = useApp.getState().accounts.filter((a) => a.provider === "dropbox" && !a.id.startsWith("dropboxlink_"));
      const { byName } = await lookupDriveFolder("", p.name, boxes.map((a) => ({ id: a.id, label: labelOf(a) })), liveLookupDeps(loadIndex, labelById));
      return { provider: "dropbox", exact: null, byName };
    },

    skipSources: (p, urls) => {
      for (const url of urls) {
        const src = ensureSource(p, url);
        if (src.status === "todo" || src.status === "failed") patchSource(p.id, url, { status: "skipped", error: undefined });
      }
    },

    useDriveFolder: async (p, url, hit) => {
      try {
        ensureSource(p, url);
        await queueFromAccount(p, url, hit);
      } catch (err) {
        patchSource(p.id, url, { status: "failed", error: errMsg(err) });
      }
    },

    useSharedLink: async (p, url) => {
      const id = driveFolderId(url);
      if (!id) return;
      ensureSource(p, url);
      const base = driveAccounts()[0];
      if (!base) {
        patchSource(p.id, url, { status: "failed", choices: undefined, needsAccess: true, error: "Connect a Google Drive account to download Drive links." });
        return;
      }
      const dir = sourceDir(p, url, p.name);
      patchSource(p.id, url, { dir, choices: undefined, error: undefined, needsAccess: undefined });
      const problem = await downloadViaSharedLink(base.id, p.name, id, dir);
      patchSource(p.id, url, problem
        ? { status: "failed", viaLink: undefined, needsAccess: true, error: NO_ACCESS }
        : { status: "queued", queuedAt: Date.now(), viaLink: true });
    },

    addToDropbox: async (p, url) => {
      if (timers.has(`${p.id}|${url}`)) return;
      if (!p.client.trim()) {
        set({ error: CLIENT_MISSING });
        return;
      }
      try {
        ensureSource(p, url);
        const meta = await dropboxLinkMeta(url);
        const dir = sourceDir(p, url, meta.name);
        patchSource(p.id, url, { dir, status: "cloud-pending", error: undefined });
        // Already saved to one of the user's Dropbox accounts? Only an id match (the link's own file /
        // shared-folder id) skips the browser; a same-named folder may be another couple's footage.
        const saved = await dropboxFindSaved(meta.name, meta.sharedFolderId, meta.id, null);
        presenceCache.delete(url); // it may be in an account now
        if (saved) {
          patchSource(p.id, url, { dropbox: saved, status: "queued", queuedAt: Date.now() });
          useTransfers.getState().enqueue(saved.accountId, [{ path: saved.path, name: meta.name, isDir: true, size: 0, id: "" }], dir);
          return;
        }
        // Which same-named folders exist BEFORE the browser opens: those are never taken as the new copy.
        const snapshot: SavedSnapshot = await dropboxSavedSnapshot(meta.name);
        const poll = { name: meta.name, id: meta.id ?? null, sharedFolderId: meta.sharedFolderId ?? null, snapshot };
        patchSource(p.id, url, { dropboxPoll: poll });
        // The OS hands the URL to the default browser; its active profile decides the Dropbox account.
        await openWebLink(url);
        startPoll(p.id, url, poll, dir);
      } catch (err) {
        patchSource(p.id, url, { status: "failed", dropboxPoll: undefined, error: errMsg(err) });
        set({ error: errMsg(err) });
      }
    },

    copyTo: async (p, driveNames) => {
      if (copyInFlight.has(p.id)) {
        set({ error: "Already copying" });
        return;
      }
      if (!p.client.trim()) {
        set({ error: CLIENT_MISSING });
        return;
      }
      const entry = get().ledger[p.id];
      if (!entry) {
        set({ error: "Download the project before copying it." });
        return;
      }
      if (!allSourcesDone(entry)) {
        set({ error: "Not copying yet: some sources are still downloading or failed." });
        return;
      }
      copyInFlight.add(p.id);
      try {
        // Sticky: every drive ever chosen for this project must verify before the local copy can go.
        patchEntry(p.id, (e) => ({
          ...e, needsDriveChoice: false, autoCopyEligible: false, chosenDrives: [...new Set([...(e.chosenDrives ?? []), ...driveNames])],
        }));
        for (const name of driveNames) await copyToDrive(p, name);
      } finally {
        copyInFlight.delete(p.id);
        set((st) => {
          const { [p.id]: _gone, ...rest } = st.copyProgress;
          return { copyProgress: rest };
        });
      }
      void get().refreshDrives();
      const after = get().ledger[p.id];
      if (after && canRemoveLocal(after) && !after.localRemoved && useSettings.getState().autoCopy) await get().removeLocal(p);
      await writeBack(p.id);
    },

    dropDrive: (p, driveName) => {
      const e = get().ledger[p.id];
      if (!e) return;
      if (e.drives[driveName]?.status === "copying" || copyInFlight.has(p.id)) {
        set({ error: "Wait for the copy to finish first." });
        return;
      }
      patchEntry(p.id, (x) => {
        const { [driveName]: _gone, ...drives } = x.drives;
        return { ...x, drives, chosenDrives: (x.chosenDrives ?? []).filter((n) => n !== driveName) };
      });
      void writeBack(p.id);
    },

    removeLocal: async (p) => {
      const e = get().ledger[p.id];
      if (!e) return;
      if (!canRemoveLocal(e)) {
        set({ error: "Not removing the local copy: it isn't verified on every chosen drive." });
        return;
      }
      try {
        const root = effectiveStaging();
        if (!root) throw new Error("No download folder set");
        await deleteDirPermanently(e.projectDir, root);
        patchEntry(p.id, (x) => ({ ...x, localRemoved: true, localIncomplete: true }));
      } catch (err) {
        set({ error: errMsg(err) });
      }
    },

    deleteFromDrive: async (drive, folderPath, pageId, opts) => {
      // Only ever a drive we just listed; the backend guard is fail-closed on this root.
      const known = get().drives.find((d) => normPath(d.path) === normPath(drive.path));
      let problem: string | null = null;
      if (!known) {
        problem = "That drive isn't connected.";
      } else {
        // The Success list is cached: re-read every card of the couple right now. One raw folder serves
        // the film, teaser and reels, so all of them must still be success.
        const ids = Array.isArray(pageId) ? pageId : [pageId];
        if (ids.length === 0) problem = "Nothing was deleted: no Notion card to re-check for this folder.";
        for (const id of problem ? [] : ids) {
          let progress: string | null = null;
          try {
            progress = await notionGetProgress(id);
          } catch (err) {
            problem = `Nothing was deleted: couldn't re-check the project in Notion (${errMsg(err)})`;
            break;
          }
          if (norm(progress) !== "success") {
            problem = `Nothing was deleted: a project of this couple is "${progress || "no status"}" in Notion now, not success.`;
            break;
          }
        }
        // Then ask Notion live for EVERY card of this couple (film, teaser, reels…), not just the ones in
        // FDM's saved list: any of this client's (or of an unknown client) that isn't Success keeps it.
        if (!problem && opts?.couple?.key) {
          const words = opts.couple.key.split("+").filter(Boolean);
          try {
            const live = await notionFindCoupleCards(useSettings.getState().notionDbId, words);
            const mine = (live ?? []).filter(
              (p) => coupleKey(p.name) === opts.couple!.key &&
                (!p.client.trim() || clientTokens(p.client).join(" ") === clientTokens(opts.couple!.client).join(" ")),
            );
            const blocker = mine.find((p) => norm(p.progress) !== "success");
            if (blocker) {
              problem = `Nothing was deleted: "${blocker.name}" is ${blocker.progress || "no status"} in Notion and still needs this footage.`;
            }
          } catch (err) {
            problem = `Nothing was deleted: couldn't check this couple's other cards in Notion (${errMsg(err)})`;
          }
        }
        if (!problem) {
          try {
            await deleteDirPermanently(folderPath, known.path);
          } catch (err) {
            problem = errMsg(err);
          }
        }
      }
      if (problem && !opts?.silent) set({ error: problem });
      if (known) await get().refreshDrives();
      return problem;
    },

    unconfirmMatch: (folderPath) => {
      const { [folderPath]: _gone, ...rest } = get().confirmedMatches;
      set({ confirmedMatches: rest });
      saveJson(CONFIRMED_KEY, rest);
      const ledger = Object.fromEntries(
        Object.entries(get().ledger).map(([id, e]) => {
          if (!e.confirmedMatches?.[folderPath]) return [id, e];
          const { [folderPath]: _g, ...m } = e.confirmedMatches;
          return [id, { ...e, confirmedMatches: m }];
        }),
      ) as Ledger;
      set({ ledger });
      persist();
    },
  };
});

/**
 * After a restart: resume "Add to Dropbox" polls (with their pre-browser snapshot), reset ones that
 * can't resume, and fail sources still "queued" with nothing for them in the queue, jobs or history.
 * Runs once at startup; exported for tests.
 */
export function resumeAfterRestart() {
  const st = useProjects.getState();
  st.syncLedger();
  const { queue, inflight, jobs } = useTransfers.getState();
  const history = useHistory.getState().items;
  const ledger: Ledger = { ...useProjects.getState().ledger };
  let changed = false;
  for (const [id, e] of Object.entries(ledger)) {
    let touched = false;
    const sources = e.sources.map((s): SourceState => {
      if (s.status === "cloud-pending") {
        if (s.dropboxPoll && s.dir) {
          resumePoll?.(id, s.url, s.dropboxPoll, s.dir);
          return s;
        }
        touched = true;
        return { ...s, status: "todo", error: undefined };
      }
      // syncLedger above may already have called it "stopped": after a restart, "interrupted" is the truth.
      if (s.status === "queued" || (s.status === "failed" && s.error === DOWNLOAD_STOPPED)) {
        const pending = !!s.dir && (
          queue.some((q) => isUnder(q.dest, s.dir)) ||
          inflight.some((q) => isUnder(q.dest, s.dir)) ||
          jobs.some((j) => !j.finished && isUnder(j.dest, s.dir)));
        const seen = !!s.dir && history.some((h) => isUnder(h.dest, s.dir) && h.at >= (s.queuedAt ?? 0));
        if (!pending && !seen) {
          touched = true;
          return { ...s, status: "failed", error: DOWNLOAD_INTERRUPTED };
        }
      }
      return s;
    });
    if (touched) {
      ledger[id] = { ...e, sources };
      changed = true;
    }
  }
  if (changed) {
    useProjects.setState({ ledger });
    saveJson(LEDGER_KEY, ledger);
  }
}

// Source status follows finished downloads; re-evaluate whenever history or the transfer queue moves.
useHistory.subscribe(() => useProjects.getState().syncLedger());
useTransfers.subscribe(() => useProjects.getState().syncLedger());
resumeAfterRestart();


// ------------------------------------------------------------- Notion polling
let projectsPollTimer: ReturnType<typeof setInterval> | null = null;
const PROJECTS_POLL_MS = 120_000;
const FOCUS_GAP_MS = 30_000;

/**
 * Ask Notion what changed every two minutes while FDM is in front, and when its window comes back,
 * so edits made in Notion show without pressing Sync. A quick sync only reads cards edited since the
 * last one. Skips while a sync runs. Returns a stop function.
 */
export function startProjectsPolling(): () => void {
  const tick = () => {
    const s = useProjects.getState();
    if (!useSettings.getState().notionDbId || s.syncing || document.visibilityState !== "visible") return;
    void s.sync({ quiet: true });
  };
  // Coming back to FDM checks too, but not if the last check was under half a minute ago.
  const onFocus = () => {
    const last = Date.parse(useProjects.getState().lastSync?.at ?? "");
    if (Number.isFinite(last) && Date.now() - last < FOCUS_GAP_MS) return;
    tick();
  };
  if (!projectsPollTimer) projectsPollTimer = setInterval(tick, PROJECTS_POLL_MS);
  window.addEventListener("focus", onFocus);
  return () => {
    if (projectsPollTimer) clearInterval(projectsPollTimer);
    projectsPollTimer = null;
    window.removeEventListener("focus", onFocus);
  };
}

// ------------------------------------------------------------- drive polling
let drivePollTimer: ReturnType<typeof setInterval> | null = null;

/**
 * Re-list external drives every 10 s while the app runs (only once Notion is set up), so plugging in a
 * target drive can trigger auto-copy. Returns a stop function (safe for StrictMode's double effect).
 */
export function startDrivePolling(): () => void {
  if (!drivePollTimer) {
    drivePollTimer = setInterval(() => {
      if (!useSettings.getState().notionDbId) return;
      void useProjects.getState().refreshDrives({ quiet: true });
    }, DRIVE_POLL_MS);
  }
  return () => {
    if (drivePollTimer) clearInterval(drivePollTimer);
    drivePollTimer = null;
  };
}


// ------------------------------------------------------------------ auto-copy
const autoCopyInFlight = new Set<string>();
/** Last observed stage per project, so only a fresh transition INTO "downloaded" can auto-copy. */
const lastStage = new Map<string, Stage>();

/**
 * Mirrors ledger stages. A project that moves into "downloaded" with Auto-copy on becomes
 * `autoCopyEligible` (persisted, so a drive plugged in later or after a restart still triggers it);
 * the flag goes once the project leaves downloaded/copying.
 */
function trackStages() {
  const on = useSettings.getState().autoCopy;
  const ledger = useProjects.getState().ledger;
  for (const id of [...lastStage.keys()]) if (!ledger[id]) lastStage.delete(id);
  let next: Ledger | null = null;
  for (const [id, e] of Object.entries(ledger)) {
    const st = projectStage(e);
    const prev = lastStage.get(id);
    lastStage.set(id, st);
    let eligible = e.autoCopyEligible;
    if (on && prev !== undefined && prev !== "downloaded" && st === "downloaded") eligible = true;
    if (st !== "downloaded" && st !== "copying") eligible = false;
    if (!!eligible !== !!e.autoCopyEligible) {
      next ??= { ...ledger };
      next[id] = { ...e, autoCopyEligible: eligible };
    }
  }
  if (next) {
    useProjects.setState({ ledger: next });
    saveJson(LEDGER_KEY, next);
  }
}

function patchLedger(pageId: string, patch: Partial<LedgerEntry>) {
  const cur = useProjects.getState().ledger[pageId];
  if (!cur) return;
  useProjects.setState({ ledger: { ...useProjects.getState().ledger, [pageId]: { ...cur, ...patch } } });
  saveJson(LEDGER_KEY, useProjects.getState().ledger);
}

/**
 * With Auto-copy on, an eligible (freshly downloaded) project goes to its drive without UI only when that
 * is unambiguous: a top-up to the drives already chosen, or exactly one listed drive (connected) whose
 * compare says copy / finish / already identical. Several listed drives, a conflict or too little space
 * ask the user via `needsDriveChoice`. This path never deletes anything from a drive.
 */
async function autoCopyOne(pageId: string) {
  const st = useProjects.getState();
  const entry = st.ledger[pageId];
  const p = st.projects.find((x) => x.id === pageId);
  if (!entry || !p || !entry.autoCopyEligible || autoCopyInFlight.has(pageId)) return;
  if (projectStage(entry) !== "downloaded" || !p.client.trim()) return;
  const connected = (n: string) => st.drives.some((d) => sameDrive(d.name, n));

  // New sources after the drives verified: top up the same chosen drives.
  if (topUpDrives(entry).length > 0) {
    const chosen = entry.chosenDrives ?? [];
    if (!chosen.every(connected)) return; // wait for every chosen drive
    autoCopyInFlight.add(pageId);
    try {
      await useProjects.getState().copyTo(p, chosen);
    } finally {
      autoCopyInFlight.delete(pageId);
    }
    return;
  }

  const listed = [...new Set(p.hardDrives.map(driveKey).filter(Boolean))];
  if (listed.length > 1) return patchLedger(pageId, { autoCopyEligible: false, needsDriveChoice: true });
  const targets = targetDrives(p.hardDrives, st.drives);
  if (targets.connected.length === 0) return; // wait for the drive; stays eligible
  autoCopyInFlight.add(pageId);
  try {
    patchLedger(pageId, { autoCopyEligible: false });
    const drive = targets.connected[0];
    let action: string;
    try {
      action = copyDecision(await compareProject(entry.projectDir, driveDest(drive, entry)), drive.free).action;
    } catch (err) {
      useProjects.setState({ error: errMsg(err) });
      return patchLedger(pageId, { needsDriveChoice: true });
    }
    if (action === "copy" || action === "finish" || action === "skip") await useProjects.getState().copyTo(p, [drive.name]);
    else patchLedger(pageId, { needsDriveChoice: true });
  } finally {
    autoCopyInFlight.delete(pageId);
  }
}

function autoCopyScan() {
  trackStages();
  if (!useSettings.getState().autoCopy) return;
  for (const [id, e] of Object.entries(useProjects.getState().ledger)) if (e.autoCopyEligible) void autoCopyOne(id);
}
trackStages(); // baseline: whatever is already downloaded at startup is only auto-copied if it was eligible before
useProjects.subscribe(autoCopyScan);
// Toggling Auto-copy never sweeps up old downloads: pending eligibility is dropped; they stay one-click.
useSettings.subscribe((s, prev) => {
  if (s.autoCopy === prev.autoCopy) return;
  const ledger = useProjects.getState().ledger;
  if (!Object.values(ledger).some((e) => e.autoCopyEligible)) return;
  const next: Ledger = Object.fromEntries(Object.entries(ledger).map(([id, e]) => [id, e.autoCopyEligible ? { ...e, autoCopyEligible: false } : e]));
  useProjects.setState({ ledger: next });
  saveJson(LEDGER_KEY, next);
});
