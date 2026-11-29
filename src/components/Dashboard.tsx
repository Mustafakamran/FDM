import { useEffect, useMemo, useState } from "react";
import { ArrowRight, ArrowDown, ArrowUp } from "lucide-react";
import { useShallow } from "zustand/react/shallow";
import { useApp } from "../store/app";
import { useStorage } from "../store/storage";
import { useTransfers } from "../store/transfers";
import { useHistory } from "../store/history";
import { useAccountMeta, accountLabel } from "../store/account-meta";
import { formatBytes, formatSpeed } from "../lib/format";
import { useNewFolders } from "../lib/use-new-folders";
import { isSharedLink } from "../lib/lane";
import { ProviderIcon, providerName } from "./icons";
import { SpeedTestCard } from "./SpeedTestCard";
import { CountUp } from "./ui/CountUp";
import { Button, CardHead, PageHeader, Tile } from "./ui";

const DAY = 86_400_000;

function greeting(d: Date) {
  const h = d.getHours();
  return h < 5 ? "Good evening" : h < 12 ? "Good morning" : h < 18 ? "Good afternoon" : "Good evening";
}

function etaText(sec: number) {
  if (!isFinite(sec) || sec <= 0) return "";
  if (sec < 60) return `${Math.round(sec)}s left`;
  if (sec < 3600) return `${Math.round(sec / 60)}m left`;
  return `${Math.floor(sec / 3600)}h ${Math.round((sec % 3600) / 60)}m left`;
}

