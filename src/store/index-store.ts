import { create } from "zustand";
import { listen } from "@tauri-apps/api/event";
import {
  indexStart,
  indexLoad,
  indexRecrawl,
  indexRemove,
  indexFolder,
  indexCancel,
  indexSlice,
  indexInfos,
  indexItems,
  indexSummary,
  indexDrop,
  type FolderInfo,
  type FolderSlice,
} from "../lib/account-index";
import type { Account } from "../lib/tauri/commands";
import type { RcItem } from "../lib/rc/browse";
import { formatBytes } from "../lib/format";
import { useToasts } from "./toast";

export type IndexStatus = "idle" | "loading" | "crawling" | "ready" | "error";

/**
 * Live crawl progress. done/total = FOLDERS processed/discovered-so-far.
 * bytes/dateMin/dateMax are additive (extended from the original {done,total,files})
 * and optional so older payloads / seeded entries stay valid.
 */
export interface IndexProgressData {
  done: number;
  total: number;
  files: number;
  bytes?: number;
  dateMin?: string; // ISO modTime ("" when none)
  dateMax?: string; // ISO modTime ("" when none)
  /** Full path of the folder read last. Not sent by FDM 3.4.0 and before. */
  current?: string;
}

export interface IndexEntry {
  status: IndexStatus;
  progress: IndexProgressData;
  /** The account's index is loaded in the backend and can be queried. The
   *  index itself stays in Rust; screens read slices of it (see loadSlice). */
  ready: boolean;
  /** Bumped every time the backend index changes (load, crawl, delete) so
   *  screens re-read their slices. */
  rev: number;
  error?: string;
  /** What's currently being indexed: a single folder's name (per-folder index),
   *  or undefined for a whole-account crawl. Drives the indexing banner label. */
  target?: string;
  /** Full path of the folder being indexed (per-folder index), so its row can show it. */
  targetPath?: string;
}

/** Why it failed, without the plumbing around it: "rc operations/list failed: 500 … {"error": "why"}" -> "Why". */
export function indexErrorText(raw: string): string {
  const why = /"error":\s*"((?:[^"\\]|\\.)*)"/.exec(raw)?.[1]?.replace(/\\(["\\])/g, "$1").trim();
  if (!why) return raw;
  if (/directory not found|object not found|notFound|404/i.test(why)) return "The folder couldn't be found there. It may have been moved, renamed or unshared.";
  if (/rate ?limit|quota|too many requests|429/i.test(why)) return "The provider is limiting requests right now. Try again in a few minutes.";
  return why[0].toUpperCase() + why.slice(1);
}

/** Key of a folder slice in `slices`. */
export const sliceKey = (accountId: string, path: string) => `${accountId}\u0000${path}`;

interface IndexState {
  byAccount: Record<string, IndexEntry>;
  /** Loaded folder slices, by sliceKey(account, path). */
  slices: Record<string, FolderSlice>;
  /** Every folder fact seen so far, per account (merged from slices / infos). */
  infos: Record<string, Record<string, FolderInfo>>;
  /** Epoch-ms of the user's last Stop per account - lets a queued multi-folder
   *  index (selection bar) halt instead of starting the next folder. */
  cancelledAt: Record<string, number>;
  /** Hear about index changes from the start, not only once a drive was opened. */
  listen: () => Promise<void>;
  ensure: (account: Account) => Promise<void>;
  /** Restore a saved index from disk into the backend (no crawl) - call on open so
   *  persisted folder sizes/counts come back instantly, even with auto-index off. */
  ensureLoaded: (account: Account) => Promise<void>;
  /** Like ensure(), but a no-op once the user has cancelled this account's
   *  auto-crawl - so navigating away and back never silently restarts it. */
  ensureAuto: (account: Account) => Promise<void>;
  recrawl: (account: Account) => Promise<void>;
  indexFolder: (account: Account, folderPath: string) => Promise<void>;
  cancel: (accountId: string) => Promise<void>;
  remove: (accountId: string) => Promise<void>;
  /** Drop a deleted file/folder from the backend index. */
  dropPath: (accountId: string, path: string) => void;
  /** Fetch one folder's slice (children + facts) from the backend. */
  loadSlice: (accountId: string, path: string) => Promise<void>;
  /** Fetch facts for specific folders (e.g. Recent Folders sizes). */
  loadInfos: (accountId: string, paths: string[]) => Promise<void>;
  /** Look up specific items by path (e.g. Starred). */
  loadItems: (accountId: string, paths: string[]) => Promise<RcItem[]>;
}

