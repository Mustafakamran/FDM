import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor, within, act } from "@testing-library/react";

const invokeMock = vi.fn();
vi.mock("@tauri-apps/api/core", () => ({ invoke: (...a: unknown[]) => invokeMock(...a) }));
vi.mock("@tauri-apps/api/event", () => ({ listen: () => Promise.resolve(() => {}) }));
vi.mock("../../store/file-picker", () => ({ pickFolder: vi.fn(), pickOpen: vi.fn(), pickSave: vi.fn() }));

import { ProjectsView } from "./ProjectsView";
import { dropAt, tabsThatFit } from "./PresetTabs";
import { ToastHost } from "../ToastHost";
import { useProjects } from "../../store/projects";
import { useSettings } from "../../store/settings";
import { useToasts } from "../../store/toast";
import { usePreview } from "../../store/preview";
import { useLinkCopies } from "../../store/link-copy";
import { useLinkKinds } from "../../lib/projects/open-render";
import { useReview } from "../../store/review";
import { shortStatuses, useStatuses } from "../NotionStatus";
import { forgetKept } from "../../lib/kept";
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
  forgetKept();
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

  it("a row has a button that opens its panel, gone while it's open", () => {
    render(<ProjectsView />);
    show("Table");
    fireEvent.click(screen.getByRole("button", { name: "Open Mia & Leo" }));
    expect(within(screen.getByRole("complementary", { name: "Project details" })).getByText("Mia & Leo")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Open Mia & Leo" })).toBeNull();
    expect(screen.getByRole("button", { name: "Open Wynne & Bram" })).toBeTruthy();
  });

  it("the chosen view is remembered", () => {
    const { unmount } = render(<ProjectsView />);
    show("Table");
    unmount();
    render(<ProjectsView />);
    expect(screen.getByRole("table", { name: "Projects" })).toBeTruthy();
  });
});

