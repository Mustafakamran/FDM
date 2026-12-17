import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { X, Check, AlertCircle, AlertTriangle, RefreshCw, Ban, Clock, Pause, Play, Globe, ArrowDown, ArrowUp, ArrowDownUp, ExternalLink, Maximize2 } from "lucide-react";
import { useTransfers, type QueueItem, type BlockKind } from "../store/transfers";
import { openInFileManager } from "../lib/tauri/commands";
import { useHistory, type HistoryEntry } from "../store/history";
import { useApp } from "../store/app";
import { useAccountMeta, accountLabel } from "../store/account-meta";
import { useSettings } from "../store/settings";
import { fileType } from "../lib/file-types";
import { laneOf } from "../lib/lane";
import { formatBytes, formatSpeed, formatEta } from "../lib/format";
import { DOCK_SPOTS, spotRect, type DockSpot } from "../lib/dock-spots";
import { useDockDrag } from "../lib/use-dock-drag";
import type { JobStatus } from "../lib/tauri/commands";

/** Join a folder + leaf with the folder's own separator (handles Windows paths). */
const joinDock = (dir: string, name: string) =>
  dir.endsWith("/") || dir.endsWith("\\") ? dir + name : dir + (dir.includes("\\") && !dir.includes("/") ? "\\" : "/") + name;

/** Short fix hint per block kind, shown on a "needs attention" transfer. */
const BLOCK_HINT: Record<BlockKind, string> = {
  disk: "Free up disk space, then Retry",
  network: "Network problem - will retry",
  auth: "Account access issue - reconnect, then Retry",
  rate: "Rate-limited - will retry",
  unknown: "Paused after an error - Retry when ready",
};

/** id → display label, so rows look up account names without scanning `accounts`. */
type LabelOf = (accountId: string) => string;

type Tab = "all" | "active" | "completed" | "failed";
const TABS: { key: Tab; label: string }[] = [
  { key: "all", label: "All" },
  { key: "active", label: "Active" },
  { key: "completed", label: "Done" },
  { key: "failed", label: "Failed" },
];

const ROW = "group relative flex items-center gap-[10px] rounded-[var(--r-ctl)] px-2 py-[8px] transition-colors hover:bg-[var(--hover)]";
const ACT = "grid h-7 w-7 shrink-0 place-items-center rounded-[var(--r-sm)] text-[var(--mut)] transition hover:bg-[var(--hover)]";

/** Account (primary lane) or "Web" (secondary lane) chip. */
function LaneChip({ accountId, labelOf }: { accountId: string; labelOf: LabelOf }) {
  const web = laneOf(accountId) === "secondary";
  return (
    <span className="chip h-[17px] max-w-[110px] shrink-0 gap-1 truncate px-1.5 text-[10.5px]">
      {web && <Globe size={9} className="shrink-0" />}
      <span className="truncate">{web ? "Web" : labelOf(accountId)}</span>
    </span>
  );
}

/** File-type tile with a small up/down direction badge. */
function Tile({ name, upload, dim }: { name: string; upload?: boolean; dim?: boolean }) {
  const ft = fileType(name, false);
  const Dir = upload ? ArrowUp : ArrowDown;
  return (
    <span className="relative grid h-[34px] w-[34px] shrink-0 place-items-center rounded-[var(--r-ctl)] bg-[var(--well)]">
      <ft.Icon size={16} style={{ color: ft.color }} className={dim ? "opacity-55" : ""} />
      <span className="absolute -bottom-[3px] -right-[3px] grid h-[15px] w-[15px] place-items-center rounded-full bg-[var(--raised)] text-[var(--mut)] shadow-[var(--shadow-ring)]">
        <Dir size={9} strokeWidth={2.5} />
      </span>
    </span>
  );
}

