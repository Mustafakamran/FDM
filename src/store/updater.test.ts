import { describe, it, expect, vi, beforeEach } from "vitest";

const plugin = vi.hoisted(() => ({
  update: null as null | { version: string; body: string; download: ReturnType<typeof vi.fn>; install: ReturnType<typeof vi.fn> },
}));
const invokeMock = vi.fn(() => Promise.resolve());
const relaunch = vi.fn(() => Promise.resolve());
vi.mock("@tauri-apps/plugin-updater", () => ({ check: vi.fn(async () => plugin.update) }));
vi.mock("@tauri-apps/plugin-process", () => ({ relaunch: () => relaunch() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: (...a: unknown[]) => invokeMock(...(a as [])) }));

import { useUpdater } from "./updater";
import { useTransfers } from "./transfers";

const makeUpdate = () => ({
  version: "3.2.0",
  body: "Notes",
  download: vi.fn(async (cb: (e: { event: string; data: Record<string, number> }) => void) => {
    cb({ event: "Started", data: { contentLength: 100 } });
    cb({ event: "Progress", data: { chunkLength: 60 } });
    cb({ event: "Progress", data: { chunkLength: 40 } });
    cb({ event: "Finished", data: {} });
  }),
  install: vi.fn(async () => {}),
});

beforeEach(() => {
  plugin.update = makeUpdate();
  invokeMock.mockClear();
  relaunch.mockClear();
  useUpdater.setState({ phase: "idle", version: "", downloaded: 0, total: 0, error: "", dismissed: false });
  useTransfers.setState({ jobs: [], queue: [] } as never);
});

const busy = () => useTransfers.setState({ jobs: [{ jobId: 1, finished: false, cancelled: false }], queue: [] } as never);
const idle = () => useTransfers.setState({ jobs: [{ jobId: 1, finished: true, cancelled: false }], queue: [] } as never);
const flush = () => new Promise((r) => setTimeout(r, 0));

describe("updates", () => {
  it("a found update downloads quietly in the background, then waits to be installed", async () => {
    await useUpdater.getState().check();
    expect(plugin.update!.download).toHaveBeenCalled();
    expect(useUpdater.getState()).toMatchObject({ phase: "ready", version: "3.2.0", downloaded: 100, total: 100 });
    expect(plugin.update!.install).not.toHaveBeenCalled();
    expect(relaunch).not.toHaveBeenCalled();
  });

  it("installing a downloaded update stops the helpers, installs and restarts", async () => {
    await useUpdater.getState().check();
    await useUpdater.getState().install();
    expect(invokeMock).toHaveBeenCalledWith("prepare_for_update");
    expect(plugin.update!.install).toHaveBeenCalled();
    expect(relaunch).toHaveBeenCalled();
    expect(plugin.update!.download).toHaveBeenCalledTimes(1); // not downloaded again
  });

  it("checking again while it downloads doesn't start a second download", async () => {
    let finish!: () => void;
    plugin.update!.download = vi.fn(() => new Promise<void>((r) => (finish = r)));
    const first = useUpdater.getState().check();
    await Promise.resolve();
    await useUpdater.getState().check(true);
    expect(useUpdater.getState().phase).toBe("downloading");
    finish();
    await first;
    expect(plugin.update!.download).toHaveBeenCalledTimes(1);
  });

  it("nothing new: up to date", async () => {
    plugin.update = null;
    await useUpdater.getState().check(true);
    expect(useUpdater.getState().phase).toBe("uptodate");
  });

  it("while transfers run, a found update waits instead of downloading", async () => {
    busy();
    await useUpdater.getState().check();
    expect(useUpdater.getState()).toMatchObject({ phase: "waiting", version: "3.2.0" });
    expect(plugin.update!.download).not.toHaveBeenCalled();
  });

  it("the waiting update downloads by itself once transfers finish", async () => {
    busy();
    await useUpdater.getState().check();
    idle();
    await flush();
    expect(plugin.update!.download).toHaveBeenCalledTimes(1);
    expect(useUpdater.getState().phase).toBe("ready");
  });

  it("Download now starts a waiting update even with transfers running", async () => {
    busy();
    await useUpdater.getState().check();
    await useUpdater.getState().downloadNow();
    expect(plugin.update!.download).toHaveBeenCalledTimes(1);
    expect(useUpdater.getState().phase).toBe("ready");
  });

  it("a version still being built for this system is news, not an error", async () => {
    const { check } = await import("@tauri-apps/plugin-updater");
    vi.mocked(check).mockRejectedValueOnce("None of the fallback platforms `[\"darwin-aarch64\"]` were found in the response `platforms` object");
    await useUpdater.getState().check(true);
    expect(useUpdater.getState()).toMatchObject({ phase: "notready", error: "" });
    // The next check picks it up.
    await useUpdater.getState().check();
    expect(useUpdater.getState().phase).toBe("ready");
  });

  it("a failed check explains itself; a background one stays quiet", async () => {
    const { check } = await import("@tauri-apps/plugin-updater");
    vi.mocked(check).mockRejectedValueOnce("error sending request for url (https://x)");
    await useUpdater.getState().check();
    expect(useUpdater.getState().phase).toBe("idle");
    vi.mocked(check).mockRejectedValueOnce("error sending request for url (https://x)");
    await useUpdater.getState().check(true);
    expect(useUpdater.getState().error).toMatch(/internet connection/);
  });
});
