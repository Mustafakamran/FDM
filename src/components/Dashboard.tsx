import { isLocalReviewable, openLocalFile } from "../lib/local-review";
import { useToasts } from "../store/toast";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ArrowRight, ArrowDown, ArrowUp } from "lucide-react";
import { useShallow } from "zustand/react/shallow";
import { useApp } from "../store/app";
import { useStorage } from "../store/storage";
import { useTransfers } from "../store/transfers";
import { useHistory } from "../store/history";
import { useAccountMeta, accountLabel } from "../store/account-meta";
import { formatBytes, formatSpeed, formatEta } from "../lib/format";
import { placeTip, ringSegments } from "../lib/ring";
import { useNewFolders } from "../lib/use-new-folders";
import { isSharedLink } from "../lib/lane";
import { ProviderIcon, providerName } from "./icons";
import { SpeedTestAction, SpeedTestCard } from "./SpeedTestCard";
import { WeekChart } from "./WeekChart";
import { CountUp } from "./ui/CountUp";
import { Button, CardHead, PageHeader, Tile } from "./ui";
import { useHome, type WidgetId } from "../store/home";
import { HomeEditBar, HomeGrid } from "./home/HomeGrid";
import { ClockWidget, DiceWidget, MilestonesWidget, PinnedWidget, RecentDownloadsWidget, ReviewQueueWidget, SnakeWidget, StreakWidget, TicTacToeWidget } from "./home/HomeWidgets";


function greeting(d: Date) {
  const h = d.getHours();
  return h < 5 ? "Good evening" : h < 12 ? "Good morning" : h < 18 ? "Good afternoon" : "Good evening";
}

function etaText(sec: number) {
  const t = formatEta(sec > 0 ? sec : null);
  return t === "·" ? "" : `${t} left`;
}

