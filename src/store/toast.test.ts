import { describe, it, expect, beforeEach } from "vitest";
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