/** Thin progress rail under a row's name. */
function Bar({ pct, color = "var(--acc)" }: { pct: number; color?: string }) {
  return (
    <div className="mt-[6px] h-1 overflow-hidden rounded-full bg-[var(--well)]">
      <div className="h-full rounded-full transition-[width] duration-700 ease-[var(--ease-out)]" style={{ width: `${pct}%`, background: color }} />
    </div>
  );
}

function RowShell({ tile, name, chip, bar, sub, end, actions }: { tile: ReactNode; name: string; chip: ReactNode; bar?: ReactNode; sub: ReactNode; end: ReactNode; actions?: ReactNode }) {
  return (
    <div className={ROW}>
      {tile}
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-1.5">
          <span className="min-w-0 truncate text-[13.5px] font-medium text-[var(--ink)]" title={name}>
            {name}
          </span>
          {chip}
        </div>
        {bar}
        <div className="tnum mt-[5px] truncate text-[12px] leading-tight text-[var(--mut)]">{sub}</div>
      </div>
      <span className="flex min-w-[34px] shrink-0 justify-end group-hover:hidden">{end}</span>
      {actions && <span className="hidden shrink-0 items-center group-hover:flex">{actions}</span>}
    </div>
  );
}

const QueueRow = memo(function QueueRow({ q, position, labelOf }: { q: QueueItem; position: number; labelOf: LabelOf }) {
  const removeQueued = useTransfers((s) => s.removeQueued);
  const resumePaused = useTransfers((s) => s.resumePaused);
  const gated = !!q.autoPaused && !q.paused;
  const blocked = !!q.blocked;
  const Icon = blocked ? AlertTriangle : q.paused ? Pause : Clock;
  const label = blocked
    ? q.nextRetryAt
      ? `Retrying soon - ${BLOCK_HINT[q.blockedKind ?? "unknown"]}`
      : BLOCK_HINT[q.blockedKind ?? "unknown"]
    : gated
      ? "Waiting for Drive/Dropbox…"
      : q.paused
        ? `Paused · ${formatBytes(q.resumedBytes ?? 0)} done`
        : q.resumedBytes
          ? `Resuming · ${formatBytes(q.resumedBytes)} done`
          : `Queued · #${position}`;
  return (
    <RowShell
      tile={<Tile name={q.item.name} dim />}
      name={q.item.name}
      chip={<LaneChip accountId={q.accountId} labelOf={labelOf} />}
      sub={
        <span className={`flex items-center gap-1 ${blocked ? "text-[var(--warn)]" : ""}`} title={q.blockedError}>
          <Icon size={11} className="shrink-0" /> <span className="truncate">{label}</span>
        </span>
      }
      end={
        blocked && !q.nextRetryAt ? (
          <button onClick={() => resumePaused(q.id)} className="btn h-[26px] px-2 text-[11.5px] text-[var(--warn)]">
            <RefreshCw size={11} /> Retry
          </button>
        ) : (
          <Clock size={14} className="text-[var(--faint)]" />
        )
      }
      actions={
        <>
          {q.paused && !blocked && (
            <button onClick={() => resumePaused(q.id)} aria-label={`Resume ${q.item.name}`} data-tip="Resume" className={`${ACT} hover:text-[var(--ink)]`}>
              <Play size={13} />
            </button>
          )}
          {blocked && !q.nextRetryAt && (
            <button onClick={() => resumePaused(q.id)} aria-label={`Retry ${q.item.name}`} data-tip="Retry" className={`${ACT} hover:text-[var(--ink)]`}>
              <RefreshCw size={13} />
            </button>
          )}
          <button onClick={() => removeQueued(q.id)} aria-label={`Remove ${q.item.name}`} data-tip="Remove from queue" className={`${ACT} hover:text-[var(--err)]`}>
            <X size={14} />
          </button>
        </>
      }
    />
  );
});

function pct(j: JobStatus): number {
  if (j.finished && j.success) return 100;
  if (j.totalBytes > 0) return Math.min(100, Math.round((j.bytes / j.totalBytes) * 100));
  return 0;
}

