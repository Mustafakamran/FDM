import { StrictMode } from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor, within, act } from "@testing-library/react";

const invokeMock = vi.fn();
vi.mock("@tauri-apps/api/core", () => ({ invoke: (...a: unknown[]) => invokeMock(...a) }));
vi.mock("@tauri-apps/api/event", () => ({ listen: () => Promise.resolve(() => {}) }));

import { DrivesView } from "./DrivesView";
import { useProjects } from "../../store/projects";
import { useSettings } from "../../store/settings";
import { useApp } from "../../store/app";
import { resetDriveSizes } from "../../store/drive-sizes";
import type { NotionProject, ExtDrive } from "../../lib/tauri/projects";

const GB = 1024 ** 3;
const DRIVE: ExtDrive = { name: "Texas 2TB", path: "/Volumes/Texas 2TB", total: 2000 * GB, free: 500 * GB };
const OTHER: ExtDrive = { name: "alabama 2tb", path: "/Volumes/alabama 2tb", total: 1800 * GB, free: 280 * GB };
const mk = (id: string, name: string, progress: string, client = "Kestrel Films"): NotionProject => ({
  id, name, client, rawLinks: [], briefLinks: [], accountManagerIds: [], accountManagerNames: [],
  assigneeIds: [], progress, hardDrives: [], sizeGb: null, date: null, url: "u",
});
const ORIN = mk("m", "Wedding of Orin & Talia RAW", "success");
const SELKA = mk("k", "Selka & Ansel", "success");

type F = { client: string; couple: string; path: string };
let folders: Record<string, F[]>;
const ent = (path: string, size?: number) => ({ name: path.split("/").pop()!, path, is_dir: size === undefined, size: size ?? 0, modified: 0, hidden: false });
let tree: Record<string, ReturnType<typeof ent>[]>;
let success: NotionProject[];
let hidden: NotionProject[];
let freshProgress: Record<string, string>;
const calls = (c: string) => invokeMock.mock.calls.filter((x) => x[0] === c);
const freeTab = async () => fireEvent.click(await screen.findByRole("tab", { name: /Free up space/ }));
const region = async (name: string) => { await freeTab(); return screen.findByRole("region", { name }); };
const safeRegion = () => region("Safe to delete");
const deleteButton = () => screen.queryByRole("button", { name: /^Delete \d+ folders?…$/ });

beforeEach(() => {
  localStorage.clear();
  resetDriveSizes();
  const D = DRIVE.path;
  tree = {
    [D]: [ent(`${D}/Kestrel Films`), ent(`${D}/Misc`), ent(`${D}/notes.txt`, 2048)],
    [`${D}/Kestrel Films`]: [ent(`${D}/Kestrel Films/Orin and Talia 10.03`), ent(`${D}/Kestrel Films/Selka`), ent(`${D}/Kestrel Films/showreel.mov`, 1 * GB)],
    [`${D}/Kestrel Films/Selka`]: [ent(`${D}/Kestrel Films/Selka/Audio`), ent(`${D}/Kestrel Films/Selka/cam1.mp4`, 2 * GB)],
  };
  hidden = [];
  success = [ORIN, SELKA];
  freshProgress = {};
  folders = {
    [DRIVE.path]: [
      { client: "Kestrel Films", couple: "Orin and Talia 10.03", path: "/Volumes/Texas 2TB/Kestrel Films/Orin and Talia 10.03" },
      { client: "Kestrel Films", couple: "Selka", path: "/Volumes/Texas 2TB/Kestrel Films/Selka" },
      { client: "Misc", couple: "Old stuff", path: "/Volumes/Texas 2TB/Misc/Old stuff" },
    ],
  };
  invokeMock.mockReset();
  invokeMock.mockImplementation((cmd: string, args: any) => {
    switch (cmd) {
      case "list_external_drives": return Promise.resolve(useProjects.getState().drives);
      case "drive_project_folders": return Promise.resolve(folders[args.drivePath] ?? []);
      case "local_list": return Promise.resolve({ path: args.path, parent: null, entries: tree[args.path] ?? [] });
      case "file_rename": return Promise.resolve(args.path.replace(/[^/]+$/, args.name));
      case "file_new_folder": return Promise.resolve(`${args.parent}/${args.name}`);
      case "file_trash": return Promise.resolve({ done: args.paths, error: null });
      case "file_apps": return Promise.resolve([]);
      case "local_folder_size": return Promise.resolve({ bytes: 3 * GB, files: 1, folders: 1 });
      case "notion_get_progress": return Promise.resolve(freshProgress[args.pageId] ?? "success");
      case "notion_list_projects":
        return Promise.resolve(args.scope === "success" ? success : args.scope === "hidden" ? hidden : []);
      case "delete_dir_permanently":
        for (const k of Object.keys(folders)) folders[k] = folders[k].filter((f) => f.path !== args.path);
        return Promise.resolve(undefined);
      default: return Promise.resolve(undefined);
    }
  });
  useSettings.setState({ notionDbId: "db" });
  useApp.setState({ view: { kind: "drives" }, back: [], forward: [] });
  useProjects.setState({
    projects: [], successProjects: null, hiddenProjects: null, projectsLoaded: true, loading: false, ledger: {},
    drives: [DRIVE], scans: {}, error: null, confirmedMatches: {},
  });
});

