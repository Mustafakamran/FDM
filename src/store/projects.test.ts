import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const invokeMock = vi.fn();
vi.mock("@tauri-apps/api/core", () => ({ invoke: (...a: unknown[]) => invokeMock(...a) }));
vi.mock("../lib/drive-link", () => ({ downloadShortcutFolder: vi.fn(async () => {}) }));

import { useProjects, cancelDropboxPolls, LEDGER_KEY } from "./projects";
import { useSettings } from "./settings";
import { useTransfers } from "./transfers";
import { useHistory, type HistoryEntry } from "./history";
import type { NotionProject, ExtDrive } from "../lib/tauri/projects";
import type { LedgerEntry } from "../lib/projects/pipeline";

const P: NotionProject = {
  id: "page1", name: "Sam and Alex", client: "Acme", rawLinks: ["https://wetransfer.com/downloads/a"], briefLinks: [],
  accountManagerIds: ["am1"], accountManagerNames: [], assigneeIds: [], progress: "Not Downloaded",
  hardDrives: ["Texas 2TB"], sizeGb: null, date: null, url: "https://notion.so/page1",
};
const DIR = "/stage/Acme/Sam and Alex";
const WT_DIR = `${DIR}/WeTransfer transfer`;
const DRIVE: ExtDrive = { name: "Texas 2TB", path: "/Volumes/Texas 2TB", total: 1e12, free: 5e11 };

const enqueue = vi.fn();
const enqueueUrl = vi.fn();
let responses: Record<string, (args: any) => unknown>;

function calls(cmd: string) {
  return invokeMock.mock.calls.filter((c) => c[0] === cmd);
}
function hist(over: Partial<HistoryEntry>): HistoryEntry {
  return { jobId: 1, name: "f", accountId: "wetransfer", dest: WT_DIR, size: 10, status: "success", at: 1, ...over };
}
function seed(over: Partial<LedgerEntry> = {}) {
  const e: LedgerEntry = { pageId: P.id, client: P.client, couple: P.name, projectDir: DIR, sources: [], drives: {}, ...over };
  useProjects.setState({ ledger: { [P.id]: e } });
}

beforeEach(() => {
  vi.useRealTimers();
  useProjects.setState({ projects: [], sources: {}, loading: false, error: null, ledger: {}, drives: [DRIVE] });
  invokeMock.mockReset();
  localStorage.clear();
  enqueue.mockReset();
  enqueueUrl.mockReset();
  responses = { list_external_drives: () => [DRIVE], notion_set_progress: () => ({ outcome: "Updated" }) };
  invokeMock.mockImplementation((cmd: string, args: unknown) => {
    const r = responses[cmd];
    return Promise.resolve(r ? r(args) : undefined);
  });
  useSettings.setState({ notionDbId: "db", projectStaging: "/stage", autoCopy: false, notionWriteBack: true });
  useTransfers.setState({ queue: [], inflight: [], jobs: [], enqueue, enqueueUrl } as never);
  useHistory.setState({ items: [] });
});

afterEach(() => cancelDropboxPolls());

