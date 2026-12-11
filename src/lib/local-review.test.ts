import { beforeEach, describe, expect, it, vi } from "vitest";

const invoke = vi.fn();
vi.mock("@tauri-apps/api/core", () => ({ invoke: (...a: unknown[]) => invoke(...a) }));

import { LOCAL_ACCOUNT, isLocalReviewable, localDir, openLocalFile } from "./local-review";
import { usePreview } from "../store/preview";
import { sourceParams } from "./review";

beforeEach(() => {
  invoke.mockReset();
  usePreview.setState({ current: null });
});

describe("local review", () => {
  it("opens a picked render in the viewer on the Review tab", async () => {
    invoke.mockResolvedValue({ size: 1_820_000_000, modified: 1_765_500_000 });
    await openLocalFile("/Users/zz/Renders/Lori & Teven HLF v2.mov");
    expect(invoke).toHaveBeenCalledWith("allow_local_media", { path: "/Users/zz/Renders/Lori & Teven HLF v2.mov" });
    const cur = usePreview.getState().current!;
    expect(cur.accountId).toBe(LOCAL_ACCOUNT);
    expect(cur.target).toMatchObject({ name: "Lori & Teven HLF v2.mov", size: 1_820_000_000, ext: "mov", path: "/Users/zz/Renders/Lori & Teven HLF v2.mov" });
    expect(cur.target.modTime).toBe(new Date(1_765_500_000 * 1000).toISOString());
    expect(usePreview.getState().tab).toBe("review");
  });

  it("asks the media server for the exact local file", () => {
    const q = sourceParams(LOCAL_ACCOUNT, { path: "C:\\Renders\\cut: v2.mp4", name: "cut: v2.mp4", fileId: "", size: 10, ext: "mp4" });
    const local = /local=([^&]+)/.exec(q)![1];
    const b64 = local.replace(/-/g, "+").replace(/_/g, "/");
    expect(new TextDecoder().decode(Uint8Array.from(atob(b64 + "=".repeat((4 - (b64.length % 4)) % 4)), (c) => c.charCodeAt(0)))).toBe("C:\\Renders\\cut: v2.mp4");
  });

  it("knows which files can be reviewed, and their folder", () => {
    expect(isLocalReviewable("/a/b/Final.mov")).toBe(true);
    expect(isLocalReviewable("/a/b/notes.pdf")).toBe(true);
    expect(isLocalReviewable("/a/b/project.drp")).toBe(true);
    expect(isLocalReviewable("/a/b/archive.zip")).toBe(true);
    expect(isLocalReviewable("/a/b/notes.indd")).toBe(false);
    expect(localDir("/Users/zz/Renders/a.mov")).toBe("/Users/zz/Renders");
    expect(localDir("C:\\Renders\\a.mov")).toBe("C:\\Renders");
  });
});
