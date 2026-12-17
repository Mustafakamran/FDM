import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
vi.mock("@tauri-apps/api/core", () => ({ invoke: () => Promise.resolve() }));
import { ReviewPanel } from "./ReviewPanel";
import { fileKey, useReview } from "../store/review";
import { useReviewDraft } from "../store/review-draft";

const target = { path: "v.mov", name: "v.mov", fileId: "", size: 1, ext: "mov" };
const show = () => render(<ReviewPanel accountId="a" target={target} videoRef={{ current: null }} curTime={7} isVideoFile />);
const list = () => useReview.getState().byFile[fileKey("a", "v.mov")]?.comments ?? [];

beforeEach(() => {
  localStorage.clear();
  useReviewDraft.getState().reset();
  useReview.setState({ byFile: {} });
});

describe("Review panel", () => {
  it("edits a comment in place; Cancel leaves it alone", () => {
    useReview.getState().addComment("a", "v.mov", 5, "Colr");
    show();
    fireEvent.click(screen.getByRole("button", { name: "Edit comment" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Edit note" }), { target: { value: "x" } });
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(list()[0].text).toBe("Colr");
    fireEvent.click(screen.getByRole("button", { name: "Edit comment" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Edit note" }), { target: { value: "Color" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(list()[0].text).toBe("Color");
  });

  it("attaches what was drawn to the note, at the frame it was drawn on", () => {
    useReviewDraft.getState().addShape({ kind: "rect", color: "#f00", points: [[0, 0], [1, 1]] }, 3);
    show();
    fireEvent.change(screen.getByRole("textbox", { name: "Review note" }), { target: { value: "Blur this" } });
    fireEvent.click(screen.getByRole("button", { name: "Add comment" }));
    expect(list()[0]).toMatchObject({ time: 3, text: "Blur this", shapes: [{ kind: "rect" }] });
    expect(useReviewDraft.getState().shapes).toEqual([]);
  });

  it("Enter adds the note; Shift+Enter doesn't", () => {
    show();
    const box = screen.getByRole("textbox", { name: "Review note" });
    fireEvent.change(box, { target: { value: "Trim" } });
    fireEvent.keyDown(box, { key: "Enter", shiftKey: true });
    expect(list()).toHaveLength(0);
    fireEvent.keyDown(box, { key: "Enter" });
    expect(list()[0].text).toBe("Trim");
  });
});
