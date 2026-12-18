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
    projects: CARDS, sources: {}, ledger: {}, drives: [], scans: {}, commentAuthors: {}, commentsKnown: {}, successProjects: [], hiddenProjects: [],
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
