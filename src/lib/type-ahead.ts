/**
 * Finding items in a folder without filtering it: type-to-jump (press letters to land on the
 * first name starting with them, like Finder) and the "Find in folder" bar (every name
 * containing the text, stepped through one by one).
 */

/** Typing pauses longer than this start a new word. */
export const TYPE_AHEAD_RESET_MS = 900;

function fold(s: string): string {
  return s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
}

/** The typed word after one more key: it keeps growing while you type, a pause starts over. */
export function nextBuffer(buffer: string, lastAt: number, key: string, now: number): string {
  return now - lastAt > TYPE_AHEAD_RESET_MS ? key : buffer + key;
}

/**
 * Index of the item to jump to for the typed `buffer`, or -1. A buffer of one repeated letter
 * ("sss") steps through the names starting with that letter after `current`, wrapping around.
 */
export function typeAheadMatch(names: string[], buffer: string, current: number): number {
  const q = fold(buffer);
  if (!q) return -1;
  const repeated = q.length > 1 && [...q].every((c) => c === q[0]);
  if (repeated) {
    const letter = q[0];
    const n = names.length;
    for (let k = 1; k <= n; k++) {
      const i = (current + k + n) % n;
      if (fold(names[i]).startsWith(letter)) return i;
    }
    return -1;
  }
  return names.findIndex((name) => fold(name).startsWith(q));
}

/** Indexes of every name containing `query` (accents and case ignored), in list order. */
export function findMatches(names: string[], query: string): number[] {
  const q = fold(query.trim());
  if (!q) return [];
  const out: number[] = [];
  names.forEach((n, i) => {
    if (fold(n).includes(q)) out.push(i);
  });
  return out;
}
