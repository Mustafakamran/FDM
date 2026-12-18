import { loadJson, saveJson } from "./persisted";

/**
 * Big caches (the Notion card list is several MB) live in IndexedDB, not localStorage. localStorage
 * holds about 5 MB for everything, reviews and settings included, and rewrites a value whole each
 * time; a cache there could crowd out things that matter. Everything here can be rebuilt.
 *
 * Reads are synchronous: `hydrateBigCache` loads the values into memory before the app starts, and
 * writes go to memory at once and to disk a moment later. Without IndexedDB (tests) it's localStorage.
 */
const DB = "fdm-cache";
const STORE = "kv";
const WRITE_MS = 1000;

let db: IDBDatabase | null = null;
const mem = new Map<string, unknown>();
const dirty = new Set<string>();
let timer: ReturnType<typeof setTimeout> | undefined;

const open = () =>
  new Promise<IDBDatabase>((res, rej) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(STORE);
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
    r.onblocked = () => rej(new Error("blocked"));
  });

/** Load `keys` into memory, moving any that are still in localStorage. Call before the stores load. */
export async function hydrateBigCache(keys: string[]): Promise<void> {
  if (typeof indexedDB === "undefined") return;
  try {
    const d = await open();
    await Promise.all(
      keys.map(
        (k) =>
          new Promise<void>((res, rej) => {
            const r = d.transaction(STORE).objectStore(STORE).get(k);
            r.onsuccess = () => {
              if (r.result !== undefined) mem.set(k, r.result);
              res();
            };
            r.onerror = () => rej(r.error);
          }),
      ),
    );
    db = d;
    for (const k of keys) {
      const old = loadJson<unknown>(k, undefined);
      if (old === undefined) continue;
      if (!mem.has(k)) {
        mem.set(k, old);
        dirty.add(k);
        await flushBigCache();
      }
      localStorage.removeItem(k);
    }
  } catch {
    db = null; // localStorage, as before
  }
}

export function loadBig<T>(key: string, fallback: T): T {
  return db ? ((mem.get(key) as T | undefined) ?? fallback) : loadJson(key, fallback);
}

export function saveBig(key: string, value: unknown): void {
  if (!db) {
    saveJson(key, value);
    return;
  }
  mem.set(key, value);
  dirty.add(key);
  timer ??= setTimeout(() => void flushBigCache(), WRITE_MS);
}

/** Roughly how much a cache takes, in bytes. */
export function bigSize(key: string): number {
  const v = loadBig<unknown>(key, null);
  return v == null ? 0 : JSON.stringify(v).length;
}

/** Forget a cache, in memory and on disk. */
export function clearBig(key: string): void {
  if (!db) {
    localStorage.removeItem(key);
    return;
  }
  mem.delete(key);
  dirty.add(key);
  void flushBigCache();
}

export function flushBigCache(): Promise<void> {
  clearTimeout(timer);
  timer = undefined;
  if (!db || dirty.size === 0) return Promise.resolve();
  const keys = [...dirty];
  dirty.clear();
  return new Promise((res) => {
    const tx = db!.transaction(STORE, "readwrite");
    const s = tx.objectStore(STORE);
    for (const k of keys) {
      if (mem.has(k)) s.put(mem.get(k), k);
      else s.delete(k);
    }
    tx.oncomplete = () => res();
    tx.onerror = tx.onabort = () => res(); // a cache: the next write tries again
  });
}

if (typeof window !== "undefined") window.addEventListener("pagehide", () => void flushBigCache());
