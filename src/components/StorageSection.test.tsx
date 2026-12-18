import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";

const invokeMock = vi.fn();
vi.mock("@tauri-apps/api/core", () => ({ invoke: (...a: unknown[]) => invokeMock(...a) }));
vi.mock("@tauri-apps/api/event", () => ({ listen: () => Promise.resolve(() => {}) }));

import { StorageSection } from "./StorageSection";
import { useApp } from "../store/app";
import { useSettings } from "../store/settings";
import { PROJECTS_CACHE_KEY } from "../store/projects";
import type { Account } from "../lib/tauri/commands";

const KEEP = ["reviews_v1", "local_reviews_v1", "projects_ledger_v1", "app_settings_v1", "download_queue_v1"];
let disk: { video: number; indexes: number };

beforeEach(() => {
  localStorage.clear();
  disk = { video: 5 * 1024 * 1024, indexes: 2 * 1024 * 1024 };
  invokeMock.mockReset();
  invokeMock.mockImplementation(async (cmd: string) => {
    if (cmd === "storage_sizes") return { ...disk };
    if (cmd === "storage_clear_video") disk.video = 0;
    if (cmd === "storage_clear_indexes") disk.indexes = 0;
    if (cmd === "notion_list_projects") return [];
    return undefined;
  });
  useApp.setState({ accounts: [{ id: "a1" } as Account] });
  useSettings.setState({ notionDbId: "db1" });
  for (const k of KEEP) localStorage.setItem(k, JSON.stringify({ kept: k }));
  localStorage.setItem(PROJECTS_CACHE_KEY, JSON.stringify({ dbId: "db1", projects: [], success: [], hidden: [], comments: {}, pad: "x".repeat(4000) }));
});

const size = (id: string) => screen.getByTestId(`size-${id}`).textContent;

describe("Settings > Storage", () => {
  it("shows what each cache takes, and clears just the one asked for", async () => {
    render(<StorageSection />);
    await waitFor(() => expect(size("video")).toBe("5.00 MB"));
    fireEvent.click(screen.getByRole("button", { name: "Clear Video previews" }));
    await waitFor(() => expect(size("video")).toBe("0 B"));
    expect(size("indexes")).toBe("2.00 MB");
    expect(invokeMock).not.toHaveBeenCalledWith("storage_clear_indexes");
    expect((screen.getByRole("button", { name: "Clear Video previews" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("Clear all clears every cache, reads Notion again, and leaves reviews, settings and history alone", async () => {
    render(<StorageSection />);
    await waitFor(() => expect(size("indexes")).toBe("2.00 MB"));
    fireEvent.click(screen.getByRole("button", { name: "Clear all" }));
    await waitFor(() => expect(size("indexes")).toBe("0 B"));
    expect(invokeMock).toHaveBeenCalledWith("index_remove", { accountId: "a1" });
    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith("notion_list_projects", { databaseId: "db1", scope: "active" }));
    for (const k of KEEP) expect(JSON.parse(localStorage.getItem(k)!)).toEqual({ kept: k });
  });
});
