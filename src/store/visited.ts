import { create } from "zustand";
import { loadJson, saveJson } from "../lib/persisted";

const KEY = "visited_folders_v1";
const FRESH_KEY = "fresh_folders_v1";

const load = () => loadJson<Record<string, string[]>>(KEY, {});

interface VisitedState {
  byAccount: Record<string, string[]>;
  /** Folders made in FDM that haven't been opened yet - they wear a "New" tag until then. */
  fresh: Record<string, string[]>;
  /** Record that a folder was opened, so its badge persists across restarts. */
  markVisited: (accountId: string, path: string) => void;
  /** Mark many folders visited at once (the "Mark all as read" action). */
  markManyVisited: (accountId: string, paths: string[]) => void;
  /** A folder was just made here: new until it's opened (even if an old one of that name was). */
  markFresh: (accountId: string, path: string) => void;
}

export const useVisited = create<VisitedState>((set, get) => ({
  byAccount: load(),
  fresh: loadJson<Record<string, string[]>>(FRESH_KEY, {}),

  markVisited: (accountId, path) => {
    if (!path) return; // the account root has no row/badge to mark
    const fr = get().fresh[accountId] ?? [];
    if (fr.includes(path)) {
      const fresh = { ...get().fresh, [accountId]: fr.filter((p) => p !== path) };
      saveJson(FRESH_KEY, fresh);
      set({ fresh });
    }
    const cur = get().byAccount[accountId] ?? [];
    if (cur.includes(path)) return;
    const byAccount = { ...get().byAccount, [accountId]: [...cur, path] };
    saveJson(KEY, byAccount);
    set({ byAccount });
  },

  markManyVisited: (accountId, paths) => {
    const cur = get().byAccount[accountId] ?? [];
    const merged = [...new Set([...cur, ...paths.filter(Boolean)])];
    if (merged.length === cur.length) return; // nothing new
    const byAccount = { ...get().byAccount, [accountId]: merged };
    saveJson(KEY, byAccount);
    set({ byAccount });
  },

  markFresh: (accountId, path) => {
    if (!path) return;
    const cur = get().byAccount[accountId] ?? [];
    if (cur.includes(path)) {
      const byAccount = { ...get().byAccount, [accountId]: cur.filter((p) => p !== path) };
      saveJson(KEY, byAccount);
      set({ byAccount });
    }
    const fr = get().fresh[accountId] ?? [];
    if (fr.includes(path)) return;
    const fresh = { ...get().fresh, [accountId]: [...fr, path] };
    saveJson(FRESH_KEY, fresh);
    set({ fresh });
  },
}));
