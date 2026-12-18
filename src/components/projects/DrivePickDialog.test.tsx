import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";

const invokeMock = vi.fn();
vi.mock("@tauri-apps/api/core", () => ({ invoke: (...a: unknown[]) => invokeMock(...a) }));
vi.mock("@tauri-apps/api/event", () => ({ listen: () => Promise.resolve(() => {}) }));

import { DrivePickDialog } from "./DrivePickDialog";
import { useProjects } from "../../store/projects";
import { useSettings } from "../../store/settings";
import type { NotionProject, ExtDrive } from "../../lib/tauri/projects";
import type { LedgerEntry } from "../../lib/projects/pipeline";

const GB = 1024 ** 3;
const T1: ExtDrive = { name: "Texas 2TB", path: "/Volumes/Texas 2TB", total: 2000 * GB, free: 900 * GB };
const T2: ExtDrive = { name: "Texas 2 2", path: "/Volumes/Texas 2 2", total: 2000 * GB, free: 800 * GB };
const P: NotionProject = {
  id: "p1", name: "Ione & Fenn", client: "Lumen", rawLinks: [], briefLinks: [], accountManagerIds: [], accountManagerNames: [],
  assigneeIds: [], progress: "Not Downloaded", hardDrives: ["Texas 2TB", "Texas 2 2"], sizeGb: null, date: null, url: "u",
};
const OLD: NotionProject = { ...P, id: "p2", name: "Cleo & Taj", progress: "Success", hardDrives: [] };
const ENTRY: LedgerEntry = {
  pageId: "p1", client: "Lumen", couple: "Ione & Fenn", projectDir: "/stage/Lumen/Ione & Fenn",
  sources: [{ url: "u", kind: "other", dir: "/stage/Lumen/Ione & Fenn/x", status: "done" }], drives: {},
};

let responses: Record<string, (args: any) => unknown>;
let successList: NotionProject[] = [];
const calls = (c: string) => invokeMock.mock.calls.filter((x) => x[0] === c);

beforeEach(() => {
  successList = [OLD];
  invokeMock.mockReset();
  responses = {
    list_external_drives: () => [T1, T2],
    compare_project: () => ({ kind: "Missing", srcBytes: 10 }),
    copy_project: () => ({ ok: true, missing: [], sizeMismatch: [], skipped: [], error: null }),
    notion_get_progress: () => "success",
  };
  invokeMock.mockImplementation((cmd: string, args: unknown) => Promise.resolve(responses[cmd]?.(args)));
  useSettings.setState({ notionDbId: "db", projectStaging: "/stage", autoCopy: false, notionWriteBack: false });
  responses.notion_list_projects = (a: { scope?: string }) => (a.scope === "success" ? successList : []);
  useProjects.setState({ projects: [P], successProjects: null, hiddenProjects: null, projectsLoaded: true, loading: false, sources: {}, ledger: { p1: ENTRY }, drives: [T1, T2], error: null, copyProgress: {} });
});

