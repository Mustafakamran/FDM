/** The folder something is in, its last two steps ("" at the top). */
export function parentOf(path: string): string {
  return path.split("/").slice(0, -1).slice(-2).join(" / ");
}

/** Lowercase without accents, letter for letter, so places in it are places in `s`. */
const plain = (s: string) =>
  [...s].map((c) => {
    const f = c.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
    return f.length === c.length ? f : c.length === 1 ? (f[0] ?? c) : c;
  }).join("");

/** `name` cut where `q` matches: the whole of it, else each of its words. */
export function matchParts(name: string, q: string): Array<{ text: string; hit: boolean }> {
  const text = plain(name);
  const whole = plain(q.trim());
  const spans: Array<[number, number]> = [];
  if (whole && text.includes(whole)) spans.push([text.indexOf(whole), whole.length]);
  else for (const w of new Set(whole.split(/\s+/).filter(Boolean))) if (text.includes(w)) spans.push([text.indexOf(w), w.length]);
  spans.sort((a, b) => a[0] - b[0]);
  const out: Array<{ text: string; hit: boolean }> = [];
  let at = 0;
  for (const [from, len] of spans) {
    const start = Math.max(from, at);
    const end = from + len;
    if (end <= start) continue;
    if (start > at) out.push({ text: name.slice(at, start), hit: false });
    out.push({ text: name.slice(start, end), hit: true });
    at = end;
  }
  if (at < name.length) out.push({ text: name.slice(at), hit: false });
  return out;
}
