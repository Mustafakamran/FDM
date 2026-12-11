import { create } from "zustand";
import { useToasts } from "./toast";
import { loadJson, saveJson } from "../lib/persisted";
import type { RcItem } from "../lib/rc/browse";

const KEY = "starred_v1";
/** Each star's item details (name, size, date, type), so the Starred view works without an index. */
const ITEMS_KEY = "starred_items_v1";

const load = () => loadJson<Record<string, string[]>>(KEY, {});
const loadItems = () => loadJson<Record<string, Record<string, RcItem>>>(ITEMS_KEY, {});

interface StarState {
  byAccount: Record<string, string[]>;
  items: Record<string, Record<string, RcItem>>;
  toggle: (accountId: string, path: string, item?: RcItem) => void;
  isStarred: (accountId: string, path: string) => boolean;
}

/**
 * What the Starred view lists, in starring order: the index's copy of each item when it has one
 * (freshest), else the details saved with the star, else - for stars saved before details were
 * kept - a guess from the path (a name with an extension is a file).
 */
export function starredList(accountId: string, paths: string[], fromIndex: RcItem[]): RcItem[] {
  const indexed = new Map(fromIndex.map((i) => [i.Path, i]));
  const saved = useStarred.getState().items[accountId] ?? {};
  return paths.map((p) => {
    const hit = indexed.get(p) ?? saved[p];
    if (hit) return hit;
    const name = p.split("/").pop() || p;
    return { Name: name, Path: p, Size: -1, IsDir: !/\.[A-Za-z0-9]{1,8}$/.test(name), ModTime: "", MimeType: "" };
  });
}

export const useStarred = create<StarState>((set, get) => ({
  byAccount: load(),
  items: loadItems(),

  // Optimistic: flip the star in the UI immediately, then persist. If the write
  // fails (e.g. storage quota), revert to the prior state so the UI stays honest.
  toggle: (accountId, path, item) =>
    set((s) => {
      const prev = s.byAccount;
      const cur = prev[accountId] ?? [];
      const starring = !cur.includes(path);
      const next = starring ? [...cur, path] : cur.filter((p) => p !== path);
      const byAccount = { ...prev, [accountId]: next };
      const acctItems = { ...(s.items[accountId] ?? {}) };
      if (starring && item) acctItems[path] = item;
      else delete acctItems[path];
      const items = { ...s.items, [accountId]: acctItems };
      if (!saveJson(KEY, byAccount)) {
        // Revert the optimistic update and tell the user it didn't stick.
        useToasts.getState().push("Couldn't save star, storage full", "error");
        return { byAccount: prev };
      }
      saveJson(ITEMS_KEY, items); // details are a nicety; the star itself is saved above
      return { byAccount, items };
    }),

  isStarred: (accountId, path) => (get().byAccount[accountId] ?? []).includes(path),
}));
