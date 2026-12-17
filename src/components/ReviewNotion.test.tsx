import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";

const invoke = vi.fn();
vi.mock("@tauri-apps/api/core", () => ({ invoke: (...a: unknown[]) => invoke(...a) }));
import { ReviewNotion } from "./ReviewNotion";
import { useProjects } from "../store/projects";
import { useReview, fileKey } from "../store/review";
import { useSettings } from "../store/settings";

const base = { rawLinks: [], briefLinks: [], accountManagerIds: [], accountManagerNames: [], assigneeIds: [], hardDrives: [], sizeGb: null, date: null, url: "" };
const target = { path: "x/Lori & Teven HLF.mov", name: "Lori & Teven HLF.mov", fileId: "", size: 1, ext: "mov" };
const pdf = vi.fn(async () => ({ base64: "UEQ=", name: "Lori & Teven HLF, review.pdf", notes: [{ time: 5, text: "Trim", frame: null }] }));
const show = () => render(<ReviewNotion accountId="a" target={target} notes={1} makePdf={pdf} />);
const sent = () => invoke.mock.calls.filter((c) => c[0] === "notion_send_review").map((c) => c[1]);
const review = () => useReview.getState().byFile[fileKey("a", target.path)];

beforeEach(() => {
  localStorage.clear();
  pdf.mockClear();
  invoke.mockReset();
  invoke.mockImplementation(async (cmd: string) => {
    if (cmd === "notion_review_card")
      return { progress: "done", editors: [{ id: "ed", name: "Hashir" }], accountManagers: [{ id: "am", name: "Junaid" }], people: [{ id: "al", name: "Alishba" }, { id: "ed", name: "Hashir" }] };
    if (cmd === "notion_send_review") return { commented: true, progressError: null };
  });
  useSettings.setState({ notionDbId: "db", notionTokenSet: true, reviewAlsoTag: [] } as never);
  useProjects.setState({ projects: [{ ...base, id: "p1", name: "Lori & Teven", client: "Sharp Films", progress: "done" }], projectsLoaded: true } as never);
  useReview.setState({ byFile: { [fileKey("a", target.path)]: { status: "in_progress", comments: [{ id: "1", time: 5, text: "Trim", createdAt: 1 }] } } });
});

async function link() {
  fireEvent.click(screen.getByRole("button", { name: /Link a project/ }));
  fireEvent.click(await screen.findByRole("button", { name: /Lori & Teven.*Sharp Films/ }));
}

describe("sending a review to Notion", () => {
  it("links the matching project and remembers it for the file", async () => {
    show();
    await link();
    expect(review().project).toMatchObject({ id: "p1", name: "Lori & Teven" });
    expect(localStorage.getItem("reviews_v1")).toContain("p1");
  });

  it("shows what will be posted, and posts nothing until Send is pressed", async () => {
    show();
    await link();
    fireEvent.click(screen.getByRole("button", { name: "Send revisions" }));
    await screen.findByText("@Hashir");
    expect(screen.getByText("In Revision")).toBeTruthy();
    expect(screen.getByText("Lori & Teven HLF, review.pdf")).toBeTruthy();
    expect(sent()).toEqual([]);
    fireEvent.click(screen.getByRole("button", { name: "Also tag" }));
    fireEvent.click(await screen.findByRole("button", { name: "Alishba" }));
    fireEvent.click(screen.getByRole("button", { name: "Send to Notion" }));
    await waitFor(() => expect(sent()).toHaveLength(1));
    const a = sent()[0];
    expect(a).toMatchObject({ pageId: "p1", from: "done", to: "In Revision", comment: { pdfBase64: "UEQ=" } });
    expect(a.comment.parts.filter((x: { user?: string }) => x.user).map((x: { user: string }) => x.user)).toEqual(["ed", "al"]);
    await waitFor(() => expect(review().sent?.kind).toBe("revisions"));
    expect(review().status).toBe("reviewed");
    // Whoever was added is there next time.
    expect(useSettings.getState().reviewAlsoTag).toEqual([{ id: "al", name: "Alishba" }]);
  });

  it("approves with GTG and the account manager, without a PDF", async () => {
    show();
    await link();
    fireEvent.click(screen.getByRole("button", { name: "Approve" }));
    await screen.findByText("@Junaid");
    fireEvent.click(screen.getByRole("button", { name: "Send to Notion" }));
    await waitFor(() => expect(sent()).toHaveLength(1));
    expect(sent()[0]).toMatchObject({ to: "approved", comment: { parts: [{ text: "GTG " }, { user: "am" }], pdfBase64: null } });
    expect(pdf).not.toHaveBeenCalled();
  });

  it("never posts the comment twice when only the progress failed", async () => {
    let n = 0;
    const was = invoke.getMockImplementation()!;
    invoke.mockImplementation(async (cmd: string, a: unknown) => (cmd === "notion_send_review" ? { commented: !n++, progressError: n === 1 ? "Notion rate limit hit" : null } : was(cmd, a)));
    show();
    await link();
    fireEvent.click(screen.getByRole("button", { name: "Approve" }));
    await screen.findByText("@Junaid");
    fireEvent.click(screen.getByRole("button", { name: "Send to Notion" }));
    fireEvent.click(await screen.findByRole("button", { name: "Set progress again" }));
    await waitFor(() => expect(sent()).toHaveLength(2));
    expect(sent()[1].comment).toBeNull();
  });

  it("isn't there until Notion is connected", () => {
    useSettings.setState({ notionDbId: "" } as never);
    const { container } = show();
    expect(container.textContent).toBe("");
  });
});
