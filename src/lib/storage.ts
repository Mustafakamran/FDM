import { invoke } from "@tauri-apps/api/core";
import { bigSize } from "./big-cache";
import { clearSavedListings, savedListingsSize } from "../store/browse";
import { useIndex } from "../store/index-store";
import { PROJECTS_CACHE_KEY, useProjects } from "../store/projects";
import { useApp } from "../store/app";
import { useSettings } from "../store/settings";

/** The caches FDM keeps to be fast. Each one can be rebuilt, so each one can be cleared. */
export type CacheId = "video" | "indexes" | "folders" | "notion";
export type CacheSizes = Record<CacheId, number>;

export async function cacheSizes(): Promise<CacheSizes> {
  const disk = await invoke<{ video: number; indexes: number } | null>("storage_sizes").catch(() => null);
  return { video: disk?.video ?? 0, indexes: disk?.indexes ?? 0, folders: savedListingsSize(), notion: bigSize(PROJECTS_CACHE_KEY) };
}

const CLEAR: Record<CacheId, () => Promise<void>> = {
  video: () => invoke<void>("storage_clear_video"),
  indexes: async () => {
    // Connected accounts first (their list is in memory too), then lists of accounts removed long ago.
    await Promise.all(useApp.getState().accounts.map((a) => useIndex.getState().remove(a.id)));
    await invoke<void>("storage_clear_indexes");
  },
  folders: async () => clearSavedListings(),
  // Starts reading Notion again; that takes a while and shows in the pill at the top.
  notion: async () => {
    if (useSettings.getState().notionDbId) void useProjects.getState().clearNotionCache();
  },
};

export const clearCache = (id: CacheId) => CLEAR[id]();

export async function clearAllCaches(): Promise<void> {
  for (const id of Object.keys(CLEAR) as CacheId[]) await CLEAR[id]();
}
