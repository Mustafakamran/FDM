import type { CommentPart, Person, TextRun } from "../tauri/projects";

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

/** Web addresses in what somebody wrote; the full stop or bracket after one isn't part of it. */
const ADDRESS = /https?:\/\/[^\s<>"'\])]+/g;
/** Text cut at its web addresses: every second piece is one. Pure. */
export function atAddresses(text: string): string[] {
  const out: string[] = [];
  let from = 0;
  for (const m of text.matchAll(ADDRESS)) {
    const url = m[0].replace(/[.,;:!?]+$/, "");
    if (url.length < 12) continue;
    out.push(text.slice(from, m.index), url);
    from = m.index + url.length;
  }
  return [...out, text.slice(from)];
}

/** Addresses that Notion has as plain words, as the links they are. Pure. */
export function linkify(runs: TextRun[]): TextRun[] {
  return runs.flatMap((r) => (r.href || r.mention || r.code || !/https?:\/\//.test(r.text) ? [r] : atAddresses(r.text).flatMap((t, i) => (i % 2 ? [{ ...r, text: t, href: t }] : t ? [{ ...r, text: t }] : []))));
}

/**
 * What was typed as the pieces Notion wants: "@Name" of somebody picked from the list becomes a real
 * mention, an address a link shown as `nameOf` it (or itself), everything else stays text. Pure.
 */
export function toParts(text: string, picked: Person[], nameOf: (url: string) => string | undefined = () => undefined): CommentPart[] {
  const people = [...picked].sort((a, b) => b.name.length - a.name.length); // "Zain Ansari81" before "Zain Ansari"
  const out: CommentPart[] = [];
  let plain = "";
  const flush = () => {
    if (plain) out.push({ text: plain });
    plain = "";
  };
  atAddresses(text.trim()).forEach((src, n) => {
    if (n % 2) {
      flush();
      out.push({ text: nameOf(src) || src, link: src });
      return;
    }
    for (let i = 0; i < src.length; ) {
      const who = src[i] === "@" ? people.find((p) => src.startsWith(`@${p.name}`, i) && !/[\p{L}\p{N}]/u.test(src[i + p.name.length + 1] ?? "")) : undefined;
      if (who) {
        flush();
        out.push({ user: who.id });
        i += who.name.length + 1;
      } else plain += src[i++];
    }
  });
  flush();
  return out;
}
