import { StrictMode } from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor, within, act } from "@testing-library/react";

const invokeMock = vi.fn();
vi.mock("@tauri-apps/api/core", () => ({ invoke: (...a: unknown[]) => invokeMock(...a) }));
vi.mock("@tauri-apps/api/event", () => ({ listen: () => Promise.resolve(() => {}) }));

import { DrivesPanel } from "./DrivesPanel";
import { useProjects } from "../../store/projects";
import { useSettings } from "../../store/settings";
import type { NotionProject, ExtDrive } from "../../lib/tauri/projects";

const GB = 1024 ** 3;
const DRIVE: ExtDrive = { name: "Texas 2TB", path: "/Volumes/Texas 2TB", total: 2000 * GB, free: 500 * GB };
const mk = (id: string, name: string, progress: string): NotionProject => ({
  id, name, client: "Sharp Films", rawLinks: [], briefLinks: [], accountManagerIds: [], accountManagerNames: [],
  assigneeIds: [], progress, hardDrives: [], sizeGb: null, date: null, url: "u",
});
const MANNY = mk("m", "Wedding of Manny & Gwen RAW", "success");
const KHORA = mk("k", "Khora & Mauricio", "success");

let folders: Array<{ client: string; couple: string; path: string }>;
let hidden: NotionProject[];
let freshProgress = "success";
const calls = (c: string) => invokeMock.mock.calls.filter((x) => x[0] === c);

beforeEach(() => {
  localStorage.clear();
  hidden = [];
  freshProgress = "success";
  folders = [
    { client: "Sharp Films", couple: "Manny and Gwen 10.03", path: "/Volumes/Texas 2TB/Sharp Films/Manny and Gwen 10.03" },
    { client: "Sharp Films", couple: "Khora", path: "/Volumes/Texas 2TB/Sharp Films/Khora" },
    { client: "Misc", couple: "Old stuff", path: "/Volumes/Texas 2TB/Misc/Old stuff" },
  ];
  invokeMock.mockReset();
  invokeMock.mockImplementation((cmd: string, args: any) => {
    switch (cmd) {
      case "list_external_drives": return Promise.resolve([DRIVE]);
      case "drive_project_folders": return Promise.resolve(folders);
      case "local_folder_size": return Promise.resolve({ bytes: 3 * GB, files: 1, folders: 1 });
      case "notion_get_progress": return Promise.resolve(freshProgress);
      case "notion_list_projects":
        return Promise.resolve(args.scope === "success" ? [MANNY, KHORA] : args.scope === "hidden" ? hidden : []);
      case "delete_dir_permanently":
        folders = folders.filter((f) => f.path !== args.path);
        return Promise.resolve(undefined);
      default: return Promise.resolve(undefined);
    }
  });
  useSettings.setState({ notionDbId: "db" });
  useProjects.setState({
    projects: [], successProjects: null, hiddenProjects: null, projectsLoaded: true, loading: false, ledger: {}, drives: [DRIVE], error: null, confirmedMatches: {},
  });
});

