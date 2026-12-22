import { useMemo, useState } from "react";
import { ArrowRight, BarChart3, LineChart, TrendingDown, TrendingUp } from "lucide-react";
import { formatBytes } from "../lib/format";
import { loadRaw, saveRaw } from "../lib/persisted";
import { calm, useChartLook } from "../lib/chart-look";
import { dayOption } from "../lib/day-chart";
import { CardHead } from "./ui";
import { EChart } from "./ui/EChart";

const DAY = 86_400_000;
const VIEW_KEY = "week_chart_view";
const DEFAULT_H = 176;

interface Day {
  label: string;
  date: string;
  full: string;
  bytes: number;
  files: number;
  today: boolean;
}

/**
 * Downloads over the last seven days, as bars or a line, with how the week compares to the one
 * before. Bars rise one after another; hovering a day shades its column and shows its date, size and
 * file count.
 */
export function WeekChart({
  history,
  now,
  days: span = 7,
  onDetails,
  height = DEFAULT_H,
  fill = false,
}: {
  history: { at: number; size: number }[];
  now: Date;
  /** How many days back (7 on Home; 7 / 30 / 90 on Download history). */
  days?: number;
  /** Shows a Details button (Home → Download history). */
  onDetails?: () => void;
  /** Plot height in px (compact on Download history, so its list gets the room). */
  height?: number;
  /** Grow to fill the card's spare height (Home on a big window); `height` is the minimum. */
  fill?: boolean;
}) {
  const start = useMemo(() => new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime(), [now]);
  const days: Day[] = useMemo(() => {
    return Array.from({ length: span }, (_, i) => {
      const from = start - (span - 1 - i) * DAY;
      const items = history.filter((h) => h.at >= from && h.at < from + DAY);
      const d = new Date(from);
      return {
        label: d.toLocaleDateString(undefined, { weekday: "short" }),
        date: d.toLocaleDateString(undefined, { day: "numeric", month: "short" }),
        full: d.toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long" }),
        bytes: items.reduce((s, h) => s + h.size, 0),
        files: items.length,
        today: i === span - 1,
      };
    });
  }, [history, start, span]);
  const total = days.reduce((s, d) => s + d.bytes, 0);
  // The seven days before this week, for the comparison chip.
  const before = useMemo(() => {
    const from = start - (2 * span - 1) * DAY;
    return history.filter((h) => h.at >= from && h.at < start - (span - 1) * DAY).reduce((s, h) => s + h.size, 0);
  }, [history, start, span]);
  const change = before > 0 ? Math.round(((total - before) / before) * 100) : null;

  const [view, setViewState] = useState<"bars" | "line">(() => (loadRaw(VIEW_KEY, "bars") === "line" ? "line" : "bars"));
  const setView = (v: "bars" | "line") => {
    setViewState(v);
    saveRaw(VIEW_KEY, v);
  };
  const look = useChartLook();
  // The same days don't draw again: this renders on every tick of the clock.
  const key = JSON.stringify(days);
  const option = useMemo(() => dayOption(days.map((d, i) => ({ ...d, label: axisLabel(d, i, span) })), view, look, calm()), [key, view, look, span]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className={`ui-card wk-card ${fill ? "flex min-h-0 flex-1 flex-col" : ""}`}>
      <CardHead
        title={`Last ${span} days`}
        sub={span === 7 ? `${formatBytes(total)} downloaded this week` : `${formatBytes(total)} downloaded in the last ${span} days`}
        className="mb-5"
        actions={
          <>
            {change != null && (
              <span className={`wk-chip ${change >= 0 ? "is-up" : "is-down"}`}>
                {change >= 0 ? <TrendingUp size={13} /> : <TrendingDown size={13} />}
                {Math.abs(change)}% vs previous {span} days
              </span>
            )}
            <div className="seg" role="group" aria-label="Chart style">
              <button className={view === "bars" ? "on" : ""} aria-pressed={view === "bars"} aria-label="Bars" onClick={() => setView("bars")}>
                <BarChart3 size={14} />
              </button>
              <button className={view === "line" ? "on" : ""} aria-pressed={view === "line"} aria-label="Line" onClick={() => setView("line")}>
                <LineChart size={14} />
              </button>
            </div>
            {onDetails && (
              <button className="btn" onClick={onDetails} aria-label="Open download history" data-tip="Details">
                <span className="wk-details-label">Details</span> <ArrowRight size={14} />
              </button>
            )}
          </>
        }
      />
      {/* Filling a card: shrink with it (down to a sliver) so the day labels always stay inside. */}
      <div data-view={view} className={`relative ${fill ? "flex-1" : ""}`} style={fill ? { minHeight: 72 } : { height: height + 28 }}>
        {/* Another style is another chart: it draws in fresh instead of bars bending into a line. */}
        <EChart key={view} option={option} label={days.filter((d) => d.bytes > 0).map((d) => `${d.full}: ${formatBytes(d.bytes)}`).join(", ") || "Nothing downloaded"} className="absolute inset-0" />
      </div>
    </div>
  );
}

/** Axis label: weekdays for a week; for longer ranges every few days' date, and Today. */
function axisLabel(d: Day, i: number, span: number): string {
  if (d.today) return "Today";
  if (span <= 7) return d.label;
  const step = span <= 31 ? 5 : 15;
  return (span - 1 - i) % step === 0 && span - 1 - i >= step ? d.date : "";
}
