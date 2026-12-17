import { describe, it, expect, vi, beforeEach } from "vitest";

const calls: { cmd: string; args?: unknown }[] = [];
const replies: Record<string, unknown> = {};
vi.mock("@tauri-apps/api/core", () => ({
  invoke: (cmd: string, args?: unknown) => {
    calls.push({ cmd, args });
    const r = replies[cmd];
    return r instanceof Error ? Promise.reject(r) : Promise.resolve(r);
  },
}));

const loadLazyChunks = vi.fn(async () => void calls.push({ cmd: "(load lazy chunks)" }));
vi.mock("../lib/lazy-chunks", () => ({ loadLazyChunks: () => loadLazyChunks() }));

import { useUiUpdate, UI_MANIFEST_URL } from "./ui-update";

const manifest = { build: 200, api: 1, url: "https://x/ui.zip", signature: "sig", notes: "Tweaks" };

beforeEach(() => {
  calls.length = 0;
  for (const k of Object.keys(replies)) delete replies[k];
  useUiUpdate.setState({ phase: "idle", build: 0, notes: [] });
});

describe("instant UI updates", () => {
  it("loads on-demand code before installing (which deletes it), and keeps the update if the app quits before a reload", async () => {
    replies.ui_update_check = manifest;
    replies.ui_update_install = 200;
    await useUiUpdate.getState().check();
    expect(calls.map((c) => c.cmd)).toEqual(["ui_update_check", "(load lazy chunks)", "ui_update_install", "ui_boot_ok"]);
  });

  it("a newer UI installs quietly, then offers a reload", async () => {
    replies.ui_update_check = manifest;
    replies.ui_update_install = 200;
    await useUiUpdate.getState().check();
    expect(calls[0].args).toEqual({ url: UI_MANIFEST_URL });
    expect(useUiUpdate.getState()).toMatchObject({ phase: "ready", build: 200, notes: ["Tweaks"] });
  });

  it("nothing new: stays idle", async () => {
    replies.ui_update_check = null;
    await useUiUpdate.getState().check();
    expect(useUiUpdate.getState().phase).toBe("idle");
    expect(calls.map((c) => c.cmd)).toEqual(["ui_update_check"]);
  });

  it("offline or a bad bundle: stays quiet and keeps the current UI", async () => {
    replies.ui_update_check = manifest;
    replies.ui_update_install = new Error("signature doesn't match");
    await useUiUpdate.getState().check();
    expect(useUiUpdate.getState().phase).toBe("idle");
  });

  it("keeps looking once one is ready - a newer one replaces it and adds its notes", async () => {
    useUiUpdate.setState({ phase: "ready", build: 200, notes: ["Tweaks"] });
    replies.ui_update_check = { ...manifest, build: 300, notes: "Bigger cargo; Level glide" };
    replies.ui_update_install = 300;
    await useUiUpdate.getState().check();
    expect(useUiUpdate.getState()).toMatchObject({ phase: "ready", build: 300, notes: ["Bigger cargo", "Level glide", "Tweaks"] });
  });

  it("a check that finds nothing while one is ready keeps it ready", async () => {
    useUiUpdate.setState({ phase: "ready", build: 200, notes: ["Tweaks"] });
    replies.ui_update_check = null;
    await useUiUpdate.getState().check();
    expect(useUiUpdate.getState()).toMatchObject({ phase: "ready", build: 200, notes: ["Tweaks"] });
  });
});

describe("release notes", () => {
  it("split on new lines or semicolons into short items", async () => {
    const { splitNotes } = await import("./ui-update");
    expect(splitNotes("Bigger cargo;  Level glide\nNew card ")).toEqual(["Bigger cargo", "Level glide", "New card"]);
    expect(splitNotes("")).toEqual([]);
  });
});
