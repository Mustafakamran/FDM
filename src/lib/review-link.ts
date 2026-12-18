import { shareInfo } from "./tauri/commands";
import type { ReviewTarget } from "../store/app";

const isDropbox = (id: string) => id.startsWith("dropbox_");
const isDrive = (id: string) => /^(drive|mydrive|teamdrive|drivelink)_/.test(id);

/**
 * The file's own address in the cloud, which opens for anyone who already has access. Nothing is
 * shared to get it.
 */
export function fallbackFileLink(accountId: string, t: ReviewTarget): string | null {
  if (isDropbox(accountId)) {
    const parts = t.path.replace(/^\/+/, "").split("/");
    const name = parts.pop() ?? "";
    const dir = parts.map(encodeURIComponent).join("/");
    return `https://www.dropbox.com/home${dir ? `/${dir}` : ""}?preview=${encodeURIComponent(name)}`;
  }
  if (isDrive(accountId) && t.fileId) return `https://drive.google.com/file/d/${t.fileId}/view`;
  return null;
}

/**
 * A link to the reviewed file for the Notion comment: the link it was opened from, else the share link it already has, else its
 * address in the cloud. Never creates a link or changes who can see the file (client files stay
 * private). Null for a file on this computer.
 */
export async function reviewFileLink(accountId: string, t: ReviewTarget): Promise<string | null> {
  if (accountId === "local") return null;
  // Opened from a link on the card: that link is what the team already uses.
  if (t.link) return t.link;
  try {
    const info = await shareInfo(accountId, { path: t.path, id: t.fileId ?? "", isDir: false });
    if (info.link.url) return info.link.url;
  } catch {
    // Offline or no permission to look: the plain address still works for the team.
  }
  return fallbackFileLink(accountId, t);
}
