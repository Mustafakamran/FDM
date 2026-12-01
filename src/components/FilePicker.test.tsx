import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";

const invokeMock = vi.fn();
vi.mock("@tauri-apps/api/core", () => ({ invoke: (...a: unknown[]) => invokeMock(...a) }));

import { FilePickerDialog } from "./FilePicker";

const LISTINGS: Record<string, unknown> = {
  "/Users/me/Downloads": {
    path: "/Users/me/Downloads",
    parent: "/Users/me",
    entries: [
      { name: "Clients", path: "/Users/me/Downloads/Clients", is_dir: true, size: 0, modified: 0, hidden: false },
      { name: "movie.torrent", path: "/Users/me/Downloads/movie.torrent", is_dir: false, size: 2048, modified: 0, hidden: false },
      { name: "notes.txt", path: "/Users/me/Downloads/notes.txt", is_dir: false, size: 10, modified: 0, hidden: false },
    ],
  },
  "/Users/me/Downloads/Clients": { path: "/Users/me/Downloads/Clients", parent: "/Users/me/Downloads", entries: [] },
};

beforeEach(() => {
  localStorage.clear();
  invokeMock.mockReset();
  invokeMock.mockImplementation((cmd: string, args?: { path?: string }) => {
    if (cmd === "local_places")
      return Promise.resolve({ home: "/Users/me", sep: "/", volumes: [], places: [{ id: "downloads", name: "Downloads", path: "/Users/me/Downloads" }] });
    if (cmd === "local_list") return Promise.resolve(LISTINGS[args?.path ?? ""]);
    return Promise.resolve(undefined);
  });
});

describe("FilePickerDialog", () => {
  it("folder mode: double-click opens a folder, confirm returns the open folder", async () => {
    const onDone = vi.fn();
    render(<FilePickerDialog req={{ mode: "folder" }} onDone={onDone} />);
    fireEvent.doubleClick(await screen.findByText("Clients"));
    await screen.findByText("This folder is empty");
    fireEvent.click(screen.getByText("Choose this folder"));
    await waitFor(() => expect(onDone).toHaveBeenCalledWith("/Users/me/Downloads/Clients"));
  });

  it("open mode with an extension filter only picks matching files", async () => {
    const onDone = vi.fn();
    render(<FilePickerDialog req={{ mode: "open", extensions: ["torrent"] }} onDone={onDone} />);
    fireEvent.click(await screen.findByText("notes.txt"));
    expect((screen.getByText("Open") as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByText("movie.torrent"));
    fireEvent.click(screen.getByText("Open"));
    await waitFor(() => expect(onDone).toHaveBeenCalledWith(["/Users/me/Downloads/movie.torrent"]));
  });

  it("save mode returns folder + edited name", async () => {
    const onDone = vi.fn();
    render(<FilePickerDialog req={{ mode: "save", defaultName: "clip.mp4" }} onDone={onDone} />);
    await screen.findByText("Clients");
    fireEvent.change(screen.getByDisplayValue("clip.mp4"), { target: { value: "final.mp4" } });
    fireEvent.click(screen.getByText("Save"));
    await waitFor(() => expect(onDone).toHaveBeenCalledWith({ dir: "/Users/me/Downloads", name: "final.mp4" }));
  });
});
