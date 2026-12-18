/**
 * Remembers a pure text function's answers. The Projects page compares every card with every drive
 * folder and upload, so the same few hundred names are taken apart thousands of times per redraw.
 * Bounded: past `cap` entries it starts over. Arrays come back frozen, since they're shared.
 */
export function memoText<T>(fn: (s: string) => T, cap = 20_000): (s: string) => T {
  const seen = new Map<string, T>();
  return (s) => {
    const hit = seen.get(s);
    if (hit !== undefined || seen.has(s)) return hit as T;
    const v = fn(s);
    if (Array.isArray(v)) Object.freeze(v);
    if (seen.size >= cap) seen.clear();
    seen.set(s, v);
    return v;
  };
}
