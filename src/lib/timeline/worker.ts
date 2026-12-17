/// <reference lib="webworker" />
// Reads an editing project off the main thread (a 20 MB Premiere project is a lot of XML).
import { parseProject } from "./project";

// Tells the page the worker really loaded (its file can be gone after a background UI update).
(self as unknown as Worker).postMessage({ ready: true });

self.onmessage = async (e: MessageEvent<{ name: string; buf: ArrayBuffer }>) => {
  try {
    const project = await parseProject(e.data.name, new Uint8Array(e.data.buf));
    (self as unknown as Worker).postMessage({ ok: true, project });
  } catch (err) {
    (self as unknown as Worker).postMessage({ ok: false, error: err instanceof Error ? err.message : String(err) });
  }
};
