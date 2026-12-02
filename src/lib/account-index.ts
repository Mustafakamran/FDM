import { invoke } from "@tauri-apps/api/core";
import type { RcItem } from "./rc/browse";

export interface Aggregate {
  size: number;
  latest: string; // ISO of the newest file anywhere beneath the folder
  fileCount: number;
}

export interface AccountIndex {
  tree: Record<string, RcItem[]>; // parent path -> direct children
  agg: Record<string, Aggregate>; // folder path -> recursive aggregate
}

/** Pure tree+aggregate builder - kept for tests/seeding (production builds in Rust). */
export function buildIndex(flat: RcItem[]): AccountIndex {
  const tree: Record<string, RcItem[]> = {};
  const agg: Record<string, Aggregate> = {};
  for (const it of flat) {
    const slash = it.Path.lastIndexOf("/");
    const parent = slash === -1 ? "" : it.Path.slice(0, slash);
    (tree[parent] ||= []).push(it);
    if (it.IsDir) {
      agg[it.Path] ||= { size: 0, latest: "", fileCount: 0 };
    } else {
      let p = it.Path;
      while (p.includes("/")) {
        p = p.slice(0, p.lastIndexOf("/"));
        const a = (agg[p] ||= { size: 0, latest: "", fileCount: 0 });
        a.size += Math.max(0, it.Size);
        a.fileCount += 1;
        if (it.ModTime > a.latest) a.latest = it.ModTime;
      }
    }
  }
  for (const k in tree)
    tree[k].sort((a, b) =>
      a.IsDir !== b.IsDir ? (a.IsDir ? -1 : 1) : a.Name.toLowerCase().localeCompare(b.Name.toLowerCase()),
    );
  return { tree, agg };
}

/** All files across the whole index, newest first (Recent view). */
export function recentFiles(index: AccountIndex, limit = 200): RcItem[] {
  const files: RcItem[] = [];
  for (const k in index.tree) for (const it of index.tree[k]) if (!it.IsDir) files.push(it);
  files.sort((a, b) => (a.ModTime < b.ModTime ? 1 : a.ModTime > b.ModTime ? -1 : 0));
  return files.slice(0, limit);
}

/** Resolve an entry by full path (for starred items). */
export function itemAt(index: AccountIndex, path: string): RcItem | undefined {
  const slash = path.lastIndexOf("/");
  const parent = slash === -1 ? "" : path.slice(0, slash);
  return (index.tree[parent] ?? []).find((i) => i.Path === path);
}

/**
 * Remove an entry (and, if it's a folder, its whole subtree) from an index,
 * returning a NEW index - used to optimistically reflect a delete in the UI before
 * the next re-index. Folder aggregates upstream aren't recomputed (sizes may be
 * slightly stale until a re-index); only the visible tree + the removed subtree's
 * own agg keys are pruned.
 */
export function removeFromIndex(index: AccountIndex, path: string): AccountIndex {
  const slash = path.lastIndexOf("/");
  const parent = slash === -1 ? "" : path.slice(0, slash);
  const prefix = path + "/";
  const tree: Record<string, RcItem[]> = {};
  for (const k in index.tree) {
    if (k === path || k.startsWith(prefix)) continue; // drop the removed subtree's keys
    tree[k] = k === parent ? index.tree[k].filter((i) => i.Path !== path) : index.tree[k];
  }
  const agg: Record<string, Aggregate> = {};
  for (const k in index.agg) {
    if (k === path || k.startsWith(prefix)) continue;
    agg[k] = index.agg[k];
  }
  return { tree, agg };
}

/** Kick the Rust background indexer (serve from memory / disk / crawl). */
export function indexStart(accountId: string): Promise<void> {
  return invoke("index_start", { accountId });
}

/** Load a saved index from disk into memory WITHOUT crawling (restore on open). */
export function indexLoad(accountId: string): Promise<void> {
  return invoke("index_load", { accountId });
}

/** Force a fresh crawl. */
export function indexRecrawl(accountId: string): Promise<void> {
  return invoke("index_recrawl", { accountId });
}

/** Manually (re)index just one subtree (BFS) and merge it into the account index. */
export function indexFolder(accountId: string, folderPath: string): Promise<void> {
  return invoke("index_folder", { accountId, folderPath });
}

/** Ask an in-progress crawl for this account to stop promptly. */
export function indexCancel(accountId: string): Promise<void> {
  return invoke("index_cancel", { accountId });
}

/** A folder's recursive facts from the index. */
export interface FolderInfo {
  size: number;
  latest: string;
  fileCount: number;
  folderCount: number;
}

/** One folder's slice: direct children (null if the crawl didn't capture it)
 *  plus facts for the folder and each child folder. */
export interface FolderSlice {
  children: RcItem[] | null;
  info: Record<string, FolderInfo>;
}

// Sliced reads - the full index stays in Rust (it can be tens of MB; shipping
// it whole to the window froze the UI while it parsed). Each returns null /
// empty until the account's index is loaded.
export function indexSlice(accountId: string, path: string): Promise<FolderSlice | null> {
  return invoke<FolderSlice | null>("index_slice", { accountId, path });
}
export function indexInfos(accountId: string, paths: string[]): Promise<Record<string, FolderInfo>> {
  return invoke<Record<string, FolderInfo>>("index_infos", { accountId, paths });
}
export function indexItems(accountId: string, paths: string[]): Promise<RcItem[]> {
  return invoke<RcItem[]>("index_items", { accountId, paths });
}
export function indexSummary(accountId: string): Promise<{ files: number; folders: number } | null> {
  return invoke<{ files: number; folders: number } | null>("index_summary", { accountId });
}
/** Items under `folder` (recursive) whose name contains `query`; null = no index loaded. */
export function indexSearch(accountId: string, folder: string, query: string, limit = 500): Promise<RcItem[] | null> {
  return invoke<RcItem[] | null>("index_search", { accountId, folder, query, limit });
}
export function indexDrop(accountId: string, path: string): Promise<void> {
  return invoke("index_drop", { accountId, path });
}

/** Drop an account's index. */
export function indexRemove(accountId: string): Promise<void> {
  return invoke("index_remove", { accountId });
}
