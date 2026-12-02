import { create } from "zustand";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { loadJson, saveJson } from "../lib/persisted";
import {
  notionListProjects, notionCommentLinks, notionSetProgress, listExternalDrives, compareProject, copyProject,
  deleteDirPermanently, dropboxLinkMeta, dropboxFindSaved, driveFindReader,
  type NotionProject, type ExtDrive, type DropboxLinkMeta, type ProjectCopyProgress, type NotionListProgress,
} from "../lib/tauri/projects";
import { openInFileManager } from "../lib/tauri/commands";
import { classifyLink, driveFolderId } from "../lib/projects/links";
import { safeFolderName } from "../lib/projects/match";
import {
  allSourcesDone, canRemoveLocal, copyDecision, newSourceUrls, projectStage, targetDrives,
  type LedgerEntry, type Stage, type SourceState,
} from "../lib/projects/pipeline";
import { useSettings, effectiveStaging } from "./settings";
import { useTransfers, classifyTransferUrl } from "./transfers";
import { useHistory } from "./history";
import { downloadShortcutFolder } from "../lib/drive-link";

export const LEDGER_KEY = "projects_ledger_v1";
/** Folder path -> Notion page id the user confirmed it belongs to (works for projects with no ledger entry). */
export const CONFIRMED_KEY = "projects_confirmed_matches_v1";
const POLL_MS = 4000;
const POLL_TIMEOUT_MS = 10 * 60 * 1000;
const COMMENT_CONCURRENCY = 2;
/** Bumped by every refresh(); a superseded refresh stops merging its background comment results. */
let refreshGen = 0;