// listJobs() returns a freshly-deserialized JobStatus for every job on every 1s
// tick even when nothing changed, so a bare memo() would re-render anyway.
// Compare the rendered fields so idle rows skip re-render while active ones update.
function jobRowPropsEqual(prev: { job: JobStatus; labelOf: LabelOf }, next: { job: JobStatus; labelOf: LabelOf }): boolean {
  return (
    prev.labelOf === next.labelOf &&
    prev.job.jobId === next.job.jobId &&
    prev.job.bytes === next.job.bytes &&
    prev.job.totalBytes === next.job.totalBytes &&
    prev.job.speed === next.job.speed &&
    prev.job.finished === next.job.finished &&
    prev.job.success === next.job.success &&
    prev.job.cancelled === next.job.cancelled &&
    prev.job.error === next.job.error &&
    prev.job.eta === next.job.eta
  );
}

const Row = memo(function Row({ job, labelOf }: { job: JobStatus; labelOf: LabelOf }) {
  const cancel = useTransfers((s) => s.cancel);
  const pause = useTransfers((s) => s.pause);
  const dismissUpload = useTransfers((s) => s.dismissUpload);
  const p = pct(job);
  const active = !job.finished && !job.cancelled;
  const isUpload = job.kind === "upload";
  const failed = job.finished && !job.success && !job.cancelled;
  const isTorrent = job.accountId === "torrent";
  const peers = job.peers ?? -1;
  const peerStr = peers >= 0 ? ` · ${peers} peer${peers === 1 ? "" : "s"}` : "";

  const sub = active ? (
    isTorrent && job.totalBytes <= 0 ? (
      <span>Connecting…{peerStr}</span>
    ) : (
      <>
        {formatBytes(job.bytes)} of {formatBytes(job.totalBytes || job.bytes)}
        {job.speed > 0 ? ` · ${formatSpeed(job.speed)}` : ""}
        {formatEta(job.eta) !== "·" ? ` · ${formatEta(job.eta)} left` : ""}
        {isTorrent ? peerStr : ""}
      </>
    )
  ) : job.cancelled ? (
    "Cancelled"
  ) : failed ? (
    <span className="text-[var(--err)]" title={job.error}>
      {job.error || "Failed"}
    </span>
  ) : (
    `${isUpload ? "Uploaded" : "Downloaded"} · ${formatBytes(job.totalBytes || job.bytes)}`
  );

  const end = job.cancelled ? (
    <Ban size={15} className="text-[var(--faint)]" />
  ) : job.finished && job.success ? (
    <span className="grid h-[20px] w-[20px] place-items-center rounded-full bg-[var(--acc)] text-[var(--onacc)]">
      <Check size={12} strokeWidth={2.75} />
    </span>
  ) : failed ? (
    <AlertCircle size={16} className="text-[var(--err)]" />
  ) : (
    <span className="tnum text-[12.5px] font-semibold text-[var(--ink)]">{p}%</span>
  );

  const actions = active ? (
    <>
      {!isUpload && (
        <button onClick={() => pause(job.jobId)} aria-label={`Pause ${job.name}`} data-tip="Pause" className={`${ACT} hover:text-[var(--ink)]`}>
          <Pause size={13} />
        </button>
      )}
      <button onClick={() => cancel(job.jobId)} aria-label={`Cancel ${job.name}`} data-tip="Cancel" className={`${ACT} hover:text-[var(--err)]`}>
        <X size={14} />
      </button>
    </>
  ) : isUpload ? (
    <button onClick={() => dismissUpload(job.jobId)} aria-label={`Dismiss ${job.name}`} data-tip="Dismiss" className={`${ACT} hover:text-[var(--ink)]`}>
      <X size={14} />
    </button>
  ) : job.finished && job.success && job.dest && job.name ? (
    <button onClick={() => void openInFileManager(joinDock(job.dest, job.name))} aria-label={`Open ${job.name}`} data-tip="Open file" className={`${ACT} hover:text-[var(--ink)]`}>
      <ExternalLink size={13} />
    </button>
  ) : undefined;

  return (
    <RowShell
      tile={<Tile name={job.name} upload={isUpload} />}
      name={job.name}
      chip={<LaneChip accountId={job.accountId} labelOf={labelOf} />}
      bar={active ? <Bar pct={p} /> : undefined}
      sub={sub}
      end={end}
      actions={actions}
    />
  );
}, jobRowPropsEqual);

