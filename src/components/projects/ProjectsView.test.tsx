import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor, within, act } from "@testing-library/react";

import { forgetKept } from "../../lib/kept";

const invokeMock = vi.fn();
vi.mock("@tauri-apps/api/core", () => ({ invoke: (...a: unknown[]) => invokeMock(...a) }));
vi.mock("@tauri-apps/api/event", () => ({ listen: () => Promise.resolve(() => {}) }));
vi.mock("../../store/file-picker", () => ({ pickFolder: vi.fn(), pickOpen: vi.fn(), pickSave: vi.fn() }));

import { ProjectsView } from "./ProjectsView";
import { useToasts } from "../../store/toast";
import { useProjects, cancelDropboxPolls } from "../../store/projects";
import { useSettings } from "../../store/settings";
import { useApp } from "../../store/app";
import { useHistory } from "../../store/history";
import { usePreview } from "../../store/preview";
import type { NotionProject, ExtDrive } from "../../lib/tauri/projects";

const DBX = "https://www.dropbox.com/scl/fo/abc123/xyz?rlkey=k&dl=0";
const OHIO: ExtDrive = { name: "Ohio 8TB", path: "/Volumes/Ohio 8TB", total: 8e12, free: 2e12 };

const mk = (over: Partial<NotionProject>): NotionProject => ({
  id: "p1", name: "Ione & Fenn", client: "Lumen Media", rawLinks: [], briefLinks: [],
  accountManagerIds: [], accountManagerNames: [], assigneeIds: [], progress: "Not Downloaded",
  hardDrives: [], sizeGb: null, date: null, url: "https://notion.so/p1", ...over,
});

function seed(projects: NotionProject[], extra: Partial<ReturnType<typeof useProjects.getState>> = {}) {
  const sources: Record<string, string[]> = {};
  for (const p of projects) sources[p.id] = [...p.rawLinks, ...p.briefLinks];
  useProjects.setState({
    projects, sources, ledger: {}, drives: [OHIO], scans: {}, commentAuthors: {}, commentsKnown: {},
    successProjects: [], hiddenProjects: [], loading: false, error: null, projectsLoaded: true,
    lastSync: { at: new Date().toISOString(), changed: 0, full: false }, ...extra,
  });
}

beforeEach(() => {
  forgetKept();
  invokeMock.mockReset();
  invokeMock.mockImplementation((cmd: string) =>
    Promise.resolve(cmd === "list_external_drives" ? [OHIO] : cmd === "drive_project_folders" ? useProjects.getState().scans[OHIO.path] ?? [] : undefined),
  );
  useSettings.setState({ notionDbId: "fe9df8c79660474bb91ea2b1c0d5a3f4", projectStaging: "/tmp/fdm-staging" });
});
afterEach(() => cancelDropboxPolls());

