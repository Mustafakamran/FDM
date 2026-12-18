import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";

const invoke = vi.fn();
vi.mock("@tauri-apps/api/core", () => ({ invoke: (...a: unknown[]) => invoke(...a) }));
import { ReviewNotion } from "./ReviewNotion";
import { useProjects } from "../store/projects";
import { useReview, fileKey } from "../store/review";
import { useSettings } from "../store/settings";
import { useHome } from "../store/home";

const base = { rawLinks: [], briefLinks: [], accountManagerIds: [], accountManagerNames: [], assigneeIds: [], hardDrives: [], sizeGb: null, date: null, url: "" };
const target = { path: "x/Vada & Corin HLF.mov", name: "Vada & Corin HLF.mov", fileId: "", size: 1, ext: "mov" };
const pdf = vi.fn(async () => ({ base64: "UEQ=", name: "Vada & Corin HLF, review.pdf", notes: [{ time: 5, text: "Trim", frame: null }] }));
const show = () => render(<ReviewNotion accountId="a" target={target} notes={1} makePdf={pdf} />);
const sent = () => invoke.mock.calls.filter((c) => c[0] === "notion_send_review").map((c) => c[1]);
const review = () => useReview.getState().byFile[fileKey("a", target.path)];

beforeEach(() => {
  localStorage.clear();
  pdf.mockClear();
  invoke.mockReset();
  invoke.mockImplementation(async (cmd: string) => {
    if (cmd === "notion_review_card")
      return { progress: "done", editors: [{ id: "ed", name: "Tobin" }], accountManagers: [{ id: "am", name: "Rafferty" }], people: [{ id: "al", name: "Maren" }, { id: "ed", name: "Tobin" }], statuses: [{ name: "done", color: "green", group: "Complete" }, { name: "In Revision", color: "blue", group: "In progress" }, { name: "approved", color: "green", group: "Complete" }, { name: "on Hold", color: "red", group: "To-do" }] };
    if (cmd === "notion_send_review") return { commented: true, progressError: null };
  });
  useSettings.setState({ notionDbId: "db", notionTokenSet: true, reviewAlsoTag: [] } as never);
  useProjects.setState({ projects: [{ ...base, id: "p1", name: "Vada & Corin", client: "Kestrel Films", progress: "done" }], projectsLoaded: true } as never);
  useReview.setState({ byFile: { [fileKey("a", target.path)]: { status: "in_progress", comments: [{ id: "1", time: 5, text: "Trim", createdAt: 1 }] } } });
});

async function link() {
  fireEvent.click(screen.getByRole("button", { name: /Link a project/ }));
  fireEvent.click(await screen.findByRole("button", { name: /Vada & Corin.*Kestrel Films/ }));
  await waitFor(() => expect((screen.getByRole("button", { name: "Approve" }) as HTMLButtonElement).disabled).toBe(false));
}

