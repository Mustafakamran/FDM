import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor, fireEvent, within } from "@testing-library/react";

const invokeMock = vi.fn();
vi.mock("@tauri-apps/api/core", () => ({ invoke: (...a: unknown[]) => invokeMock(...a) }));
vi.mock("@tauri-apps/api/event", () => ({ listen: () => Promise.resolve(() => {}) }));

import { Sidebar } from "./Sidebar";
import { useSettings } from "../store/settings";
import { useProjects } from "../store/projects";
import { useApp } from "../store/app";

beforeEach(() => {
  invokeMock.mockReset();
  invokeMock.mockImplementation(() => Promise.resolve(undefined));
});

describe("Sidebar: Projects and Drives", () => {
  it("are hidden until Notion has a database and a token", () => {
    useSettings.setState({ notionDbId: "", notionTokenSet: false });
    render(<Sidebar />);
    expect(screen.queryByRole("button", { name: "Projects" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Drives" })).toBeNull();
  });

  it("show once Notion is connected", () => {
    useSettings.setState({ notionDbId: "db", notionTokenSet: true });
    render(<Sidebar />);
    expect(screen.getByRole("button", { name: "Projects" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Drives" })).toBeTruthy();
  });

  it("has Local reviews, with or without Notion", () => {
    useSettings.setState({ notionDbId: "", notionTokenSet: false });
    render(<Sidebar />);
    fireEvent.click(screen.getByRole("button", { name: /^Local reviews/ }));
    expect(useApp.getState().view).toEqual({ kind: "local-reviews" });
  });

  it("lists connected drives under Drives, like accounts, and opens one on click", () => {
    useSettings.setState({ notionDbId: "db", notionTokenSet: true });
    useProjects.setState({
      drives: [{ name: "alabama 2tb", path: "/Volumes/alabama 2tb", total: 2e12, free: 0.5e12 }],
    });
    render(<Sidebar />);
    const row = screen.getByRole("button", { name: /Alabama 2TB/ });
    expect(row.textContent).toMatch(/of/); // "1.5 TB of 2 TB"
    fireEvent.click(row);
    expect(useApp.getState().view).toMatchObject({ kind: "drives", drivePath: "/Volumes/alabama 2tb" });
  });

  it("recognises a token saved before this flag existed", async () => {
    invokeMock.mockImplementation((cmd: string, a: { key?: string }) =>
      Promise.resolve(cmd === "get_secret" && a.key === "notion_token" ? "secret_x" : undefined));
    useSettings.setState({ notionDbId: "db", notionTokenSet: false });
    render(<Sidebar />);
    await waitFor(() => expect(screen.getByRole("button", { name: "Projects" })).toBeTruthy());
    expect(useSettings.getState().notionTokenSet).toBe(true);
  });

  it("shows the items in the saved order (Home first, Accounts last)", () => {
    useSettings.setState({ notionDbId: "db", notionTokenSet: true, sidebarOrder: ["transfers", "projects", "files"] } as never);
    render(<Sidebar />);
    const names = screen.getAllByRole("button").map((b) => b.getAttribute("aria-label") || b.textContent?.trim() || "");
    const pos = (n: string) => names.findIndex((x) => x.startsWith(n));
    expect(pos("Home")).toBeLessThan(pos("Transfers"));
    expect(pos("Transfers")).toBeLessThan(pos("Projects"));
    expect(pos("Projects")).toBeLessThan(pos("Files"));
    expect(pos("Files")).toBeLessThan(pos("Recent Folders")); // not in the saved list: after the saved ones
    expect(pos("Drives")).toBeLessThan(pos("Accounts"));
  });

  it("adding an account is the last branch of Accounts, and opens into the services", () => {
    render(<Sidebar />);
    const add = screen.getByRole("button", { name: "Add account" });
    const rows = [...add.closest(".acct-list")!.children];
    expect(rows[rows.length - 1].contains(add)).toBe(true);
    expect(add.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(add);
    expect(add.getAttribute("aria-expanded")).toBe("true");
    fireEvent.click(within(screen.getByRole("group", { name: "Add an account from" })).getByRole("button", { name: "Dropbox" }));
    expect(screen.getByRole("dialog")).toBeTruthy();
    expect(add.getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByText("Connect account")).toBeNull();
  });
});