// Accounts whose background auto-index the user explicitly cancelled this
// session. cancel() settles status back to "idle", which the auto-index effect
// would otherwise treat as "never crawled" and restart on the next mount - so
// ensureAuto() honors this set. An explicit user action (ensure/recrawl/
// indexFolder) clears it, and remove() drops it with the account.
const autoIndexCancelled = new Set<string>();

const blankProgress = (): IndexProgressData => ({ done: 0, total: 0, files: 0, bytes: 0, dateMin: "", dateMax: "" });

const blank = (): IndexEntry => ({ status: "idle", progress: blankProgress(), ready: false, rev: 0 });

export const useIndex = create<IndexState>((set, get) => {
  // Register the Rust → JS index events exactly once.
  let listeners: Promise<void> | null = null;
  const patch = (id: string, e: Partial<IndexEntry>) =>
    set((s) => ({ byAccount: { ...s.byAccount, [id]: { ...(s.byAccount[id] ?? blank()), ...e } } }));

  /** The backend index changed: bump rev and forget this account's slices so
   *  screens re-read (facts in `infos` stay as a fallback until replaced). */
  const changed = (id: string, e: Partial<IndexEntry> = {}) =>
    set((s) => {
      const slices: Record<string, FolderSlice> = {};
      const pre = `${id}\u0000`;
      for (const k in s.slices) if (!k.startsWith(pre)) slices[k] = s.slices[k];
      const cur = s.byAccount[id] ?? blank();
      return { slices, byAccount: { ...s.byAccount, [id]: { ...cur, ...e, rev: cur.rev + 1 } } };
    });

  const mergeInfos = (id: string, add: Record<string, FolderInfo>) =>
    set((s) => ({ infos: { ...s.infos, [id]: { ...(s.infos[id] ?? {}), ...add } } }));

  function ensureListeners(): Promise<void> {
    if (listeners) return listeners;
    listeners = (async () => {
      try {
        await listen<{
          accountId: string;
          done: number;
          total: number;
          files: number;
          bytes: number;
          dateMin: string;
          dateMax: string;
          current?: string;
        }>("index-progress", (ev) => {
          const { accountId, done, total, files, bytes, dateMin, dateMax, current } = ev.payload;
          patch(accountId, {
            status: total > 0 ? "crawling" : "loading",
            progress: {
              done: done ?? 0,
              total: total ?? 0,
              files: files ?? 0,
              bytes: bytes ?? 0,
              dateMin: dateMin ?? "",
              dateMax: dateMax ?? "",
              current: current ?? "",
            },
          });
        });
        await listen<{ accountId: string }>("index-ready", async (ev) => {
          // Only toast when a crawl was actually in progress - not on the silent
          // cached-index load that happens on every account open.
          const id = ev.payload.accountId;
          const prev = get().byAccount[id];
          const wasCrawling = prev?.status === "crawling";
          const target = prev?.target;
          const targetPath = prev?.targetPath;
          const last = prev?.progress;
          changed(id, { status: "ready", progress: blankProgress(), ready: true, error: undefined, target: undefined, targetPath: undefined });
          // The folder that was just indexed: fetch its own facts now, so its row in the open
          // list shows size, date and count straight away (its parent may not be indexed, in
          // which case re-reading the open folder wouldn't bring them).
          if (targetPath !== undefined) void get().loadInfos(id, [targetPath]);
          if (wasCrawling) {
            // One notification: the folder (or the drive) and what was found.
            const n = (v: number, one: string) => `${v.toLocaleString()} ${one}${v === 1 ? "" : "s"}`;
            let meta: string[];
            if (target && last) {
              meta = [n(last.done, "folder"), n(last.files, "file"), last.bytes ? formatBytes(last.bytes) : ""];
            } else {
              const sum = await indexSummary(id).catch(() => null);
              meta = sum ? [n(sum.folders, "folder"), n(sum.files, "file")] : [];
            }
            const msg = ["Indexed", ...meta.filter(Boolean)].join(" · ");
            useToasts.getState().push(msg, "success", 4500, { title: target ?? "Index complete" });
          }
        });
        await listen<{ accountId: string; error: string }>("index-error", (ev) => {
          const prev = get().byAccount[ev.payload.accountId];
          patch(ev.payload.accountId, { status: "error", error: ev.payload.error, targetPath: undefined });
          useToasts.getState().push(indexErrorText(ev.payload.error), "error", 8000, { title: `Couldn't index ${prev?.target ?? "this drive"}` });
        });
      } catch {
        /* no Tauri event runtime (e.g. unit tests) */
      }
    })();
    return listeners;
  }

  return {
    byAccount: {},
    slices: {},
    infos: {},
    cancelledAt: {},

    listen: () => ensureListeners(),

    ensure: async (account) => {
      autoIndexCancelled.delete(account.id); // an explicit start re-enables auto
      const cur = get().byAccount[account.id];
      if (cur && cur.status !== "idle" && cur.status !== "error") return;
      await ensureListeners();
      patch(account.id, { status: "loading", target: undefined });
      await indexStart(account.id).catch((e) => patch(account.id, { status: "error", error: String(e) }));
    },

    ensureAuto: async (account) => {
      if (autoIndexCancelled.has(account.id)) return; // user stopped it; don't restart
      await get().ensure(account);
    },

    ensureLoaded: async (account) => {
      // Already loaded (or a crawl is running) → nothing to restore.
      const cur = get().byAccount[account.id];
      if (cur?.ready || cur?.status === "loading" || cur?.status === "crawling") return;
      await ensureListeners();
      await indexLoad(account.id).catch(() => {});
    },

    recrawl: async (account) => {
      autoIndexCancelled.delete(account.id);
      await ensureListeners();
      patch(account.id, { status: "loading", target: undefined });
      await indexRecrawl(account.id).catch((e) => patch(account.id, { status: "error", error: String(e) }));
    },

    indexFolder: async (account, folderPath) => {
      autoIndexCancelled.delete(account.id);
      // Show it at once (before any await) - the backend merges this subtree into the
      // current index, which stays readable meanwhile.
      patch(account.id, {
        status: "crawling",
        progress: blankProgress(),
        error: undefined,
        target: folderPath.split("/").pop() || folderPath,
        targetPath: folderPath,
      });
      await ensureListeners();
      await indexFolder(account.id, folderPath).catch((e) => patch(account.id, { status: "error", error: String(e) }));
    },

    cancel: async (accountId) => {
      set((s) => ({ cancelledAt: { ...s.cancelledAt, [accountId]: Date.now() } }));
      // Remember the user stopped this one so ensureAuto() won't restart it.
      autoIndexCancelled.add(accountId);
      // Optimistically settle the UI; a final index-ready/index-error still lands if the crawl flushes.
      const cur = get().byAccount[accountId];
      patch(accountId, { status: cur?.ready ? "ready" : "idle", progress: blankProgress(), targetPath: undefined });
      await indexCancel(accountId).catch(() => {});
    },

    remove: async (accountId) => {
      autoIndexCancelled.delete(accountId);
      await indexRemove(accountId).catch(() => {});
      set((s) => {
        const b = { ...s.byAccount };
        delete b[accountId];
        const infos = { ...s.infos };
        delete infos[accountId];
        return { byAccount: b, infos };
      });
    },

    dropPath: (accountId, path) => {
      if (!get().byAccount[accountId]?.ready) return;
      void indexDrop(accountId, path)
        .then(() => {
          set((s) => {
            const cur = { ...(s.infos[accountId] ?? {}) };
            for (const k of Object.keys(cur)) if (k === path || k.startsWith(`${path}/`)) delete cur[k];
            return { infos: { ...s.infos, [accountId]: cur } };
          });
          changed(accountId);
        })
        .catch(() => {});
    },

    loadSlice: async (accountId, path) => {
      if (!get().byAccount[accountId]?.ready) return;
      const rev = get().byAccount[accountId]?.rev;
      const slice = await indexSlice(accountId, path).catch(() => null);
      // Drop a stale answer if the index changed while this was in flight.
      if (!slice || get().byAccount[accountId]?.rev !== rev) return;
      set((s) => ({ slices: { ...s.slices, [sliceKey(accountId, path)]: slice } }));
      mergeInfos(accountId, slice.info);
    },

    loadInfos: async (accountId, paths) => {
      if (!paths.length || !get().byAccount[accountId]?.ready) return;
      const got = await indexInfos(accountId, paths).catch(() => null);
      if (got && Object.keys(got).length) mergeInfos(accountId, got);
    },

    loadItems: async (accountId, paths) => {
      if (!paths.length || !get().byAccount[accountId]?.ready) return [];
      return indexItems(accountId, paths).catch(() => []);
    },
  };
});
