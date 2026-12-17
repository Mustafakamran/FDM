import { create } from "zustand";
import { loadJson, saveJson } from "./persisted";

/**
 * Every shortcut the user can change (Settings > Keyboard). A shortcut is written "Mod+Shift+K":
 * Mod is Cmd on a Mac and Ctrl on Windows. Handlers ask `matches(event, id)`.
 */
export type Scope = "app" | "files" | "transfers" | "viewer" | "video" | "review" | "typing";
export interface Action {
  id: string;
  label: string;
  scope: Scope;
  /** Default keys; none = there to be assigned. */
  keys: string[];
}

/** In the order Settings shows them: the general ones first, the specialised ones last. */
export const SCOPES: { id: Scope[]; title: string; hint?: string }[] = [
  { id: ["app"], title: "General", hint: "Anywhere in FDM." },
  { id: ["typing", "review"], title: "Reviewing", hint: "While a video's Review tab is open." },
  { id: ["video"], title: "Video playback" },
  { id: ["files", "transfers"], title: "Files and transfers" },
  { id: ["viewer"], title: "Viewer" },
];

const a = (id: string, label: string, scope: Scope, ...keys: string[]): Action => ({ id, label, scope, keys });
export const ACTIONS: Action[] = [
  a("review.send", "Add or save a comment", "typing", "Enter"),
  a("review.next", "Next comment", "review", "N"),
  a("review.prev", "Previous comment", "review", "Shift+N"),
  a("review.undo", "Undo mark", "review", "Mod+Z"),
  a("review.pin", "Pin a comment", "review", "P"),
  a("review.rect", "Box", "review", "B"),
  a("review.ellipse", "Circle", "review", "C"),
  a("review.arrow", "Arrow", "review", "A"),
  a("review.pen", "Draw", "review", "D"),

  a("video.play", "Play or pause", "video", "Space", "K"),
  a("video.mute", "Mute", "video", "M"),
  a("video.fullscreen", "Full screen", "video", "F"),
  a("video.back5", "Back 5 seconds", "video", "ArrowLeft"),
  a("video.forward5", "Forward 5 seconds", "video", "ArrowRight"),
  a("video.back10", "Back 10 seconds", "video", "J"),
  a("video.forward10", "Forward 10 seconds", "video", "L"),
  a("video.back1", "Back 1 second", "video", "Shift+ArrowLeft"),
  a("video.forward1", "Forward 1 second", "video", "Shift+ArrowRight"),
  a("video.prevFrame", "Previous frame", "video", ","),
  a("video.nextFrame", "Next frame", "video", "."),
  a("video.start", "Go to the start", "video", "Home"),
  a("video.end", "Go to the end", "video", "End"),

  // The arrows step through files too, except on a video, where they seek.
  a("viewer.prev", "Previous file", "viewer", "ArrowLeft", "["),
  a("viewer.next", "Next file", "viewer", "ArrowRight", "]"),
  a("viewer.panel", "Show or hide the side panel", "viewer", "I"),
  a("viewer.zoomIn", "Zoom in on an image", "viewer", "+", "="),
  a("viewer.zoomOut", "Zoom out of an image", "viewer", "-"),
  a("viewer.fit", "Fit an image to the window", "viewer", "0"),

  a("app.search", "Search", "app", "Mod+K"),
  a("app.settings", "Settings", "app", "Mod+,"),
  a("app.review", "Review a video on this computer", "app", "Mod+O"),
  a("app.back", "Back", "app", "Alt+ArrowLeft"),
  a("app.forward", "Forward", "app", "Alt+ArrowRight"),
  a("app.sidebar", "Collapse or expand the sidebar", "app", "Mod+\\"),
  a("app.home", "Go to Home", "app"),
  a("app.localReviews", "Go to Local reviews", "app"),
  a("app.projects", "Go to Projects", "app"),
  a("app.transfers", "Go to Transfers", "app"),

  a("files.find", "Find in this folder", "files", "Mod+F"),
  a("transfers.selectAll", "Select all transfers", "transfers", "Mod+A"),
  a("transfers.delete", "Delete selected transfers", "transfers", "Delete", "Backspace"),
];
const byId = new Map(ACTIONS.map((x) => [x.id, x]));

export const isMacKeys = typeof navigator !== "undefined" && /mac/i.test(navigator.platform || navigator.userAgent);

type KeyPress = Pick<KeyboardEvent, "key" | "metaKey" | "ctrlKey" | "altKey" | "shiftKey"> & { code?: string };

