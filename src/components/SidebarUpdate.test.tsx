import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, within } from "@testing-library/react";

vi.mock("@tauri-apps/api/core", () => ({ invoke: () => Promise.resolve() }));
vi.mock("@tauri-apps/plugin-updater", () => ({ check: vi.fn() }));
vi.mock("@tauri-apps/plugin-process", () => ({ relaunch: vi.fn() }));

import { SidebarUpdate } from "./SidebarUpdate";
import { useUpdater } from "../store/updater";
import { useTransfers } from "../store/transfers";

const install = vi.fn(async () => {});
const downloadNow = vi.fn(async () => {});

beforeEach(() => {
  install.mockClear();
  downloadNow.mockClear();
  useUpdater.setState({ phase: "ready", version: "3.2.0", dismissed: false, install, downloadNow } as never);
  useTransfers.setState({ jobs: [], queue: [] } as never);
});

describe("sidebar update", () => {
  it("shows the update as soon as it arrives, with download progress", () => {
    useUpdater.setState({ phase: "downloading", downloaded: 60, total: 100 } as never);
    render(<SidebarUpdate collapsed={false} />);
    expect(screen.getByText(/FDM 3.2.0/)).toBeTruthy();
    expect(screen.getByRole("progressbar").getAttribute("aria-valuenow")).toBe("60");
  });

  it("while transfers run it waits, and Download now starts it anyway", () => {
    useUpdater.setState({ phase: "waiting" } as never);
    render(<SidebarUpdate collapsed={false} />);
    expect(screen.getByText(/after your transfers/i)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Download now" }));
    expect(downloadNow).toHaveBeenCalled();
  });

  it("once downloaded, says it's ready and restarts on request", () => {
    render(<SidebarUpdate collapsed={false} />);
    expect(screen.getByText("Update ready")).toBeTruthy();
    expect(screen.getByText(/FDM 3.2.0/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Restart to update" }));
    expect(install).toHaveBeenCalled();
  });

  it("asks first when transfers are running, since they'll pause and pick up after", () => {
    useTransfers.setState({ jobs: [{ jobId: 1, finished: false, cancelled: false }], queue: [{ id: "q", paused: false }] } as never);
    render(<SidebarUpdate collapsed={false} />);
    fireEvent.click(screen.getByRole("button", { name: "Restart to update" }));
    expect(install).not.toHaveBeenCalled();
    const dlg = screen.getByRole("dialog");
    expect(dlg.textContent).toMatch(/2 transfers/);
    fireEvent.click(within(dlg).getByRole("button", { name: "Restart now" }));
    expect(install).toHaveBeenCalled();
  });

  it("stays until you restart - no way to hide it", () => {
    render(<SidebarUpdate collapsed={false} />);
    expect(screen.queryByRole("button", { name: "Later" })).toBeNull();
  });
});