describe("refresh / newSources", () => {
  it("unions raw + brief + comment links; skips comments for finished projects", async () => {
    const done: NotionProject = { ...P, id: "page2", progress: "Success", rawLinks: ["https://x/1"] };
    responses.notion_list_projects = () => [{ ...P, briefLinks: ["https://wetransfer.com/downloads/a", "https://mega.nz/folder/b"] }, done];
    responses.notion_comment_links = () => ["https://mega.nz/folder/c", " https://wetransfer.com/downloads/a "];
    await useProjects.getState().refresh();
    expect(useProjects.getState().sources[P.id]).toEqual([
      "https://wetransfer.com/downloads/a", "https://mega.nz/folder/b", "https://mega.nz/folder/c",
    ]);
    expect(useProjects.getState().sources["page2"]).toEqual(["https://x/1"]);
    expect(calls("notion_comment_links")).toHaveLength(1);
    expect(calls("notion_comment_links")[0][1]).toEqual({ pageId: P.id, authorIds: ["am1"] });
  });

  it("records a refresh failure in `error`", async () => {
    responses.notion_list_projects = () => { throw new Error("boom"); };
    invokeMock.mockImplementation((cmd: string) => (cmd === "notion_list_projects" ? Promise.reject(new Error("boom")) : Promise.resolve(undefined)));
    await useProjects.getState().refresh();
    expect(useProjects.getState().error).toBe("boom");
    expect(useProjects.getState().loading).toBe(false);
  });

  it("newSources: only for a project that already has ledger sources", () => {
    useProjects.setState({ sources: { [P.id]: ["u1", "u2"] } });
    expect(useProjects.getState().newSources(P)).toEqual([]); // no ledger entry
    seed({ sources: [{ url: "u1", kind: "other", dir: "/d", status: "done" }] });
    expect(useProjects.getState().newSources(P)).toEqual(["u2"]);
  });
});

describe("startSource + history sync + Notion write-back", () => {
  async function started() {
    await useProjects.getState().startSource(P, "https://wetransfer.com/downloads/a");
  }

  it("enqueues a transfer link into projectDir/<name> and marks queued", async () => {
    await started();
    expect(enqueueUrl).toHaveBeenCalledWith("https://wetransfer.com/downloads/a", WT_DIR);
    expect(useProjects.getState().ledger[P.id].sources[0]).toMatchObject({ status: "queued", dir: WT_DIR, kind: "wetransfer" });
  });

  it("marks done from history and writes back Downloaded exactly once", async () => {
    await started();
    useHistory.setState({ items: [hist({})] });
    await vi.waitFor(() => expect(calls("notion_set_progress")).toHaveLength(1));
    expect(calls("notion_set_progress")[0][1]).toEqual({ pageId: P.id, from: "Not Downloaded", to: "Downloaded" });
    expect(useProjects.getState().ledger[P.id].sources[0].status).toBe("done");
    // more history/transfer churn must not re-fire it
    useHistory.setState({ items: [hist({}), hist({ jobId: 2, name: "g" })] });
    useProjects.getState().syncLedger();
    await Promise.resolve();
    expect(calls("notion_set_progress")).toHaveLength(1);
  });

  it("does not mark done while transfers for that dir are still pending", async () => {
    await started();
    useTransfers.setState({ queue: [{ id: "q", accountId: "x", item: {}, dest: `${WT_DIR}/sub`, lane: "primary" }] } as never);
    useHistory.setState({ items: [hist({})] });
    expect(useProjects.getState().ledger[P.id].sources[0].status).toBe("queued");
    expect(calls("notion_set_progress")).toHaveLength(0);
  });

  it("marks failed when a file failed, and never writes back", async () => {
    await started();
    useHistory.setState({ items: [hist({ status: "failed", error: "disk full" })] });
    const s = useProjects.getState().ledger[P.id].sources[0];
    expect(s).toMatchObject({ status: "failed", error: "disk full" });
    expect(calls("notion_set_progress")).toHaveLength(0);
  });

  it("stores a note when Notion skips the update", async () => {
    responses.notion_set_progress = () => ({ outcome: "Skipped", current: "Editing" });
    await started();
    useHistory.setState({ items: [hist({})] });
    await vi.waitFor(() => expect(useProjects.getState().ledger[P.id].notionNote).toBe("Status is Editing in Notion — not updated"));
  });

  it("skips write-back entirely when notionWriteBack is off", async () => {
    useSettings.setState({ notionWriteBack: false });
    await started();
    useHistory.setState({ items: [hist({})] });
    await Promise.resolve();
    expect(useProjects.getState().ledger[P.id].sources[0].status).toBe("done");
    expect(calls("notion_set_progress")).toHaveLength(0);
  });

  it("drive link with no reader fails with a clear message", async () => {
    responses.drive_find_reader = () => null;
    await useProjects.getState().startSource(P, "https://drive.google.com/drive/folders/abc123");
    expect(useProjects.getState().ledger[P.id].sources[0]).toMatchObject({ status: "failed", error: "Not shared with your Drive accounts yet" });
  });

  it("persists the ledger", async () => {
    await started();
    expect(JSON.parse(localStorage.getItem(LEDGER_KEY)!)[P.id].sources[0].status).toBe("queued");
  });
});

