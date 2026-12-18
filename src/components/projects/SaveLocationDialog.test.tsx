import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor, within } from "@testing-library/react";

vi.mock("@tauri-apps/api/core", () => ({ invoke: () => Promise.resolve(undefined) }));
const picker = vi.hoisted(() => ({ next: "/Users/zz/Desktop" as string | null }));
vi.mock("../../store/file-picker", () => ({ pickFolder: vi.fn(async () => picker.next) }));

import { ActionButton, startPending } from "./ActionButton";
import { useProjects } from "../../store/projects";
import { useSettings } from "../../store/settings";
import type { NotionProject } from "../../lib/tauri/projects";

const WT = "https://wetransfer.com/downloads/x";
const DBX = "https://www.dropbox.com/scl/fo/abc/xyz?rlkey=k";
const GD = "https://drive.google.com/drive/folders/abc";
const P: NotionProject = {
  id: "a", name: "Elsie & Milo 13 Film", client: "Luke Bernardi", rawLinks: [WT], briefLinks: [],
  accountManagerIds: [], accountManagerNames: [], assigneeIds: [], progress: "Not Downloaded", hardDrives: [], sizeGb: null, date: null, url: "u",
};
const TWO = { ...P, rawLinks: [GD], briefLinks: [DBX] };
const ACTION = { kind: "download" as const, label: "Download" };
let beginProject: ReturnType<typeof vi.fn>;
let startSource: ReturnType<typeof vi.fn>;
let addToDropbox: ReturnType<typeof vi.fn>;
let skipSources: ReturnType<typeof vi.fn>;

beforeEach(() => {
  localStorage.clear();
  beginProject = vi.fn(async () => {});
  startSource = vi.fn(async () => {});
  addToDropbox = vi.fn(async () => {});
  skipSources = vi.fn();
  useProjects.setState({ ledger: {}, beginProject, startSource, addToDropbox, skipSources } as never);
  useSettings.setState({ saveLocations: [], lastLocationId: "", postLocationNote: true });
});

const openFor = (p: NotionProject, sources: string[]) => {
  render(<ActionButton action={ACTION} p={p} entry={undefined} sources={sources} onChooseDrive={() => {}} />);
  fireEvent.click(screen.getByRole("button", { name: "Download" }));
  return screen.getByRole("dialog");
};

