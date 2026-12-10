/** Why a new folder name won't work here (already taken, or has a "/"), or null if it's fine. */
export function nameClash(items: { Name: string; IsDir: boolean }[], raw: string): string | null {
  const name = raw.trim();
  if (!name) return null;
  if (name.includes("/")) return "Names can't contain “/”";
  const lower = name.toLowerCase();
  const hit = items.find((i) => i.Name.toLowerCase() === lower);
  if (!hit) return null;
  return `A ${hit.IsDir ? "folder" : "file"} named “${hit.Name}” is already here`;
}
