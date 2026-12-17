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

/** Files FDM can show in its viewer. */
export const isLocalReviewable = (path: string) => isPreviewable(path.split(/[\\/]/).pop() ?? path);

/** The folder a local path sits in (macOS or Windows separators). */
export function localDir(path: string): string {
  const i = Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\"));
  return i > 0 ? path.slice(0, i) : path;
}

/** Let the media server read this one file, then open it in the viewer on the Review tab. */
export async function openLocalFile(path: string): Promise<void> {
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
  useLocalReviews.getState().record(path, { size: info.size, modified: info.modified * 1000 });
  usePreview.getState().open(LOCAL_ACCOUNT, target, undefined, "review");
}

/** Ask for a file to review in FDM's own file browser; opens it. False when nothing was picked. */
export async function pickLocalFile(): Promise<boolean> {
  const picked = await pickOpen({
    title: "Review a file",
    subtitle: "Open a render, still or PDF from this computer",
    extensions: REVIEW_EXTENSIONS,
    confirmLabel: "Review",
    purpose: "review",
  });
  const path = picked?.[0];
  if (!path) return false;
  await openLocalFile(path);
  return true;
}

/** What the file browser offers for review: videos, audio, images and PDFs. */
export const REVIEW_EXTENSIONS = ["mov", "mp4", "m4v", "mxf", "avi", "mkv", "webm", "wav", "mp3", "m4a", "aac", "aif", "aiff", "flac", "jpg", "jpeg", "png", "gif", "webp", "heic", "tif", "tiff", "pdf"];
