const FILLER = new Set([
  "wedding", "of", "the", "raw", "footage", "final", "data", "day", "video",
  "film", "films", "and",
]);

/** Significant, de-duplicated lowercase tokens of a project/folder name. */
export function normalizeName(s: string): string[] {
  const cleaned = s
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
}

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

export function safeFolderName(s: string): string {
  const cleaned = s
    .replace(/[/\\:*?"<>|]/g, "-")
    .replace(/ {2,}/g, " ")
    .slice(0, 120)
    .replace(/[. ]+$/, "");
  return cleaned.length > 0 ? cleaned : "Untitled";
}
