import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor, within, act } from "@testing-library/react";

const invokeMock = vi.fn();
vi.mock("@tauri-apps/api/core", () => ({ invoke: (...a: unknown[]) => invokeMock(...a) }));
const evt = vi.hoisted(() => ({ handler: null as null | ((e: { payload: unknown }) => void) }));
vi.mock("@tauri-apps/api/event", () => ({
  listen: (n: string, h: (e: { payload: unknown }) => void) => {
    if (n === "project-copy-progress") evt.handler = h;
    return Promise.resolve(() => {});
  },
}));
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

  const dlEntry = (p: NotionProject, over: Record<string, unknown> = {}) => ({
    pageId: p.id, client: p.client, couple: p.name, projectDir: "/tmp/fdm-staging/Aloha Media/Ana & Ben",
    sources: [{ url: DB_LINK, kind: "dropbox" as const, dir: "/tmp/x", status: "done" as const }], drives: {}, ...over,
  });

  it("a source added to the store later makes the New files row appear", () => {
    const p = mk({ rawLinks: [DB_LINK], accountManagerNames: ["Sam Rivera"] });
    seed([p], { ledger: { p1: dlEntry(p) } });
    render(<ProjectsView />);
    expect(screen.queryByText(/New files from/)).toBeNull();
    act(() => {
      useProjects.setState({ sources: { p1: [DB_LINK, "https://wetransfer.com/downloads/abc/def"] } });
    });
    expect(screen.getByText(/New files from Sam Rivera/)).toBeTruthy();
  });

  it("downloaded (not yet copied) projects stay in the default filter with their Copy action", () => {
    const p = mk({ rawLinks: [DB_LINK], hardDrives: ["Texas 2TB"] });
    seed([p], { ledger: { p1: dlEntry(p) } });
    render(<ProjectsView />);
    expect(screen.getByRole("button", { name: /Copy to Texas 2TB/ })).toBeTruthy();
  });

  it("twin target drives: Choose drive opens the picker", () => {
    const p = mk({ rawLinks: [DB_LINK], hardDrives: ["Texas 2TB", "Texas 2 2"] });
    seed([p], {
      ledger: { p1: dlEntry(p) },
      drives: [
        { name: "Texas 2TB", path: "/Volumes/Texas 2TB", total: 2e12, free: 1e12 },
        { name: "Texas 2 2", path: "/Volumes/Texas 2 2", total: 2e12, free: 1e12 },
      ],
    });
    render(<ProjectsView />);
    fireEvent.click(screen.getByRole("button", { name: "Choose drive" }));
    expect(screen.getByRole("checkbox", { name: "Texas 2 2" })).toBeTruthy();
  });

  it("auto-copy asks via 'Choose drive / review' when flagged", () => {
    const p = mk({ rawLinks: [DB_LINK], hardDrives: ["Texas 2TB"] });
    seed([p], { ledger: { p1: dlEntry(p, { needsDriveChoice: true }) } });
    render(<ProjectsView />);
    expect(screen.getByRole("button", { name: "Choose drive / review" })).toBeTruthy();
  });

  it("shows the drive's error message on a failed copy", () => {
    const p = mk({ rawLinks: [DB_LINK], hardDrives: ["Texas 2TB"] });
    seed([p], { ledger: { p1: dlEntry(p, { drives: { "Texas 2TB": { status: "failed", path: "/x", error: "Different files already at the destination" } } }) } });
    render(<ProjectsView />);
    expect(screen.getByText(/Texas 2TB: Different files already at the destination/)).toBeTruthy();
  });

  it("shows live copy progress from project-copy-progress events", async () => {
    const p = mk({ rawLinks: [DB_LINK], hardDrives: ["Texas 2TB"] });
    seed([p], { ledger: { p1: dlEntry(p, { drives: { "Texas 2TB": { status: "copying", path: "/x" } } }) } });
    render(<ProjectsView />);
    await waitFor(() => expect(evt.handler).toBeTruthy());
    act(() => evt.handler!({ payload: { jobId: "p1:Texas 2TB:1", bytes: 50, total: 100, file: "a" } }));
    expect(screen.getByRole("progressbar", { name: "Copying to drive" }).getAttribute("aria-valuenow")).toBe("50");
  });

  it("shows list progress while loading, then client lookup progress", () => {
    seed([mk({ progress: "success" })], { loading: true, listProgress: { pages: 120, clientsDone: 0, clientsTotal: 0 } });
    const { rerender } = render(<ProjectsView />);
    expect(screen.getByText("Read 120 projects…")).toBeTruthy();
    act(() => useProjects.setState({ listProgress: { pages: 120, clientsDone: 3, clientsTotal: 8 } }));
    rerender(<ProjectsView />);
    expect(screen.getByText("Looking up clients 3/8…")).toBeTruthy();
  });

  it("the All filter says it shows active projects", () => {
    seed([]);
    render(<ProjectsView />);
    const all = screen.getByRole("tab", { name: "All active" });
    expect(all.getAttribute("title")).toBe("Active projects only: Lost, Transfered, Archived, delivered and Success are hidden");
  });

  it("a blank client blocks every action and says why", () => {
    const p = mk({ client: " ", rawLinks: [DB_LINK], hardDrives: ["Texas 2TB"] });
    seed([p]);
    render(<ProjectsView />);
    const card = screen.getByText("Ana & Ben").closest("[data-project]") as HTMLElement;
    expect(within(card).getByText(/Client is missing in Notion \(or couldn't be read\) — Refresh/)).toBeTruthy();
    expect(within(card).queryByRole("button", { name: /Add to Dropbox|Download|Copy/ })).toBeNull();
    // ...also for a downloaded project
    act(() => useProjects.setState({ ledger: { p1: dlEntry(p) } }));
    expect(within(card).queryByRole("button", { name: /Copy/ })).toBeNull();
  });

  it("Remove local copy: confirm lists the verified drives, then deletes the staging copy only", async () => {
    const p = mk({ rawLinks: [DB_LINK], hardDrives: ["Texas 2TB"] });
    seed([p], { ledger: { p1: dlEntry(p, { chosenDrives: ["Texas 2TB"], drives: { "Texas 2TB": { status: "verified", path: "/Volumes/Texas 2TB/Aloha Media/Ana & Ben" } } }) } });
    render(<ProjectsView />);
    fireEvent.click(screen.getByRole("tab", { name: "In FDM" }));
    fireEvent.click(screen.getByRole("button", { name: /Remove local copy/ }));
    const dlg = await screen.findByRole("dialog");
    expect(dlg.textContent).toMatch(/permanently deleted/);
    expect(dlg.textContent).toContain("Texas 2TB");
    expect(dlg.textContent).toMatch(/cannot be undone/);
    expect(invokeMock.mock.calls.filter((c) => c[0] === "delete_dir_permanently")).toHaveLength(0);
    fireEvent.click(within(dlg).getByRole("button", { name: /Permanently delete local copy/ }));
    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith("delete_dir_permanently", { path: "/tmp/fdm-staging/Aloha Media/Ana & Ben", allowedRoot: "/tmp/fdm-staging" }));
    await waitFor(() => expect(screen.queryByRole("button", { name: /Remove local copy/ })).toBeNull());
  });

  it("no Remove local copy while a chosen drive isn't verified; a failed drive can be dropped", () => {
    const p = mk({ rawLinks: [DB_LINK], hardDrives: ["Texas 2TB", "Texas 2 2"] });
    seed([p], {
      ledger: {
        p1: dlEntry(p, {
          chosenDrives: ["Texas 2TB", "Texas 2 2"],
          drives: { "Texas 2TB": { status: "verified", path: "/a" }, "Texas 2 2": { status: "failed", path: "/b", error: "disk full" } },
        }),
      },
    });
    render(<ProjectsView />);
    expect(screen.queryByRole("button", { name: /Remove local copy/ })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Don't copy to Texas 2 2" }));
    expect(useProjects.getState().ledger.p1.chosenDrives).toEqual(["Texas 2TB"]);
    fireEvent.click(screen.getByRole("tab", { name: "In FDM" }));
    expect(screen.getByRole("button", { name: /Remove local copy/ })).toBeTruthy();
  });

  it("a source that finished after the drive verified offers Copy new files to the same drive", () => {
    const p = mk({ rawLinks: [DB_LINK], hardDrives: ["Texas 2TB"] });
    const second = { url: "https://wetransfer.com/downloads/x", kind: "wetransfer" as const, dir: "/tmp/y", status: "done" as const };
    seed([p], {
      ledger: {
        p1: dlEntry(p, {
          sources: [{ url: DB_LINK, kind: "dropbox" as const, dir: "/tmp/x", status: "done" as const }, second],
          chosenDrives: ["Texas 2TB"],
          drives: { "Texas 2TB": { status: "verified", path: "/a", covered: [DB_LINK] } },
        }),
      },
    });
    render(<ProjectsView />);
    expect(screen.getByRole("button", { name: "Copy new files to Texas 2TB" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Remove local copy/ })).toBeNull();
  });

  it("the Drives tab shows the drives panel", async () => {
    seed([mk({})], { projectsLoaded: true, successProjects: [], hiddenProjects: [] });
    render(<ProjectsView />);
    fireEvent.click(screen.getByRole("tab", { name: "Drives" }));
    await waitFor(() => expect(screen.getByText("Texas 2TB")).toBeTruthy());
  });
});
