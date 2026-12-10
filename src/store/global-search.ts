import { create } from "zustand";
import { invoke } from "@tauri-apps/api/core";
import { resolveDriveShortcuts, type RcItem } from "../lib/rc/browse";

/** A search hit tagged with the drive it came from (added by the Rust
 *  `search_all_accounts` command). */
export type GlobalHit = RcItem & { AccountId?: string; Provider?: string };

/**
 * Shared Links (an opened Drive folder link / a Dropbox link) are folders reached through one of
 * your own logins, and searching them searches that whole login - so every link repeated your main
 * drive's results. Your own drive already returns those items; Shared Drives stay (separate drives).
 */
export function withoutLinkEchoes(items: GlobalHit[]): GlobalHit[] {
  return items.filter((h) => !(h.AccountId ?? "").startsWith("drivelink_") && !(h.AccountId ?? "").startsWith("dropboxlink_"));
}

interface GlobalSearchState {
  results: GlobalHit[];
  loading: boolean;
  error?: string;
  /** Debounced, cached, cancellable search across ALL connected drives. */
  run: (query: string) => void;
  /** Drop the per-query cache - call when the set of accounts changes so a
   *  removed drive's hits can't linger and navigate to a dead account. */
  invalidateCache: () => void;
}

// Same "feels instant" recipe as per-account search: short debounce, a
// per-query cache so re-typing resolves with no round-trip, and a single
// supersede token so a slower older query can't overwrite a newer one.
const DEBOUNCE_MS = 200;
// Bounded so a long session of typing (one entry per query prefix) can't grow
// the cache without limit; oldest entry is evicted past the cap.
const CACHE_CAP = 24;
const cache = new Map<string, GlobalHit[]>();
let timer: ReturnType<typeof setTimeout> | undefined;
let token = 0;

function cachePut(key: string, items: GlobalHit[]) {
  cache.delete(key); // re-insert so it counts as most-recently-used
  cache.set(key, items);
  if (cache.size > CACHE_CAP) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
}

export const useGlobalSearch = create<GlobalSearchState>((set) => ({
  results: [],
  loading: false,
  error: undefined,

  run: (query) => {
    const q = query.trim();
    if (!q) {
      token++;
      if (timer) clearTimeout(timer);
      set({ results: [], loading: false, error: undefined });
      return;
    }
    const cached = cache.get(q.toLowerCase());
    // Cached result shows instantly; a background refresh still runs below.
    set({ results: cached ?? [], loading: cached === undefined, error: undefined });

    if (timer) clearTimeout(timer);
    const myToken = ++token;
    timer = setTimeout(() => {
      void invoke<GlobalHit[]>("search_all_accounts", { query: q })
        // Drive shortcuts come back as un-openable "FILE" hits - resolve each
        // (against the drive it came from) to its target folder/file so it opens
        // and downloads correctly, exactly like the browse view does.
        .then((items) => resolveDriveShortcuts(withoutLinkEchoes(items), (h) => h.AccountId))
        .then((items) => {
          if (myToken !== token) return; // superseded by a newer query
          cachePut(q.toLowerCase(), items);
          set({ results: items, loading: false, error: undefined });
        })
        .catch((e) => {
          if (myToken !== token) return;
          set({ loading: false, error: String(e) });
        });
    }, DEBOUNCE_MS);
  },

  invalidateCache: () => {
    cache.clear();
    token++; // abandon any in-flight query built against the old account set
    if (timer) clearTimeout(timer);
  },
}));
