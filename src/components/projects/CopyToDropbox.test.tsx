import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const invokeMock = vi.fn();
const listMock = vi.fn();
vi.mock("../../lib/rc/browse", async (real) => ({ ...(await real<object>()), listFolder: (...a: unknown[]) => listMock(...a) }));
let hear: ((e: { payload: unknown }) => void) | undefined;
vi.mock("@tauri-apps/api/core", () => ({ invoke: (...a: unknown[]) => invokeMock(...a) }));
vi.mock("@tauri-apps/api/event", () => ({
  listen: (name: string, f: (e: { payload: unknown }) => void) => { if (name === "link-copy") hear = f; return Promise.resolve(() => {}); },
}));

import { CopyPill, LinkBrowserHost } from "./CopyToDropbox";
import { OpenFolder } from "./LinkActions";
import { ToastHost } from "../ToastHost";
import { useApp } from "../../store/app";
import { useStorage } from "../../store/storage";
import { useAccountMeta } from "../../store/account-meta";
import { useLinkCopies } from "../../store/link-copy";
import { useToasts } from "../../store/toast";
import { linkContents } from "../../lib/projects/open-render";
import type { LinkCopy, NotionProject } from "../../lib/tauri/projects";

const GB = 1e9;
const URL_ = "https://www.dropbox.com/scl/fo/raw1/a?rlkey=r&dl=0";
const project = { id: "p1", name: "Mia & Leo", client: "Lumen Media", rawLinks: [URL_], briefLinks: [], url: "" } as unknown as NotionProject;
const copy = (over: Partial<LinkCopy>): LinkCopy => ({ id: 7, url: URL_, accountId: "dropbox_big", name: "Mia & Leo RAW", path: "Mia & Leo RAW", files: 40, bytes: 100 * GB, doneFiles: 10, doneBytes: 25 * GB, hereBytes: 0, now: "", state: "running", error: null, ...over });

let plan: () => Promise<unknown>;
let top: () => Promise<unknown>;
let own: unknown;
const opened = async () => ({ name: "Mia & Leo RAW", isFile: false, accountId: "dropboxlink_rv1", items: items(["Party"]) });
beforeEach(() => {
  localStorage.clear();
  plan = async () => ({ name: "Mia & Leo RAW", files: 40, bytes: 100 * GB });
  top = opened;
  own = null;
  listMock.mockReset();
  listMock.mockImplementation(async (_: unknown, path: string) => (path ? [] : items(["Clients"], ["notes.txt", 3])));
  invokeMock.mockReset();
  invokeMock.mockImplementation(async (cmd: string, args?: { baseAccountId?: string }) => {
    if (cmd === "link_open") return top();
    if (cmd === "link_own") return own;
    if (cmd === "dropbox_link_list") return items(["C0012.MP4", 9]);
    if (cmd === "add_dropbox_link") {
      if (args?.baseAccountId === "dropbox_small") throw "couldn't open that link";
      return { id: "dropboxlink_new", provider: "dropbox", label: "new" };
    }
    if (cmd === "review_link_files") return { name: "Mia & Leo RAW", files: [], folder: null };
    if (cmd === "link_copy_plan") return plan();
    if (cmd === "link_copy_list") return [];
    if (cmd === "link_copy_start") return copy({ doneFiles: 0, files: 0 });
    return undefined;
  });
  useAccountMeta.setState({ byId: { dropbox_big: { label: "Studio" }, dropbox_small: { label: "Archive" } } } as never);
  useStorage.setState({ byAccount: { dropbox_big: { used: 500 * GB, total: 2000 * GB }, dropbox_small: { used: 1950 * GB, total: 2000 * GB } }, fetch: async () => {} } as never);
  useApp.setState({ accounts: [
    { id: "dropbox_small", provider: "dropbox", label: "Archive" }, { id: "dropbox_big", provider: "dropbox", label: "Studio" },
    { id: "dropboxlink_1", provider: "dropbox", label: "Some link" }, { id: "drive_a", provider: "drive", label: "Drive" },
  ] });
  useLinkCopies.setState({ open: null, running: [] });
  useToasts.setState({ toasts: [] });
});
const items = (...l: [string, number?][]) => l.map(([Name, Size]) => ({ Name, Path: Name, Size: Size ?? -1, IsDir: Size === undefined, ModTime: "", MimeType: "" }));
const openLink = () => {
  render(<><OpenFolder p={project} url={URL_} /><LinkBrowserHost /><ToastHost /></>);
  fireEvent.click(screen.getByRole("button", { name: "Open folder in FDM" }));
  return screen.getByRole("dialog");
};
const rows = (dlg: HTMLElement) => within(within(dlg).getByRole("list", { name: "Files" })).getAllByRole("button").map((b) => b.querySelector(".truncate")!.textContent);

