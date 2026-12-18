import type { NotionProject } from "../tauri/projects";
import { clientTokens, coupleKey } from "./couples";
import { normalizeName } from "./match";
import { memoText } from "../memo";

export interface ProjectMatch {
  project: NotionProject;
  score: number;
}

/** Deliverables, and how editors shorten them. */
const KINDS: [string, RegExp][] = [
  ["teaser", /\bteaser|trailer\b/i],
  ["highlight", /\bhighlights?\b|\bhlf\b|\bhl\b/i],
  ["full", /\bflf\b|\bfull\b|\bfeature\b|\blong\b/i],
  ["reel", /\breels?\b|\bsocial\b|\bvertical\b/i],
  ["ceremony", /\bceremony\b/i],
  ["speeches", /\bspeech(es)?\b|\btoasts?\b/i],
  ["dance", /\bdances?\b/i],
];
const plain = (s: string) => s.replace(/[_.\-]+/g, " ");
const kinds = memoText((s: string) => KINDS.filter(([, re]) => re.test(plain(s))).map(([k]) => k));

/**
 * Notion cards a video could belong to, best first. The couple's names in the file name count most,
 * then in its folders; the client's folder and the kind of film (teaser, highlight…) settle ties.
 */
export function matchProjects(path: string, projects: NotionProject[], max = 6): ProjectMatch[] {
  const parts = path.split(/[\\/]/);
  const file = (parts.pop() ?? "").replace(/\.[^.]+$/, "");
  const inFile = new Set(normalizeName(plain(file)));
  const folders = parts.join(" ");
  const inFolders = new Set(normalizeName(plain(folders)));
  const clientWords = new Set(clientTokens(plain(`${folders} ${file}`)));
  const fileKinds = kinds(file);

  const score = (p: NotionProject): number => {
    const couple = coupleKey(p.name).split("+").filter(Boolean);
    const share = (set: Set<string>) => (couple.length ? couple.filter((w) => set.has(w)).length / couple.length : 0);
    const f = share(inFile);
    const d = share(inFolders);
    let s = Math.max(f === 1 ? 100 : f * 40, d === 1 ? 70 : d * 25);
    // The client's own words (a name, not "Jr" or "LA"), anywhere in the path.
    const client = clientTokens(p.client).filter((w) => w.length >= 4);
    const known = client.filter((w) => clientWords.has(w)).length;
    if (known && (known === client.length || known >= 2)) s += s === 0 ? 30 : 15;
    if (s === 0) return 0;
    const cardKinds = kinds(p.name);
    if (cardKinds.length) s += cardKinds.some((k) => fileKinds.includes(k)) ? 12 : -12;
    return s;
  };

  return projects
    .map((project) => ({ project, score: score(project) }))
    .filter((m) => m.score > 0)
    .sort((a, b) => b.score - a.score || (b.project.lastEdited ?? "").localeCompare(a.project.lastEdited ?? ""))
    .slice(0, max);
}

/** Cards an editor has finished and nobody has reviewed yet, latest first. */
export function waitingForReview(projects: NotionProject[], max = 8): NotionProject[] {
  return projects
    .filter((p) => /^(first )?done$/i.test(p.progress.trim()))
    .sort((a, b) => (b.lastEdited ?? "").localeCompare(a.lastEdited ?? ""))
    .slice(0, max);
}

/** Words in a file name that say what it is, not who it's for. */
const NOT_A_NAME = /^(hlf|hl|flf|film|full|feature|teaser|trailer|reels?|highlights?|final|revised|revisions?|done|edit|cut|v\d+|version|ceremony|speech(es)?|dances?|wedding|the|of|new|copy)$/i;

/**
 * The couple's first names in a render's file name ("Vada & Corin HLF FINAL" → vada, corin), for a
 * live Notion search that also finds delivered and finished cards. Empty when there's no pair.
 */
export function coupleWords(file: string): string[] {
  const s = plain(file.replace(/\.[^./\\]+$/, "")).toLowerCase();
  const m = s.match(/^(.*?)\s*(?:&|\+|\band\b)\s*(.*)$/u);
  if (!m) return [];
  const names = (part: string) => part.split(/\s+/).filter((w) => /^\p{L}{2,}$/u.test(w) && !NOT_A_NAME.test(w));
  const left = names(m[1]);
  const right = names(m[2]);
  return left.length && right.length ? [left[left.length - 1], right[0]] : [];
}