describe("starting a project's download", () => {
  it("asks where: a new PC + folder is saved and the download starts there", async () => {
    const dlg = openFor(P, [WT]);
    expect(startSource).not.toHaveBeenCalled();
    fireEvent.change(within(dlg).getByRole("textbox", { name: "PC name" }), { target: { value: "PC1" } });
    fireEvent.click(within(dlg).getByRole("button", { name: "Choose folder…" }));
    await waitFor(() => expect(within(dlg).getByText(/PC1 > Desktop > Luke Bernardi > Elsie & Milo 13 Film/)).toBeTruthy());
    fireEvent.click(within(dlg).getByRole("button", { name: "Download" }));
    await waitFor(() => expect(startSource).toHaveBeenCalledWith(P, WT));
    expect(beginProject).toHaveBeenCalledWith(P, expect.objectContaining({ pc: "PC1", path: "/Users/zz/Desktop" }), true);
    expect(useSettings.getState().saveLocations).toEqual([expect.objectContaining({ pc: "PC1", path: "/Users/zz/Desktop" })]);
  });

  it("asks which links when there's more than one; an unticked link is skipped", async () => {
    useSettings.setState({ saveLocations: [{ id: "l1", pc: "PC2", path: "/Users/zz/Footage" }], lastLocationId: "l1" });
    const dlg = openFor(TWO, [GD, DBX]);
    const links = within(dlg).getByRole("group", { name: "What to download" });
    expect(within(links).getByText(/same footage/)).toBeTruthy(); // Drive + Dropbox: hint it may be twice
    fireEvent.click(within(links).getByRole("checkbox", { name: /Dropbox/ }));
    fireEvent.click(within(dlg).getByRole("button", { name: "Download 1 link" }));
    await waitFor(() => expect(startSource).toHaveBeenCalledWith(TWO, GD));
    expect(addToDropbox).not.toHaveBeenCalled();
    expect(skipSources).toHaveBeenCalledWith(TWO, [DBX]);
  });

  it("pre-selects the last location and can skip the Notion note", async () => {
    useSettings.setState({ saveLocations: [{ id: "l1", pc: "PC2", path: "/Users/zz/Footage" }], lastLocationId: "l1" });
    const dlg = openFor(P, [WT]);
    expect((within(dlg).getByRole("radio", { name: /PC2 > Footage/ }) as HTMLInputElement).checked).toBe(true);
    fireEvent.click(within(dlg).getByRole("switch", { name: /Add the location to the Notion card/ }));
    fireEvent.click(within(dlg).getByRole("button", { name: "Download" }));
    await waitFor(() => expect(beginProject).toHaveBeenCalledWith(P, expect.objectContaining({ id: "l1" }), false));
  });

  it("nothing ticked: can't start", () => {
    useSettings.setState({ saveLocations: [{ id: "l1", pc: "PC2", path: "/Users/zz/Footage" }], lastLocationId: "l1" });
    const dlg = openFor(TWO, [GD, DBX]);
    for (const c of within(dlg).getAllByRole("checkbox")) fireEvent.click(c);
    expect((within(dlg).getByRole("button", { name: /^Download/ }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("a project already started downloads more links without asking again", async () => {
    const entry = { pageId: "a", client: "Luke Bernardi", couple: P.name, projectDir: "/x", drives: {}, sources: [{ url: WT, kind: "wetransfer" as const, dir: "", status: "todo" as const }] };
    render(<ActionButton action={ACTION} p={P} entry={entry} sources={[WT]} onChooseDrive={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: "Download" }));
    await waitFor(() => expect(startSource).toHaveBeenCalled());
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("a project just placed in a location (no links started yet) starts all its links", async () => {
    const entry = { pageId: "a", client: "Luke Bernardi", couple: P.name, projectDir: "/x", drives: {}, sources: [] };
    await startPending(P, entry, [WT]);
    expect(startSource).toHaveBeenCalledWith(P, WT);
  });

  it("link groups in the dialog fold open and closed", () => {
    useSettings.setState({ saveLocations: [{ id: "l1", pc: "PC2", path: "/Users/zz/Footage" }], lastLocationId: "l1" });
    const dlg = openFor(TWO, [GD, DBX]);
    const brief = within(dlg).getByRole("button", { name: /Brief/ });
    expect(brief.getAttribute("aria-expanded")).toBe("true");
    fireEvent.click(brief);
    expect(brief.getAttribute("aria-expanded")).toBe("false");
    expect(within(dlg).queryByRole("checkbox", { name: /Dropbox/ })).toBeNull();
    // A folded group still downloads what's ticked in it.
    expect(within(dlg).getByRole("button", { name: "Download 2 links" })).toBeTruthy();
  });

  it("says under each Drive link whether it's already in your Google accounts", async () => {
    const hit = { accountId: "drive_b", accountLabel: "Filmsbynorthgate", path: "Shared/Mallorey", name: "Mallorey" };
    useProjects.setState({ checkLink: vi.fn(async (_p: unknown, u: string) => (u === GD ? { provider: "drive", exact: hit, byName: [] } : null)) } as never);
    useSettings.setState({ saveLocations: [{ id: "l1", pc: "PC2", path: "/Users/zz/Footage" }], lastLocationId: "l1" });
    const dlg = openFor(TWO, [GD, DBX]);
    expect(await within(dlg).findByText(/Already in Filmsbynorthgate/)).toBeTruthy();
  });
});
