import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, within } from "@testing-library/react";

vi.mock("@tauri-apps/api/core", () => ({ invoke: () => Promise.resolve([]) }));
vi.mock("@tauri-apps/api/event", () => ({ listen: () => Promise.resolve(() => {}) }));

const GB = 1024 ** 3;
const photo = { id: "drive_photo", provider: "drive", label: "Photographybyrafay" };
const films = { id: "drivelink_films", provider: "drive", label: "Films link" };
const folder = (Path: string) => ({ Path, Name: Path, IsDir: true, Size: -1, ModTime: "2026-12-01T00:00:00Z" });
vi.mock("../lib/use-new-folders", () => ({
  useNewFolders: () => ({
    groups: [
      { account: photo, folders: [folder("GonzalezWedding'26"), folder("RAFAY")] },
      { account: films, folders: [folder("11 Krawietz")] },
    ],
    sizeOf: (_a: string, p: string) => (p === "RAFAY" ? 34 * GB : 244 * GB),
    seenAtOf: () => Date.UTC(2026, 11, 10, 14, 40),
    markAllRead: vi.fn(),
    acknowledgeAll: vi.fn(),
  }),
}));

import { NewFoldersView } from "./NewFoldersView";
import { useApp } from "../store/app";
import { useVisited } from "../store/visited";
import { useNewFoldersBaseline } from "../store/new-folders";

beforeEach(() => {
  useApp.setState({ view: { kind: "new-folders" } } as never);
  useVisited.setState({ byAccount: { drive_photo: ["RAFAY"] } } as never);
});

describe("Recent Folders", () => {
  it("lists folders like Files, under each drive, your drives and shared ones apart", () => {
    render(<NewFoldersView />);
    expect(screen.getByText("Your drives")).toBeTruthy();
    expect(screen.getByText("Shared with me")).toBeTruthy();
    const photoGroup = screen.getByRole("rowgroup", { name: "Photographybyrafay" });
    expect(within(photoGroup).getAllByRole("row").map((r) => r.getAttribute("aria-label"))).toEqual(["GonzalezWedding'26", "RAFAY"]);
    expect(within(photoGroup).getByText("1 new")).toBeTruthy();
    expect(within(screen.getByRole("row", { name: "RAFAY" })).getByText("34.00 GB")).toBeTruthy();
  });

  it("marks folders you haven't opened as new", () => {
    render(<NewFoldersView />);
    expect(within(screen.getByRole("row", { name: "GonzalezWedding'26" })).getByLabelText("New")).toBeTruthy();
    expect(within(screen.getByRole("row", { name: "RAFAY" })).queryByLabelText("New")).toBeNull();
  });

  it("double-click opens the folder; Remove takes it off the list", () => {
    const acknowledge = vi.spyOn(useNewFoldersBaseline.getState(), "acknowledge");
    render(<NewFoldersView />);
    fireEvent.doubleClick(screen.getByRole("row", { name: "RAFAY" }));
    expect(useApp.getState().view).toMatchObject({ kind: "browse", accountId: "drive_photo", path: "RAFAY" });
    fireEvent.click(screen.getByRole("button", { name: "Remove 11 Krawietz" }));
    expect(acknowledge).toHaveBeenCalledWith("drivelink_films", ["11 Krawietz"]);
  });
});
