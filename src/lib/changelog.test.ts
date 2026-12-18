import { describe, it, expect, beforeEach } from "vitest";
import { addEntry, noteItems, splitItem, dayLabel, syncChangelog, recordAppUpdate, loadChangelog, takeUnseen, type ChangeEntry } from "./changelog";

const e = (id: string, at: number): ChangeEntry => ({ id, kind: "interface", at, items: [id] });

describe("noteItems", () => {
  it("takes one item per line and strips markdown bullets and headings", () => {
    expect(noteItems("## Changes\n- One thing\n* Two; with more\n\n")).toEqual(["Changes", "One thing", "Two; with more"]);
    expect(noteItems("One;Two")).toEqual(["One", "Two"]);
  });
});

describe("splitItem", () => {
  it("uses a short lead-in before ':' as the title", () => {
    expect(splitItem("Search filters: drive, type and date")).toEqual({ title: "Search filters", body: "Drive, type and date" });
  });
  it("keeps a plain sentence as the title", () => {
    expect(splitItem("Add download shows only on Home")).toEqual({ title: "Add download shows only on Home", body: "" });
  });
  it("ignores a colon far into the sentence", () => {
    const s = "Files: type a letter to jump to a folder, Find in folder (Cmd+F)";
    expect(splitItem(s).title).toBe("Files");
    expect(splitItem("A very long sentence that keeps going on and on before: colon").body).toBe("");
  });
});

describe("addEntry", () => {
  it("puts the newest first, replaces the same id and caps the list", () => {
    let l: ChangeEntry[] = [];
    l = addEntry(l, e("a", 1));
    l = addEntry(l, e("b", 3));
    l = addEntry(l, { ...e("a", 2), items: ["new"] });
    expect(l.map((x) => x.id)).toEqual(["b", "a"]);
    expect(l[1].items).toEqual(["new"]);
    for (let i = 0; i < 40; i++) l = addEntry(l, e(`x${i}`, 10 + i), 30);
    expect(l).toHaveLength(30);
  });
});

describe("dayLabel", () => {
  const now = new Date(2026, 11, 11, 20, 0).getTime();
  it("says Today, Yesterday or the date", () => {
    expect(dayLabel(new Date(2026, 11, 11, 9, 0).getTime(), now)).toBe("Today");
    expect(dayLabel(new Date(2026, 11, 10, 23, 0).getTime(), now)).toBe("Yesterday");
    expect(dayLabel(new Date(2026, 10, 3).getTime(), now)).toBe("3 Nov");
  });
});

describe("syncChangelog", () => {
  beforeEach(() => localStorage.clear());
  it("records this interface's notes once and marks them unseen", () => {
    syncChangelog({ build: 1800000000, notes: "One;Two", now: 1000 });
    expect(loadChangelog()[0]).toMatchObject({ id: "ui-1800000000", kind: "interface", items: ["One", "Two"], at: 1800000000_000 });
    expect(takeUnseen()).toBe("ui-1800000000");
    expect(takeUnseen()).toBe("");
    syncChangelog({ build: 1800000000, notes: "One;Two", now: 2000 });
    expect(takeUnseen()).toBe("");
  });
  it("does nothing for a build without notes (dev, or an app build)", () => {
    syncChangelog({ build: 600, notes: "", now: 1000 });
    expect(loadChangelog().some((x) => x.id === "ui-600")).toBe(false);
    expect(takeUnseen()).toBe("");
  });
  it("keeps the built-in history entries", () => {
    syncChangelog({ build: 0, notes: "", now: 1000 });
    expect(loadChangelog().length).toBeGreaterThan(0);
  });
});

describe("recordAppUpdate", () => {
  beforeEach(() => localStorage.clear());
  it("records an app version's notes and marks them unseen", () => {
    recordAppUpdate("3.3.0", "- Faster\n- Better", 1900000000_000);
    expect(loadChangelog()[0]).toMatchObject({ id: "app-3.3.0", kind: "app", version: "3.3.0", items: ["Faster", "Better"] });
    expect(takeUnseen()).toBe("app-3.3.0");
  });
});

describe("platform notes", () => {
  it("keeps lines for this system, drops the other's, and strips the tag", async () => {
    const { forPlatform } = await import("./changelog");
    const raw = "[mac] Fixed Keychain prompts;[win] Window edge follows Windows;Faster waveforms";
    expect(forPlatform(raw.split(";"), "mac")).toEqual(["Fixed Keychain prompts", "Faster waveforms"]);
    expect(forPlatform(raw.split(";"), "win")).toEqual(["Window edge follows Windows", "Faster waveforms"]);
  });

  it("hides older untagged Mac-only notes on Windows", async () => {
    const { forPlatform } = await import("./changelog");
    const items = ["Fixed Mac signing (no repeat Keychain prompts)", "Reveal in Finder or Show in Explorer", "Audio player"];
    expect(forPlatform(items, "win")).toEqual(["Reveal in Finder or Show in Explorer", "Audio player"]);
    expect(forPlatform(items, "mac")).toEqual(items);
  });
});
