import { beforeEach, describe, expect, it, vi } from "vitest";

const invoke = vi.fn();
vi.mock("@tauri-apps/api/core", () => ({ invoke: (...a: unknown[]) => invoke(...a) }));

import { checkLocalFiles, libraryRows, movedPath, relinkLocalFile, volumeOf } from "./local-library";
import { useLocalReviews } from "../store/local-reviews";
import { fileKey, useReview } from "../store/review";

/** A fake disk: folder → file → size. */
let disk: Record<string, Record<string, number>>;
let volumes: { id: string; name: string; path: string }[];

beforeEach(() => {
  localStorage.clear();
  useLocalReviews.setState({ files: {} });
  useReview.setState({ byFile: {} });
  disk = {};
  volumes = [];
  invoke.mockReset();
  invoke.mockImplementation(async (cmd: string, a: { path: string }) => {
    if (cmd === "local_places") return { home: "/Users/zz", places: [], volumes, sep: "/" };
    if (cmd === "local_list") {
      const files = disk[a.path];
      if (!files) throw "No such file or directory (os error 2)";
      const sep = a.path.includes("\\") ? "\\" : "/";
      return { path: a.path, parent: null, entries: Object.entries(files).map(([name, size]) => ({ name, path: `${a.path}${sep}${name}`, is_dir: false, size, modified: 5000, hidden: false })) };
    }
    if (cmd === "allow_local_media") throw "That file doesn't exist any more.";
    return undefined;
  });
});

const note = (text: string, time = 1) => ({ id: text, time, text, createdAt: 10 });

describe("finding footage", () => {
  it("tells files that are there from ones that were moved or deleted", async () => {
    disk["/R"] = { "a.mov": 10 };
    const r = await checkLocalFiles(["/R/a.mov", "/R/b.mov", "/Gone/c.mov"]);
    expect(r["/R/a.mov"]).toMatchObject({ state: "ok", size: 10, modified: 5000 });
    expect(r["/R/b.mov"].state).toBe("missing");
    expect(r["/Gone/c.mov"].state).toBe("missing");
  });

  it("says which drive to plug in when the footage was on an external one", async () => {
    volumes = [{ id: "v", name: "Macintosh HD", path: "/Volumes/Macintosh HD" }];
    const r = await checkLocalFiles(["/Volumes/EXT SSD/R/a.mov", "E:\\R\\a.mov"]);
    expect(r["/Volumes/EXT SSD/R/a.mov"]).toMatchObject({ state: "offline", drive: "EXT SSD" });
    expect(r["E:\\R\\a.mov"]).toMatchObject({ state: "offline", drive: "E:" });
  });

  it("doesn't call a file missing because its folder can't be listed", async () => {
    const base = invoke.getMockImplementation()!;
    invoke.mockImplementation(async (cmd: string, a: { path: string }) => {
      if (cmd === "local_list") throw "Operation not permitted (os error 1)";
      if (cmd === "allow_local_media") return { size: 7, modified: 3 };
      return base(cmd, a);
    });
    expect((await checkLocalFiles(["/R/a.mov"]))["/R/a.mov"]).toMatchObject({ state: "ok", size: 7, modified: 3000 });
  });

  it("matches names however the accents and capitals are stored", async () => {
    disk["/R"] = { ["Cafe\u0301.MOV"]: 10 };
    expect((await checkLocalFiles(["/R/Caf\u00e9.mov"]))["/R/Caf\u00e9.mov"].state).toBe("ok");
  });

  it("reads the drive a path is on", () => {
    expect(volumeOf("/Volumes/EXT SSD/a.mov")).toBe("EXT SSD");
    expect(volumeOf("d:\\a.mov")).toBe("D:");
    expect(volumeOf("/Users/zz/a.mov")).toBeNull();
  });
});

