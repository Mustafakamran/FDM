import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const invokeMock = vi.fn();
vi.mock("@tauri-apps/api/core", () => ({ invoke: (...a: unknown[]) => invokeMock(...a) }));
const evt = vi.hoisted(() => ({
  handler: null as null | ((e: { payload: unknown }) => void),
  listHandler: null as null | ((e: { payload: unknown }) => void),
  unlisten: vi.fn(),
  listUnlisten: vi.fn(),
}));
vi.mock("@tauri-apps/api/event", () => ({
  listen: (n: string, h: (e: { payload: unknown }) => void) => {
    if (n === "notion-list-progress") { evt.listHandler = h; return Promise.resolve(evt.listUnlisten); }
    evt.handler = h;
    return Promise.resolve(evt.unlisten);
  },
}));
vi.mock("../lib/drive-link", () => ({ downloadShortcutFolder: vi.fn(async () => {}), downloadViaSharedLink: vi.fn(async () => null) }));
const lookup = vi.hoisted(() => ({ result: { exact: null as unknown, byName: [] as unknown[] } }));
vi.mock("../lib/projects/drive-lookup", () => ({
  lookupDriveFolder: vi.fn(async () => lookup.result),
  liveLookupDeps: () => ({}),
}));

import {
  useProjects, cancelDropboxPolls, listenCopyProgress, recoverLedger, resumeAfterRestart, startDrivePolling, startProjectsPolling, LEDGER_KEY, PROJECTS_CACHE_KEY,
  CLIENT_MISSING, COPY_INTERRUPTED, DOWNLOAD_INTERRUPTED, DOWNLOAD_STOPPED,
} from "./projects";
import { downloadShortcutFolder, downloadViaSharedLink } from "../lib/drive-link";
import { useApp } from "./app";
import { useSettings } from "./settings";
import { useTransfers } from "./transfers";
import { useHistory, type HistoryEntry } from "./history";
import type { NotionProject, ExtDrive } from "../lib/tauri/projects";
import type { LedgerEntry } from "../lib/projects/pipeline";

const P: NotionProject = {
  id: "page1", name: "Remy and Jude", client: "Acme", rawLinks: ["https://wetransfer.com/downloads/a"], briefLinks: [],
  accountManagerIds: ["am1"], accountManagerNames: [], assigneeIds: [], progress: "Not Downloaded",
  hardDrives: ["Texas 2TB"], sizeGb: null, date: null, url: "https://notion.so/page1",
};
const DIR = "/stage/Acme/Remy and Jude";
const WT_DIR = `${DIR}/WeTransfer transfer`;
const DRIVE: ExtDrive = { name: "Texas 2TB", path: "/Volumes/Texas 2TB", total: 1e12, free: 5e11 };

const enqueue = vi.fn();
const enqueueUrl = vi.fn();
let responses: Record<string, (args: any) => unknown>;

