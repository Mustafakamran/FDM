import { invoke } from "@tauri-apps/api/core";
import { fileNameOf, useLocalReviews, type LocalReviewFile } from "../store/local-reviews";
import { useReview, type FileReview, type ReviewComment, type ReviewStatus } from "../store/review";

/** Where a reviewed file stands: still there, gone from its folder, or on a drive that isn't plugged in. */
export type Footage =
  | { state: "ok"; size: number; modified: number }
  | { state: "missing" }
  | { state: "offline"; drive: string };

export interface LibraryRow {
  path: string;
  name: string;
  size?: number;
  /** Last opened or commented on (ms). */
  at: number;
  status: ReviewStatus;
  comments: ReviewComment[];
}

const LOCAL = "local|";

/** Every local file that was opened or has notes, most recent first. */
export function libraryRows(files: Record<string, LocalReviewFile>, byFile: Record<string, FileReview>): LibraryRow[] {
  const paths = new Set(Object.keys(files));
  for (const [key, r] of Object.entries(byFile)) {
    if (key.startsWith(LOCAL) && (r.comments.length > 0 || r.status === "reviewed")) paths.add(key.slice(LOCAL.length));
  }
  return [...paths]
    .map((path) => {
      const r = byFile[LOCAL + path];
      const comments = r?.comments ?? [];
      return {
        path,
        name: fileNameOf(path),
        size: files[path]?.size,
        at: comments.reduce((m, c) => Math.max(m, c.createdAt || 0), files[path]?.openedAt ?? 0),
        status: r?.status ?? "in_progress",
        comments,
      };
    })
    .sort((a, b) => b.at - a.at);
}

/** The external drive (macOS) or drive letter (Windows) a path is on; null for the Mac's own disk. */
export function volumeOf(path: string): string | null {
  const mac = /^\/Volumes\/([^/]+)/.exec(path);
  if (mac) return mac[1];
  const win = /^([a-z]):/i.exec(path);
  return win ? `${win[1].toUpperCase()}:` : null;
}

const cut = (path: string) => Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\"));
/** The folder to list ("C:\" keeps its slash, "/" stays itself). */
const dirOf = (path: string) => {
  const i = cut(path);
  const dir = path.slice(0, i);
  return dir === "" ? "/" : /^[a-z]:$/i.test(dir) ? `${dir}\\` : dir;
};
// Disks store accents and capitals differently from what was typed or dropped.
const same = (name: string) => name.normalize("NFC").toLowerCase();

interface Listing {
  entries: { name: string; is_dir: boolean; size: number; modified: number }[];
}

/** Look for each file where it was last seen - one folder listing per folder. */
export async function checkLocalFiles(paths: string[]): Promise<Record<string, Footage>> {
  const out: Record<string, Footage> = {};
  if (!paths.length) return out;
  const volumes = await invoke<{ volumes: { path: string }[] }>("local_places")
    .then((p) => new Set(p.volumes.map((v) => volumeOf(v.path))))
    .catch(() => null);
  const byDir = new Map<string, string[]>();
  for (const path of paths) {
    const drive = volumeOf(path);
    if (drive && volumes && !volumes.has(drive)) out[path] = { state: "offline", drive };
    else byDir.set(dirOf(path), [...(byDir.get(dirOf(path)) ?? []), path]);
  }
  await Promise.all(
    [...byDir].map(async ([dir, list]) => {
      const files = await invoke<Listing>("local_list", { path: dir, showHidden: true })
        .then((l) => new Map(l.entries.filter((e) => !e.is_dir).map((e) => [same(e.name), e])))
        .catch(() => null);
      for (const path of list) {
        if (files) {
          const e = files.get(same(fileNameOf(path)));
          out[path] = e ? { state: "ok", size: e.size, modified: e.modified } : { state: "missing" };
        } else {
          // The folder is gone, or may not be listed: ask for the file itself.
          out[path] = await invoke<{ size: number; modified: number }>("allow_local_media", { path })
            .then((i): Footage => ({ state: "ok", size: i.size, modified: i.modified * 1000 }))
            .catch((): Footage => ({ state: "missing" }));
        }
      }
    }),
  );
  return out;
}

/**
 * `from` turned up at `to`: where would `other`, missing from the same place, be now? The part of
 * the path both ends share is the bit that didn't move. Null when `other` wasn't in that place.
 */
export function movedPath(from: string, to: string, other: string): string | null {
  const a = from.split(/[\\/]/);
  const b = to.split(/[\\/]/);
  let sameName = true;
  do {
    sameName = a.pop() === b.pop();
  } while (sameName && a.length > 1 && b.length > 1 && a[a.length - 1] === b[b.length - 1]);
  const o = other.split(/[\\/]/);
  if (o.length <= a.length || a.some((part, i) => part !== o[i])) return null;
  return [...b, ...o.slice(a.length)].join(to.includes("\\") ? "\\" : "/");
}

/**
 * Point a missing file at the one the user found, taking its notes along. Others in `missing` that
 * moved the same way follow if a file with the same name and size is there. Returns the new paths.
 */
export async function relinkLocalFile(from: string, to: string, missing: string[]): Promise<string[]> {
  const library = useLocalReviews.getState().files;
  const moves = new Map([[from, to]]);
  // Nobody follows onto a file that already has its own entry - that would mix two files' notes.
  const taken = new Set([to, ...libraryRows(library, useReview.getState().byFile).map((r) => r.path)]);
  for (const other of missing) {
    const guess = other === from ? null : movedPath(from, to, other);
    if (!guess || taken.has(guess)) continue;
    taken.add(guess);
    moves.set(other, guess);
  }
  const found = await checkLocalFiles([...moves.values()]);
  const done: string[] = [];
  for (const [old, next] of moves) {
    const f = found[next];
    const size = library[old]?.size;
    if (f?.state !== "ok") {
      if (old === from) throw new Error("that file isn't there any more");
      continue;
    }
    if (old !== from && size && size !== f.size) continue;
    if (old !== next) {
      if (!useReview.getState().moveFile("local", old, next)) throw new Error("storage is full, so the notes couldn't be saved");
      useLocalReviews.getState().move(old, next, { size: f.size, modified: f.modified });
    }
    done.push(next);
  }
  return done;
}

/** The closest folder to `path` that still exists, to start looking from (undefined = none worth it). */
export async function nearestFolder(path: string): Promise<string | undefined> {
  let dir = dirOf(path);
  for (let i = 0; i < 12; i++) {
    if (dir === "/" || /^\/(Volumes|Users)$/.test(dir)) return undefined;
    try {
      await invoke("local_list", { path: dir, showHidden: false });
      return dir;
    } catch {
      const up = dirOf(dir.replace(/[\\/]$/, ""));
      if (up === dir) return undefined;
      dir = up;
    }
  }
  return undefined;
}
