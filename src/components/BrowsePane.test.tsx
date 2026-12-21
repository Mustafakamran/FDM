import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor, within } from "@testing-library/react";

const invokeMock = vi.fn();
vi.mock("@tauri-apps/api/core", () => ({ invoke: (...a: unknown[]) => invokeMock(...a) }));
const pickFolderMock = vi.fn();
vi.mock("../store/file-picker", () => ({ pickFolder: (...a: unknown[]) => pickFolderMock(...a), pickOpen: vi.fn(), pickSave: vi.fn() }));

import { BrowsePane } from "./BrowsePane";
import { useSettings } from "../store/settings";
import { useApp } from "../store/app";
import { useIndex } from "../store/index-store";
import { useBrowse } from "../store/browse";
import { useTransfers } from "../store/transfers";
import { useStarred } from "../store/starred";
import { useSearch } from "../store/search";
import { useSelection } from "../store/selection";
import { useVisited } from "../store/visited";
import { buildIndex } from "../lib/account-index";
import type { Account } from "../lib/tauri/commands";
import type { RcItem } from "../lib/rc/browse";

// Generic browse behaviour (render/navigate/download) is tested on a name-path
// provider; the ID-native Drive browser has its own unit tests in lib/rc.
const account: Account = { id: "dropbox_y", provider: "dropbox", label: "y" };
function f(path: string, size: number): RcItem {
  return { Name: path.split("/").pop()!, Path: path, Size: size, IsDir: false, ModTime: "2026-01-02T00:00:00Z", MimeType: "" };
}
function d(path: string): RcItem {
  return { Name: path.split("/").pop()!, Path: path, Size: -1, IsDir: true, ModTime: "", MimeType: "" };
}
const flat = [d("FolderA"), f("FolderA/child.mxf", 5000), f("a.mxf", 1000), f("b.mxf", 2000)];

beforeEach(() => {
  invokeMock.mockReset();
  localStorage.clear();
  useApp.setState({ accounts: [account], view: { kind: "browse", accountId: "dropbox_y", section: "all", path: "" } });
  useIndex.setState({ byAccount: { dropbox_y: { status: "ready", progress: { done: 0, total: 0, files: 0 }, ready: true, rev: 1 } }, slices: {}, infos: {} });
  useBrowse.setState({ listings: {}, loading: {}, errors: {}, sizes: {} });
  useTransfers.setState({ jobs: [], queue: [], concurrency: 1, dockOpen: true });
  useStarred.setState({ byAccount: {} });
  useSearch.setState({ q: "" });
  useSelection.setState({ byAccount: {} });
  invokeMock.mockImplementation((cmd: string, args?: { endpoint?: string; params?: { remote?: string } }) => {
    if (cmd === "start_download") return Promise.resolve([]);
    if (cmd === "list_jobs") return Promise.resolve([]);
    // The index lives in the backend; the pane reads one folder slice at a time.
    if (cmd === "index_slice") {
      const idx = buildIndex(flat);
      const p = (args as { path?: string })?.path ?? "";
      const info: Record<string, { size: number; latest: string; fileCount: number; folderCount: number }> = {};
      for (const k of [p, ...(idx.tree[p] ?? []).filter((i) => i.IsDir).map((i) => i.Path)])
        if (idx.agg[k]) info[k] = { ...idx.agg[k], folderCount: 0 };
      return Promise.resolve({ children: idx.tree[p] ?? null, info });
    }
    // Live browse: the folder listing comes from rc_call/operations/list.
    if (cmd === "rc_call" && args?.endpoint === "operations/list") {
      const remote = args.params?.remote ?? "";
      return Promise.resolve({ list: remote ? [] : [d("FolderA"), f("a.mxf", 1000), f("b.mxf", 2000)] });
    }
    return Promise.resolve({});
  });
});

afterEach(() => useTransfers.getState().stopPolling());

