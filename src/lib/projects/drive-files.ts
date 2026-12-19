import type { ClassifiedFolder, FolderClasses } from "./pipeline";

/** What a project folder on a drive is to the studio. Also the parts of the drive's storage bar. */
export type DriveKind = "use" | "safe" | "check" | "none" | "other";

export const KIND_LABEL: Record<DriveKind, string> = {
  use: "Still in use",
  safe: "Safe to delete",
  check: "Needs your check",
  none: "Not in Notion",
  other: "Other files",
};
export const KIND_COLOR: Record<DriveKind, string> = {
  use: "#4f8ef7",
  safe: "var(--ok)",
  check: "var(--warn)",
  none: "#8b7cf6",
  other: "color-mix(in srgb, var(--ink) 32%, var(--well))",
};
/** Bar and legend order. */
export const KINDS: DriveKind[] = ["use", "safe", "check", "none", "other"];

export interface FolderStatus {
  kind: DriveKind;
  text: string;
  /** The cards it belongs to, for the details panel. */
  cards: Array<{ id: string; name: string; progress: string }>;
  /** A client's folder: it sums up the projects in it. */
  client?: true;
}

/** Path without a trailing separator, so "D:\" and "D:" are one place. */
export const clean = (p: string) => p.replace(/[\\/]+$/, "");
const sepOf = (p: string) => (p.includes("\\") ? "\\" : "/");
export const parentOf = (p: string) => clean(p).replace(/[\\/][^\\/]*$/, "");

/** The folders from the drive down to `path`: name and where each leads. */
export function crumbs(root: string, path: string, driveName: string): Array<{ name: string; path: string }> {
  const out = [{ name: driveName, path: root }];
  const rest = clean(path).slice(clean(root).length).split(/[\\/]/).filter(Boolean);
  let at = clean(root);
  for (const name of rest) {
    at = `${at}${sepOf(root)}${name}`;
    out.push({ name, path: at });
  }
  return out;
}

const sentence = (s: string) => (s ? s[0].toUpperCase() + s.slice(1) : s);

/** Every project folder's status, and one for each client folder that sums up what's inside. Pure. */
export function folderStatuses(cls: FolderClasses): Map<string, FolderStatus> {
  const out = new Map<string, FolderStatus>();
  const cards = (i: ClassifiedFolder) => i.group.cards.map((c) => ({ id: c.id, name: c.name, progress: sentence(c.progress.trim()) }));
  const put = (list: ClassifiedFolder[], kind: DriveKind, text: (i: ClassifiedFolder) => string) => {
    for (const i of list) out.set(clean(i.folder.path), { kind, text: text(i), cards: cards(i) });
  };
  put(cls.other, "use", (i) => sentence(i.project.progress.trim()) || "No status");
  put(cls.safe, "safe", () => "Success");
  put(cls.confirm, "check", () => "Maybe a match");
  for (const u of cls.unknown) out.set(clean(u.folder.path), { kind: "none", text: "Not in Notion", cards: [] });

  const inside = new Map<string, DriveKind[]>();
  for (const [path, s] of out) inside.set(parentOf(path), [...(inside.get(parentOf(path)) ?? []), s.kind]);
  for (const [client, kinds] of inside) {
    const mine = kinds.filter((k) => k !== "none").length;
    // The one that matters most for clearing up: anything still in use keeps the client's folder.
    const kind = (["use", "check", "safe", "none"] as const).find((k) => kinds.includes(k))!;
    out.set(client, { kind, text: mine ? `${mine} project${mine === 1 ? "" : "s"}` : "Not in Notion", cards: [], client: true });
  }
  return out;
}

/** The project folders of each kind (client folders left out). */
export function pathsOfKind(cls: FolderClasses): Record<Exclude<DriveKind, "other">, string[]> {
  const p = (l: Array<{ folder: { path: string } }>) => l.map((i) => i.folder.path);
  return { use: p(cls.other), safe: p(cls.safe), check: p(cls.confirm), none: p(cls.unknown) };
}
