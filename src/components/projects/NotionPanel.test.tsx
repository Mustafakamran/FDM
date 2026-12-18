import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";

const invokeMock = vi.fn();
vi.mock("@tauri-apps/api/core", () => ({ invoke: (...a: unknown[]) => invokeMock(...a) }));
vi.mock("@tauri-apps/api/event", () => ({ listen: () => Promise.resolve(() => {}) }));

vi.mock("../../lib/picture", async (real) => ({
  ...(await real<typeof import("../../lib/picture")>()),
  asPng: async (f: File) => {
    if (f.name === "bad.heic") throw new Error("FDM can't read this picture.");
    return { name: "Picture.png", url: "data:image/png;base64,QUJD" };
  },
}));
import { pastedPicture, pngName } from "../../lib/picture";
import { NotionPanel } from "./NotionPanel";
import { useHome } from "../../store/home";
import type { Row } from "./model";

const PIC = (n: string) => ({ name: n, url: `https://file.notion.so/${n}?sig=1`, image: true });
let seq = 0;
const rowOf = (id: string) => ({
  p: { id, name: "Wynne & Bram", client: "", rawLinks: [], briefLinks: [], accountManagerIds: [], accountManagerNames: [], assigneeIds: [], progress: "done", hardDrives: [], sizeGb: null, date: null, url: "" },
  stage: "review", state: { stage: "review", action: { kind: "none", label: "" } }, presence: [], review: null, upload: null, uploads: [],
}) as unknown as Row;

let post: (args: unknown) => Promise<unknown>;
beforeEach(() => {
  seq++;
  useHome.setState({ userName: "Corin" });
  post = async () => ({ id: "new", author: "FDM · Corin", at: new Date().toISOString(), text: [{ text: "it's on the card" }], files: [] });
  invokeMock.mockReset();
  invokeMock.mockImplementation(async (cmd: string, args: { url?: string }) => {
    if (cmd === "notion_card") return { title: "", props: [], blocks: [], comments: [{ id: "c1", author: "Maren", at: "2026-12-10T10:00:00Z", text: [{ text: "two pictures\n\n\n" }], files: [PIC("a.png"), PIC("b.png")] }] };
    if (cmd === "notion_image") return `data:image/png;base64,${btoa(args.url!.split("?")[0])}`;
    if (cmd === "notion_review_card") return { people: [{ id: "u1", name: "Maren Holt" }, { id: "u2", name: "Tobin Ray" }] };
    if (cmd === "notion_post_comment") return post(args);
    return undefined;
  });
});
const open = async () => {
  const r = render(<NotionPanel row={rowOf(`p${seq}`)} header={null} />);
  await screen.findByText("two pictures");
  return r;
};
const box = () => screen.getByRole("textbox", { name: "Write a comment" }) as HTMLTextAreaElement;
const type = (value: string) => fireEvent.change(box(), { target: { value, selectionStart: value.length } });

describe("writing a comment on a card", () => {
  it("tags somebody picked after @, posts under the user's name, and shows the comment", async () => {
    await open();
    type("please check @to");
    fireEvent.click(await screen.findByRole("option", { name: "Tobin Ray" }));
    expect(box().value).toBe("please check @Tobin Ray ");
    type("please check @Tobin Ray today");
    fireEvent.click(screen.getByRole("button", { name: "Comment" }));
    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith("notion_post_comment", { pageId: `p${seq}`, parts: [{ text: "please check " }, { user: "u2" }, { text: " today" }], author: "Corin", picture: null }));
    expect(await screen.findByText("it's on the card")).toBeTruthy();
    expect(box().value).toBe("");
  });

  it("the keyboard picks a name, and Enter there doesn't post", async () => {
    await open();
    type("@");
    await screen.findAllByRole("option");
    fireEvent.keyDown(box(), { key: "ArrowDown" });
    fireEvent.keyDown(box(), { key: "Enter" });
    expect(box().value).toBe("@Tobin Ray ");
    expect(invokeMock).not.toHaveBeenCalledWith("notion_post_comment", expect.anything());
  });

  it("keeps what was typed when Notion refuses, and when another project is opened meanwhile", async () => {
    post = async () => { throw "Notion didn't allow the comment"; };
    const { unmount } = await open();
    type("don't lose me");
    fireEvent.click(screen.getByRole("button", { name: "Comment" }));
    expect((await screen.findByRole("alert")).textContent).toMatch(/didn't allow/);
    expect(box().value).toBe("don't lose me");
    unmount();
    await open();
    expect(box().value).toBe("don't lose me");
  });

  const paste = (file: File, html = "") => fireEvent.paste(box(), { clipboardData: { files: [file], getData: (t: string) => (t === "text/html" ? html : "") } });
  const shot = (name = "image.png") => new File(["x"], name, { type: "image/png" });

  it("posts a pasted picture with the words, and it can be taken away again", async () => {
    await open();
    paste(shot());
    expect(await screen.findByAltText("Picture.png")).toBeTruthy();
    const send = screen.getByRole("button", { name: "Comment" }) as HTMLButtonElement;
    expect(send.disabled).toBe(true);
    expect(screen.getByText("Write a few words to go with it")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Remove picture" }));
    expect(screen.queryByAltText("Picture.png")).toBeNull();
    paste(shot());
    await screen.findByAltText("Picture.png");
    type("see this frame");
    fireEvent.click(send);
    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith("notion_post_comment", { pageId: `p${seq}`, parts: [{ text: "see this frame" }], author: "Corin", picture: { name: "Picture.png", base64: "QUJD" } }));
    await waitFor(() => expect(screen.queryByAltText("Picture.png")).toBeNull());
  });

  it("says when a picture can't be read, and leaves copied table cells as text", async () => {
    await open();
    paste(shot("bad.heic"));
    expect((await screen.findByRole("alert")).textContent).toMatch(/can't read/);
    const cells = { files: [shot()] as unknown as FileList, getData: () => "<table><tr><td>42</td></tr></table>" };
    expect(pastedPicture(cells)).toBeNull();
    expect(pastedPicture({ ...cells, getData: () => '<img src="x">' })).toBeTruthy();
    expect([pngName("image.png"), pngName("IMG 2041.jpeg")]).toEqual(["Picture.png", "IMG 2041.png"]);
  });

  it("an empty comment can't be posted", async () => {
    await open();
    type("   ");
    expect((screen.getByRole("button", { name: "Comment" }) as HTMLButtonElement).disabled).toBe(true);
  });
});

describe("pictures on a card", () => {
  it("open large in FDM, step through with the arrow keys, and close with Esc", async () => {
    await open();
    fireEvent.click(await screen.findByRole("button", { name: "View a.png" }));
    const name = () => screen.getByRole("dialog").getAttribute("aria-label");
    expect(name()).toBe("a.png");
    expect(screen.getByText("1 of 2")).toBeTruthy();
    fireEvent.keyDown(window, { key: "ArrowRight" });
    expect(name()).toBe("b.png");
    fireEvent.click(screen.getByRole("button", { name: "Next picture" }));
    expect(name()).toBe("a.png");
    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
    // Each picture was fetched once, however often it was shown.
    expect(invokeMock.mock.calls.filter(([c]) => c === "notion_image").length).toBeLessThanOrEqual(2);
  });
});
