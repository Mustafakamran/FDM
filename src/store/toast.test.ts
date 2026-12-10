import { describe, it, expect, beforeEach, vi } from "vitest";
import { useToasts, announceTransferEnd } from "./toast";
import { useSettings } from "./settings";

beforeEach(() => {
  useToasts.setState({ toasts: [] });
  useSettings.setState({ completionPopups: true } as never);
});

describe("finished-download pop-ups", () => {
  it("show at the top with a title and the file name", () => {
    announceTransferEnd("done", "A001.R3D");
    expect(useToasts.getState().toasts).toEqual([
      expect.objectContaining({ placement: "top", type: "success", title: "Download complete", message: "A001.R3D" }),
    ]);
  });

  it("a failure says why", () => {
    announceTransferEnd("failed", "B002.MOV", "quota exceeded");
    expect(useToasts.getState().toasts[0]).toMatchObject({ placement: "top", type: "error", title: "Download failed", message: "B002.MOV · quota exceeded" });
  });

  it("can be turned off in Settings", () => {
    useSettings.setState({ completionPopups: false } as never);
    announceTransferEnd("done", "A001.R3D");
    expect(useToasts.getState().toasts).toEqual([]);
  });
});

describe("loading toasts", () => {
  it("stay until updated, then become the result and time out", () => {
    vi.useFakeTimers();
    useToasts.setState({ toasts: [] });
    const id = useToasts.getState().push("Deleting a.png…", "loading", 0);
    vi.advanceTimersByTime(10_000);
    expect(useToasts.getState().toasts.find((t) => t.id === id)?.type).toBe("loading");
    useToasts.getState().update(id, "Deleted a.png", "success");
    const t = useToasts.getState().toasts.find((x) => x.id === id);
    expect(t).toMatchObject({ message: "Deleted a.png", type: "success" });
    vi.advanceTimersByTime(4000);
    expect(useToasts.getState().toasts.find((x) => x.id === id)).toBeUndefined();
    vi.useRealTimers();
  });
});
