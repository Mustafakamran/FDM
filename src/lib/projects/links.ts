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

/** Query parameters that don't change what a link points at (sharing / tracking / view flags). */
// `st` and `e` are new every time a Dropbox link is copied.
const NOISE = /^(st|e|usp|dl|raw|utm_.*|fbclid|gclid|si|feature)$/i;

/** One key per thing a link points at: a Drive folder by its id, anything else by its URL minus noise. */
export function linkKey(url: string): string {
  const id = driveFolderId(url);
  if (id) return `drive:${id}`;
  const u = parse(url);
  if (!u) return url.trim();
  const params = [...u.searchParams.entries()].filter(([k]) => !NOISE.test(k)).sort(([a], [b]) => a.localeCompare(b));
  const q = params.map(([k, v]) => `${k}=${v}`).join("&");
  return `${u.hostname.toLowerCase().replace(/^www\./, "")}${u.pathname.replace(/\/+$/, "")}${q ? `?${q}` : ""}`;
}

/** The links with duplicates removed (the same folder or video written differently); first one wins. */
export function dedupeLinks(urls: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of urls) {
    const url = raw.trim();
    if (!url) continue;
    const k = linkKey(url);
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(url);
  }
  return out;
}
