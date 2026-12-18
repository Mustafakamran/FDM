import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";

const invokeMock = vi.fn();
vi.mock("@tauri-apps/api/core", () => ({ invoke: (...a: unknown[]) => invokeMock(...a) }));
vi.mock("@tauri-apps/api/event", () => ({ listen: () => Promise.resolve(() => {}) }));

import { isMine, threadsOf } from "./Comments";
import { NotionPanel } from "./NotionPanel";
import { useHome } from "../../store/home";
import type { CardComment } from "../../lib/tauri/projects";
import type { Row } from "./model";

const c = (id: string, author: string, text: string, over: Partial<CardComment> = {}): CardComment => ({ id, author, at: "2026-12-10T10:00:00Z", text: [{ text }], files: [], thread: `d-${id}`, fdm: false, ...over });
const MINE = { fdm: true, author: "FDM · Corin" };
let seq = 0;
let list: CardComment[];
let refuse = "";
beforeEach(() => {
  seq++;
  refuse = "";
  useHome.setState({ userName: "Corin" });
  list = [
    c("a", "Maren", "is it ready?"),
    c("b", "", "ping ", { ...MINE, text: [{ text: "@Tobin Ray", mention: true, user: "u2" }, { text: " first cut is up" }] }),
    c("r", "Tobin Ray", "on it", { thread: "d-a" }),
  ];
  invokeMock.mockReset();
  invokeMock.mockImplementation(async (cmd: string, args: { parts?: { text?: string }[]; commentId?: string; thread?: string }) => {
    if (cmd === "notion_card") return { title: "", props: [], blocks: [], comments: list };
    if (cmd === "notion_review_card") return { people: [{ id: "u2", name: "Tobin Ray" }] };
    if (refuse) throw refuse;
    if (cmd === "notion_post_comment") return c("new", "FDM · Corin", "thanks!", { fdm: true, thread: args.thread });
    if (cmd === "notion_edit_comment") return c(args.commentId!, "FDM · Corin", "second cut is up", { fdm: true });
    return undefined;
  });
});
const open = async () => {
  const p = { id: `c${seq}`, name: "Wynne & Bram", client: "", rawLinks: [], briefLinks: [], accountManagerIds: [], accountManagerNames: [], assigneeIds: [], progress: "done", hardDrives: [], sizeGb: null, date: null, url: "" };
  render(<NotionPanel row={{ p, stage: "review", state: { stage: "review", action: { kind: "none", label: "" } }, presence: [], review: null, upload: null, uploads: [] } as unknown as Row} header={null} />);
  await screen.findByText("is it ready?");
};
const of = (text: string | RegExp) => within(screen.getByText(text).closest("article")!);
const menu = (what: string) => {
  fireEvent.click(of(/first cut is up/).getByRole("button", { name: "More" }));
  fireEvent.click(screen.getByRole("menuitem", { name: what }));
};

describe("discussions", () => {
  it("puts answers under what they answer, in the order the discussions began", () => {
    expect(threadsOf(list).map((t) => [t.id, t.root.id, t.replies.map((r) => r.id)])).toEqual([["d-a", "a", ["r"]], ["d-b", "b", []]]);
    expect(threadsOf([c("x", "M", "1", { thread: "" }), c("y", "M", "2", { thread: "" })])).toHaveLength(2);
  });

  it("opens on its own, and an answer goes to that discussion", async () => {
    await open();
    fireEvent.click(of("is it ready?").getByRole("button", { name: "Reply" }));
    const talk = within(screen.getByRole("region", { name: "Discussion" }));
    expect(talk.getByText("on it")).toBeTruthy();
    expect(screen.queryByText(/first cut is up/)).toBeNull();
    const box = talk.getByRole("textbox", { name: "Write a reply" });
    expect(document.activeElement).toBe(box);
    fireEvent.change(box, { target: { value: "thanks!" } });
    fireEvent.click(talk.getByRole("button", { name: "Reply" }));
    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith("notion_post_comment", { pageId: `c${seq}`, parts: [{ text: "thanks!" }], author: "Corin", picture: null, thread: "d-a" }));
    expect(await talk.findByText("thanks!")).toBeTruthy();
    fireEvent.click(talk.getByRole("button", { name: "Close discussion" }));
    expect(screen.getByText(/first cut is up/)).toBeTruthy();
  });

  it("answers can be folded away", async () => {
    await open();
    fireEvent.click(screen.getByRole("button", { name: "Hide reply" }));
    expect(screen.queryByText("on it")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Show 1 reply" }));
    expect(screen.getByText("on it")).toBeTruthy();
  });
});

describe("your own comments", () => {
  it("are the ones FDM posted under your name", () => {
    expect(isMine(c("1", "FDM · Corin", "x", { fdm: true }), "Corin")).toBe(true);
    expect(isMine(c("1", "FDM · Vada", "x", { fdm: true }), "Corin")).toBe(false);
    expect(isMine(c("1", "FDM · Corin", "x"), "Corin")).toBe(false);
    expect(isMine(c("1", "FDM", "x", { fdm: true }), "")).toBe(true);
  });

  it("can be changed, keeping who they tag; nobody else's offer that", async () => {
    await open();
    expect(of("is it ready?").queryByRole("button", { name: "More" })).toBeNull();
    menu("Edit");
    const box = screen.getByRole("textbox", { name: "Edit comment" }) as HTMLTextAreaElement;
    expect(box.value).toBe("@Tobin Ray first cut is up");
    fireEvent.change(box, { target: { value: "@Tobin Ray second cut is up" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith("notion_edit_comment", { commentId: "b", parts: [{ user: "u2" }, { text: " second cut is up" }] }));
    expect(await screen.findByText("second cut is up")).toBeTruthy();
    expect(screen.queryByRole("textbox", { name: "Edit comment" })).toBeNull();
  });

  it("are deleted only after asking, and stay when Notion refuses", async () => {
    await open();
    refuse = "Notion can't find this comment";
    menu("Delete");
    expect(invokeMock).not.toHaveBeenCalledWith("notion_delete_comment", expect.anything());
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    expect((await screen.findByRole("alert")).textContent).toMatch(/can't find/);
    expect(screen.getByText(/first cut is up/)).toBeTruthy();
    refuse = "";
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(screen.queryByText(/first cut is up/)).toBeNull());
    expect(invokeMock).toHaveBeenCalledWith("notion_delete_comment", { commentId: "b" });
  });
});