/** Home - TimerOS's dashboard structure on FDM's data. */
export function Dashboard() {
  const { accounts, showTransfers, showNewFolders, selectAccount } = useApp(
    useShallow((s) => ({ accounts: s.accounts, showTransfers: s.showTransfers, showNewFolders: s.showNewFolders, selectAccount: s.selectAccount })),
  );
  const storage = useStorage((s) => s.byAccount);
  const fetchStorage = useStorage((s) => s.fetch);
  const meta = useAccountMeta((s) => s.byId);
  const jobs = useTransfers((s) => s.jobs);
  const queue = useTransfers((s) => s.queue);
  const history = useHistory((s) => s.items);
  const { count: newFolderCount, totalSize: newFolderSize, allSized } = useNewFolders();
  const [now] = useState(() => new Date());

  // Real accounts only - shared/linked drives piggyback a parent's login + quota.
  const realAccounts = useMemo(() => accounts.filter((a) => !isSharedLink(a.id)), [accounts]);
  useEffect(() => {
    for (const a of realAccounts) void fetchStorage(a);
  }, [realAccounts, fetchStorage]);

  const active = jobs.filter((j) => !j.finished && !j.cancelled);
  const downloading = active.filter((j) => j.kind !== "upload");
  const uploading = active.filter((j) => j.kind === "upload");
  const queued = queue.filter((q) => !q.paused).length;
  const totalSpeed = active.reduce((s, j) => s + Math.max(0, j.speed), 0);
  const doneBytes = active.reduce((s, j) => s + j.bytes, 0);
  const totalBytes = active.reduce((s, j) => s + Math.max(j.totalBytes, j.bytes), 0);
  const overall = totalBytes > 0 ? doneBytes / totalBytes : 0;
  const eta = totalSpeed > 0 ? (totalBytes - doneBytes) / totalSpeed : 0;

  const totalUsed = realAccounts.reduce((s, a) => s + (storage[a.id]?.used ?? 0), 0);
  const totalCap = realAccounts.reduce((s, a) => s + (storage[a.id]?.total ?? 0), 0);

  const ok = history.filter((h) => h.status === "success");
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const today = ok.filter((h) => h.at >= startOfToday);
  const todayBytes = today.reduce((s, h) => s + h.size, 0);
  const allBytes = ok.reduce((s, h) => s + h.size, 0);

  const drives = realAccounts.filter((a) => a.provider === "drive").length;
  const dropboxes = realAccounts.filter((a) => a.provider === "dropbox").length;
  const providerLine = [drives && `${drives} Google Drive`, dropboxes && `${dropboxes} Dropbox`].filter(Boolean).join(" · ") || "No accounts yet";

  return (
    <div className="scroll-fade flex h-full flex-col gap-[14px] overflow-y-auto pb-0 pl-1 pr-4 pt-3">
      <PageHeader
        title={greeting(now)}
        sub={
          <>
            {now.toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long" })} · {providerLine}
          </>
        }
      />

      {/* Stat tiles - the hero (accent) tile is the live download. */}
      <div className="grid grid-cols-3 gap-[14px] xl:grid-cols-5">
        <Tile
          accent
          label="Downloading now"
          value={totalSpeed > 0 ? formatSpeed(totalSpeed) : "Idle"}
          onClick={() => showTransfers("downloading")}
        >
          <div className="mt-auto">
            <div className="h-[6px] overflow-hidden rounded-full bg-[color-mix(in_srgb,var(--onacc)_14%,transparent)]">
              <div
                className="h-full rounded-full bg-[var(--onacc)] transition-[width] duration-700 ease-[var(--ease-out)]"
                style={{ width: `${Math.round(overall * 100)}%` }}
              />
            </div>
            <div className="t-s mt-[7px] text-right">
              {totalBytes > 0 ? `${formatBytes(doneBytes)} of ${formatBytes(totalBytes)}${eta ? ` · ${etaText(eta)}` : ""}` : "Nothing in progress"}
            </div>
          </div>
        </Tile>
        <Tile
          label="Active transfers"
          value={<CountUp value={active.length + queued} />}
          sub={active.length + queued > 0 ? `${downloading.length} down · ${uploading.length} up${queued ? ` · ${queued} queued` : ""}` : "none running"}
          onClick={() => showTransfers()}
        />
        <Tile label="Storage used" value={formatBytes(totalUsed)} sub={totalCap > 0 ? `of ${formatBytes(totalCap)}` : "across your accounts"} />
        <Tile
          label="Recent folders"
          value={newFolderCount > 0 ? <CountUp value={newFolderCount} /> : "0"}
          sub={newFolderCount > 0 ? `${formatBytes(newFolderSize)}${allSized ? "" : "+"} to download` : "nothing new"}
          onClick={() => showNewFolders()}
        />
        <Tile label="Downloaded today" value={formatBytes(todayBytes)} sub={`${today.length} files · ${formatBytes(allBytes)} all time`} />
      </div>

      {/* TimerOS dash grid: wide left column, narrow right column */}
      <div className="grid min-h-0 grid-cols-1 gap-[14px] xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <div className="flex min-w-0 flex-col gap-[14px]">
          <ActiveTransfers jobs={active} onOpen={() => showTransfers()} />
          <LastSevenDays history={ok} now={now} />
          <div className="ui-card">
            <CardHead title="Connection" sub="Your internet speed" className="mb-3" />
            <SpeedTestCard />
          </div>
        </div>
        <div className="flex min-w-0 flex-col gap-[14px]">
          <StorageRing used={totalUsed} cap={totalCap} />
          <div className="ui-card">
            <CardHead title="Accounts" sub="Storage across your connected clouds" className="mb-2" />
            <div className="flex flex-col">
              {realAccounts.length === 0 && <div className="py-6 text-center text-[13px] text-[var(--mut)]">Connect a Google Drive or Dropbox account to start.</div>}
              {realAccounts.map((a) => {
                const st = storage[a.id];
                const pct = st && st.total > 0 ? Math.min(100, (st.used / st.total) * 100) : 0;
                return (
                  <button
                    key={a.id}
                    onClick={() => selectAccount(a.id)}
                    className="flex items-center gap-[10px] rounded-[var(--r-ctl)] p-2 text-left transition-colors hover:bg-[var(--hover)]"
                  >
                    <span className="flex h-[30px] w-[30px] shrink-0 items-center justify-center rounded-[var(--r-sm)] bg-[var(--well)]">
                      <ProviderIcon provider={a.provider} size={16} />
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-[14px] font-medium text-[var(--ink)]">{accountLabel(meta[a.id]?.label, a)}</div>
                      <div className="mt-[6px] h-1 overflow-hidden rounded-full bg-[var(--well)]">
                        <div className="h-full rounded-full bg-[var(--acc)] transition-[width] duration-1000 ease-[var(--ease-out)]" style={{ width: `${pct}%` }} />
                      </div>
                    </div>
                    <div className="shrink-0 text-right">
                      <div className="tnum text-[13.5px] font-semibold text-[var(--ink)]">{st ? formatBytes(st.used) : "-"}</div>
                      <div className="text-[11.5px] text-[var(--mut)]">{st && st.total > 0 ? `${Math.round(pct)}% of ${formatBytes(st.total)}` : providerName(a.provider)}</div>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

type Job = ReturnType<typeof useTransfers.getState>["jobs"][number];

function ActiveTransfers({ jobs, onOpen }: { jobs: Job[]; onOpen: () => void }) {
  const accounts = useApp((s) => s.accounts);
  const shown = jobs.slice(0, 4);
  return (
    <div className="ui-card">
      <CardHead
        title="Active transfers"
        sub={jobs.length ? `${jobs.length} in progress across your accounts` : "Live progress across all accounts"}
        actions={
          <Button variant="secondary" onClick={onOpen}>
            View all <ArrowRight size={14} />
          </Button>
        }
        className="mb-3"
      />
      {shown.length === 0 ? (
        <div className="flex h-[92px] items-center justify-center rounded-[var(--r-inner)] bg-[var(--well)] text-[13px] text-[var(--mut)] shadow-[inset_0_0_0_1px_var(--edge)]">
          Nothing downloading right now.
        </div>
      ) : (
        <div className="flex flex-col gap-[6px]">
          {shown.map((j) => {
            const pct = j.totalBytes > 0 ? Math.min(100, (j.bytes / j.totalBytes) * 100) : 0;
            const acct = accounts.find((a) => a.id === j.accountId);
            return (
              <div key={j.jobId} className="flex items-center gap-[10px] rounded-[var(--r-ctl)] px-2 py-[7px]">
                <span className="flex h-[30px] w-[30px] shrink-0 items-center justify-center rounded-[var(--r-sm)] bg-[var(--well)] text-[var(--mut)]">
                  {acct ? <ProviderIcon provider={acct.provider} size={15} /> : j.kind === "upload" ? <ArrowUp size={15} /> : <ArrowDown size={15} />}
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex items-baseline justify-between gap-3">
                    <span className="truncate text-[14px] font-medium text-[var(--ink)]">{j.name}</span>
                    <span className="tnum shrink-0 text-[12.5px] text-[var(--mut)]">
                      {j.speed > 0 ? formatSpeed(j.speed) : ""} <span className="ml-1 font-semibold text-[var(--ink)]">{Math.round(pct)}%</span>
                    </span>
                  </div>
                  <div className="mt-[7px] h-1 overflow-hidden rounded-full bg-[var(--well)]">
                    <div className="h-full rounded-full bg-[var(--acc)] transition-[width] duration-700 ease-[var(--ease-out)]" style={{ width: `${pct}%` }} />
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

function LastSevenDays({ history, now }: { history: { at: number; size: number }[]; now: Date }) {
  const days = useMemo(() => {
    const start = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    return Array.from({ length: 7 }, (_, i) => {
      const from = start - (6 - i) * DAY;
      const bytes = history.filter((h) => h.at >= from && h.at < from + DAY).reduce((s, h) => s + h.size, 0);
      return { label: new Date(from).toLocaleDateString(undefined, { weekday: "short" }), bytes, today: i === 6 };
    });
  }, [history, now]);
  const max = Math.max(1, ...days.map((d) => d.bytes));
  const total = days.reduce((s, d) => s + d.bytes, 0);
  // Animate bars up from zero on mount.
  const [grown, setGrown] = useState(false);
  useEffect(() => {
    const t = requestAnimationFrame(() => setGrown(true));
    return () => cancelAnimationFrame(t);
  }, []);

  return (
    <div className="ui-card">
      <CardHead title="Last 7 days" sub={`${formatBytes(total)} downloaded this week`} className="mb-4" />
      <div className="relative h-[190px]">
        {/* dashed gridlines */}
        {[0, 1, 2, 3].map((g) => (
          <div key={g} className="absolute inset-x-0 border-t border-dashed border-[var(--edge)]" style={{ top: `${(g / 3) * 100}%` }} />
        ))}
        <div className="absolute inset-0 flex items-end gap-[14px] px-2">
          {days.map((d) => (
            <div key={d.label} className="group flex h-full flex-1 flex-col items-center justify-end">
              <span className="tnum mb-1.5 text-[11.5px] text-[var(--mut)] opacity-0 transition-opacity group-hover:opacity-100">{d.bytes ? formatBytes(d.bytes) : "0"}</span>
              <div
                className={`w-full max-w-[56px] rounded-[7px] transition-[height] duration-[950ms] ease-[var(--ease-out)] ${d.bytes ? "bg-[var(--acc)]" : "bg-[var(--well)]"}`}
                style={{ height: grown ? `${Math.max(d.bytes ? 4 : 2, (d.bytes / max) * 100)}%` : "0%", opacity: d.today ? 1 : 0.82 }}
              />
            </div>
          ))}
        </div>
      </div>
      <div className="mt-2.5 flex gap-[14px] px-2">
        {days.map((d) => (
          <span key={d.label} className={`flex-1 text-center text-[12px] ${d.today ? "font-semibold text-[var(--ink)]" : "text-[var(--mut)]"}`}>
            {d.label}
          </span>
        ))}
      </div>
    </div>
  );
}

function StorageRing({ used, cap }: { used: number; cap: number }) {
  const pct = cap > 0 ? Math.min(1, used / cap) : 0;
  const R = 72;
  const C = 2 * Math.PI * R;
  const [shown, setShown] = useState(0);
  useEffect(() => {
    const t = requestAnimationFrame(() => setShown(pct));
    return () => cancelAnimationFrame(t);
  }, [pct]);
  return (
    <div className="ui-card">
      <CardHead title="Storage" sub={cap > 0 ? `${Math.round(pct * 100)}% of total capacity` : "Capacity across your accounts"} />
      <div className="flex justify-center py-5">
        <div className="relative h-[180px] w-[180px]">
          <svg viewBox="0 0 180 180" className="h-full w-full -rotate-90">
            <circle cx="90" cy="90" r={R} fill="none" stroke="var(--well)" strokeWidth="14" />
            <circle
              cx="90"
              cy="90"
              r={R}
              fill="none"
              stroke="var(--acc)"
              strokeWidth="14"
              strokeLinecap="round"
              strokeDasharray={C}
              strokeDashoffset={C * (1 - shown)}
              style={{ transition: "stroke-dashoffset 1.1s var(--ease-out)" }}
            />
          </svg>
          <div className="absolute inset-0 flex flex-col items-center justify-center">
            <div className="tnum text-[26px] font-medium tracking-[-0.03em] text-[var(--ink)]">{formatBytes(used)}</div>
            <div className="text-[12.5px] text-[var(--mut)]">{cap > 0 ? `of ${formatBytes(cap)}` : "used"}</div>
          </div>
        </div>
      </div>
    </div>
  );
}
