import { useEffect, useMemo, useState } from "react";
import { indexSearch } from "./account-index";
import { useApp } from "../store/app";
import { useSearch, type SearchScope } from "../store/search";
import { useBrowse, browseKey, browseSearchKey } from "../store/browse";
import { useGlobalSearch, type GlobalHit } from "../store/global-search";
import { useIndex } from "../store/index-store";
import type { Account } from "./tauri/commands";
import { useDebounced } from "./use-debounced";

/** How long typing has to pause before a search inside one drive or folder runs. */
export const SEARCH_SETTLE_MS = 450;
import type { RcItem } from "./rc/browse";

export interface ScopedSearch {
  /** The box has changed but the search hasn't run for it yet (waiting for typing to pause). */
  typing?: boolean;
  /** The scope actually in effect (override if valid in this context, else default). */
  scope: SearchScope;
  /** Scopes that make sense right now, for the chip row (always includes "all"). */
  available: SearchScope[];
  /** The drive being searched for folder/drive scope (undefined for "all"). */
  account?: Account;
  /** The folder path being searched for folder scope. */
  folderPath?: string;
  hits: GlobalHit[];
  /** How many match in all, when more than `hits`. */
  total?: number;
  loading: boolean;
  error?: string;
  /** Folder scope only: false when the drive isn't indexed, so results are
   *  limited to the folder's direct contents (deeper search needs an index). */
  folderRecursive: boolean;
}

const EMPTY: GlobalHit[] = [];

function tag(items: RcItem[], account: Account): GlobalHit[] {
  return items.map((it) => ({ ...it, AccountId: account.id, Provider: account.provider }));
}

function nameMatches(name: string, q: string): boolean {
  return name.toLowerCase().includes(q);
}

/**
 * Resolve the current query into results for the effective scope:
 *   • "all"    → every connected drive, from the list FDM keeps: on each keystroke (store/global-search).
 *   • "drive"  → live server-side search of the current drive (account_search),
 *                recursive across the whole drive.
 *   • "folder" → the folder you're in: its whole subtree when that drive has been
 *                indexed, otherwise just its direct contents (client-side filter,
 *                no crawl) with `folderRecursive:false` so the UI can offer to index.
 *
 * Scope is context-aware: browsing a non-root folder defaults to "folder", a
 * drive root to "drive", anywhere else to "all"; the user can override per search.
 */
export function useScopedSearch(): ScopedSearch {
  const typed = useSearch((s) => s.q).trim();
  const settled = useDebounced(typed, SEARCH_SETTLE_MS);
  const scopeOverride = useSearch((s) => s.scopeOverride);
  const view = useApp((s) => s.view);
  const accounts = useApp((s) => s.accounts);

  const account = view.kind === "browse" ? accounts.find((a) => a.id === view.accountId) : undefined;
  const folderPath = view.kind === "browse" && view.path ? view.path : undefined;
  const inFolder = !!account && !!folderPath;
  const inDrive = !!account;

  const available = useMemo<SearchScope[]>(() => {
    const list: SearchScope[] = [];
    if (inFolder) list.push("folder");
    if (inDrive) list.push("drive");
    list.push("all");
    return list;
  }, [inFolder, inDrive]);

  // Search always covers every drive; the Drive filter in the results narrows it to one
  // (and Find in folder covers the folder you're in). An explicit override still wins.
  const scope: SearchScope = scopeOverride && available.includes(scopeOverride) ? scopeOverride : "all";

  // All drives are searched in memory, so at once; the others once you've stopped typing.
  const q = scope === "all" ? typed : settled;
  const answered = useGlobalSearch((s) => s.answered);
  const typing = scope === "all" ? typed !== "" && answered === "" : typed !== q;
  const only = useSearch((s) => s.filters.accounts);
  const wide = useSearch((s) => s.filters.kind !== "all" || s.filters.modified !== "any");

  const globalRun = useGlobalSearch((s) => s.run);
  useEffect(() => {
    if (scope === "all") return globalRun(q, { accounts: only, wide });
    if (!q) return;
    if (scope === "drive" && account) useBrowse.getState().search(account, q);
    // "folder" needs no request - it filters cached data below.
  }, [q, scope, account, globalRun, only, wide]);

  // --- Read results for the active scope ---
  const globalResults = useGlobalSearch((s) => s.results);
  const globalTotal = useGlobalSearch((s) => s.total);
  const globalLoading = useGlobalSearch((s) => s.loading);
  const globalError = useGlobalSearch((s) => s.error);

  const driveKey = account ? browseSearchKey(account.id, q) : "";
  const driveItems = useBrowse((s) => (scope === "drive" ? s.searchResults[driveKey] : undefined));
  const driveLoading = useBrowse((s) => (scope === "drive" ? s.searchLoading[driveKey] : false)) ?? false;
  const driveError = useBrowse((s) => (scope === "drive" ? s.searchErrors[driveKey] : undefined));

  const indexEntry = useIndex((s) => (account ? s.byAccount[account.id] : undefined));
  const folderListing = useBrowse((s) => (account && folderPath ? s.listings[browseKey(account.id, folderPath)] : undefined));

  // Folder scope: the whole subtree, searched in the backend index when it's
  // loaded (the index stays in Rust - shipping it here froze the window), else
  // the folder's direct contents (already loaded by the browse view).
  const indexReady = !!indexEntry?.ready;
  const indexRev = indexEntry?.rev ?? 0;
  const [subtree, setSubtree] = useState<RcItem[] | null>(null);
  useEffect(() => {
    setSubtree(null);
    if (scope !== "folder" || !account || !folderPath || !q || !indexReady) return;
    let alive = true;
    void indexSearch(account.id, folderPath, q)
      .then((r) => alive && setSubtree(r))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [scope, account, folderPath, q, indexReady, indexRev]);
  const folder = useMemo<{ hits: GlobalHit[]; recursive: boolean }>(() => {
    if (scope !== "folder" || !account || !folderPath || !q) return { hits: EMPTY, recursive: false };
    if (subtree) return { hits: tag(subtree, account), recursive: true };
    const direct = (folderListing ?? []).filter((it) => nameMatches(it.Name, q));
    return { hits: tag(direct, account), recursive: false };
  }, [scope, account, folderPath, q, subtree, folderListing]);

  if (!q) return { typing, scope, available, account, folderPath, hits: EMPTY, loading: false, folderRecursive: false };

  if (scope === "all") {
    return { typing, scope, available, hits: globalResults, total: globalTotal, loading: globalLoading, error: globalError, folderRecursive: false };
  }
  if (scope === "drive") {
    return {
      typing,
      scope,
      available,
      account,
      hits: account ? tag(driveItems ?? EMPTY, account) : EMPTY,
      loading: driveLoading,
      error: driveError,
      folderRecursive: false,
    };
  }
  // folder
  return { typing, scope, available, account, folderPath, hits: folder.hits, loading: false, folderRecursive: folder.recursive };
}