describe("DrivePickDialog", () => {
  it("twin drives: both unchecked, Copy disabled until one is checked; both checked copies twice", async () => {
    const onClose = vi.fn();
    render(<DrivePickDialog project={P} onClose={onClose} />);
    const a = screen.getByRole("checkbox", { name: "Texas 2TB" }) as HTMLInputElement;
    const b = screen.getByRole("checkbox", { name: "Texas 2 2" }) as HTMLInputElement;
    expect(a.checked).toBe(false);
    expect(b.checked).toBe(false);
    const copy = screen.getByRole("button", { name: /^Copy/ }) as HTMLButtonElement;
    expect(copy.disabled).toBe(true);
    fireEvent.click(a);
    fireEvent.click(b);
    expect(copy.disabled).toBe(false);
    fireEvent.click(copy);
    await waitFor(() => expect(calls("copy_project")).toHaveLength(2));
    const dsts = calls("copy_project").map((c) => c[1].dst);
    expect(dsts).toEqual(["/Volumes/Texas 2TB/Lumen/Ione & Fenn", "/Volumes/Texas 2 2/Lumen/Ione & Fenn"]);
    await waitFor(() => expect(onClose).toHaveBeenCalled());
  });

  it("a single connected target is pre-checked", () => {
    useProjects.setState({ drives: [T1] });
    render(<DrivePickDialog project={P} onClose={() => {}} />);
    expect((screen.getByRole("checkbox", { name: "Texas 2TB" }) as HTMLInputElement).checked).toBe(true);
  });

  it("Different compare lists conflicts and offers no overwrite", async () => {
    responses.compare_project = () => ({ kind: "Different", conflicts: ["A001.mov", "B002.mov"] });
    render(<DrivePickDialog project={P} onClose={() => {}} />);
    fireEvent.click(screen.getByRole("checkbox", { name: "Texas 2TB" }));
    fireEvent.click(screen.getByRole("button", { name: /^Copy/ }));
    await screen.findByText(/A001\.mov/);
    expect(screen.getByText(/B002\.mov/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Stop" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /overwrite|replace/i })).toBeNull();
    expect(calls("copy_project")).toHaveLength(0);
  });

  it("only loads Success projects when a drive actually needs space", async () => {
    render(<DrivePickDialog project={P} onClose={() => {}} />);
    fireEvent.click(screen.getByRole("checkbox", { name: "Texas 2TB" }));
    fireEvent.click(screen.getByRole("button", { name: /^Copy/ }));
    await waitFor(() => expect(calls("copy_project")).toHaveLength(1));
    expect(calls("notion_list_projects")).toHaveLength(0);
  });

  it("Identical says Already on <drive> and does not copy", async () => {
    responses.compare_project = () => ({ kind: "Identical" });
    render(<DrivePickDialog project={P} onClose={() => {}} />);
    fireEvent.click(screen.getByRole("checkbox", { name: "Texas 2TB" }));
    fireEvent.click(screen.getByRole("button", { name: /^Copy/ }));
    await screen.findByText(/Already on Texas 2TB/);
    expect(calls("copy_project")).toHaveLength(0);
  });

  describe("need space", () => {
    const tight: ExtDrive = { ...T1, free: 10 * GB };
    beforeEach(() => {
      useProjects.setState({ drives: [tight] });
      responses.list_external_drives = () => [tight];
      responses.compare_project = () => ({ kind: "Subset", missingBytes: 50 * GB });
      responses.drive_project_folders = () => [
        { client: "Lumen", couple: "Cleo and Taj Wedding", path: "/Volumes/Texas 2TB/Lumen/Cleo and Taj Wedding" },
        { client: "Lumen", couple: "Other Couple", path: "/Volumes/Texas 2TB/Lumen/Other Couple" },
      ];
      responses.local_folder_size = () => ({ bytes: 60 * GB, files: 10, folders: 1 });
    });

    it("suggests delivered strong matches with sizes; confirm says permanently; deletes only after confirm", async () => {
      render(<DrivePickDialog project={P} onClose={() => {}} />);
      fireEvent.click(screen.getByRole("button", { name: /^Copy/ }));
      await screen.findByText(/Cleo and Taj Wedding/);
      expect(calls("notion_list_projects").map((c) => c[1].scope).sort()).toEqual(["hidden", "success"]);
      expect(screen.getByText(/60\.00 GB/)).toBeTruthy();
      expect(screen.queryByText(/Other Couple/)).toBeNull();
      expect(calls("delete_dir_permanently")).toHaveLength(0);

      fireEvent.click(screen.getByRole("button", { name: /Delete these and copy/ }));
      await screen.findByText(/permanently deleted/i);
      expect(screen.getByText(/cannot be undone/i)).toBeTruthy();
      expect(screen.getByText(/Cleo and Taj Wedding/)).toBeTruthy();
      expect(calls("delete_dir_permanently")).toHaveLength(0);

      responses.delete_dir_permanently = () => {
        responses.list_external_drives = () => [{ ...tight, free: 70 * GB }];
        return undefined;
      };
      fireEvent.click(screen.getByRole("button", { name: /Permanently delete/ }));
      await waitFor(() => expect(calls("delete_dir_permanently")).toHaveLength(1));
      expect(calls("delete_dir_permanently")[0][1]).toEqual({
        path: "/Volumes/Texas 2TB/Lumen/Cleo and Taj Wedding", allowedRoot: "/Volumes/Texas 2TB",
      });
      await waitFor(() => expect(calls("copy_project")).toHaveLength(1));
    });

    it("needs the shortfall incl. margin, shows the card's client, and refuses the delete when Notion is no longer success", async () => {
      responses.notion_get_progress = () => "Editing";
      render(<DrivePickDialog project={P} onClose={() => {}} />);
      fireEvent.click(screen.getByRole("button", { name: /^Copy/ }));
      await screen.findByText(/41\.00 GB more needed/);
      fireEvent.click(await screen.findByRole("button", { name: /Delete these and copy/ }));
      const dlg = await screen.findByRole("dialog");
      expect(dlg.textContent).toContain("Cleo & Taj (Lumen)");
      fireEvent.click(screen.getByRole("button", { name: /Permanently delete/ }));
      await screen.findByText(/"Editing" in Notion now/);
      expect(calls("notion_get_progress")[0][1]).toEqual({ pageId: "p2" });
      expect(calls("delete_dir_permanently")).toHaveLength(0);
      expect(calls("copy_project")).toHaveLength(0);
    });

    it("re-checks each suggestion is still safe right before deleting it", async () => {
      render(<DrivePickDialog project={P} onClose={() => {}} />);
      fireEvent.click(screen.getByRole("button", { name: /^Copy/ }));
      fireEvent.click(await screen.findByRole("button", { name: /Delete these and copy/ }));
      await screen.findByText(/permanently deleted/i);
      // Meanwhile an active project with the same couple appears: the folder is ambiguous now.
      useProjects.setState({ projects: [P, { ...OLD, id: "p9", progress: "Editing" }] });
      fireEvent.click(screen.getByRole("button", { name: /Permanently delete/ }));
      await screen.findByText(/no longer safe to delete/);
      expect(calls("delete_dir_permanently")).toHaveLength(0);
      expect(calls("copy_project")).toHaveLength(0);
    });

    it("never suggests a folder that also strongly matches the project being copied", async () => {
      // A same-named Success project exists, so the folder may well hold THIS project's data.
      successList = [OLD, { ...OLD, id: "p3", name: "Ione & Fenn", client: "Other" }];
      responses.drive_project_folders = () => [
        { client: "Elsewhere", couple: "Ione and Fenn Wedding", path: "/Volumes/Texas 2TB/Elsewhere/Ione and Fenn Wedding" },
      ];
      render(<DrivePickDialog project={P} onClose={() => {}} />);
      fireEvent.click(screen.getByRole("button", { name: /^Copy/ }));
      await screen.findByText(/Not enough space even after deleting Success projects/);
      expect(screen.queryByRole("button", { name: /Delete these/ })).toBeNull();
      expect(calls("local_folder_size")).toHaveLength(0);
    });

    it("ambiguity spans the active list too: a same-named ACTIVE project blocks the suggestion", async () => {
      useProjects.setState({ projects: [P, { ...OLD, id: "p4", name: "Cleo & Taj", progress: "Editing" }] });
      render(<DrivePickDialog project={P} onClose={() => {}} />);
      fireEvent.click(screen.getByRole("button", { name: /^Copy/ }));
      await screen.findByText(/Not enough space even after deleting Success projects/);
      expect(screen.queryByRole("button", { name: /Delete these/ })).toBeNull();
    });

    it("refuses to suggest deletions until the active list has loaded", async () => {
      useProjects.setState({ projects: [], projectsLoaded: false });
      render(<DrivePickDialog project={P} onClose={() => {}} />);
      fireEvent.click(screen.getByRole("button", { name: /^Copy/ }));
      await screen.findByText(/haven't finished loading/);
      expect(screen.queryByRole("button", { name: /Delete these/ })).toBeNull();
      expect(calls("local_folder_size")).toHaveLength(0);
    });

    it("never suggests a project that is not Success", async () => {
      successList = [{ ...OLD, progress: "Editing" }];
      render(<DrivePickDialog project={P} onClose={() => {}} />);
      fireEvent.click(screen.getByRole("button", { name: /^Copy/ }));
      await screen.findByText(/Not enough space even after deleting Success projects/);
      expect(screen.queryByRole("button", { name: /Delete these/ })).toBeNull();
    });

    it("says so when even deleting everything eligible is not enough", async () => {
      responses.local_folder_size = () => ({ bytes: 5 * GB, files: 1, folders: 0 });
      render(<DrivePickDialog project={P} onClose={() => {}} />);
      fireEvent.click(screen.getByRole("button", { name: /^Copy/ }));
      await screen.findByText(/Not enough space even after deleting Success projects/);
    });
  });
});
