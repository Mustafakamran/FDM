/** Emails typed into the Share dialog: split on commas, semicolons, spaces or new lines. */
export function parseEmails(raw: string): { valid: string[]; invalid: string[] } {
  const seen = new Set<string>();
  const valid: string[] = [];
  const invalid: string[] = [];
  for (const part of raw.split(/[\s,;]+/)) {
    const e = part.trim();
    if (!e || seen.has(e.toLowerCase())) continue;
    seen.add(e.toLowerCase());
    (/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e) ? valid : invalid).push(e);
  }
  return { valid, invalid };
}
