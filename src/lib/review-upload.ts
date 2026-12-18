import { isVideo } from "./review";
import type { ReviewTarget } from "../store/app";

/**
 * The render you just uploaded, as something to review in FDM: its path in the cloud. Dropbox
 * plays by path; Google Drive needs the new file's id, which an upload doesn't report, so it isn't
 * offered there yet.
 */
export function uploadReviewTarget(accountId: string, dest: string, name: string, size: number): ReviewTarget | null {
  if (!accountId.startsWith("dropbox_") || !isVideo(name)) return null;
  const dir = dest.replace(/^\/+|\/+$/g, "");
  return { path: dir ? `${dir}/${name}` : name, name, fileId: "", size, ext: (name.split(".").pop() ?? "").toLowerCase() };
}
