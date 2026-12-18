/**
 * What's new: a local history of every update this install received. An instant UI update bakes
 * its own notes into the bundle (UI_NOTES at build); an app update records its release notes just
 * before it restarts. The newest unseen one opens the What's new sheet once.
 */
import { loadRaw, saveRaw } from "./persisted";

export interface ChangeEntry {
  id: string;
  kind: "app" | "interface";
  version?: string;
  /** When it arrived (ms). */
  at: number;
  items: string[];
}

const LOG_KEY = "changelog_v1";
const UNSEEN_KEY = "changelog_unseen";

/** Shipped before the history existed, so the sheet isn't empty on first open. */
const BUILT_IN: ChangeEntry[] = [
  {
    id: "ui-1797001510",
    kind: "interface",
    at: 1797001510_000,
    items: [
      "Customise Home: drag and resize cards, pick widgets in the new Widgets dialog, and add your name to the greeting",
      "New widgets: Recent downloads, Starred, Review queue, Streak heat-map, Milestones, World clock",
      "Games: 3D dice, Snake with options plus Pause and Stop, and Tic-tac-toe against FDM (Easy or Hard)",
      "Storage ring: shows how much space each drive takes - hover a slice for details",
      "Transfers button: lives top right and opens into the card, keeping its label",
      "Search filters: drive (with Shared Drives), file type and date modified",
      "Files: type a letter to jump to a folder, Find in folder (Cmd+F), Select mode, New folder button and a ... view menu",
      "Viewer: drag the window from anywhere on the top bar",
      "Add download shows only on Home and Transfers",
    ],
  },
  {
    id: "app-3.2",
    kind: "app",
    version: "3.2",
    at: 1796924586_000,
    items: [
      "Download history and Connection: everything you've downloaded over 7, 30 or 90 days, and a speed test against a server you pick",
      "Clearer transfers: progress runs along each row, and the details panel shows the server, connections and when it should finish",
      "Updates that wait for you: new versions download after your transfers finish, then just restart to update",
      "A download dialog in your browser: the extension asks for the name and folder right on the page, and lets you choose what FDM takes over",
    ],
  },
];

/** Release notes as short items: one per line (or ";" when they come on a single line), without markdown bullets or heading marks. */
export function noteItems(raw: string): string[] {
  return raw
    .split(/\n/.test(raw.trim()) ? /\n+/ : /;+/)
    .map((n) => n.replace(/^\s*(#{1,6}\s+|[-*•]\s+)/, "").trim())
    .filter(Boolean);
}

export type NotesPlatform = "mac" | "win";
const THIS_PLATFORM: NotesPlatform =
  typeof navigator !== "undefined" && /mac/i.test(navigator.platform || navigator.userAgent) ? "mac" : "win";

/**
 * Release notes for one system. A line can start with [mac] or [win] (also [macos] / [windows]) to
 * show only there - the tag is stripped. Untagged lines show everywhere, except older notes that
 * were plainly about the Mac (Mac / macOS / Keychain, with no mention of Windows), which Windows
 * doesn't show.
 */
export function forPlatform(items: string[], platform: NotesPlatform = THIS_PLATFORM): string[] {
  const out: string[] = [];
  for (const raw of items) {
    const m = /^\s*\[(mac|macos|win|windows)\]\s*/i.exec(raw);
    if (m) {
      const tag: NotesPlatform = m[1].toLowerCase().startsWith("mac") ? "mac" : "win";
      if (tag === platform) out.push(raw.slice(m[0].length).trim());
      continue;
    }
    if (platform === "win" && /\b(mac|macos|keychain)\b/i.test(raw) && !/\bwindows\b|\bexplorer\b/i.test(raw)) continue;
    out.push(raw);
  }
  return out;
}

/** "Search filters: drive, type" -> a title and the rest; plain sentences are all title. */
export function splitItem(s: string): { title: string; body: string } {
  const i = s.indexOf(": ");
  if (i > 0 && i <= 40) {
    const body = s.slice(i + 2).trim();
    return { title: s.slice(0, i).trim(), body: body.charAt(0).toUpperCase() + body.slice(1) };
  }
  return { title: s.trim(), body: "" };
}

export function addEntry(list: ChangeEntry[], e: ChangeEntry, max = 30): ChangeEntry[] {
  return [e, ...list.filter((x) => x.id !== e.id)].sort((a, b) => b.at - a.at).slice(0, max);
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
export function dayLabel(at: number, now = Date.now()): string {
  const d = new Date(at);
  const start = (t: Date) => new Date(t.getFullYear(), t.getMonth(), t.getDate()).getTime();
  const days = Math.round((start(new Date(now)) - start(d)) / 86_400_000);
  if (days === 0) return "Today";
  if (days === 1) return "Yesterday";
  return `${d.getDate()} ${MONTHS[d.getMonth()]}`;
}

export function loadChangelog(): ChangeEntry[] {
  let list: ChangeEntry[] = [];
  try {
    const v = JSON.parse(loadRaw(LOG_KEY, "[]"));
    if (Array.isArray(v)) list = v;
  } catch {
    /* corrupt - start over */
  }
  for (const b of BUILT_IN) if (!list.some((x) => x.id === b.id)) list = addEntry(list, b);
  // Only this system's notes (entries left with none drop out of the list).
  return list.map((e) => ({ ...e, items: forPlatform(e.items) })).filter((e) => e.items.length);
}

function record(e: ChangeEntry) {
  const list = loadChangelog();
  if (list.some((x) => x.id === e.id && x.items.length)) return false;
  saveRaw(LOG_KEY, JSON.stringify(addEntry(list, e)));
  saveRaw(UNSEEN_KEY, e.id);
  return true;
}

/** On launch: remember this interface's notes (once). */
export function syncChangelog({ build, notes }: { build: number; notes: string; now?: number }) {
  const items = forPlatform(noteItems(notes));
  if (!build || !items.length) return;
  record({ id: `ui-${build}`, kind: "interface", at: build * 1000, items });
}

/** Just before an app update restarts FDM. */
export function recordAppUpdate(version: string, notes: string, now = Date.now()) {
  const items = forPlatform(noteItems(notes));
  if (!version || !items.length) return;
  record({ id: `app-${version}`, kind: "app", version, at: now, items });
}

/** The update to show once (its id), then cleared. */
export function takeUnseen(): string {
  const id = loadRaw(UNSEEN_KEY, "");
  if (id) saveRaw(UNSEEN_KEY, "");
  return id;
}