/** Active Dropbox "save it to your account" polls, keyed by `pageId|url`. */
const dropboxPolls = new Map<string, ReturnType<typeof setInterval>>();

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
  refresh: () => Promise<void>;
  refreshDrives: () => Promise<void>;
  /** Sources found in Notion that were never started, for a project that already has ledger sources. */
  newSources: (p: NotionProject) => string[];
  startSource: (p: NotionProject, url: string) => Promise<void>;
  addToDropbox: (p: NotionProject, url: string) => Promise<void>;
  copyTo: (p: NotionProject, driveNames: string[]) => Promise<void>;
  removeLocal: (p: NotionProject) => Promise<void>;
  /** Resolves to the error message, or null on success. `silent` skips the global `error` (the Drives panel shows it itself). */
  deleteFromDrive: (drive: ExtDrive, folderPath: string, opts?: { silent?: boolean }) => Promise<string | null>;
  /** Forget a user-confirmed folder match (after the folder is deleted). */
  unconfirmMatch: (folderPath: string) => void;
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
    if (!root) throw new Error("Choose a download folder first (Settings → Projects).");
    return `${root.replace(/[\\/]+$/, "")}/${safeFolderName(p.client)}/${safeFolderName(p.name)}`;
  }

  /** Ensure a ledger entry and a source row for `url`; returns the source. */
  function ensureSource(p: NotionProject, url: string): SourceState {
    let entry = get().ledger[p.id];
    if (!entry) {
      entry = { pageId: p.id, client: p.client, couple: p.name, projectDir: projectDirFor(p), sources: [], drives: {} };
    }
    let src = entry.sources.find((s) => s.url === url);
    if (!src) {
      src = { url, kind: classifyLink(url), dir: "", status: "todo" };
      entry = { ...entry, sources: [...entry.sources, src] };
    }
    set({ ledger: { ...get().ledger, [p.id]: entry } });
    persist();
    return src;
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

  function startPoll(p: NotionProject, url: string, meta: DropboxLinkMeta, dir: string) {
    const key = `${p.id}|${url}`;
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
        const hit = await dropboxFindSaved(meta.name, meta.sharedFolderId, meta.id);
        if (hit) {
          stop();
          patchSource(p.id, url, { dropbox: hit, status: "queued", queuedAt: Date.now(), error: undefined });
          useTransfers.getState().enqueue(hit.accountId, [{ path: hit.path, name: meta.name, isDir: true, size: 0, id: "" }], dir);
        } else if (Date.now() - startedAt >= POLL_TIMEOUT_MS) {
          stop();
          patchSource(p.id, url, { status: "failed", error: "Not found in your connected Dropbox accounts" });
        }
      } catch (err) {
        // Keep polling (transient), but surface the latest error on the source.
        patchSource(p.id, url, { error: errMsg(err) });
        if (Date.now() - startedAt >= POLL_TIMEOUT_MS) {
          stop();
          patchSource(p.id, url, { status: "failed", error: errMsg(err) });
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
        if (s.status !== "queued" || !s.dir) return s;
        const pending =
          queue.some((q) => isUnder(q.dest, s.dir)) ||
          inflight.some((q) => isUnder(q.dest, s.dir)) ||
          jobs.some((j) => !j.finished && isUnder(j.dest, s.dir));
        if (pending) return s;
        // History is append-only: ignore entries from before this (re)queue.
        const mine = history.filter((h) => isUnder(h.dest, s.dir) && h.at >= (s.queuedAt ?? 0));
        if (mine.length === 0) return s;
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

  // ------------------------------------------------------------- the store
  return {
    projects: [],
    projectsLoaded: false,
    sources: {},
    loading: false,
    listProgress: null,
    successProjects: null,
    hiddenProjects: null,
    confirmedMatches: loadJson<Record<string, string>>(CONFIRMED_KEY, {}),
    confirmMatch: (folderPath, pageId) => {
      const next = { ...get().confirmedMatches, [folderPath]: pageId };
      set({ confirmedMatches: next });
      saveJson(CONFIRMED_KEY, next);
    },
    commentsLoading: false,
    error: null,
    ledger: loadJson<Ledger>(LEDGER_KEY, {}),
    drives: [],
    copyProgress: {},
    syncLedger,

    refresh: async () => {
      const dbId = useSettings.getState().notionDbId;
      if (!dbId) {
        set({ error: "Set the Notion database in Settings first." });
        return;
      }
      const gen = ++refreshGen;
      // Cached success/hidden lists may be stale once the active list is re-read.
      set({ loading: true, commentsLoading: false, listProgress: null, error: null, successProjects: null, hiddenProjects: null, projectsLoaded: false });
      let unlisten: UnlistenFn | null = null;
      try {
        try {
          unlisten = await listen<NotionListProgress>("notion-list-progress", (ev) => {
            if (gen === refreshGen) set({ listProgress: ev.payload });
          });
        } catch {
          /* no Tauri runtime */
        }
        let projects: NotionProject[];
        try {
          projects = await notionListProjects(dbId, "active");
        } finally {
          unlisten?.();
          unlisten = null;
          if (gen === refreshGen) set({ listProgress: null });
        }
        if (gen !== refreshGen) return;
        const dedupe = (urls: string[]) => [...new Set(urls.map((u) => u.trim()).filter(Boolean))];
        const sources: Record<string, string[]> = {};
        const prevSources = get().sources;
        const ledgerNow = get().ledger;
        const relevant = (p: NotionProject) => ["not downloaded", "downloaded"].includes(norm(p.progress)) || !!ledgerNow[p.id];
        for (const p of projects) {
          const notion = [...p.rawLinks, ...p.briefLinks];
          // Keep the comment links we already knew until this project's new comment fetch finishes (no flicker).
          sources[p.id] = dedupe(relevant(p) ? [...notion, ...(prevSources[p.id] ?? [])] : notion);
        }
        // Show the projects straight away; comment links (rate-limited by Notion) fill in afterwards.
        set({ projects, sources, loading: false, projectsLoaded: true });
        syncLedger();

        const ledger = get().ledger;
        const todo = projects.filter((p) => ["not downloaded", "downloaded"].includes(norm(p.progress)) || !!ledger[p.id]);
        if (todo.length === 0) return;
        set({ commentsLoading: true });
        const failures: string[] = [];
        let next = 0;
        const worker = async () => {
          while (next < todo.length && gen === refreshGen) {
            const p = todo[next++];
            try {
              const links = await notionCommentLinks(p.id, p.accountManagerIds);
              if (gen !== refreshGen) return;
              set({ sources: { ...get().sources, [p.id]: dedupe([...p.rawLinks, ...p.briefLinks, ...links]) } });
            } catch (err) {
              failures.push(`${p.name}: ${errMsg(err)}`);
            }
          }
        };
        await Promise.all(Array.from({ length: COMMENT_CONCURRENCY }, worker));
        if (gen !== refreshGen) return;
        set({
          commentsLoading: false,
          error: failures.length ? `Couldn't read Notion comments for ${failures.length} project(s): ${failures[0]}` : null,
        });
        syncLedger();
      } catch (err) {
        if (gen === refreshGen) set({ loading: false, commentsLoading: false, error: errMsg(err) });
      }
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

    refreshDrives: async () => {
      try {
        set({ drives: (await listExternalDrives()) ?? [] });
      } catch (err) {
        set({ error: errMsg(err) });
      }
    },

    newSources: (p) => {
      return newSourceUrls(get().sources[p.id], get().ledger[p.id]);
    },

    startSource: async (p, url) => {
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
          const reader = await driveFindReader(id);
          if (!reader) {
            patchSource(p.id, url, { status: "failed", error: "Not shared with your Drive accounts yet" });
            return;
          }
          const dir = sourceDir(p, url, reader.name);
          patchSource(p.id, url, { dir, status: "queued", queuedAt: Date.now(), error: undefined });
          await downloadShortcutFolder(reader.accountId, reader.name, id, dir);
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

    addToDropbox: async (p, url) => {
      if (timers.has(`${p.id}|${url}`)) return;
      try {
        ensureSource(p, url);
        const meta = await dropboxLinkMeta(url);
        const dir = sourceDir(p, url, meta.name);
        patchSource(p.id, url, { dir, status: "cloud-pending", error: undefined });
        // Already saved to one of the user's Dropbox accounts? Skip the browser round-trip.
        const saved = await dropboxFindSaved(meta.name, meta.sharedFolderId, meta.id);
        if (saved) {
          patchSource(p.id, url, { dropbox: saved, status: "queued", queuedAt: Date.now() });
          useTransfers.getState().enqueue(saved.accountId, [{ path: saved.path, name: meta.name, isDir: true, size: 0, id: "" }], dir);
          return;
        }
        // The OS hands the URL to the default browser; its active profile decides the Dropbox account.
        await openInFileManager(url);
        startPoll(p, url, meta, dir);
      } catch (err) {
        patchSource(p.id, url, { status: "failed", error: errMsg(err) });
        set({ error: errMsg(err) });
      }
    },

    copyTo: async (p, driveNames) => {
      const entry = get().ledger[p.id];
      if (!entry) {
        set({ error: "Download the project before copying it." });
        return;
      }
      if (!allSourcesDone(entry)) {
        set({ error: "Not copying yet: some sources are still downloading or failed." });
        return;
      }
      // Sticky: every drive ever chosen for this project must verify before the local copy can go.
      patchEntry(p.id, (e) => ({ ...e, needsDriveChoice: false, chosenDrives: [...new Set([...(e.chosenDrives ?? []), ...driveNames])] }));
      for (const name of driveNames) {
        const drive = get().drives.find((d) => norm(d.name) === norm(name));
        if (!drive) {
          patchEntry(p.id, (e) => ({ ...e, drives: { ...e.drives, [name]: { status: "failed", path: "", error: "Drive isn't connected" } } }));
          continue;
        }
        const dst = `${drive.path.replace(/[\\/]+$/, "")}/${safeFolderName(entry.client)}/${safeFolderName(entry.couple)}`;
        const record = (status: "copying" | "verified" | "failed", error?: string) =>
          patchEntry(p.id, (e) => ({ ...e, drives: { ...e.drives, [name]: { status, path: dst, error } } }));
        record("copying");
        try {
          const cmp = await compareProject(entry.projectDir, dst);
          const decision = copyDecision(cmp, drive.free);
          if (decision.action === "skip") {
            record("verified");
          } else if (decision.action === "conflict") {
            const files = cmp.kind === "Different" ? cmp.conflicts.slice(0, 3).join(", ") : "";
            record("failed", `Different files already at the destination${files ? ` (${files})` : ""}`);
          } else if (decision.action === "need-space") {
            record("failed", `Not enough free space on ${drive.name} (need ${decision.needBytes} more bytes)`);
          } else {
            const report = await copyProject(`${p.id}:${drive.name}:${Date.now()}`, entry.projectDir, dst);
            if (report.ok) record("verified");
            else {
              record("failed", report.error
                ?? `Verification failed: ${report.missing.length} missing, ${report.sizeMismatch.length} size mismatch`);
            }
          }
        } catch (err) {
          record("failed", errMsg(err));
          set({ error: errMsg(err) });
        }
      }
      set((st) => {
        const { [p.id]: _gone, ...rest } = st.copyProgress;
        return { copyProgress: rest };
      });
      void get().refreshDrives();
      const after = get().ledger[p.id];
      if (after && canRemoveLocal(after) && useSettings.getState().autoCopy) await get().removeLocal(p);
      await writeBack(p.id);
    },

    removeLocal: async (p) => {
      const e = get().ledger[p.id];
      if (!e) return;
      if (!allSourcesDone(e) || !canRemoveLocal(e)) {
        set({ error: "Not removing the local copy: it isn't verified on every chosen drive." });
        return;
      }
      try {
        const root = effectiveStaging();
        if (!root) throw new Error("No download folder set");
        await deleteDirPermanently(e.projectDir, root);
        patchEntry(p.id, (x) => ({ ...x, localRemoved: true }));
      } catch (err) {
        set({ error: errMsg(err) });
      }
    },

    deleteFromDrive: async (drive, folderPath, opts) => {
      // Only ever a drive we just listed; the backend guard is fail-closed on this root.
      const known = get().drives.find((d) => normPath(d.path) === normPath(drive.path));
      let problem: string | null = null;
      if (!known) {
        problem = "That drive isn't connected.";
      } else {
        try {
          await deleteDirPermanently(folderPath, known.path);
        } catch (err) {
          problem = errMsg(err);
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


// Source status follows finished downloads; re-evaluate whenever history or the transfer queue moves.
useHistory.subscribe(() => useProjects.getState().syncLedger());
useTransfers.subscribe(() => useProjects.getState().syncLedger());


// ------------------------------------------------------------------ auto-copy
const autoCopyInFlight = new Set<string>();
/** Last observed stage per project, so only a fresh transition INTO "downloaded" can auto-copy. */
const lastStage = new Map<string, Stage>();
/** Projects that became "downloaded" while Auto-copy was on. */
const autoCopyFresh = new Set<string>();

/** Mirrors ledger stages; flags a project as fresh only when it moves into "downloaded" with Auto-copy on. */
function trackStages() {
  const on = useSettings.getState().autoCopy;
  const ledger = useProjects.getState().ledger;
  for (const id of [...lastStage.keys()]) if (!ledger[id]) { lastStage.delete(id); autoCopyFresh.delete(id); }
  for (const [id, e] of Object.entries(ledger)) {
    const st = projectStage(e);
    const prev = lastStage.get(id);
    if (on && prev !== undefined && prev !== "downloaded" && st === "downloaded") autoCopyFresh.add(id);
    if (st !== "downloaded") autoCopyFresh.delete(id);
    lastStage.set(id, st);
  }
}


/**
 * With Auto-copy on, a freshly downloaded project goes to its drive without UI only when that is
 * unambiguous: exactly one connected target and the compare says copy/finish. Anything else asks
 * the user via `needsDriveChoice`. This path never deletes anything from a drive.
 */
async function autoCopyOne(pageId: string) {
  const st = useProjects.getState();
  const entry = st.ledger[pageId];
  const p = st.projects.find((x) => x.id === pageId);
  if (!entry || !p || entry.autoCopyHandled || autoCopyInFlight.has(pageId) || !autoCopyFresh.has(pageId)) return;
  if (projectStage(entry) !== "downloaded") return; // also excludes "copying"
  const targets = targetDrives(p.hardDrives, st.drives);
  if (targets.connected.length === 0) return; // wait for a drive; not marked handled
  autoCopyInFlight.add(pageId);
  const mark = (needsDriveChoice: boolean) => {
    const cur = useProjects.getState().ledger[pageId];
    if (!cur) return;
    useProjects.setState({ ledger: { ...useProjects.getState().ledger, [pageId]: { ...cur, autoCopyHandled: true, needsDriveChoice } } });
    saveJson(LEDGER_KEY, useProjects.getState().ledger);
  };
  try {
    if (targets.connected.length > 1) return mark(true);
    mark(false);
    const drive = targets.connected[0];
    const dst = `${drive.path.replace(/[\\/]+$/, "")}/${safeFolderName(entry.client)}/${safeFolderName(entry.couple)}`;
    let action: string;
    try {
      action = copyDecision(await compareProject(entry.projectDir, dst), drive.free).action;
    } catch (err) {
      useProjects.setState({ error: errMsg(err) });
      return mark(true);
    }
    if (action === "copy" || action === "finish") await useProjects.getState().copyTo(p, [drive.name]);
    else mark(true);
  } finally {
    autoCopyInFlight.delete(pageId);
  }
}

function autoCopyScan() {
  trackStages();
  if (!useSettings.getState().autoCopy) return;
  for (const id of [...autoCopyFresh]) void autoCopyOne(id);
}
trackStages(); // baseline: whatever is already downloaded at startup is never auto-copied
useProjects.subscribe(autoCopyScan);
// Turning Auto-copy on never sweeps up old downloads: they are marked handled and stay one-click.
useSettings.subscribe((s, prev) => {
  if (!s.autoCopy || prev.autoCopy) return;
  const ledger = useProjects.getState().ledger;
  const next: Ledger = { ...ledger };
  let changed = false;
  for (const [id, e] of Object.entries(ledger)) {
    if (projectStage(e) === "downloaded" && !e.autoCopyHandled) {
      next[id] = { ...e, autoCopyHandled: true };
      changed = true;
    }
  }
  autoCopyFresh.clear();
  if (changed) {
    useProjects.setState({ ledger: next });
    saveJson(LEDGER_KEY, next);
  }
});
