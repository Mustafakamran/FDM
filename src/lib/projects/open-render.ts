import { create } from "zustand";
import { linkOpen, reviewLinkFiles, type LinkContents, type LinkFile, type NotionProject } from "../tauri/projects";
import { isAudio, isVideo } from "../review";
import { projectApp } from "../file-types";
import { loadJson, saveJson } from "../persisted";
import { classifyLink, driveFolderId, linkKey } from "./links";
import { atAddresses } from "./mentions";
import { canOpenInFdm, type RenderLink } from "./renders";
import { fileKey, useReview } from "../../store/review";
import { usePreview } from "../../store/preview";
import { addDropboxLink, getOrCreateDriveLink } from "../tauri/commands";
import { useAccountMeta } from "../../store/account-meta";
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
const NAMES_KEY = "projects_link_names_v1";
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

/** What each link's folder (or file) is called, once FDM has looked. */
export const useLinkNames = create<{ byLink: Record<string, string>; learn: (url: string, name: string) => void }>((set, get) => ({
  byLink: loadJson<Record<string, string>>(NAMES_KEY, {}),
  learn: (url, name) => {
    const k = linkKey(url);
    if (!name.trim() || get().byLink[k] === name) return;
    const byLink = Object.fromEntries([...Object.entries(get().byLink).filter(([x]) => x !== k).slice(-KINDS_MAX), [k, name]]);
    saveJson(NAMES_KEY, byLink);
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
    useLinkNames.getState().learn(url, c.name);
    return c;
  });
  cache.set(key, { at: Date.now(), contents });
  contents.catch(() => cache.delete(key));
  return contents;
}
/** Find out what a link is called, one link at a time: a card can hold a dozen. */
let asking: Promise<unknown> = Promise.resolve();
export function learnName(url: string, wanted: () => boolean): void {
  asking = asking.then(() => (wanted() && !useLinkNames.getState().byLink[linkKey(url)] ? linkContents(url) : undefined)).catch(() => {});
}
/**
 * The names of the links in what's about to be posted, for the ones FDM can look into. Only waits a
 * moment: a comment mustn't hang on a slow link, which then goes out as its address.
 */
export async function namesFor(text: string): Promise<(url: string) => string | undefined> {
  const nameOf = (url: string) => useLinkNames.getState().byLink[linkKey(url)];
  const unknown = atAddresses(text).filter((u, i) => i % 2 && !nameOf(u) && canOpenInFdm(u));
  await Promise.race([
    Promise.allSettled(unknown.map((u) => (classifyLink(u) === "dropbox" ? linkOpen(u) : linkContents(u)).then((l) => l && useLinkNames.getState().learn(u, l.name)))),
    new Promise((r) => setTimeout(r, unknown.length ? 5000 : 0)),
  ]);
  return nameOf;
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

/** Where a link's folder is among the user's accounts, or null when it's in none of them by path. */
export async function placeOfLink(p: NotionProject, link: string): Promise<{ accountId: string; path: string; name: string } | null> {
  if (driveFolderId(link)) {
    const found = await useProjects.getState().checkDriveLink(p, link);
    if (found?.exact) return { accountId: found.exact.accountId, path: found.exact.path, name: found.exact.name };
  }
  const { folder, name } = await linkContents(link);
  return folder && !folder.folderId ? { accountId: folder.accountId, path: folder.path, name: folder.path.split("/").pop() || name } : null;
}

/** Show a Dropbox link's folder in Files without copying it: it's kept under Shared Links. */
export async function lookInside(url: string, name: string): Promise<void> {
  const boxes = useApp.getState().accounts.filter((a) => a.provider === "dropbox" && !a.id.startsWith("dropboxlink_"));
  if (!boxes.length) throw new Error("Connect a Dropbox account to open this link in FDM.");
  let failed: unknown;
  // Any account can read an open link; one with a limit on who may see it needs the right one.
  for (const b of boxes) {
    try {
      const a = await addDropboxLink(b.id, name, url);
      if (!useAccountMeta.getState().byId[a.id]?.label) useAccountMeta.getState().setLabel(a.id, name);
      await useApp.getState().loadAccounts();
      return useApp.getState().setView({ kind: "browse", accountId: a.id, section: "all", path: "" });
    } catch (e) {
      failed = e;
    }
  }
  throw failed;
}

/** Where a Google Drive link's folder is browsed: where it is in an account, else as a linked folder of its own. */
export async function openDriveLink(p: NotionProject | undefined, link: string): Promise<{ accountId: string; path: string; name: string }> {
  const at = p && (await placeOfLink(p, link));
  if (at) return at;
  const { folder, name } = await linkContents(link);
  if (!folder) throw new Error("This link is to one file, not a folder. Open it in your browser.");
  const a = await getOrCreateDriveLink(folder.accountId, name, folder.folderId);
  await useApp.getState().loadAccounts();
  return { accountId: a.id, path: "", name };
}
