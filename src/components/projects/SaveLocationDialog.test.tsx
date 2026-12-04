import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor, within } from "@testing-library/react";

vi.mock("@tauri-apps/api/core", () => ({ invoke: () => Promise.resolve(undefined) }));
const picker = vi.hoisted(() => ({ next: "/Users/zz/Desktop" as string | null }));
vi.mock("../../store/file-picker", () => ({ pickFolder: vi.fn(async () => picker.next) }));

import { ActionButton, startPending } from "./ActionButton";
import { useProjects } from "../../store/projects";
import { useSettings } from "../../store/settings";
import type { NotionProject } from "../../lib/tauri/projects";

const P: NotionProject = {
  id: "a", name: "Maya & Zach 13 Film", client: "Luke Bernardi", rawLinks: ["https://wetransfer.com/downloads/x"], briefLinks: [],
  accountManagerIds: [], accountManagerNames: [], assigneeIds: [], progress: "Not Downloaded", hardDrives: [], sizeGb: null, date: null, url: "u",
};
const ACTION = { kind: "download" as const, label: "Download" };
let beginProject: ReturnType<typeof vi.fn>;
let startSource: ReturnType<typeof vi.fn>;

beforeEach(() => {
  localStorage.clear();
  beginProject = vi.fn(async () => {});
  startSource = vi.fn(async () => {});
  useProjects.setState({ ledger: {}, beginProject, startSource } as never);
  useSettings.setState({ saveLocations: [], lastLocationId: "", postLocationNote: true });
});

describe("choosing where a project downloads", () => {
  it("the first Download asks where; a new PC + folder is saved and the download starts there", async () => {
    render(<ActionButton action={ACTION} p={P} entry={undefined} sources={P.rawLinks} onChooseDrive={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: "Download" }));
    const dlg = screen.getByRole("dialog");
    expect(startSource).not.toHaveBeenCalled();
    fireEvent.change(within(dlg).getByRole("textbox", { name: "PC name" }), { target: { value: "PC1" } });
    fireEvent.click(within(dlg).getByRole("button", { name: "Choose folder…" }));
    await waitFor(() => expect(within(dlg).getByText(/PC1 > Desktop > Luke Bernardi > Maya & Zach 13 Film/)).toBeTruthy());
    fireEvent.click(within(dlg).getByRole("button", { name: "Start download" }));
    await waitFor(() => expect(startSource).toHaveBeenCalledWith(P, P.rawLinks[0]));
    expect(beginProject).toHaveBeenCalledWith(P, expect.objectContaining({ pc: "PC1", path: "/Users/zz/Desktop" }), true);
    expect(useSettings.getState().saveLocations).toEqual([expect.objectContaining({ pc: "PC1", path: "/Users/zz/Desktop" })]);
  });

  it("pre-selects the last location and can skip the Notion note", async () => {
    useSettings.setState({ saveLocations: [{ id: "l1", pc: "PC2", path: "/Users/zz/Footage" }], lastLocationId: "l1" });
    render(<ActionButton action={ACTION} p={P} entry={undefined} sources={P.rawLinks} onChooseDrive={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: "Download" }));
    const dlg = screen.getByRole("dialog");
    expect((within(dlg).getByRole("combobox", { name: "Location" }) as HTMLSelectElement).value).toBe("l1");
    fireEvent.click(within(dlg).getByRole("checkbox", { name: /Add this to the Notion card/ }));
    fireEvent.click(within(dlg).getByRole("button", { name: "Start download" }));
    await waitFor(() => expect(beginProject).toHaveBeenCalledWith(P, expect.objectContaining({ id: "l1" }), false));
  });

  it("a project already started downloads more links without asking again", async () => {
    const entry = { pageId: "a", client: "Luke Bernardi", couple: P.name, projectDir: "/x", drives: {}, sources: [{ url: P.rawLinks[0], kind: "wetransfer" as const, dir: "", status: "todo" as const }] };
    render(<ActionButton action={ACTION} p={P} entry={entry} sources={P.rawLinks} onChooseDrive={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: "Download" }));
    await waitFor(() => expect(startSource).toHaveBeenCalled());
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("a project just placed in a location (no links started yet) starts all its links", async () => {
    const entry = { pageId: "a", client: "Luke Bernardi", couple: P.name, projectDir: "/x", drives: {}, sources: [] };
    await startPending(P, entry, P.rawLinks);
    expect(startSource).toHaveBeenCalledWith(P, P.rawLinks[0]);
  });
});
