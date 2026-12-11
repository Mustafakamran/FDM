import type { Project } from "./project";

/** Parse a project in a background worker (falls back to the main thread where workers aren't available, e.g. tests). */
export async function loadProject(name: string, buf: ArrayBuffer): Promise<Project> {
  if (typeof Worker === "undefined") {
    const { parseProject } = await import("./project");
    return parseProject(name, new Uint8Array(buf));
  }
  const w = new Worker(new URL("./worker.ts", import.meta.url), { type: "module" });
  try {
    return await new Promise<Project>((resolve, reject) => {
      w.onmessage = (e: MessageEvent<{ ok: boolean; project?: Project; error?: string }>) =>
        e.data.ok && e.data.project ? resolve(e.data.project) : reject(new Error(e.data.error || "Couldn't read this project."));
      w.onerror = (e) => reject(new Error(e.message || "Couldn't read this project."));
      w.postMessage({ name, buf }, [buf]);
    });
  } finally {
    w.terminate();
  }
}
