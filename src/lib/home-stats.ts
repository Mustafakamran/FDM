/** Numbers for the Home widgets: download streak, activity heat-map, data milestones. */

const DAY = 86_400_000;

/** A local calendar day ("2026-12-11"). */
export function dayKey(t: number): string {
  const d = new Date(t);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function startOfDay(t: number): number {
  const d = new Date(t);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

/** Days in a row with at least one download, ending today - or yesterday, if today has none yet. */
export function downloadStreak(items: { at: number }[], now: Date): number {
  const days = new Set(items.map((i) => dayKey(i.at)));
  let t = startOfDay(now.getTime());
  if (!days.has(dayKey(t))) t -= DAY;
  let n = 0;
  while (days.has(dayKey(t))) {
    n++;
    t -= DAY;
  }
  return n;
}

export interface HeatCell {
  key: string;
  date: number;
  bytes: number;
  /** 0 (nothing) to 4 (the busiest days). */
  level: 0 | 1 | 2 | 3 | 4;
  future: boolean;
}

/** `weeks` columns of 7 days (Sunday first), the last column being this week. */
export function heatmap(items: { at: number; size: number }[], now: Date, weeks: number): HeatCell[] {
  const byDay = new Map<string, number>();
  for (const i of items) byDay.set(dayKey(i.at), (byDay.get(dayKey(i.at)) ?? 0) + i.size);
  const today = startOfDay(now.getTime());
  const weekStart = today - new Date(today).getDay() * DAY;
  const first = weekStart - (weeks - 1) * 7 * DAY;
  const cells: HeatCell[] = [];
  for (let k = 0; k < weeks * 7; k++) {
    // Step by calendar day (not 24h) so daylight-saving changes can't skip or repeat a day.
    const d = new Date(first);
    d.setDate(d.getDate() + k);
    const date = d.getTime();
    const key = dayKey(date);
    cells.push({ key, date, bytes: byDay.get(key) ?? 0, level: 0, future: date > today });
  }
  const max = Math.max(0, ...cells.map((c) => c.bytes));
  for (const c of cells) {
    if (c.bytes <= 0 || max <= 0) continue;
    const r = c.bytes / max;
    c.level = r > 0.66 ? 4 : r > 0.33 ? 3 : r > 0.1 ? 2 : 1;
  }
  return cells;
}

const GB = 1e9;
const BADGES = [
  { bytes: 10 * GB, label: "10 GB" },
  { bytes: 100 * GB, label: "100 GB" },
  { bytes: 500 * GB, label: "500 GB" },
  { bytes: 1000 * GB, label: "1 TB" },
  { bytes: 5000 * GB, label: "5 TB" },
  { bytes: 10_000 * GB, label: "10 TB" },
  { bytes: 50_000 * GB, label: "50 TB" },
  { bytes: 100_000 * GB, label: "100 TB" },
  { bytes: 500_000 * GB, label: "500 TB" },
  { bytes: 1_000_000 * GB, label: "1 PB" },
];

/** The last badge reached, the next one, and how far along (0-1) to it. */
export function milestone(total: number) {
  let reached: (typeof BADGES)[number] | null = null;
  for (const b of BADGES) if (total >= b.bytes) reached = b;
  const next = BADGES.find((b) => b.bytes > total) ?? null;
  const from = reached?.bytes ?? 0;
  const progress = next ? (total - from) / (next.bytes - from) : 1;
  return { reached, next, progress };
}
