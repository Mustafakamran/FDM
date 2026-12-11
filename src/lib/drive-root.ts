import type { Account } from "./tauri/commands";

/**
 * Can new folders / uploads go into `path`? Not at a Google Drive account's top level: FDM shows
 * it as "Shared with me", which you can't add to - Drive files anything made there under My Drive
 * instead, where this view never sees it again (rclone then 404s on it). Shared Drives and linked
 * folders are rooted for real, so their top level is fine; so is Dropbox's.
 */
export function canWriteHere(account: Pick<Account, "id" | "provider">, path: string): boolean {
  if (account.provider !== "drive") return true;
  if (account.id.startsWith("teamdrive_") || account.id.startsWith("drivelink_") || account.id.startsWith("mydrive_")) return true;
  return path !== "";
}
