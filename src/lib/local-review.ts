import { invoke } from "@tauri-apps/api/core";
import { usePreview } from "../store/preview";
import { extOf, isPreviewable } from "./review";
import type { ReviewTarget } from "../store/app";
import { pickOpen } from "../store/file-picker";
import { useLocalReviews } from "../store/local-reviews";

/**
 * Reviewing files on this computer (your own renders): open one and it plays in FDM's viewer with
 * the Review tab - timestamped notes, Mark reviewed, Export PDF - straight from disk, no upload.
 * Notes are kept under this pseudo-account with the file's full path, so they're there next time.
 */
export const LOCAL_ACCOUNT = "local";

/** The videos that can be opened for review. */
export const REVIEW_EXTENSIONS = ["mov", "mp4", "m4v", "mxf", "avi", "mkv", "webm", "mts", "m2ts", "mpg", "mpeg", "wmv"];

/** Reviews are for videos only. */
/** FDM's viewer shows it: videos, music, pictures, PDFs, documents, and what's inside archives. */
export const opensInFdm = (path: string) => isPreviewable(path.split(/[\\/]/).pop() ?? path);

export const isLocalReviewable = (path: string) => REVIEW_EXTENSIONS.includes(extOf(path));

/** The folder a local path sits in (macOS or Windows separators). */
export function localDir(path: string): string {
  const i = Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\"));
  return i > 0 ? path.slice(0, i) : path;
}

/** Let the media server read this one file, then open it in the viewer on the Review tab (or just play it). */
export async function openLocalFile(path: string, opts: { justPlay?: boolean } = {}): Promise<void> {
  const info = await invoke<{ size: number; modified: number }>("allow_local_media", { path });
  const name = path.split(/[\\/]/).pop() || path;
  const target: ReviewTarget = {
    path,
    name,
    fileId: "",
    size: info.size,
    ext: extOf(name),
    modTime: info.modified ? new Date(info.modified * 1000).toISOString() : undefined,
  };
  if (opts.justPlay) {
    usePreview.getState().open(LOCAL_ACCOUNT, target);
    return;
  }
  useLocalReviews.getState().record(path, { size: info.size, modified: info.modified * 1000 });
  usePreview.getState().open(LOCAL_ACCOUNT, target, undefined, "review");
}

/** Ask for a file to review in FDM's own file browser; opens it. False when nothing was picked. */
export async function pickLocalFile(): Promise<boolean> {
  const picked = await pickOpen({
    title: "Review a video",
    subtitle: "Open a render from this computer",
    extensions: REVIEW_EXTENSIONS,
    confirmLabel: "Review",
    purpose: "review",
  });
  const path = picked?.[0];
  if (!path) return false;
  await openLocalFile(path);
  return true;
}