function calls(cmd: string) {
  return invokeMock.mock.calls.filter((c) => c[0] === cmd);
}
function hist(over: Partial<HistoryEntry>): HistoryEntry {
  return { jobId: 1, name: "f", accountId: "wetransfer", dest: WT_DIR, size: 10, status: "success", at: Date.now() + 1000, ...over };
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

describe("drive scans", () => {
  it("scans each connected drive's folders, and rescans only when the set of drives changes", async () => {
    useProjects.setState({ drives: [], scans: {} });
    responses.drive_project_folders = (a: { drivePath: string }) => [{ client: "Acme", couple: "Remy and Jude", path: `${a.drivePath}/Acme/Remy and Jude` }];
    await useProjects.getState().refreshDrives();
    expect(useProjects.getState().scans[DRIVE.path]).toHaveLength(1);
    expect(calls("drive_project_folders")).toHaveLength(1);
    // The quiet poll sees only free space change: no rescan.
    responses.list_external_drives = () => [{ ...DRIVE, free: 1 }];
    await useProjects.getState().refreshDrives({ quiet: true });
    expect(calls("drive_project_folders")).toHaveLength(1);
    // A drive unplugged: its scan is dropped.
    responses.list_external_drives = () => [];
    await useProjects.getState().refreshDrives({ quiet: true });
    expect(useProjects.getState().scans[DRIVE.path]).toBeUndefined();
  });

  it("knownClients spans active, success and hidden cards", () => {
    useProjects.setState({
      projects: [{ ...P, client: "Acme" }], successProjects: [{ ...P, id: "s", client: "Lumen Media Production" }],
      hiddenProjects: [{ ...P, id: "h", client: "Acme" }],
    });
    expect(useProjects.getState().knownClients().sort()).toEqual(["Acme", "Lumen Media Production"]);
  });
});

describe("ledger snapshot", () => {
  it("keeps the card's name, client, drives and link when FDM starts on it", async () => {
    await useProjects.getState().startSource(P, P.rawLinks[0]);
    expect(useProjects.getState().ledger[P.id].snapshot).toEqual({
      name: "Remy and Jude", client: "Acme", hardDrives: ["Texas 2TB"], notionUrl: "https://notion.so/page1",
    });
  });
});

describe("sync: cached delta", () => {
  const hour = 3600_000;
  const seedCache = (over: Record<string, unknown> = {}) =>
    localStorage.setItem(PROJECTS_CACHE_KEY, JSON.stringify({
      v: 2, dbId: "db", syncedAt: new Date(Date.now() - hour).toISOString(), fullAt: new Date(Date.now() - hour).toISOString(),
      projects: [{ ...P, id: "a" }, { ...P, id: "b", progress: "In Progress" }], success: [], hidden: [],
      comments: { a: { links: [], fetchedAt: Date.now(), pageEdited: "" } }, ...over,
    }));

  it("shows the cached projects before Notion answers", async () => {
    seedCache();
    let release!: (v: NotionProject[]) => void;
    responses.notion_list_changed = () => new Promise<NotionProject[]>((r) => { release = r; });
    responses.notion_comment_links = () => [];
    const run = useProjects.getState().sync();
    await new Promise((r) => setTimeout(r, 0));
    expect(useProjects.getState().projects.map((p) => p.id)).toEqual(["a", "b"]);
    expect(useProjects.getState().projectsLoaded).toBe(true);
    release([]);
    await run;
  });

  it("asks only for cards edited since the last sync (minus 2 min) and never relists", async () => {
    const syncedAt = new Date(Date.now() - hour).toISOString();
    seedCache({ syncedAt });
    responses.notion_list_changed = () => [{ ...P, id: "a", progress: "success" }];
    responses.notion_comment_links = () => [];
    await useProjects.getState().sync();
    expect(calls("notion_list_projects")).toHaveLength(0);
    expect(calls("notion_list_changed")[0][1]).toEqual({ databaseId: "db", since: new Date(Date.parse(syncedAt) - 120_000).toISOString() });
    expect(useProjects.getState().projects.map((p) => p.id)).toEqual(["b"]);
    expect(useProjects.getState().successProjects?.map((p) => p.id)).toEqual(["a"]);
    expect(useProjects.getState().lastSync?.changed).toBe(1);
  });

  it("reports the sync as soon as the cards are read; comments are checked after, in the background", async () => {
    seedCache();
    responses.notion_list_changed = () => [];
    let release!: () => void;
    invokeMock.mockImplementation((cmd: string, args: unknown) => {
      if (cmd === "notion_comment_links") return new Promise((r) => (release = () => r([])));
      const f = responses[cmd];
      return Promise.resolve(f ? f(args) : undefined);
    });
    await useProjects.getState().sync(); // would hang here if it waited for comments
    expect(useProjects.getState().lastSync).not.toBeNull();
    expect(useProjects.getState().commentsLoading).toBe(true);
    release();
    await vi.waitFor(() => expect(useProjects.getState().commentsLoading).toBe(false));
  });

  it("fetches comments only for cards whose comments are stale", async () => {
    seedCache();
    responses.notion_list_changed = () => [];
    responses.notion_comment_links = () => [{ url: "https://mab.to/t/x", authorId: "am1" }];
    await useProjects.getState().sync();
    await vi.waitFor(() => expect(useProjects.getState().sources["b"]).toContain("https://mab.to/t/x"));
    expect(calls("notion_comment_links").map((c) => c[1].pageId)).toEqual(["b"]);
  });

  it("names who posted a comment link", async () => {
    seedCache({ projects: [{ ...P, id: "b", accountManagerIds: ["am1"], accountManagerNames: ["Shayan Ismail"] }], comments: {} });
    responses.notion_list_changed = () => [];
    responses.notion_comment_links = () => [{ url: "https://mab.to/t/x", authorId: "am1" }];
    await useProjects.getState().sync();
    await vi.waitFor(() => expect(useProjects.getState().commentAuthors["b"]?.["https://mab.to/t/x"]).toBe("Shayan Ismail"));
  });

  it("keeps the cache and its sync time when the delta fails", async () => {
    const syncedAt = new Date(Date.now() - hour).toISOString();
    seedCache({ syncedAt });
    responses.notion_list_changed = () => { throw new Error("offline"); };
    await useProjects.getState().sync();
    expect(useProjects.getState().error).toMatch(/offline/);
    expect(useProjects.getState().projects.map((p) => p.id)).toEqual(["a", "b"]);
    expect(JSON.parse(localStorage.getItem(PROJECTS_CACHE_KEY)!).syncedAt).toBe(syncedAt);
  });

  it("a card the delta moves to delivered lands in the hidden list, so its twin can't look all-Success", async () => {
    seedCache({ projects: [{ ...P, id: "reels", name: "Lyra & Casper Reels", progress: "approved" }], success: [{ ...P, id: "pe", name: "Casper & Lyra", progress: "success" }] });
    useProjects.setState({ hiddenProjects: [] });
    responses.notion_list_changed = () => [{ ...P, id: "reels", name: "Lyra & Casper Reels", progress: "delivered" }];
    responses.notion_comment_links = () => [];
    await useProjects.getState().sync();
    expect(useProjects.getState().hiddenProjects?.map((p) => [p.id, p.progress])).toEqual([["reels", "delivered"]]);
    // A card that comes back from delivered leaves the hidden list.
    responses.notion_list_changed = () => [{ ...P, id: "reels", name: "Lyra & Casper Reels", progress: "In Revision" }];
    await useProjects.getState().sync();
    expect(useProjects.getState().hiddenProjects).toEqual([]);
  });

  it("a quick sync asked for during a Full resync waits for it instead of throwing it away", async () => {
    responses.notion_list_projects = (a: { scope: string }) => (a.scope === "active" ? [P] : []);
    await useProjects.getState().sync();
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    responses.notion_list_projects = (a: { scope: string }) => gate.then(() => (a.scope === "active" ? [{ ...P, name: "Renamed" }] : []));
    invokeMock.mockClear();
    const full = useProjects.getState().sync({ full: true });
    expect(useProjects.getState().syncing).toBe("full");
    const quick = useProjects.getState().sync();
    release();
    await Promise.all([full, quick]);
    expect(useProjects.getState().projects[0].name).toBe("Renamed");
    expect(useProjects.getState().lastSync).toMatchObject({ full: true, changed: 1 });
    expect(useProjects.getState().syncing).toBeNull();
    expect(calls("notion_list_changed")).toHaveLength(0);
  });

  it("Full resync reads every card's comments again, even ones just read", async () => {
    responses.notion_list_projects = (a: { scope: string }) => (a.scope === "active" ? [P] : []);
    responses.notion_comment_links = () => [];
    await useProjects.getState().sync();
    await vi.waitFor(() => expect(useProjects.getState().commentsLoading).toBe(false));
    const before = calls("notion_comment_links").length;
    await useProjects.getState().sync({ full: true });
    await vi.waitFor(() => expect(calls("notion_comment_links").length).toBe(before + 1));
  });

  it("lists everything (active, success, hidden) without a cache or on Full resync", async () => {
    responses.notion_list_projects = (a: { scope: string }) =>
      a.scope === "success" ? [{ ...P, id: "s", progress: "success" }]
        : a.scope === "hidden" ? [{ ...P, id: "d", progress: "delivered" }]
        : [{ ...P, id: "n" }, { ...P, id: "t", name: "Couple Name", rawLinks: [] }];
    responses.notion_comment_links = () => [];
    await useProjects.getState().sync();
    expect(calls("notion_list_projects").map((c) => c[1].scope)).toEqual(["active", "success", "hidden"]);
    expect(useProjects.getState().projects.map((p) => p.id)).toEqual(["n"]); // template card hidden
    expect(useProjects.getState().successProjects?.map((p) => p.id)).toEqual(["s"]);
    expect(useProjects.getState().hiddenProjects?.map((p) => p.id)).toEqual(["d"]);
    invokeMock.mockClear();
    await useProjects.getState().sync({ full: true });
    expect(calls("notion_list_projects")).toHaveLength(3);
    expect(calls("notion_list_changed")).toHaveLength(0);
  });

  it("opening the app shows success and hidden lists from the cache, without asking Notion", async () => {
    seedCache({ hidden: [{ ...P, id: "d", progress: "delivered" }], success: [{ ...P, id: "s", progress: "success" }] });
    let release!: (v: NotionProject[]) => void;
    responses.notion_list_changed = () => new Promise<NotionProject[]>((r) => { release = r; });
    const run = useProjects.getState().sync();
    await new Promise((r) => setTimeout(r, 0));
    expect(useProjects.getState().hiddenProjects?.map((p) => p.id)).toEqual(["d"]);
    expect(useProjects.getState().successProjects?.map((p) => p.id)).toEqual(["s"]);
    expect(calls("notion_list_projects")).toHaveLength(0);
    release([]);
    await run;
  });
});

describe("refresh / newSources", () => {
  it("unions raw + brief + comment links; Success cards go to the success list, not the page", async () => {
    const done: NotionProject = { ...P, id: "page2", progress: "Success", rawLinks: ["https://x/1"] };
    responses.notion_list_projects = () => [{ ...P, briefLinks: ["https://wetransfer.com/downloads/a", "https://mega.nz/folder/b"] }, done];
    responses.notion_comment_links = () => [
      { url: "https://mega.nz/folder/c", authorId: "am1" }, { url: " https://wetransfer.com/downloads/a ", authorId: "am1" },
    ];
    await useProjects.getState().refresh();
    expect(useProjects.getState().sources[P.id]).toEqual([
      "https://wetransfer.com/downloads/a", "https://mega.nz/folder/b", "https://mega.nz/folder/c",
    ]);
    expect(useProjects.getState().sources["page2"]).toBeUndefined();
    expect(useProjects.getState().successProjects?.map((p) => p.id)).toEqual(["page2"]);
    expect(calls("notion_comment_links")).toHaveLength(1);
    expect(calls("notion_comment_links")[0][1]).toEqual({ pageId: P.id });
  });

  it("records a refresh failure in `error`", async () => {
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

describe("starting a project in a chosen location", () => {
  const LOC = { id: "l1", pc: "PC1", path: "/Users/zz/Desktop" };
  const NOTE = "Downloading to PC1 > Desktop > Acme > Remy and Jude";

  it("downloads under <folder>/<client>/<couple> and posts where on the Notion card, once", async () => {
    await useProjects.getState().beginProject(P, LOC, true);
    const e = useProjects.getState().ledger[P.id];
    expect(e).toMatchObject({ projectDir: "/Users/zz/Desktop/Acme/Remy and Jude", location: { pc: "PC1", root: "/Users/zz/Desktop" }, locationNoteSent: true });
    expect(calls("notion_add_comment")).toEqual([["notion_add_comment", { pageId: P.id, text: NOTE }]]);
    await useProjects.getState().beginProject(P, LOC, true);
    expect(calls("notion_add_comment")).toHaveLength(1);
    // Its links download inside that folder.
    await useProjects.getState().startSource(P, P.rawLinks[0]);
    expect(enqueueUrl).toHaveBeenCalledWith(P.rawLinks[0], expect.stringMatching(/^\/Users\/zz\/Desktop\/Acme\/Remy and Jude\//));
  });

  it("links left unticked are recorded as skipped, not left waiting", async () => {
    const two = { ...P, rawLinks: ["https://wetransfer.com/downloads/a", "https://www.dropbox.com/scl/fo/x"] };
    await useProjects.getState().beginProject(two, LOC, false);
    useProjects.getState().skipSources(two, ["https://www.dropbox.com/scl/fo/x"]);
    expect(useProjects.getState().ledger[P.id].sources).toEqual([
      expect.objectContaining({ url: "https://www.dropbox.com/scl/fo/x", status: "skipped" }),
    ]);
  });

  it("posts nothing when the note is turned off", async () => {
    await useProjects.getState().beginProject(P, LOC, false);
    expect(calls("notion_add_comment")).toHaveLength(0);
    expect(useProjects.getState().ledger[P.id].projectDir).toBe("/Users/zz/Desktop/Acme/Remy and Jude");
  });

  it("a comment Notion refuses doesn't stop the download; it's shown as a note", async () => {
    responses.notion_add_comment = () => { throw new Error("Insert comments is off"); };
    invokeMock.mockImplementation((cmd: string, args: unknown) => {
      const r = responses[cmd];
      try { return Promise.resolve(r ? r(args) : undefined); } catch (e) { return Promise.reject(e); }
    });
    await useProjects.getState().beginProject(P, LOC, true);
    const e = useProjects.getState().ledger[P.id];
    expect(e.locationNoteSent).toBeFalsy();
    expect(e.notionNote).toMatch(/Insert comments is off/);
  });
});

describe("a download stopped and deleted in Transfers", () => {
  const queuedSrc = (queuedAt: number) =>
    seed({ sources: [{ url: P.rawLinks[0], kind: "wetransfer", dir: WT_DIR, status: "queued", queuedAt }] });
  const src = () => useProjects.getState().ledger[P.id].sources[0];

  it("leaves no trace (deleting a transfer removes its history): the project stops saying downloading", () => {
    queuedSrc(Date.now() - 60_000);
    useProjects.getState().syncLedger();
    expect(src()).toMatchObject({ status: "failed", error: DOWNLOAD_STOPPED });
  });

  it("a download that was only just queued isn't mistaken for a stopped one", () => {
    queuedSrc(Date.now());
    useProjects.getState().syncLedger();
    expect(src().status).toBe("queued");
  });

  it("a finished download recorded a moment later still counts as done", () => {
    const t = Date.now() - 60_000;
    queuedSrc(t);
    useProjects.getState().syncLedger();
    useHistory.setState({ items: [hist({ at: t + 1000 })] });
    expect(src()).toMatchObject({ status: "done", error: undefined });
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

  it("a retried source ignores stale failed history and ends done", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(1000);
    await started();
    const stale = hist({ status: "failed", error: "net", at: 1500 });
    useHistory.setState({ items: [stale] });
    expect(useProjects.getState().ledger[P.id].sources[0].status).toBe("failed");
    vi.setSystemTime(3000);
    await started(); // retry re-queues
    expect(useProjects.getState().ledger[P.id].sources[0]).toMatchObject({ status: "queued", queuedAt: 3000 });
    useHistory.setState({ items: [hist({ jobId: 2, at: 3500 }), stale] });
    expect(useProjects.getState().ledger[P.id].sources[0].status).toBe("done");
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

  describe("a Google Drive folder link", () => {
    const LINK = "https://drive.google.com/drive/folders/abc123";
    const HIT = { accountId: "drive_b", accountLabel: "Filmsbynorthgate", path: "Shared/Remy & Jude", name: "Remy & Jude" };
    const src = () => useProjects.getState().ledger[P.id].sources[0];
    beforeEach(() => {
      lookup.result = { exact: null, byName: [] };
      responses.drive_find_reader = () => null;
      vi.mocked(downloadViaSharedLink).mockReset().mockResolvedValue(null);
      useApp.setState({ accounts: [
        { id: "drive_a", provider: "drive", label: "Photographybynorthgate" },
        { id: "drivelink_x", provider: "drive", label: "old link" },
        { id: "dropbox_a", provider: "dropbox", label: "Box" },
      ] } as never);
    });

    it("can check where a Drive link's folder is, without downloading anything", async () => {
      lookup.result = { exact: HIT, byName: [] };
      expect(await useProjects.getState().checkDriveLink(P, LINK)).toEqual({ exact: HIT, byName: [] });
      expect(enqueue).not.toHaveBeenCalled();
      expect(await useProjects.getState().checkDriveLink(P, "https://wetransfer.com/downloads/a")).toBeNull();
    });

    it("checks Dropbox links against your Dropbox accounts by the link's own id, and remembers the answer", async () => {
      const DBX = "https://www.dropbox.com/scl/fo/0qcsp5pgah/x?rlkey=k";
      useApp.setState({ accounts: [{ id: "dropbox_a", provider: "dropbox", label: "Studio Box" }] } as never);
      responses.dropbox_link_meta = () => ({ name: "Remy & Jude RAW", id: "id:abc", sharedFolderId: "123" });
      responses.dropbox_find_saved = () => ({ accountId: "dropbox_a", path: "/Remy & Jude RAW" });
      const r = await useProjects.getState().checkLink(P, DBX);
      expect(r).toEqual({ provider: "dropbox", exact: { accountId: "dropbox_a", accountLabel: "Studio Box", path: "/Remy & Jude RAW", name: "Remy & Jude RAW" }, byName: [] });
      expect(calls("dropbox_find_saved")[0][1]).toMatchObject({ sharedFolderId: "123", fileId: "id:abc", snapshot: null });
      await useProjects.getState().checkLink(P, DBX);
      expect(calls("dropbox_link_meta")).toHaveLength(1); // cached
    });

    it("a Dropbox link with no id match still finds a same-couple folder in your Dropbox index, as a suggestion", async () => {
      const DBX2 = "https://www.dropbox.com/scl/fo/zzz/y?rlkey=q";
      useApp.setState({ accounts: [{ id: "dropbox_f", provider: "dropbox", label: "Filmsbynorthgate" }, { id: "drive_a", provider: "drive", label: "G" }] } as never);
      responses.dropbox_link_meta = () => ({ name: "Elsie & Milo", id: "id:x", sharedFolderId: null });
      responses.dropbox_find_saved = () => null;
      const FOUND = { accountId: "dropbox_f", accountLabel: "Filmsbynorthgate", path: "Elsie & Milo", name: "Elsie & Milo" };
      lookup.result = { exact: null, byName: [FOUND] };
      const r = await useProjects.getState().checkLink({ ...P, name: "Elsie & Milo 13 Film" }, DBX2);
      expect(r).toEqual({ provider: "dropbox", exact: null, byName: [FOUND] });
      // searched only the Dropbox accounts
      const { lookupDriveFolder } = await import("../lib/projects/drive-lookup");
      expect(vi.mocked(lookupDriveFolder).mock.calls.slice(-1)[0][2]).toEqual([{ id: "dropbox_f", label: "Filmsbynorthgate" }]);
    });

    it("a Drive link check says it's about Google accounts; other hosts aren't checked", async () => {
      lookup.result = { exact: HIT, byName: [] };
      expect(await useProjects.getState().checkLink(P, LINK)).toEqual({ provider: "drive", exact: HIT, byName: [] });
      expect(await useProjects.getState().checkLink(P, "https://wetransfer.com/downloads/a")).toBeNull();
    });

    it("found in an account's index by its id: downloads from that account and says where", async () => {
      lookup.result = { exact: HIT, byName: [] };
      await useProjects.getState().startSource(P, LINK);
      expect(enqueue).toHaveBeenCalledWith("drive_b", [expect.objectContaining({ path: "Shared/Remy & Jude", isDir: true })], expect.stringContaining(DIR));
      expect(src()).toMatchObject({ status: "queued", found: { accountLabel: "Filmsbynorthgate", path: "Shared/Remy & Jude" } });
      expect(downloadViaSharedLink).not.toHaveBeenCalled();
    });

    it("a same-named folder is offered, never downloaded on its own", async () => {
      lookup.result = { exact: null, byName: [HIT] };
      await useProjects.getState().startSource(P, LINK);
      expect(enqueue).not.toHaveBeenCalled();
      expect(downloadViaSharedLink).not.toHaveBeenCalled();
      expect(src()).toMatchObject({ status: "todo", choices: [HIT] });
      // The user picks it.
      await useProjects.getState().useDriveFolder(P, LINK, HIT);
      expect(enqueue).toHaveBeenCalledWith("drive_b", [expect.objectContaining({ path: "Shared/Remy & Jude" })], expect.any(String));
      expect(src()).toMatchObject({ status: "queued", choices: undefined, found: { accountLabel: "Filmsbynorthgate" } });
    });

    it("a folder found by the live search is downloaded from its real path, looked up by id", async () => {
      responses.drive_folder_path = (args: any) => (args.fileId === "fid9" ? "Clients/Remy + Jude" : "?");
      await useProjects.getState().useDriveFolder(P, LINK, { accountId: "drive_b", accountLabel: "Filmsbynorthgate", path: "Remy + Jude", name: "Remy + Jude", id: "fid9", provider: "drive" });
      expect(enqueue).toHaveBeenCalledWith("drive_b", [expect.objectContaining({ path: "Clients/Remy + Jude" })], expect.any(String));
      expect(src()).toMatchObject({ status: "queued", found: { path: "Clients/Remy + Jude" } });
    });

    it("or the user skips the suggestion and goes through the shared link", async () => {
      lookup.result = { exact: null, byName: [HIT] };
      await useProjects.getState().startSource(P, LINK);
      await useProjects.getState().useSharedLink(P, LINK);
      expect(downloadViaSharedLink).toHaveBeenCalledWith("drive_a", "Remy and Jude", "abc123", expect.stringContaining(DIR));
      expect(src()).toMatchObject({ status: "queued", choices: undefined, viaLink: true });
    });

    it("not in any account: added as a shared link (with a real account's login) and downloaded", async () => {
      await useProjects.getState().startSource(P, LINK);
      expect(downloadViaSharedLink).toHaveBeenCalledWith("drive_a", "Remy and Jude", "abc123", expect.stringContaining(DIR));
      expect(src()).toMatchObject({ status: "queued", viaLink: true });
    });

    it("no account can open the link: a plain message that says what to do", async () => {
      vi.mocked(downloadViaSharedLink).mockResolvedValue("404");
      await useProjects.getState().startSource(P, LINK);
      expect(src()).toMatchObject({ status: "failed", needsAccess: true });
      expect(src().error).toMatch(/None of your Google accounts can open this link/);
    });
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
    expect(calls("open_web_link")).toHaveLength(1);
    expect(calls("dropbox_find_saved")[0][1]).toEqual({ name: "Raw", sharedFolderId: null, fileId: "id:1", snapshot: null });
    expect(useProjects.getState().ledger[P.id].sources[0].status).toBe("cloud-pending");
    found = true;
    await vi.advanceTimersByTimeAsync(4100);
    expect(enqueue).toHaveBeenCalledTimes(1);
    expect(enqueue).toHaveBeenCalledWith("dbx_1", [{ path: "/Raw", name: "Raw", isDir: true, size: 0, id: "" }], `${DIR}/Raw`);
    expect(useProjects.getState().ledger[P.id].sources[0]).toMatchObject({ status: "queued", dropbox: { accountId: "dbx_1", path: "/Raw" } });
    expect(useProjects.getState().ledger[P.id].sources[0].dropboxPoll).toBeUndefined();
  });

  it("snapshots existing same-named folders before the browser opens and polls with that snapshot", async () => {
    vi.useFakeTimers();
    const snap = { accounts: ["dbx_1"], existing: [{ accountId: "dbx_1", path: "/RAW" }] };
    responses.dropbox_link_meta = () => ({ name: "RAW", id: "id:9", sharedFolderId: null, isFolder: true });
    responses.dropbox_find_saved = () => null;
    responses.dropbox_saved_snapshot = () => snap;
    await useProjects.getState().addToDropbox(P, url);
    const order = invokeMock.mock.calls.map((c) => c[0]).filter((c) => ["dropbox_find_saved", "dropbox_saved_snapshot", "open_web_link"].includes(c));
    // pre-browser lookup is id-only (no snapshot = no name hits), then the snapshot, then the browser
    expect(order).toEqual(["dropbox_find_saved", "dropbox_saved_snapshot", "open_web_link"]);
    expect(calls("dropbox_find_saved")[0][1].snapshot).toBeNull();
    // persisted with the poll state so a resumed poll keeps it
    expect(JSON.parse(localStorage.getItem(LEDGER_KEY)!)[P.id].sources[0].dropboxPoll).toEqual({ name: "RAW", id: "id:9", sharedFolderId: null, snapshot: snap });
    await vi.advanceTimersByTimeAsync(4100);
    expect(calls("dropbox_find_saved")[1][1]).toEqual({ name: "RAW", sharedFolderId: null, fileId: "id:9", snapshot: snap });
  });

  it("a snapshot failure fails the source and never opens the browser", async () => {
    responses.dropbox_link_meta = () => ({ name: "RAW", id: "id:9", sharedFolderId: null, isFolder: true });
    responses.dropbox_find_saved = () => null;
    responses.dropbox_saved_snapshot = () => { throw new Error("Dropbox check failed (429); try again"); };
    await useProjects.getState().addToDropbox(P, url);
    expect(calls("open_web_link")).toHaveLength(0);
    expect(useProjects.getState().ledger[P.id].sources[0]).toMatchObject({ status: "failed", error: expect.stringMatching(/429/) });
  });

  it("after a restart a cloud-pending source resumes polling with its snapshot; one without poll state goes back to todo", async () => {
    vi.useFakeTimers();
    const snap = { accounts: ["dbx_1"], existing: [] };
    seed({
      sources: [
        { url, kind: "dropbox", dir: `${DIR}/Raw`, status: "cloud-pending", dropboxPoll: { name: "Raw", id: "id:1", sharedFolderId: null, snapshot: snap } },
        { url: "https://www.dropbox.com/scl/fo/old", kind: "dropbox", dir: `${DIR}/Old`, status: "cloud-pending" },
      ],
    });
    responses.dropbox_find_saved = () => ({ accountId: "dbx_1", path: "/Raw (1)" });
    resumeAfterRestart();
    expect(useProjects.getState().ledger[P.id].sources[1].status).toBe("todo");
    await vi.advanceTimersByTimeAsync(4100);
    expect(calls("dropbox_find_saved")[0][1]).toEqual({ name: "Raw", sharedFolderId: null, fileId: "id:1", snapshot: snap });
    expect(enqueue).toHaveBeenCalledWith("dbx_1", [{ path: "/Raw (1)", name: "Raw", isDir: true, size: 0, id: "" }], `${DIR}/Raw`);
    expect(useProjects.getState().ledger[P.id].sources[0].status).toBe("queued");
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
  const DST = "/Volumes/Texas 2TB/Acme/Remy and Jude";

  it("records verified, writes back Copied once (and nothing else)", async () => {
    seed({ sources: [done], notionDownloadedSent: true });
    responses.compare_project = () => ({ kind: "Missing", srcBytes: 10 });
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
    responses.compare_project = () => ({ kind: "Missing", srcBytes: 10 });
    responses.copy_project = () => ({ ok: false, missing: ["a"], sizeMismatch: [], skipped: [], error: null });
    await useProjects.getState().copyTo(P, ["Texas 2TB"]);
    const d = useProjects.getState().ledger[P.id].drives["Texas 2TB"];
    expect(d.status).toBe("failed");
    expect(d.error).toContain("1 missing");
    expect(calls("notion_set_progress").filter((c) => c[1].to === "Copied")).toHaveLength(0);
  });

  it("records a thrown copy as failed and surfaces the error", async () => {
    seed({ sources: [done], notionDownloadedSent: true });
    invokeMock.mockImplementation((cmd: string) => (cmd === "copy_project" ? Promise.reject("disk gone") : Promise.resolve(cmd === "compare_project" ? { kind: "Missing", srcBytes: 10 } : cmd === "list_external_drives" ? [DRIVE] : undefined)));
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

describe("fix round 1", () => {
  const done = { url: "u", kind: "other" as const, dir: WT_DIR, status: "done" as const };

  it("copyTo refuses while a source is not done and copies nothing", async () => {
    seed({ sources: [{ ...done, status: "queued" }] });
    await useProjects.getState().copyTo(P, ["Texas 2TB"]);
    expect(useProjects.getState().error).toMatch(/Not copying yet/);
    expect(calls("compare_project")).toHaveLength(0);
    expect(calls("copy_project")).toHaveLength(0);
  });

  it("removeLocal refuses while a source is not done even if drives verified", async () => {
    seed({ sources: [{ ...done, status: "queued" }], chosenDrives: ["Texas 2TB"], drives: { "Texas 2TB": { status: "verified", path: "/x" } } });
    await useProjects.getState().removeLocal(P);
    expect(calls("delete_dir_permanently")).toHaveLength(0);
    expect(useProjects.getState().error).toBeTruthy();
  });

  it("chosenDrives is sticky: a failed drive A still blocks removal after copying only to B", async () => {
    const B: ExtDrive = { name: "Texas 2 2", path: "/Volumes/Texas 2 2", total: 1e12, free: 5e11 };
    useProjects.setState({ drives: [DRIVE, B] });
    responses.list_external_drives = () => [DRIVE, B];
    useSettings.setState({ autoCopy: true });
    seed({ sources: [done], notionDownloadedSent: true });
    responses.compare_project = (a: any) => (a.dst.includes("Texas 2TB") ? { kind: "Missing", srcBytes: 10 } : { kind: "Identical" });
    responses.copy_project = () => ({ ok: false, missing: ["a"], sizeMismatch: [], skipped: [], error: "bad" });
    await useProjects.getState().copyTo(P, ["Texas 2TB"]);
    await useProjects.getState().copyTo(P, ["Texas 2 2"]);
    const e = useProjects.getState().ledger[P.id];
    expect(e.chosenDrives).toEqual(["Texas 2TB", "Texas 2 2"]);
    expect(e.drives["Texas 2 2"].status).toBe("verified");
    expect(calls("delete_dir_permanently")).toHaveLength(0);
    expect(e.localRemoved).toBeFalsy();
  });

  it("reaching on-drive without a prior Downloaded sends Downloaded then Copied, once each", async () => {
    seed({ sources: [done] });
    responses.compare_project = () => ({ kind: "Identical" });
    await useProjects.getState().copyTo(P, ["Texas 2TB"]);
    expect(calls("notion_set_progress").map((c) => [c[1].from, c[1].to])).toEqual([
      ["Not Downloaded", "Downloaded"], ["Downloaded", "Copied"],
    ]);
    await useProjects.getState().copyTo(P, ["Texas 2TB"]);
    useProjects.getState().syncLedger();
    expect(calls("notion_set_progress")).toHaveLength(2);
  });

  it("sends nothing when write-back is off", async () => {
    useSettings.setState({ notionWriteBack: false });
    seed({ sources: [done] });
    responses.compare_project = () => ({ kind: "Identical" });
    await useProjects.getState().copyTo(P, ["Texas 2TB"]);
    expect(calls("notion_set_progress")).toHaveLength(0);
  });
});

describe("deleteFromDrive", () => {
  beforeEach(() => {
    responses.notion_get_progress = () => "success";
  });

  it("passes the drive's own path as allowedRoot, and refuses unknown drives", async () => {
    await useProjects.getState().deleteFromDrive(DRIVE, "/Volumes/Texas 2TB/Old/Proj", "old1");
    expect(calls("notion_get_progress")[0][1]).toEqual({ pageId: "old1" });
    expect(calls("delete_dir_permanently")[0][1]).toEqual({ path: "/Volumes/Texas 2TB/Old/Proj", allowedRoot: "/Volumes/Texas 2TB" });
    invokeMock.mockClear();
    await useProjects.getState().deleteFromDrive({ ...DRIVE, path: "/Volumes/Other" }, "/Volumes/Other/x", "old1");
    expect(calls("delete_dir_permanently")).toHaveLength(0);
  });

  it("re-reads Notion right before deleting and refuses unless progress is still success", async () => {
    responses.notion_get_progress = () => "Editing";
    const err = await useProjects.getState().deleteFromDrive(DRIVE, "/Volumes/Texas 2TB/Old/Proj", "old1", { silent: true });
    expect(err).toMatch(/Editing/);
    expect(err).toMatch(/Nothing was deleted/);
    expect(calls("delete_dir_permanently")).toHaveLength(0);
    // case-insensitive success is fine
    responses.notion_get_progress = () => " Success ";
    expect(await useProjects.getState().deleteFromDrive(DRIVE, "/Volumes/Texas 2TB/Old/Proj", "old1", { silent: true })).toBeNull();
    expect(calls("delete_dir_permanently")).toHaveLength(1);
  });

  it("re-reads every card of the couple group and refuses if any is not success", async () => {
    responses.notion_get_progress = (a?: unknown) => ((a as { pageId: string }).pageId === "reels" ? "delivered" : "success");
    const err = await useProjects.getState().deleteFromDrive(DRIVE, "/Volumes/Texas 2TB/Harlow Pierce/Lyra", ["film", "reels"], { silent: true });
    expect(calls("notion_get_progress").map((c) => (c[1] as { pageId: string }).pageId)).toEqual(["film", "reels"]);
    expect(err).toMatch(/delivered/);
    expect(calls("delete_dir_permanently")).toHaveLength(0);
  });

  it("asks Notion live for every card of the couple and refuses if one isn't Success", async () => {
    responses.notion_find_couple_cards = () => [
      { ...P, id: "pe", name: "Casper & Lyra", client: "Harlow Pierce", progress: "success" },
      { ...P, id: "r", name: "Lyra & Casper 2 Social Media Reels", client: "Harlow Pierce", progress: "delivered" },
      { ...P, id: "x", name: "Lyra & Casper", client: "Another Studio", progress: "In Progress" }, // other client: ignored
    ];
    const couple = { key: "casper+lyra", client: "Harlow Pierce" };
    const err = await useProjects.getState().deleteFromDrive(DRIVE, "/Volumes/Texas 2TB/Harlow Pierce/Lyra & Casper", ["pe"], { silent: true, couple });
    expect(calls("notion_find_couple_cards")[0][1]).toEqual({ databaseId: "db", words: ["casper", "lyra"] });
    expect(err).toMatch(/Lyra & Casper 2 Social Media Reels/);
    expect(err).toMatch(/delivered/);
    expect(calls("delete_dir_permanently")).toHaveLength(0);
    // All of this client's cards Success → deleted.
    responses.notion_find_couple_cards = () => [{ ...P, id: "pe", name: "Casper & Lyra", client: "Harlow Pierce", progress: "success" }];
    expect(await useProjects.getState().deleteFromDrive(DRIVE, "/Volumes/Texas 2TB/Harlow Pierce/Lyra & Casper", ["pe"], { silent: true, couple })).toBeNull();
    expect(calls("delete_dir_permanently")).toHaveLength(1);
  });

  it("refuses when the live couple check can't reach Notion", async () => {
    responses.notion_find_couple_cards = () => { throw new Error("rate limited"); };
    const err = await useProjects.getState().deleteFromDrive(DRIVE, "/Volumes/Texas 2TB/a/b", ["pe"], { silent: true, couple: { key: "casper+lyra", client: "B" } });
    expect(err).toMatch(/Nothing was deleted/);
    expect(calls("delete_dir_permanently")).toHaveLength(0);
  });

  it("refuses a delete with no card to re-check", async () => {
    const err = await useProjects.getState().deleteFromDrive(DRIVE, "/Volumes/Texas 2TB/x/y", [], { silent: true });
    expect(err).toMatch(/Nothing was deleted/);
    expect(calls("delete_dir_permanently")).toHaveLength(0);
  });

  it("refuses when the Notion re-read fails (fail closed)", async () => {
    responses.notion_get_progress = () => { throw new Error("offline"); };
    const err = await useProjects.getState().deleteFromDrive(DRIVE, "/Volumes/Texas 2TB/Old/Proj", "old1");
    expect(err).toMatch(/offline/);
    expect(useProjects.getState().error).toMatch(/Nothing was deleted/);
    expect(calls("delete_dir_permanently")).toHaveLength(0);
  });

  it("returns the error; silent keeps the global error untouched, non-silent sets it", async () => {
    responses.delete_dir_permanently = () => { throw new Error("read-only"); };
    useProjects.setState({ error: "earlier" });
    const quiet = await useProjects.getState().deleteFromDrive(DRIVE, "/Volumes/Texas 2TB/a", "old1", { silent: true });
    expect(quiet).toMatch(/read-only/);
    expect(useProjects.getState().error).toBe("earlier");
    const loud = await useProjects.getState().deleteFromDrive(DRIVE, "/Volumes/Texas 2TB/a", "old1");
    expect(loud).toMatch(/read-only/);
    expect(useProjects.getState().error).toMatch(/read-only/);
  });

  it("unconfirmMatch removes the path from the map, its storage and ledger entries", () => {
    useProjects.setState({ confirmedMatches: { "/V/a": "p1", "/V/b": "p2" } });
    useProjects.getState().unconfirmMatch("/V/a");
    expect(useProjects.getState().confirmedMatches).toEqual({ "/V/b": "p2" });
    expect(JSON.parse(localStorage.getItem("projects_confirmed_matches_v1")!)).toEqual({ "/V/b": "p2" });
  });
});

describe("projectsLoaded and stale loads", () => {
  it("stays false when the first listing fails (no cache); true once a list is loaded or cached", async () => {
    useProjects.setState({ projectsLoaded: false });
    responses.notion_list_projects = () => { throw new Error("nope"); };
    await useProjects.getState().refresh();
    expect(useProjects.getState().projectsLoaded).toBe(false);
    responses.notion_list_projects = () => [];
    await useProjects.getState().refresh();
    expect(useProjects.getState().projectsLoaded).toBe(true);
    // A later failing delta keeps showing the cached list (deletes re-read Notion anyway).
    responses.notion_list_changed = () => { throw new Error("offline"); };
    await useProjects.getState().refresh();
    expect(useProjects.getState().projectsLoaded).toBe(true);
  });

  it("a success load that straddles a refresh never caches its stale result", async () => {
    let n = 0;
    let release!: (v: unknown) => void;
    const base = invokeMock.getMockImplementation()!;
    invokeMock.mockImplementation((cmd: string, args: any) => {
      if (cmd === "notion_list_projects" && args.scope === "success") {
        n++;
        return n === 1 ? new Promise((r) => { release = r; }) : Promise.resolve([{ ...P, id: "fresh", progress: "success" }]);
      }
      return base(cmd, args);
    });
    useProjects.setState({ successProjects: null });
    const pending = useProjects.getState().loadSuccessProjects();
    await new Promise((r) => setTimeout(r, 0));
    responses.notion_list_projects = () => [];
    await useProjects.getState().refresh();
    release([{ ...P, id: "stale", progress: "success" }]);
    const list = await pending;
    expect(list.map((p) => p.id)).toEqual(["fresh"]);
    expect(useProjects.getState().successProjects?.map((p) => p.id)).toEqual(["fresh"]);
  });
});

describe("copy progress listener", () => {
  it("stores bytes/total per page and cleans up even before the listener resolves", async () => {
    evt.unlisten.mockReset();
    const stop = listenCopyProgress();
    await Promise.resolve();
    evt.handler!({ payload: { jobId: `${P.id}:Texas 2TB:123`, bytes: 5, total: 10, file: "a.mov" } });
    expect(useProjects.getState().copyProgress[P.id]).toEqual({ bytes: 5, total: 10, file: "a.mov" });
    stop();
    await Promise.resolve();
    expect(evt.unlisten).toHaveBeenCalledTimes(1);
    const early = listenCopyProgress();
    early(); // unsubscribed before the listen() promise settled
    await new Promise((r) => setTimeout(r, 0));
    expect(evt.unlisten).toHaveBeenCalledTimes(2);
  });
});

describe("auto-copy", () => {
  const done = { url: "u", kind: "other" as const, dir: WT_DIR, status: "done" as const };
  const B: ExtDrive = { name: "Texas 2 2", path: "/Volumes/Texas 2 2", total: 1e12, free: 5e11 };
  const flush = () => new Promise((r) => setTimeout(r, 20));

  /** Seed a still-downloading project, then flip it to downloaded: the fresh transition auto-copy reacts to. */
  async function freshDownload(over: Partial<LedgerEntry> = {}) {
    seed({ sources: [{ ...done, status: "queued" }], notionDownloadedSent: true, ...over });
    await flush();
    seed({ sources: [done], notionDownloadedSent: true, ...over });
  }

  beforeEach(() => {
    useSettings.setState({ autoCopy: true });
    responses.compare_project = () => ({ kind: "Missing", srcBytes: 10 });
    responses.copy_project = () => ({ ok: true, missing: [], sizeMismatch: [], skipped: [], error: null });
    useProjects.setState({ projects: [P] });
  });

  it("copies without UI when exactly one target is connected and the decision is copy; only once", async () => {
    await freshDownload();
    await flush();
    expect(calls("copy_project")).toHaveLength(1);
    expect(useProjects.getState().ledger[P.id].autoCopyEligible).toBeFalsy();
    useProjects.setState({ error: null }); // another store change must not re-trigger
    await flush();
    expect(calls("copy_project")).toHaveLength(1);
  });

  it("several connected targets: asks the user, copies nothing", async () => {
    useProjects.setState({ projects: [{ ...P, hardDrives: ["Texas 2TB", "Texas 2 2"] }], drives: [DRIVE, B] });
    await freshDownload();
    await flush();
    expect(useProjects.getState().ledger[P.id].needsDriveChoice).toBe(true);
    expect(calls("compare_project")).toHaveLength(0);
    expect(calls("copy_project")).toHaveLength(0);
  });

  it("conflict or need-space: asks the user and never deletes", async () => {
    responses.compare_project = () => ({ kind: "Subset", missingBytes: 9e12 });
    await freshDownload();
    await flush();
    expect(useProjects.getState().ledger[P.id].needsDriveChoice).toBe(true);
    expect(calls("copy_project")).toHaveLength(0);
    expect(calls("delete_dir_permanently")).toHaveLength(0);
    expect(calls("drive_project_folders")).toHaveLength(0);
  });

  it("does nothing while the setting is off", async () => {
    useSettings.setState({ autoCopy: false });
    await freshDownload();
    await flush();
    expect(calls("compare_project")).toHaveLength(0);
  });

  it("waits (unhandled) when no target drive is connected", async () => {
    useProjects.setState({ drives: [] });
    await freshDownload();
    await flush();
    expect(calls("compare_project")).toHaveLength(0);
    expect(useProjects.getState().ledger[P.id].autoCopyEligible).toBe(true);
  });

  it("turning Auto-copy on never copies old downloads; they are marked handled for one-click", async () => {
    useSettings.setState({ autoCopy: false });
    seed({ sources: [done], notionDownloadedSent: true });
    await flush();
    useSettings.setState({ autoCopy: true });
    await flush();
    expect(calls("compare_project")).toHaveLength(0);
    expect(calls("copy_project")).toHaveLength(0);
    expect(useProjects.getState().ledger[P.id].autoCopyEligible).toBeFalsy();
    expect(useProjects.getState().ledger[P.id].needsDriveChoice).toBeFalsy();
  });

  it("a project that finished downloading while Auto-copy was off is not swept up later", async () => {
    useSettings.setState({ autoCopy: false });
    await freshDownload();
    await flush();
    useSettings.setState({ autoCopy: true });
    await flush();
    expect(calls("copy_project")).toHaveLength(0);
  });

  it("does not auto-copy while a copy is already running", async () => {
    seed({ sources: [done], notionDownloadedSent: true, drives: { "Texas 2TB": { status: "copying", path: "/x" } } });
    await flush();
    expect(calls("compare_project")).toHaveLength(0);
  });
});

describe("refresh: projects first, comments in the background", () => {
  const mkp = (id: string, progress: string): NotionProject => ({ ...P, id, name: `N ${id}`, progress, rawLinks: [`https://x/${id}`] });
  const tick = () => new Promise((r) => setTimeout(r, 0));

  it("sets projects before comment fetches resolve and merges results as they arrive", async () => {
    let release!: (v: { url: string; authorId: string }[]) => void;
    const pending = new Promise<{ url: string; authorId: string }[]>((r) => { release = r; });
    responses.notion_list_projects = () => [mkp("a", "Not Downloaded")];
    responses.notion_comment_links = () => pending;
    const run = useProjects.getState().refresh();
    await tick();
    await tick();
    const mid = useProjects.getState();
    expect(mid.projects.map((p) => p.id)).toEqual(["a"]);
    expect(mid.loading).toBe(false);
    expect(mid.commentsLoading).toBe(true);
    expect(mid.sources["a"]).toEqual(["https://x/a"]);
    release([{ url: "https://c/1", authorId: "am1" }, { url: "https://x/a", authorId: "am1" }]);
    await run;
    await vi.waitFor(() => expect(useProjects.getState().sources["a"]).toEqual(["https://x/a", "https://c/1"]));
    await vi.waitFor(() => expect(useProjects.getState().commentsLoading).toBe(false));
  });

  it("fetches comments only for Not Downloaded / Downloaded / already-in-ledger projects", async () => {
    responses.notion_list_projects = () => [
      mkp("a", "Not Downloaded"), mkp("b", "downloaded"), mkp("c", "Success"), mkp("d", "Editing"), mkp("e", "Archived"),
    ];
    responses.notion_comment_links = () => [];
    useProjects.setState({ ledger: { d: { pageId: "d", client: "c", couple: "n", projectDir: "/d", sources: [], drives: {} } } });
    await useProjects.getState().refresh();
    const ids = calls("notion_comment_links").map((c) => c[1].pageId).sort();
    expect(ids).toEqual(["a", "b", "d"]);
  });

  it("a second refresh supersedes the first's background merges", async () => {
    let releaseOld!: (v: { url: string; authorId: string }[]) => void;
    let n = 0;
    responses.notion_list_projects = () => [mkp("a", "Not Downloaded")];
    responses.notion_comment_links = () => (n++ === 0 ? new Promise<{ url: string; authorId: string }[]>((r) => { releaseOld = r; }) : [{ url: "https://c/new", authorId: "am1" }]);
    const first = useProjects.getState().refresh();
    await tick();
    await tick();
    await useProjects.getState().refresh();
    expect(useProjects.getState().sources["a"]).toEqual(["https://x/a", "https://c/new"]);
    releaseOld([{ url: "https://c/stale", authorId: "am1" }]);
    await first;
    expect(useProjects.getState().sources["a"]).toEqual(["https://x/a", "https://c/new"]);
  });
});

describe("refresh keeps known comment links until the new fetch finishes", () => {
  it("no flicker, then replaced by the fresh result", async () => {
    let release!: (v: { url: string; authorId: string }[]) => void;
    responses.notion_list_changed = () => [];
    responses.notion_comment_links = () => new Promise<{ url: string; authorId: string }[]>((r) => { release = r; });
    // Cached comment links (stale) are shown until the fresh fetch lands.
    localStorage.setItem(PROJECTS_CACHE_KEY, JSON.stringify({
      v: 2, dbId: "db", syncedAt: new Date().toISOString(), fullAt: new Date().toISOString(), success: [], hidden: [],
      projects: [{ ...P, rawLinks: ["https://x/a"] }],
      comments: { [P.id]: { links: [{ url: "https://c/old", authorId: "am1" }], fetchedAt: 0, pageEdited: "" } },
    }));
    const run = useProjects.getState().refresh();
    await new Promise((r) => setTimeout(r, 0));
    await new Promise((r) => setTimeout(r, 0));
    expect(useProjects.getState().sources[P.id]).toEqual(["https://x/a", "https://c/old"]);
    release([]);
    await run;
    expect(useProjects.getState().sources[P.id]).toEqual(["https://x/a"]);
  });
});

describe("refresh list progress + success projects", () => {
  it("lists with scope active, exposes listProgress while listing, unlistens afterwards", async () => {
    evt.listUnlisten.mockReset();
    let release!: (v: unknown) => void;
    const gate = new Promise((r) => { release = r; });
    responses.notion_list_projects = () => gate;
    const run = useProjects.getState().refresh();
    await new Promise((r) => setTimeout(r, 0));
    evt.listHandler!({ payload: { pages: 40, clientsDone: 2, clientsTotal: 9 } });
    expect(useProjects.getState().listProgress).toEqual({ pages: 40, clientsDone: 2, clientsTotal: 9 });
    release([]);
    await run;
    expect(useProjects.getState().listProgress).toBeNull();
    expect(evt.listUnlisten).toHaveBeenCalledTimes(1);
    expect(calls("notion_list_projects")[0][1]).toEqual({ databaseId: "db", scope: "active" });
  });

  it("loadSuccessProjects asks scope success once and caches; force re-fetches", async () => {
    useProjects.setState({ successProjects: null });
    responses.notion_list_projects = () => [{ ...P, id: "s1", progress: "Success" }];
    const a = await useProjects.getState().loadSuccessProjects();
    const b = await useProjects.getState().loadSuccessProjects();
    expect(a).toBe(b);
    expect(calls("notion_list_projects")).toHaveLength(1);
    expect(calls("notion_list_projects")[0][1]).toEqual({ databaseId: "db", scope: "success" });
    await useProjects.getState().loadSuccessProjects(true);
    expect(calls("notion_list_projects")).toHaveLength(2);
  });

  it("loadHiddenProjects asks scope hidden once and caches", async () => {
    useProjects.setState({ hiddenProjects: null });
    responses.notion_list_projects = () => [{ ...P, id: "h1", progress: "Lost" }];
    const a = await useProjects.getState().loadHiddenProjects();
    const b = await useProjects.getState().loadHiddenProjects();
    expect(a).toBe(b);
    expect(calls("notion_list_projects")).toHaveLength(1);
    expect(calls("notion_list_projects")[0][1]).toEqual({ databaseId: "db", scope: "hidden" });
  });

  it("a full listing replaces the success and hidden lists", async () => {
    useProjects.setState({ successProjects: [{ ...P, id: "s1" }], hiddenProjects: [{ ...P, id: "h1" }] });
    responses.notion_list_projects = (a: { scope: string }) =>
      a.scope === "success" ? [{ ...P, id: "s2", progress: "success" }] : a.scope === "hidden" ? [{ ...P, id: "h2", progress: "Archived" }] : [];
    await useProjects.getState().sync({ full: true });
    expect(useProjects.getState().successProjects?.map((p) => p.id)).toEqual(["s2"]);
    expect(useProjects.getState().hiddenProjects?.map((p) => p.id)).toEqual(["h2"]);
  });

  it("confirmMatch persists under its own key", () => {
    useProjects.setState({ confirmedMatches: {} });
    useProjects.getState().confirmMatch("/V/a", "p9");
    expect(useProjects.getState().confirmedMatches).toEqual({ "/V/a": "p9" });
    expect(JSON.parse(localStorage.getItem("projects_confirmed_matches_v1")!)).toEqual({ "/V/a": "p9" });
  });
});

describe("newSources", () => {
  it("is derived from sources + ledger", () => {
    seed({ sources: [{ url: "a", kind: "other", dir: "/d", status: "done" }] });
    useProjects.setState({ sources: { [P.id]: ["a", "b"] } });
    expect(useProjects.getState().newSources(P)).toEqual(["b"]);
  });
});

describe("final review fixes", () => {
  const GB = 1024 ** 3;
  const DST = "/Volumes/Texas 2TB/Acme/Remy and Jude";
  const s1 = { url: "s1", kind: "other" as const, dir: `${DIR}/One`, status: "done" as const };
  const s2 = { url: "s2", kind: "other" as const, dir: `${DIR}/Two`, status: "done" as const };
  const okReport = () => ({ ok: true, missing: [], sizeMismatch: [], skipped: [], error: null });
  const flush = () => new Promise((r) => setTimeout(r, 20));

  describe("space check for a project not on the drive yet (1)", () => {
    it("Missing + not enough free: need-space, nothing copied, nothing partial", async () => {
      useProjects.setState({ drives: [{ ...DRIVE, free: 150 * GB }] });
      responses.list_external_drives = () => [{ ...DRIVE, free: 150 * GB }];
      seed({ sources: [s1] });
      responses.compare_project = () => ({ kind: "Missing", srcBytes: 400 * GB });
      await useProjects.getState().copyTo(P, ["Texas 2TB"]);
      const d = useProjects.getState().ledger[P.id].drives["Texas 2TB"];
      expect(d.status).toBe("failed");
      expect(d.error).toMatch(/Not enough free space on Texas 2TB \(251\.00 GB more needed\)/);
      expect(calls("copy_project")).toHaveLength(0);
    });

    it("auto-copy never starts a too-big Missing copy; it asks instead", async () => {
      useSettings.setState({ autoCopy: true });
      useProjects.setState({ projects: [P], drives: [{ ...DRIVE, free: 150 * GB }] });
      responses.compare_project = () => ({ kind: "Missing", srcBytes: 400 * GB });
      seed({ sources: [{ ...s1, status: "queued" }], notionDownloadedSent: true });
      await flush();
      seed({ sources: [s1], notionDownloadedSent: true });
      await flush();
      expect(calls("copy_project")).toHaveLength(0);
      expect(useProjects.getState().ledger[P.id].needsDriveChoice).toBe(true);
    });
  });

  describe("sources added after the project is on the drive (2)", () => {
    const covered = (urls: string[]) => ({ status: "verified" as const, path: DST, covered: urls });

    it("a full copy records which sources the drive covers", async () => {
      seed({ sources: [s1, s2], notionDownloadedSent: true });
      responses.compare_project = () => ({ kind: "Missing", srcBytes: 10 });
      responses.copy_project = okReport;
      await useProjects.getState().copyTo(P, ["Texas 2TB"]);
      expect(useProjects.getState().ledger[P.id].drives["Texas 2TB"]).toMatchObject({ status: "verified", covered: ["s1", "s2"] });
    });

    it("tops up only the new source folder, never the whole project", async () => {
      seed({ sources: [s1, s2], chosenDrives: ["Texas 2TB"], drives: { "Texas 2TB": covered(["s1"]) }, notionDownloadedSent: true, notionCopiedSent: true });
      responses.compare_project = () => ({ kind: "Missing", srcBytes: 10 });
      responses.copy_project = okReport;
      await useProjects.getState().copyTo(P, ["Texas 2TB"]);
      expect(calls("compare_project").map((c) => c[1])).toEqual([{ src: `${DIR}/Two`, dst: `${DST}/Two` }]);
      expect(calls("copy_project").map((c) => [c[1].src, c[1].dst])).toEqual([[`${DIR}/Two`, `${DST}/Two`]]);
      const e = useProjects.getState().ledger[P.id];
      expect(e.drives["Texas 2TB"]).toMatchObject({ status: "verified", covered: ["s1", "s2"] });
    });

    it("works after the local copy was removed; a whole-project copy to a new drive is refused", async () => {
      const B: ExtDrive = { name: "Texas 2 2", path: "/Volumes/Texas 2 2", total: 1e12, free: 5e11 };
      useProjects.setState({ drives: [DRIVE, B] });
      seed({ sources: [s1, s2], chosenDrives: ["Texas 2TB"], drives: { "Texas 2TB": covered(["s1"]) }, localRemoved: false, localIncomplete: true, notionDownloadedSent: true });
      responses.compare_project = () => ({ kind: "Missing", srcBytes: 10 });
      responses.copy_project = okReport;
      await useProjects.getState().copyTo(P, ["Texas 2TB", "Texas 2 2"]);
      const e = useProjects.getState().ledger[P.id];
      expect(e.drives["Texas 2TB"].status).toBe("verified");
      expect(e.drives["Texas 2 2"]).toMatchObject({ status: "failed", error: expect.stringMatching(/local copy was removed/) });
      expect(calls("copy_project")).toHaveLength(1);
    });

    it("the new source makes the card downloaded again and auto-copy tops up the same chosen drives", async () => {
      useSettings.setState({ autoCopy: true });
      useProjects.setState({ projects: [P] });
      responses.compare_project = () => ({ kind: "Missing", srcBytes: 10 });
      responses.copy_project = okReport;
      seed({ sources: [s1, { ...s2, status: "queued" }], chosenDrives: ["Texas 2TB"], drives: { "Texas 2TB": covered(["s1"]) }, notionDownloadedSent: true, notionCopiedSent: true });
      await flush();
      seed({ sources: [s1, s2], chosenDrives: ["Texas 2TB"], drives: { "Texas 2TB": covered(["s1"]) }, notionDownloadedSent: true, notionCopiedSent: true });
      await flush();
      await flush();
      expect(calls("copy_project").map((c) => c[1].src)).toEqual([`${DIR}/Two`]);
      const e = useProjects.getState().ledger[P.id];
      expect(e.drives["Texas 2TB"].covered).toEqual(["s1", "s2"]);
      // local removal only after the top-up verified too (auto-copy on)
      expect(calls("delete_dir_permanently")).toHaveLength(1);
    });
  });

  describe("remove local / drop a failed drive (3)", () => {
    it("dropDrive removes a failed chosen drive; removal then depends on the remaining verified drive", async () => {
      seed({
        sources: [s1], chosenDrives: ["Texas 2TB", "Texas 2 2"],
        drives: { "Texas 2TB": { status: "verified", path: DST, covered: ["s1"] }, "Texas 2 2": { status: "failed", path: "/x", error: "bad" } },
      });
      await useProjects.getState().removeLocal(P);
      expect(calls("delete_dir_permanently")).toHaveLength(0);
      useProjects.getState().dropDrive(P, "Texas 2 2");
      const e = useProjects.getState().ledger[P.id];
      expect(e.chosenDrives).toEqual(["Texas 2TB"]);
      expect(e.drives["Texas 2 2"]).toBeUndefined();
      await useProjects.getState().removeLocal(P);
      expect(calls("delete_dir_permanently")[0][1]).toEqual({ path: DIR, allowedRoot: "/stage" });
      expect(useProjects.getState().ledger[P.id]).toMatchObject({ localRemoved: true, localIncomplete: true });
    });

    it("dropping the only chosen drive never allows removal", async () => {
      seed({ sources: [s1], chosenDrives: ["Texas 2TB"], drives: { "Texas 2TB": { status: "failed", path: DST, error: "x" } } });
      useProjects.getState().dropDrive(P, "Texas 2TB");
      await useProjects.getState().removeLocal(P);
      expect(calls("delete_dir_permanently")).toHaveLength(0);
    });

    it("a drive that is still copying can't be dropped", () => {
      seed({ sources: [s1], chosenDrives: ["Texas 2TB"], drives: { "Texas 2TB": { status: "copying", path: DST } } });
      useProjects.getState().dropDrive(P, "Texas 2TB");
      expect(useProjects.getState().ledger[P.id].chosenDrives).toEqual(["Texas 2TB"]);
    });
  });

  describe("stuck states after a restart (4)", () => {
    it("a copy running at quit comes back as failed with a retry message", () => {
      const e: LedgerEntry = { pageId: "x", client: "c", couple: "n", projectDir: "/d", sources: [], drives: { A: { status: "copying", path: "/A/c/n", covered: ["u"] }, B: { status: "verified", path: "/B" } } };
      const out = recoverLedger({ x: e });
      expect(out.x.drives.A).toEqual({ status: "failed", path: "/A/c/n", covered: ["u"], error: COPY_INTERRUPTED });
      expect(out.x.drives.B).toBe(e.drives.B);
    });

    it("a source still queued with nothing in the queue, jobs or history is marked failed (retryable)", () => {
      seed({ sources: [{ ...s1, status: "queued", queuedAt: 1 }, { ...s2, status: "queued", queuedAt: 1 }] });
      useTransfers.setState({ queue: [{ id: "q", accountId: "x", item: {}, dest: `${DIR}/Two`, lane: "primary" }] } as never);
      resumeAfterRestart();
      const [a, b] = useProjects.getState().ledger[P.id].sources;
      expect(a).toMatchObject({ status: "failed", error: DOWNLOAD_INTERRUPTED });
      expect(b.status).toBe("queued");
    });

    it("a Drive folder that fails to queue marks the source failed instead of queued forever", async () => {
      responses.drive_find_reader = () => ({ accountId: "drive_a", name: "Rushes" });
      vi.mocked(downloadShortcutFolder).mockResolvedValueOnce("Couldn't queue the Google Drive folder: nope");
      await useProjects.getState().startSource(P, "https://drive.google.com/drive/folders/abc123");
      expect(useProjects.getState().ledger[P.id].sources[0]).toMatchObject({ status: "failed", error: expect.stringMatching(/nope/) });
    });
  });

  describe("blank client (8)", () => {
    const NOCLIENT = { ...P, client: "  " };
    it("Download, Add to Dropbox and Copy are refused; nothing goes under Untitled", async () => {
      await useProjects.getState().startSource(NOCLIENT, "https://wetransfer.com/downloads/a");
      await useProjects.getState().addToDropbox(NOCLIENT, "https://www.dropbox.com/scl/fo/a");
      expect(useProjects.getState().ledger[P.id]).toBeUndefined();
      expect(enqueueUrl).not.toHaveBeenCalled();
      expect(useProjects.getState().error).toBe(CLIENT_MISSING);
      seed({ sources: [s1] });
      await useProjects.getState().copyTo(NOCLIENT, ["Texas 2TB"]);
      expect(calls("compare_project")).toHaveLength(0);
    });
  });

  describe("auto-copy with several listed drives / identical (11)", () => {
    beforeEach(() => {
      useSettings.setState({ autoCopy: true });
      responses.copy_project = okReport;
    });
    async function fresh(p: NotionProject) {
      useProjects.setState({ projects: [p] });
      seed({ sources: [{ ...s1, status: "queued" }], notionDownloadedSent: true });
      await flush();
      seed({ sources: [s1], notionDownloadedSent: true });
      await flush();
    }

    it("several listed drives, only one connected: never picks one, prompts", async () => {
      responses.compare_project = () => ({ kind: "Missing", srcBytes: 10 });
      await fresh({ ...P, hardDrives: ["Texas 2TB", "Texas 2 2"] });
      expect(calls("compare_project")).toHaveLength(0);
      expect(calls("copy_project")).toHaveLength(0);
      expect(useProjects.getState().ledger[P.id]).toMatchObject({ needsDriveChoice: true, autoCopyEligible: false });
    });

    it("already identical on the one listed drive: marked verified (on-drive), no prompt", async () => {
      responses.compare_project = () => ({ kind: "Identical" });
      await fresh(P);
      await flush();
      const e = useProjects.getState().ledger[P.id];
      expect(e.drives["Texas 2TB"].status).toBe("verified");
      expect(e.needsDriveChoice).toBeFalsy();
      expect(calls("copy_project")).toHaveLength(0);
    });
  });

  it("a second copyTo while one runs is refused with 'Already copying' (12)", async () => {
    seed({ sources: [s1], notionDownloadedSent: true });
    let release!: (v: unknown) => void;
    responses.compare_project = () => ({ kind: "Missing", srcBytes: 10 });
    responses.copy_project = () => new Promise((r) => { release = r; });
    const first = useProjects.getState().copyTo(P, ["Texas 2TB"]);
    await flush();
    await useProjects.getState().copyTo(P, ["Texas 2TB"]);
    expect(useProjects.getState().error).toBe("Already copying");
    release(okReport());
    await first;
    expect(calls("copy_project")).toHaveLength(1);
  });

  describe("drive presence polling (14)", () => {
    afterEach(() => {
      vi.useRealTimers();
    });

    it("plugging in the target drive later auto-copies a project that became eligible while Auto-copy was on", async () => {
      useSettings.setState({ autoCopy: true });
      useProjects.setState({ projects: [P], drives: [] });
      responses.list_external_drives = () => [];
      responses.compare_project = () => ({ kind: "Missing", srcBytes: 10 });
      responses.copy_project = okReport;
      seed({ sources: [{ ...s1, status: "queued" }], notionDownloadedSent: true });
      await flush();
      seed({ sources: [s1], notionDownloadedSent: true });
      await flush();
      expect(useProjects.getState().ledger[P.id].autoCopyEligible).toBe(true);
      expect(JSON.parse(localStorage.getItem(LEDGER_KEY)!)[P.id].autoCopyEligible).toBe(true);
      vi.useFakeTimers();
      const stop = startDrivePolling();
      responses.list_external_drives = () => [DRIVE];
      await vi.advanceTimersByTimeAsync(10_100);
      stop();
      vi.useRealTimers();
      await flush();
      expect(useProjects.getState().drives).toEqual([DRIVE]);
      expect(calls("copy_project")).toHaveLength(1);
      expect(useProjects.getState().ledger[P.id].drives["Texas 2TB"].status).toBe("verified");
    });

    it("the poll is quiet: a failure never sets the error", async () => {
      vi.useFakeTimers();
      responses.list_external_drives = () => { throw new Error("sysinfo"); };
      const stop = startDrivePolling();
      await vi.advanceTimersByTimeAsync(10_100);
      stop();
      expect(useProjects.getState().error).toBeNull();
    });
  });

  it("shows the new Notion status right after a successful write (nice-to-have)", async () => {
    useProjects.setState({ projects: [P] });
    seed({ sources: [s1] });
    responses.compare_project = () => ({ kind: "Identical" });
    await useProjects.getState().copyTo(P, ["Texas 2TB"]);
    expect(useProjects.getState().projects[0].progress).toBe("Copied");
  });
});

describe("staying in step with Notion", () => {
  it("noteProgress changes a card on screen and in the saved list, so a sync doesn't flip it back", () => {
    useSettings.setState({ notionDbId: "db" } as never);
    localStorage.setItem(PROJECTS_CACHE_KEY, JSON.stringify({ v: 2, dbId: "db", syncedAt: "x", fullAt: "x", projects: [{ ...P, progress: "done" }], success: [], hidden: [], comments: {} }));
    useProjects.setState({ projects: [{ ...P, progress: "done" }] });
    useProjects.getState().noteProgress(P.id, "approved");
    expect(useProjects.getState().projects[0].progress).toBe("approved");
    expect(JSON.parse(localStorage.getItem(PROJECTS_CACHE_KEY)!).projects[0].progress).toBe("approved");
  });

  it("checks Notion every two minutes while FDM is in front, and not while it's hidden", () => {
    vi.useFakeTimers();
    useSettings.setState({ notionDbId: "db" } as never);
    const realSync = useProjects.getState().sync;
    const sync = vi.fn(async () => {});
    useProjects.setState({ sync, syncing: null } as never);
    let visible = "visible";
    const spy = vi.spyOn(document, "visibilityState", "get").mockImplementation(() => visible as DocumentVisibilityState);
    const stop = startProjectsPolling();
    vi.advanceTimersByTime(119_000);
    expect(sync).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1_000);
    expect(sync).toHaveBeenCalledTimes(1);
    visible = "hidden";
    vi.advanceTimersByTime(120_000);
    expect(sync).toHaveBeenCalledTimes(1);
    stop();
    spy.mockRestore();
    vi.useRealTimers();
    useProjects.setState({ sync: realSync } as never);
  });
});

describe("a status FDM sets while a sync is running", () => {
  it("isn't undone when that sync finishes with the card as it was before", async () => {
    useSettings.setState({ notionDbId: "db" } as never);
    localStorage.setItem(PROJECTS_CACHE_KEY, JSON.stringify({ v: 2, dbId: "db", syncedAt: new Date().toISOString(), fullAt: new Date().toISOString(), projects: [{ ...P, progress: "done" }], success: [], hidden: [], comments: {} }));
    let release!: (v: unknown) => void;
    responses.notion_list_changed = () => new Promise((r) => (release = r));
    const running = useProjects.getState().sync();
    await vi.waitFor(() => expect(calls("notion_list_changed")).toHaveLength(1));
    useProjects.getState().noteProgress(P.id, "approved");
    release([{ ...P, progress: "done", lastEdited: "2026-12-18T10:00:00.000Z" }]);
    await running;
    expect(useProjects.getState().projects.find((p) => p.id === P.id)?.progress).toBe("approved");
    expect(JSON.parse(localStorage.getItem(PROJECTS_CACHE_KEY)!).projects[0].progress).toBe("approved");
  });
});

describe("background checks with Notion", () => {
  it("don't ask again on every switch back to FDM, and stay quiet when Notion can't be reached", async () => {
    useSettings.setState({ notionDbId: "db" } as never);
    localStorage.setItem(PROJECTS_CACHE_KEY, JSON.stringify({ v: 2, dbId: "db", syncedAt: new Date().toISOString(), fullAt: new Date().toISOString(), projects: [P], success: [], hidden: [], comments: {} }));
    responses.notion_list_changed = () => Promise.reject(new Error("offline"));
    useProjects.setState({ lastSync: { at: new Date().toISOString(), changed: 0, full: false }, syncing: null, error: null } as never);
    const stop = startProjectsPolling();
    window.dispatchEvent(new Event("focus"));
    await new Promise((r) => setTimeout(r, 20));
    expect(calls("notion_list_changed")).toHaveLength(0);
    useProjects.setState({ lastSync: { at: new Date(Date.now() - 60_000).toISOString(), changed: 0, full: false } } as never);
    window.dispatchEvent(new Event("focus"));
    await vi.waitFor(() => expect(calls("notion_list_changed")).toHaveLength(1));
    await vi.waitFor(() => expect(useProjects.getState().syncing).toBeNull());
    expect(useProjects.getState().error).toBeNull();
    stop();
  });
});

describe("a full sync's log", () => {
  it("lists each step as it happens, for the sync pill", async () => {
    useSettings.setState({ notionDbId: "db" } as never);
    localStorage.removeItem(PROJECTS_CACHE_KEY);
    responses.notion_list_projects = (a: { scope: string }) => (a.scope === "active" ? [P, { ...P, id: "p2" }] : a.scope === "success" ? [{ ...P, id: "s", progress: "success" }] : []);
    await useProjects.getState().sync({ full: true });
    const log = useProjects.getState().syncLog;
    expect(log.map((l) => l.text)).toEqual([
      "Read 2 active projects",
      "Read 1 finished project",
      "Read 0 delivered, lost or archived",
      "Saved: 3 cards changed",
    ]);
    expect(log.every((l) => l.done)).toBe(true);
  });
});

describe("reading every card's comments", () => {
  it("saves and redraws a few times, not once per card", async () => {
    useSettings.setState({ notionDbId: "db" } as never);
    const cards = Array.from({ length: 60 }, (_, i) => ({ ...P, id: `c${i}`, name: `Card ${i}` }));
    localStorage.setItem(PROJECTS_CACHE_KEY, JSON.stringify({ v: 2, dbId: "db", syncedAt: new Date().toISOString(), fullAt: new Date().toISOString(), projects: cards, success: [], hidden: [], comments: {} }));
    responses.notion_list_changed = () => [];
    responses.notion_comment_links = () => [{ url: "https://we.tl/t-x", authorId: "am1" }];
    const writes = vi.spyOn(Storage.prototype, "setItem");
    await useProjects.getState().sync();
    await vi.waitFor(() => expect(useProjects.getState().commentsLoading).toBe(false));
    expect(calls("notion_comment_links")).toHaveLength(60);
    expect(writes.mock.calls.filter(([k]) => k === PROJECTS_CACHE_KEY).length).toBeLessThan(6);
    writes.mockRestore();
    expect(useProjects.getState().commentsKnown.c59).toBe(true);
    expect(useProjects.getState().sources.c0).toContain("https://we.tl/t-x");
  });
});
