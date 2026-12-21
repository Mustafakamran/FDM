import { create } from "zustand";
import { reviewLinkFiles, type LinkContents, type LinkFile, type NotionProject } from "../tauri/projects";
import { isAudio, isVideo } from "../review";
import { projectApp } from "../file-types";
import { loadJson, saveJson } from "../persisted";
import { openShortcutFolder } from "../drive-link";
import { classifyLink, driveFolderId, linkKey } from "./links";
import type { RenderLink } from "./renders";
import { fileKey, useReview } from "../../store/review";
import { usePreview } from "../../store/preview";
import { useProjects } from "../../store/projects";
import { useApp, type ReviewTarget } from "../../store/app";

/** What a link turned out to hold. Editors post renders, but also their project files and song ideas. */
export type LinkKind = "video" | "project" | "music" | "other" | "empty";

export function kindOfFiles(files: Pick<LinkFile, "name">[]): LinkKind {
  if (files.some((f) => isVideo(f.name))) return "video";
  if (files.some((f) => projectApp(f.name))) return "project";
  if (!files.length) return "empty";
  return files.every((f) => isAudio(f.name)) ? "music" : "other";
}

const KINDS_KEY = "projects_link_kinds_v1";
const KINDS_MAX = 2000;
/** What each link held when FDM last looked, so the table knows which link is the render without asking again. */
export const useLinkKinds = create<{ byLink: Record<string, LinkKind>; learn: (url: string, kind: LinkKind) => void }>((set, get) => ({
  byLink: loadJson<Record<string, LinkKind>>(KINDS_KEY, {}),
  learn: (url, kind) => {
    const k = linkKey(url);
    if (get().byLink[k] === kind) return;
    const all = Object.entries(get().byLink).filter(([x]) => x !== k);
    // An empty folder is probably still uploading: never remembered.
    const byLink = Object.fromEntries([...all.slice(-KINDS_MAX), ...(kind === "empty" ? [] : [[k, kind] as const])]);
    saveJson(KINDS_KEY, byLink);
    set({ byLink });
  },
}));

/** The links that hold a render, or haven't been looked into yet. Pure. */
export const maybeRenders = (links: RenderLink[], kinds: Record<string, LinkKind>) => links.filter((l) => (kinds[linkKey(l.url)] ?? "video") === "video");

/** What was behind a link, kept a little while: the panel, the table and the board all ask. */
const TTL_MS = 2 * 60_000;
const cache = new Map<string, { at: number; contents: Promise<LinkContents> }>();

export function linkContents(url: string, fresh = false): Promise<LinkContents> {
  const key = linkKey(url);
  const hit = cache.get(key);
  if (hit && !fresh && Date.now() - hit.at < TTL_MS) return hit.contents;
  const contents = reviewLinkFiles(url).then((c) => {
    useLinkKinds.getState().learn(url, kindOfFiles(c.files));
    return c;
  });
  cache.set(key, { at: Date.now(), contents });
  contents.catch(() => cache.delete(key));
  return contents;
}
/** Ask again next time: the link's folder was copied into an account. */
export const forgetLink = (url: string) => void cache.delete(linkKey(url));
export const videosOf = (c: LinkContents) => c.files.filter((f) => isVideo(f.name));

const target = (f: LinkFile, link: string): ReviewTarget => ({
  path: f.path, name: f.name, fileId: f.fileId, size: f.size, ext: (f.name.split(".").pop() ?? "").toLowerCase(), modTime: f.modified || undefined, link,
});

/** Open one of a link's videos to review it, already linked to its project; the others are a step away. */
export function openLinkVideo(p: NotionProject, link: string, files: LinkFile[], f: LinkFile): void {
  const { byFile, patchFile } = useReview.getState();
  if (!byFile[fileKey(f.accountId, f.path)]?.project) patchFile(f.accountId, f.path, { project: { id: p.id, name: p.name, client: p.client, url: p.url } });
  usePreview.getState().open(f.accountId, target(f, link), files.map((x) => target(x, link)), "review");
}

/** Find the newest render among these links (newest first) and open it. Rejects with why it can't. */
export async function reviewLinks(p: NotionProject, links: string[]): Promise<void> {
  let failed: unknown = null;
  for (const link of links.slice(0, 8)) {
    try {
      const files = videosOf(await linkContents(link));
      if (files.length) return openLinkVideo(p, link, files, files[0]);
    } catch (e) {
      failed ??= e;
    }
  }
  if (failed) throw failed;
  throw new Error(links.length > 1 ? "None of the editor's links has a video in it." : "There's no video in that link. The editor may still be uploading.");
}

/** The link opens, but its folder isn't in any of the user's accounts. */
export class NotInAccounts extends Error {
  constructor(readonly url: string, readonly folder: string) {
    super(`"${folder}" isn't in any of your ${classifyLink(url) === "dropbox" ? "Dropbox" : "Google"} accounts. You can open the link in your browser.`);
  }
}

/** Where a link's folder is among the user's accounts, or null when it's in none of them by path. */
export async function placeOfLink(p: NotionProject, link: string): Promise<{ accountId: string; path: string; name: string } | null> {
  if (driveFolderId(link)) {
    const found = await useProjects.getState().checkDriveLink(p, link);
    if (found?.exact) return { accountId: found.exact.accountId, path: found.exact.path, name: found.exact.name };
  }
  const { folder, name } = await linkContents(link);
  return folder && !folder.folderId ? { accountId: folder.accountId, path: folder.path, name: folder.path.split("/").pop() || name } : null;
}

/**
 * Show a link's folder in Files, in whichever of the user's accounts has it. Rejects when it isn't in
 * any of them (the link can still be opened in the browser).
 */
export async function openLinkFolder(p: NotionProject, link: string): Promise<void> {
  const at = await placeOfLink(p, link);
  if (at) return useApp.getState().setView({ kind: "browse", accountId: at.accountId, section: "all", path: at.path });
  const { folder, name } = await linkContents(link);
  if (folder) return openShortcutFolder(folder.accountId, name, folder.folderId);
  throw new NotInAccounts(link, name);
}
