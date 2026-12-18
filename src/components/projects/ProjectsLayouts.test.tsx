import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor, within } from "@testing-library/react";

const invokeMock = vi.fn();
vi.mock("@tauri-apps/api/core", () => ({ invoke: (...a: unknown[]) => invokeMock(...a) }));
vi.mock("@tauri-apps/api/event", () => ({ listen: () => Promise.resolve(() => {}) }));
vi.mock("../../store/file-picker", () => ({ pickFolder: vi.fn(), pickOpen: vi.fn(), pickSave: vi.fn() }));

import { ProjectsView } from "./ProjectsView";
import { ToastHost } from "../ToastHost";
import { useProjects } from "../../store/projects";
import { useSettings } from "../../store/settings";
import { useToasts } from "../../store/toast";
import { usePreview } from "../../store/preview";
import { useReview } from "../../store/review";
import { useStatuses } from "../NotionStatus";
import type { NotionProject } from "../../lib/tauri/projects";

const mk = (over: Partial<NotionProject>): NotionProject => ({
  id: "p1", name: "Ione & Fenn", client: "Lumen Media", rawLinks: [], briefLinks: [],
  accountManagerIds: [], accountManagerNames: [], assigneeIds: [], progress: "Not Downloaded",
  hardDrives: [], sizeGb: null, date: null, url: "https://notion.so/p1", ...over,
});
const CARDS = [
  mk({ id: "a", name: "Wynne & Bram", client: "Kestrel Films", progress: "done", lastEdited: "2026-12-01T00:00:00Z" }),
  mk({ id: "b", name: "Mia & Leo", client: "Lumen Media", progress: "Not Downloaded", lastEdited: "2026-12-10T00:00:00Z" }),
  mk({ id: "c", name: "Vada & Corin", client: "", progress: "In Progress", lastEdited: "2026-12-05T00:00:00Z" }),
];
const STATUSES = ["In Progress", "In Revision", "done", "approved"].map((name) => ({ name, color: "blue", group: "" }));

let refuse: string | null;
let inNotion: NotionProject[];
beforeEach(() => {
  localStorage.clear();
  refuse = null;
  inNotion = CARDS;
  invokeMock.mockReset();
  invokeMock.mockImplementation(async (cmd: string, args?: { scope?: string }) => {
    if (cmd === "notion_list_projects" && args?.scope === "active") return inNotion;
    if (cmd === "list_external_drives" || cmd === "notion_list_changed" || cmd === "notion_list_projects") return [];
    if (cmd === "notion_review_card") return { progress: "done", editors: [], accountManagers: [], people: [], statuses: STATUSES };
    if (cmd === "notion_send_review") {
      if (refuse) throw refuse;
      return { commented: false, progressError: null };
    }
    return undefined;
  });
  useToasts.setState({ toasts: [] });
  useStatuses.setState({ list: [] });
  useSettings.setState({ notionDbId: "fe9df8c79660474bb91ea2b1c0d5a3f4" });
  useProjects.setState({
    projects: CARDS, sources: {}, ledger: {}, drives: [], scans: {}, commentAuthors: {}, commentsKnown: {}, renders: {}, successProjects: [], hiddenProjects: [],
    loading: false, error: null, projectsLoaded: true, lastSync: { at: new Date().toISOString(), changed: 0, full: false },
  });
});
afterEach(() => vi.restoreAllMocks());

const show = (name: string) => fireEvent.click(within(screen.getByRole("group", { name: "View" })).getByRole("button", { name }));
const names = () => screen.getAllByRole("row").slice(1).map((r) => r.getAttribute("data-copy"));
const progress = (id: string) => useProjects.getState().projects.find((p) => p.id === id)!.progress;

