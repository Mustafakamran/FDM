/**
 * Where a search hit should take you. A folder opens itself; a file opens the folder that holds
 * it (where it gets flashed). Drive search returns only ids and bare names, so the real path is
 * looked up by walking parents - that can fail, come back empty, or be slow, and a click must still
 * land on the right thing: a folder then opens by its id, a file opens in preview.
 */
export type HitPlace =
  | { kind: "open-folder"; path: string }
  | { kind: "show-in-folder"; parent: string; full: string }
  | { kind: "open-folder-by-id" }
  | { kind: "preview" };

interface HitLike {
  Name: string;
  Path: string;
  IsDir: boolean;
  ID?: string;
  /** `Path` is known to be right: nothing to look up. */
  Placed?: boolean;
}

export async function locateHit(
  h: HitLike,
  provider: string | undefined,
  drivePath: (id: string) => Promise<string>,
  timeoutMs = 8000,
): Promise<HitPlace> {
  let full = h.Path;
  if (provider === "drive" && h.ID && !h.Placed) {
    const found = await Promise.race([
      drivePath(h.ID).then(
        (p) => (typeof p === "string" && p.trim() ? p : null),
        () => null,
      ),
      new Promise<null>((r) => setTimeout(() => r(null), timeoutMs)),
    ]);
    if (found == null) return h.IsDir ? { kind: "open-folder-by-id" } : { kind: "preview" };
    full = found;
  }
  if (h.IsDir) return { kind: "open-folder", path: full };
  const cut = full.lastIndexOf("/");
  return { kind: "show-in-folder", parent: cut > 0 ? full.slice(0, cut) : "", full };
}
