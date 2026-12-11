import { describe, it, expect, vi } from "vitest";

const handlers: Record<string, (ev: { payload: unknown }) => unknown> = {};
vi.mock("@tauri-apps/api/event", () => ({
  listen: (name: string, cb: (ev: { payload: unknown }) => unknown) => {
    handlers[name] = cb;
    return Promise.resolve(() => {});
  },
}));
const calls: { cmd: string; args: unknown }[] = [];
vi.mock("@tauri-apps/api/core", () => ({
  invoke: (cmd: string, args: unknown) => {
    calls.push({ cmd, args });
    if (cmd === "index_infos") return Promise.resolve({ "Clients/00-ASSETS": { size: 133_350_000, files: 19, folders: 1 } });
    if (cmd === "index_slice") return Promise.resolve(null);
    return Promise.resolve(undefined);
  },
}));

import { useIndex } from "./index-store";
import { useToasts } from "./toast";
import { formatBytes } from "../lib/format";

describe("a folder finishes indexing", () => {
  it("fetches that folder's facts at once and posts one notification with its numbers", async () => {
    await useIndex.getState().indexFolder({ id: "drive_a" } as never, "Clients/00-ASSETS");
    await handlers["index-progress"]({ payload: { accountId: "drive_a", done: 1, total: 1, files: 19, bytes: 133_350_000, dateMin: "", dateMax: "" } });
    await handlers["index-ready"]({ payload: { accountId: "drive_a" } });
    await new Promise((r) => setTimeout(r, 0));

    expect(calls.some((c) => c.cmd === "index_infos" && JSON.stringify(c.args).includes("Clients/00-ASSETS"))).toBe(true);
    expect(useIndex.getState().infos["drive_a"]?.["Clients/00-ASSETS"]).toMatchObject({ files: 19 });

    const toasts = useToasts.getState().toasts;
    expect(toasts).toHaveLength(1);
    expect(toasts[0]).toMatchObject({ title: "00-ASSETS", type: "success" });
    expect(String(toasts[0].message)).toBe(`Indexed · 1 folder · 19 files · ${formatBytes(133_350_000)}`);
  });
});
