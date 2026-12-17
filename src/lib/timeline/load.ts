import type { Project } from "./project";

type Reply = { ready: true } | { ready?: undefined; ok: boolean; project?: Project; error?: string };

async function parseHere(name: string, buf: ArrayBuffer): Promise<Project> {
  const { parseProject } = await import("./project");
  return parseProject(name, new Uint8Array(buf));
}

/**
 * Parse a project in a background worker. Falls back to the main thread where workers aren't
 * available (tests) or the worker's file can't be loaded (a UI update replaced it while running).
 */
export async function loadProject(name: string, buf: ArrayBuffer): Promise<Project> {
  if (typeof Worker === "undefined") return parseHere(name, buf);
  const w = new Worker(new URL("./worker.ts", import.meta.url), { type: "module" });
  try {
    const done = await new Promise<Project | null>((resolve, reject) => {
      let ready = false;
      w.onmessage = (e: MessageEvent<Reply>) => {
        const r = e.data;
        if (r.ready) {
          ready = true;
          w.postMessage({ name, buf }, [buf]); // handed over only once there's a worker to take it
        } else if (r.ok && r.project) resolve(r.project);
        else reject(new Error(r.error || "Couldn't read this project."));
      };
      w.onerror = (e) => (ready ? reject(new Error(e.message || "Couldn't read this project.")) : resolve(null));
    });
    return done ?? (await parseHere(name, buf));
  } finally {
    w.terminate();
  }
}
