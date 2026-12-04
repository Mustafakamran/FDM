export type LinkGroupTitle = "Raw Data" | "Brief" | "Comments";

/**
 * A project's links by where they came from on the Notion card: the Raw Data field, the Brief field,
 * or the account managers' comments (with who posted each). Empty groups are left out.
 */
export function groupLinks(
  p: { rawLinks: string[]; briefLinks: string[] },
  sources: string[],
  authors: Record<string, string> | undefined,
): { title: LinkGroupTitle; links: { url: string; by?: string }[] }[] {
  const has = (list: string[], u: string) => list.some((r) => r.trim() === u.trim());
  const raw: { url: string; by?: string }[] = [];
  const brief: { url: string; by?: string }[] = [];
  const comments: { url: string; by?: string }[] = [];
  for (const url of sources) {
    if (has(p.rawLinks, url)) raw.push({ url });
    else if (has(p.briefLinks, url)) brief.push({ url });
    else {
      const by = authors?.[url.trim()];
      comments.push(by ? { url, by } : { url });
    }
  }
  const out: { title: LinkGroupTitle; links: { url: string; by?: string }[] }[] = [];
  if (raw.length) out.push({ title: "Raw Data", links: raw });
  if (brief.length) out.push({ title: "Brief", links: brief });
  if (comments.length) out.push({ title: "Comments", links: comments });
  return out;
}