describe("coming back to Projects", () => {
  it("finds the search, the open project, the stage and the scrolling as they were", () => {
    const { unmount } = render(<ProjectsView />);
    show("Table");
    fireEvent.change(screen.getByRole("textbox", { name: "Search projects" }), { target: { value: "&" } });
    fireEvent.click(screen.getAllByRole("row")[1]);
    const list = () => screen.getByRole("region", { name: "Project list" });
    list().scrollTop = 340;
    fireEvent.scroll(list());
    unmount();
    render(<ProjectsView />);
    expect((screen.getByRole("textbox", { name: "Search projects" }) as HTMLInputElement).value).toBe("&");
    expect(screen.getAllByRole("row")[1].getAttribute("aria-selected")).toBe("true");
    expect(list().scrollTop).toBe(340);
    // The other views have their own place.
    show("List");
    expect(list().scrollTop).toBe(0);
    show("Table");
    expect(list().scrollTop).toBe(340);
  });

  it("waits for a panel that fills up later, unless it's scrolled meanwhile", () => {
    vi.useFakeTimers();
    try {
      let max = 500;
      const top = new WeakMap<Element, number>();
      vi.spyOn(Element.prototype, "scrollTop", "get").mockImplementation(function (this: Element) { return top.get(this) ?? 0; });
      vi.spyOn(Element.prototype, "scrollTop", "set").mockImplementation(function (this: Element, v: number) { top.set(this, Math.min(v, max)); });
      const list = () => screen.getByRole("region", { name: "Project list" });
      const a = render(<ProjectsView />);
      list().scrollTop = 400;
      fireEvent.scroll(list());
      a.unmount();
      max = 100;
      const b = render(<ProjectsView />);
      fireEvent.scroll(list());
      expect(list().scrollTop).toBe(100);
      max = 500;
      act(() => void vi.advanceTimersByTime(200));
      expect(list().scrollTop).toBe(400);
      b.unmount();
      max = 100;
      render(<ProjectsView />);
      list().scrollTop = 20;
      fireEvent.scroll(list());
      max = 500;
      act(() => void vi.advanceTimersByTime(200));
      expect(list().scrollTop).toBe(20);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("Projects filters", () => {
  const open = (prop: string) => {
    const closed = screen.queryByRole("button", { name: "Show filters" });
    if (closed) fireEvent.click(closed);
    fireEvent.click(screen.getByRole("button", { name: "Filter" }));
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

describe("Projects filter presets", () => {
  const filterBy = (client: RegExp) => {
    const closed = screen.queryByRole("button", { name: "Show filters" });
    if (closed) fireEvent.click(closed);
    fireEvent.click(screen.getByRole("button", { name: "Filter" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Client" }));
    fireEvent.click(screen.getByRole("checkbox", { name: client }));
  };
  const tabs = () => { const g = screen.queryByRole("group", { name: "Filter presets" }); return g ? within(g).getAllByRole("button").map((b) => b.textContent) : []; };
  const tab = (name: string) => within(screen.getByRole("group", { name: "Filter presets" })).getByRole("button", { name });
  const save = (button: string, name: string) => {
    fireEvent.click(screen.getByRole("button", { name: button }));
    fireEvent.change(screen.getByRole("textbox", { name: "New preset" }), { target: { value: name } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
  };
  const menu = (name: string, item: string) => { fireEvent.contextMenu(tab(name)); fireEvent.click(screen.getByRole("menuitem", { name: item })); };

  it("none to begin with; saved filters become a tab that brings them back", () => {
    const { unmount } = render(<ProjectsView />);
    show("Table");
    expect(tabs()).toEqual(["All projects"]);
    expect(screen.queryByRole("button", { name: "Save as preset" })).toBeNull();
    filterBy(/Kestrel Films/);
    save("Save as preset", " Kestrel  work ");
    expect(tabs()).toEqual(["All projects", "Kestrel work"]);
    expect(tab("Kestrel work").getAttribute("aria-pressed")).toBe("true");
    expect(screen.queryByRole("button", { name: /^Save/ })).toBeNull();
    fireEvent.click(tab("All projects"));
    expect(names()).toHaveLength(3);
    fireEvent.click(tab("Kestrel work"));
    expect(names()).toEqual(["Wynne & Bram"]);
    unmount();
    render(<ProjectsView />);
    expect(tab("Kestrel work").getAttribute("aria-pressed")).toBe("true");
    expect(names()).toEqual(["Wynne & Bram"]);
    fireEvent.click(screen.getByRole("button", { name: "Clear all" }));
    expect(tab("All projects").getAttribute("aria-pressed")).toBe("true");
  });

  it("the filter button opens the row, where filters are added from a list", () => {
    render(<ProjectsView />);
    expect(screen.queryByRole("group", { name: "Filters" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Show filters" }));
    expect(screen.queryByRole("menu")).toBeNull();
    expect(within(screen.getByRole("group", { name: "Filters" })).getAllByRole("button").map((b) => b.textContent!.trim())).toEqual(["Filter"]);
    fireEvent.click(screen.getByRole("button", { name: "Filter" }));
    expect(screen.getByRole("menu", { name: "Filter by" })).toBeTruthy();
  });

  it("the filter button hides and shows the row of filters, which stay on, and that's remembered", () => {
    const { unmount } = render(<ProjectsView />);
    show("Table");
    filterBy(/Kestrel Films/);
    fireEvent.click(screen.getByRole("button", { name: "Hide filters" }));
    expect(screen.queryByRole("group", { name: "Filters" })).toBeNull();
    expect(names()).toEqual(["Wynne & Bram"]);
    unmount();
    render(<ProjectsView />);
    expect(screen.queryByRole("group", { name: "Filters" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Show filters" }));
    expect(screen.getByRole("button", { name: "Client: Kestrel Films" })).toBeTruthy();
  });

  it("tabs are dragged into another place, without opening the one that's dragged", async () => {
    localStorage.setItem("projects_presets", JSON.stringify(["One", "Two", "Three"].map((name) => ({ id: name, name, filters: [] }))));
    const at: Record<string, number> = { One: 100, Two: 164, Three: 228 };
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
      return new DOMRect(at[(this as HTMLElement).dataset?.preset ?? ""] ?? 0, 0, 60, 28);
    });
    const settled = () => act(() => new Promise((r) => setTimeout(r, 230)));
    render(<ProjectsView />);
    fireEvent.pointerDown(tab("One"), { button: 0, clientX: 110 });
    fireEvent.pointerMove(window, { clientX: 215 });
    expect(tab("Two").style.transform).toBe("translateX(-64px)");
    fireEvent.pointerUp(window);
    fireEvent.click(tab("One"));
    await settled();
    expect(tabs()).toEqual(["All projects", "Two", "Three", "One"]);
    expect(tab("One").getAttribute("aria-pressed")).toBe("false");
    // Esc puts it back, and a press that hardly moves is still a click.
    fireEvent.pointerDown(tab("Two"), { button: 0, clientX: 110 });
    fireEvent.pointerMove(window, { clientX: 300 });
    fireEvent.keyDown(window, { key: "Escape" });
    await settled();
    expect(tabs()).toEqual(["All projects", "Two", "Three", "One"]);
    fireEvent.pointerDown(tab("Two"), { button: 0, clientX: 110 });
    fireEvent.pointerMove(window, { clientX: 112 });
    fireEvent.pointerUp(window);
    fireEvent.click(tab("Two"));
    expect(tab("Two").getAttribute("aria-pressed")).toBe("true");
  });

  it("a dragged tab takes a place once it covers half of the one there, whatever their widths", () => {
    const boxes = [{ left: 0, width: 40 }, { left: 44, width: 100 }, { left: 148, width: 40 }];
    expect(dropAt(boxes, 0, 50)).toBe(0);
    expect(dropAt(boxes, 0, 60)).toBe(1);
    expect(dropAt(boxes, 2, -60)).toBe(1);
    expect(dropAt(boxes, 2, -500)).toBe(0);
  });

  it("as many tabs as fit, leaving room for how many more there are", () => {
    expect(tabsThatFit([80, 60, 60, 60], 400)).toBe(3);
    expect(tabsThatFit([80, 60, 60, 60], 274)).toBe(3);
    expect(tabsThatFit([80, 60, 60, 60], 273)).toBe(1);
    expect(tabsThatFit([80, 60, 60, 60], 100)).toBe(1);
    expect(tabsThatFit([0, 0, 0], 0)).toBe(2);
  });

  it("changed filters are saved to the open preset, or put back", () => {
    render(<ProjectsView />);
    show("Table");
    filterBy(/Kestrel Films/);
    save("Save as preset", "Mine");
    const add = () => { fireEvent.click(screen.getByRole("button", { name: /^Client: / })); fireEvent.click(screen.getByRole("checkbox", { name: /Lumen Media/ })); };
    // The chip's options are still open from adding it.
    fireEvent.click(screen.getByRole("checkbox", { name: /Lumen Media/ }));
    expect(names()).toHaveLength(2);
    menu("Mine", "Undo changes");
    expect(names()).toEqual(["Wynne & Bram"]);
    add();
    fireEvent.click(screen.getByRole("button", { name: "Save to Mine" }));
    fireEvent.click(tab("All projects"));
    fireEvent.click(tab("Mine"));
    expect(names()).toHaveLength(2);
  });

  it("renames, moves and deletes, and a delete can be undone", () => {
    render(<><ProjectsView /><ToastHost /></>);
    show("Table");
    filterBy(/Kestrel Films/);
    save("Save as preset", "One");
    fireEvent.click(screen.getByRole("checkbox", { name: /Lumen Media/ }));
    save("Save as new", "Two");
    expect(tabs()).toEqual(["All projects", "One", "Two"]);
    menu("Two", "Move left");
    expect(tabs()).toEqual(["All projects", "Two", "One"]);
    // Clicking the open preset again opens its menu.
    fireEvent.click(tab("Two"));
    fireEvent.click(screen.getByRole("menuitem", { name: "Rename" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Rename preset" }), { target: { value: "Both" } });
    fireEvent.click(screen.getByRole("button", { name: "Rename" }));
    expect(tabs()).toEqual(["All projects", "Both", "One"]);
    menu("Both", "Delete");
    expect(tabs()).toEqual(["All projects", "One"]);
    expect(names()).toHaveLength(3);
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    expect(tabs()).toEqual(["All projects", "Both", "One"]);
  });
});

describe("long menus", () => {
  it("columns start with six and show the rest when asked", () => {
    render(<ProjectsView />);
    show("Table");
    fireEvent.click(screen.getByRole("button", { name: "Columns" }));
    expect(screen.getAllByRole("menuitemcheckbox")).toHaveLength(6);
    fireEvent.click(screen.getByRole("button", { name: "Show 6 more" }));
    expect(screen.getAllByRole("menuitemcheckbox")).toHaveLength(12);
    expect(screen.queryByRole("button", { name: /^Show \d+ more/ })).toBeNull();
  });

  it("statuses: each group's most used and the card's own, in Notion's order", () => {
    const l = (group: string, ...names: string[]) => names.map((name) => ({ name, group, color: "gray" }));
    const all = [...l("To-do", "A", "B", "C", "D", "E", "F"), ...l("In progress", "G", "H"), ...l("Complete", "I", "J", "K", "L", "M", "N")];
    const short = shortStatuses(all, "n", ["f ", "F", "e", "J"]).map((o) => o.name);
    expect(short).toEqual(["A", "B", "E", "F", "G", "H", "I", "J", "K", "N"]);
    expect(shortStatuses(all.slice(0, 9), "A", [])).toHaveLength(9);
  });
});

describe("Projects table columns", () => {
  const heads = () => screen.getAllByRole("columnheader").map((h) => h.dataset.col);
  const head = (id: string) => screen.getAllByRole("columnheader").find((h) => h.dataset.col === id)!;
  it("dragging a column's name moves it and doesn't sort; the project's name stays first", async () => {
    const { unmount } = render(<ProjectsView />);
    show("Table");
    const before = names();
    const settled = () => new Promise((r) => setTimeout(r, 220));
    expect(heads().slice(0, 4)).toEqual(["name", "client", "stage", "status"]);
    fireEvent.pointerDown(head("client"), { button: 0, clientX: 150 });
    fireEvent.pointerMove(window, { clientX: 350 });
    // Live: the column is under the pointer and the ones it passed have made room.
    expect(screen.getByRole("table").style.getPropertyValue("--m-client")).toBe("200px");
    expect(screen.getByRole("table").style.getPropertyValue("--m-stage")).toBe("-150px");
    fireEvent.pointerUp(window);
    fireEvent.click(within(head("client")).getByRole("button"));
    await act(settled);
    expect(screen.getByRole("table").style.getPropertyValue("--m-client")).toBe("");
    expect(heads().slice(0, 4)).toEqual(["name", "stage", "status", "client"]);
    expect(names()).toEqual(before);
    fireEvent.pointerDown(head("status"), { button: 0, clientX: 250 });
    fireEvent.pointerMove(window, { clientX: -900 });
    fireEvent.pointerUp(window);
    await act(settled);
    expect(heads().slice(0, 3)).toEqual(["name", "status", "stage"]);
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
    fireEvent.click(screen.getByRole("button", { name: /^Show \d+ more/ }));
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
    invokeMock.mockImplementation(async (cmd: string, args?: unknown) => (cmd === "review_link_files" ? { name: "Cut", folder: null, files } : base(cmd, args)));
  };
  beforeEach(() => {
    usePreview.setState({ current: null });
    useReview.setState({ byFile: {} });
    useLinkKinds.setState({ byLink: {} });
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

  it("skips the editor's newer links that hold project files or songs, and labels them", async () => {
    const at = (h: number) => Date.now() - h * 3600_000;
    const url = (id: string) => `https://www.dropbox.com/scl/fo/${id}/x?rlkey=k&dl=0`;
    const inside: Record<string, unknown> = {
      proj: { name: "project file", folder: { accountId: "dropbox_tobin", path: "Work/project file", folderId: "" }, files: [{ ...FILES[0], name: "film.drp", path: "film.drp" }, { ...FILES[0], name: "a.mp3", path: "a.mp3" }] },
      film: { name: "Cut", folder: null, files: FILES },
      songs: { name: "Songs", folder: null, files: [{ ...FILES[0], name: "a.mp3", path: "a.mp3" }] },
    };
    useProjects.setState({ renders: { a: [{ url: url("proj"), by: "Maren", at: at(1), note: "" }, { url: url("film"), by: "Tobin", at: at(5), note: "" }, { url: url("songs"), by: "Maren", at: at(9), note: "" }] } });
    const base = invokeMock.getMockImplementation()!;
    invokeMock.mockImplementation(async (cmd: string, args?: { url?: string }) => (cmd === "review_link_files" ? inside[args!.url!.split("/")[5]] : base(cmd, args)));
    render(<ProjectsView />);
    show("Table");
    fireEvent.click(document.querySelector('[data-project="a"]')!);
    const panel = screen.getByRole("complementary", { name: "Project details" });
    expect(await within(panel).findByRole("button", { name: "Review HLF v2.mp4" })).toBeTruthy();
    expect(within(panel).getByText("project file")).toBeTruthy();
    expect(within(panel).getByText(/^Project files · Maren/)).toBeTruthy();
    expect(within(panel).getByText(/^Songs · Maren/)).toBeTruthy();
    // The table learned it too: its button is the film's link now.
    expect(await screen.findByRole("button", { name: "Review Dropbox link from Tobin" })).toBeTruthy();
    fireEvent.click(within(panel).getByRole("button", { name: "Open folder in FDM" }));
    expect(useLinkCopies.getState().open).toMatchObject({ url: url("proj"), name: "project file", project: { id: "a" } });
  });

  it("the Notion card view shows the card, changes its status, and is remembered", async () => {
    const run = (text: string, href?: string) => ({ text, ...(href ? { href } : {}) });
    const base = invokeMock.getMockImplementation()!;
    invokeMock.mockImplementation(async (cmd: string, args?: unknown) => cmd === "notion_card" ? {
      title: "Wynne & Bram",
      props: [
        { name: "Zebra", kind: "rich_text", value: null },
        { name: "Priority", kind: "select", value: [{ name: "High", color: "red" }] },
        { name: "progress", kind: "status", value: [{ name: "done", color: "green" }] },
        { name: "Clients", kind: "relation", value: ["Kestrel Films"] },
      ],
      blocks: [{ kind: "paragraph", depth: 0, text: [run("PC 2 download")] }],
      comments: Array.from({ length: 10 }, (_, i) => ({ id: `c${i}`, author: "Maren", at: "2026-12-10T10:00:00Z", text: i === 9 ? [run(LINK, LINK), run(" final one")] : [run(`note ${i}`)], files: [] })),
    } : base(cmd, args));
    useStatuses.setState({ list: STATUSES });
    const { unmount } = render(<ProjectsView />);
    show("Table");
    fireEvent.click(document.querySelector('[data-project="a"]')!);
    fireEvent.click(screen.getByRole("button", { name: "Notion card" }));
    const panel = () => screen.getByRole("complementary", { name: "Project details" });
    expect(await within(panel()).findByText("PC 2 download")).toBeTruthy();
    expect([...panel().querySelectorAll("dt")].map((d) => d.textContent?.trim())).toEqual(["Clients", "Priority", "progress"]);
    expect(within(panel()).queryByText("note 3")).toBeNull();
    fireEvent.click(within(panel()).getByRole("button", { name: "Show 6 more comments" }));
    expect(within(panel()).getByText("note 3")).toBeTruthy();
    expect(within(panel()).getByText(/final one/)).toBeTruthy();
    expect(within(panel()).queryByText(LINK)).toBeNull();
    expect(within(panel()).getByRole("button", { name: "Open folder in FDM" })).toBeTruthy();
    fireEvent.click(within(panel()).getByRole("button", { name: /^Change status/ }));
    fireEvent.click(screen.getByRole("option", { name: "approved" }));
    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith("notion_send_review", { pageId: "a", comment: null, from: "done", to: "approved" }));
    unmount();
    render(<ProjectsView />);
    fireEvent.click(document.querySelector('[data-project="a"]')!);
    expect(screen.getByRole("button", { name: "Notion card" }).getAttribute("aria-pressed")).toBe("true");
  });

  it("says when the link has no video yet", async () => {
    withLink(LINK.replace("cut", "cut3"), []);
    render(<ProjectsView />);
    show("Board");
    fireEvent.click(screen.getByRole("button", { name: "Review Dropbox link from Maren" }));
    await waitFor(() => expect(String(useToasts.getState().toasts.slice(-1)[0]?.message)).toMatch(/no video in that link/));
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