describe("Projects table", () => {
  it("sorts by a column, turns round on a second click, and keeps blanks last", () => {
    render(<ProjectsView />);
    show("Table");
    expect(names()).toEqual(["Mia & Leo", "Vada & Corin", "Wynne & Bram"]); // by stage
    fireEvent.click(screen.getByRole("button", { name: "Edited" }));
    expect(names()).toEqual(["Mia & Leo", "Vada & Corin", "Wynne & Bram"]);
    fireEvent.click(screen.getByRole("button", { name: "Edited" }));
    expect(names()).toEqual(["Wynne & Bram", "Vada & Corin", "Mia & Leo"]);
    fireEvent.click(screen.getByRole("button", { name: "Client" }));
    expect(names()).toEqual(["Wynne & Bram", "Mia & Leo", "Vada & Corin"]);
    fireEvent.click(screen.getByRole("button", { name: "Client" }));
    expect(names()).toEqual(["Mia & Leo", "Wynne & Bram", "Vada & Corin"]);
  });

  it("a stage at the top filters it, and a row opens the project", () => {
    render(<ProjectsView />);
    show("Table");
    const strip = screen.getByRole("navigation", { name: "Project steps" });
    fireEvent.click(within(strip).getByRole("button", { name: /Needs review/ }));
    expect(names()).toEqual(["Wynne & Bram"]);
    fireEvent.click(within(strip).getByRole("button", { name: /Needs review/ }));
    expect(names()).toHaveLength(3);
    fireEvent.click(screen.getAllByRole("row")[1]);
    expect(screen.getAllByRole("row")[1].getAttribute("aria-selected")).toBe("true");
  });

  it("the chosen view is remembered", () => {
    const { unmount } = render(<ProjectsView />);
    show("Table");
    unmount();
    render(<ProjectsView />);
    expect(screen.getByRole("table", { name: "Projects" })).toBeTruthy();
  });
});

describe("Projects filters", () => {
  const open = (prop: string) => {
    fireEvent.click(screen.getAllByRole("button", { name: "Filter" })[0]);
    fireEvent.click(screen.getByRole("menuitem", { name: prop }));
  };

  it("narrows every view by what's picked, remembers it, and clears", () => {
    const { unmount } = render(<ProjectsView />);
    show("Table");
    open("Client");
    fireEvent.click(screen.getByRole("checkbox", { name: /Kestrel Films/ }));
    expect(names()).toEqual(["Wynne & Bram"]);
    expect(screen.getByRole("button", { name: "Client: Kestrel Films" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /^Condition/ }));
    fireEvent.click(screen.getByRole("radio", { name: "is not" }));
    expect(names()).toEqual(["Mia & Leo", "Vada & Corin"]);
    unmount();
    render(<ProjectsView />);
    expect(names()).toEqual(["Mia & Leo", "Vada & Corin"]);
    show("Board");
    expect(screen.queryByText("Wynne & Bram")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Clear all" }));
    expect(screen.getByText("Wynne & Bram")).toBeTruthy();
  });

  it("says so when nothing matches, with a way back", () => {
    render(<ProjectsView />);
    show("Table");
    open("Approved date");
    fireEvent.click(screen.getByRole("radio", { name: "Today" }));
    expect(screen.getByText("No projects match")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Show every project" }));
    expect(names()).toHaveLength(3);
  });
});

describe("Projects table columns", () => {
  const heads = () => screen.getAllByRole("columnheader").map((h) => h.dataset.col);
  const head = (id: string) => screen.getAllByRole("columnheader").find((h) => h.dataset.col === id)!;
  /** Columns 100 px wide, side by side, in the order shown. */
  const layOut = () =>
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      const i = this.dataset.col ? heads().indexOf(this.dataset.col) : 0;
      return { left: i * 100, right: i * 100 + 100, width: 100, top: 0, bottom: 38, height: 38, x: i * 100, y: 0, toJSON: () => ({}) } as DOMRect;
    });

  it("dragging a column's name moves it and doesn't sort; the project's name stays first", async () => {
    const { unmount } = render(<ProjectsView />);
    show("Table");
    layOut();
    const before = names();
    expect(heads().slice(0, 4)).toEqual(["name", "client", "stage", "status"]);
    fireEvent.pointerDown(head("client"), { button: 0, clientX: 150 });
    fireEvent.pointerMove(window, { clientX: 360 });
    fireEvent.pointerUp(window);
    fireEvent.click(within(head("client")).getByRole("button"));
    expect(heads().slice(0, 4)).toEqual(["name", "stage", "status", "client"]);
    expect(names()).toEqual(before);
    fireEvent.pointerDown(head("status"), { button: 0, clientX: 250 });
    fireEvent.pointerMove(window, { clientX: 5 });
    fireEvent.pointerUp(window);
    expect(heads().slice(0, 3)).toEqual(["name", "status", "stage"]);
    await new Promise((r) => setTimeout(r, 5)); // the click that follows a real release is ignored for a moment
    unmount();
    render(<ProjectsView />);
    expect(heads().slice(0, 4)).toEqual(["name", "status", "stage", "client"]);
  });

  it("dragging a column's edge resizes it, never to nothing, and Esc puts it back", () => {
    render(<ProjectsView />);
    show("Table");
    const cols = () => screen.getByRole("table").style.getPropertyValue("--cols").split(" ")[1];
    const edge = screen.getByRole("separator", { name: "Resize Client" });
    const drag = (by: number) => {
      fireEvent.pointerDown(edge, { button: 0, clientX: 100 });
      fireEvent.pointerMove(window, { clientX: 100 + by });
    };
    drag(50);
    fireEvent.pointerUp(window);
    expect(cols()).toBe("200px");
    drag(-900);
    expect(cols()).toBe("70px");
    fireEvent.keyDown(window, { key: "Escape" });
    expect(cols()).toBe("200px");
  });

  it("a column can be hidden and brought back", () => {
    render(<ProjectsView />);
    show("Table");
    fireEvent.click(screen.getByRole("button", { name: "Columns" }));
    fireEvent.click(screen.getByRole("menuitemcheckbox", { name: "Links" }));
    expect(heads()).not.toContain("links");
    fireEvent.click(screen.getByRole("menuitem", { name: "Reset columns" }));
    expect(heads()).toContain("links");
  });
});

