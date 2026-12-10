import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, within } from "@testing-library/react";

vi.mock("@tauri-apps/api/core", () => ({ invoke: () => Promise.resolve([]) }));
vi.mock("@tauri-apps/api/event", () => ({ listen: () => Promise.resolve(() => {}) }));

import { DownloadHistoryView, historySummary } from "./DownloadHistoryView";
import { useHistory, type HistoryEntry } from "../store/history";
import { useApp } from "../store/app";

const GB = 1024 ** 3;
const now = Date.now();
const e = (id: string, name: string, size: number, status: HistoryEntry["status"], agoH: number, extra: Partial<HistoryEntry> = {}) =>
  ({ id, jobId: 1, name, accountId: "drive_a", dest: "/Volumes/Footage", size, status, at: now - agoH * 3600_000, ...extra }) as HistoryEntry;

beforeEach(() => {
  useHistory.setState({
    items: [
      e("1", "A001.R3D", 48 * GB, "success", 1, { avgSpeed: 100 * 1024 ** 2, durationMs: 480_000 }),
      e("2", "Toast.BRAW", 26 * GB, "success", 30, { avgSpeed: 50 * 1024 ** 2 }),
      e("3", "MEGA folder", 450 * GB, "failed", 2, { error: "Server error" }),
    ],
  } as never);
  useApp.setState({ view: { kind: "download-history" } } as never);
});

describe("Download history screen", () => {
  it("lists past downloads, newest first, with size and status", () => {
    render(<DownloadHistoryView />);
    const rows = within(screen.getByRole("table", { name: "Downloads" })).getAllByRole("row").slice(1);
    expect(rows.map((r) => r.textContent)).toEqual([expect.stringMatching(/A001\.R3D/), expect.stringMatching(/MEGA folder/), expect.stringMatching(/Toast\.BRAW/)]);
    expect(rows[1].textContent).toMatch(/Failed/);
  });

  it("filters by name and by status", () => {
    render(<DownloadHistoryView />);
    const table = () => screen.getByRole("table", { name: "Downloads" });
    fireEvent.change(screen.getByRole("searchbox", { name: "Search downloads" }), { target: { value: "toast" } });
    expect(within(table()).queryByText("A001.R3D")).toBeNull();
    expect(within(table()).getByText("Toast.BRAW")).toBeTruthy();
    fireEvent.change(screen.getByRole("searchbox", { name: "Search downloads" }), { target: { value: "" } });
    fireEvent.click(screen.getByRole("button", { name: "Failed" }));
    expect(within(table()).getAllByRole("row").slice(1)).toHaveLength(1);
  });

  it("clears the history only after confirming", () => {
    render(<DownloadHistoryView />);
    fireEvent.click(screen.getByRole("button", { name: "Clear history" }));
    expect(useHistory.getState().items).toHaveLength(3);
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Clear" }));
    expect(useHistory.getState().items).toHaveLength(0);
  });

  it("Back goes home", () => {
    render(<DownloadHistoryView />);
    fireEvent.click(screen.getByRole("button", { name: "Back to Home" }));
    expect(useApp.getState().view.kind).toBe("home");
  });
});

describe("historySummary", () => {
  it("totals what finished in the range, its average speed and the busiest day", () => {
    const items = useHistory.getState().items;
    const s = historySummary(items, now - 7 * 86_400_000);
    expect(s.bytes).toBe(74 * GB);
    expect(s.files).toBe(2);
    expect(s.failed).toBe(1);
    expect(s.avgSpeed).toBe(75 * 1024 ** 2);
    expect(s.busiest?.bytes).toBe(48 * GB);
  });
});
