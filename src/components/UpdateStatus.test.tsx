import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";

vi.mock("@tauri-apps/api/core", () => ({ invoke: () => Promise.resolve() }));
vi.mock("@tauri-apps/plugin-updater", () => ({ check: vi.fn() }));
vi.mock("@tauri-apps/plugin-process", () => ({ relaunch: vi.fn() }));

import { UpdateStatus } from "./UpdateStatus";
import { useUpdater } from "../store/updater";
import { useTransfers } from "../store/transfers";

const MB = 1024 * 1024;
const install = vi.fn(async () => {});
const check = vi.fn(async () => {});

beforeEach(() => {
  install.mockClear();
  check.mockClear();
  useTransfers.setState({ jobs: [], queue: [] } as never);
});

describe("Settings → Software update", () => {
  it("shows the update downloading in the background, with progress", () => {
    useUpdater.setState({ phase: "downloading", version: "3.2.0", downloaded: 24 * MB, total: 48 * MB, install, check } as never);
    render(<UpdateStatus appVersion="3.1.3" />);
    expect(screen.getByText(/Downloading FDM 3.2.0/)).toBeTruthy();
    expect(screen.getByRole("progressbar").getAttribute("aria-valuenow")).toBe("50");
    expect(screen.getByText(/24.00 MB of 48.00 MB/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Check for updates/ })).toBeNull();
  });

  it("once downloaded, offers to restart", () => {
    useUpdater.setState({ phase: "ready", version: "3.2.0", install, check } as never);
    render(<UpdateStatus appVersion="3.1.3" />);
    expect(screen.getByText(/FDM 3.2.0 is ready to install/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Restart to update" }));
    expect(install).toHaveBeenCalled();
  });

  it("otherwise you can check now", () => {
    useUpdater.setState({ phase: "uptodate", version: "", install, check } as never);
    render(<UpdateStatus appVersion="3.1.3" />);
    expect(screen.getByText("FDM is up to date")).toBeTruthy();
    expect(screen.getByText(/Version 3\.1\.3/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Check for updates/ }));
    expect(check).toHaveBeenCalledWith(true);
  });
});