describe("sending a review to Notion", () => {
  it("links the matching project and remembers it for the file", async () => {
    show();
    await link();
    expect(review().project).toMatchObject({ id: "p1", name: "Vada & Corin" });
    expect(localStorage.getItem("reviews_v1")).toContain("p1");
  });

  it("shows what will be posted, and posts nothing until Send is pressed", async () => {
    show();
    await link();
    fireEvent.click(screen.getByRole("button", { name: "Send revisions" }));
    await screen.findByText("@Tobin");
    expect(screen.getByRole("button", { name: "New status: In Revision" })).toBeTruthy();
    expect(await screen.findByText("Vada & Corin HLF, review.pdf")).toBeTruthy();
    expect(sent()).toEqual([]);
    fireEvent.click(screen.getByRole("button", { name: "Tag someone" }));
    fireEvent.click(await screen.findByRole("button", { name: "Maren" }));
    fireEvent.click(screen.getByRole("button", { name: "Send to Notion" }));
    await waitFor(() => expect(sent()).toHaveLength(1));
    const a = sent()[0];
    expect(a).toMatchObject({ pageId: "p1", from: "done", to: "In Revision", comment: { pdfBase64: "UEQ=" } });
    expect(a.comment.parts.filter((x: { user?: string }) => x.user).map((x: { user: string }) => x.user)).toEqual(["ed", "al"]);
    await waitFor(() => expect(review().sent?.kind).toBe("revisions"));
    expect(review().status).toBe("reviewed");
    // Whoever was added is there next time.
    expect(useSettings.getState().reviewAlsoTag).toEqual([{ id: "al", name: "Maren" }]);
  });

  it("approves with GTG and the account manager, and the PDF when the cut has notes", async () => {
    show();
    await link();
    fireEvent.click(screen.getByRole("button", { name: "Approve" }));
    await screen.findByText("@Rafferty");
    await screen.findByText("Vada & Corin HLF, review.pdf");
    fireEvent.click(screen.getByRole("button", { name: "Send to Notion" }));
    await waitFor(() => expect(sent()).toHaveLength(1));
    expect(sent()[0]).toMatchObject({ to: "approved", comment: { parts: [{ text: "GTG " }, { user: "am" }], pdfBase64: "UEQ=" } });
  });

  it("approves a cut with no notes without a PDF", async () => {
    useReview.setState({ byFile: { [fileKey("a", target.path)]: { status: "in_progress", comments: [] } } });
    render(<ReviewNotion accountId="a" target={target} notes={0} makePdf={pdf} />);
    await link();
    fireEvent.click(screen.getByRole("button", { name: "Approve" }));
    await screen.findByText("@Rafferty");
    fireEvent.click(screen.getByRole("button", { name: "Send to Notion" }));
    await waitFor(() => expect(sent()).toHaveLength(1));
    expect(sent()[0]).toMatchObject({ comment: { pdfBase64: null } });
    expect(pdf).not.toHaveBeenCalled();
  });

  it("puts the file's link under the comment and signs it with your name from Home", async () => {
    const was = invoke.getMockImplementation()!;
    invoke.mockImplementation(async (cmd: string, a: unknown) => (cmd === "share_info" ? { link: { url: "https://www.dropbox.com/scl/fi/x/a.mov" } } : was(cmd, a)));
    useHome.setState({ userName: "Mustafa" } as never);
    render(<ReviewNotion accountId="dropbox_t" target={target} notes={0} makePdf={pdf} />);
    await link();
    fireEvent.click(screen.getByRole("button", { name: "Approve" }));
    await screen.findByText("FDM · Mustafa");
    await waitFor(() => expect((screen.getByRole("textbox", { name: "Comment" }) as HTMLTextAreaElement).value).toBe("GTG\nhttps://www.dropbox.com/scl/fi/x/a.mov"));
    fireEvent.click(screen.getByRole("button", { name: "Send to Notion" }));
    await waitFor(() => expect(sent()).toHaveLength(1));
    expect(sent()[0].comment).toMatchObject({ author: "Mustafa", parts: [{ text: "GTG\nhttps://www.dropbox.com/scl/fi/x/a.mov " }, { user: "am" }] });
    useHome.setState({ userName: "" } as never);
  });

  it("never posts the comment twice when only the progress failed", async () => {
    let n = 0;
    const was = invoke.getMockImplementation()!;
    invoke.mockImplementation(async (cmd: string, a: unknown) => (cmd === "notion_send_review" ? { commented: !n++, progressError: n === 1 ? "Notion rate limit hit" : null } : was(cmd, a)));
    show();
    await link();
    fireEvent.click(screen.getByRole("button", { name: "Approve" }));
    await screen.findByText("@Rafferty");
    fireEvent.click(screen.getByRole("button", { name: "Send to Notion" }));
    fireEvent.click(await screen.findByRole("button", { name: "Set status again" }));
    await waitFor(() => expect(sent()).toHaveLength(2));
    expect(sent()[1].comment).toBeNull();
  });

  it("shows the card's status and changes it from the dropdown, without a comment", async () => {
    show();
    await link();
    fireEvent.click(screen.getByRole("button", { name: "Status: done" }));
    fireEvent.click(screen.getByRole("option", { name: "on Hold" }));
    await waitFor(() => expect(sent()).toHaveLength(1));
    expect(sent()[0]).toMatchObject({ pageId: "p1", comment: null, from: "done", to: "on Hold" });
    expect(await screen.findByRole("button", { name: "Status: on Hold" })).toBeTruthy();
  });

  it("sends the status picked in the dialog", async () => {
    show();
    await link();
    fireEvent.click(screen.getByRole("button", { name: "Approve" }));
    fireEvent.click(await screen.findByRole("button", { name: "New status: approved" }));
    fireEvent.click(screen.getByRole("option", { name: "done" }));
    fireEvent.click(screen.getByRole("button", { name: "Send to Notion" }));
    await waitFor(() => expect(sent()).toHaveLength(1));
    expect(sent()[0].to).toBe("done");
  });

  it("suggests finished projects waiting for a review under the file's matches", async () => {
    useProjects.setState({ projects: [{ ...base, id: "p1", name: "Vada & Corin", client: "Kestrel Films", progress: "done" }, { ...base, id: "p2", name: "Mia & Leo", client: "Lumen", progress: "first done" }, { ...base, id: "p3", name: "Ivy & Max", client: "Lumen", progress: "In Progress" }] } as never);
    show();
    fireEvent.click(screen.getByRole("button", { name: /Link a project/ }));
    expect(screen.getAllByRole("heading", { level: 3 }).map((h) => h.textContent)).toEqual(["Matches this file", "Waiting for review"]);
    expect(screen.getByText("Mia & Leo")).toBeTruthy();
    expect(screen.queryByText("Ivy & Max")).toBeNull();
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "ivy" } });
    expect(screen.getByText("Ivy & Max")).toBeTruthy();
  });

  it("isn't there until Notion is connected", () => {
    useSettings.setState({ notionDbId: "" } as never);
    const { container } = show();
    expect(container.textContent).toBe("");
  });
});
