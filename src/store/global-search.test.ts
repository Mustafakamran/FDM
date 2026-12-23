import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const { invoke } = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke }));

import { LIVE_AFTER_MS, useGlobalSearch, withLive, type GlobalHit } from "./global-search";
import { useApp } from "./app";

const hit = (Name: string, more: Partial<GlobalHit> = {}): GlobalHit => ({ Name, Path: Name, ID: Name, Size: 1, IsDir: false, ModTime: "", MimeType: "", AccountId: "drive_a", Provider: "drive", ...more }) as GlobalHit;
const names = () => useGlobalSearch.getState().results.map((h) => h.Name);
let found: { hits: GlobalHit[]; total: number; complete: boolean };
let live: () => Promise<GlobalHit[]>;
const asked = (cmd: string) => invoke.mock.calls.filter((c) => c[0] === cmd);

beforeEach(() => {
  vi.useFakeTimers();
  useGlobalSearch.getState().invalidateCache();
  useGlobalSearch.getState().run("");
  useApp.setState({ accounts: [] });
  found = { hits: [hit("Vada.mp4")], total: 1, complete: true };
  live = () => Promise.resolve([]);
  invoke.mockReset();
  invoke.mockImplementation((cmd: string) => (cmd === "catalog_search" ? Promise.resolve(found) : cmd === "search_all_accounts" ? live() : Promise.resolve(null)));
});
afterEach(() => vi.useRealTimers());

describe("searching all drives", () => {
  it("answers from the list right away, and asks the drives only once typing pauses", async () => {
    const { run } = useGlobalSearch.getState();
    run("v");
    run("va");
    await vi.advanceTimersByTimeAsync(0);
    expect(names()).toEqual(["Vada.mp4"]);
    expect(useGlobalSearch.getState().loading).toBe(false);
    expect(asked("search_all_accounts")).toHaveLength(0);
    live = () => Promise.resolve([hit("Vada.mp4"), hit("Vada new.mp4")]);
    await vi.advanceTimersByTimeAsync(LIVE_AFTER_MS);
    expect(asked("search_all_accounts")).toEqual([["search_all_accounts", { query: "va" }]]);
    expect(names()).toEqual(["Vada.mp4", "Vada new.mp4"]);
  });

  it("keeps what's on screen until the next answer is there", async () => {
    const { run } = useGlobalSearch.getState();
    run("v");
    await vi.advanceTimersByTimeAsync(0);
    run("va");
    expect(names()).toEqual(["Vada.mp4"]);
    expect(useGlobalSearch.getState().answered).toBe("v");
  });

  it("says it's still looking while a drive hasn't been read yet", async () => {
    found = { hits: [], total: 0, complete: false };
    useGlobalSearch.getState().run("corin");
    await vi.advanceTimersByTimeAsync(0);
    expect(useGlobalSearch.getState().loading).toBe(true);
    live = () => Promise.reject(new Error("offline"));
    await vi.advanceTimersByTimeAsync(LIVE_AFTER_MS);
    expect(useGlobalSearch.getState()).toMatchObject({ loading: false, error: "Error: offline" });
  });

  it("doesn't mind the drives not answering when the list has everything", async () => {
    found = { hits: [], total: 0, complete: true };
    live = () => Promise.reject(new Error("offline"));
    useGlobalSearch.getState().run("corin");
    await vi.advanceTimersByTimeAsync(LIVE_AFTER_MS);
    expect(useGlobalSearch.getState()).toMatchObject({ loading: false, error: undefined, answered: "corin" });
  });

  it("adds nothing when there are more matches than are listed", async () => {
    found = { hits: [hit("a1")], total: 900, complete: true };
    live = () => Promise.resolve([hit("a2")]);
    useGlobalSearch.getState().run("a");
    await vi.advanceTimersByTimeAsync(LIVE_AFTER_MS);
    expect(names()).toEqual(["a1"]);
    expect(useGlobalSearch.getState().total).toBe(900);
  });

  it("shows a new file in an open search when the list changes", async () => {
    useGlobalSearch.getState().run("vada");
    await vi.advanceTimersByTimeAsync(0);
    found = { hits: [hit("Vada.mp4"), hit("Vada 2.mp4")], total: 2, complete: true };
    useGlobalSearch.getState().refresh();
    await vi.advanceTimersByTimeAsync(0);
    expect(names()).toEqual(["Vada.mp4", "Vada 2.mp4"]);
  });

  it("puts My Drive files under the My Drive that's open in FDM, and looks there through its login", async () => {
    useApp.setState({ accounts: [{ id: "mydrive_a", provider: "drive", label: "A" }] });
    found = { hits: [hit("x", { MyDrive: true }), hit("y", { MyDrive: true, AccountId: "drive_b" })], total: 2, complete: true };
    useGlobalSearch.getState().run("x", { accounts: ["mydrive_a"] });
    await vi.advanceTimersByTimeAsync(0);
    expect(asked("catalog_search")[0][1]).toMatchObject({ accounts: ["drive_a"] });
    expect(useGlobalSearch.getState().results.map((h) => [h.AccountId, !!h.MyDrive])).toEqual([["mydrive_a", false], ["drive_b", true]]);
  });
});

it("knows a file the drives found again by its ID, or by its place on Dropbox", () => {
  const known = [hit("a", { ID: "1\tshortcut" }), hit("B.mp4", { AccountId: "dropbox_a", ID: "", Path: "X/B.mp4" })];
  const got = withLive(known, [hit("a", { ID: "1", AccountId: "teamdrive_x" }), hit("b.mp4", { AccountId: "dropbox_a", ID: "id:9", Path: "x/b.mp4" }), hit("c", { ID: "3" })]);
  expect(got.map((h) => h.Name)).toEqual(["a", "B.mp4", "c"]);
});