describe("a Dropbox link that's in none of the accounts", () => {
  it("opens its dialog at once, loading in it, then lists the folder and goes into the ones inside", async () => {
    let ready!: (v: unknown) => void;
    top = () => new Promise((r) => (ready = r));
    const dlg = openLink();
    expect(within(dlg).getByTestId("link-loading")).toBeTruthy();
    expect(within(dlg).getAllByRole("status").length).toBeGreaterThan(0);
    await act(async () => ready({ name: "Mia & Leo RAW", isFile: false, accountId: "dropboxlink_rv1", items: items(["Song.mp3", 5], ["Party"], ["Ceremony"]) }));
    expect(rows(dlg)).toEqual(["Ceremony", "Party", "Song.mp3"]);
    expect(within(dlg).getByRole("heading", { name: "Mia & Leo RAW" })).toBeTruthy();
    fireEvent.click(within(dlg).getByRole("button", { name: /^Party/ }));
    expect(within(dlg).getByTestId("link-loading")).toBeTruthy();
    await waitFor(() => expect(rows(dlg)).toEqual(["C0012.MP4"]));
    expect(invokeMock).toHaveBeenCalledWith("dropbox_link_list", { accountId: "dropboxlink_rv1", path: "Party" });
    fireEvent.click(within(dlg).getByRole("button", { name: "Up" }));
    expect(rows(dlg)).toHaveLength(3);
    fireEvent.keyDown(dlg, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("beside it, each account's free space; a full one can't be picked", async () => {
    const dlg = openLink();
    await within(dlg).findByText(/40 files/);
    const radios = within(dlg).getAllByRole("radio");
    expect(radios.map((r) => r.getAttribute("aria-label"))).toEqual(["Archive", "Studio"]);
    expect((radios[0] as HTMLButtonElement).disabled).toBe(true);
    expect(radios[0].textContent).toContain("Only ");
    // The one with room is picked already.
    expect(radios[1].getAttribute("aria-checked")).toBe("true");
    fireEvent.click(within(dlg).getByRole("button", { name: "Copy to Dropbox" }));
    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith("link_copy_start", { url: URL_, accountId: "dropbox_big", folder: "" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(useLinkCopies.getState().running).toHaveLength(1);
  });

  it("copies into a folder picked in that account, folders only", async () => {
    const dlg = openLink();
    await within(dlg).findByText(/40 files/);
    fireEvent.click(within(dlg).getByRole("button", { name: "Choose folder" }));
    await waitFor(() => expect(rows(dlg)).toEqual(["Clients"]));
    fireEvent.click(within(dlg).getByRole("button", { name: /^Clients/ }));
    await waitFor(() => expect(listMock).toHaveBeenCalledWith(expect.objectContaining({ id: "dropbox_big" }), "Clients"));
    fireEvent.click(within(dlg).getByRole("button", { name: "Use this folder" }));
    expect(within(dlg).getByTitle("Clients")).toBeTruthy();
    expect(rows(dlg)).toEqual(["Party"]);
    fireEvent.click(within(dlg).getByRole("button", { name: "Copy to Dropbox" }));
    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith("link_copy_start", { url: URL_, accountId: "dropbox_big", folder: "Clients" }));
  });

  it("one that's in an account already isn't offered to copy, but to go to", async () => {
    own = { accountId: "dropbox_small", path: "Work/Mia & Leo RAW", folderId: "" };
    const dlg = openLink();
    expect(await within(dlg).findByText("Already in your Dropbox")).toBeTruthy();
    expect(within(dlg).queryByRole("button", { name: "Copy to Dropbox" })).toBeNull();
    fireEvent.click(within(dlg).getByRole("button", { name: "Open in Files" }));
    expect(useApp.getState().view).toEqual({ kind: "browse", accountId: "dropbox_small", section: "all", path: "Work/Mia & Leo RAW" });
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("opens in Files too, kept under Shared Links by the folder's name", async () => {
    const accounts = useApp.getState().accounts;
    useApp.setState({ loadAccounts: async () => useApp.setState({ accounts: [...accounts, { id: "dropboxlink_new", provider: "dropbox", label: "new" }] }) } as never);
    const dlg = openLink();
    await within(dlg).findByText(/40 files/);
    fireEvent.click(within(dlg).getByRole("button", { name: "Open in Files" }));
    await waitFor(() => expect(useApp.getState().view).toEqual({ kind: "browse", accountId: "dropboxlink_new", section: "all", path: "" }));
    // The first account couldn't read it: the next one was tried.
    expect(invokeMock.mock.calls.filter((c) => c[0] === "add_dropbox_link").map((c) => c[1].baseAccountId)).toEqual(["dropbox_small", "dropbox_big"]);
    expect(useAccountMeta.getState().byId.dropboxlink_new?.label).toBe("Mia & Leo RAW");
  });

  it("says why when the link can't be opened, and tries again", async () => {
    top = async () => { throw "This link doesn't work any more."; };
    const dlg = openLink();
    expect((await within(dlg).findByRole("alert")).textContent).toBe("This link doesn't work any more.");
    top = opened;
    fireEvent.click(within(dlg).getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(rows(dlg)).toEqual(["Party"]));
  });

  it("says why when it can't be counted, and doesn't copy blindly", async () => {
    plan = async () => { throw "This folder has more than 50000 files."; };
    const dlg = openLink();
    expect((await within(dlg).findByRole("alert")).textContent).toBe("This folder has more than 50000 files.");
    expect((within(dlg).getByRole("button", { name: "Copy to Dropbox" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("when it's done, says so, and the link is asked about anew", async () => {
    render(<><LinkBrowserHost /><ToastHost /></>);
    await linkContents(URL_);
    const asked = () => invokeMock.mock.calls.filter((c) => c[0] === "review_link_files").length;
    const before = asked();
    act(() => hear!({ payload: copy({}) }));
    expect(useLinkCopies.getState().running).toHaveLength(1);
    act(() => hear!({ payload: copy({ state: "done" }) }));
    expect(useLinkCopies.getState().running).toEqual([]);
    expect(screen.getByText(/Copied to Studio/)).toBeTruthy();
    await linkContents(URL_);
    expect(asked()).toBe(before + 1);
    fireEvent.click(screen.getByRole("button", { name: "Open" }));
    expect(useApp.getState().view).toMatchObject({ kind: "browse", accountId: "dropbox_big", path: "Mia & Leo RAW" });
  });

  it("shows how far a copy is, and can stop it", () => {
    render(<CopyPill c={copy({})} />);
    expect(screen.getByText(/10 of 40 files/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Stop copying" }));
    expect(invokeMock).toHaveBeenCalledWith("link_copy_stop", { id: 7 });
  });
});
