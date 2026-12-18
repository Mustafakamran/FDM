import { isTemplateCard, type ProjectsCache } from "./cache";
import { dedupeLinks } from "./links";
import { splitComments, type RenderLink } from "./renders";

/** What the pages show about the cached cards: their links, with the ones from comments, sorted into footage and deliveries. */
export interface CacheView {
  sources: Record<string, string[]>;
  /** Who posted each link that came from a comment. */
  commentAuthors: Record<string, Record<string, string>>;
  renders: Record<string, RenderLink[]>;
  commentsKnown: Record<string, boolean>;
}

/** Reads every link of every card, so a few thousand cards take a while: see view-load.ts. Pure. */
export function buildView(cache: ProjectsCache): CacheView {
  const projects = cache.projects.filter((p) => !isTemplateCard(p));
  const view: CacheView = { sources: {}, commentAuthors: {}, renders: {}, commentsKnown: {} };
  for (const p of [...cache.success, ...(cache.hidden ?? [])]) {
    const links = cache.comments[p.id]?.links;
    if (links?.length) view.renders[p.id] = splitComments(p, links).renders;
  }
  for (const p of projects) {
    const c = cache.comments[p.id];
    const { footage, renders } = splitComments(p, c?.links ?? []);
    if (c?.links.length) view.renders[p.id] = renders;
    view.sources[p.id] = dedupeLinks([...p.rawLinks, ...p.briefLinks, ...footage.map((l) => l.url)]);
    const names: Record<string, string> = {};
    for (const l of footage) {
      const i = p.accountManagerIds.indexOf(l.authorId);
      names[l.url.trim()] = (i >= 0 && p.accountManagerNames[i]) || "account manager";
    }
    view.commentAuthors[p.id] = names;
    view.commentsKnown[p.id] = !!c?.fetchedAt;
  }
  return view;
}