/** The shortcut a key press spells, or null for a modifier on its own. */
export function comboOf(e: KeyPress, mac = isMacKeys): string | null {
  if (["Shift", "Control", "Alt", "Meta", "CapsLock", "Dead", "Process", "Unidentified"].includes(e.key) && !(e.altKey && e.code)) return null;
  let k = e.key;
  // Option on a Mac types symbols (å, ∫): use the key that was pressed.
  const letter = /^(?:Key([A-Z])|Digit(\d))$/.exec(e.code ?? "");
  if (e.altKey && letter) k = letter[1] ?? letter[2];
  if (["Shift", "Control", "Alt", "Meta", "CapsLock"].includes(k)) return null;
  if (k === " ") k = "Space";
  const isLetter = k.length === 1 && k.toLowerCase() !== k.toUpperCase();
  if (isLetter) k = k.toUpperCase();
  const mods: string[] = [];
  if (mac ? e.metaKey : e.ctrlKey) mods.push("Mod");
  if (mac ? e.ctrlKey : e.metaKey) mods.push(mac ? "Ctrl" : "Win");
  if (e.altKey) mods.push("Alt");
  // For symbols Shift is just how they're typed ("+", "?").
  if (e.shiftKey && (isLetter || k.length > 1)) mods.push("Shift");
  return [...mods, k].join("+");
}

/** "Mod++" -> [["Mod"], "+"] */
function split(combo: string): [string[], string] {
  const parts = combo.endsWith("++") ? [...combo.slice(0, -2).split("+"), "+"] : combo === "+" ? ["+"] : combo.split("+");
  return [parts.slice(0, -1), parts[parts.length - 1]];
}

const NAMES: Record<string, string> = { ArrowLeft: "←", ArrowRight: "→", ArrowUp: "↑", ArrowDown: "↓", Escape: "Esc" };
const MAC: Record<string, string> = { Ctrl: "⌃", Alt: "⌥", Shift: "⇧", Mod: "⌘" };
const WIN: Record<string, string> = { Mod: "Ctrl", Win: "Win", Alt: "Alt", Shift: "Shift" };
export function showCombo(combo: string, mac = isMacKeys): string {
  const [mods, k] = split(combo);
  const name = NAMES[k] ?? k;
  if (!mac) return [...mods.map((m) => WIN[m] ?? m), name].join(" + ");
  return ["Ctrl", "Alt", "Shift", "Mod"].filter((m) => mods.includes(m)).map((m) => MAC[m]).join("") + name;
}

/** Why a shortcut can't be used for an action, or null when it can. */
export function whyNot(id: string, combo: string): string | null {
  const scope = byId.get(id)?.scope;
  const [mods, k] = split(combo);
  if (k === "Escape" || k === "Tab") return "Esc and Tab are used to close and move around.";
  const modified = mods.some((m) => m !== "Shift");
  if (scope === "typing") return k === "Enter" || modified ? null : "You type in this box, so use Enter or add a modifier key.";
  if ((scope === "app" || scope === "files") && !modified && !/^F\d+$/.test(k)) return "Add a modifier key, so it doesn't fire while you type.";
  return null;
}

/** Both could fire on the same press. The comment box has the keyboard to itself. */
function overlap(x: Scope, y: Scope): boolean {
  if (x === "typing" || y === "typing") return x === y;
  if (x === y || x === "app" || y === "app") return true;
  const viewer: Scope[] = ["viewer", "video", "review"];
  return viewer.includes(x) && viewer.includes(y);
}

const KEY = "shortcuts_v1";
interface ShortcutsState {
  /** Only what differs from the defaults. */
  custom: Record<string, string[]>;
  set: (id: string, keys: string[]) => void;
  /** Give `combo` to an action (in place of `replace`), taking it from others it would clash with. Returns their names. */
  assign: (id: string, combo: string, replace?: string) => string[];
  reset: (id?: string) => void;
}
export const useShortcuts = create<ShortcutsState>((set, get) => {
  const save = (custom: Record<string, string[]>) => {
    saveJson(KEY, custom);
    set({ custom });
  };
  return {
    custom: loadJson<Record<string, string[]>>(KEY, {}),
    set: (id, keys) => save({ ...get().custom, [id]: keys }),
    assign: (id, combo, replace) => {
      const me = byId.get(id);
      if (!me) return [];
      const next = { ...get().custom };
      const keys = keysFor(id).filter((k) => k !== combo);
      const at = replace ? keys.indexOf(replace) : -1;
      if (at >= 0) keys[at] = combo;
      else keys.push(combo);
      next[id] = keys;
      const lost: string[] = [];
      for (const other of ACTIONS) {
        if (other.id === id || !overlap(me.scope, other.scope)) continue;
        const theirs = keysFor(other.id);
        if (!theirs.includes(combo)) continue;
        next[other.id] = theirs.filter((k) => k !== combo);
        lost.push(other.label);
      }
      save(next);
      return lost;
    },
    reset: (id) => {
      if (!id) return save({});
      const { [id]: _gone, ...rest } = get().custom;
      save(rest);
    },
  };
});

export function keysFor(id: string): string[] {
  return useShortcuts.getState().custom[id] ?? byId.get(id)?.keys ?? [];
}

const EDITABLE = 'input,textarea,select,[contenteditable]:not([contenteditable="false"])';
/** The press is going into a text field. */
export const isTyping = (e: KeyboardEvent) => !!(e.target instanceof Element && e.target.closest(EDITABLE));

/** Does this key press trigger the action? Never halfway through composing a character (accents, Japanese…). */
export function matches(e: KeyPress & { isComposing?: boolean }, id: string): boolean {
  if (e.isComposing) return false;
  const c = comboOf(e);
  return c !== null && keysFor(id).includes(c);
}
