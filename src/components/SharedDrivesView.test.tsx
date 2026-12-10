import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, within } from "@testing-library/react";

vi.mock("@tauri-apps/api/core", () => ({ invoke: () => Promise.resolve([]) }));
vi.mock("@tauri-apps/api/event", () => ({ listen: () => Promise.resolve(() => {}) }));

import { SharedDrivesView } from "./SharedDrivesView";
import { useApp } from "../store/app";
import { useSharedDrives } from "../store/shared-drives";
import { useDriveTabs } from "../store/drive-tabs";

const open = vi.fn();
const refresh = vi.fn(async () => {});

beforeEach(() => {
  open.mockClear();
  useApp.setState({
    accounts: [
      { id: "drive_photo", provider: "drive", label: "Photographybyrafay" },
      { id: "drive_films", provider: "drive", label: "Filmsbyrafay" },
      { id: "drivelink_x", provider: "drive", label: "A link" },
    ],
  } as never);
  useSharedDrives.setState({
    byAccount: {
      drive_photo: { list: [{ id: "t1", name: "Alyssa + Rony" }, { id: "t2", name: "GoodLife Editors" }], at: 1 },
      drive_films: { list: [{ id: "t3", name: "Aloha Media x Rafay" }], at: 1 },
    },
    loading: {},
    refresh,
  } as never);
  useDriveTabs.setState({ open } as never);
});

describe("Shared Drives", () => {
  it("lists Shared Drives like files, grouped under the account that reaches them", () => {
    render(<SharedDrivesView />);
    const groups = screen.getAllByRole("rowgroup");
    expect(groups.map((g) => g.getAttribute("aria-label"))).toEqual(["Photographybyrafay", "Filmsbyrafay"]);
    expect(within(groups[0]).getAllByRole("row").map((r) => r.getAttribute("aria-label"))).toEqual(["Alyssa + Rony", "GoodLife Editors"]);
  });

  it("double-click opens a Shared Drive; each group can be refreshed", () => {
    render(<SharedDrivesView />);
    fireEvent.doubleClick(screen.getByRole("row", { name: "Aloha Media x Rafay" }));
    expect(open).toHaveBeenCalledWith(expect.objectContaining({ id: "drive_films" }), { id: "t3", name: "Aloha Media x Rafay" });
    refresh.mockClear();
    fireEvent.click(screen.getByRole("button", { name: "Refresh Filmsbyrafay" }));
    expect(refresh).toHaveBeenCalledWith("drive_films");
  });

  it("the filter narrows across all accounts", () => {
    render(<SharedDrivesView />);
    fireEvent.change(screen.getByRole("searchbox", { name: "Filter" }), { target: { value: "aloha" } });
    expect(screen.queryByRole("row", { name: "Alyssa + Rony" })).toBeNull();
    expect(screen.getByRole("row", { name: "Aloha Media x Rafay" })).toBeTruthy();
  });
});
