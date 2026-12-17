import type { NotionProject } from "../tauri/projects";
import { clientTokens, coupleKey } from "./couples";
import { normalizeName } from "./match";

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
const kinds = (s: string) => KINDS.filter(([, re]) => re.test(plain(s))).map(([k]) => k);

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
  const clientWords = new Set(clientTokens(plain(folders)));
  const fileKinds = kinds(file);

  const score = (p: NotionProject): number => {
    const couple = coupleKey(p.name).split("+").filter(Boolean);
    if (!couple.length) return 0;
    const share = (set: Set<string>) => couple.filter((w) => set.has(w)).length / couple.length;
    const f = share(inFile);
    const d = share(inFolders);
    let s = Math.max(f === 1 ? 100 : f * 40, d === 1 ? 70 : d * 25);
    if (s === 0) return 0;
    const client = clientTokens(p.client);
    if (client.length && client.every((w) => clientWords.has(w))) s += 15;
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
