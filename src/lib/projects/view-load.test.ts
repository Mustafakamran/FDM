import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { emptyCache, type ProjectsCache } from "./cache";
import { buildView } from "./view";

const card = (id: string, progress: string) => ({
  id, name: `Vada & Corin ${id}`, client: "Lumen Media", rawLinks: ["https://www.dropbox.com/scl/fo/raw/h?rlkey=a"], briefLinks: [],
  accountManagerIds: ["m"], accountManagerNames: ["Maren"], assigneeIds: ["e"], progress, hardDrives: [], sizeGb: null, date: null, url: "",
});
const said = (url: string, authorId: string) => ({ url, authorId, author: authorId, at: "2026-12-01T10:00:00Z", note: "" });
const cache: ProjectsCache = {
  ...emptyCache("db"),
  projects: [card("a", "Review")],
  success: [card("b", "Success"), card("c", "Success")],
  comments: {
    a: { fetchedAt: 5, pageEdited: "", links: [said("https://www.dropbox.com/scl/fi/cut/v1.mp4?rlkey=b", "e"), said("https://drive.google.com/drive/folders/extra", "m")] },
    b: { fetchedAt: 5, pageEdited: "", links: [said("https://www.dropbox.com/scl/fi/final/v2.mp4?rlkey=c", "e")] },
  },
};

class FakeWorker {
  static broken = false;
  static jobs = 0;
  onmessage: ((e: { data: unknown }) => void) | null = null;
  onerror: ((e: unknown) => void) | null = null;
  constructor() {
    setTimeout(() => (FakeWorker.broken ? this.onerror?.({}) : this.onmessage?.({ data: { ready: true } })));
  }
  postMessage(m: { id: number; cache: ProjectsCache }) {
    FakeWorker.jobs++;
    const { id, cache: c } = structuredClone(m);
    setTimeout(() => this.onmessage?.({ data: { id, view: buildView(c) } }));
  }
  terminate() {}
}

describe("loadView", () => {
  beforeEach(() => {
    vi.resetModules();
    FakeWorker.jobs = 0;
  });
  afterEach(() => vi.unstubAllGlobals());

  it("sorts footage from deliveries", () => {
    const v = buildView(cache);
    expect(v.sources.a).toContain("https://drive.google.com/drive/folders/extra");
    expect(v.commentAuthors.a["https://drive.google.com/drive/folders/extra"]).toBe("Maren");
    expect(v.renders.a.map((r) => r.url)).toEqual(["https://www.dropbox.com/scl/fi/cut/v1.mp4?rlkey=b"]);
    expect(Object.keys(v.renders).sort()).toEqual(["a", "b"]);
  });

  it("gives the same answer from the background worker", async () => {
    FakeWorker.broken = false;
    vi.stubGlobal("Worker", FakeWorker);
    const { loadView } = await import("./view-load");
    const [one, two] = await Promise.all([loadView(cache), loadView(cache)]);
    expect(FakeWorker.jobs).toBe(2);
    expect(one).toEqual(buildView(cache));
    expect(two).toEqual(one);
  });

  it("still answers when the worker can't be loaded", async () => {
    FakeWorker.broken = true;
    vi.stubGlobal("Worker", FakeWorker);
    const { loadView } = await import("./view-load");
    expect(await loadView(cache)).toEqual(buildView(cache));
    expect(FakeWorker.jobs).toBe(0);
  });
});
