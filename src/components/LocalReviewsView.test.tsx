import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";

const invoke = vi.fn();
vi.mock("@tauri-apps/api/core", () => ({ invoke: (...a: unknown[]) => invoke(...a) }));
vi.mock("@tauri-apps/api/event", () => ({ listen: () => Promise.resolve(() => {}) }));
const pickOpen = vi.fn();
vi.mock("../store/file-picker", () => ({ pickOpen: (...a: unknown[]) => pickOpen(...a) }));

import { LocalReviewsView } from "./LocalReviewsView";
import { useLocalReviews } from "../store/local-reviews";
import { useReview } from "../store/review";
import { usePreview } from "../store/preview";

let disk: Record<string, Record<string, number>>;

beforeEach(() => {
  localStorage.clear();
  usePreview.setState({ current: null });
  disk = { "/R": { "here.mov": 10 }, "/New": { "gone.mov": 20 } };
  pickOpen.mockReset();
  invoke.mockReset();
  invoke.mockImplementation(async (cmd: string, a: { path: string }) => {
    if (cmd === "local_places") return { home: "/Users/zz", places: [], volumes: [], sep: "/" };
    const i = (a?.path ?? "").lastIndexOf("/");
    if (cmd === "local_list") {
      const files = disk[a.path];
      if (!files) throw "No such file or directory (os error 2)";
      return { path: a.path, parent: null, entries: Object.entries(files).map(([name, size]) => ({ name, path: `${a.path}/${name}`, is_dir: false, size, modified: 5000, hidden: false })) };
    }
    if (cmd === "allow_local_media") {
      const size = disk[a.path.slice(0, i)]?.[a.path.slice(i + 1)];
      if (size == null) throw "That file doesn't exist any more.";
      return { size, modified: 5 };
    }
  });
  useLocalReviews.setState({
    files: {
      "/R/here.mov": { path: "/R/here.mov", name: "here.mov", size: 10, modified: 1, openedAt: 2 },
      "/Old/gone.mov": { path: "/Old/gone.mov", name: "gone.mov", size: 20, modified: 1, openedAt: 1 },
    },
  });
  useReview.setState({ byFile: { "local|/Old/gone.mov": { status: "in_progress", comments: [{ id: "1", time: 65, text: "Trim the intro", createdAt: 1 }] } } });
});

describe("Local reviews screen", () => {
  it("shows missing footage with its file name and full path", async () => {
    render(<LocalReviewsView />);
    const missing = await screen.findByRole("region", { name: "Missing footage" });
    expect(within(missing).getByText("gone.mov")).toBeTruthy();
    expect(within(missing).getByText("/Old/gone.mov")).toBeTruthy();
    expect(within(missing).queryByText("here.mov")).toBeNull();
    expect(within(screen.getByRole("table", { name: "Local reviews" })).getByText("here.mov")).toBeTruthy();
  });

  it("relinks a missing file and brings its notes along", async () => {
    pickOpen.mockResolvedValue(["/New/gone.mov"]);
    render(<LocalReviewsView />);
    fireEvent.click(await screen.findByRole("button", { name: "Relink gone.mov" }));
    await waitFor(() => expect(screen.queryByRole("region", { name: "Missing footage" })).toBeNull());
    expect(useReview.getState().byFile["local|/New/gone.mov"].comments[0].text).toBe("Trim the intro");
    expect(within(screen.getByRole("table", { name: "Local reviews" })).getByText("gone.mov")).toBeTruthy();
  });

  it("lets you read the notes of a missing file", async () => {
    render(<LocalReviewsView />);
    fireEvent.click(await screen.findByRole("button", { name: "Show notes for gone.mov" }));
    expect(screen.getByText("Trim the intro")).toBeTruthy();
    expect(screen.getByText("1:05")).toBeTruthy();
  });

  it("opens a file that's there in the reviewer", async () => {
    render(<LocalReviewsView />);
    fireEvent.click(await screen.findByRole("button", { name: "Review here.mov" }));
    await waitFor(() => expect(usePreview.getState().current?.target.path).toBe("/R/here.mov"));
    expect(usePreview.getState().tab).toBe("review");
  });

  it("asks before removing a file with notes, and leaves the footage alone", async () => {
    render(<LocalReviewsView />);
    fireEvent.click(await screen.findByRole("button", { name: "Remove gone.mov" }));
    expect(useLocalReviews.getState().files["/Old/gone.mov"]).toBeTruthy();
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Remove" }));
    expect(useLocalReviews.getState().files["/Old/gone.mov"]).toBeUndefined();
    expect(screen.queryByText("gone.mov")).toBeNull();
  });

  it("invites you to open a file when there's nothing yet", () => {
    useLocalReviews.setState({ files: {} });
    useReview.setState({ byFile: {} });
    render(<LocalReviewsView />);
    expect(screen.getByText("Nothing reviewed yet")).toBeTruthy();
  });
});