describe("relinking", () => {
  it("works out where a neighbour went from where its file went", () => {
    expect(movedPath("/A/Day 1/x.mov", "/B/Renders/Day 1/x.mov", "/A/Day 2/y.mov")).toBe("/B/Renders/Day 2/y.mov");
    expect(movedPath("/A/x.mov", "/B/x v2.mov", "/A/y.mov")).toBe("/B/y.mov");
    expect(movedPath("/A/x.mov", "/B/x.mov", "/C/y.mov")).toBeNull();
    expect(movedPath("D:\\R\\x.mov", "E:\\R\\x.mov", "D:\\R\\y.mov")).toBe("E:\\R\\y.mov");
  });

  it("moves the notes and status to the new file", async () => {
    disk["/B"] = { "x.mov": 10 };
    useLocalReviews.getState().record("/A/x.mov", { size: 10, modified: 1 });
    useReview.setState({ byFile: { [fileKey("local", "/A/x.mov")]: { status: "reviewed", comments: [note("cut")] } } });
    const r = await relinkLocalFile("/A/x.mov", "/B/x.mov", []);
    expect(r).toEqual(["/B/x.mov"]);
    expect(useLocalReviews.getState().files["/A/x.mov"]).toBeUndefined();
    expect(useLocalReviews.getState().files["/B/x.mov"]).toMatchObject({ name: "x.mov", size: 10 });
    expect(useReview.getState().byFile[fileKey("local", "/A/x.mov")]).toBeUndefined();
    expect(useReview.getState().byFile[fileKey("local", "/B/x.mov")]).toMatchObject({ status: "reviewed", comments: [{ text: "cut" }] });
    expect(JSON.parse(localStorage.getItem("reviews_v1")!)).toHaveProperty(["local|/B/x.mov"]);
  });

  it("also relinks the other missing files that moved with it, but never a different file of the same name", async () => {
    disk["/B"] = { "x.mov": 10, "y.mov": 20, "z.mov": 999 };
    const { record } = useLocalReviews.getState();
    record("/A/x.mov", { size: 10, modified: 1 });
    record("/A/y.mov", { size: 20, modified: 1 });
    record("/A/z.mov", { size: 30, modified: 1 });
    const r = await relinkLocalFile("/A/x.mov", "/B/x.mov", ["/A/x.mov", "/A/y.mov", "/A/z.mov"]);
    expect(r).toEqual(["/B/x.mov", "/B/y.mov"]);
    expect(Object.keys(useLocalReviews.getState().files).sort()).toEqual(["/A/z.mov", "/B/x.mov", "/B/y.mov"]);
  });

  it("never joins two different files into one", async () => {
    disk["/B"] = { "y.mov": 20, "z.mov": 30 };
    const { record } = useLocalReviews.getState();
    record("/A/x.mov", { size: 20, modified: 1 });
    record("/A/y.mov", { size: 20, modified: 1 });
    record("/A/z.mov", { size: 30, modified: 1 });
    record("/B/z.mov", { size: 30, modified: 1 });
    const r = await relinkLocalFile("/A/x.mov", "/B/y.mov", ["/A/x.mov", "/A/y.mov", "/A/z.mov"]);
    expect(r).toEqual(["/B/y.mov"]);
    expect(Object.keys(useLocalReviews.getState().files).sort()).toEqual(["/A/y.mov", "/A/z.mov", "/B/y.mov", "/B/z.mov"]);
  });

  it("keeps both sets of notes when the new file already has some", async () => {
    disk["/B"] = { "x.mov": 10 };
    useReview.setState({
      byFile: {
        [fileKey("local", "/A/x.mov")]: { status: "reviewed", comments: [note("old", 9)] },
        [fileKey("local", "/B/x.mov")]: { status: "in_progress", comments: [note("new", 2)] },
      },
    });
    await relinkLocalFile("/A/x.mov", "/B/x.mov", []);
    const m = useReview.getState().byFile[fileKey("local", "/B/x.mov")];
    expect(m.comments.map((c) => c.text)).toEqual(["new", "old"]);
    expect(m.status).toBe("in_progress");
  });

  it("changes nothing when the notes can't be saved", async () => {
    disk["/B"] = { "x.mov": 10 };
    useLocalReviews.getState().record("/A/x.mov", { size: 10, modified: 1 });
    const byFile = { [fileKey("local", "/A/x.mov")]: { status: "reviewed" as const, comments: [note("cut")] } };
    useReview.setState({ byFile });
    const full = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("full"); });
    await expect(relinkLocalFile("/A/x.mov", "/B/x.mov", [])).rejects.toThrow(/storage/i);
    full.mockRestore();
    expect(useReview.getState().byFile).toEqual(byFile);
    expect(useLocalReviews.getState().files["/A/x.mov"]).toBeTruthy();
  });
});

describe("the list", () => {
  it("includes files reviewed before this screen existed, newest first, and no cloud files", () => {
    const files = { "/R/a.mov": { path: "/R/a.mov", name: "a.mov", size: 1, modified: 1, openedAt: 500 } };
    const byFile = {
      "local|/Old/b|c.mov": { status: "in_progress" as const, comments: [{ ...note("n"), createdAt: 900 }] },
      "drive_1|x.mov": { status: "reviewed" as const, comments: [] },
    };
    expect(libraryRows(files, byFile)).toMatchObject([
      { path: "/Old/b|c.mov", name: "b|c.mov", at: 900, status: "in_progress" },
      { path: "/R/a.mov", name: "a.mov", at: 500, status: "in_progress", comments: [] },
    ]);
  });

  it("removing a file drops its notes too", () => {
    useLocalReviews.getState().record("/R/a.mov", { size: 1, modified: 1 });
    useReview.setState({ byFile: { "local|/R/a.mov": { status: "reviewed", comments: [note("n")] }, "drive_1|a": { status: "reviewed", comments: [] } } });
    useLocalReviews.getState().remove("/R/a.mov");
    expect(useLocalReviews.getState().files).toEqual({});
    expect(Object.keys(useReview.getState().byFile)).toEqual(["drive_1|a"]);
  });
});
