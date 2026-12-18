/** Comments sent from FDM are signed "FDM · Name": it's the person that counts. */
const person = (name: string) => name.replace(/^FDM\s*·\s*/i, "").trim();

/** "M. Hamza Nehal" -> "MN", "bilal" -> "B". Pure. */
export function initials(name: string): string {
  const words = person(name).split(/\s+/).map((w) => w.replace(/[^\p{L}\p{N}]/gu, "")).filter(Boolean);
  if (!words.length) return "?";
  const ends = words.length > 1 ? [words[0], words[words.length - 1]] : [words[0]];
  return ends.map((w) => [...w][0].toUpperCase()).join("");
}

/** Hues far enough apart to tell people by. */
const HUES = [4, 28, 48, 88, 138, 168, 194, 218, 244, 268, 298, 330];

/** The same person has the same colour everywhere, on every computer. Pure. */
export function hueOf(name: string): number {
  let h = 2166136261;
  for (const c of person(name).toLowerCase()) h = Math.imul(h ^ c.codePointAt(0)!, 16777619);
  // Short names differ in few bits: spread them before picking.
  h = Math.imul(h ^ (h >>> 16), 2246822507);
  h = Math.imul(h ^ (h >>> 13), 3266489909);
  return HUES[((h ^ (h >>> 16)) >>> 0) % HUES.length];
}

/** Somebody's initials on their own colour. Decoration: their name is always written beside it. */
export function Avatar({ name, size = 20 }: { name: string; size?: number }) {
  const letters = initials(name);
  return (
    <span
      className="avatar"
      aria-hidden
      data-initials={letters}
      style={{ width: size, height: size, fontSize: Math.round(size * (letters.length > 1 ? 0.4 : 0.46) * 2) / 2, "--h": hueOf(name) } as React.CSSProperties}
    />
  );
}

/** People by name, each with their avatar in front. */
export function People({ names, size = 20, wrap = false }: { names: (string | undefined)[]; size?: number; wrap?: boolean }) {
  const list = names.filter((n): n is string => !!n?.trim());
  if (!list.length) return null;
  if (wrap) {
    return (
      <span className="flex min-w-0 flex-wrap gap-x-3 gap-y-1.5">
        {list.map((n) => <span key={n} className="flex min-w-0 items-center gap-1.5"><Avatar name={n} size={size} /><span className="truncate">{n}</span></span>)}
      </span>
    );
  }
  const all = list.join(", ");
  return (
    <span className="flex min-w-0 items-center gap-1.5">
      <span className="avatars">{list.slice(0, 3).map((n) => <Avatar key={n} name={n} size={size} />)}</span>
      <span className="truncate" data-tip={list.length > 1 ? all : undefined}>{all}</span>
    </span>
  );
}
