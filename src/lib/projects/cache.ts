import type { CommentLink, NotionProject } from "../tauri/projects";
import { stageOfStatus } from "./state";

/** Where a card lives in the cache: the Projects page list, the Success list, or nowhere. */
export type Bucket = "shown" | "success" | "drop";

const DROPPED = new Set(["delivered", "archived", "lost", "transfered"]);

export function bucketOf(progress: string): Bucket {
  const s = progress.trim().toLowerCase();
  if (s === "success") return "success";
  return DROPPED.has(s) ? "drop" : "shown";
}

export interface CommentCache {
  links: CommentLink[];
  /** ms epoch; 0 = stale (the card changed). */
  fetchedAt: number;
  /** The card's lastEdited when these were fetched. */
  pageEdited: string;
}

/** Raised when FDM starts reading more from each card: an older cache is then read again in full. */
const CACHE_V = 2;

export interface ProjectsCache {
  v?: number;
  dbId: string;
  /** ISO of the last successful sync (full or delta). */
  syncedAt: string;
  /** ISO of the last full listing. */
  fullAt: string;
  projects: NotionProject[];
  success: NotionProject[];
  /** delivered / Archived / Lost / Transfered: only for delete safety (a couple's other cards). */
  hidden: NotionProject[];
  comments: Record<string, CommentCache>;
}

export const emptyCache = (dbId: string): ProjectsCache => ({
  v: CACHE_V, dbId, syncedAt: "", fullAt: "", projects: [], success: [], hidden: [], comments: {},
});

const FULL_EVERY_MS = 24 * 3600_000;
export const COMMENT_TTL_MS = 30 * 60_000;
/** A comment doesn't change its card's edit time, so cards waiting on a delivery are asked more often. */
const REVIEW_COMMENT_TTL_MS = 5 * 60_000;
export const oldCache = (c: ProjectsCache | null) => !!c && c.v !== CACHE_V;
/** A delta asks for cards edited since the last sync minus this overlap (clock skew, in-flight edits). */
export const DELTA_OVERLAP_MS = 120_000;

/** Route each changed card to its bucket; mark its comments stale. Pure. */
export function applyDelta(cache: ProjectsCache, changed: NotionProject[]): { cache: ProjectsCache; changedCount: number } {
  const projects = [...cache.projects];
  const success = [...cache.success];
  const hidden = [...(cache.hidden ?? [])];
  const comments = { ...cache.comments };
  const upsert = (list: NotionProject[], p: NotionProject) => {
    const i = list.findIndex((x) => x.id === p.id);
    if (i === -1) list.push(p);
    else list[i] = p;
  };
  const remove = (list: NotionProject[], id: string) => {
    const i = list.findIndex((x) => x.id === id);
    if (i !== -1) list.splice(i, 1);
  };
  // The delta asks for a 2-minute overlap, so the same cards come back sync after sync: only a card
  // that is new or actually differs from what's cached counts as changed (and has its comments re-read).
  const before = new Map([...cache.projects, ...cache.success, ...(cache.hidden ?? [])].map((x) => [x.id, JSON.stringify(x)]));
  let changedCount = 0;
  for (const p of changed) {
    if (before.get(p.id) === JSON.stringify(p)) continue;
    changedCount++;
    const b = bucketOf(p.progress);
    if (b === "shown") upsert(projects, p);
    else remove(projects, p.id);
    if (b === "success") upsert(success, p);
    else remove(success, p.id);
    if (b === "drop") upsert(hidden, p);
    else remove(hidden, p.id);
    if (comments[p.id]) comments[p.id] = { ...comments[p.id], fetchedAt: 0 };
  }
  return { cache: { ...cache, projects, success, hidden, comments }, changedCount };
}

export function needsFull(cache: ProjectsCache | null, dbId: string, now: number): boolean {
  if (!cache || oldCache(cache) || cache.dbId !== dbId || !cache.fullAt || !Array.isArray(cache.hidden)) return true;
  const t = Date.parse(cache.fullAt);
  return !Number.isFinite(t) || now - t > FULL_EVERY_MS;
}

/** Shown cards whose comment links are missing, marked stale, or older than the TTL. */
export function staleComments(cache: ProjectsCache, now: number): string[] {
  return cache.projects
    .filter((p) => {
      const c = cache.comments[p.id];
      const ttl = ["review", "revision"].includes(stageOfStatus(p.progress)) ? REVIEW_COMMENT_TTL_MS : COMMENT_TTL_MS;
      return !c || c.fetchedAt === 0 || now - c.fetchedAt > ttl;
    })
    .map((p) => p.id);
}

/** An untouched Notion template card ("Couple Name", no links). */
export function isTemplateCard(p: NotionProject): boolean {
  return p.name.trim().toLowerCase() === "couple name" && p.rawLinks.length === 0 && p.briefLinks.length === 0;
}

const done = (p: NotionProject) => /^(delivered|success)$/i.test(p.progress.trim());

/**
 * Delivered and Success cards edited in the last `days`, newest first: the Finished section, and
 * what a review can still be linked to. Pure.
 */
export function finishedRecent(cache: ProjectsCache, now: number, days = 30): NotionProject[] {
  const since = now - days * 86_400_000;
  const at = (p: NotionProject) => Date.parse(p.lastEdited ?? "") || 0;
  return [...cache.success, ...(cache.hidden ?? [])].filter((p) => done(p) && at(p) >= since).sort((a, b) => at(b) - at(a));
}

/** Whether a card is what's typed in the search (lower case): in its name or its client's. Empty: every card. Pure. */
export const matchesSearch = (p: Pick<NotionProject, "name" | "client">, sought: string) => !sought || `${p.name} ${p.client}`.toLowerCase().includes(sought);

/** Finished cards of any age that a search finds, newest first, and `open` whatever is searched. Pure. */
export function finishedMatching(cards: NotionProject[], sought: string, open?: string | null): NotionProject[] {
  const at = (p: NotionProject) => Date.parse(p.lastEdited ?? "") || 0;
  return cards.filter((p) => done(p) && (p.id === open || (!!sought && matchesSearch(p, sought)))).sort((a, b) => at(b) - at(a));
}
