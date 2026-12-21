import { invoke } from "@tauri-apps/api/core";
import type { RcItem } from "../rc/browse";

/** camelCase mirror of the Rust `NotionProject` (src-tauri/src/notion.rs). */
export interface NotionProject {
  id: string;
  name: string;
  client: string;
  rawLinks: string[];
  briefLinks: string[];
  accountManagerIds: string[];
  accountManagerNames: string[];
  assigneeIds: string[];
  /** These three: optional so older caches still load. */
  assigneeNames?: string[];
  startDate?: string | null;
  approvedDate?: string | null;
  progress: string;
  hardDrives: string[];
  sizeGb: number | null;
  date: string | null;
  url: string;
  /** Page last_edited_time / created_time (ISO). Always sent by Rust; optional so older caches still load. */
  lastEdited?: string;
  created?: string;
}

/** A link from a comment, with who posted it, when, and what else they wrote. */
export interface CommentLink { url: string; authorId: string; author?: string; at?: string; note?: string; /** Posted through FDM: `author` is the name given there, and there is no id. */ fdm?: boolean }
/** A file behind a Dropbox or Google Drive link, playable as `accountId` + `path` / `fileId`. */
export interface LinkFile { accountId: string; path: string; name: string; fileId: string; size: number; modified: string }
/** What's behind a link: its files newest first, and its folder in one of the user's accounts (Dropbox by path, Drive by id). */
export interface LinkContents { name: string; folder: { accountId: string; path: string; folderId: string } | null; files: LinkFile[] }
/** Read-only: nothing is added to an account or shared. */
export const reviewLinkFiles = (url: string) => invoke<LinkContents>("review_link_files", { url });

/** Text as Notion styles it. */
export interface TextRun { text: string; href?: string; bold?: true; italic?: true; strike?: true; underline?: true; code?: true; mention?: true; /** Who a mention tags. */ user?: string }
export interface CardProp { name: string; kind: string; value: unknown }
export interface CardBlock { kind: string; depth: number; text: TextRun[] | null; checked?: boolean; url?: string }
export interface CardComment { id: string; author: string; at: string; text: TextRun[] | null; files: { name: string; url: string; image: boolean }[]; /** Its discussion: an answer has the same one as what it answers. */ thread?: string; /** Posted through FDM, so FDM may change or delete it. */ fdm?: boolean }
/** A whole card: every property, the page's text, and its comments (oldest first). */
export interface NotionCard { title: string; props: CardProp[]; blocks: CardBlock[]; comments: CardComment[] }
export const notionCard = (pageId: string) => invoke<NotionCard>("notion_card", { pageId });
/** Post a comment on a card, signed with the user's name. Answers with the comment as Notion has it. */
export const notionPostComment = (pageId: string, parts: CommentPart[], author: string | null, picture: { name: string; base64: string } | null = null) =>
  invoke<CardComment>("notion_post_comment", { pageId, parts, author, picture });
/** Change or delete a comment FDM posted (Notion refuses anybody else's). */
export const notionEditComment = (commentId: string, parts: CommentPart[]) => invoke<CardComment>("notion_edit_comment", { commentId, parts });
export const notionDeleteComment = (commentId: string) => invoke<void>("notion_delete_comment", { commentId });
/** A picture on a card as a data URL. Only Notion's own file storage is read. */
export const notionImage = (url: string) => invoke<string>("notion_image", { url });

export type WriteOutcome = { outcome: "Updated" } | { outcome: "Skipped"; current: string };

