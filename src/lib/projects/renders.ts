import type { CommentLink, NotionProject } from "../tauri/projects";
import { classifyLink, linkKey } from "./links";

/** A link to finished work, posted on the card by the editor (or a teammate delivering for them). */
export interface RenderLink {
  url: string;
  by: string;
  /** When it was (last) posted, ms. */
  at: number;
  /** What else the comment said. */
  note: string;
}

type Card = Pick<NotionProject, "accountManagerIds" | "assigneeIds" | "rawLinks" | "briefLinks"> & Partial<Pick<NotionProject, "accountManagerNames" | "assigneeNames">>;

const plain = (s: string) => s.trim().replace(/\s+/g, " ").toLowerCase();
/** Whether the name somebody gave in FDM ("Corin") is one of these people ("Corin Vale"). */
const among = (given: string, names: string[] = []) => {
  const g = plain(given);
  return !!g && names.some((n) => plain(n) === g || plain(n).startsWith(`${g} `));
};

/**
 * A card's comment links, split by what they are. The account manager brings footage and references;
 * anyone else on the team posting a cloud link is delivering work. Whoever posted a link first decides,
 * so a manager passing the editor's link on doesn't turn it into footage, and the same link posted again
 * is the same delivery, updated. Pure.
 */
export function splitComments(p: Card, links: CommentLink[]): { footage: CommentLink[]; renders: RenderLink[] } {
  const managers = new Set(p.accountManagerIds.filter((id) => !p.assigneeIds.includes(id)));
  const byManager = (l: CommentLink) => (l.fdm ? among(l.author ?? "", p.accountManagerNames) && !among(l.author ?? "", p.assigneeNames) : managers.has(l.authorId));
  const known = new Set([...p.rawLinks, ...p.briefLinks].map(linkKey));
  const firstByManager = new Map<string, boolean>();
  for (const l of links) {
    const k = linkKey(l.url);
    if (!firstByManager.has(k)) firstByManager.set(k, byManager(l));
  }
  const footage: CommentLink[] = [];
  const renders = new Map<string, RenderLink>();
  for (const l of links) {
    const k = linkKey(l.url);
    if (firstByManager.get(k)) {
      if (byManager(l)) footage.push(l);
      continue;
    }
    if (byManager(l) || known.has(k) || classifyLink(l.url) === "other") continue;
    const at = Date.parse(l.at ?? "") || 0;
    const old = renders.get(k);
    if (!old || at >= old.at) renders.set(k, { url: l.url, by: l.author ?? "", at, note: l.note || old?.note || "" });
  }
  return { footage, renders: [...renders.values()].sort((a, b) => b.at - a.at) };
}

/** Links FDM can look inside and play from. */
export const canOpenInFdm = (url: string) => ["dropbox", "drive"].includes(classifyLink(url));
