import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";

const invokeMock = vi.fn();
const sizeMock = vi.fn();
vi.mock("@tauri-apps/api/core", () => ({ invoke: (...a: unknown[]) => invokeMock(...a) }));
vi.mock("@tauri-apps/api/event", () => ({ listen: () => Promise.resolve(() => {}) }));
vi.mock("../../lib/rc/browse", async (real) => ({ ...(await real<object>()), folderSize: (...a: unknown[]) => sizeMock(...a) }));
vi.mock("../../lib/projects/size-picture", async (real) => ({ ...(await real<object>()), drawSizes: (rows: { files: number; bytes: number }[]) => `data:image/png;base64,${rows.map((r) => `${r.files}x${r.bytes}`).join("_")}` }));

import { ConfirmSizeDialog } from "./ConfirmSizeDialog";
import { useProjects } from "../../store/projects";
import { useSettings } from "../../store/settings";
import { useHome } from "../../store/home";
import type { Account } from "../../lib/tauri/commands";
import type { NotionProject } from "../../lib/tauri/projects";

const mk = (id: string, name: string): NotionProject => ({
  id, name, client: "Lumen Media", rawLinks: [], briefLinks: [], accountManagerIds: ["am"], accountManagerNames: ["Tobin Ray"], assigneeIds: [], progress: "Not Downloaded", hardDrives: [], sizeGb: null, date: null, url: "",
});
const ACCOUNT = { id: "dropbox_x", provider: "dropbox", label: "x" } as Account;
const posted = () => invokeMock.mock.calls.filter(([c]) => c === "notion_post_comment");

beforeEach(() => {
  sizeMock.mockReset();
  sizeMock.mockResolvedValue({ bytes: 1000, count: 461 });
  invokeMock.mockReset();
  invokeMock.mockImplementation(async (cmd: string) => {
    if (cmd === "notion_find_couple_cards") return [];
    if (cmd === "notion_review_card") return { accountManagers: [{ id: "am", name: "Tobin Ray" }], people: [{ id: "am", name: "Tobin Ray" }] };
    return { id: "c", author: "FDM", at: "", text: null, files: [] };
  });
  useSettings.setState({ notionDbId: "db" });
  useHome.setState({ userName: "Corin" });
  useProjects.setState({ projects: [mk("a", "Wynne & Bram Reception"), mk("b", "Mia & Leo")], projectsLoaded: true, loading: false });
});

describe("confirming a folder's size in Notion", () => {
  it("finds the card by the folder's name, tags its account manager, and posts the fresh count", async () => {
    const onClose = vi.fn();
    render(<ConfirmSizeDialog account={ACCOUNT} folders={[{ path: "Raw/Wynne & Bram Reception", name: "Wynne & Bram Reception", date: "2026-12-01", bytes: 5, files: 1 }]} onClose={onClose} />);
    expect(screen.getByText("Wynne & Bram Reception")).toBeTruthy();
    const send = screen.getByRole("button", { name: "Send" }) as HTMLButtonElement;
    // What FDM remembered may be old: it can't be sent before the folder is counted again.
    expect(send.disabled).toBe(true);
    await waitFor(() => expect(send.disabled).toBe(false));
    await waitFor(() => expect((screen.getByRole("textbox") as HTMLTextAreaElement).value).toBe("@Tobin Ray Confirm GB and total file"));
    fireEvent.click(send);
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(posted()[0][1]).toEqual({ pageId: "a", parts: [{ user: "am" }, { text: " Confirm GB and total file" }], author: "Corin", picture: { name: "Wynne & Bram Reception size.png", base64: "461x1000" } });
  });

  it("doesn't guess: an unclear folder asks for the project first", async () => {
    render(<ConfirmSizeDialog account={ACCOUNT} folders={[{ path: "Card dump", name: "Card dump", date: "" }]} onClose={() => {}} />);
    await waitFor(() => expect(screen.queryByText(/Counting the files/)).toBeNull());
    expect((screen.getByRole("button", { name: "Send" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Choose project" }));
    fireEvent.change(screen.getByRole("searchbox", { name: "Search projects" }), { target: { value: "mia" } });
    fireEvent.click(await screen.findByText("Mia & Leo"));
    await waitFor(() => expect((screen.getByRole("button", { name: "Send" }) as HTMLButtonElement).disabled).toBe(false));
    expect(posted()).toEqual([]);
  });

  it("says why when the folder can't be counted, and tries again", async () => {
    sizeMock.mockRejectedValueOnce(new Error("offline"));
    render(<ConfirmSizeDialog account={ACCOUNT} folders={[{ path: "Mia & Leo", name: "Mia & Leo", date: "" }]} project={mk("b", "Mia & Leo")} onClose={() => {}} />);
    expect((await screen.findByRole("alert")).textContent).toMatch(/offline/);
    expect((screen.getByRole("button", { name: "Send" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect((screen.getByRole("button", { name: "Send" }) as HTMLButtonElement).disabled).toBe(false));
  });
});