describe("BrowsePane", () => {
  it("renders cached items with sizes and a selection total", async () => {
    render(<BrowsePane account={account} section="all" path="" />);
    const list = await screen.findByTestId("file-list");
    expect(within(list).queryByText("a.mxf")).not.toBeNull();
    expect(within(list).queryByText("1000 B")).not.toBeNull();
    expect(within(list).queryByText("2.0 KB")).not.toBeNull();

    // The selection bar belongs to Select mode.
    fireEvent.click(screen.getByRole("button", { name: /^Select$/ }));
    fireEvent.click(screen.getByLabelText("Select a.mxf"));
    fireEvent.click(screen.getByLabelText("Select b.mxf"));
    expect(screen.queryByText(/2\.9 KB/)).not.toBeNull();
  });

  it("the right-click menu keeps alike things together in submenus", async () => {
    useSettings.setState({ notionDbId: "db" });
    render(<BrowsePane account={account} section="all" path="" />);
    const list = await screen.findByTestId("file-list");
    const labels = (m: HTMLElement) => [...m.querySelectorAll<HTMLElement>(":scope > div > [role=menuitem]")].map((e) => e.textContent);
    fireEvent.contextMenu(within(list).getByText("FolderA"));
    let menu = screen.getByRole("menu");
    expect(labels(menu)).toEqual(["Open", "Download", "Move to…", "Share", "Notion", "Status", "Star", "More", "Delete"]);
    fireEvent.click(within(menu).getByRole("menuitem", { name: "Notion" }));
    expect(labels(screen.getAllByRole("menu")[1])).toEqual(["Share link…", "Confirm size…"]);
    fireEvent.click(within(menu).getByRole("menuitem", { name: "More" }));
    expect(labels(screen.getAllByRole("menu")[1])[0]).toBe("Copy name");
    fireEvent.keyDown(document, { key: "Escape" });
    // What stands alone isn't hidden in a submenu.
    fireEvent.contextMenu(within(list).getByText("a.mxf"));
    menu = screen.getByRole("menu");
    expect(labels(menu)).toEqual(expect.arrayContaining(["Share link to Notion…", "Copy name"]));
    expect(within(menu).queryByRole("menuitem", { name: "More" })).toBeNull();
    useSettings.setState({ notionDbId: "" });
  });

  it("double-click opens a folder; a single click only selects it", async () => {
    render(<BrowsePane account={account} section="all" path="" />);
    const list = await screen.findByTestId("file-list");
    fireEvent.click(within(list).getByText("FolderA"));
    expect((screen.getByLabelText("Select FolderA") as HTMLInputElement).checked).toBe(true);
    const before = useApp.getState().view;
    expect(before.kind === "browse" && before.path).not.toBe("FolderA");
    fireEvent.doubleClick(within(list).getByText("FolderA"));
    await waitFor(() => {
      const v = useApp.getState().view;
      expect(v.kind === "browse" && v.path).toBe("FolderA");
    });
  });

  it("opens a folder on a single click when that setting is on", async () => {
    useSettings.getState().setSingleClickOpen(true);
    try {
      render(<BrowsePane account={account} section="all" path="" />);
      const list = await screen.findByTestId("file-list");
      fireEvent.click(within(list).getByText("FolderA"));
      await waitFor(() => {
        const v = useApp.getState().view;
        expect(v.kind === "browse" && v.path).toBe("FolderA");
      });
    } finally {
      useSettings.getState().setSingleClickOpen(false);
    }
  });

  it("prompts for a destination then downloads the selected files there", async () => {
    // Download now ALWAYS prompts for a folder (FDM's own picker returns it here).
    pickFolderMock.mockResolvedValue("/Volumes/EXT");
    render(<BrowsePane account={account} section="all" path="" />);
    await screen.findByTestId("file-list");
    fireEvent.click(screen.getByRole("button", { name: /^Select$/ }));
    fireEvent.click(screen.getByLabelText("Select a.mxf"));
    // Click the Download in the selection pill (the preview panel also has one).
    const pill = screen.getByText(/\bselected\b/).closest("div")!;
    fireEvent.click(within(pill).getByText("Download"));
    await waitFor(() => {
      expect(invokeMock).toHaveBeenCalledWith(
        "start_download",
        expect.objectContaining({
          accountId: "dropbox_y",
          dest: "/Volumes/EXT",
          items: [{ path: "a.mxf", name: "a.mxf", isDir: false, size: 1000, id: "" }],
        }),
      );
    });
  });
});

describe("Select mode", () => {
  it("keeps the selection bar hidden until Select is on", async () => {
    render(<BrowsePane account={account} section="all" path="" />);
    await screen.findByTestId("file-list");
    fireEvent.click(screen.getByLabelText("Select a.mxf"));
    expect(screen.queryByText(/\bselected\b/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /^Select$/ }));
    expect(screen.queryByText(/\bselected\b/)).not.toBeNull();
  });
});

describe("New tag", () => {
  it("marks a folder you made until you open it", async () => {
    useVisited.setState({ byAccount: {}, fresh: { dropbox_y: ["FolderA"] } });
    render(<BrowsePane account={account} section="all" path="" />);
    const list = await screen.findByTestId("file-list");
    const row = within(list).getByText("FolderA").closest("tr")!;
    expect(within(row).queryByText("New")).not.toBeNull();
    useVisited.getState().markVisited("dropbox_y", "FolderA");
    await waitFor(() => expect(within(row).queryByText("New")).toBeNull());
  });
});
