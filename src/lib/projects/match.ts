import { memoText } from "../memo";

const FILLER = new Set([
  "wedding", "of", "the", "raw", "footage", "final", "data", "day", "video",
  "film", "films", "and",
]);

/** Significant, de-duplicated lowercase tokens of a project/folder name. */
export const normalizeName = memoText((s: string): string[] => {
  // NFD + drop combining marks: an NFD folder name ("José") matches its NFC Notion name ("José").
  const cleaned = s
    .normalize("NFC")
    .normalize("NFD")
    .replace(/\p{M}+/gu, "")
    .toLowerCase()
    .replace(/[&+]/g, " and ")
    .replace(/\([^)]*\)|\[[^\]]*\]|\{[^}]*\}/g, " ")
    .replace(/[0-9]+/g, " ");
  const out: string[] = [];
  for (const t of cleaned.split(/[^\p{L}]+/u)) {
    if (t.length < 2 || FILLER.has(t) || out.includes(t)) continue;
    out.push(t);
  }
  return out;
});

export function matchStrength(
  notionName: string,
  folderName: string,
): "strong" | "partial" | "none" {
  const n = normalizeName(notionName);
  const f = new Set(normalizeName(folderName));
  const shared = n.filter((t) => f.has(t)).length;
  if (shared === 0) return "none";
  if (n.length >= 2 && shared === n.length) return "strong";
  return "partial";
}

const RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;

/** A folder name that is valid and identical on macOS and Windows. */
export function safeFolderName(s: string): string {
  let cleaned = s
    .normalize("NFC")
    .replace(/\p{Cc}/gu, "")
    .replace(/[/\\:*?"<>|]/g, "-")
    .replace(/ {2,}/g, " ")
    .replace(/^ +/, "");
  // Truncate by code point so a surrogate pair is never split.
  const chars = Array.from(cleaned);
  if (chars.length > 120) cleaned = chars.slice(0, 120).join("");
  cleaned = cleaned.replace(/[. ]+$/, "");
  if (cleaned.length === 0) return "Untitled";
  // Windows reserves CON, PRN, AUX, NUL, COM1-9, LPT1-9, with or without an extension.
  const dot = cleaned.indexOf(".");
  const base = dot === -1 ? cleaned : cleaned.slice(0, dot);
  if (RESERVED.test(base)) cleaned = `${base}_${cleaned.slice(base.length)}`;
  return cleaned;
}

/** Same client folder: `folderClient` equals `safeFolderName(client)` (trim, case-insensitive, NFC). A blank client never matches. */
export function sameClientFolder(folderClient: string, client: string): boolean {
  if (!client.trim()) return false;
  const n = (x: string) => x.normalize("NFC").trim().toLowerCase();
  return n(folderClient) === n(safeFolderName(client));
}
