import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor, within } from "@testing-library/react";

vi.mock("@tauri-apps/api/core", () => ({ invoke: () => Promise.resolve(undefined) }));
vi.mock("@tauri-apps/api/event", () => ({ listen: () => Promise.resolve(() => {}) }));
vi.mock("../lib/ingest", () => ({ pickDownloadDest: vi.fn(async () => "/Users/zz/Downloads") }));

import { LinksView } from "./LinksView";
import { useApp } from "../store/app";
import { useTransfers } from "../store/transfers";

const enqueue = vi.fn();
const removeAccount = vi.fn(async () => {});
const selectAccount = vi.fn();

beforeEach(() => {
  enqueue.mockReset();
  removeAccount.mockClear();
  selectAccount.mockClear();
  useTransfers.setState({ enqueue } as never);
  useApp.setState({
    accounts: [
      { id: "drivelink_drums", provider: "drive", label: "Drums" },
      { id: "dropboxlink_x", provider: "dropbox", label: "Client RAW" },
      { id: "drive_main", provider: "drive", label: "Main" },
    ],
    removeAccount, selectAccount,
  } as never);
});

describe("Shared Links", () => {
  it("lists each link like files, grouped by where it lives (not your own accounts)", () => {
    render(<LinksView />);
    const groups = screen.getAllByRole("rowgroup", { name: /links/i });
    expect(groups.map((g) => g.getAttribute("aria-label"))).toEqual(["Google Drive links", "Dropbox links"]);
    const rows = screen.getAllByRole("row", { name: /Drums|Client RAW|Main/ });
    expect(rows.map((r) => r.getAttribute("aria-label"))).toEqual(["Drums", "Client RAW"]);
  });

  it("downloads everything in a link with one button", async () => {
    render(<LinksView />);
    fireEvent.click(screen.getByRole("button", { name: "Download Drums" }));
    await waitFor(() => expect(enqueue).toHaveBeenCalledWith("drivelink_drums", [expect.objectContaining({ path: "", isDir: true, name: "Drums" })], "/Users/zz/Downloads"));
  });

  it("double-click opens a link; selecting one shows it in the details panel", () => {
    render(<LinksView />);
    fireEvent.click(screen.getByRole("row", { name: "Client RAW" }));
    const panel = screen.getByRole("complementary", { name: "Details" });
    expect(within(panel).getByText("Client RAW")).toBeTruthy();
    expect(within(panel).getByText("Dropbox link")).toBeTruthy();
    fireEvent.doubleClick(screen.getByRole("row", { name: "Drums" }));
    expect(selectAccount).toHaveBeenCalledWith("drivelink_drums");
  });

  it("removes one only after confirming", async () => {
    render(<LinksView />);
    fireEvent.click(screen.getByRole("button", { name: "Remove Client RAW" }));
    expect(removeAccount).not.toHaveBeenCalled();
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Remove link" }));
    await waitFor(() => expect(removeAccount).toHaveBeenCalledWith("dropboxlink_x"));
  });
});
