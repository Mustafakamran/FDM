import { memoText } from "../memo";
import { normalizeName } from "./match";

/** Lowercase, NFC, accents folded: one spelling for names typed on any machine. */
const fold = (s: string) => s.normalize("NFC").normalize("NFD").replace(/\p{M}+/gu, "").toLowerCase();

const CLIENT_FILLER = new Set([
  "media", "production", "productions", "films", "film", "studio", "studios",
  "photography", "photo", "video", "videos", "llc", "inc", "co", "the", "and",
]);

/** Significant tokens of a client name: sorted, unique, filler words dropped. */
export const clientTokens = memoText((s: string): string[] => {
  const out = new Set<string>();
  for (const t of fold(s).split(/[^\p{L}\p{N}]+/u)) {
    if (t.length >= 2 && !CLIENT_FILLER.has(t)) out.add(t);
  }
  // A name made only of short/filler words ("Films Co", "S") still identifies itself.
  if (out.size === 0) {
    const whole = fold(s).trim().replace(/\s+/g, " ");
    return whole ? [whole] : [];
  }
  return [...out].sort();
});

const sameSet = (a: string[], b: string[]) => a.length === b.length && a.every((t, i) => t === b[i]);
const subset = (a: string[], b: string[]) => a.length > 0 && a.every((t) => b.includes(t));

/**
 * The Notion client a top-level drive folder belongs to: equal token sets win, otherwise a
 * unique subset match ("Lumen media" → "Lumen Media Production"). Ambiguous or none → null.
 */
export function matchClient(folderName: string, clients: string[]): string | null {
  const f = clientTokens(folderName);
  if (f.length === 0) return null;
  const known = [...new Set(clients.filter((c) => c.trim()))];
  const exact = known.filter((c) => sameSet(clientTokens(c), f));
  if (exact.length === 1) return exact[0];
  if (exact.length > 1) return null;
  const loose = known.filter((c) => {
    const t = clientTokens(c);
    return subset(f, t) || subset(t, f);
  });
  return loose.length === 1 ? loose[0] : null;
}

const COUPLE_FILLER = new Set([
  "wedding", "film", "teaser", "reel", "reels", "highlight", "highlights", "documentary", "social", "media",
  "raw", "super", "premiere", "pro", "final", "video", "footage", "trailer", "of", "the", "and",
]);

const words = (s: string) =>
  s.split(/[^\p{L}]+/u).filter((w) => w.length >= 2 && !COUPLE_FILLER.has(w));

/**
 * The couple a card or folder is about, independent of word order and deliverable:
 * "Casper & Lyra", "Lyra & Casper 2 Social Media Reels" and "Lyra & Casper - June 26th" → "casper+lyra".
 */
export const coupleKey = memoText((name: string): string => {
  const s = fold(name)
    .replace(/\([^)]*\)|\[[^\]]*\]|\{[^}]*\}/g, " ")
    .split("|")[0];
  const m = s.match(/^(.*?)(?:\s*[&+]\s*|\s+and\s+)(.*)$/);
  if (m) {
    const left = words(m[1]);
    const right = words(m[2]);
    if (left.length && right.length) return [left[left.length - 1], right[0]].sort().join("+");
  }
  return [...normalizeName(name)].sort().join("+");
});

const MISC_EXACT = new Set([
  "applications", "system volume information", "$recycle.bin", ".trashes", ".spotlight-v100", ".fseventsd",
]);

/** Apps, installers and tooling folders that live on a drive but are not client work. */
export function isMiscEntry(name: string): boolean {
  const n = name.trim().toLowerCase();
  if (/\.(app|dmg|pkg|zip|iso)$/.test(n)) return true;
  if (MISC_EXACT.has(n)) return true;
  return n.startsWith("start_here") || n.startsWith("adobe") || n.startsWith("davinci");
}

const DRIVE_ACRONYMS = new Set(["pc", "ssd", "hdd", "usb", "nas", "raid", "ext", "x"]);

/**
 * One consistent spelling for a drive name, for display only ("alabama 2tb" → "Alabama 2TB",
 * "New York 2Tb X" → "New York 2TB X"). Matching still uses trim + lowercase equality.
 */
export function displayDriveName(name: string): string {
  return name
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => {
      const size = w.match(/^(\d+(?:\.\d+)?)(tb|gb|mb)$/i);
      if (size) return `${size[1]}${size[2].toUpperCase()}`;
      if (/^(tb|gb|mb)$/i.test(w)) return w.toUpperCase();
      if (DRIVE_ACRONYMS.has(w.toLowerCase())) return w.toUpperCase();
      return w.charAt(0).toUpperCase() + w.slice(1).toLowerCase();
    })
    .join(" ");
}

const WORKING = [
  "project files", "render", "renders", "reference", "references", "song", "songs", "music", "srt",
  "subtitles", "export", "exports", "proxy", "proxies", "luts", "assets", "backup",
];

/** A working folder inside a client (renders, songs, references…) rather than a couple's project. */
export function isWorkingFolder(name: string): boolean {
  const n = name.trim().toLowerCase();
  return WORKING.some((w) => n === w || (n.startsWith(w) && /[^\p{L}]/u.test(n.charAt(w.length))));
}

/** A drive name reduced for comparison: case and all whitespace ignored ("Virginia2 2" = "Virginia 2 2"). */
export function driveKey(name: string): string {
  return name.toLowerCase().replace(/\s+/g, "");
}

/** Whether a volume and a Notion "Hard Drive" value name the same drive. */
export function sameDrive(a: string, b: string): boolean {
  const k = driveKey(a);
  return k !== "" && k === driveKey(b);
}

/**
 * How to show a connected drive: the way Notion cards spell it when one does (a volume label may
 * have had to drop a space), otherwise its cleaned-up volume name. The most common spelling wins.
 */
export function preferredDriveName(volume: string, notionNames: string[]): string {
  const counts = new Map<string, number>();
  for (const n of notionNames) {
    if (!sameDrive(volume, n)) continue;
    const shown = displayDriveName(n);
    counts.set(shown, (counts.get(shown) ?? 0) + 1);
  }
  const best = [...counts.entries()].sort((x, y) => y[1] - x[1])[0];
  return best ? best[0] : displayDriveName(volume);
}
