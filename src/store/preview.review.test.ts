import { describe, it, expect, beforeEach } from "vitest";
import { useApp } from "./app";
import { usePreview } from "./preview";

const t = { path: "Renders/a.mp4", name: "a.mp4", fileId: "x", size: 1, ext: "mp4" };

beforeEach(() => usePreview.setState({ current: null, tab: "details" }));

describe("Review opens the viewer with its Review sidebar", () => {
  it("openReview shows the file in the viewer on the Review tab", () => {
    useApp.getState().openReview("dropbox_a", t);
    expect(usePreview.getState().current?.target.path).toBe("Renders/a.mp4");
    expect(usePreview.getState().tab).toBe("review");
  });
  it("a plain preview opens on Details; stepping files keeps the tab you're on", () => {
    usePreview.getState().open("dropbox_a", t);
    expect(usePreview.getState().tab).toBe("details");
    usePreview.getState().setTab("review");
    usePreview.getState().open("dropbox_a", { ...t, path: "Renders/b.mp4", name: "b.mp4" });
    expect(usePreview.getState().tab).toBe("review");
  });
});