describe("Drives page", () => {
  it("empty state when no drive is connected", () => {
    useProjects.setState({ drives: [] });
    invokeMock.mockImplementation(() => Promise.resolve([]));
    render(<DrivesView />);
    expect(screen.getByText(/No external drive/i)).toBeTruthy();
  });

  it("shows usage, safe / check / keep groups, and only safe folders can be deleted", async () => {
    render(<DrivesView />);
    const safe = await safeRegion();
    expect(screen.getAllByText(/500.00 GB free/).length).toBeGreaterThan(0);
    expect(within(safe).getByText(/Orin and Talia 10.03/)).toBeTruthy();
    expect(within(safe).queryByText(/Selka/)).toBeNull();
    const check = screen.getByRole("region", { name: "Needs your check" });
    expect(within(check).getByRole("button", { name: "Yes, it's Selka & Ansel (Kestrel Films)" })).toBeTruthy();
    const unmatched = screen.getByRole("region", { name: "Not matched" });
    expect(within(unmatched).getByText(/Old stuff/)).toBeTruthy();
    expect(within(unmatched).queryByRole("checkbox")).toBeNull();
    // The Free up space tab says how many folders it can act on.
    expect(screen.getByRole("tab", { name: /Free up space\s*2/ })).toBeTruthy();
    expect(deleteButton()?.textContent).toMatch(/Delete 1 folder…/);
    await waitFor(() => expect(within(safe).getByText("3.00 GB")).toBeTruthy());
    // Everything is measured, so the bar can say what fills the drive.
    await waitFor(() => expect(calls("local_folder_size").map((c) => c[1].path)).toContain("/Volumes/Texas 2TB/Misc/Old stuff"));
  });

  it("a couple with a card that isn't Success yet is kept, naming that card", async () => {
    success = [mk("pe", "Casper & Lyra", "success", "Harlow Pierce")];
    hidden = [mk("r", "Lyra & Casper 2 Social Media Reels", "delivered", "Harlow Pierce")];
    folders[DRIVE.path] = [{ client: "Harlow Pierce", couple: "Lyra & Casper - June 26th 2026", path: "/Volumes/Texas 2TB/Harlow Pierce/Lyra & Casper - June 26th 2026" }];
    render(<DrivesView />);
    const keep = await region("Still in use");
    expect(within(keep).getByText(/Lyra & Casper 2 Social Media Reels · delivered/)).toBeTruthy();
    expect(screen.getByText(/Nothing to free on Texas 2TB/)).toBeTruthy();
    expect(screen.queryByRole("region", { name: "Safe to delete" })).toBeNull();
  });

  it("a hidden (Lost) card of another couple matching strongly makes the folder not safe", async () => {
    hidden = [mk("h", "Orin & Talulah", "Lost")];
    folders[DRIVE.path] = [{ client: "Kestrel Films", couple: "Orin and Talia and Talulah", path: "/Volumes/Texas 2TB/Kestrel Films/Orin and Talia and Talulah" }];
    render(<DrivesView />);
    await region("Not matched");
    expect(screen.queryByRole("region", { name: "Safe to delete" })).toBeNull();
  });

  it("a stale success cache entry never overrides a fresh active project", async () => {
    await act(async () => { useProjects.setState({ projects: [{ ...ORIN, progress: "Editing" }] }); });
    render(<DrivesView />);
    await region("Still in use");
    expect(screen.queryByRole("region", { name: "Safe to delete" })).toBeNull();
  });

  it("confirming a partial match persists it and makes the folder deletable", async () => {
    render(<DrivesView />);
    await freeTab();
    fireEvent.click(await screen.findByRole("button", { name: "Yes, it's Selka & Ansel (Kestrel Films)" }));
    const safe = await safeRegion();
    await waitFor(() => expect(within(safe).getAllByText(/Selka/).length).toBeGreaterThan(0));
    expect(deleteButton()?.textContent).toMatch(/Delete 2 folders…/);
    expect(JSON.parse(localStorage.getItem("projects_confirmed_matches_v1")!)).toEqual({ "/Volumes/Texas 2TB/Kestrel Films/Selka": "k" });
  });

  it("delete asks for a permanent-delete confirm, then deletes and refreshes", async () => {
    render(<DrivesView />);
    const safe = await safeRegion();
    await waitFor(() => expect(within(safe).getByText("3.00 GB")).toBeTruthy());
    fireEvent.click(deleteButton()!);
    expect(calls("delete_dir_permanently")).toHaveLength(0);
    const dlg = await screen.findByRole("dialog");
    const text = dlg.textContent ?? "";
    expect(text).toContain("Wedding of Orin & Talia RAW (Kestrel Films)");
    expect(text).toContain("Texas 2TB");
    expect(text).toContain("3.00 GB");
    expect(text).toMatch(/permanently deleted/i);
    expect(text).toMatch(/cannot be undone/i);
    const drivesBefore = calls("list_external_drives").length;
    fireEvent.click(within(dlg).getByRole("button", { name: "Permanently delete" }));
    await waitFor(() => expect(calls("delete_dir_permanently")).toHaveLength(1));
    expect(calls("delete_dir_permanently")[0][1]).toEqual({ path: "/Volumes/Texas 2TB/Kestrel Films/Orin and Talia 10.03", allowedRoot: "/Volumes/Texas 2TB" });
    await waitFor(() => expect(screen.queryByText(/Orin and Talia 10.03/)).toBeNull());
    expect(calls("list_external_drives").length).toBeGreaterThan(drivesBefore);
  });

  it("deletes several selected folders, re-checking every card of each couple first", async () => {
    useProjects.setState({ confirmedMatches: { "/Volumes/Texas 2TB/Kestrel Films/Selka": "k" } });
    render(<DrivesView />);
    await safeRegion();
    fireEvent.click(deleteButton()!);
    fireEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Permanently delete" }));
    await waitFor(() => expect(calls("delete_dir_permanently")).toHaveLength(2));
    expect(calls("notion_get_progress").map((c) => c[1].pageId).sort()).toEqual(["k", "m"]);
  });

  it("an unchecked folder is not deleted", async () => {
    useProjects.setState({ confirmedMatches: { "/Volumes/Texas 2TB/Kestrel Films/Selka": "k" } });
    render(<DrivesView />);
    await safeRegion();
    fireEvent.click(screen.getByRole("checkbox", { name: "Select Orin and Talia 10.03" }));
    expect(deleteButton()?.textContent).toMatch(/Delete 1 folder…/);
    fireEvent.click(deleteButton()!);
    fireEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Permanently delete" }));
    await waitFor(() => expect(calls("delete_dir_permanently")).toHaveLength(1));
    expect(calls("delete_dir_permanently")[0][1].path).toBe("/Volumes/Texas 2TB/Kestrel Films/Selka");
    await waitFor(() => expect(useProjects.getState().confirmedMatches).toEqual({}));
  });

  it("does not classify until the active list has loaded", async () => {
    useProjects.setState({ projects: [], projectsLoaded: false });
    render(<DrivesView />);
    expect(await screen.findByText(/Reading Notion projects/)).toBeTruthy();
    await waitFor(() => expect(calls("notion_list_projects").length).toBe(2));
    expect(screen.queryByRole("region", { name: "Safe to delete" })).toBeNull();
    expect(deleteButton()).toBeNull();
    act(() => useProjects.setState({ projects: [mk("act", "Orin & Talia Reel", "Editing")], projectsLoaded: true }));
    await region("Still in use");
    expect(screen.queryByRole("region", { name: "Safe to delete" })).toBeNull();
  });

  it("shows the store error when the active list failed to load", async () => {
    useProjects.setState({ projects: [], projectsLoaded: false, error: "boom" });
    render(<DrivesView />);
    expect(await screen.findByText(/Couldn't read Notion projects: boom/)).toBeTruthy();
  });

  it("after a Full resync clears the caches the page reloads instead of sticking on Reading", async () => {
    render(<DrivesView />);
    await safeRegion();
    act(() => useProjects.setState({ successProjects: null, hiddenProjects: null, projectsLoaded: false, loading: true }));
    await screen.findByText(/Reading Notion projects/);
    act(() => useProjects.setState({ projectsLoaded: true, loading: false }));
    await safeRegion();
  });

  it("a size result that lands while the ledger changes is kept", async () => {
    let release!: (v: unknown) => void;
    const base = invokeMock.getMockImplementation()!;
    invokeMock.mockImplementation((cmd: string, args: any) =>
      cmd === "local_folder_size" && args.path.includes("Orin") ? new Promise((r) => { release = r; }) : base(cmd, args));
    render(<DrivesView />);
    const safe = await safeRegion();
    await waitFor(() => expect(release).toBeTruthy());
    act(() => useProjects.setState({ ledger: { x: { pageId: "x", client: "c", couple: "n", projectDir: "/d", sources: [], drives: {} } } }));
    release({ bytes: 7 * GB, files: 1, folders: 1 });
    await waitFor(() => expect(within(safe).getAllByText("7.00 GB").length).toBeGreaterThan(0));
    expect(calls("local_folder_size").filter((c) => c[1].path.includes("Orin"))).toHaveLength(1);
  });

  it("aborts the delete when the folder stopped being safe while the dialog was open", async () => {
    render(<DrivesView />);
    await safeRegion();
    fireEvent.click(deleteButton()!);
    await screen.findByRole("dialog");
    await act(async () => { useProjects.setState({ projects: [{ ...ORIN, progress: "Editing" }] }); });
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Permanently delete" }));
    await screen.findByText(/no longer safe to delete/);
    expect(calls("delete_dir_permanently")).toHaveLength(0);
  });

  it("a failed delete is shown on the page and leaves the global error alone", async () => {
    const base = invokeMock.getMockImplementation()!;
    invokeMock.mockImplementation((cmd: string, args: any) =>
      cmd === "delete_dir_permanently" ? Promise.reject(new Error("disk is read-only")) : base(cmd, args));
    useProjects.setState({ error: "earlier problem" });
    render(<DrivesView />);
    await safeRegion();
    fireEvent.click(deleteButton()!);
    fireEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Permanently delete" }));
    await screen.findByText(/disk is read-only/);
    expect(useProjects.getState().error).toBe("earlier problem");
  });

  it("sizes still appear under React.StrictMode", async () => {
    render(<StrictMode><DrivesView /></StrictMode>);
    const safe = await safeRegion();
    await waitFor(() => expect(within(safe).getByText("3.00 GB")).toBeTruthy());
  });

  it("re-reads Notion right before deleting and refuses when the project is no longer success", async () => {
    freshProgress = { m: "Editing" };
    render(<DrivesView />);
    await safeRegion();
    fireEvent.click(deleteButton()!);
    fireEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Permanently delete" }));
    await screen.findByText(/"Editing" in Notion now/);
    expect(calls("notion_get_progress")[0][1]).toEqual({ pageId: "m" });
    expect(calls("delete_dir_permanently")).toHaveLength(0);
  });

  it("a strong couple match under another client's folder needs a check", async () => {
    folders[DRIVE.path] = [{ client: "Lumen", couple: "Orin and Talia 10.03", path: "/Volumes/Texas 2TB/Lumen/Orin and Talia 10.03" }];
    render(<DrivesView />);
    const check = await region("Needs your check");
    expect(within(check).getByRole("button", { name: "Yes, it's Wedding of Orin & Talia RAW (Kestrel Films)" })).toBeTruthy();
    expect(screen.queryByRole("region", { name: "Safe to delete" })).toBeNull();
  });

  it("cancel in the confirm deletes nothing", async () => {
    render(<DrivesView />);
    await safeRegion();
    fireEvent.click(deleteButton()!);
    fireEvent.click(await screen.findByRole("button", { name: "Cancel" }));
    expect(calls("delete_dir_permanently")).toHaveLength(0);
  });

  it("opened before the Projects page, it syncs Notion instead of waiting forever", async () => {
    const sync = vi.fn(async () => { useProjects.setState({ projectsLoaded: true }); });
    useProjects.setState({ projectsLoaded: false, lastSync: null, sync });
    render(<DrivesView />);
    await waitFor(() => expect(sync).toHaveBeenCalled());
  });

  it("long 'not matched' lists start collapsed", async () => {
    folders[DRIVE.path] = Array.from({ length: 8 }, (_, i) => ({ client: "Assets", couple: `Folder ${i}`, path: `/Volumes/Texas 2TB/Assets/Folder ${i}` }));
    render(<DrivesView />);
    const list = await region("Not matched");
    expect(within(list).queryByText("Folder 7")).toBeNull();
    fireEvent.click(within(list).getByRole("button", { name: /Show 8 folders/ }));
    expect(within(list).getByText("Folder 7")).toBeTruthy();
  });

  it("only shows a drive's raw name on hover when it differs from the display name", async () => {
    useProjects.setState({ drives: [DRIVE, OTHER] });
    folders[OTHER.path] = [];
    const { unmount } = render(<DrivesView />);
    const texas = await screen.findByRole("heading", { name: /^Texas 2TB/ });
    expect(texas.getAttribute("title")).toBeNull();
    unmount();
    useApp.setState({ view: { kind: "drives", drivePath: OTHER.path } });
    render(<DrivesView />);
    expect((await screen.findByRole("heading", { name: "Alabama 2TB" })).getAttribute("title")).toBe("alabama 2tb");
  });

  it("a deep link selects the drive it names", async () => {
    useProjects.setState({ drives: [DRIVE, OTHER] });
    folders[OTHER.path] = [];
    useApp.setState({ view: { kind: "drives", drivePath: OTHER.path } });
    render(<DrivesView />);
    expect(await screen.findByRole("heading", { name: "Alabama 2TB" })).toBeTruthy();
    expect(screen.queryByRole("heading", { name: /^Texas 2TB/ })).toBeNull();
  });

  it("the not-connected drives live in a right panel that the header toggle hides and remembers", async () => {
    useProjects.setState({ projects: [{ ...mk("p", "Ivy & Max", "In Progress"), hardDrives: ["New York 4Tb"] }] });
    render(<DrivesView />);
    const list = await screen.findByRole("region", { name: /Not connected/ });
    expect(list.closest("[aria-hidden]")?.getAttribute("aria-hidden")).toBe("false");
    fireEvent.click(screen.getByRole("button", { name: "Hide details" }));
    expect(screen.getByRole("button", { name: "Show details" })).toBeTruthy();
    expect(localStorage.getItem("drives_panel")).toBe("false");
  });

  it("lists drives named in Notion that aren't connected, one row per drive however it's spelled", async () => {
    useProjects.setState({
      projects: [
        { ...mk("p", "Ivy & Max", "In Progress"), hardDrives: ["New York 4Tb"] },
        { ...mk("q", "Mira & Ri", "Downloaded"), hardDrives: ["new york 4TB"] },
        ...Array.from({ length: 13 }, (_, i) => ({ ...mk(`z${i}`, `A${i} & B${i}`, "In Progress"), hardDrives: [`Drive ${i}`] })),
      ],
    });
    render(<DrivesView />);
    const list = await screen.findByRole("region", { name: /Not connected/ });
    const ny = within(list).getByText("New York 4TB");
    expect(ny.closest("[title]")?.getAttribute("title")).toMatch(/New York 4Tb/);
    expect(within(list).getAllByText("New York 4TB")).toHaveLength(1);
    expect(within(list).getByText("2")).toBeTruthy();
    // Long lists start collapsed.
    expect(within(list).getByRole("button", { name: /Show all 14/ })).toBeTruthy();
  });

  it("a volume whose label dropped a space still matches its Notion card, and shows Notion's spelling", async () => {
    const VA: ExtDrive = { name: "Virginia2 2", path: "/Volumes/Virginia2 2", total: 2000 * GB, free: 900 * GB };
    folders[VA.path] = [];
    useProjects.setState({ drives: [VA], projects: [{ ...mk("p", "Ivy & Max", "In Progress"), hardDrives: ["Virginia 2 2"] }] });
    render(<DrivesView />);
    const heading = await screen.findByRole("heading", { name: "Virginia 2 2" });
    expect(heading.getAttribute("title")).toBe("Virginia2 2"); // the real volume label on hover
    expect(screen.queryByRole("region", { name: /Not connected/ })).toBeNull();
  });

  const file = (name: string) => screen.findByRole("row", { name });

  it("opens on the drive's files, each project folder with its place in Notion and its size", async () => {
    render(<DrivesView />);
    const client = await file("Kestrel Films");
    expect(client.textContent).toContain("2 projects");
    // Two measured projects of 3 GB and the 1 GB file beside them.
    await waitFor(() => expect(client.textContent).toContain("7.00 GB"));
    expect((await file("notes.txt")).textContent).toContain("2.0 KB");
    fireEvent.doubleClick(client);
    expect((await file("Orin and Talia 10.03")).textContent).toContain("Success");
    expect((await file("Selka")).textContent).toContain("Maybe a match");
    fireEvent.doubleClick(await file("Selka"));
    await file("cam1.mp4");
    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    await file("showreel.mov");
    // Looking only: there's nothing to delete with here.
    expect(screen.queryByRole("button", { name: /^(Delete|Remove)/ })).toBeNull();
  });

  it("picking one shows it in the side panel, closing that brings the drives back", async () => {
    useProjects.setState({ projects: [{ ...mk("x", "Wren & Alder", "editing"), hardDrives: ["Marlow 4TB"] }] });
    render(<DrivesView />);
    await screen.findByRole("region", { name: "Not connected" });
    fireEvent.click(await file("Kestrel Films"));
    const about = await screen.findByRole("region", { name: "About Kestrel Films" });
    expect(within(about).getByText("/Volumes/Texas 2TB/Kestrel Films")).toBeTruthy();
    expect(screen.queryByRole("region", { name: "Not connected" })).toBeNull();
    // Clicking the empty part of the list lets go of it.
    fireEvent.click(screen.getByTestId("drive-files"));
    await screen.findByRole("region", { name: "Not connected" });
  });

  it("a part of the storage bar lists its folders from the whole drive", async () => {
    render(<DrivesView />);
    await file("Kestrel Films");
    fireEvent.click(await screen.findByRole("button", { name: /^Safe to delete/ }));
    await file("Orin and Talia 10.03");
    expect(screen.queryByRole("row", { name: "Selka" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    await file("notes.txt");
  });

  it("the rest of the drive is only called other files once everything is measured", async () => {
    const base = invokeMock.getMockImplementation()!;
    const done: Array<() => void> = [];
    invokeMock.mockImplementation((cmd: string, args: any) =>
      cmd === "local_folder_size" ? new Promise((r) => { done.push(() => r({ bytes: 3 * GB, files: 1, folders: 1 })); }) : base(cmd, args));
    render(<DrivesView />);
    await screen.findByText(/0 of 3 folders/);
    expect(screen.getByText("Calculating…")).toBeTruthy();
    for (let i = 0; i < 6; i++) await act(async () => { done.forEach((f) => f()); });
    await screen.findByText("Other files");
    expect(screen.queryByText(/of 3 folders/)).toBeNull();
  });

  it("search finds a project anywhere on the drive", async () => {
    render(<DrivesView />);
    await file("Kestrel Films");
    fireEvent.change(screen.getByRole("textbox", { name: "Find in folder" }), { target: { value: "orin" } });
    await file("Orin and Talia 10.03");
    expect(screen.queryByRole("row", { name: "Kestrel Films" })).toBeNull();
  });

  it("a link from a project opens its folder's place with it selected", async () => {
    useApp.setState({ view: { kind: "drives", drivePath: DRIVE.path, focus: `${DRIVE.path}/Kestrel Films/Selka` } });
    render(<DrivesView />);
    await waitFor(async () => expect((await file("Selka")).getAttribute("aria-selected")).toBe("true"));
    await file("showreel.mov");
  });

  it("a rescan measures the folders again", async () => {
    render(<DrivesView />);
    await waitFor(() => expect(calls("local_folder_size").length).toBeGreaterThanOrEqual(3));
    await waitFor(() => expect(screen.queryByText(/of 3 folders/)).toBeNull());
    const before = calls("local_folder_size").length;
    fireEvent.click(screen.getByRole("button", { name: /Rescan drives/ }));
    await waitFor(() => expect(calls("local_folder_size").length).toBeGreaterThanOrEqual(before + 3));
  });

  it("without Notion the files are still there to browse, and nothing is safe to delete", async () => {
    useSettings.setState({ notionDbId: "" });
    useProjects.setState({ projectsLoaded: false, successProjects: null, hiddenProjects: null });
    render(<DrivesView />);
    await file("Kestrel Films");
    await freeTab();
    expect(screen.queryByRole("region", { name: "Safe to delete" })).toBeNull();
    expect(deleteButton()).toBeNull();
  });

  const menu = async (name: string) => { fireEvent.contextMenu(await file(name)); return screen.findByRole("menu"); };

  it("renames from the menu, refuses a name that's taken, and reads the drive again", async () => {
    render(<DrivesView />);
    fireEvent.click(within(await menu("Misc")).getByRole("menuitem", { name: "Rename…" }));
    const box = await screen.findByRole("textbox", { name: "Name" });
    fireEvent.change(box, { target: { value: "kestrel films" } });
    expect(screen.getByRole("alert").textContent).toMatch(/already here/);
    expect((within(screen.getByRole("dialog")).getByRole("button", { name: "Rename" }) as HTMLButtonElement).disabled).toBe(true);
    const scans = calls("drive_project_folders").length;
    fireEvent.change(box, { target: { value: "Archive" } });
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Rename" }));
    await waitFor(() => expect(calls("file_rename")[0][1]).toEqual({ path: `${DRIVE.path}/Misc`, name: "Archive" }));
    await waitFor(() => expect(calls("drive_project_folders").length).toBeGreaterThan(scans));
    expect(screen.queryByRole("textbox", { name: "Name" })).toBeNull();
  });

  it("a problem renaming is said in the dialog, which stays open", async () => {
    const base = invokeMock.getMockImplementation()!;
    invokeMock.mockImplementation((cmd: string, args: any) => cmd === "file_rename" ? Promise.reject("This drive is read-only on this computer.") : base(cmd, args));
    render(<DrivesView />);
    fireEvent.click(within(await menu("Misc")).getByRole("menuitem", { name: "Rename…" }));
    fireEvent.change(await screen.findByRole("textbox", { name: "Name" }), { target: { value: "Archive" } });
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Rename" }));
    expect((await screen.findByRole("alert")).textContent).toMatch(/read-only/);
  });

  it("makes a new folder in the open folder", async () => {
    render(<DrivesView />);
    fireEvent.doubleClick(await file("Kestrel Films"));
    await file("Selka");
    fireEvent.click(screen.getAllByRole("button", { name: "New folder" })[0]);
    fireEvent.click(await screen.findByRole("button", { name: "Create" }));
    await waitFor(() => expect(calls("file_new_folder")[0][1]).toEqual({ parent: `${DRIVE.path}/Kestrel Films`, name: "New folder" }));
  });

  it("the Trash asks first, and says when a project is still in use", async () => {
    useProjects.setState({ projects: [{ ...ORIN, progress: "Editing" }] });
    render(<DrivesView />);
    fireEvent.doubleClick(await file("Kestrel Films"));
    await waitFor(async () => expect((await file("Orin and Talia 10.03")).textContent).toContain("Editing"));
    fireEvent.click(within(await menu("Orin and Talia 10.03")).getByRole("menuitem", { name: /^Move to/ }));
    const dlg = await screen.findByRole("dialog");
    expect(within(dlg).getByRole("alert").textContent).toMatch(/Still in use.*Editing/);
    expect(calls("file_trash")).toHaveLength(0);
    fireEvent.click(within(dlg).getByRole("button", { name: /^Move to/ }));
    await waitFor(() => expect(calls("file_trash")[0][1]).toEqual({ paths: [`${DRIVE.path}/Kestrel Films/Orin and Talia 10.03`] }));
    expect(calls("delete_dir_permanently")).toHaveLength(0);
  });

  it("Select picks several with a click each, and acts on all of them", async () => {
    render(<DrivesView />);
    await file("Misc");
    fireEvent.click(screen.getByRole("button", { name: "Select" }));
    fireEvent.click(await file("Misc"));
    fireEvent.click(await file("notes.txt"));
    fireEvent.click(await file("Kestrel Films"));
    fireEvent.click(await file("Kestrel Films"));
    expect(screen.getByText(/selected/).textContent).toBe("2 selected");
    fireEvent.click(screen.getByRole("button", { name: /^Move selected to/ }));
    fireEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: /^Move to/ }));
    await waitFor(() => expect(calls("file_trash")[0][1].paths).toEqual([`${DRIVE.path}/Misc`, `${DRIVE.path}/notes.txt`]));
  });

  it("Shift picks everything up to there, and Done lets go", async () => {
    render(<DrivesView />);
    fireEvent.click(await file("Kestrel Films"));
    fireEvent.click(await file("notes.txt"), { shiftKey: true });
    expect(screen.getByText(/selected/).textContent).toBe("3 selected");
    fireEvent.click(screen.getByRole("button", { name: "Clear selection" }));
    expect(screen.queryByText(/selected/)).toBeNull();
  });

  it("dragging over the list picks what the rectangle touches, also when it starts on a row", async () => {
    render(<DrivesView />);
    await file("notes.txt");
    // The test page has no layout: give the rows places, 40px apart.
    const at = (el: Element, top: number, h: number) => { el.getBoundingClientRect = () => ({ left: 0, right: 600, top, bottom: top + h, width: 600, height: h, x: 0, y: top, toJSON() {} }); };
    at(screen.getByTestId("drive-files"), 0, 400);
    const rows = [...document.querySelectorAll("tr[data-path]")];
    rows.forEach((r, i) => at(r, 100 + i * 40, 40));
    fireEvent.mouseDown(rows[0], { clientX: 50, clientY: 110 });
    fireEvent.mouseMove(window, { clientX: 300, clientY: 165 });
    fireEvent.mouseUp(window);
    expect(screen.getByText(/selected/).textContent).toBe("2 selected");
    expect(rows.map((r) => r.getAttribute("aria-selected"))).toEqual(["true", "true", "false"]);
  });

  it("Back goes to the folder before, wherever it's pressed, and the path shows where you are", async () => {
    useApp.setState({ view: { kind: "home" }, back: [], forward: [] });
    act(() => useApp.getState().showDrives(DRIVE.path));
    render(<DrivesView />);
    fireEvent.doubleClick(await file("Kestrel Films"));
    fireEvent.doubleClick(await file("Selka"));
    await file("cam1.mp4");
    const trail = screen.getByRole("navigation", { name: "Folder" });
    expect(within(trail).getAllByRole("button").map((b) => b.textContent)).toEqual(["Texas 2TB", "Kestrel Films"]);
    expect(within(trail).getByText("Selka").getAttribute("aria-current")).toBe("page");
    act(() => useApp.getState().goBack()); // what the shortcut does
    await file("showreel.mov");
    act(() => useApp.getState().goBack());
    await file("notes.txt");
    act(() => useApp.getState().goBack());
    expect(useApp.getState().view.kind).toBe("home");
  });

  it("files FDM can't show open in their own app; the ones it can open here", async () => {
    tree[DRIVE.path].push(ent(`${DRIVE.path}/HLF.drt`, 8_000_000), ent(`${DRIVE.path}/song.mp3`, 2_000_000));
    const base = invokeMock.getMockImplementation()!;
    invokeMock.mockImplementation((cmd: string, args: any) => cmd === "allow_local_media" ? Promise.resolve({ size: 1, modified: 1 }) : base(cmd, args));
    render(<DrivesView />);
    fireEvent.doubleClick(await file("HLF.drt"));
    await waitFor(() => expect(calls("file_open")[0][1]).toEqual({ path: `${DRIVE.path}/HLF.drt`, app: null }));
    fireEvent.doubleClick(await file("song.mp3"));
    await waitFor(() => expect(calls("allow_local_media")[0][1]).toEqual({ path: `${DRIVE.path}/song.mp3` }));
    expect(calls("file_open")).toHaveLength(1);
  });
});
