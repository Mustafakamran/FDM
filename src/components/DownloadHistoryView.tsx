import { useMemo, useState } from "react";
import { ArrowLeft, Check, FolderOpen, Search, Trash2, X } from "lucide-react";
import { useApp } from "../store/app";
import { useHistory, type HistoryEntry } from "../store/history";
import { formatBytes, formatSpeed } from "../lib/format";
import { openInFileManager } from "../lib/tauri/commands";
import { PageHeader, Tile } from "./ui";
import { Dialog } from "./ui/Dialog";
import { FileIcon } from "./ui/FileIcon";
import { WeekChart } from "./WeekChart";
import { providerName } from "./icons";

const DAY = 86_400_000;
const RANGES = [7, 30, 90] as const;
type Range = (typeof RANGES)[number];
type StatusFilter = "all" | "success" | "failed";

/** Totals for downloads that finished since `from`: bytes, files, failures, average speed, busiest day. */
export function historySummary(items: HistoryEntry[], from: number) {
  const inRange = items.filter((h) => h.at >= from);
  const ok = inRange.filter((h) => h.status === "success");
  const speeds = ok.map((h) => h.avgSpeed).filter((v): v is number => !!v && v > 0);
  const byDay = new Map<string, { day: number; bytes: number }>();
  for (const h of ok) {
    const d = new Date(h.at);
    const key = d.toDateString();
    const cur = byDay.get(key) ?? { day: new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime(), bytes: 0 };
    cur.bytes += h.size;
    byDay.set(key, cur);
  }
  const busiest = [...byDay.values()].sort((a, b) => b.bytes - a.bytes)[0];
  return {
    bytes: ok.reduce((s, h) => s + h.size, 0),
    files: ok.length,
    failed: inRange.filter((h) => h.status === "failed").length,
    avgSpeed: speeds.length ? Math.round(speeds.reduce((a, b) => a + b, 0) / speeds.length) : 0,
    busiest,
  };
}

const when = (t: number) => new Date(t).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

