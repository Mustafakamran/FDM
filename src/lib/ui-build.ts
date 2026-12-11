const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** When this interface was built (seconds), stamped by vite - changes with every instant UI update. */
export const UI_BUILD: number = typeof __UI_BUILD__ === "number" ? __UI_BUILD__ : 0;

/** This interface update's release notes, baked in by CI ("" otherwise). */
export const UI_NOTES: string = typeof __UI_NOTES__ === "string" ? __UI_NOTES__ : "";

/** "11 Dec 01:40" (local time); "" when there's no stamp. */
export function formatUiBuild(sec: number): string {
  if (!sec) return "";
  const d = new Date(sec * 1000);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getDate()} ${MONTHS[d.getMonth()]} ${p(d.getHours())}:${p(d.getMinutes())}`;
}
