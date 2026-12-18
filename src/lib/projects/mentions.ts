import type { CommentPart, Person } from "../tauri/projects";

/** The "@na" being typed right before the caret, if any. Pure. */
export function mentionAt(text: string, caret: number): { from: number; query: string } | null {
  const m = text.slice(0, caret).match(/(^|[\s(])@([\p{L}\p{N}.'-]*(?: [\p{L}\p{N}.'-]*)?)$/u);
  return m ? { from: caret - m[2].length - 1, query: m[2] } : null;
}

/** People whose name has the query at the start of a word, best first. Pure. */
export function findPeople(people: Person[], query: string, max = 6): Person[] {
  const q = query.trim().toLowerCase();
  const score = (p: Person) => {
    const n = p.name.toLowerCase();
    return n.startsWith(q) ? 0 : n.split(/\s+/).some((w) => w.startsWith(q)) ? 1 : 2;
  };
  return people.filter((p) => p.name && score(p) < 2).sort((a, b) => score(a) - score(b)).slice(0, max);
}

/**
 * What was typed as the pieces Notion wants: "@Name" of somebody picked from the list becomes a real
 * mention, everything else stays text. Pure.
 */
export function toParts(text: string, picked: Person[]): CommentPart[] {
  const people = [...picked].sort((a, b) => b.name.length - a.name.length); // "Zain Ansari81" before "Zain Ansari"
  const out: CommentPart[] = [];
  let plain = "";
  const flush = () => {
    if (plain) out.push({ text: plain });
    plain = "";
  };
  const src = text.trim();
  for (let i = 0; i < src.length; ) {
    const who = src[i] === "@" ? people.find((p) => src.startsWith(`@${p.name}`, i) && !/[\p{L}\p{N}]/u.test(src[i + p.name.length + 1] ?? "")) : undefined;
    if (who) {
      flush();
      out.push({ user: who.id });
      i += who.name.length + 1;
    } else plain += src[i++];
  }
  flush();
  return out;
}
