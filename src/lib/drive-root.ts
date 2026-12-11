import type { Account } from "./tauri/commands";

/**
 * Can new folders / uploads go into `path`? Not anywhere in a Google Drive account itself: FDM
 * shows it as "Shared with me" (others' folders - Drive files anything made at its top level under
 * My Drive, where this view never sees it). Your own files live in the account's My Drive
 * (mydrive_*), which takes them; so do Shared Drives, linked folders and Dropbox.
 */
export function canWriteHere(account: Pick<Account, "id" | "provider">, _path: string): boolean {
  if (account.provider !== "drive") return true;
  if (account.id.startsWith("teamdrive_") || account.id.startsWith("drivelink_") || account.id.startsWith("mydrive_")) return true;
  // A Google Drive account itself is "Shared with me" in FDM: no uploads or new folders anywhere
  // in it (My Drive is where your own files go).
  return false;
}
