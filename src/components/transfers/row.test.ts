import { describe, it, expect } from "vitest";
import { queueForTab, carrySelection, rowFill, panelRowFor, routeInfo, type TransferRow } from "./row";

const q = (id: string, blocked = false) => ({ id, blocked, paused: blocked }) as never;

describe("queueForTab", () => {
  const queue = [q("a"), q("b", true), q("c")];
  it("Failed lists downloads that need attention (retries used up)", () => {
    expect(queueForTab(queue, "failed").map((x: { id: string }) => x.id)).toEqual(["b"]);
  });
  it("Downloading leaves them out", () => {
    expect(queueForTab(queue, "downloading").map((x: { id: string }) => x.id)).toEqual(["a", "c"]);
  });
  it("All shows every queued download once; other tabs none", () => {
    expect(queueForTab(queue, "all")).toHaveLength(3);
    expect(queueForTab(queue, "completed")).toEqual([]);
    expect(queueForTab(queue, "uploading")).toEqual([]);
  });
});

describe("carrySelection", () => {
  const row = (id: string, name: string, extra: Record<string, unknown> = {}) => ({ id, name, accountId: "a", dest: "/d", ...extra }) as never;

  it("keeps a selected download selected when it finishes and becomes a history row", () => {
    const before = [row("j7", "clip.mov"), row("j8", "b.mov")];
    const after = [row("h99", "clip.mov"), row("j8", "b.mov")];
    expect([...carrySelection(new Set(["j7"]), before, after)]).toEqual(["h99"]);
  });

  it("follows a queued item when it starts downloading", () => {
    expect([...carrySelection(new Set(["q1"]), [row("q1", "a.mov")], [row("j3", "a.mov")])]).toEqual(["j3"]);
  });

  it("drops rows that are really gone, and never mixes an upload with a download of the same name", () => {
    expect([...carrySelection(new Set(["j1"]), [row("j1", "x.mov")], [])]).toEqual([]);
    expect([...carrySelection(new Set(["j1"]), [row("j1", "x.mov")], [row("uh2", "x.mov", { upload: true })])]).toEqual([]);
  });

  it("returns the same set when nothing changed", () => {
    const sel = new Set(["j8"]);
    const rows = [row("j8", "b.mov")];
    expect(carrySelection(sel, rows, rows)).toBe(sel);
  });
});

describe("row progress fill", () => {
  const base = { pct: 40 } as TransferRow;
  it("live rows fill to their progress and animate", () => {
    expect(rowFill({ ...base, state: "downloading" })).toEqual({ pct: 40, live: true });
    expect(rowFill({ ...base, state: "uploading" })).toEqual({ pct: 40, live: true });
  });
  it("paused rows keep their fill, still", () => {
    expect(rowFill({ ...base, state: "paused" })).toEqual({ pct: 40, live: false });
  });
  it("no fill for finished, failed, queued, or rows that haven't started", () => {
    expect(rowFill({ ...base, state: "completed" })).toBeNull();
    expect(rowFill({ ...base, state: "failed" })).toBeNull();
    expect(rowFill({ ...base, state: "queued" })).toBeNull();
    expect(rowFill({ ...base, state: "downloading", pct: 0 })).toBeNull();
  });
});

describe("which transfer the details panel shows", () => {
  const r = (id: string, state: TransferRow["state"]) => ({ id, state }) as TransferRow;
  const rows = [r("done", "completed"), r("dl", "downloading"), r("up", "uploading")];
  it("the one you selected", () => {
    expect(panelRowFor(rows, new Set(["up"]))?.id).toBe("up");
  });
  it("nothing, or several, selected: nothing (the panel stays blank)", () => {
    expect(panelRowFor(rows, new Set())).toBeUndefined();
    expect(panelRowFor(rows, new Set(["done", "up"]))).toBeUndefined();
    expect(panelRowFor(rows, new Set(["gone"]))).toBeUndefined();
  });
});

describe("connection details for the panel", () => {
  const r = (accountId: string, extra: Partial<TransferRow> = {}) => ({ accountId, state: "downloading", ...extra }) as TransferRow;
  const kv = (rows: { k: string; v: string }[]) => Object.fromEntries(rows.map((x) => [x.k, x.v]));

  it("Google Drive and Dropbox: their API servers, over HTTPS, with FDM's parallel connections", () => {
    expect(kv(routeInfo(r("drive_abc"), 6))).toMatchObject({ Server: "www.googleapis.com", Service: "Google Drive API", Protocol: "HTTPS", Connections: "6 parallel" });
    expect(kv(routeInfo(r("teamdrive_x"), 4)).Server).toBe("www.googleapis.com");
    expect(kv(routeInfo(r("dropbox_x"), 4))).toMatchObject({ Server: "content.dropboxapi.com", Service: "Dropbox API" });
  });

  it("web downloads: the host they come from", () => {
    expect(kv(routeInfo(r("http", { remote: "https://cdn.example.com/a/b.zip" }), 8))).toMatchObject({ Server: "cdn.example.com", Protocol: "HTTPS", Connections: "8 parallel" });
    expect(kv(routeInfo(r("http", { remote: "http://old.example.org/x" }), 8)).Protocol).toBe("HTTP");
  });

  it("video sites through yt-dlp, MEGA decrypted locally, torrents peer to peer", () => {
    expect(kv(routeInfo(r("ytdlp", { remote: "https://www.youtube.com/watch?v=1" }), 4))).toMatchObject({ Server: "youtube.com", Service: "yt-dlp" });
    expect(kv(routeInfo(r("mega"), 4))).toMatchObject({ Server: "mega.nz", Encryption: "AES-128, decrypted on this Mac" });
    expect(kv(routeInfo(r("torrent", { peers: 12 }), 4))).toMatchObject({ Service: "BitTorrent", Peers: "12 connected" });
    expect(kv(routeInfo(r("torrent"), 4)).Connections).toBeUndefined();
  });

  it("uploads don't claim download connections", () => {
    expect(kv(routeInfo(r("dropbox_x", { upload: true, state: "uploading" }), 4)).Connections).toBeUndefined();
  });
});
