export type LinkKind =
  | "dropbox"
  | "drive"
  | "wetransfer"
  | "mega"
  | "frameio"
  | "filemail"
  | "other";

const HOSTS: Array<[LinkKind, string[]]> = [
  ["dropbox", ["dropbox.com", "db.tt"]],
  ["drive", ["drive.google.com", "docs.google.com"]],
  ["wetransfer", ["wetransfer.com", "we.tl"]],
  ["mega", ["mega.nz", "mega.io"]],
  ["frameio", ["frame.io", "f.io"]],
  ["filemail", ["filemail.com"]],
];

function parse(url: string): URL | null {
  try {
    return new URL(url.trim());
  } catch {
    return null;
  }
}

export function classifyLink(url: string): LinkKind {
  const u = parse(url);
  if (!u) return "other";
  const host = u.hostname.toLowerCase();
  for (const [kind, domains] of HOSTS) {
    if (domains.some((d) => host === d || host.endsWith("." + d))) return kind;
  }
  return "other";
}

/** Folder id of a Google Drive folder link; null for file links / non-Drive URLs. */
export function driveFolderId(url: string): string | null {
  const u = parse(url);
  if (!u || classifyLink(url) !== "drive") return null;
  if (/\/file\/d\//.test(u.pathname)) return null;
  const m = u.pathname.match(/\/folders\/([A-Za-z0-9_-]+)/);
  if (m) return m[1];
  const id = u.searchParams.get("id");
  return id && /^[A-Za-z0-9_-]+$/.test(id) ? id : null;
}
