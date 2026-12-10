import { describe, it, expect } from "vitest";
import { locateHit } from "./locate-hit";

const folder = { Name: "Wedding raw", Path: "Wedding raw", IsDir: true, ID: "F1" };
const file = { Name: "Tracker.pdf", Path: "Tracker.pdf", IsDir: false, ID: "X1" };
const never = () => new Promise<string>(() => {});

describe("where a search hit takes you", () => {
  it("a folder opens itself", async () => {
    expect(await locateHit(folder, "drive", async () => "Clients/Wedding raw")).toEqual({ kind: "open-folder", path: "Clients/Wedding raw" });
    expect(await locateHit({ ...folder, Path: "/Work/Raw" }, "dropbox", never)).toEqual({ kind: "open-folder", path: "/Work/Raw" });
  });

  it("a file opens the folder that holds it, to be flashed there", async () => {
    expect(await locateHit(file, "drive", async () => "Clients/2026/Tracker.pdf")).toEqual({ kind: "show-in-folder", parent: "Clients/2026", full: "Clients/2026/Tracker.pdf" });
    expect(await locateHit({ ...file, Path: "/Work/Tracker.pdf" }, "dropbox", never)).toEqual({ kind: "show-in-folder", parent: "/Work", full: "/Work/Tracker.pdf" });
  });

  it("a Drive folder Drive can't place (error, empty, too slow) opens by its id - never just the drive's root", async () => {
    expect(await locateHit(folder, "drive", async () => Promise.reject("nope"))).toEqual({ kind: "open-folder-by-id" });
    expect(await locateHit(folder, "drive", async () => "")).toEqual({ kind: "open-folder-by-id" });
    expect(await locateHit(folder, "drive", never, 20)).toEqual({ kind: "open-folder-by-id" });
  });

  it("a Drive file Drive can't place is shown in preview", async () => {
    expect(await locateHit(file, "drive", async () => "", 20)).toEqual({ kind: "preview" });
  });
});
