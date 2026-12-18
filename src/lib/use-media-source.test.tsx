import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook, waitFor, act } from "@testing-library/react";

const invokeMock = vi.fn();
vi.mock("@tauri-apps/api/core", () => ({ invoke: (...a: unknown[]) => invokeMock(...a) }));

import { useMediaSource } from "./use-media-source";

const target = { path: "Renders/Film.mov", name: "Film.mov", fileId: "id:1", size: 3_600_000_000, ext: "mov", modTime: "" } as never;
const FAST = "http://127.0.0.1:9/s/dbx?u=abc";

beforeEach(() => {
  invokeMock.mockReset();
  invokeMock.mockImplementation((cmd: string) => {
    if (cmd === "stream_base") return Promise.resolve("http://127.0.0.1:9/s");
    if (cmd === "dropbox_fast_stream") return Promise.resolve(FAST);
    if (cmd === "stream_mode") return Promise.resolve("hls");
    return Promise.resolve(null);
  });
  vi.stubGlobal("fetch", vi.fn(() => Promise.resolve(new Response("", { status: 200 }))));
});

describe("useMediaSource - Dropbox's own stream", () => {
  it("a Dropbox video plays Dropbox's ready-made stream", async () => {
    const { result } = renderHook(() => useMediaSource("dropbox_marlin", target));
    await waitFor(() => expect(result.current.fast).toBe(true));
    expect(result.current.hlsUrl).toBe(FAST);
    expect(invokeMock).toHaveBeenCalledWith("dropbox_fast_stream", { accountId: "dropbox_marlin", path: "Renders/Film.mov" });
  });

  it("Play original switches back to the original file", async () => {
    const { result } = renderHook(() => useMediaSource("dropbox_marlin", target));
    await waitFor(() => expect(result.current.fast).toBe(true));
    act(() => result.current.playOriginal());
    await waitFor(() => expect(result.current.fast).toBe(false));
    await waitFor(() => expect(result.current.hlsUrl).toMatch(/\/hls\/master\.m3u8/));
  });

  it("no stream from Dropbox (or a Drive file): the regular player", async () => {
    invokeMock.mockImplementation((cmd: string) =>
      cmd === "stream_base" ? Promise.resolve("http://127.0.0.1:9/s") : cmd === "stream_mode" ? Promise.resolve("hls") : Promise.resolve(null),
    );
    const { result } = renderHook(() => useMediaSource("dropbox_marlin", target));
    await waitFor(() => expect(result.current.hlsUrl).toMatch(/\/hls\/master\.m3u8/));
    expect(result.current.fast).toBe(false);
    const drive = renderHook(() => useMediaSource("drive_x", target));
    await waitFor(() => expect(drive.result.current.hlsUrl).toMatch(/\/hls\/master\.m3u8/));
    expect(invokeMock).not.toHaveBeenCalledWith("dropbox_fast_stream", expect.objectContaining({ accountId: "drive_x" }));
  });
});
