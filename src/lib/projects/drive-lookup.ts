import { invoke } from "@tauri-apps/api/core";
import type { RcItem } from "../rc/browse";
import { coupleKey } from "./couples";

/** A project folder found in one of the user's Google Drive accounts (FDM's index of it). */
export interface DriveHit {
  accountId: string;
  accountLabel: string;
  path: string;
  name: string;
}

export interface LookupDeps {
  /** Load the account's saved index into memory (no crawl). */
  ensureLoaded: (accountId: string) => Promise<void>;
  findFolder: (accountId: string, id: string) => Promise<RcItem | null>;
  /** Folders anywhere in the account whose name contains every term. */
  search: (accountId: string, terms: string[]) => Promise<RcItem[] | null>;
}

const MAX_NAME_HITS = 5;

export const indexFindFolder = (accountId: string, id: string) => invoke<RcItem | null>("index_find_folder", { accountId, id });

/**
 * Where a Drive folder link already is among the user's Google accounts, from FDM's index:
 * `exact` when a folder (or shortcut) has the link's own id; otherwise `byName`, folders named for
 * the same couple, which are only suggestions (they could be another couple's footage).
 */
export async function lookupDriveFolder(
  folderId: string,
  projectName: string,
  accounts: { id: string; label: string }[],
  deps: LookupDeps,
): Promise<{ exact: DriveHit | null; byName: DriveHit[] }> {
  const hit = (a: { id: string; label: string }, e: RcItem): DriveHit => ({ accountId: a.id, accountLabel: a.label, path: e.Path, name: e.Name });
  for (const a of accounts) {
    try {
      await deps.ensureLoaded(a.id);
      const e = await deps.findFolder(a.id, folderId);
      if (e) return { exact: hit(a, e), byName: [] };
    } catch {
      // An account whose index can't be read just doesn't count.
    }
  }
  const key = coupleKey(projectName);
  if (!key) return { exact: null, byName: [] };
  // Ask for folders carrying both names (any order, any spelling around them), then keep the ones
  // whose couple reads the same: "Alex + Daniel", "2025.10.25 Alex & Daniel" for "Alex & Daniel HLF".
  const terms = key.split("+").filter(Boolean);
  const byName: DriveHit[] = [];
  for (const a of accounts) {
    try {
      for (const e of (await deps.search(a.id, terms)) ?? []) {
        if (e.IsDir && coupleKey(e.Name) === key) byName.push(hit(a, e));
        if (byName.length >= MAX_NAME_HITS) return { exact: null, byName };
      }
    } catch {
      // as above
    }
  }
  return { exact: null, byName };
}

/** The real lookups: the backend index (loaded from disk if needed). */
export function liveLookupDeps(ensureLoaded: (accountId: string) => Promise<void>): LookupDeps {
  return {
    ensureLoaded,
    findFolder: indexFindFolder,
    search: (accountId, terms) => invoke<RcItem[] | null>("index_find_folders", { accountId, terms, limit: 50 }),
  };
}
