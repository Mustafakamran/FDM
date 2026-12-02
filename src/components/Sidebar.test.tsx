import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";

const invokeMock = vi.fn();
vi.mock("@tauri-apps/api/core", () => ({ invoke: (...a: unknown[]) => invokeMock(...a) }));
vi.mock("@tauri-apps/api/event", () => ({ listen: () => Promise.resolve(() => {}) }));

import { Sidebar } from "./Sidebar";
import { useSettings } from "../store/settings";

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

  it("recognises a token saved before this flag existed", async () => {
    invokeMock.mockImplementation((cmd: string, a: { key?: string }) =>
      Promise.resolve(cmd === "get_secret" && a.key === "notion_token" ? "secret_x" : undefined));
    useSettings.setState({ notionDbId: "db", notionTokenSet: false });
    render(<Sidebar />);
    await waitFor(() => expect(screen.getByRole("button", { name: "Projects" })).toBeTruthy());
    expect(useSettings.getState().notionTokenSet).toBe(true);
  });
});
