import { beforeEach, describe, expect, it } from "vitest";
import { ACTIONS, comboOf, matches, showCombo, useShortcuts, whyNot } from "./shortcuts";

const key = (k: string, o: KeyboardEventInit = {}) => new KeyboardEvent("keydown", { key: k, ...o });
beforeEach(() => { localStorage.clear(); useShortcuts.setState({ custom: {} }); });

describe("keyboard shortcuts", () => {
  it("names a key press the same way on both systems", () => {
    expect(comboOf(key("k", { metaKey: true }), true)).toBe("Mod+K");
    expect(comboOf(key("k", { ctrlKey: true }), false)).toBe("Mod+K");
    expect(comboOf(key("k", { ctrlKey: true }), true)).toBe("Ctrl+K");
    expect(comboOf(key(" "), true)).toBe("Space");
    expect(comboOf(key("ArrowLeft", { shiftKey: true }), true)).toBe("Shift+ArrowLeft");
    // Shift is how you type these; it isn't part of the shortcut.
    expect(comboOf(key("+", { shiftKey: true }), true)).toBe("+");
    // Option types a symbol on a Mac: go by the key itself.
    expect(comboOf(key("å", { altKey: true, code: "KeyA" }), true)).toBe("Alt+A");
    expect(comboOf(key("Shift", { shiftKey: true }), true)).toBeNull();
  });

  it("adds a review comment with Enter, Shift+Enter starts a new line", () => {
    expect(matches(key("Enter"), "review.send")).toBe(true);
    expect(matches(key("Enter", { shiftKey: true }), "review.send")).toBe(false);
    expect(matches(key("Enter", { isComposing: true }), "review.send")).toBe(false);
  });

  it("remembers a change, and can go back to the default", () => {
    useShortcuts.getState().set("video.mute", ["X"]);
    expect(matches(key("x"), "video.mute")).toBe(true);
    expect(matches(key("m"), "video.mute")).toBe(false);
    expect(localStorage.getItem("shortcuts_v1")).toContain("video.mute");
    useShortcuts.getState().reset("video.mute");
    expect(matches(key("m"), "video.mute")).toBe(true);
  });

  it("takes a key over from what used it, but only where both would fire", () => {
    expect(useShortcuts.getState().assign("video.mute", "F", "M")).toEqual(["Full screen"]);
    expect(matches(key("f"), "video.fullscreen")).toBe(false);
    expect(useShortcuts.getState().assign("review.send", "Mod+K")).toEqual([]);
    expect(matches(key("k", { metaKey: true, ctrlKey: false }), "app.search") || matches(key("k", { ctrlKey: true }), "app.search")).toBe(true);
  });

  it("refuses keys that would get in the way of typing", () => {
    expect(whyNot("review.send", "A")).toBeTruthy();
    expect(whyNot("review.send", "Mod+Enter")).toBeNull();
    expect(whyNot("app.home", "H")).toBeTruthy();
    expect(whyNot("app.home", "F2")).toBeNull();
    expect(whyNot("video.mute", "X")).toBeNull();
  });

  it("shows keys the way each system writes them", () => {
    expect(showCombo("Mod+Shift+ArrowLeft", true)).toBe("⇧⌘←");
    expect(showCombo("Mod+Shift+ArrowLeft", false)).toBe("Ctrl + Shift + ←");
    expect(showCombo("Enter", false)).toBe("Enter");
  });

  it("has no two default shortcuts that fight each other", () => {
    for (const a of ACTIONS) for (const c of a.keys) {
      expect(whyNot(a.id, c), `${a.id} ${c}`).toBeNull();
      const same = ACTIONS.filter((b) => b.id !== a.id && b.scope === a.scope && b.keys.includes(c));
      expect(same.map((b) => b.id), c).toEqual([]);
    }
  });
});