/** Pull the 32-hex Notion id out of a database URL / slug / dashed UUID. */
export function parseNotionId(input: string): string | null {
  const flat = input.trim().replace(/[?#].*$/, "").replace(/-/g, "");
  const m = flat.match(/[0-9a-fA-F]{32}(?![0-9a-fA-F])/);
  return m ? m[0].toLowerCase() : null;
}

/** "active" (default) hides Lost/Transfered/Archived/delivered/success; "success" lists only the success ones; "hidden" lists Lost/Transfered/Archived/delivered. */
export type ProjectScope = "active" | "success" | "hidden";
/** Payload of the `notion-list-progress` event while a list call runs. */
export interface NotionListProgress { pages: number; clientsDone: number; clientsTotal: number }
export const notionListProjects = (dbId: string, scope?: ProjectScope) =>
  invoke<NotionProject[]>("notion_list_projects", { databaseId: dbId, scope: scope ?? null });
/** Every card edited at or after `since` (ISO), any status: the delta sync. */
export const notionListChanged = (dbId: string, since: string) =>
  invoke<NotionProject[]>("notion_list_changed", { databaseId: dbId, since });
/** Every card (any status) whose name contains all of `words`, read live: a couple's film, teaser, reels… */
export const notionFindCoupleCards = (dbId: string, words: string[]) =>
  invoke<NotionProject[]>("notion_find_couple_cards", { databaseId: dbId, words });
/** Every link in a card's comments, oldest first. */
export const notionCommentLinks = (pageId: string) => invoke<CommentLink[]>("notion_comment_links", { pageId });
export const notionAddComment = (pageId: string, text: string) => invoke<void>("notion_add_comment", { pageId, text });
export const notionSetProgress = (pageId: string, from: string, to: string) => invoke<WriteOutcome>("notion_set_progress", { pageId, from, to });
/** Read-only: one page's current `progress`, re-read fresh (used right before every drive delete). */
export const notionGetProgress = (pageId: string) => invoke<string>("notion_get_progress", { pageId });
export interface Person { id: string; name: string }
export interface ReviewCard { progress: string; editors: Person[]; accountManagers: Person[]; people: Person[]; statuses: StatusOption[] }
/** A choice of the card's `progress`, with Notion's colour name and group. */
export interface StatusOption { name: string; color: string; group: string }
/** A piece of a Notion comment: text, or someone to tag. */
export type CommentPart = { text: string; /** The words are a link to this. */ link?: string } | { user: string };
export interface ReviewCommentBody { parts: CommentPart[]; pdfBase64: string | null; pdfName: string | null; author?: string | null }
/** The card's progress, editor, account manager and who can be tagged, read fresh. */
export const notionReviewCard = (pageId: string) => invoke<ReviewCard>("notion_review_card", { pageId });
/** Post the comment (null = it's already there), then move progress from -> to. */
export const notionSendReview = (pageId: string, comment: ReviewCommentBody | null, from: string, to: string) =>
  invoke<{ commented: boolean; progressError: string | null }>("notion_send_review", { pageId, comment, from, to });
export const notionTest = (dbId: string) => invoke<number>("notion_test", { databaseId: dbId });

// ---- External drives, copy + verify (src-tauri/src/extdrives.rs) ----

/** Bytes. */
export interface ExtDrive { name: string; path: string; total: number; free: number }
export type DirCompare =
  | { kind: "Missing"; srcBytes: number }
  | { kind: "Identical" }
  | { kind: "Subset"; missingBytes: number }
  | { kind: "Different"; conflicts: string[] };
export interface VerifyReport {
  ok: boolean;
  missing: string[];
  sizeMismatch: string[];
  /** Source entries that were not copied (symlinks). */
  skipped: string[];
  error: string | null;
}
export interface DriveProjectFolder { client: string; couple: string; path: string }
/** Payload of the `project-copy-progress` event. */
export interface ProjectCopyProgress { jobId: string; bytes: number; total: number; file: string }

export const listExternalDrives = () => invoke<ExtDrive[]>("list_external_drives");
export const compareProject = (src: string, dst: string) => invoke<DirCompare>("compare_project", { src, dst });
export const copyProject = (jobId: string, src: string, dst: string) => invoke<VerifyReport>("copy_project", { jobId, src, dst });
export const driveProjectFolders = (drivePath: string) => invoke<DriveProjectFolder[]>("drive_project_folders", { drivePath });
/** Fail-closed: `allowedRoot` must be the staging dir (local delete) or the drive's own path (drive delete). */
export const deleteDirPermanently = (path: string, allowedRoot: string) => invoke<void>("delete_dir_permanently", { path, allowedRoot });

// ---- Cloud copy detection (src-tauri/src/cloudcopy.rs) ----

export interface DropboxLinkMeta { name: string; id?: string | null; sharedFolderId?: string | null; isFolder: boolean }
export interface SavedCopy { accountId: string; path: string }
export interface DriveReader { accountId: string; name: string }

export const dropboxLinkMeta = (url: string) => invoke<DropboxLinkMeta>("dropbox_link_meta", { url });
/** Name-candidate paths that already existed per account before the browser opened. */
export interface SavedSnapshot { accounts: string[]; existing: SavedCopy[] }
/**
 * The link's own file id / shared folder id are always trusted. A name-candidate hit only counts with a
 * `snapshot`, and only for a path that wasn't in it. Without a snapshot only id matches are returned.
 */
export const dropboxFindSaved = (name: string, sharedFolderId?: string | null, fileId?: string | null, snapshot?: SavedSnapshot | null) =>
  invoke<SavedCopy | null>("dropbox_find_saved", { name, sharedFolderId: sharedFolderId ?? null, fileId: fileId ?? null, snapshot: snapshot ?? null });
export const dropboxSavedSnapshot = (name: string) => invoke<SavedSnapshot>("dropbox_saved_snapshot", { name });
export const driveFindReader = (folderId: string) => invoke<DriveReader | null>("drive_find_reader", { folderId });

/** Recursive size of a local/drive folder (src-tauri/src/localfs.rs). */
export interface FolderSize { bytes: number; files: number; folders: number }
export const localFolderSize = (path: string) => invoke<FolderSize>("local_folder_size", { path });

/** A copy of somebody's Dropbox link into one of the user's accounts (src-tauri/src/linkcopy.rs). */
export interface LinkCopy {
  id: number;
  url: string;
  accountId: string;
  name: string;
  path: string;
  files: number;
  bytes: number;
  doneFiles: number;
  doneBytes: number;
  /** Bytes that had to pass through this computer. */
  hereBytes: number;
  now: string;
  state: "running" | "done" | "failed" | "stopped";
  error: string | null;
}
export const linkCopyPlan = (url: string) => invoke<{ name: string; files: number; bytes: number }>("link_copy_plan", { url });
/** `folder`: where in the account, "" for its top level. */
export const linkCopyStart = (url: string, accountId: string, folder: string) => invoke<LinkCopy>("link_copy_start", { url, accountId, folder });
/** A Dropbox link's name and first folder, quickly; `accountId` browses the rest (dropboxLinkList). */
export interface LinkTop { name: string; isFile: boolean; accountId: string; items: RcItem[] }
export const linkOpen = (url: string) => invoke<LinkTop>("link_open", { url });
/** Where a Dropbox link's folder is in the user's own accounts, or null. */
export const linkOwn = (url: string) => invoke<LinkContents["folder"]>("link_own", { url });
export const linkCopyList = () => invoke<LinkCopy[]>("link_copy_list");
export const linkCopyStop = (id: number) => invoke<void>("link_copy_stop", { id });