/** Home - TimerOS's dashboard structure on FDM's data. */
export function Dashboard() {
  const { accounts, showTransfers, showNewFolders, showConnection, showDownloadHistory, selectAccount } = useApp(
    useShallow((s) => ({ accounts: s.accounts, showTransfers: s.showTransfers, showNewFolders: s.showNewFolders, showConnection: s.showConnection, showDownloadHistory: s.showDownloadHistory, selectAccount: s.selectAccount })),
  );
  const storage = useStorage((s) => s.byAccount);
  const fetchStorage = useStorage((s) => s.fetch);
  const meta = useAccountMeta((s) => s.byId);
  const jobs = useTransfers((s) => s.jobs);
  const queue = useTransfers((s) => s.queue);
  const history = useHistory((s) => s.items);
  const { count: newFolderCount, totalSize: newFolderSize, allSized } = useNewFolders();
  const [now] = useState(() => new Date());

  // Drop a render (or any viewable file) from Finder / Explorer onto Home to review it here.
  useEffect(() => {
    let off: (() => void) | undefined;
    let alive = true;
    void (async () => {
      try {
        const { getCurrentWebview } = await import("@tauri-apps/api/webview");
        const un = await getCurrentWebview().onDragDropEvent((ev) => {
          if (ev.payload.type !== "drop") return;
          const file = ev.payload.paths.find(isLocalReviewable);
          if (!file) {
            if (ev.payload.paths.length) useToasts.getState().push("FDM can't show that kind of file", "info");
            return;
          }
          void openLocalFile(file).catch((err) => useToasts.getState().push(`Couldn't open it: ${err instanceof Error ? err.message : String(err)}`, "error"));
        });
        if (alive) off = un;
        else un();
      } catch {
        /* not in the app (preview / tests) */
      }
    })();
    return () => {
      alive = false;
      off?.();
    };
  }, []);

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

  const [editing, setEditing] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const [narrow, setNarrow] = useState(false);
  useEffect(() => {
    const el = rootRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setNarrow(el.clientWidth < 900));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  useEffect(() => {
    if (narrow) setEditing(false);
  }, [narrow]);

  const render = (id: WidgetId): React.ReactNode => {
    switch (id) {
      case "tile-active":
        return (
          <Tile
            accent
            label="Active transfers"
            value={<CountUp value={active.length + queued} />}
            sub={active.length + queued > 0 ? `${downloading.length} down · ${uploading.length} up${queued ? ` · ${queued} queued` : ""}` : "none running"}
            onClick={() => showTransfers()}
          />
        );
      case "tile-storage":
        return <Tile label="Storage used" value={formatBytes(totalUsed)} sub={totalCap > 0 ? `of ${formatBytes(totalCap)}` : "across your accounts"} />;
      case "tile-recent":
        return (
          <Tile
            label="Recent folders"
            value={newFolderCount > 0 ? <CountUp value={newFolderCount} /> : "0"}
            sub={newFolderCount > 0 ? `${formatBytes(newFolderSize)}${allSized ? "" : "+"} to download` : "nothing new"}
            onClick={() => showNewFolders()}
          />
        );
      case "tile-today":
        return <Tile label="Downloaded today" value={formatBytes(todayBytes)} sub={`${today.length} files · ${formatBytes(allBytes)} all time`} />;
      case "transfers":
        return <ActiveTransfers jobs={active} speed={totalSpeed} eta={eta} onOpen={() => showTransfers()} />;
      case "week":
        return <WeekChart history={ok} now={now} onDetails={() => showDownloadHistory()} fill />;
      case "connection":
        return (
          <div className="ui-card flex min-h-0 flex-col overflow-hidden">
            <CardHead
              title="Connection"
              sub="Your internet speed"
              className="mb-3"
              actions={
                <>
                  <SpeedTestAction />
                  <Button variant="secondary" onClick={() => showConnection()} aria-label="Open connection details">
                    Details <ArrowRight size={14} />
                  </Button>
                </>
              }
            />
            <SpeedTestCard fill />
          </div>
        );
      case "storage":
        return (
          <StorageRing
            used={totalUsed}
            cap={totalCap}
            drives={realAccounts
              .map((a) => ({ id: a.id, label: accountLabel(meta[a.id]?.label, a), provider: a.provider, used: storage[a.id]?.used ?? 0, total: storage[a.id]?.total ?? 0 }))}
          />
        );
      case "accounts":
        return (
            <div className="ui-card overflow-y-auto">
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
        );
      case "recent-downloads":
        return <RecentDownloadsWidget />;
      case "pinned":
        return <PinnedWidget />;
      case "review":
        return <ReviewQueueWidget />;
      case "streak":
        return <StreakWidget />;
      case "milestones":
        return <MilestonesWidget />;
      case "clock":
        return <ClockWidget />;
      case "dice":
        return <DiceWidget />;
      case "snake":
        return <SnakeWidget />;
      case "tictactoe":
        return <TicTacToeWidget />;
      default:
        return null;
    }
  };

  return (
    <div ref={rootRef} className="scroll-fade flex h-full flex-col gap-[14px] overflow-y-auto pb-4 pl-1 pr-4 pt-3">
      <PageHeader
        title={<Greeting when={greeting(now)} />}
        sub={
          <>
            {now.toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long" })} · {providerLine}
          </>
        }
        actions={<HomeEditBar editing={editing} setEditing={setEditing} narrow={narrow} />}
      />
      <HomeGrid render={render} editing={editing} setEditing={setEditing} />
    </div>
  );
}

/** "Good evening, Mustafa" - click the name (or "Add your name") to set it. */
function Greeting({ when }: { when: string }) {
  const name = useHome((s) => s.userName);
  const setName = useHome((s) => s.setUserName);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(name);
  if (editing)
    return (
      <span className="inline-flex items-baseline gap-2">
        {when},{" "}
        <input
          autoFocus
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={() => {
            setName(draft);
            setEditing(false);
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter") (e.target as HTMLInputElement).blur();
            if (e.key === "Escape") {
              setDraft(name);
              setEditing(false);
            }
          }}
          placeholder="Your name"
          aria-label="Your name"
          maxLength={40}
          className="greet-input"
          style={{ width: `${Math.max(6, draft.length + 1)}ch` }}
        />
      </span>
    );
  return (
    <span>
      {when}
      {name ? (
        <>
          ,{" "}
          <button className="greet-name" onClick={() => { setDraft(name); setEditing(true); }} data-tip="Change your name">
            {name}
          </button>
        </>
      ) : (
        <button className="greet-add" onClick={() => { setDraft(""); setEditing(true); }}>
          Add your name
        </button>
      )}
    </span>
  );
}

type Job = ReturnType<typeof useTransfers.getState>["jobs"][number];

function ActiveTransfers({ jobs, speed, eta, onOpen }: { jobs: Job[]; speed: number; eta: number; onOpen: () => void }) {
  const accounts = useApp((s) => s.accounts);
  const shown = jobs.slice(0, 4);
  return (
    <div className="ui-card">
      <CardHead
        title="Active transfers"
        sub={
          jobs.length
            ? `${jobs.length} in progress${speed > 0 ? ` · ${formatSpeed(speed)}` : ""}${etaText(eta) ? ` · ${etaText(eta)}` : ""}`
            : "Live progress across all accounts"
        }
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

/** A drive's slice colour: your accent, deepest for the biggest drive, lighter down the list. */
function sliceColor(rank: number, count: number): string {
  const pct = count <= 1 ? 100 : Math.round(100 - (rank / (count - 1)) * 70);
  return `color-mix(in srgb, var(--acc) ${pct}%, var(--well))`;
}

/** Storage: one ring slice per drive (its share of all your capacity); hover a slice for that drive. */
function StorageRing({ drives, used, cap }: { drives: { id: string; label: string; provider: "drive" | "dropbox"; used: number; total: number }[]; used: number; cap: number }) {
  const R = 70;
  const C = 2 * Math.PI * R;
  const [shown, setShown] = useState(0);
  const [hover, setHover] = useState<number | null>(null);
  useEffect(() => {
    const t = requestAnimationFrame(() => setShown(1));
    return () => cancelAnimationFrame(t);
  }, []);
  // Biggest first, so the deepest shade leads round the ring.
  const sorted = [...drives].sort((x, y) => y.used - x.used);
  const segs = ringSegments(
    sorted.map((d) => d.used),
    cap,
    0,
  );
  const h = hover !== null ? sorted[hover] : null;
  const [tip, setTip] = useState<{ x: number; y: number } | null>(null);
  const tipRef = useRef<HTMLDivElement>(null);
  const [tipSize, setTipSize] = useState({ w: 0, h: 0 });
  // Measure the label so it can flip/clamp to stay inside the window.
  useLayoutEffect(() => {
    const el = tipRef.current;
    if (el && (el.offsetWidth !== tipSize.w || el.offsetHeight !== tipSize.h)) setTipSize({ w: el.offsetWidth, h: el.offsetHeight });
  });
  const tipPos = tip ? placeTip(tip.x, tip.y, tipSize.w, tipSize.h, window.innerWidth, window.innerHeight) : null;
  const usedShare = cap > 0 ? Math.min(1, used / cap) * shown : 0;
  return (
    <div className="ui-card flex flex-col overflow-hidden">
      <CardHead title="Storage" sub={cap > 0 ? `${formatBytes(used)} of ${formatBytes(cap)} · ${Math.round((used / cap) * 100)}% used` : "Capacity across your accounts"} />
      <div className="flex min-h-0 flex-1 items-center justify-center pt-2">
        <div className="relative aspect-square h-full max-h-[200px] min-h-[150px]">
          <svg viewBox="0 0 180 180" className="h-full w-full -rotate-90" onMouseLeave={() => setHover(null)}>
            {/* Free space: the rest of the ring, after the drives' slices. */}
            <circle cx="90" cy="90" r={R} fill="none" stroke="var(--well)" strokeWidth="16" strokeDasharray={`${Math.max(0, 1 - usedShare) * C} ${C}`} strokeDashoffset={-usedShare * C} />
            {segs.map((sg) => (
              <circle
                key={sorted[sg.index].id}
                cx="90"
                cy="90"
                r={R}
                fill="none"
                strokeWidth={hover === sg.index ? 20 : 16}
                strokeLinecap="butt"
                strokeDasharray={`${sg.length * C * shown} ${C}`}
                strokeDashoffset={-sg.start * C}
                className="cursor-default"
                style={{ stroke: sliceColor(sg.index, sorted.length), transition: "stroke-dasharray 1.1s var(--ease-out), stroke-width 0.15s ease, opacity 0.15s ease", opacity: hover === null || hover === sg.index ? 1 : 0.45 }}
                onMouseEnter={() => setHover(sg.index)}
                onMouseMove={(e) => setTip({ x: e.clientX, y: e.clientY })}
                onMouseLeave={() => setHover((h) => (h === sg.index ? null : h))}
              />
            ))}
          </svg>
          <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center px-8 text-center">
            <span className="tnum text-[24px] font-medium tracking-[-0.03em] text-[var(--ink)]">{formatBytes(used)}</span>
            <span className="text-[11.5px] text-[var(--mut)]">{cap > 0 ? `of ${formatBytes(cap)}` : "used"}</span>
          </div>
        </div>
      </div>
      {h && tip &&
        createPortal(
          <div ref={tipRef} className="ring-tip" style={{ left: tipPos!.left, top: tipPos!.top, visibility: tipSize.w ? "visible" : "hidden" }}>
            <span className="h-2.5 w-2.5 rounded-full" style={{ background: sliceColor(hover!, sorted.length) }} />
            <ProviderIcon provider={h.provider} size={13} />
            <span className="font-medium text-[var(--ink)]">{h.label}</span>
            <span className="tnum font-semibold text-[var(--ink)]">{formatBytes(h.used)}</span>
            <span className="tnum text-[var(--mut)]">{used > 0 ? `${Math.round((h.used / used) * 100)}%` : ""}</span>
          </div>,
          document.body,
        )}
    </div>
  );
}