/** Finished transfer from persisted history (completed/failed/cancelled) -
 *  mirrors what the full Transfers screen shows so the drawer isn't empty after
 *  jobs settle out of memory. */
const HistoryRow = memo(function HistoryRow({ h, labelOf, upload }: { h: HistoryEntry; labelOf: LabelOf; upload?: boolean }) {
  const ok = h.status === "success";
  const failed = h.status === "failed";
  return (
    <RowShell
      tile={<Tile name={h.name} upload={upload} />}
      name={h.name}
      chip={<LaneChip accountId={h.accountId} labelOf={labelOf} />}
      sub={
        ok ? (
          `${upload ? "Uploaded" : "Downloaded"} · ${formatBytes(h.size)}`
        ) : failed ? (
          <span className="text-[var(--err)]" title={h.error}>
            {h.error || "Failed"}
          </span>
        ) : (
          `Cancelled · ${formatBytes(h.size)}`
        )
      }
      end={
        ok ? (
          <span className="grid h-[20px] w-[20px] place-items-center rounded-full bg-[var(--well)] text-[var(--ink)]">
            <Check size={12} strokeWidth={2.75} />
          </span>
        ) : failed ? (
          <AlertCircle size={16} className="text-[var(--err)]" />
        ) : (
          <Ban size={15} className="text-[var(--faint)]" />
        )
      }
      actions={
        ok && h.dest && h.name ? (
          <button onClick={() => void openInFileManager(joinDock(h.dest, h.name))} aria-label={`Open ${h.name}`} data-tip="Open file" className={`${ACT} hover:text-[var(--ink)]`}>
            <ExternalLink size={13} />
          </button>
        ) : undefined
      }
    />
  );
});

/** Small progress ring for the collapsed pill (null = idle/indeterminate). */
function PillRing({ pct, warn }: { pct: number | null; warn: boolean }) {
  const R = 12;
  const C = 2 * Math.PI * R;
  return (
    <span className="relative grid h-[30px] w-[30px] shrink-0 place-items-center">
      {pct !== null && (
        <svg viewBox="0 0 28 28" className="absolute inset-0 -rotate-90">
          <circle cx="14" cy="14" r={R} fill="none" stroke="var(--well)" strokeWidth="2.5" />
          <circle
            cx="14"
            cy="14"
            r={R}
            fill="none"
            stroke="var(--acc)"
            strokeWidth="2.5"
            strokeLinecap="round"
            strokeDasharray={`${(C * pct) / 100} ${C}`}
            style={{ transition: "stroke-dasharray 0.6s var(--ease-out)" }}
          />
        </svg>
      )}
      {warn ? (
        <AlertTriangle size={13} className="text-[var(--warn)]" />
      ) : pct !== null ? (
        <ArrowDown size={13} strokeWidth={2.25} className="text-[var(--ink)]" />
      ) : (
        <ArrowDownUp size={15} className="text-[var(--ink)]" />
      )}
    </span>
  );
}

const MORPH = "0.46s var(--side-ease)";
const PILL_H = 34;

/**
 * How the drawer hangs at each spot. `shell` is the side it's pinned by, so it opens away from it;
 * `card` pins the open card the same way (it doesn't reflow while the shell grows); `pill` is where
 * the button rides - always along the card's bottom row.
 */
