import { reviewLinkFiles, type LinkFile, type NotionProject } from "../tauri/projects";
import { isVideo } from "../review";
import { fileKey, useReview } from "../../store/review";
import { usePreview } from "../../store/preview";
import type { ReviewTarget } from "../../store/app";

/** What was behind a link, kept a little while: the panel, the table and the board all ask. */
const TTL_MS = 2 * 60_000;
const cache = new Map<string, { at: number; files: Promise<LinkFile[]> }>();

/** The videos behind an editor's link, newest first. */
export function linkVideos(url: string, fresh = false): Promise<LinkFile[]> {
  const hit = cache.get(url);
  if (hit && !fresh && Date.now() - hit.at < TTL_MS) return hit.files;
  const files = reviewLinkFiles(url).then((all) => (all ?? []).filter((f) => isVideo(f.name)));
  cache.set(url, { at: Date.now(), files });
  files.catch(() => cache.delete(url));
  return files;
}

const target = (f: LinkFile, link: string): ReviewTarget => ({
  path: f.path, name: f.name, fileId: f.fileId, size: f.size, ext: (f.name.split(".").pop() ?? "").toLowerCase(), modTime: f.modified || undefined, link,
});

/** Open one of a link's videos to review it, already linked to its project; the others are a step away. */
export function openLinkVideo(p: NotionProject, link: string, files: LinkFile[], f: LinkFile): void {
  const { byFile, patchFile } = useReview.getState();
  if (!byFile[fileKey(f.accountId, f.path)]?.project) patchFile(f.accountId, f.path, { project: { id: p.id, name: p.name, client: p.client, url: p.url } });
  const list = files.filter((x) => x.accountId === f.accountId).map((x) => target(x, link));
  usePreview.getState().open(f.accountId, target(f, link), list, "review");
}

export const NO_VIDEO = "There's no video in that link yet. The editor may still be uploading.";

/** Find the newest video behind a link and open it. Rejects with why it can't. */
export async function reviewLink(p: NotionProject, link: string): Promise<void> {
  const files = await linkVideos(link);
  if (!files.length) {
    cache.delete(link);
    throw new Error(NO_VIDEO);
  }
  openLinkVideo(p, link, files, files[0]);
}
