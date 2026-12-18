import type { ProjectsCache } from "./cache";
import { buildView, type CacheView } from "./view";

type Reply = { ready: true; id?: undefined } | { ready?: undefined; id: number; view?: CacheView; error?: string };

let worker: Promise<Worker | null> | null = null;
let nextId = 0;
const waiting = new Map<number, { cache: ProjectsCache; done: (v: CacheView) => void; fail: (e: unknown) => void }>();

/** The worker broke: whatever it still owed is worked out here. */
function takeOver() {
  worker = Promise.resolve(null);
  for (const [id, w] of [...waiting]) {
    waiting.delete(id);
    try {
      w.done(buildView(w.cache));
    } catch (e) {
      w.fail(e);
    }
  }
}

const start = () =>
  new Promise<Worker | null>((resolve) => {
    let w: Worker;
    try {
      w = new Worker(new URL("./view-worker.ts", import.meta.url), { type: "module" });
    } catch {
      resolve(null);
      return;
    }
    w.onmessage = (e: MessageEvent<Reply>) => {
      const r = e.data;
      if (r.ready) return resolve(w);
      const job = waiting.get(r.id);
      waiting.delete(r.id);
      if (r.view) job?.done(r.view);
      else job?.fail(new Error(r.error || "Couldn't read the Notion cards."));
    };
    w.onerror = () => {
      w.terminate();
      resolve(null);
      takeOver();
    };
  });

/**
 * `buildView` in a background worker that stays around between syncs. Answers directly (no promise)
 * where workers aren't available (tests); falls back to this thread if the worker's file can't be
 * loaded (a UI update replaced it while FDM was running).
 */
export function loadView(cache: ProjectsCache): CacheView | Promise<CacheView> {
  if (typeof Worker === "undefined") return buildView(cache);
  worker ??= start();
  return worker.then((w) => {
    if (!w) return buildView(cache);
    return new Promise<CacheView>((done, fail) => {
      const id = ++nextId;
      waiting.set(id, { cache, done, fail });
      w.postMessage({ id, cache: { ...cache, success: withLinks(cache.success, cache), hidden: withLinks(cache.hidden ?? [], cache) } });
    });
  });
}

/** Finished cards only matter here for the links in their comments: the rest needn't be copied over. */
const withLinks = (list: ProjectsCache["success"], cache: ProjectsCache) => list.filter((p) => cache.comments[p.id]?.links.length);