const HANG: Record<DockSpot, { shell: string; card: string; pill: string }> = {
  "bottom-left": { shell: "bottom-0 left-0", card: "bottom-0 left-0", pill: "bottom-0 left-0" },
  "bottom-center": { shell: "bottom-0 left-1/2 -translate-x-1/2", card: "bottom-0 left-1/2 -translate-x-1/2", pill: "bottom-0 left-1/2 -translate-x-1/2" },
  "bottom-right": { shell: "bottom-0 right-0", card: "bottom-0 right-0", pill: "bottom-0 right-0" },
  "middle-right": { shell: "right-0 top-1/2 -translate-y-1/2", card: "right-0 top-1/2 -translate-y-1/2", pill: "bottom-0 right-0" },
};

/**
 * Floating Transfers drawer. ONE surface that morphs between two states:
 *
 *  - Pill (closed): a live status capsule - progress ring, active count and speed
 *    while transferring; a quiet button when idle.
 *  - Card (open): the full drawer - downloads active + queued, uploads, recent
 *    history, with All/Active/Done/Failed segments.
 *
 * Drag the pill to dock it at one of four spots (lib/dock-spots); it sticks to the closest and is
 * remembered. The shell animates its own width/height/radius between the measured pill and card
 * sizes, opening away from the edge it's docked to (HANG), while the two contents cross-fade. Closes on click-outside / Esc;
 * forced open while an app file is dragged (it's the drop target). Hidden on the
 * Transfers screen (which has the full table); mounted in AppShell.
 */
