import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor, within } from "@testing-library/react";

const invokeMock = vi.fn();
vi.mock("@tauri-apps/api/core", () => ({ invoke: (...a: unknown[]) => invokeMock(...a) }));
vi.mock("../../store/file-picker", () => ({ pickFolder: vi.fn(), pickOpen: vi.fn(), pickSave: vi.fn() }));

import { ProjectsView } from "./ProjectsView";
import { useProjects, cancelDropboxPolls } from "../../store/projects";
import { useSettings } from "../../store/settings";
import type { NotionProject } from "../../lib/tauri/projects";

const DB_LINK = "https://www.dropbox.com/scl/fo/abc123/xyz?rlkey=k&dl=0";

const mk = (over: Partial<NotionProject>): NotionProject => ({
  id: "p1", name: "Ana & Ben", client: "Aloha Media", rawLinks: [], briefLinks: [],
  accountManagerIds: [], accountManagerNames: [], assigneeIds: [], progress: "Not Downloaded",
  hardDrives: [], sizeGb: null, date: null, url: "https://notion.so/p1", ...over,
});

function seed(projects: NotionProject[], extra: Partial<ReturnType<typeof useProjects.getState>> = {}) {
  const sources: Record<string, string[]> = {};
  for (const p of projects) sources[p.id] = [...p.rawLinks, ...p.briefLinks];
  useProjects.setState({
    projects, sources, ledger: {}, drives: [{ name: "Texas 2TB", path: "/Volumes/Texas 2TB", total: 2e12, free: 1e12 }],
    loading: false, error: null, ...extra,
  });
}

beforeEach(() => {
  invokeMock.mockReset();
  invokeMock.mockImplementation((cmd: string) => {
    switch (cmd) {
      case "list_external_drives":
        return Promise.resolve([{ name: "Texas 2TB", path: "/Volumes/Texas 2TB", total: 2e12, free: 1e12 }]);
      case "dropbox_link_meta":
        return Promise.resolve({ name: "Ana Ben Raw", id: "id:1", sharedFolderId: null, isFolder: true });
      case "dropbox_find_saved":
        return Promise.resolve(null);
      default:
        return Promise.resolve(undefined);
    }
  });
  useSettings.setState({ notionDbId: "fe9df8c79660474bb91ea2b1c0d5a3f4", projectStaging: "/tmp/fdm-staging" });
});
afterEach(() => cancelDropboxPolls());

describe("ProjectsView", () => {
  it("defaults to Not downloaded and offers Add to Dropbox", async () => {
    seed([
      mk({ rawLinks: [DB_LINK], hardDrives: ["Texas 2TB"] }),
      mk({ id: "p2", name: "Cleo & Dan", progress: "success" }),
    ]);
    render(<ProjectsView />);
    expect(screen.getByText("Ana & Ben")).toBeTruthy();
    expect(screen.queryByText("Cleo & Dan")).toBeNull();
    expect(screen.getByText("Dropbox")).toBeTruthy();
    expect(screen.getByText(/→ Texas 2TB/)).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: /Add to Dropbox/ }));
    await waitFor(() => {
      expect(invokeMock).toHaveBeenCalledWith("dropbox_link_meta", { url: DB_LINK });
      expect(invokeMock).toHaveBeenCalledWith("open_in_file_manager", { path: DB_LINK });
    });
    const calls = invokeMock.mock.calls.map((c) => c[0]);
    expect(calls.indexOf("dropbox_link_meta")).toBeLessThan(calls.indexOf("open_in_file_manager"));
  });

  it("shows new files from the account manager with a Download action", () => {
    const second = "https://wetransfer.com/downloads/abc/def";
    const p = mk({ rawLinks: [DB_LINK, second], accountManagerNames: ["Sam Rivera"] });
    seed([p], {
      sources: { p1: [DB_LINK, second] },
      ledger: {
        p1: {
          pageId: "p1", client: p.client, couple: p.name, projectDir: "/tmp/fdm-staging/Aloha Media/Ana & Ben",
          sources: [{ url: DB_LINK, kind: "dropbox", dir: "/tmp/x", status: "done" }], drives: {},
        },
      },
    });
    render(<ProjectsView />);
    expect(screen.getByText(/New files from Sam Rivera/)).toBeTruthy();
    expect(screen.getByRole("button", { name: /^Download/ })).toBeTruthy();
  });

  it("flags a missing download link and offers no action", () => {
    seed([mk({ id: "p3", name: "Eve & Finn" })]);
    render(<ProjectsView />);
    const card = screen.getByText("Eve & Finn").closest("[data-project]") as HTMLElement;
    expect(within(card).getByText("Download link is missing in Notion")).toBeTruthy();
    expect(within(card).queryByRole("button")).toBeNull();
  });

  it("explains how to connect Notion when no database is set", () => {
    useSettings.setState({ notionDbId: "" });
    seed([]);
    render(<ProjectsView />);
    expect(screen.getByText(/Connect Notion/i)).toBeTruthy();
  });
});