describe("DrivesPanel", () => {
  it("empty state when no drive is connected", () => {
    useProjects.setState({ drives: [] });
    render(<DrivesPanel />);
    expect(screen.getByText(/No external drive/i)).toBeTruthy();
  });

  it("shows drive usage, safe / confirm / unknown sections, with delete only on safe", async () => {
    render(<DrivesPanel />);
    const safe = await screen.findByRole("region", { name: /Safe to delete/i });
    expect(screen.getByText("Texas 2TB")).toBeTruthy();
    expect(screen.getByText(/500.00 GB free/)).toBeTruthy();
    expect(within(safe).getByText(/Manny and Gwen 10.03/)).toBeTruthy();
    expect(within(safe).queryByText(/Khora/)).toBeNull();
    const confirm = screen.getByRole("region", { name: /Confirm match/i });
    expect(within(confirm).getByRole("button", { name: "Is this Khora & Mauricio (Sharp Films)?" })).toBeTruthy();
    const unknown = screen.getByRole("region", { name: /Unknown/i });
    expect(within(unknown).getByText(/Old stuff/)).toBeTruthy();
    expect(within(unknown).queryByRole("button")).toBeNull();
    expect(screen.getAllByRole("button", { name: /^Delete/ })).toHaveLength(1);
    await waitFor(() => expect(within(safe).getByText("3.00 GB")).toBeTruthy());
    expect(calls("local_folder_size").map((c) => c[1].path)).not.toContain("/Volumes/Texas 2TB/Misc/Old stuff");
  });

  it("a hidden (Lost) project that also matches strongly makes the folder not safe", async () => {
    hidden = [mk("h", "Manny & Gwen Footage", "Lost")];
    render(<DrivesPanel />);
    await screen.findByRole("region", { name: /Unknown/i });
    expect(screen.queryByRole("region", { name: /Safe to delete/i })).toBeNull();
    expect(screen.queryAllByRole("button", { name: /^Delete/ })).toHaveLength(0);
  });

  it("a stale success cache entry never overrides a fresh active project", async () => {
    await act(async () => { useProjects.setState({ projects: [{ ...MANNY, progress: "Editing" }] }); });
    render(<DrivesPanel />);
    await screen.findByRole("region", { name: /Confirm match/i });
    expect(screen.queryByRole("region", { name: /Safe to delete/i })).toBeNull();
  });

  it("confirming a partial match persists it and makes the folder deletable", async () => {
    render(<DrivesPanel />);
    fireEvent.click(await screen.findByRole("button", { name: "Is this Khora & Mauricio (Sharp Films)?" }));
    const safe = screen.getByRole("region", { name: /Safe to delete/i });
    await waitFor(() => expect(within(safe).getAllByText(/Khora/).length).toBeGreaterThan(0));
    expect(screen.getAllByRole("button", { name: /^Delete/ })).toHaveLength(2);
    expect(JSON.parse(localStorage.getItem("projects_confirmed_matches_v1")!)).toEqual({
      "/Volumes/Texas 2TB/Sharp Films/Khora": "k",
    });
  });

  it("delete asks for a permanent-delete confirm, then deletes and refreshes", async () => {
    render(<DrivesPanel />);
    const safe = await screen.findByRole("region", { name: /Safe to delete/i });
    await waitFor(() => expect(within(safe).getByText("3.00 GB")).toBeTruthy());
    fireEvent.click(within(safe).getByRole("button", { name: /^Delete/ }));
    expect(calls("delete_dir_permanently")).toHaveLength(0);
    const dlg = await screen.findByRole("dialog");
    const text = dlg.textContent ?? "";
    expect(text).toContain("Wedding of Manny & Gwen RAW");
    expect(text).toContain("Texas 2TB");
    expect(text).toContain("3.00 GB");
    expect(text).toMatch(/permanently deleted/i);
    expect(text).toMatch(/cannot be undone/i);
    const drivesBefore = calls("list_external_drives").length;
    fireEvent.click(within(dlg).getByRole("button", { name: /Permanently delete/ }));
    await waitFor(() => expect(calls("delete_dir_permanently")).toHaveLength(1));
    expect(calls("delete_dir_permanently")[0][1]).toEqual({
      path: "/Volumes/Texas 2TB/Sharp Films/Manny and Gwen 10.03",
      allowedRoot: "/Volumes/Texas 2TB",
    });
    await waitFor(() => expect(screen.queryByText(/Manny and Gwen 10.03/)).toBeNull());
    expect(calls("list_external_drives").length).toBeGreaterThan(drivesBefore);
  });

  it("does not classify until the active list has loaded", async () => {
    useProjects.setState({ projects: [], projectsLoaded: false });
    render(<DrivesPanel />);
    expect(await screen.findByText(/Reading Notion projects/)).toBeTruthy();
    await waitFor(() => expect(calls("notion_list_projects").length).toBe(2));
    expect(screen.queryByRole("region", { name: /Safe to delete/i })).toBeNull();
    expect(screen.queryAllByRole("button", { name: /^Delete/ })).toHaveLength(0);
    // once active has loaded, a second (active) strong match to the same folder still leaves nothing safe
    useProjects.setState({ projects: [mk("act", "Manny & Gwen Reel", "Editing")], projectsLoaded: true });
    await screen.findByRole("region", { name: /Unknown/i });
    expect(screen.queryByRole("region", { name: /Safe to delete/i })).toBeNull();
  });

  it("shows the store error when the active list failed to load", async () => {
    useProjects.setState({ projects: [], projectsLoaded: false, error: "boom" });
    render(<DrivesPanel />);
    expect(await screen.findByText(/Couldn't read Notion projects: boom/)).toBeTruthy();
  });

  it("after a Refresh clears the caches the panel reloads instead of sticking on Reading", async () => {
    render(<DrivesPanel />);
    await screen.findByRole("region", { name: /Safe to delete/i });
    useProjects.setState({ successProjects: null, hiddenProjects: null, projectsLoaded: false, loading: true });
    await screen.findByText(/Reading Notion projects/);
    useProjects.setState({ projectsLoaded: true, loading: false });
    await screen.findByRole("region", { name: /Safe to delete/i });
  });

  it("a size result that lands while the ledger changes is kept", async () => {
    let release!: (v: unknown) => void;
    const base = invokeMock.getMockImplementation()!;
    invokeMock.mockImplementation((cmd: string, args: any) =>
      cmd === "local_folder_size" && args.path.includes("Manny")
        ? new Promise((r) => { release = r; })
        : base(cmd, args));
    render(<DrivesPanel />);
    const safe = await screen.findByRole("region", { name: /Safe to delete/i });
    await waitFor(() => expect(release).toBeTruthy());
    useProjects.setState({ ledger: { x: { pageId: "x", client: "c", couple: "n", projectDir: "/d", sources: [], drives: {} } } });
    release({ bytes: 7 * GB, files: 1, folders: 1 });
    await waitFor(() => expect(within(safe).getByText("7.00 GB")).toBeTruthy());
    expect(calls("local_folder_size").filter((c) => c[1].path.includes("Manny"))).toHaveLength(1);
  });

  it("deleting forgets the confirmation for that folder", async () => {
    localStorage.setItem("projects_confirmed_matches_v1", JSON.stringify({ "/Volumes/Texas 2TB/Sharp Films/Khora": "k" }));
    useProjects.setState({ confirmedMatches: { "/Volumes/Texas 2TB/Sharp Films/Khora": "k" } });
    render(<DrivesPanel />);
    const safe = await screen.findByRole("region", { name: /Safe to delete/i });
    const khoraRow = within(safe).getAllByText(/Khora/)[0].closest("li")!;
    fireEvent.click(within(khoraRow as HTMLElement).getByRole("button", { name: /^Delete/ }));
    fireEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: /Permanently delete/ }));
    await waitFor(() => expect(calls("delete_dir_permanently")).toHaveLength(1));
    await waitFor(() => expect(JSON.parse(localStorage.getItem("projects_confirmed_matches_v1")!)).toEqual({}));
    expect(useProjects.getState().confirmedMatches).toEqual({});
  });

  it("aborts the delete when the folder stopped being safe while the dialog was open", async () => {
    render(<DrivesPanel />);
    const safe = await screen.findByRole("region", { name: /Safe to delete/i });
    fireEvent.click(within(safe).getByRole("button", { name: /^Delete/ }));
    await screen.findByRole("dialog");
    await act(async () => { useProjects.setState({ projects: [{ ...MANNY, progress: "Editing" }] }); });
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: /Permanently delete/ }));
    await screen.findByText(/no longer safe to delete/);
    expect(calls("delete_dir_permanently")).toHaveLength(0);
  });

  it("a failed delete is shown in the panel and leaves the global error alone", async () => {
    const base = invokeMock.getMockImplementation()!;
    invokeMock.mockImplementation((cmd: string, args: any) =>
      cmd === "delete_dir_permanently" ? Promise.reject(new Error("disk is read-only")) : base(cmd, args));
    useProjects.setState({ error: "earlier problem" });
    render(<DrivesPanel />);
    const safe = await screen.findByRole("region", { name: /Safe to delete/i });
    fireEvent.click(within(safe).getByRole("button", { name: /^Delete/ }));
    fireEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: /Permanently delete/ }));
    await screen.findByText(/disk is read-only/);
    expect(useProjects.getState().error).toBe("earlier problem");
  });

  it("sizes still appear under React.StrictMode", async () => {
    render(<StrictMode><DrivesPanel /></StrictMode>);
    const safe = await screen.findByRole("region", { name: /Safe to delete/i });
    await waitFor(() => expect(within(safe).getByText("3.00 GB")).toBeTruthy());
  });

  it("re-reads Notion right before deleting and refuses when the project is no longer success", async () => {
    freshProgress = "Editing";
    render(<DrivesPanel />);
    const safe = await screen.findByRole("region", { name: /Safe to delete/i });
    fireEvent.click(within(safe).getByRole("button", { name: /^Delete/ }));
    fireEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: /Permanently delete/ }));
    await screen.findByText(/"Editing" in Notion now/);
    expect(calls("notion_get_progress")[0][1]).toEqual({ pageId: "m" });
    expect(calls("delete_dir_permanently")).toHaveLength(0);
  });

  it("shows the card's client in the delete dialog", async () => {
    render(<DrivesPanel />);
    const safe = await screen.findByRole("region", { name: /Safe to delete/i });
    fireEvent.click(within(safe).getByRole("button", { name: /^Delete/ }));
    const dlg = await screen.findByRole("dialog");
    expect(dlg.textContent).toContain("Wedding of Manny & Gwen RAW (Sharp Films)");
  });

  it("a strong couple match under another client's folder needs confirmation", async () => {
    folders = [{ client: "Aloha", couple: "Manny and Gwen 10.03", path: "/Volumes/Texas 2TB/Aloha/Manny and Gwen 10.03" }];
    render(<DrivesPanel />);
    const confirm = await screen.findByRole("region", { name: /Confirm match/i });
    expect(within(confirm).getByRole("button", { name: "Is this Wedding of Manny & Gwen RAW (Sharp Films)?" })).toBeTruthy();
    expect(screen.queryByRole("region", { name: /Safe to delete/i })).toBeNull();
  });

  it("cancel in the confirm deletes nothing", async () => {
    render(<DrivesPanel />);
    const safe = await screen.findByRole("region", { name: /Safe to delete/i });
    fireEvent.click(within(safe).getByRole("button", { name: /^Delete/ }));
    fireEvent.click(await screen.findByRole("button", { name: "Cancel" }));
    expect(calls("delete_dir_permanently")).toHaveLength(0);
  });
});
