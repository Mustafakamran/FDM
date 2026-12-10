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
  it("shows each link as a folder card (not your own accounts)", () => {
    render(<LinksView />);
    const cards = screen.getAllByRole("article");
    expect(cards.map((c) => within(c).getByRole("heading").textContent)).toEqual(["Drums", "Client RAW"]);
    expect(within(cards[1]).getByText("Dropbox link")).toBeTruthy();
  });

  it("downloads everything in a link with one button", async () => {
    render(<LinksView />);
    fireEvent.click(within(screen.getAllByRole("article")[0]).getByRole("button", { name: "Download Drums" }));
    await waitFor(() => expect(enqueue).toHaveBeenCalledWith("drivelink_drums", [expect.objectContaining({ path: "", isDir: true, name: "Drums" })], "/Users/zz/Downloads"));
  });

  it("opens a link, and removes one only after confirming (once its card has dissolved)", async () => {
    render(<LinksView />);
    fireEvent.click(within(screen.getAllByRole("article")[0]).getByRole("button", { name: "Open Drums" }));
    expect(selectAccount).toHaveBeenCalledWith("drivelink_drums");
    fireEvent.click(within(screen.getAllByRole("article")[1]).getByRole("button", { name: "Remove Client RAW" }));
    expect(removeAccount).not.toHaveBeenCalled();
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Remove link" }));
    await waitFor(() => expect(removeAccount).toHaveBeenCalledWith("dropboxlink_x"), { timeout: 2000 });
  });
});