describe("Reviewing the editor's link", () => {
  const LINK = "https://www.dropbox.com/scl/fo/cut/x?rlkey=k&dl=0";
  const FILES = [
    { accountId: "dropboxlink_rv1", path: "HLF v2.mp4", name: "HLF v2.mp4", fileId: "", size: 5, modified: "2026-12-18T00:00:00Z" },
    { accountId: "dropboxlink_rv1", path: "notes.txt", name: "notes.txt", fileId: "", size: 5, modified: "2026-12-17T00:00:00Z" },
    { accountId: "dropboxlink_rv1", path: "Teaser.mp4", name: "Teaser.mp4", fileId: "", size: 5, modified: "2026-12-16T00:00:00Z" },
  ];
  const withLink = (link: string, files: unknown) => {
    useProjects.setState({ renders: { a: [{ url: link, by: "Maren", at: Date.now() - 3600_000, note: "shorter now" }] } });
    const base = invokeMock.getMockImplementation()!;
    invokeMock.mockImplementation(async (cmd: string, args?: unknown) => (cmd === "review_link_files" ? files : base(cmd, args)));
  };
  beforeEach(() => {
    usePreview.setState({ current: null });
    useReview.setState({ byFile: {} });
  });

  it("one click opens the newest video in the reviewer, linked to the project, with the others to step to", async () => {
    withLink(LINK, FILES);
    render(<ProjectsView />);
    show("Table");
    fireEvent.click(screen.getByRole("button", { name: "Review Dropbox link from Maren" }));
    await waitFor(() => expect(usePreview.getState().current?.target.name).toBe("HLF v2.mp4"));
    expect(usePreview.getState().tab).toBe("review");
    expect(usePreview.getState().current!.list.map((t) => t.name)).toEqual(["HLF v2.mp4", "Teaser.mp4"]);
    expect(usePreview.getState().current!.target.link).toBe(LINK);
    expect(useReview.getState().byFile["dropboxlink_rv1|HLF v2.mp4"].project).toMatchObject({ id: "a", name: "Wynne & Bram" });
  });

  it("the details list the link's videos, and nothing about downloading on a done project", async () => {
    withLink(LINK.replace("cut", "cut2"), FILES);
    useProjects.setState({ projects: CARDS.map((c) => (c.id === "a" ? { ...c, rawLinks: ["https://www.dropbox.com/scl/fo/raw/x?rlkey=k"] } : c)) });
    render(<ProjectsView />);
    show("Table");
    fireEvent.click(document.querySelector('[data-project="a"]')!);
    const panel = screen.getByRole("complementary", { name: "Project details" });
    expect(await within(panel).findByRole("button", { name: "Review Teaser.mp4" })).toBeTruthy();
    expect(within(panel).getByText("shorter now")).toBeTruthy();
    expect(within(panel).queryByText(/download/i)).toBeNull();
    expect(within(panel).queryByText("Where the files go")).toBeNull();
    expect(invokeMock).not.toHaveBeenCalledWith("dropbox_link_meta", expect.anything());
  });

  it("says when the link has no video yet", async () => {
    withLink(LINK.replace("cut", "cut3"), []);
    render(<ProjectsView />);
    show("Board");
    fireEvent.click(screen.getByRole("button", { name: "Review Dropbox link from Maren" }));
    await waitFor(() => expect(String(useToasts.getState().toasts.slice(-1)[0]?.message)).toMatch(/no video in that link yet/));
    expect(usePreview.getState().current).toBeNull();
  });
});

