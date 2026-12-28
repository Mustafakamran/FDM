import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";

const invokeMock = vi.fn();
vi.mock("@tauri-apps/api/core", () => ({ invoke: (...a: unknown[]) => invokeMock(...a) }));
vi.mock("@tauri-apps/api/event", () => ({ listen: () => Promise.resolve(() => {}) }));

import { UploadDialog, uploadPlaces } from "./UploadDialog";
import { useApp } from "../../store/app";
import { useStorage } from "../../store/storage";
import type { DriveItem } from "./DriveFiles";

const GB = 1024 ** 3;
const acct = (id: string, label: string) => ({ id, provider: id.startsWith("dropbox") ? ("dropbox" as const) : ("drive" as const), label });
const render_: DriveItem = { Name: "Vada & Corin v2.mp4", Path: "/Volumes/Atlas 2TB/Renders/Vada & Corin v2.mp4", Size: 4 * GB, IsDir: false, ModTime: "", MimeType: "" };
const e = (Name: string, IsDir = true) => ({ Name, Path: Name, Size: IsDir ? -1 : 10, IsDir, ModTime: "", MimeType: "" });
let accounts: ReturnType<typeof acct>[];
let tree: Record<string, ReturnType<typeof e>[]>;
const calls = (c: string) => invokeMock.mock.calls.filter((x) => x[0] === c).map((x) => x[1]);
const show = (items = [render_]) => {
  const onClose = vi.fn();
  render(<UploadDialog items={items} sizeOf={(i) => i.Size} onClose={onClose} />);
  return onClose;
};
const uploadButton = () => screen.getByRole("button", { name: /^Upload (here|and replace)$/ }) as HTMLButtonElement;

beforeEach(() => {
  localStorage.clear();
  accounts = [acct("dropbox_a", "Lumen"), acct("drive_b", "Kestrel"), acct("teamdrive_c", "Edits"), acct("drivelink_d", "Linked")];
  tree = { "dropbox_a:": [e("Deliveries"), e("notes.txt", false)], "dropbox_a:Deliveries": [], "mydrive_b,skip_shortcuts=true:": [e("Films")] };
  invokeMock.mockReset();
  invokeMock.mockImplementation((cmd: string, a: any) => {
    if (cmd === "list_accounts") return Promise.resolve(accounts);
    if (cmd === "get_or_create_my_drive") { accounts = [...accounts, acct("mydrive_b", "Kestrel")]; return Promise.resolve(accounts[accounts.length - 1]); }
    if (cmd === "upload_start") return Promise.resolve(a.paths.map((_: string, i: number) => ({ jobId: i + 1, name: "x", finished: false, cancelled: false, kind: "upload" })));
    if (cmd === "rc_call") {
      const p = a.params;
      if (a.endpoint === "operations/list") return tree[p.fs + p.remote] ? Promise.resolve({ list: tree[p.fs + p.remote] }) : Promise.reject(new Error("directory not found"));
      if (a.endpoint === "operations/mkdir") { tree[p.fs + p.remote] = []; return Promise.resolve({}); }
    }
    return Promise.resolve(undefined);
  });
  useApp.setState({ accounts });
  useStorage.setState({ byAccount: { dropbox_a: { used: 0, total: 100 * GB }, drive_b: { used: 14 * GB, total: 15 * GB } } });
});

describe("uploading from a connected drive", () => {
  it("offers every Dropbox, each login's My Drive and Shared Drives, not Shared with me or links", () => {
    expect(uploadPlaces(accounts, (a) => a.label).map((p) => [p.id, p.label])).toEqual([
      ["dropbox_a", "Lumen"], ["mydrive_b", "Kestrel · My Drive"], ["teamdrive_c", "Edits"],
    ]);
  });

  it("uploads into the folder that's open, and starts there next time", async () => {
    const onClose = show();
    fireEvent.click(await screen.findByRole("button", { name: /Deliveries/ }));
    await screen.findByText("This folder is empty");
    fireEvent.click(uploadButton());
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(calls("upload_start")).toEqual([{ accountId: "dropbox_a", paths: [render_.Path], destPath: "Deliveries" }]);
    expect(JSON.parse(localStorage.getItem("drive_upload_last_v1")!)).toEqual({ id: "dropbox_a", path: "Deliveries" });
  });

  it("says when something is replaced", async () => {
    tree["dropbox_a:"].push(e("vada & corin V2.mp4", false));
    show();
    expect(await screen.findByText(/is already here and will be replaced/)).toBeTruthy();
    expect(uploadButton().textContent).toContain("Upload and replace");
  });

  it("can't pick an account without room for it", async () => {
    show();
    expect((await screen.findByRole("radio", { name: "Kestrel · My Drive" }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText("Only 1.00 GB free")).toBeTruthy();
  });

  it("makes a login's My Drive the first time it's used", async () => {
    show([{ ...render_, Size: 100 }]);
    fireEvent.click(await screen.findByRole("radio", { name: "Kestrel · My Drive" }));
    expect(await screen.findByRole("button", { name: /Films/ })).toBeTruthy();
    expect(calls("get_or_create_my_drive")).toHaveLength(1);
  });

  it("makes a new folder and goes in", async () => {
    show();
    await screen.findByRole("button", { name: /Deliveries/ });
    fireEvent.click(screen.getByRole("button", { name: "New folder" }));
    const field = screen.getByRole("textbox", { name: "Folder name" });
    fireEvent.change(field, { target: { value: "deliveries" } });
    expect(screen.getByRole("alert").textContent).toMatch(/already here/);
    fireEvent.change(field, { target: { value: "Renders" } });
    fireEvent.keyDown(field, { key: "Enter" });
    await screen.findByText("This folder is empty");
    fireEvent.click(uploadButton());
    await waitFor(() => expect(calls("upload_start")[0]).toMatchObject({ destPath: "Renders" }));
  });

  it("stays open when the upload can't start, and offers a way out of a folder that's gone", async () => {
    localStorage.setItem("drive_upload_last_v1", JSON.stringify({ id: "dropbox_a", path: "Gone" }));
    const onClose = show();
    fireEvent.click(await screen.findByRole("button", { name: "Go to the top" }));
    await screen.findByRole("button", { name: /Deliveries/ });
    const was = invokeMock.getMockImplementation()!;
    invokeMock.mockImplementation((cmd: string, a: any) => (cmd === "upload_start" ? Promise.reject(new Error("offline")) : was(cmd, a)));
    fireEvent.click(uploadButton());
    await waitFor(() => expect(calls("upload_start")).toHaveLength(1));
    await waitFor(() => expect(uploadButton().disabled).toBe(false));
    expect(onClose).not.toHaveBeenCalled();
  });

  it("closes with Esc wherever the focus is, a half-typed folder name first", async () => {
    const onClose = show();
    fireEvent.click(await screen.findByRole("button", { name: /Deliveries/ }));
    await screen.findByText("This folder is empty");
    fireEvent.click(screen.getByRole("button", { name: "New folder" }));
    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(screen.queryByRole("textbox", { name: "Folder name" })).toBeNull();
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(onClose).toHaveBeenCalled();
  });
});
