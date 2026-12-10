/**
 * Where a search hit should take you. Drive search returns only ids and bare names, so its real
 * path is looked up (walking parents); that can fail or be slow, and a click must still land
 * somewhere: a folder then opens by its id, a file opens in preview.
 */
export type HitPlace = { kind: "browse"; parent: string; full: string } | { kind: "open-folder-by-id" } | { kind: "preview" };

interface HitLike {
  Name: string;
  Path: string;
  IsDir: boolean;
  ID?: string;
}

export async function locateHit(
  h: HitLike,
  provider: string | undefined,
  drivePath: (id: string) => Promise<string>,
  timeoutMs = 8000,
): Promise<HitPlace> {
  let full: string | null = h.Path;
  if (provider === "drive" && h.ID) {
    full = await Promise.race([
      drivePath(h.ID).then(
        (p) => (typeof p === "string" ? p : null),
        () => null,
      ),
      new Promise<null>((r) => setTimeout(() => r(null), timeoutMs)),
    ]);
    if (full == null) return h.IsDir ? { kind: "open-folder-by-id" } : { kind: "preview" };
  }
  const path = full ?? "";
  const cut = path.lastIndexOf("/");
  return { kind: "browse", parent: cut > 0 ? path.slice(0, cut) : "", full: path };
}
