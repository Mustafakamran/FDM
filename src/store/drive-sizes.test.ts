import { describe, it, expect, vi, beforeEach } from "vitest";
const size = vi.fn();
vi.mock("../lib/tauri/projects", () => ({ localFolderSize: (p: string) => size(p) }));
import { resetDriveSizes, useDriveSizes } from "./drive-sizes";

const tick = () => new Promise((r) => setTimeout(r, 0));
const st = () => useDriveSizes.getState();

describe("drive sizes", () => {
  beforeEach(() => { localStorage.clear(); resetDriveSizes(); size.mockReset(); });

  it("measures two at a time, each folder once", async () => {
    const done: Record<string, (v: { bytes: number }) => void> = {};
    size.mockImplementation((p: string) => new Promise((r) => { done[p] = r; }));
    st().measure(["/a", "/b", "/c"]);
    st().measure(["/a", "/b"]);
    expect(size.mock.calls.map((c) => c[0])).toEqual(["/a", "/b"]);
    done["/a"]({ bytes: 5 });
    await tick();
    expect(st().sizes["/a"]).toBe(5);
    expect(size.mock.calls.map((c) => c[0])).toEqual(["/a", "/b", "/c"]);
    st().measure(["/a"]);
    expect(size).toHaveBeenCalledTimes(3);
  });

  it("what's on screen goes first", async () => {
    const done: Record<string, (v: { bytes: number }) => void> = {};
    size.mockImplementation((p: string) => new Promise((r) => { done[p] = r; }));
    st().measure(["/a", "/b", "/c", "/d"]);
    st().measure(["/d"], { first: true });
    done["/a"]({ bytes: 1 });
    await tick();
    expect(size.mock.calls.map((c) => c[0])).toEqual(["/a", "/b", "/d"]);
  });

  it("a rescan measures again, and an unplugged drive keeps what was known", async () => {
    size.mockResolvedValueOnce({ bytes: 5 }).mockRejectedValueOnce("gone").mockRejectedValueOnce("gone");
    st().measure(["/a"]);
    await tick();
    st().measure(["/a"], { again: true });
    await tick();
    expect(st().sizes["/a"]).toBe(5);
    st().measure(["/x"]);
    await tick();
    expect(st().sizes["/x"]).toBe("err");
    expect(st().pending).toEqual({});
  });
});
