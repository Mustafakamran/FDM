import { invoke } from "@tauri-apps/api/core";
import type { RcItem } from "../rc/browse";
import { coupleKey } from "./couples";

/** A project folder found in one of the user's accounts. */
export interface DriveHit {
  accountId: string;
  accountLabel: string;
  /** Where to download from. A live Drive hit only knows its name here: resolve the path from `id`. */
  path: string;
  name: string;
  id?: string;
  provider?: string;
}

/** A folder from the live search, tagged with the account it's in. */
export type FolderHit = RcItem & { AccountId: string; Provider?: string };

export interface LookupDeps {
  /** Load the account's saved index into memory (no crawl). */
  ensureLoaded: (accountId: string) => Promise<void>;
  findFolder: (accountId: string, id: string) => Promise<RcItem | null>;
  /** Live: folders across every connected account whose name contains every term. */
  searchAll: (terms: string[]) => Promise<FolderHit[]>;
  labelOf: (accountId: string) => string;
}

const MAX_NAME_HITS = 8;

export const indexFindFolder = (accountId: string, id: string) => invoke<RcItem | null>("index_find_folder", { accountId, id });

/**
 * Where a project's footage already is among the user's accounts. `exact`: a folder (or shortcut)
 * with the Drive link's own id, from FDM's index of `accounts`. Otherwise `byName`: folders named
 * for the same couple anywhere in the user's connected accounts (a live search, like the search
 * box), which are only suggestions - they could be another couple's footage.
 */
export async function lookupDriveFolder(
  folderId: string,
  projectName: string,
  accounts: { id: string; label: string }[],
  deps: LookupDeps,
): Promise<{ exact: DriveHit | null; byName: DriveHit[] }> {
  if (folderId) {
    for (const a of accounts) {
      try {
        await deps.ensureLoaded(a.id);
        const e = await deps.findFolder(a.id, folderId);
        if (e) return { exact: { accountId: a.id, accountLabel: a.label, path: e.Path, name: e.Name }, byName: [] };
      } catch {
        // An account whose index can't be read just doesn't count.
      }
    }
  }
  const key = coupleKey(projectName);
  if (!key) return { exact: null, byName: [] };
  // Folders carrying both names (any order, any spelling around them), then the same couple:
  // "Alex + Daniel", "2025.10.25 Alex & Daniel" for "Alex & Daniel HLF" - not "Alex & Danielle".
  const terms = key.split("+").filter(Boolean);
  let hits: FolderHit[] = [];
  try {
    hits = await deps.searchAll(terms);
  } catch {
    return { exact: null, byName: [] };
  }
  const seen = new Set<string>();
  const byName: DriveHit[] = [];
  for (const h of hits) {
    if (!h.IsDir || coupleKey(h.Name) !== key) continue;
    const k = `${h.AccountId}|${h.ID || h.Path}`;
    if (seen.has(k)) continue;
    seen.add(k);
    byName.push({ accountId: h.AccountId, accountLabel: deps.labelOf(h.AccountId), path: h.Path, name: h.Name, id: h.ID, provider: h.Provider });
    if (byName.length >= MAX_NAME_HITS) break;
  }
  return { exact: null, byName };
}

/** The real lookups: FDM's index for the exact id, the providers' own search for names. */
export function liveLookupDeps(ensureLoaded: (accountId: string) => Promise<void>, labelOf: (accountId: string) => string): LookupDeps {
  return {
    ensureLoaded,
    findFolder: indexFindFolder,
    searchAll: (terms) => invoke<FolderHit[]>("search_folders_named", { names: terms }),
    labelOf,
  };
}