export function DownloadsDock() {
  const jobs = useTransfers((s) => s.jobs);
  const queue = useTransfers((s) => s.queue);
  const uploads = useTransfers((s) => s.uploads);
  const dragActive = useTransfers((s) => s.dragActive);
  const history = useHistory((s) => s.items);
  const uploadHistory = useHistory((s) => s.uploads);
  const accounts = useApp((s) => s.accounts);
  const meta = useAccountMeta((s) => s.byId);
  const showTransfers = useApp((s) => s.showTransfers);
  // Display names (renames + capitalisation) - the same labels as the sidebar.
  const labelOf = useMemo<LabelOf>(() => {
    const byId = new Map(accounts.map((a) => [a.id, accountLabel(meta[a.id]?.label, a)]));
    return (id: string) => byId.get(id) ?? id;
  }, [accounts, meta]);
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<Tab>("all");
  const showDrawer = useSettings((s) => s.showTransferDrawer);
  const retryAllBlocked = useTransfers((s) => s.retryAllBlocked);

  const expanded = open || dragActive;
  // The card stays mounted through the closing morph, then unmounts.
  const [cardMounted, setCardMounted] = useState(false);
  const shellRef = useRef<HTMLDivElement>(null);
  const pillRef = useRef<HTMLDivElement>(null);
  const cardRef = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);
  // Every hook stays above the "hidden in Settings" return below, or toggling it crashes React.
  const pillWRef = useRef(110);
  const frameRef = useRef<HTMLDivElement>(null);
  const { area, spot, target, handle } = useDockDrag(frameRef, shellRef, () => setOpen((o) => !o));
  // Docked along the bottom left / centre, the file selection bar moves up to clear it.
  const lift = showDrawer && (spot === "bottom-left" || spot === "bottom-center");
  useEffect(() => {
    if (!lift) return;
    document.documentElement.style.setProperty("--dock-lift", `${PILL_H + 12}px`);
    return () => void document.documentElement.style.removeProperty("--dock-lift");
  }, [lift]);

  // Mount the card on open; unmount it once the closing morph has finished (a
  // timer, not transitionend - that never fires under reduced motion).
  useEffect(() => {
    if (expanded) {
      setCardMounted(true);
      return;
    }
    const t = window.setTimeout(() => setCardMounted(false), 520);
    return () => window.clearTimeout(t);
  }, [expanded]);

  // Track the size of whichever face is showing; the shell transitions to it.
  useLayoutEffect(() => {
    const measure = () => {
      const el = expanded ? cardRef.current : pillRef.current;
      if (el) setSize((s) => (s && s.w === el.offsetWidth && s.h === el.offsetHeight ? s : { w: el.offsetWidth, h: el.offsetHeight }));
    };
    measure();
    const ro = new ResizeObserver(measure);
    if (pillRef.current) ro.observe(pillRef.current);
    if (cardRef.current) ro.observe(cardRef.current);
    return () => ro.disconnect();
  }, [expanded, cardMounted, showDrawer]);

  // Popover semantics: click anywhere else or Esc closes it.
  useEffect(() => {
    if (!open) return;
    const down = (e: MouseEvent) => {
      if (!shellRef.current?.contains(e.target as Node)) setOpen(false);
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !e.defaultPrevented) setOpen(false);
    };
    document.addEventListener("mousedown", down, true);
    document.addEventListener("keydown", key);
    return () => {
      document.removeEventListener("mousedown", down, true);
      document.removeEventListener("keydown", key);
    };
  }, [open]);

  const blockedCount = queue.filter((q) => q.blocked && !q.nextRetryAt).length;
  const isActive = (j: JobStatus) => !j.finished && !j.cancelled;
  const activeJobs = jobs.filter(isActive);
  const activeUploads = uploads.filter(isActive);
  const queuedCount = queue.filter((q) => !q.paused).length;
  const activeCount = activeJobs.length + activeUploads.length + queuedCount;
  const activeAll = [...activeJobs, ...activeUploads];
  const totalSpeed = activeAll.reduce((s, j) => s + Math.max(0, j.speed), 0);
  // Aggregate progress across live transfers with a known size.
  const sized = activeAll.filter((j) => j.totalBytes > 0);
  const aggPct = sized.length
    ? Math.min(100, (sized.reduce((s, j) => s + j.bytes, 0) / sized.reduce((s, j) => s + j.totalBytes, 0)) * 100)
    : activeAll.length
      ? 0
      : null;

  // The drawer is a PERSISTENT feature; hidden entirely only via Settings.
  if (!showDrawer) return null;

  // Finished transfers come from persisted HISTORY (like the Transfers screen),
  // not the in-memory jobs array (which drops jobs once they settle) - plus any
  // finished uploads (uploads aren't persisted to history).
  const histCompleted = history.filter((h) => h.status === "success");
  const histFailed = history.filter((h) => h.status === "failed");
  // Finished uploads from the persisted upload history (they used to vanish
  // from memory once toasted).
  const upDone = uploadHistory;
  const completedCount = histCompleted.length + upDone.filter((u) => u.status === "success").length;
  const failedCount = histFailed.length + upDone.filter((u) => u.status === "failed").length;

  // Which sections to render for the active tab.
  const showActive = tab === "all" || tab === "active";
  const dlRows = showActive ? activeJobs : [];
  const ulRows = showActive ? activeUploads : [];
  const queueRows = showActive ? queue : [];
  const historyRows = tab === "completed" ? histCompleted : tab === "failed" ? histFailed : tab === "all" ? history : [];
  const upDoneRows = tab === "completed" ? upDone.filter((u) => u.status === "success") : tab === "failed" ? upDone.filter((u) => u.status === "failed") : tab === "all" ? upDone : [];
  const empty = dlRows.length === 0 && ulRows.length === 0 && queueRows.length === 0 && historyRows.length === 0 && upDoneRows.length === 0;

  const summary =
    activeCount > 0
      ? `${activeAll.length > 0 ? `${activeAll.length} transferring` : `${activeCount} queued`}${totalSpeed > 0 ? ` · ${formatSpeed(totalSpeed)}` : ""}`
      : completedCount > 0
        ? `All done · ${completedCount} completed`
        : "Nothing transferring";

  // Pill label: live status, or nothing at all when idle (icon-only button).
  const pillLabel =
    blockedCount > 0
      ? `${blockedCount} need${blockedCount > 1 ? "" : "s"} attention`
      : activeAll.length > 0
        ? `${activeAll.length} active${totalSpeed > 0 ? ` · ${formatSpeed(totalSpeed)}` : ""}`
        : queuedCount > 0
          ? `${queuedCount} queued`
          : null;

  const showCard = expanded || cardMounted;

  // The corner slot keeps the pill's width (measured with it), even while the card is open.
  if (!expanded && size) pillWRef.current = size.w;
  const pillW = pillWRef.current;
  const pillSize = { w: pillW, h: PILL_H };
  const hang = HANG[spot];
  const centred = spot === "bottom-center";
  return (
    <>
    {/* While dragging: the four spots, the one it would land on lit up. */}
    {target &&
      DOCK_SPOTS.map((s) => (
        <div
          key={s}
          aria-hidden
          data-dock-spot={s}
          className={`dock-spot pointer-events-none fixed z-[59] ${s === target ? "is-target" : ""}`}
          style={{ ...spotRect(s, area, pillSize), width: pillW, height: PILL_H }}
        />
      ))}
    <div ref={frameRef} data-dock={spot} className="fixed z-[60]" style={{ ...spotRect(spot, area, pillSize), width: pillW, height: PILL_H }}>
    <div
      ref={shellRef}
      data-transfer-drop
      className={`absolute ${hang.shell} overflow-hidden motion-reduce:!transition-none ${
        expanded ? "bg-[var(--panel)]" : "bg-[var(--raised)] hover:bg-[var(--panel)]"
      } ${
        dragActive
          ? "shadow-[inset_0_0_0_2px_var(--acc),var(--shadow-pop)]"
          : "shadow-[var(--shadow-pop)]"
      }`}
      style={{
        width: size?.w,
        height: size?.h,
        visibility: size ? "visible" : "hidden",
        borderRadius: expanded ? "var(--r-win)" : "var(--r-ctl)",
        transition: `width ${MORPH}, height ${MORPH}, border-radius ${MORPH}, background-color 0.2s, box-shadow 0.2s`,
      }}
    >
      {/* Pill face */}
      <div
        ref={pillRef}
        className={`absolute ${hang.pill} z-[1] w-max whitespace-nowrap`}
      >
        <button
          {...handle}
          aria-label={expanded ? "Close transfers" : "Open transfers"}
          aria-expanded={expanded}
          data-tip={target ? undefined : pillLabel ? `Transfers · ${pillLabel}` : "Transfers · nothing running"}
          className={`flex h-[34px] touch-none select-none ${target ? "cursor-grabbing" : ""} items-center gap-2 pl-1.5 pr-3 text-[13px] font-medium text-[var(--ink)]`}
        >
          {pillLabel ? <PillRing pct={blockedCount > 0 ? null : aggPct} warn={blockedCount > 0} /> : <ArrowDownUp size={15} className="ml-1.5 text-[var(--mut)]" />}
          <span>Transfers</span>
          {pillLabel && (
            <span className={`tnum text-[12.5px] ${blockedCount > 0 ? "text-[var(--warn)]" : "text-[var(--mut)]"}`}>{pillLabel}</span>
          )}
        </button>
      </div>

      {/* Card face - fixed width, pinned like the shell so it doesn't reflow while the
          shell grows around it. */}
      {showCard && (
        <div
          ref={cardRef}
          className={`absolute ${hang.card} flex max-h-[min(80vh,720px)] w-[min(480px,calc(100vw-56px))] flex-col pt-3`}
          style={{
            opacity: expanded ? 1 : 0,
            transition: expanded ? "opacity 0.26s 0.12s" : "opacity 0.1s",
            pointerEvents: expanded ? "auto" : "none",
          }}
        >
          {/* Header - title + live summary; open the full screen or close. */}
          {/* Sits along the bottom, around the "Transfers" pill: left of it, right of it when
              docked left (mirrored), or either side when centred - where a busy pill already says
              what the summary would. */}
          <div
            className={`order-last mt-1 flex h-[34px] shrink-0 items-center gap-1 ${spot === "bottom-left" ? "flex-row-reverse pr-[18px]" : centred ? "pl-[18px] pr-1" : "pl-[18px]"}`}
            style={centred ? undefined : { [spot === "bottom-left" ? "paddingLeft" : "paddingRight"]: pillW + 4 }}
          >
            <div className={`card-sub tnum min-w-0 flex-1 truncate ${spot === "bottom-left" ? "text-right" : ""}`}>{centred && pillLabel ? "" : summary}</div>
            {centred && <span className="shrink-0" style={{ width: pillW }} />}
            {centred && <span className="flex-1" />}
            <button
              onClick={() => {
                setOpen(false);
                showTransfers();
              }}
              aria-label="Open the Transfers screen"
              data-tip="Open Transfers"
              className="icon-btn"
            >
              <Maximize2 size={15} />
            </button>
          </div>

          {/* Drop-to-download hint while dragging an app file/folder onto the drawer. */}
          {dragActive && (
            <div className="pointer-events-none mx-3 mb-2 flex items-center justify-center gap-2 rounded-[var(--r-ctl)] bg-[var(--accw)] px-4 py-3 text-[13px] font-medium text-[var(--ink)]">
              <ArrowDown size={15} /> Drop here to download
            </div>
          )}

          {/* Needs-attention block - recoverable failures held for a fix + retry. */}
          {blockedCount > 0 && (
            <div className="mx-3 mb-2 flex items-center gap-2.5 rounded-[var(--r-ctl)] bg-[var(--well)] py-2 pl-3 pr-2 text-[13px] text-[var(--warn)]">
              <AlertTriangle size={15} className="shrink-0" />
              <span className="min-w-0 flex-1">
                {blockedCount} transfer{blockedCount > 1 ? "s" : ""} need{blockedCount > 1 ? "" : "s"} attention
              </span>
              <button onClick={() => retryAllBlocked()} className="btn h-[28px] px-2.5 text-[12px] text-[var(--warn)]">
                <RefreshCw size={12} /> Retry all
              </button>
            </div>
          )}

          {/* Segments */}
          <div className="px-3 pb-2">
            <div className="seg flex w-full">
              {TABS.map((t) => {
                const count = t.key === "active" ? activeCount : t.key === "completed" ? completedCount : t.key === "failed" ? failedCount : 0;
                return (
                  <button key={t.key} onClick={() => setTab(t.key)} className={`flex-1 justify-center ${tab === t.key ? "on" : ""}`}>
                    {t.label}
                    {count > 0 && <span className="tnum text-[11.5px] text-[var(--mut)]">{count}</span>}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Rows */}
          <div className="min-h-0 flex-1 overflow-y-auto px-[6px] pb-[6px]">
            {empty ? (
              <div className="mx-[6px] mb-[6px] mt-1 flex h-[180px] items-center justify-center rounded-[var(--r-inner)] bg-[var(--well)] px-6 text-center text-[13px] text-[var(--mut)]">
                {dragActive ? "Drop a file or folder here to download it." : tab === "failed" ? "No failed transfers." : tab === "completed" ? "Nothing completed yet." : "Nothing transferring right now."}
              </div>
            ) : (
              <div className="flex flex-col gap-[2px]">
                {dlRows.map((j) => (
                  <Row key={`j${j.jobId}`} job={j} labelOf={labelOf} />
                ))}
                {ulRows.map((j) => (
                  <Row key={`u${j.jobId}`} job={j} labelOf={labelOf} />
                ))}
                {queueRows.map((q, i) => (
                  <QueueRow key={q.id} q={q} position={i + 1} labelOf={labelOf} />
                ))}
                {upDoneRows.map((h) => (
                  <HistoryRow key={h.id ?? `u${h.jobId}`} h={h} labelOf={labelOf} upload />
                ))}
                {historyRows.map((h) => (
                  <HistoryRow key={h.id ?? `${h.jobId}-${h.name}`} h={h} labelOf={labelOf} />
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
    </div>
    </>
  );
}
