/** The sidebar items that can be reordered (Home stays first, Accounts last). */
export type SidebarItem = "files" | "recent" | "shared" | "links" | "reviews" | "projects" | "drives" | "transfers";

export const DEFAULT_SIDEBAR_ORDER: SidebarItem[] = ["files", "recent", "shared", "links", "reviews", "projects", "drives", "transfers"];

/** The saved order, cleaned: only items that exist, then any new ones in their default place at the end. */
export function normalizeOrder<T extends string>(saved: readonly string[] | undefined, available: readonly T[]): T[] {
  const have = new Set<string>(available);
  const out = (saved ?? []).filter((x, i, a): x is T => have.has(x) && a.indexOf(x) === i);
  for (const x of available) if (!out.includes(x)) out.push(x);
  return out;
}

export function moveItem<T>(list: readonly T[], from: number, to: number): T[] {
  const out = [...list];
  const [x] = out.splice(from, 1);
  out.splice(to, 0, x);
  return out;
}

/**
 * Where a dragged item lands: the number of other items whose middle is above the pointer.
 * `mids` are every item's vertical middle in its resting place; `from` is the dragged one's index.
 */
export function dropIndex(mids: number[], from: number, pointerY: number): number {
  let n = 0;
  mids.forEach((m, i) => {
    if (i !== from && pointerY > m) n++;
  });
  return n;
}