describe("addToDropbox", () => {
  const url = "https://www.dropbox.com/scl/fo/abc/xyz?rlkey=k";
  it("opens the link, polls, and enqueues the saved copy; a second call does not duplicate the poll", async () => {
    vi.useFakeTimers();
    let found = false;
    responses.dropbox_link_meta = () => ({ name: "Raw", id: "id:1", sharedFolderId: null, isFolder: true });
    responses.dropbox_find_saved = () => (found ? { accountId: "dbx_1", path: "/Raw" } : null);
    await useProjects.getState().addToDropbox(P, url);
    await useProjects.getState().addToDropbox(P, url);
    expect(calls("open_in_file_manager")).toHaveLength(1);
    expect(calls("dropbox_find_saved")[0][1]).toEqual({ name: "Raw", sharedFolderId: null, fileId: "id:1" });
    expect(useProjects.getState().ledger[P.id].sources[0].status).toBe("cloud-pending");
    found = true;
    await vi.advanceTimersByTimeAsync(4100);
    expect(enqueue).toHaveBeenCalledTimes(1);
    expect(enqueue).toHaveBeenCalledWith("dbx_1", [{ path: "/Raw", name: "Raw", isDir: true, size: 0, id: "" }], `${DIR}/Raw`);
    expect(useProjects.getState().ledger[P.id].sources[0]).toMatchObject({ status: "queued", dropbox: { accountId: "dbx_1", path: "/Raw" } });
  });

  it("fails after 10 minutes without a match", async () => {
    vi.useFakeTimers();
    responses.dropbox_link_meta = () => ({ name: "Raw", id: "id:1", isFolder: true });
    responses.dropbox_find_saved = () => null;
    await useProjects.getState().addToDropbox(P, url);
    await vi.advanceTimersByTimeAsync(10 * 60 * 1000 + 5000);
    expect(useProjects.getState().ledger[P.id].sources[0]).toMatchObject({ status: "failed", error: "Not found in your connected Dropbox accounts" });
  });
});

