import { create } from "zustand";
import { invoke } from "@tauri-apps/api/core";
import { resolveDriveShortcuts, type RcItem } from "../lib/rc/browse";
import { useApp } from "./app";

/** A search hit tagged with the drive it came from. */
export type GlobalHit = RcItem & {
  AccountId?: string;
  Provider?: string;
  /** In the login's My Drive, which FDM opens as its own drive. */
  MyDrive?: boolean;
  /** `Path` is where it really is (a live hit from Google has only a name). */
  Placed?: boolean;
  /** How many files are in this folder. */
  Files?: number;
};

/**
 * Shared Links (an opened Drive folder link / a Dropbox link) are folders reached through one of
 * your own logins, and searching them searches that whole login - so every link repeated your main
 * drive's results. Your own drive already returns those items; Shared Drives stay (separate drives).
 */
export function withoutLinkEchoes(items: GlobalHit[]): GlobalHit[] {
  return items.filter((h) => !(h.AccountId ?? "").startsWith("drivelink_") && !(h.AccountId ?? "").startsWith("dropboxlink_"));
}

/** `known` first, then what else the drives themselves found. */
export function withLive(known: GlobalHit[], live: GlobalHit[]): GlobalHit[] {
  if (!known.length || !live.length) return known.length ? known : live;
  const at = (h: GlobalHit) => `${h.AccountId}:${h.Path.toLowerCase()}`;
  const id = (h: GlobalHit) => h.ID?.split("\t")[0];
  const seen = new Set<string | undefined>(known.flatMap((h) => (h.AccountId?.startsWith("dropbox") ? [id(h), at(h)] : [id(h)])));
  seen.delete(undefined);
  seen.delete("");
  const more = live.filter((h) => !seen.has(id(h)) && !seen.has(at(h)));
  return more.length ? [...known, ...more] : known;
}

interface Found {
  hits: GlobalHit[];
  total: number;
  complete: boolean;
}

export interface SearchOptions {
  /** Only these drives (empty: all). */
  accounts?: string[];
  /** The results are narrowed further on screen, so get many. */
  wide?: boolean;
}

interface GlobalSearchState {
  results: GlobalHit[];
  /** How many there are, when that's more than `results` holds. */
  total: number;
  /** More may come: a drive hasn't been read yet, and is being asked. */
  loading: boolean;
  error?: string;
  /** What `results` are the answer to. */
  answered: string;
  /**
   * Search every connected drive. The list FDM keeps answers at once, on every keystroke; when typing
   * pauses the drives are asked too, for what that list doesn't have (yet).
   */
  run: (query: string, options?: SearchOptions) => void;
  /** Same search, against the list as it is now. */
  refresh: () => void;
  /** Drop what the drives answered - call when the set of accounts changes so a
   *  removed drive's hits can't linger and navigate to a dead account. */
  invalidateCache: () => void;
}

/** How long typing has to pause before the drives themselves are asked. */
export const LIVE_AFTER_MS = 500;
const LIMIT = 400;
const LIMIT_WIDE = 4000;
// Bounded so a long session of searching can't grow it without limit.
const CACHE_CAP = 24;
const cache = new Map<string, GlobalHit[]>();
let timer: ReturnType<typeof setTimeout> | undefined;
let token = 0;
let now: { q: string; options: SearchOptions; known: Found; live?: GlobalHit[]; asked: boolean } | undefined;

function cachePut(key: string, items: GlobalHit[]) {
  cache.delete(key); // re-insert so it counts as most-recently-used
  cache.set(key, items);
  if (cache.size > CACHE_CAP) cache.delete(cache.keys().next().value!);
}

/** An opened My Drive is a drive of its own in FDM: its files are shown there. */
function placed(hits: GlobalHit[]): GlobalHit[] {
  const here = new Set(useApp.getState().accounts.map((a) => a.id));
  return hits.map((h) => (h.MyDrive && here.has(`my${h.AccountId}`) ? { ...h, AccountId: `my${h.AccountId}`, MyDrive: undefined } : h));
}

const base = (id: string) => (id.startsWith("mydrive_") ? id.slice(2) : id);

export const useGlobalSearch = create<GlobalSearchState>((set) => {
  const lookUp = async (query: string, { accounts = [], wide }: SearchOptions): Promise<Found> => {
    const f = await invoke<Found | null>("catalog_search", { query, accounts: accounts.map(base), limit: wide ? LIMIT_WIDE : LIMIT }).catch(() => null);
    return f ? { ...f, hits: placed(f.hits) } : { hits: [], total: 0, complete: false };
  };

  const show = (error?: string) => {
    if (!now) return;
    const { known, live, asked } = now;
    // With more matches than are listed, what the drives add is most likely just further down.
    const results = live && known.total <= known.hits.length ? withLive(known.hits, live) : known.hits;
    set({ answered: now.q, results, total: Math.max(known.total, results.length), loading: !known.complete && !asked, error: results.length ? undefined : error });
  };

  return {
    results: [],
    total: 0,
    loading: false,
    error: undefined,
    answered: "",

    run: (query, options = {}) => {
      const q = query.trim();
      if (timer) clearTimeout(timer);
      const mine = ++token;
      if (!q) {
        now = undefined;
        set({ answered: "", results: [], total: 0, loading: false, error: undefined });
        return;
      }
      const key = q.toLowerCase();
      // What's on screen stays until the answer is there, a few milliseconds later.
      void lookUp(q, options).then((known) => {
        if (mine !== token) return;
        const live = cache.get(key);
        now = { q, options, known, live, asked: !!live };
        show();
        timer = setTimeout(() => {
          void invoke<GlobalHit[]>("search_all_accounts", { query: q })
            // Drive shortcuts come back as un-openable "FILE" hits - resolve each
            // (against the drive it came from) to its target folder/file so it opens
            // and downloads correctly, exactly like the browse view does.
            .then((items) => resolveDriveShortcuts(withoutLinkEchoes(items), (h) => h.AccountId))
            .then((items) => {
              if (mine !== token || !now) return; // superseded by a newer query
              cachePut(key, items);
              now = { ...now, live: items, asked: true };
              show();
            })
            .catch((e) => {
              if (mine !== token || !now) return;
              now = { ...now, asked: true };
              show(now.known.complete ? undefined : String(e));
            });
        }, LIVE_AFTER_MS);
      });
    },

    refresh: () => {
      if (!now) return;
      const mine = token;
      void lookUp(now.q, now.options).then((known) => {
        if (mine !== token || !now) return;
        now = { ...now, known };
        show();
      });
    },

    invalidateCache: () => {
      cache.clear();
      token++; // abandon any in-flight query built against the old account set
      if (timer) clearTimeout(timer);
    },
  };
});
