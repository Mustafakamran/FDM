import { invoke } from "@tauri-apps/api/core";

/** Files on a connected external drive (src-tauri/src/fileops.rs). Errors arrive as a sentence to show. */
export const fileRename = (path: string, name: string) => invoke<string>("file_rename", { path, name });
export const fileNewFolder = (parent: string, name: string) => invoke<string>("file_new_folder", { parent, name });
export const fileDuplicate = (path: string) => invoke<string>("file_duplicate", { path });
export const fileCompress = (path: string) => invoke<string>("file_compress", { path });
/** To the Trash / Recycle Bin. What worked is in `done` even when something else failed. */
export const fileTrash = (paths: string[]) => invoke<{ done: string[]; error: string | null }>("file_trash", { paths });
export const fileOpen = (path: string, app?: string) => invoke<void>("file_open", { path, app: app ?? null });
export const fileQuickLook = (path: string) => invoke<void>("file_quick_look", { path });
export const fileApps = (path: string) => invoke<Array<{ name: string; path: string }>>("file_apps", { path });
export const fileCopy = (paths: string[]) => invoke<void>("file_copy", { paths });
/** macOS's Share menu, at a point in the window. */
export const fileShare = (paths: string[], x: number, y: number) => invoke<void>("file_share", { paths, x, y });
/** Where files can be shared to on this Mac, as macOS lists them. */
export interface ShareTarget { name: string; icon: string | null }
export const fileShareTargets = (paths: string[]) => invoke<ShareTarget[]>("file_share_targets", { paths });
/** That app takes over from there. */
export const fileShareTo = (paths: string[], target: string) => invoke<void>("file_share_to", { paths, target });
