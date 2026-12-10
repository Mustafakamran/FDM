import { describe, it, expect } from "vitest";
import { locateHit } from "./locate-hit";

const folder = { Name: "Wedding raw", Path: "Wedding raw", IsDir: true, ID: "F1" };
const file = { Name: "Tracker.pdf", Path: "Tracker.pdf", IsDir: false, ID: "X1" };
const never = () => new Promise<string>(() => {});

describe("where a search hit takes you", () => {
  it("Drive: goes to the folder that holds it, found from its id", async () => {
    expect(await locateHit(file, "drive", async () => "Clients/2026/Tracker.pdf")).toEqual({ kind: "browse", parent: "Clients/2026", full: "Clients/2026/Tracker.pdf" });
    expect(await locateHit(folder, "drive", async () => "Wedding raw")).toEqual({ kind: "browse", parent: "", full: "Wedding raw" });
  });

  it("Dropbox: its path is already real", async () => {
    expect(await locateHit({ ...file, Path: "/Work/Tracker.pdf" }, "dropbox", never)).toEqual({ kind: "browse", parent: "/Work", full: "/Work/Tracker.pdf" });
  });

  it("a Drive folder that can't be placed (error, empty answer or too slow) opens by its id", async () => {
    expect(await locateHit(folder, "drive", async () => Promise.reject("nope"))).toEqual({ kind: "open-folder-by-id" });
    expect(await locateHit(folder, "drive", async () => null as unknown as string)).toEqual({ kind: "open-folder-by-id" });
    expect(await locateHit(folder, "drive", never, 20)).toEqual({ kind: "open-folder-by-id" });
  });

  it("a Drive file that can't be placed is shown in preview instead of doing nothing", async () => {
    expect(await locateHit(file, "drive", never, 20)).toEqual({ kind: "preview" });
  });
});
