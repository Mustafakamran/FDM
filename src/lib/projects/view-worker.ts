/// <reference lib="webworker" />
// Sorts the Notion cards' links off the main thread, so the window stays smooth during a sync.
import { buildView } from "./view";
import type { ProjectsCache } from "./cache";

const page = self as unknown as Worker;
// Tells the page the worker really loaded (its file can be gone after a background UI update).
page.postMessage({ ready: true });

self.onmessage = (e: MessageEvent<{ id: number; cache: ProjectsCache }>) => {
  const { id, cache } = e.data;
  try {
    page.postMessage({ id, view: buildView(cache) });
  } catch (err) {
    page.postMessage({ id, error: err instanceof Error ? err.message : String(err) });
  }
};
