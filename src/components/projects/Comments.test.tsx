import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";

const invokeMock = vi.fn();
vi.mock("@tauri-apps/api/core", () => ({ invoke: (...a: unknown[]) => invokeMock(...a) }));
vi.mock("@tauri-apps/api/event", () => ({ listen: () => Promise.resolve(() => {}) }));

import { folded, isMine } from "./Comments";
import { NotionPanel } from "./NotionPanel";
import { useHome } from "../../store/home";
import type { CardComment } from "../../lib/tauri/projects";
import type { Row } from "./model";

const c = (id: string, author: string, text: string, over: Partial<CardComment> = {}): CardComment => ({ id, author, at: "2026-12-10T10:00:00Z", text: [{ text }], files: [], thread: "page", fdm: false, ...over });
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
    c("r", "Tobin Ray", "on it"),
  ];
  invokeMock.mockReset();
  invokeMock.mockImplementation(async (cmd: string, args: { parts?: { text?: string }[]; commentId?: string; }) => {
    if (cmd === "notion_card") return { title: "", props: [], blocks: [], comments: list };
    if (cmd === "notion_review_card") return { people: [{ id: "u2", name: "Tobin Ray" }] };
    if (refuse) throw refuse;
    if (cmd === "notion_post_comment") return c("new", "FDM · Corin", "thanks!", { fdm: true });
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

describe("the conversation", () => {
  const many = (n: number) => Array.from({ length: n }, (_, i) => c(`m${i}`, i % 2 ? "Maren" : "Tobin Ray", `note ${i}`));

  it("folds the comments between the first two and the last two, as Notion does", () => {
    const f = folded(many(15));
    expect([f.first.map((x) => x.id), f.between.length, f.last.map((x) => x.id)]).toEqual([["m0", "m1"], 11, ["m13", "m14"]]);
    expect(folded(many(5))).toMatchObject({ between: [], last: [] });
  });

  it("shows comments of one shared discussion side by side, with the rest in place once opened", async () => {
    list = [c("a", "Maren", "is it ready?"), ...many(8)];
    await open();
    const said = () => [...document.querySelectorAll("article")].map((x) => x.textContent!.match(/note \d|is it ready/)?.[0]);
    expect(said()).toEqual(["is it ready", "note 0", "note 6", "note 7"]);
    fireEvent.click(screen.getByRole("button", { name: "Show 5 more comments" }));
    expect(said()).toEqual(["is it ready", ...Array.from({ length: 8 }, (_, i) => `note ${i}`)]);
  });

  it("Reply starts a comment that tags who it answers", async () => {
    await open();
    fireEvent.click(of("on it").getByRole("button", { name: "Reply" }));
    const box = screen.getByRole("textbox", { name: "Write a comment" }) as HTMLTextAreaElement;
    await waitFor(() => expect(box.value).toBe("@Tobin Ray "));
    await waitFor(() => expect(document.activeElement).toBe(box));
    fireEvent.change(box, { target: { value: "@Tobin Ray thanks!" } });
    fireEvent.click(screen.getByRole("button", { name: "Comment" }));
    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith("notion_post_comment", { pageId: `c${seq}`, parts: [{ user: "u2" }, { text: " thanks!" }], author: "Corin", picture: null }));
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