describe("copyTo / removeLocal", () => {
  const done = { url: "u", kind: "other" as const, dir: WT_DIR, status: "done" as const };
  const DST = "/Volumes/Texas 2TB/Acme/Sam and Alex";

  it("records verified, writes back Copied once (and nothing else)", async () => {
    seed({ sources: [done], notionDownloadedSent: true });
    responses.compare_project = () => ({ kind: "Missing" });
    responses.copy_project = () => ({ ok: true, missing: [], sizeMismatch: [], skipped: [], error: null });
    await useProjects.getState().copyTo(P, ["Texas 2TB"]);
    const e = useProjects.getState().ledger[P.id];
    expect(e.drives["Texas 2TB"]).toMatchObject({ status: "verified", path: DST });
    expect(calls("copy_project")[0][1]).toMatchObject({ src: DIR, dst: DST });
    expect(calls("notion_set_progress")).toHaveLength(1);
    expect(calls("notion_set_progress")[0][1]).toEqual({ pageId: P.id, from: "Downloaded", to: "Copied" });
    await useProjects.getState().copyTo(P, ["Texas 2TB"]);
    expect(calls("notion_set_progress")).toHaveLength(1);
    expect(calls("delete_dir_permanently")).toHaveLength(0); // autoCopy off
  });

  it("records failed with the report error", async () => {
    seed({ sources: [done] });
    responses.compare_project = () => ({ kind: "Missing" });
    responses.copy_project = () => ({ ok: false, missing: ["a"], sizeMismatch: [], skipped: [], error: null });
    await useProjects.getState().copyTo(P, ["Texas 2TB"]);
    const d = useProjects.getState().ledger[P.id].drives["Texas 2TB"];
    expect(d.status).toBe("failed");
    expect(d.error).toContain("1 missing");
    expect(calls("notion_set_progress").filter((c) => c[1].to === "Copied")).toHaveLength(0);
  });

  it("records a thrown copy as failed and surfaces the error", async () => {
    seed({ sources: [done], notionDownloadedSent: true });
    invokeMock.mockImplementation((cmd: string) => (cmd === "copy_project" ? Promise.reject("disk gone") : Promise.resolve(cmd === "compare_project" ? { kind: "Missing" } : cmd === "list_external_drives" ? [DRIVE] : undefined)));
    await useProjects.getState().copyTo(P, ["Texas 2TB"]);
    expect(useProjects.getState().ledger[P.id].drives["Texas 2TB"]).toMatchObject({ status: "failed", error: "disk gone" });
    expect(useProjects.getState().error).toBe("disk gone");
  });

  it("need-space and conflict never start a copy", async () => {
    seed({ sources: [done] });
    responses.compare_project = () => ({ kind: "Subset", missingBytes: 9e11 });
    await useProjects.getState().copyTo(P, ["Texas 2TB"]);
    expect(useProjects.getState().ledger[P.id].drives["Texas 2TB"].status).toBe("failed");
    responses.compare_project = () => ({ kind: "Different", conflicts: ["a.mov"] });
    await useProjects.getState().copyTo(P, ["Texas 2TB"]);
    expect(useProjects.getState().ledger[P.id].drives["Texas 2TB"].error).toContain("a.mov");
    expect(calls("copy_project")).toHaveLength(0);
  });

  it("autoCopy removes the local copy after verification, with the staging root as allowedRoot", async () => {
    useSettings.setState({ autoCopy: true });
    seed({ sources: [done] });
    responses.compare_project = () => ({ kind: "Identical" });
    await useProjects.getState().copyTo(P, ["Texas 2TB"]);
    expect(calls("delete_dir_permanently")).toHaveLength(1);
    expect(calls("delete_dir_permanently")[0][1]).toEqual({ path: DIR, allowedRoot: "/stage" });
    expect(useProjects.getState().ledger[P.id].localRemoved).toBe(true);
  });

  it("removeLocal refuses unless every chosen drive is verified", async () => {
    seed({ sources: [done], chosenDrives: ["Texas 2TB"], drives: { "Texas 2TB": { status: "failed", path: DST } } });
    await useProjects.getState().removeLocal(P);
    expect(calls("delete_dir_permanently")).toHaveLength(0);
    expect(useProjects.getState().error).toBeTruthy();
  });

  it("removeLocal passes allowedRoot = effective staging", async () => {
    seed({ sources: [done], chosenDrives: ["Texas 2TB"], drives: { "Texas 2TB": { status: "verified", path: DST } } });
    await useProjects.getState().removeLocal(P);
    expect(calls("delete_dir_permanently")[0][1]).toEqual({ path: DIR, allowedRoot: "/stage" });
  });
});

describe("deleteFromDrive", () => {
  it("passes the drive's own path as allowedRoot, and refuses unknown drives", async () => {
    await useProjects.getState().deleteFromDrive(DRIVE, "/Volumes/Texas 2TB/Old/Proj");
    expect(calls("delete_dir_permanently")[0][1]).toEqual({ path: "/Volumes/Texas 2TB/Old/Proj", allowedRoot: "/Volumes/Texas 2TB" });
    invokeMock.mockClear();
    await useProjects.getState().deleteFromDrive({ ...DRIVE, path: "/Volumes/Other" }, "/Volumes/Other/x");
    expect(calls("delete_dir_permanently")).toHaveLength(0);
  });
});
