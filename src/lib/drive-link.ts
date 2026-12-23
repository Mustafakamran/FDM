import { getOrCreateDriveLink, getOrCreateMyDrive, getOrCreateTeamDriveLink, removeAccount, type DownloadItem } from "./tauri/commands";
import { listFolder } from "./rc/browse";
import { useApp } from "../store/app";
import { useTransfers } from "../store/transfers";
import { useAccountMeta } from "../store/account-meta";
import { useToasts } from "../store/toast";

/**
 * A Google Drive folder-SHORTCUT can't be reached by name-path (its target lives
 * outside the `shared_with_me` namespace and folder names may contain `/`), so we
 * root a linked-folder account (`drivelink_*`, via get_or_create_drive_link) at
 * the target folder id - the same engine as "Add Drive link" - and browse/download
 * that. Reused across the browse pane and search results.
 */

/** Open a folder-shortcut's target as a linked folder and navigate into it. */
export async function openShortcutFolder(baseAccountId: string, label: string, folderId: string): Promise<void> {
  try {
    const acct = await getOrCreateDriveLink(baseAccountId, label, folderId);
    await useApp.getState().loadAccounts(); // surface the linked folder + make the view valid
    useApp.getState().setView({ kind: "browse", accountId: acct.id, section: "all", path: "" });
  } catch (e) {
    useToasts.getState().push(`Couldn’t open “${label}”: ${e instanceof Error ? e.message : String(e)}`, "error");
  }
}

/**
 * Queue a whole folder-shortcut target for download (its linked-folder root). Toasts the outcome and
 * resolves to the error message, or null once queued (callers that track the download use it).
 */
export async function downloadShortcutFolder(baseAccountId: string, label: string, folderId: string, dest: string): Promise<string | null> {
  try {
    const acct = await getOrCreateDriveLink(baseAccountId, label, folderId);
    await useApp.getState().loadAccounts();
    const item: DownloadItem = { path: "", name: label, isDir: true, size: 0, id: "" };
    useTransfers.getState().enqueue(acct.id, [item], dest);
    useToasts.getState().push(`Queued ${label}`, "success");
    return null;
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    useToasts.getState().push(`Couldn’t download “${label}”: ${msg}`, "error");
    return `Couldn't queue the Google Drive folder: ${msg}`;
  }
}

/**
 * Download a Drive folder link through a Shared Link (an id-rooted linked folder on `baseAccountId`'s
 * login). Checks the link actually opens first; a link nobody can open is removed again instead of
 * leaving a dead Shared Link behind. Resolves to an error message, or null once queued.
 */
export async function downloadViaSharedLink(baseAccountId: string, label: string, folderId: string, dest: string): Promise<string | null> {
  let created: string | null = null;
  try {
    const acct = await getOrCreateDriveLink(baseAccountId, label, folderId);
    created = acct.id;
    await useApp.getState().loadAccounts();
    await listFolder(acct, "");
    const item: DownloadItem = { path: "", name: label, isDir: true, size: 0, id: "" };
    useTransfers.getState().enqueue(acct.id, [item], dest);
    return null;
  } catch (e) {
    if (created) {
      await removeAccount(created).catch(() => {});
      await useApp.getState().loadAccounts().catch(() => {});
    }
    return e instanceof Error ? e.message : String(e);
  }
}

/** The drive FDM opens a Google account's My Drive as, made when it isn't there yet. */
export async function myDriveOf(baseAccountId: string, baseName: string): Promise<string> {
  const acct = await getOrCreateMyDrive(baseAccountId);
  useAccountMeta.getState().setLabel(acct.id, `${baseName} · My Drive`);
  await useApp.getState().loadAccounts();
  return acct.id;
}

/**
 * Open a Google Drive account's My Drive (its own files - the account's top level in FDM is
 * "Shared with me"). Named "<account> · My Drive" wherever an account name shows.
 */
export async function openMyDrive(baseAccountId: string, baseName: string): Promise<void> {
  try {
    const id = await myDriveOf(baseAccountId, baseName);
    useApp.getState().setView({ kind: "browse", accountId: id, section: "all", path: "" });
  } catch (e) {
    useToasts.getState().push(e instanceof Error ? e.message : String(e), "error", 6000, { title: "Couldn't open My Drive" });
  }
}

/** Open a Google Shared Drive (Team Drive) as a linked account and browse it. */
export async function openTeamDrive(baseAccountId: string, label: string, teamDriveId: string): Promise<void> {
  try {
    const acct = await getOrCreateTeamDriveLink(baseAccountId, label, teamDriveId);
    await useApp.getState().loadAccounts();
    useApp.getState().setView({ kind: "browse", accountId: acct.id, section: "all", path: "" });
  } catch (e) {
    useToasts.getState().push(`Couldn’t open “${label}”: ${e instanceof Error ? e.message : String(e)}`, "error");
  }
}

/** Queue a whole Shared Drive (Team Drive) for download (its linked root). */
export async function downloadTeamDrive(baseAccountId: string, label: string, teamDriveId: string, dest: string): Promise<void> {
  try {
    const acct = await getOrCreateTeamDriveLink(baseAccountId, label, teamDriveId);
    await useApp.getState().loadAccounts();
    const item: DownloadItem = { path: "", name: label, isDir: true, size: 0, id: "" };
    useTransfers.getState().enqueue(acct.id, [item], dest);
    useToasts.getState().push(`Queued ${label}`, "success");
  } catch (e) {
    useToasts.getState().push(`Couldn’t download “${label}”: ${e instanceof Error ? e.message : String(e)}`, "error");
  }
}
