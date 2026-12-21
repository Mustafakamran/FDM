import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const invokeMock = vi.fn();
let hear: ((e: { payload: unknown }) => void) | undefined;
vi.mock("@tauri-apps/api/core", () => ({ invoke: (...a: unknown[]) => invokeMock(...a) }));
vi.mock("@tauri-apps/api/event", () => ({
  listen: (name: string, f: (e: { payload: unknown }) => void) => { if (name === "link-copy") hear = f; return Promise.resolve(() => {}); },
}));

import { CopyPill, CopyToDropboxHost, LinkFolderActions } from "./CopyToDropbox";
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
beforeEach(() => {
  localStorage.clear();
  plan = async () => ({ name: "Mia & Leo RAW", files: 40, bytes: 100 * GB });
  invokeMock.mockReset();
  invokeMock.mockImplementation(async (cmd: string, args?: { baseAccountId?: string }) => {
    if (cmd === "dropbox_link_url") return URL_;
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
  useLinkCopies.setState({ ask: null, running: [] });
  useToasts.setState({ toasts: [] });
});
const ask = async () => {
  render(<><LinkFolderActions account={{ id: "dropboxlink_1", provider: "dropbox", label: "x" }} name="Mia & Leo RAW" /><CopyToDropboxHost /><ToastHost /></>);
  fireEvent.click(await screen.findByRole("button", { name: "Copy to Dropbox" }));
  return screen.findByRole("dialog");
};

describe("a Dropbox link that's in none of the accounts", () => {
  it("opens in Files like any folder, kept under Shared Links by the folder's name", async () => {
    const accounts = useApp.getState().accounts;
    useApp.setState({ loadAccounts: async () => useApp.setState({ accounts: [...accounts, { id: "dropboxlink_new", provider: "dropbox", label: "new" }] }) } as never);
    render(<><OpenFolder p={project} url={URL_} /><CopyToDropboxHost /></>);
    fireEvent.click(screen.getByRole("button", { name: "Open folder in FDM" }));
    await waitFor(() => expect(useApp.getState().view).toEqual({ kind: "browse", accountId: "dropboxlink_new", section: "all", path: "" }));
    // The first account couldn't read it: the next one was tried.
    expect(invokeMock.mock.calls.filter((c) => c[0] === "add_dropbox_link").map((c) => c[1].baseAccountId)).toEqual(["dropbox_small", "dropbox_big"]);
    expect(useAccountMeta.getState().byId.dropboxlink_new?.label).toBe("Mia & Leo RAW");
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("asks where to copy it, with each account's free space; a full one can't be picked", async () => {
    const dlg = await ask();
    expect(useToasts.getState().toasts).toEqual([]);
    await within(dlg).findByText(/40 files/);
    expect(within(dlg).queryByRole("button", { name: "Look inside" })).toBeNull();
    const radios = within(dlg).getAllByRole("radio");
    expect(radios.map((r) => r.getAttribute("aria-label"))).toEqual(["Archive", "Studio"]);
    expect((radios[0] as HTMLButtonElement).disabled).toBe(true);
    expect(radios[0].textContent).toContain("Only ");
    // The one with room is picked already.
    expect(radios[1].getAttribute("aria-checked")).toBe("true");
    fireEvent.click(within(dlg).getByRole("button", { name: "Copy to Dropbox" }));
    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith("link_copy_start", { url: URL_, accountId: "dropbox_big" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(useLinkCopies.getState().running).toHaveLength(1);
  });

  it("says why when the folder can't be counted, and doesn't copy blindly", async () => {
    plan = async () => { throw "This link doesn't work any more."; };
    const dlg = await ask();
    expect((await within(dlg).findByRole("alert")).textContent).toBe("This link doesn't work any more.");
    expect((within(dlg).getByRole("button", { name: "Copy to Dropbox" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("when it's done, says so, and the link is asked about anew", async () => {
    render(<><CopyToDropboxHost /><ToastHost /></>);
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