describe("Projects page", () => {
  it("finds a finished project of any age by searching, and lists only the last 30 days otherwise", () => {
    const old = new Date(Date.now() - 60 * 86_400_000).toISOString();
    seed([mk({ id: "a", name: "Mia & Leo" })], { successProjects: [mk({ id: "s", name: "Wynne & Bram", client: "Kestrel Films", progress: "success", lastEdited: old })] });
    render(<ProjectsView />);
    expect(screen.queryByText("Wynne & Bram")).toBeNull();
    const box = screen.getByRole("textbox", { name: "Search projects" });
    fireEvent.change(box, { target: { value: "kestrel" } });
    expect(screen.getAllByText("Wynne & Bram").length).toBeGreaterThan(0);
    expect(screen.queryByText("No projects match")).toBeNull();
    fireEvent.change(box, { target: { value: "" } });
    expect(screen.queryByText("Wynne & Bram")).toBeNull();
  });

  it("only the project list scrolls; the step cards and search stay put", () => {
    seed([mk({ id: "a", rawLinks: [DBX] })]);
    render(<ProjectsView />);
    const list = screen.getByRole("region", { name: "Project list" });
    expect(list.className).toMatch(/overflow-y-auto/);
    expect(list.contains(screen.getByRole("navigation", { name: "Project steps" }))).toBe(false);
    expect(list.contains(screen.getByRole("textbox", { name: "Search projects" }))).toBe(false);
    // Nothing above the list scrolls with it.
    const strip = screen.getByRole("navigation", { name: "Project steps" });
    expect(strip.closest(".overflow-y-auto")).toBeNull();
  });

  it("counts each step from Notion status and FDM work", () => {
    seed(
      [
        mk({ id: "a", rawLinks: [DBX] }),
        mk({ id: "b", name: "Cleo & Taj", rawLinks: [DBX] }),
        mk({ id: "c", name: "Ivy & Max", progress: "Downloaded" }),
        mk({ id: "d", name: "Rose & Cam", progress: "In Progress" }),
        mk({ id: "e", name: "Nora & Eli", progress: "Downloaded" }),
      ],
      { ledger: { e: { pageId: "e", client: "Lumen Media", couple: "Nora & Eli", projectDir: "/s", sources: [{ url: DBX, kind: "dropbox", dir: "/s/a", status: "queued" }], drives: {} } } },
    );
    render(<ProjectsView />);
    const strip = screen.getByRole("navigation", { name: "Project steps" });
    expect(within(strip).getByRole("button", { name: /To download.*2/ })).toBeTruthy();
    expect(within(strip).getByRole("button", { name: /In FDM.*1/ })).toBeTruthy();
    expect(within(strip).getByRole("button", { name: /On drive.*1/ })).toBeTruthy();
    expect(within(strip).getByRole("button", { name: /With the editor.*1/ })).toBeTruthy();
  });

  it("a Notion-Downloaded card has no Download button and shows where it is", () => {
    seed([mk({ id: "c", name: "Wynne & Bram", client: "Kestrel Films", progress: "Downloaded", rawLinks: [DBX], hardDrives: ["Ohio 8TB"] })], {
      scans: { [OHIO.path]: [{ client: "Kestrel films", couple: "Wynne and Bram 30-9", path: "/Volumes/Ohio 8TB/Kestrel films/Wynne and Bram 30-9" }] },
    });
    render(<ProjectsView />);
    const row = screen.getByRole("button", { name: /Wynne & Bram/ });
    expect(within(row).queryByText("Download")).toBeNull();
    expect(within(row).queryByText("Add to Dropbox")).toBeNull();
    expect(within(row).getByText("On Ohio 8TB")).toBeTruthy();
  });

  it("an approved card whose last download failed sits under Approved with no Download", () => {
    seed([mk({ id: "a", name: "Ivy & Max", progress: "approved", rawLinks: [DBX] })], {
      ledger: { a: { pageId: "a", client: "Lumen Media", couple: "Ivy & Max", projectDir: "/s", sources: [{ url: DBX, kind: "dropbox", dir: "/s/a", status: "failed" }], drives: {} } },
    });
    render(<ProjectsView />);
    const section = screen.getByRole("region", { name: "Approved" });
    const row = within(section).getByRole("button", { name: /Ivy & Max/ });
    expect(within(row).queryByText("Download")).toBeNull();
    expect(within(row).queryByText("Add to Dropbox")).toBeNull();
    expect(within(row).queryByText("Last download didn't finish")).toBeNull();
  });

  it("a Not Downloaded card whose footage is already on its drive shows On drive, not Download", () => {
    seed([mk({ id: "c", name: "Wynne & Bram", client: "Kestrel Films", rawLinks: [DBX], hardDrives: ["Ohio 8TB"] })], {
      scans: { [OHIO.path]: [{ client: "Kestrel films", couple: "Wynne and Bram 30-9", path: "/Volumes/Ohio 8TB/Kestrel films/Wynne and Bram 30-9" }] },
    });
    render(<ProjectsView />);
    const section = screen.getByRole("region", { name: "On drive" });
    const row = within(section).getByRole("button", { name: /Wynne & Bram/ });
    expect(within(row).queryByText("Add to Dropbox")).toBeNull();
    expect(within(row).getAllByText("On Ohio 8TB").length).toBeGreaterThan(0);
  });

  it("a card waiting for review offers to review the render uploaded for it", () => {
    seed([mk({ id: "r", name: "Vada & Corin", progress: "First done" })]);
    useHistory.setState({ uploads: [{ jobId: 1, name: "VADA & CORIN HLF FINAL.mp4", accountId: "dropbox_marlin", dest: "Renders", size: 1e9, status: "success", at: Date.now() }] });
    render(<ProjectsView />);
    const section = screen.getByRole("region", { name: "Needs review" });
    const row = within(section).getByRole("button", { name: /Vada & Corin/ });
    fireEvent.click(within(row).getByRole("button", { name: /Review VADA & CORIN HLF FINAL.mp4/ }));
    expect(usePreview.getState().current?.target.path).toBe("Renders/VADA & CORIN HLF FINAL.mp4");
    useHistory.setState({ uploads: [] });
  });

  it("before download, the drive is shown as the target, not as missing footage", () => {
    seed([mk({ id: "a", name: "Mia & Leo", rawLinks: [DBX], hardDrives: ["Ohio 8TB"] })], { scans: { [OHIO.path]: [] } });
    render(<ProjectsView />);
    const row = screen.getByRole("button", { name: /Mia & Leo/ });
    expect(within(row).getByText("→ Ohio 8TB")).toBeTruthy();
    expect(within(row).queryByText(/Not found/)).toBeNull();
  });

  it("an unsupported link offers Open link; a Dropbox link offers Add to Dropbox", () => {
    seed([mk({ id: "a", name: "Wynne & Bram", rawLinks: ["https://mab.to/t/x"] }), mk({ id: "b", name: "Rose & Cam", rawLinks: [DBX] })]);
    render(<ProjectsView />);
    expect(within(screen.getByRole("button", { name: /Wynne & Bram/ })).getByText("Open link")).toBeTruthy();
    expect(within(screen.getByRole("button", { name: /Rose & Cam/ })).getByText("Add to Dropbox")).toBeTruthy();
  });

  it("explains a missing link: checking comments first, then none in Notion", () => {
    seed([mk({ id: "a", name: "Verity & Ned" })], { commentsKnown: { a: false } });
    const { unmount } = render(<ProjectsView />);
    expect(screen.getByText("Checking comments…")).toBeTruthy();
    unmount();
    seed([mk({ id: "a", name: "Verity & Ned" })], { commentsKnown: { a: true } });
    render(<ProjectsView />);
    expect(screen.getByText("No download link in Notion yet")).toBeTruthy();
  });

  describe("Sync", () => {
    const real = useProjects.getState().sync;
    afterEach(() => useProjects.setState({ sync: real }));

    it("a click syncs what changed and says how it went", async () => {
      let done!: () => void;
      const sync = vi.fn(() => new Promise<void>((r) => (done = () => {
        useProjects.setState({ loading: false, error: null, lastSync: { at: new Date().toISOString(), changed: 3, full: false } });
        r();
      })));
      seed([mk({ id: "a" })], { sync } as never);
      render(<ProjectsView />);
      const btn = screen.getByRole("button", { name: "Sync Notion" });
      expect(btn.className).toMatch(/\bprimary\b/); // the blue button
      fireEvent.click(btn);
      expect(sync).toHaveBeenCalledWith();
      // Busy while it runs, even when saved results are already on screen (loading stays false).
      await waitFor(() => expect(btn.getAttribute("data-fb")).toBe("loading"));
      await act(async () => done());
      await waitFor(() => expect(btn.getAttribute("data-fb")).toBe("done"));
      expect(useToasts.getState().toasts.slice(-1)[0]?.message).toMatch(/Synced with Notion · 3 cards changed/);
    });

    it("hovering the button says what the sync is doing right now", async () => {
      const sync = vi.fn(() => new Promise<void>(() => {}));
      seed([mk({ id: "a" })], { sync } as never);
      render(<ProjectsView />);
      const btn = screen.getByRole("button", { name: "Sync Notion" });
      fireEvent.click(btn);
      await waitFor(() => expect(btn.getAttribute("data-tip")).toBe("Asking Notion what changed…"));
      act(() => useProjects.setState({ listProgress: { pages: 2, clientsDone: 0, clientsTotal: 0 } }));
      expect(btn.getAttribute("data-tip")).toBe("Reading changed cards: 2 so far…");
      act(() => useProjects.setState({ listProgress: { pages: 2, clientsDone: 3, clientsTotal: 7 } }));
      expect(btn.getAttribute("data-tip")).toBe("Looking up clients 3 of 7…");
    });

    it("a failed sync says so", async () => {
      const sync = vi.fn(async () => useProjects.setState({ loading: false, error: "Couldn't reach Notion." }));
      seed([mk({ id: "a" })], { sync } as never);
      render(<ProjectsView />);
      fireEvent.click(screen.getByRole("button", { name: "Sync Notion" }));
      await waitFor(() => expect(useToasts.getState().toasts.slice(-1)[0]).toMatchObject({ type: "error" }));
      expect(String(useToasts.getState().toasts.slice(-1)[0]?.message)).toMatch(/Couldn't reach Notion/);
    });

    it("Full resync lives in the Sync button's menu, not in the sidebar", () => {
      const sync = vi.fn(async () => {});
      seed([mk({ id: "a" })], { sync } as never);
      render(<ProjectsView />);
      expect(within(screen.getByRole("complementary", { name: "Overview" })).queryByText("Full resync")).toBeNull();
      fireEvent.click(screen.getByRole("button", { name: "More sync options" }));
      fireEvent.click(screen.getByRole("menuitem", { name: /Full resync/ }));
      expect(sync).toHaveBeenCalledWith({ full: true });
    });

    it("a Full resync spins the button; its progress shows only in the pill, not under the title too", () => {
      seed([mk({ id: "a" })], { syncing: "full", listProgress: { pages: 140, clientsDone: 0, clientsTotal: 0 } } as never);
      render(<ProjectsView />);
      expect(screen.getByRole("button", { name: "Sync Notion" }).getAttribute("data-fb")).toBe("loading");
      expect(screen.queryByText(/Reading every card from Notion/)).toBeNull();
      act(() => useProjects.setState({ syncing: null, listProgress: null } as never));
    });
  });

  it("the details panel's content animates in each time it changes (not popping in)", () => {
    seed([mk({ id: "a", name: "Wynne & Bram" }), mk({ id: "b", name: "Ivy & Max" })]);
    render(<ProjectsView />);
    const first = screen.getByRole("complementary", { name: "Overview" }).closest(".panel-swap");
    expect(first).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Wynne & Bram/ }));
    const second = screen.getByRole("complementary", { name: "Project details" }).closest(".panel-swap");
    expect(second).toBeTruthy();
    expect(second).not.toBe(first); // a fresh element, so the entrance plays again
    fireEvent.click(screen.getByRole("button", { name: /Ivy & Max/ }));
    expect(screen.getByRole("complementary", { name: "Project details" }).closest(".panel-swap")).not.toBe(second);
  });

  it("Open in Notion opens the card in the browser (a plain web link does nothing in the app)", () => {
    seed([mk({ id: "a", name: "Wynne & Bram", url: "https://www.notion.so/Wynne-Bram-abc" })]);
    render(<ProjectsView />);
    fireEvent.click(screen.getByRole("button", { name: /Wynne & Bram/ }));
    const panel = screen.getByRole("complementary", { name: "Project details" });
    fireEvent.click(within(panel).getByRole("button", { name: "Open in Notion" }));
    expect(invokeMock).toHaveBeenCalledWith("open_notion_link", { url: "https://www.notion.so/Wynne-Bram-abc" });
  });

  it("opens details with each link's source and who posted it", async () => {
    seed([mk({ id: "a", name: "Wynne & Bram", client: "Kestrel Films", hardDrives: ["Ohio 8TB"] })], {
      sources: { a: ["https://mab.to/t/x"] }, commentAuthors: { a: { "https://mab.to/t/x": "Shayan Ismail" } },
    });
    render(<ProjectsView />);
    fireEvent.click(screen.getByRole("button", { name: /Wynne & Bram/ }));
    const panel = screen.getByRole("complementary", { name: "Project details" });
    // Links are grouped by where they came from on the card; a comment link names who posted it.
    const comments = within(panel).getByRole("group", { name: "Comments" });
    expect(within(comments).getByText(/Shayan Ismail/)).toBeTruthy();
    // Before the download starts the folder isn't chosen yet; the drive destination is known.
    expect(within(panel).getByText(/choose the PC and folder when you start the download/)).toBeTruthy();
    expect(within(panel).getAllByText(/Kestrel Films\/Wynne & Bram/)).toHaveLength(1);
    expect(within(panel).getByText(/Ohio 8TB\/Kestrel Films\/Wynne & Bram/)).toBeTruthy();
  });

  describe("a Google Drive link in the details", () => {
    const GD = "https://drive.google.com/drive/folders/abc123";
    const HIT = { accountId: "drive_b", accountLabel: "Filmsbynorthgate", path: "Shared/Jude & Rowan", name: "Jude & Rowan" };
    const real = useProjects.getState();
    afterEach(() => useProjects.setState({ startSource: real.startSource, useDriveFolder: real.useDriveFolder, useSharedLink: real.useSharedLink, checkLink: real.checkLink }));
    const open = (src: Record<string, unknown>, actions: Record<string, unknown> = {}) => {
      seed([mk({ id: "a", name: "Jude and Rowan Wedding", client: "SHO Films" })], {
        ...actions,
        sources: { a: [GD] },
        ledger: { a: { pageId: "a", client: "SHO Films", couple: "Jude and Rowan Wedding", projectDir: "/s", drives: {}, sources: [{ url: GD, kind: "drive", dir: "", ...src }] } } as never,
      });
      render(<ProjectsView />);
      fireEvent.click(screen.getByRole("button", { name: /Jude and Rowan Wedding/ }));
      return screen.getByRole("complementary", { name: "Project details" });
    };

    it("asks about a same-named folder in your accounts, with a way to use the link instead", () => {
      const useDriveFolder = vi.fn(async () => {});
      const useSharedLink = vi.fn(async () => {});
      const panel = open({ status: "todo", choices: [HIT] }, { useDriveFolder, useSharedLink });
      expect(within(panel).getByText(/Found “Jude & Rowan” in Filmsbynorthgate/)).toBeTruthy();
      fireEvent.click(within(panel).getByRole("button", { name: "Download this folder" }));
      expect(useDriveFolder).toHaveBeenCalledWith(expect.objectContaining({ id: "a" }), GD, HIT);
      fireEvent.click(within(panel).getByRole("button", { name: "Use the link instead" }));
      expect(useSharedLink).toHaveBeenCalled();
    });

    it("checks on its own whether a Drive link's folder is already in your accounts", async () => {
      const checkLink = vi.fn(async () => ({ provider: "drive", exact: HIT, byName: [] }));
      seed([mk({ id: "a", name: "Jude and Rowan Wedding", client: "SHO Films", rawLinks: [GD] })], { checkLink } as never);
      render(<ProjectsView />);
      fireEvent.click(screen.getByRole("button", { name: /Jude and Rowan Wedding/ }));
      const panel = screen.getByRole("complementary", { name: "Project details" });
      expect(await within(panel).findByText(/Already in Filmsbynorthgate/)).toBeTruthy();
      expect(checkLink).toHaveBeenCalledWith(expect.objectContaining({ id: "a" }), GD);
    });

    it("checks Dropbox links too, against your Dropbox accounts", async () => {
      const DB = "https://www.dropbox.com/scl/fo/0qcsp5pgah/x?rlkey=k";
      const checkLink = vi.fn(async () => ({ provider: "dropbox", exact: null, byName: [] }));
      seed([mk({ id: "a", name: "Jude and Rowan Wedding", rawLinks: [DB] })], { checkLink } as never);
      render(<ProjectsView />);
      fireEvent.click(screen.getByRole("button", { name: /Jude and Rowan Wedding/ }));
      const panel = screen.getByRole("complementary", { name: "Project details" });
      expect(await within(panel).findByText("Not in your Dropbox accounts yet")).toBeTruthy();
    });

    it("a same-couple folder found in your accounts can be downloaded from there", async () => {
      const DB = "https://www.dropbox.com/scl/fo/0qcsp5pgah/x?rlkey=k";
      const FOUND = { accountId: "dropbox_f", accountLabel: "Filmsbynorthgate", path: "Elsie & Milo", name: "Elsie & Milo" };
      const useDriveFolder = vi.fn(async () => {});
      seed([mk({ id: "a", name: "Elsie & Milo 13 Film", rawLinks: [DB] })], {
        checkLink: vi.fn(async () => ({ provider: "dropbox", exact: null, byName: [FOUND] })), useDriveFolder,
        ledger: { a: { pageId: "a", client: "c", couple: "Elsie & Milo 13 Film", projectDir: "/x", drives: {}, sources: [] } },
      } as never);
      render(<ProjectsView />);
      fireEvent.click(screen.getByRole("button", { name: /Elsie & Milo 13 Film/ }));
      const panel = screen.getByRole("complementary", { name: "Project details" });
      expect(await within(panel).findByText(/A folder named “Elsie & Milo” is in Filmsbynorthgate/)).toBeTruthy();
      fireEvent.click(within(panel).getByRole("button", { name: "Download from this folder" }));
      expect(useDriveFolder).toHaveBeenCalledWith(expect.objectContaining({ id: "a" }), DB, FOUND);
    });

    it("link groups fold open and closed", () => {
      seed([mk({ id: "a", name: "Jude and Rowan Wedding", rawLinks: [GD], briefLinks: ["https://youtube.com/watch?v=1"] })], { checkLink: vi.fn(async () => null) } as never);
      render(<ProjectsView />);
      fireEvent.click(screen.getByRole("button", { name: /Jude and Rowan Wedding/ }));
      const panel = screen.getByRole("complementary", { name: "Project details" });
      const brief = within(panel).getByRole("button", { name: /Brief/ });
      const was = brief.getAttribute("aria-expanded");
      fireEvent.click(brief);
      expect(brief.getAttribute("aria-expanded")).toBe(was === "true" ? "false" : "true");
      expect(within(panel).getByRole("button", { name: /Raw Data/ }).getAttribute("aria-expanded")).toBe("true");
    });

    it("says which account it downloads from", () => {
      const panel = open({ status: "queued", found: { accountId: "drive_b", accountLabel: "Filmsbynorthgate", path: "Shared/Jude & Rowan" } });
      expect(within(panel).getByText(/From your Filmsbynorthgate account/)).toBeTruthy();
    });

    it("no access: explains it next to the link with Open link and Try again, not as loose red text", () => {
      const startSource = vi.fn(async () => {});
      const panel = open({ status: "failed", needsAccess: true, error: "None of your Google accounts can open this link. Ask…" }, { startSource });
      const note = within(panel).getByRole("status", { name: "Link problem" });
      expect(note.textContent).toMatch(/None of your Google accounts can open this link/);
      fireEvent.click(within(note).getByRole("button", { name: "Open link" }));
      expect(invokeMock).toHaveBeenCalledWith("open_web_link", { url: GD });
      fireEvent.click(within(note).getByRole("button", { name: "Try again" }));
      expect(startSource).toHaveBeenCalledWith(expect.objectContaining({ id: "a" }), GD);
    });
  });

  it("shows the free-up-space strip for Success couples on a connected drive and opens Drives", async () => {
    seed([mk({ id: "a", progress: "In Progress" })], {
      successProjects: [mk({ id: "s", name: "Casper & Lyra", client: "Harlow Pierce", progress: "success" })],
      scans: { [OHIO.path]: [{ client: "Harlow Pierce", couple: "Lyra & Casper - June 26th", path: "/Volumes/Ohio 8TB/Harlow Pierce/Lyra & Casper - June 26th" }] },
    });
    render(<ProjectsView />);
    const strip = await screen.findByRole("region", { name: "Free up space" });
    expect(within(strip).getByText(/1 Success project/)).toBeTruthy();
    fireEvent.click(within(strip).getByRole("button", { name: "Review on Drives page" }));
    const v = useApp.getState().view;
    expect(v.kind).toBe("drives");
  });

  it("with nothing selected, the right sidebar shows an overview with the connected drives", () => {
    seed([mk({ id: "a", rawLinks: [DBX] })]);
    render(<ProjectsView />);
    const overview = screen.getByRole("complementary", { name: "Overview" });
    expect(within(overview).getByText("Ohio 8TB")).toBeTruthy();
    expect(document.querySelector(".free-strip")).toBeNull();
  });

  it("the details panel collapses and opens again, and remembers the choice", () => {
    localStorage.removeItem("projects_panel");
    seed([mk({ id: "a", rawLinks: [DBX] })]);
    const { unmount } = render(<ProjectsView />);
    fireEvent.click(screen.getByRole("button", { name: "Hide details" }));
    expect(screen.queryByRole("complementary", { name: "Overview" })).toBeNull();
    unmount();
    render(<ProjectsView />);
    expect(screen.queryByRole("complementary", { name: "Overview" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Show details" }));
    expect(screen.getByRole("complementary", { name: "Overview" })).toBeTruthy();
  });

  it("asks to connect Notion when no database is set", () => {
    useSettings.setState({ notionDbId: "" });
    seed([]);
    render(<ProjectsView />);
    expect(screen.getByText("Connect Notion")).toBeTruthy();
  });
});
