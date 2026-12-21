import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";

const invokeMock = vi.fn();
vi.mock("@tauri-apps/api/core", () => ({ invoke: (...a: unknown[]) => invokeMock(...a) }));
vi.mock("@tauri-apps/api/event", () => ({ listen: () => Promise.resolve(() => {}) }));

import { ShareToNotion } from "./ShareToNotion";
import { Text } from "./CardText";
import { useProjects } from "../../store/projects";
import { useSettings } from "../../store/settings";
import { useHome } from "../../store/home";
import { useLinkNames } from "../../lib/projects/open-render";
import type { Account } from "../../lib/tauri/commands";
import type { NotionProject } from "../../lib/tauri/projects";

const mk = (id: string, name: string) => ({
  id, name, client: "Lumen Media", rawLinks: [], briefLinks: [], accountManagerIds: ["am"], accountManagerNames: ["Tobin Ray"], assigneeIds: [], progress: "In Progress", hardDrives: [], sizeGb: null, date: null, url: "",
}) as NotionProject;
const ACCOUNT = { id: "dropbox_x", provider: "dropbox", label: "x" } as Account;
const LINK = "https://www.dropbox.com/scl/fo/v2/a?rlkey=k&dl=0";
const calls = (c: string) => invokeMock.mock.calls.filter(([x]) => x === c).map(([, a]) => a);
let has: string;
let refuse: string;

beforeEach(() => {
  localStorage.clear();
  has = "";
  refuse = "";
  invokeMock.mockReset();
  invokeMock.mockImplementation(async (cmd: string, a?: { path?: string }) => {
    if (cmd === "share_info") return { people: [], link: { access: "restricted", role: "viewer", url: has }, canManage: true, roles: [] };
    if (cmd === "dropbox_share_link") return a!.path!.includes("Teaser") ? LINK.replace("v2", "teaser") : LINK;
    if (cmd === "notion_review_card") return { accountManagers: [{ id: "am", name: "Tobin Ray" }], people: [{ id: "am", name: "Tobin Ray" }] };
    if (cmd === "notion_post_comment") { if (refuse) throw refuse; return { id: "c", author: "FDM", at: "", text: null, files: [] }; }
    return [];
  });
  useSettings.setState({ notionDbId: "db" });
  useHome.setState({ userName: "Corin" });
  useLinkNames.setState({ byLink: {} });
  useProjects.setState({ projects: [mk("a", "Wynne & Bram"), mk("b", "Mia & Leo")], projectsLoaded: true, loading: false, refreshComments: async () => {} });
});

describe("sharing a Dropbox link to Notion", () => {
  it("finds the project, tags its account manager, and posts each link under its name; no link is made before", async () => {
    const onClose = vi.fn();
    render(<ShareToNotion account={ACCOUNT} items={[{ path: "Renders/Mia & Leo v2", name: "Mia & Leo v2", isDir: true }, { path: "Renders/Teaser.mp4", name: "Teaser.mp4", isDir: false }]} onClose={onClose} />);
    const box = () => screen.getByRole("textbox") as HTMLTextAreaElement;
    await waitFor(() => expect(box().value).toBe("@Tobin Ray "));
    expect(screen.getByText(/Anyone with it can view/)).toBeTruthy();
    expect(calls("dropbox_share_link")).toEqual([]);
    fireEvent.change(box(), { target: { value: "@Tobin Ray shorter now" } });
    fireEvent.click(screen.getByRole("button", { name: "Share" }));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(calls("notion_post_comment")[0]).toMatchObject({ pageId: "b", author: "Corin", parts: [
      { user: "am" }, { text: " shorter now" }, { text: "\n" }, { text: "Mia & Leo v2", link: LINK }, { text: "\n" }, { text: "Teaser.mp4", link: LINK.replace("v2", "teaser") },
    ] });
  });

  it("says when the link is there already, asks for the project when it isn't clear, and why it failed", async () => {
    has = LINK;
    refuse = "Notion is busy";
    const onClose = vi.fn();
    render(<ShareToNotion account={ACCOUNT} items={[{ path: "Card dump", name: "Card dump", isDir: true }]} onClose={onClose} />);
    expect(await screen.findByText("Uses the link it already has.")).toBeTruthy();
    expect((screen.getByRole("button", { name: "Share" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Choose project" }));
    fireEvent.change(screen.getByRole("searchbox", { name: "Search projects" }), { target: { value: "wynne" } });
    fireEvent.click(await screen.findByText("Wynne & Bram"));
    fireEvent.click(screen.getByRole("button", { name: "Share" }));
    expect((await screen.findByRole("alert")).textContent).toBe("Notion is busy");
    expect(onClose).not.toHaveBeenCalled();
  });
});

describe("a link in a comment", () => {
  const p = mk("b", "Mia & Leo");
  it("pasted as plain words is a card with the folder's name", () => {
    useLinkNames.getState().learn(LINK, "Mia & Leo v2");
    render(<Text p={p} runs={[{ text: "@Tobin Ray", mention: true }, { text: `\n${LINK}` }]} />);
    expect(screen.getByText("Mia & Leo v2")).toBeTruthy();
    expect(screen.queryByText(/https:/)).toBeNull();
    expect(screen.getByRole("button", { name: "Open folder in FDM" })).toBeTruthy();
  });
  it("under its name on a line of its own is said once; inside a sentence the words stay", () => {
    useLinkNames.getState().learn(LINK, "Mia & Leo v2");
    const { unmount } = render(<Text p={p} runs={[{ text: "done\n" }, { text: "Mia & Leo v2", href: LINK }]} />);
    expect(screen.getAllByText("Mia & Leo v2")).toHaveLength(1);
    unmount();
    render(<Text p={p} runs={[{ text: "see " }, { text: "this folder", href: LINK }, { text: " please" }]} />);
    expect(screen.getByText("this folder")).toBeTruthy();
  });
});