function dur(ms?: number): string {
  if (!ms || ms <= 0) return "-";
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ${String(s % 60).padStart(2, "0")}s`;
  return `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, "0")}m`;
}

/**
 * Download history: what you've downloaded over the last 7 / 30 / 90 days (chart + totals) and the
 * full list - searchable, filterable by status, each opening its folder - with Clear history.
 */
export function DownloadHistoryView() {
  const setView = useApp((s) => s.setView);
  const accounts = useApp((s) => s.accounts);
  const items = useHistory((s) => s.items);
  const clear = useHistory((s) => s.clearDownloads);
  const [range, setRange] = useState<Range>(30);
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState<StatusFilter>("all");
  const [confirmClear, setConfirmClear] = useState(false);
  const [now] = useState(() => new Date());

  const accountName = useMemo(() => {
    const byId = new Map(accounts.map((a) => [a.id, a]));
    const special: Record<string, string> = { http: "Web", ytdlp: "Video sites", torrent: "Torrent", mega: "MEGA", wetransfer: "WeTransfer", filemail: "Filemail", frameio: "Frame.io" };
    return (id: string) => {
      const a = byId.get(id);
      return a ? `${providerName(a.provider)} · ${a.label}` : (special[id] ?? id);
    };
  }, [accounts]);

  const sorted = useMemo(() => [...items].sort((a, b) => b.at - a.at), [items]);
  const from = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime() - (range - 1) * DAY;
  const sum = useMemo(() => historySummary(sorted, from), [sorted, from]);
  const chartData = useMemo(() => sorted.filter((h) => h.status === "success").map((h) => ({ at: h.at, size: h.size })), [sorted]);

  const q = query.trim().toLowerCase();
  const list = sorted.filter(
    (h) =>
      (status === "all" || (status === "success" ? h.status === "success" : h.status !== "success")) &&
      (!q || h.name.toLowerCase().includes(q) || h.dest.toLowerCase().includes(q) || accountName(h.accountId).toLowerCase().includes(q)),
  );

  return (
    <div className="scroll-fade flex h-full flex-col gap-[14px] overflow-y-auto pb-6 pl-1 pr-4 pt-3">
      <PageHeader
        title="Download history"
        sub="Everything FDM has downloaded"
        actions={
          <button className="btn" onClick={() => setView({ kind: "home" })} aria-label="Back to Home">
            <ArrowLeft size={14} /> Home
          </button>
        }
      />

      <div className="flex shrink-0 items-center gap-3">
        <div className="seg" role="group" aria-label="Range">
          {RANGES.map((r) => (
            <button key={r} className={range === r ? "on" : ""} aria-pressed={range === r} onClick={() => setRange(r)}>
              {r} days
            </button>
          ))}
        </div>
      </div>

      <div className="grid shrink-0 grid-cols-2 gap-[14px] xl:grid-cols-4">
        <Tile label="Downloaded" value={formatBytes(sum.bytes)} sub={`in the last ${range} days`} />
        <Tile label="Files" value={String(sum.files)} sub={sum.failed ? `${sum.failed} failed` : "none failed"} />
        <Tile label="Average speed" value={sum.avgSpeed ? formatSpeed(sum.avgSpeed) : "-"} sub="per download" />
        <Tile
          label="Busiest day"
          value={sum.busiest ? formatBytes(sum.busiest.bytes) : "-"}
          sub={sum.busiest ? new Date(sum.busiest.day).toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" }) : "nothing yet"}
        />
      </div>

      <div className="shrink-0">
        <WeekChart key={range} history={chartData} now={now} days={range} height={104} />
      </div>

      {/* The list fills what's left of the window and scrolls on its own (header row stays put); on
          a short window it keeps a usable height and the page scrolls to it. */}
      <div className="ui-card flex min-h-[300px] flex-1 flex-col">
        <div className="mb-3 flex shrink-0 flex-wrap items-center gap-3">
          <div className="min-w-0 flex-1">
            <h3 className="text-[15px] font-semibold text-[var(--ink)]">Downloads</h3>
            <p className="text-[12.5px] text-[var(--mut)]">{sorted.length ? `${sorted.length} in history` : "Finished downloads show up here"}</p>
          </div>
          <div className="seg" role="group" aria-label="Status">
            {(
              [
                ["all", "All"],
                ["success", "Completed"],
                ["failed", "Failed"],
              ] as const
            ).map(([k, label]) => (
              <button key={k} className={status === k ? "on" : ""} aria-pressed={status === k} onClick={() => setStatus(k)}>
                {label}
              </button>
            ))}
          </div>
          <label className="relative flex w-[220px] items-center">
            <Search size={13} className="pointer-events-none absolute left-2.5 text-[var(--mut)]" />
            <input type="search" aria-label="Search downloads" placeholder="Name, folder or account" value={query} onChange={(e) => setQuery(e.target.value)} className="field w-full !pl-8" />
          </label>
          {sorted.length > 0 && (
            <button className="btn" onClick={() => setConfirmClear(true)}>
              <Trash2 size={14} /> Clear history
            </button>
          )}
        </div>

        {sorted.length > 0 && (
          <div className="-mx-1 min-h-0 flex-1 overflow-y-auto px-1">
          <table aria-label="Downloads" className="w-full table-fixed text-left text-[12.5px]">
            <thead className="sticky top-0 z-[1] bg-[var(--panel)] text-[11.5px] text-[var(--faint)]">
              <tr>
                <th className="pb-2 font-medium">Name</th>
                <th className="w-[90px] pb-2 text-right font-medium">Size</th>
                <th className="w-[110px] pb-2 pl-4 font-medium">Status</th>
                <th className="hidden w-[100px] pb-2 text-right font-medium lg:table-cell">Speed</th>
                <th className="hidden w-[80px] pb-2 text-right font-medium lg:table-cell">Took</th>
                <th className="w-[130px] pb-2 text-right font-medium">Finished</th>
                <th className="w-[40px] pb-2" aria-label="Open" />
              </tr>
            </thead>
            <tbody className="tnum">
              {list.map((h) => {
                const ok = h.status === "success";
                return (
                  <tr key={h.id ?? `${h.jobId}-${h.at}`} className="group shadow-[inset_0_1px_0_var(--line)]">
                    <td className="py-2 pr-3">
                      <div className="flex min-w-0 items-center gap-2.5">
                        <FileIcon name={h.name} isDir={false} size={24} />
                        <div className="min-w-0">
                          <div className="truncate font-medium text-[var(--ink)]" title={h.name}>
                            {h.name}
                          </div>
                          <div className="truncate text-[11.5px] text-[var(--faint)]" title={h.error || h.dest}>
                            {h.status === "failed" && h.error ? <span className="text-[var(--err)]">{h.error}</span> : `${accountName(h.accountId)} · ${h.dest}`}
                          </div>
                        </div>
                      </div>
                    </td>
                    <td className="py-2 text-right text-[var(--ink-soft)]">{formatBytes(h.size)}</td>
                    <td className="py-2 pl-4">
                      <span className={`inline-flex items-center gap-1.5 ${ok ? "text-[var(--mut)]" : h.status === "failed" ? "text-[var(--err)]" : "text-[var(--faint)]"}`}>
                        {ok ? <Check size={12} strokeWidth={3} className="text-[var(--ok)]" /> : <X size={12} strokeWidth={3} />}
                        {ok ? "Completed" : h.status === "failed" ? "Failed" : "Cancelled"}
                      </span>
                    </td>
                    <td className="hidden py-2 text-right text-[var(--ink-soft)] lg:table-cell">{h.avgSpeed ? formatSpeed(h.avgSpeed) : "-"}</td>
                    <td className="hidden py-2 text-right text-[var(--mut)] lg:table-cell">{dur(h.durationMs)}</td>
                    <td className="py-2 text-right text-[var(--mut)]">{when(h.at)}</td>
                    <td className="py-2 text-right">
                      {ok && h.dest && (
                        <button
                          className="icon-btn opacity-0 transition-opacity group-hover:opacity-100 focus-visible:opacity-100"
                          onClick={() => void openInFileManager(h.dest)}
                          aria-label={`Show ${h.name} in folder`}
                          data-tip="Show in folder"
                        >
                          <FolderOpen size={14} />
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          </div>
        )}
        {sorted.length > 0 && list.length === 0 && <p className="py-6 text-center text-[12.5px] text-[var(--faint)]">Nothing matches.</p>}
      </div>

      {confirmClear && (
        <Dialog
          onClose={() => setConfirmClear(false)}
          tone="danger"
          icon={<Trash2 size={17} />}
          title="Clear download history?"
          subtitle={`${sorted.length} download${sorted.length === 1 ? "" : "s"}`}
          footer={
            <>
              <button className="btn" onClick={() => setConfirmClear(false)}>
                Cancel
              </button>
              <button
                className="btn danger-solid"
                onClick={() => {
                  clear();
                  setConfirmClear(false);
                }}
              >
                Clear
              </button>
            </>
          }
        >
          This removes the list and the totals. The downloaded files stay where they are.
        </Dialog>
      )}
    </div>
  );
}