describe("Projects board", () => {
  const column = (name: RegExp) => screen.getByRole("region", { name });
  const dragTo = (card: string, col: HTMLElement) => {
    document.elementFromPoint = () => col;
    fireEvent.pointerDown(document.querySelector(`[data-project="${card}"]`)!, { button: 0, clientX: 10, clientY: 10 });
    fireEvent.pointerMove(window, { clientX: 200, clientY: 40 });
    fireEvent.pointerUp(window);
  };

  it("has a column per stage with its cards", () => {
    render(<ProjectsView />);
    show("Board");
    expect(within(column(/^To download, 1$/)).getByText("Mia & Leo")).toBeTruthy();
    expect(within(column(/^Needs review, 1$/)).getByText("Wynne & Bram")).toBeTruthy();
    expect(screen.queryByRole("navigation", { name: "Project steps" })).toBeNull();
  });

  it("dropping a card changes its Notion status in the database's own wording, and Undo puts it back", async () => {
    render(<><ProjectsView /><ToastHost /></>);
    show("Board");
    dragTo("a", column(/^Approved/));
    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith("notion_send_review", { pageId: "a", comment: null, from: "done", to: "approved" }));
    await waitFor(() => expect(column(/^Approved, 1$/)).toBeTruthy());
    fireEvent.click(await screen.findByRole("button", { name: "Undo" }));
    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith("notion_send_review", { pageId: "a", comment: null, from: "approved", to: "done" }));
    expect(progress("a")).toBe("done");
  });

  it("puts the card back when Notion refuses, then shows what Notion says now", async () => {
    refuse = "This card changed in Notion just now.";
    inNotion = CARDS.map((c) => (c.id === "a" ? { ...c, progress: "In Progress" } : c));
    render(<ProjectsView />);
    show("Board");
    dragTo("a", column(/^In revision/));
    await waitFor(() => expect(useToasts.getState().toasts.some((t) => String(t.message).includes("wasn't moved"))).toBe(true));
    await waitFor(() => expect(progress("a")).toBe("In Progress"));
  });

  it("nothing is written for a footage stage, a card not downloaded yet, or a plain click", async () => {
    render(<ProjectsView />);
    show("Board");
    dragTo("a", column(/^To download/));
    dragTo("a", column(/^Finished/));
    dragTo("b", column(/^Approved/));
    await new Promise((r) => setTimeout(r, 20));
    const card = document.querySelector('[data-project="a"]')!;
    fireEvent.pointerDown(card, { button: 0, clientX: 10, clientY: 10 });
    fireEvent.pointerUp(window);
    fireEvent.click(card);
    await new Promise((r) => setTimeout(r, 20));
    expect(invokeMock.mock.calls.filter(([c]) => c === "notion_send_review")).toEqual([]);
    expect(card.getAttribute("aria-pressed")).toBe("true");
  });
});
