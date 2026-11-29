import { memo, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Pause, Play, X, Square, Zap, Trash2, RotateCcw, Copy, Link2, FolderOpen, FolderSymlink, AlertCircle, ExternalLink, FileArchive, Check, ArrowUp } from "lucide-react";
import { FileIcon } from "../ui/FileIcon";
import { useRowHover } from "../../lib/use-row-hover";
import { useActionMode } from "../../lib/use-action-mode";
import { formatBytes, formatSpeed, formatEta } from "../../lib/format";
import { laneOf } from "../../lib/lane";
import { isArchive } from "../../lib/review";
import { openInFileManager, extractArchive, revealPath } from "../../lib/tauri/commands";
import { useToasts } from "../../store/toast";

/** Join a folder + leaf with the folder's own separator (handles Windows paths). */
const joinPath = (dir: string, name: string) =>
  dir.endsWith("/") || dir.endsWith("\\") ? dir + name : dir + (dir.includes("\\") && !dir.includes("/") ? "\\" : "/") + name;

/** Extract a completed archive next to it, then reveal the output. */
async function extractHere(file: string) {
  try {
    const out = await extractArchive(file);
    useToasts.getState().push(`Extracted to “${out.split(/[\\/]/).pop()}”`, "success");
    void revealPath(out);
  } catch (e) {
    useToasts.getState().push(`Extract failed: ${e instanceof Error ? e.message : String(e)}`, "error");
  }
}
import { SpeedGraph } from "../ui/SpeedGraph";
import { ContextMenu, type MenuItem } from "../ui/ContextMenu";
import type { TransferRow, TransferState } from "./row";

/** Per-job stats the info panel can show when available (downloads only). */
export interface RowStats {
  startedAt?: number;
  peakSpeed?: number;
  minSpeed?: number;
}

interface TransferTableProps {
  rows: TransferRow[];
  /** Show the right-hand details panel for a single selection (toggleable). */
  showDetails?: boolean;
  /** Live speed samples per jobId, for the info-panel graph. */
  speedHistory?: Record<number, number[]>;
  statsFor?: (jobId: number) => RowStats | undefined;
  onPause?: (jobId: number) => void;
  onCancel?: (jobId: number) => void;
  onResumeQueued?: (queueId: string) => void;
  onRemoveQueued?: (queueId: string) => void;
  onForceStart?: (queueId: string) => void;
  onResumeFailed?: (row: TransferRow) => void;
  /** Navigate the app to the source folder (Drive/Dropbox downloads). */
  onGoToSource?: (row: TransferRow) => void;
  /** Open the local destination folder in the OS file manager. */
  onOpenDest?: (row: TransferRow) => void;
  /** Copy the cloud share link (Drive/Dropbox) for the transferred file. */
  onCopyLink?: (row: TransferRow) => void;
  /** Whether a cloud link exists for this row (cloud account + known path). */
  canCopyLink?: (row: TransferRow) => boolean;
  /** Remove the transfer; `withFiles` also deletes its files from disk. */
  onDelete?: (row: TransferRow, withFiles: boolean) => void;
}

type RowActions = Omit<TransferTableProps, "rows" | "speedHistory" | "statsFor">;

/** Right-click menu items for a row, based on its state. `onRequestDelete` opens
 *  the confirm dialog (list-only vs list + files). */
function buildMenu(row: TransferRow, a: RowActions, onRequestDelete: (r: TransferRow) => void): MenuItem[] {
  const items: MenuItem[] = [];
  const active = row.state === "downloading" || row.state === "uploading";
  const done = row.state === "completed" || row.state === "failed" || row.state === "cancelled";
  const copy = (t: string) => { if (t) void navigator.clipboard?.writeText(t).catch(() => {}); };

  if (active && row.jobId != null) {
    if (a.onPause && !row.upload) items.push({ label: "Pause", icon: Pause, onClick: () => a.onPause!(row.jobId!) });
    if (a.onCancel) items.push({ label: "Stop", icon: Square, danger: true, onClick: () => a.onCancel!(row.jobId!) });
  }
  if (row.queueId) {
    if (a.onForceStart) items.push({ label: "Force download now", icon: Zap, onClick: () => a.onForceStart!(row.queueId!) });
    if (row.state === "paused" && a.onResumeQueued) items.push({ label: "Resume", icon: Play, onClick: () => a.onResumeQueued!(row.queueId!) });
    if (row.state === "blocked" && !row.autoRetry && a.onResumeQueued) items.push({ label: "Retry", icon: RotateCcw, onClick: () => a.onResumeQueued!(row.queueId!) });
  }
  if (done && row.item && a.onResumeFailed) {
    items.push({ label: row.state === "failed" ? "Retry" : "Download again", icon: RotateCcw, onClick: () => a.onResumeFailed!(row) });
  }
  // Navigate to source (in-app, Drive/Dropbox only) and open the local
  // destination in the OS file manager.
  const primary = !row.upload && laneOf(row.accountId) === "primary";
  // A finished download → open the actual file in its default app.
  if (row.state === "completed" && !row.upload && row.dest && row.name) {
    items.push({ label: "Open file", icon: ExternalLink, separator: items.length > 0, onClick: () => void openInFileManager(joinPath(row.dest, row.name)) });
    if (isArchive(row.name)) {
      items.push({ label: "Extract archive", icon: FileArchive, onClick: () => void extractHere(joinPath(row.dest, row.name)) });
    }
  }
  if (a.onGoToSource && primary) items.push({ label: "Go to source folder", icon: FolderSymlink, separator: items.length > 0 && row.state !== "completed", onClick: () => a.onGoToSource!(row) });
  if (a.onOpenDest && !row.upload && row.dest) items.push({ label: "Open destination folder", icon: FolderOpen, separator: items.length > 0 && !primary && row.state !== "completed", onClick: () => a.onOpenDest!(row) });
  if (a.onCopyLink && a.canCopyLink?.(row)) items.push({ label: "Copy link", icon: Link2, separator: true, onClick: () => a.onCopyLink!(row) });
  items.push({ label: "Copy source", icon: Copy, separator: !(a.onCopyLink && a.canCopyLink?.(row)), onClick: () => copy(row.source) });
  items.push({ label: "Copy destination", icon: Copy, onClick: () => copy(row.dest) });
  if (a.onDelete) items.push({ label: "Delete…", icon: Trash2, danger: true, separator: true, onClick: () => onRequestDelete(row) });
  return items;
}

const isRetryable = (r: TransferRow) =>
  (r.state === "blocked" && !r.autoRetry && !!r.queueId) || (r.state === "failed" && !!r.item);
const isPausable = (r: TransferRow) =>
  (r.state === "downloading" || r.state === "uploading") && r.jobId != null && !r.upload;
const isResumable = (r: TransferRow) => r.state === "paused" && !!r.queueId;

/** Apply a retry/resume to a single row (blocked queue → resume, failed → re-enqueue). */
function retryRow(r: TransferRow, a: RowActions) {
  if (r.state === "failed" && r.item) a.onResumeFailed?.(r);
  else if (r.queueId) a.onResumeQueued?.(r.queueId);
}

/** Right-click menu when multiple rows are selected - batch actions across all. */
function buildBatchMenu(sel: TransferRow[], a: RowActions, onRequestBulkDelete: () => void): MenuItem[] {
  const items: MenuItem[] = [];
  const retry = sel.filter(isRetryable);
  const pause = sel.filter(isPausable);
  const resume = sel.filter(isResumable);
  if (retry.length) items.push({ label: `Retry ${retry.length}`, icon: RotateCcw, onClick: () => retry.forEach((r) => retryRow(r, a)) });
  if (resume.length) items.push({ label: `Resume ${resume.length}`, icon: Play, onClick: () => resume.forEach((r) => a.onResumeQueued?.(r.queueId!)) });
  if (pause.length) items.push({ label: `Pause ${pause.length}`, icon: Pause, onClick: () => pause.forEach((r) => a.onPause?.(r.jobId!)) });
  if (a.onDelete) items.push({ label: `Delete ${sel.length}…`, icon: Trash2, danger: true, separator: items.length > 0, onClick: onRequestBulkDelete });
  return items;
}

// Shared grid so the header and every row line up. Columns:
// #  Name  Size  Status  Speed  ETA  Source  Actions
// Name (icon + name + source line) | Size | Status | Speed | ETA | actions
// Responsive columns: as the list narrows, Speed/Time-left fold into the status
// line, then Size folds into the name's sub line - Name always keeps room.
type Density = "full" | "mid" | "compact";
const COLS: Record<Density, string> = {
  full: "22px minmax(0,1fr) 84px 172px 96px 80px",
  mid: "22px minmax(0,1fr) 84px 168px",
  compact: "22px minmax(0,1fr) 150px",
};

const STATE_COLOR: Record<TransferState, string> = {
  downloading: "var(--dl)",
  uploading: "var(--dl)",
  queued: "var(--faint)",
  paused: "var(--faint)",
  gated: "var(--faint)",
  blocked: "var(--warn)",
  completed: "var(--ok)",
  failed: "var(--err)",
  cancelled: "var(--faint)",
};

const BLOCK_LABEL: Record<string, string> = {
  disk: "Needs space",
  network: "Network issue",
  auth: "Access issue",
  rate: "Rate-limited",
  unknown: "Needs attention",
};

/** A torrent that hasn't resolved its metadata yet (no size, still finding peers). */
const isConnectingTorrent = (r: TransferRow) => r.accountId === "torrent" && r.size <= 0;

function stateLabel(r: TransferRow): string {
  switch (r.state) {
    case "downloading":
      return isConnectingTorrent(r)
        ? (r.peers && r.peers > 0 ? `Connecting… ${r.peers} peers` : "Connecting…")
        : `Downloading ${r.pct}%`;
    case "uploading": return `Uploading ${r.pct}%`;
    case "queued": return "Queued";
    case "paused": return `Paused ${r.pct}%`;
    case "gated": return "Waiting…";
    case "blocked": return r.autoRetry ? "Retrying…" : BLOCK_LABEL[r.blockedKind ?? "unknown"];
    case "completed": return "Completed";
    case "failed": return "Failed";
    case "cancelled": return "Cancelled";
  }
}

/** Status: coloured dot + label, with a thin progress rail for live/paused rows. */
function StatusCell({ row, meta }: { row: TransferRow; meta?: string }) {
  const color = STATE_COLOR[row.state];
  const showBar = row.state === "downloading" || row.state === "uploading" || row.state === "paused";
  return (
    <div className="min-w-0">
      <div className="flex items-center gap-1.5 text-[12.5px] font-medium" style={{ color: row.state === "completed" ? "var(--mut)" : color }}>
        {row.state === "completed" ? (
          <span className="grid h-[14px] w-[14px] shrink-0 place-items-center rounded-full" style={{ background: "color-mix(in srgb, var(--ok) 18%, transparent)", color: "var(--ok)" }}>
            <Check size={9} strokeWidth={3.5} />
          </span>
        ) : (
          <span className={`h-[7px] w-[7px] shrink-0 rounded-full ${row.state === "downloading" || row.state === "uploading" ? "animate-pulse" : ""}`} style={{ background: color }} />
        )}
        <span className="truncate">{stateLabel(row)}</span>
      </div>
      {showBar && (
        <div className="mt-[6px] h-[3px] overflow-hidden rounded-full bg-[var(--well)]">
          <div className="h-full rounded-full transition-[width] duration-500" style={{ width: `${row.pct}%`, background: color }} />
        </div>
      )}
      {meta && <div className="tnum mt-[4px] truncate text-[11px] text-[var(--faint)]">{meta}</div>}
    </div>
  );
}

/** Hover actions inside the Name cell - same look as the file browser's row
 *  actions (24px faint icons, accent on hover, danger red). Built from the row's
 *  menu so the right actions show for each state. */
function RowActionCluster({ row, actions, onRequestDelete, mode, left, selected }: { row: TransferRow; actions: RowActions; onRequestDelete: (r: TransferRow) => void; mode: "fixed" | "inline" | "flyout"; left: number; selected: boolean }) {
  const items = buildMenu(row, actions, onRequestDelete).filter((m) => m.icon && m.icon !== Copy && m.icon !== FileArchive).slice(0, 6);
  if (!items.length) return null;
  return (
    // Same placement logic as the file browser (useActionMode): a fixed spot
    // mid-Name-column, sliding right past a long name, or lifted into a tab
    // above the row when there's no room.
    <span
      className={
        mode === "flyout"
          ? "absolute bottom-full z-20 hidden items-center gap-0.5 whitespace-nowrap rounded-t-[var(--r-ctl)] px-1.5 pb-1.5 pt-1 group-data-[hover]:flex"
          : "absolute top-1/2 z-10 hidden -translate-y-1/2 items-center gap-0.5 group-data-[hover]:flex"
      }
      style={{
        left,
        background: mode === "flyout" ? `linear-gradient(${selected ? "var(--accw)" : "var(--hover)"}, ${selected ? "var(--accw)" : "var(--hover)"}), var(--panel)` : undefined,
      }}
    >
      {items.map((m) => {
        const Icon = m.icon!;
        return (
          <button
            key={m.label}
            data-rowbtn
            data-tip={m.label.replace("…", "")}
            aria-label={m.label.replace("…", "")}
            onClick={(e) => {
              e.stopPropagation();
              m.onClick?.();
            }}
            className={`flex h-6 w-6 items-center justify-center rounded-[var(--r-sm)] text-[var(--faint)] hover:bg-[var(--soft)] ${m.danger ? "hover:text-[var(--err)]" : "hover:text-[var(--acc)]"}`}
          >
            <Icon size={14} />
          </button>
        );
      })}
    </span>
  );
}

const Row = memo(function Row({
  row, index, selected, onSelect, onToggle, onContext, onRequestDelete, actions, density,
}: {
  density: Density;
  onToggle: (shift: boolean) => void;
  row: TransferRow;
  index: number;
  selected: boolean;
  onSelect: (e: React.MouseEvent) => void;
  onContext: (e: React.MouseEvent) => void;
  onRequestDelete: (row: TransferRow) => void;
  actions: RowActions;
}) {
  const active = row.state === "downloading" || row.state === "uploading";
  const nameRef = useRef<HTMLSpanElement>(null);
  const cellRef = useRef<HTMLSpanElement>(null);
  const action = useActionMode(nameRef, cellRef);
  return (
    <div
      role="row"
      data-row-id={row.id}
      data-hoverable
      onMouseEnter={action.measure}
      onMouseMove={action.measure}
      onClick={onSelect}
      onContextMenu={onContext}
      aria-rowindex={index + 1}
      className={`group relative mx-2 grid cursor-pointer select-none items-center gap-3 rounded-[var(--r-ctl)] px-3 py-[9px] text-[13px] transition-colors ${selected ? "bg-[var(--accw)]" : "data-[hover]:bg-[var(--hover)]"}`}
      style={{ gridTemplateColumns: COLS[density] }}
    >
      <input
        type="checkbox"
        aria-label={`Select ${row.name}`}
        checked={selected}
        onChange={() => {}}
        onClick={(e) => { e.stopPropagation(); onToggle(e.shiftKey); }}
      />
      <span ref={cellRef} className="relative flex min-w-0 items-center gap-3 self-stretch">
        <RowActionCluster row={row} actions={actions} onRequestDelete={onRequestDelete} mode={action.mode} left={action.left} selected={selected} />
        <span className="relative shrink-0">
          <FileIcon name={row.name} isDir={false} size={30} />
          {row.upload && (
            <span className="absolute -bottom-1 -right-1 grid h-[15px] w-[15px] place-items-center rounded-full bg-[var(--raised)] text-[var(--mut)] shadow-[var(--shadow-ring)]" data-tip="Upload">
              <ArrowUp size={9} strokeWidth={2.75} />
            </span>
          )}
        </span>
        <span className="min-w-0 leading-tight">
          <span ref={nameRef} className="inline-block max-w-full truncate align-bottom font-medium text-[var(--ink)]">{row.name}</span>
          <span className="mt-[3px] block truncate text-[11.5px] text-[var(--faint)]" data-tip={row.error || row.source}>
            {row.state === "failed" && row.error ? <span className="text-[var(--err)]">{row.error}</span>
              : row.state === "blocked" && row.error ? <span className="text-[var(--warn)]">{row.error}</span>
              : <>{density === "compact" ? `${formatBytes(row.size)} · ` : ""}{row.upload ? "Upload to " : ""}{row.source}</>}
          </span>
        </span>
      </span>

      {density !== "compact" && <span className="tnum text-right text-[var(--mut)]">{formatBytes(row.size)}</span>}

      <StatusCell row={row} meta={density !== "full" && active ? [row.speed > 0 ? formatSpeed(row.speed) : "", formatEta(row.eta)].filter(Boolean).join(" · ") : undefined} />

      {density === "full" && (
        <span className="tnum text-right" style={{ color: active && row.speed > 0 ? "var(--ink)" : "var(--faint)" }}>
          {active ? formatSpeed(row.speed) : "·"}
        </span>
      )}

      {density === "full" && <span className="tnum text-right text-[var(--faint)]">{active ? formatEta(row.eta) : "·"}</span>}

    </div>
  );
});

function fmtDur(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ${String(s % 60).padStart(2, "0")}s`;
  const h = Math.floor(m / 60);
  return `${h}h ${String(m % 60).padStart(2, "0")}m`;
}

/** One key/value line in the details panel. */
function KV({ label, value, color }: { label: string; value: React.ReactNode; color?: string }) {
  return (
    <div className="flex items-baseline justify-between gap-4 py-[7px]">
      <span className="shrink-0 text-[12.5px] text-[var(--mut)]">{label}</span>
      <span className="tnum min-w-0 select-text truncate text-right text-[13px]" style={{ color: color ?? "var(--ink)" }} data-tip={typeof value === "string" && value.length > 28 ? value : undefined}>
        {value}
      </span>
    </div>
  );
}

/** Right-hand details panel for the selected transfer (mirrors the Files
 *  details panel): file, status, progress ring, live graph, facts, actions. */
function InfoPanel({
  row, samples, stats, actions, onRequestDelete,
}: { row: TransferRow; samples: number[]; stats?: RowStats; actions: RowActions; onRequestDelete: (r: TransferRow) => void }) {
  const color = STATE_COLOR[row.state];
  const active = row.state === "downloading" || row.state === "uploading";
  const done = row.state === "completed" || row.state === "failed" || row.state === "cancelled";
  const completed = row.state === "completed";
  const pct = completed ? 100 : row.pct;
  const moved = completed ? row.size : row.bytes;
  const remaining = Math.max(0, row.size - moved);
  const liveElapsed = stats?.startedAt ? Date.now() - stats.startedAt : undefined;
  const elapsedMs = done ? row.durationMs : liveElapsed;
  const avg = done ? row.avgSpeed : liveElapsed && liveElapsed > 0 ? row.bytes / (liveElapsed / 1000) : undefined;
  const peak = done ? row.peakSpeed : stats?.peakSpeed;
  const R = 26;
  const C = 2 * Math.PI * R;
  // Same actions as the row's right-click menu, minus the copy helpers.
  const buttons = buildMenu(row, actions, onRequestDelete).filter((m) => m.icon !== Copy);
  return (
    // Bottom details panel: identity + progress | graph + facts | actions.
    <div className="ui-panel flex h-[232px] w-full gap-5 overflow-hidden p-[18px]">
      {/* 1 - file, status, progress */}
      <div className="flex w-[290px] shrink-0 flex-col">
        <div className="flex items-center gap-3">
          <FileIcon name={row.name} isDir={false} size={40} />
          <div className="min-w-0">
            <div className="select-text truncate text-[15px] font-medium text-[var(--ink)]" data-tip={row.name}>{row.name}</div>
            <div className="mt-1 inline-flex items-center rounded-full px-2 py-[2px] text-[11.5px] font-medium" style={{ color, background: "color-mix(in srgb, currentColor 12%, transparent)" }}>
              {stateLabel(row)}
            </div>
          </div>
        </div>
        <div className="mt-auto flex items-center gap-4 rounded-[var(--r-inner)] bg-[var(--well)] p-3">
          <div className="relative h-[64px] w-[64px] shrink-0">
            <svg viewBox="0 0 64 64" className="h-full w-full -rotate-90">
              <circle cx="32" cy="32" r={R} fill="none" stroke="var(--edge-strong)" strokeWidth="6" />
              <circle cx="32" cy="32" r={R} fill="none" stroke={color} strokeWidth="6" strokeLinecap="round" strokeDasharray={`${(C * pct) / 100} ${C}`} style={{ transition: "stroke-dasharray .6s var(--ease-out)" }} />
            </svg>
            <div className="tnum absolute inset-0 grid place-items-center text-[14px] font-semibold text-[var(--ink)]">{pct}%</div>
          </div>
          <div className="min-w-0 leading-tight">
            <div className="tnum text-[15px] font-medium text-[var(--ink)]">{formatBytes(moved)}</div>
            <div className="tnum mt-1 text-[12px] text-[var(--mut)]">of {formatBytes(row.size)}{!completed && remaining > 0 ? ` · ${formatBytes(remaining)} left` : ""}</div>
            {active && <div className="tnum mt-1 text-[12px] font-medium text-[var(--ink)]">{formatSpeed(row.speed)}{row.eta != null ? ` · ${formatEta(row.eta)}` : ""}</div>}
          </div>
        </div>
      </div>

      {/* 2 - live graph + facts */}
      <div className="flex min-w-0 flex-1 flex-col">
        {active && samples.length > 1 ? (
          <div className="mb-2 h-[52px] shrink-0">
            <SpeedGraph samples={samples} height={52} speed={row.speed} peak={peak} />
          </div>
        ) : null}
        {row.error && (
          <div className="mb-2 flex shrink-0 items-start gap-2 rounded-[var(--r-ctl)] p-2.5 text-[12.5px]" style={{ color: row.state === "blocked" ? "var(--warn)" : "var(--err)", background: "color-mix(in srgb, currentColor 10%, transparent)" }}>
            <AlertCircle size={13} className="mt-0.5 shrink-0" /> <span className="min-w-0 truncate" data-tip={row.error}>{row.error}</span>
          </div>
        )}
        <div className="grid min-h-0 grid-cols-2 gap-x-6 overflow-y-auto">
          {row.accountId === "torrent" && row.peers != null && row.peers >= 0 && <KV label="Peers" value={String(row.peers)} />}
          {avg ? <KV label="Average speed" value={formatSpeed(avg)} /> : null}
          {peak ? <KV label="Peak speed" value={formatSpeed(peak)} /> : null}
          {elapsedMs != null && <KV label="Time taken" value={fmtDur(elapsedMs)} />}
          <KV label="Account" value={row.account} />
          <KV label={row.upload ? "Uploaded from" : "Source"} value={row.source} />
          {row.dest && <KV label={row.upload ? "Uploaded to" : "Saved to"} value={row.dest} />}
          {row.at && <KV label="Finished" value={new Date(row.at).toLocaleString()} />}
        </div>
      </div>

      {/* 3 - actions (same as the row menu) */}
      {buttons.length > 0 && (
        <div className="flex w-[220px] shrink-0 flex-col gap-[2px] overflow-y-auto rounded-[var(--r-inner)] bg-[var(--well)] p-1">
          {buttons.map((b) => (
            <button
              key={b.label}
              onClick={() => b.onClick?.()}
              className={`menu-item h-[32px] shrink-0 ${b.danger ? "!text-[var(--err)] hover:!bg-[color-mix(in_srgb,var(--err)_12%,transparent)]" : ""}`}
            >
              {b.icon && <b.icon size={14} />} {b.label.replace("…", "")}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function DeleteDialog({ row, onClose, onConfirm }: { row: TransferRow; onClose: () => void; onConfirm: (withFiles: boolean) => void }) {
  return createPortal(
    <div className="animate-fade fixed inset-0 z-[160] flex items-center justify-center bg-black/30 p-4" onMouseDown={onClose}>
      <div className="animate-pop w-[420px] max-w-full rounded-[var(--r-win)] bg-[var(--panel)] p-5 shadow-[var(--shadow-pop)]" onMouseDown={(e) => e.stopPropagation()}>
        <div className="flex items-center gap-2">
          <Trash2 size={16} className="text-[var(--err)]" />
          <h2 className="text-[17px] font-medium tracking-[-0.01em] text-[var(--ink)]">Delete transfer</h2>
        </div>
        <p className="mt-2 truncate text-[13px] font-medium text-[var(--ink)]" data-tip={row.name}>{row.name}</p>
        <p className="mt-1 text-[12.5px] text-[var(--faint)]">Remove it from the list only, or also delete the downloaded files from disk? Deleting files can’t be undone.</p>
        <div className="mt-4 flex flex-col gap-2">
          <button onClick={() => onConfirm(false)} className="w-full rounded-[var(--r-ctl)] shadow-[inset_0_0_0_1px_var(--edge-strong)] px-3 py-2 text-[13px] font-semibold text-[var(--ink)] hover:bg-[var(--soft)]">
            Remove from list
          </button>
          {!row.upload && (
            <button onClick={() => onConfirm(true)} className="w-full rounded-[var(--r-ctl)] border border-[var(--err)] bg-[var(--errw)] px-3 py-2 text-[13px] font-semibold text-[var(--err)] hover:opacity-90">
              Delete from list and files
            </button>
          )}
          <button onClick={onClose} className="w-full rounded-[var(--r-ctl)] px-3 py-2 text-[13px] font-medium text-[var(--faint)] hover:text-[var(--ink)]">
            Cancel
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}

/** Confirm dialog for removing many transfers at once. */
function BulkDeleteDialog({ rows, onClose, onConfirm }: { rows: TransferRow[]; onClose: () => void; onConfirm: (withFiles: boolean) => void }) {
  const anyFiles = rows.some((r) => !r.upload);
  return createPortal(
    <div className="fixed inset-0 z-[160] flex items-center justify-center bg-black/30 p-4" onMouseDown={onClose}>
      <div className="animate-pop w-[420px] max-w-full rounded-[var(--r-win)] bg-[var(--raised)] p-5 shadow-[var(--shadow-pop)]" onMouseDown={(e) => e.stopPropagation()}>
        <div className="flex items-center gap-2">
          <Trash2 size={16} className="text-[var(--err)]" />
          <h2 className="text-[15px] font-semibold text-[var(--ink)]">Delete {rows.length} transfers</h2>
        </div>
        <p className="mt-1 text-[12.5px] text-[var(--faint)]">Remove them from the list only, or also delete the downloaded files from disk? Deleting files can’t be undone.</p>
        <div className="mt-4 flex flex-col gap-2">
          <button onClick={() => onConfirm(false)} className="w-full rounded-[var(--r-ctl)] shadow-[inset_0_0_0_1px_var(--edge-strong)] px-3 py-2 text-[13px] font-semibold text-[var(--ink)] hover:bg-[var(--soft)]">
            Remove from list
          </button>
          {anyFiles && (
            <button onClick={() => onConfirm(true)} className="w-full rounded-[var(--r-ctl)] border border-[var(--err)] bg-[var(--errw)] px-3 py-2 text-[13px] font-semibold text-[var(--err)] hover:opacity-90">
              Delete from list and files
            </button>
          )}
          <button onClick={onClose} className="w-full rounded-[var(--r-ctl)] px-3 py-2 text-[13px] font-medium text-[var(--faint)] hover:text-[var(--ink)]">
            Cancel
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}

export function TransferTable({ rows, speedHistory, statsFor, showDetails = true, ...actions }: TransferTableProps) {
  // Pointer-driven row hover (stays correct while the list scrolls under a
  // still cursor - WKWebView doesn't re-hit-test :hover on scroll).
  useRowHover();
  const [sel, setSel] = useState<Set<string>>(() => new Set());
  const anchorRef = useRef<string | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number; batch: boolean } | null>(null);
  const [pendingDelete, setPendingDelete] = useState<TransferRow | null>(null);
  const [pendingBulk, setPendingBulk] = useState<TransferRow[] | null>(null);

  // Prune ids that no longer exist (rows finished/removed) so the selection and
  // its derived UI (info panel, batch bar) never point at a stale row.
  useEffect(() => {
    setSel((prev) => {
      if (prev.size === 0) return prev;
      const live = new Set(rows.map((r) => r.id));
      let changed = false;
      const next = new Set<string>();
      for (const id of prev) { if (live.has(id)) next.add(id); else changed = true; }
      return changed ? next : prev;
    });
  }, [rows]);

  const selectedRows = useMemo(() => rows.filter((r) => sel.has(r.id)), [rows, sel]);
  const single = sel.size === 1 ? selectedRows[0] : undefined;
  const panelOpen = showDetails && !!single;
  // The row the panel shows: the live selection, or the last one while it slides shut.
  const lastPanelRow = useRef<TransferRow | undefined>(undefined);
  if (single) lastPanelRow.current = rows.find((r) => r.id === single.id) ?? single;
  const panelRow = single ?? lastPanelRow.current;

  // ---- Click-drag (marquee) selection, like the file browser ----------------
  const listRef = useRef<HTMLDivElement>(null);
  const [density, setDensity] = useState<Density>("full");
  useEffect(() => {
    const el = listRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => {
      const w = el.clientWidth;
      setDensity(w < 620 ? "compact" : w < 840 ? "mid" : "full");
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const [marquee, setMarquee] = useState<{ x: number; y: number; w: number; h: number; leaving?: boolean } | null>(null);
  const suppressClick = useRef(false);
  const startMarquee = (e: React.MouseEvent) => {
    if (e.button !== 0) return;
    if ((e.target as HTMLElement).closest("button,input,a,[data-rowbtn]")) return;
    const list = listRef.current;
    if (!list) return;
    const sx = e.clientX;
    const sy = e.clientY;
    const additive = e.metaKey || e.ctrlKey || e.shiftKey;
    const onEmpty = !(e.target as HTMLElement).closest("[data-row-id]");
    const base = additive ? new Set(sel) : new Set<string>();
    let dragging = false;
    const move = (ev: MouseEvent) => {
      if (!dragging && Math.abs(ev.clientX - sx) < 4 && Math.abs(ev.clientY - sy) < 4) return;
      dragging = true;
      ev.preventDefault();
      const bounds = list.getBoundingClientRect();
      const cx = Math.max(bounds.left, Math.min(ev.clientX, bounds.right));
      const cy = Math.max(bounds.top, Math.min(ev.clientY, bounds.bottom));
      const x = Math.min(sx, cx), y = Math.min(sy, cy), w = Math.abs(cx - sx), h = Math.abs(cy - sy);
      setMarquee({ x, y, w, h });
      // Auto-scroll when dragging past the list's top/bottom edge.
      if (ev.clientY > bounds.bottom - 24) list.scrollTop += 18;
      else if (ev.clientY < bounds.top + 24) list.scrollTop -= 18;
      const hits = new Set(base);
      list.querySelectorAll<HTMLElement>("[data-row-id]").forEach((el) => {
        const r = el.getBoundingClientRect();
        if (r.bottom >= y && r.top <= y + h && r.right >= x && r.left <= x + w) hits.add(el.dataset.rowId!);
      });
      setSel(hits);
    };
    const up = () => {
      window.removeEventListener("mousemove", move);
      window.removeEventListener("mouseup", up);
      if (dragging) {
        suppressClick.current = true; // the trailing click mustn't reset the selection
        // Fade the rectangle out (macOS-style), same as the file browser.
        setMarquee((m) => (m ? { ...m, leaving: true } : null));
        setTimeout(() => setMarquee(null), 340);
      }
      // A plain click on empty space (no drag) clears the selection, like Files.
      else if (onEmpty && !additive) setSel(new Set());
      if (!dragging) setMarquee(null);
    };
    window.addEventListener("mousemove", move);
    window.addEventListener("mouseup", up);
  };

  // Checkbox: add/remove one row (shift extends a range from the anchor), like Files.
  const toggleRow = (r: TransferRow, shift: boolean) => {
    if (shift && anchorRef.current) {
      const ai = rows.findIndex((x) => x.id === anchorRef.current);
      const bi = rows.findIndex((x) => x.id === r.id);
      if (ai >= 0 && bi >= 0) {
        const [a, b] = ai < bi ? [ai, bi] : [bi, ai];
        setSel((prev) => new Set([...prev, ...rows.slice(a, b + 1).map((x) => x.id)]));
        return;
      }
    }
    setSel((prev) => { const n = new Set(prev); n.has(r.id) ? n.delete(r.id) : n.add(r.id); return n; });
    anchorRef.current = r.id;
  };

  const selectRow = (e: React.MouseEvent, r: TransferRow, i: number) => {
    if (suppressClick.current) {
      suppressClick.current = false;
      return;
    }
    const id = r.id;
    if (e.metaKey || e.ctrlKey) {
      setSel((prev) => { const n = new Set(prev); n.has(id) ? n.delete(id) : n.add(id); return n; });
      anchorRef.current = id;
    } else if (e.shiftKey && anchorRef.current) {
      const ai = rows.findIndex((x) => x.id === anchorRef.current);
      if (ai >= 0) {
        const [lo, hi] = ai < i ? [ai, i] : [i, ai];
        setSel(new Set(rows.slice(lo, hi + 1).map((x) => x.id)));
      } else { setSel(new Set([id])); anchorRef.current = id; }
    } else {
      setSel((prev) => (prev.size === 1 && prev.has(id) ? new Set() : new Set([id])));
      anchorRef.current = id;
    }
  };

  const openMenu = (e: React.MouseEvent, r: TransferRow) => {
    e.preventDefault();
    // Right-clicking a row already inside a multi-selection keeps it and opens a
    // batch menu; otherwise the click selects just that row.
    const batch = sel.has(r.id) && sel.size > 1;
    if (!batch) { setSel(new Set([r.id])); anchorRef.current = r.id; }
    setMenu({ x: e.clientX, y: e.clientY, batch });
  };

  // Keyboard: Escape clears, Cmd/Ctrl+A selects all, Delete removes the selection.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable)) return;
      if (e.key === "Escape") { setSel(new Set()); setMenu(null); }
      else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "a" && rows.length) {
        e.preventDefault();
        setSel(new Set(rows.map((r) => r.id)));
      } else if ((e.key === "Delete" || e.key === "Backspace") && sel.size && actions.onDelete) {
        e.preventDefault();
        const rs = rows.filter((r) => sel.has(r.id));
        if (rs.length === 1) setPendingDelete(rs[0]); else if (rs.length) setPendingBulk(rs);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [rows, sel, actions]);

  const menuRows = menu?.batch ? selectedRows : single ? [single] : [];
  const menuItems = menu
    ? menu.batch
      ? buildBatchMenu(selectedRows, actions, () => setPendingBulk(selectedRows))
      : menuRows[0]
        ? buildMenu(menuRows[0], actions, (r) => setPendingDelete(r))
        : []
    : [];

  const applyBulk = (rs: TransferRow[], withFiles: boolean) => {
    rs.forEach((r) => actions.onDelete?.(r, withFiles));
    setPendingBulk(null);
    setSel(new Set());
  };

  return (
    <div className="flex h-full min-h-0 flex-col gap-[14px]">
    <div className="ui-panel relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">

      {/* Column header */}
      <div
        className="mx-2 grid items-center gap-3 border-b border-[var(--edge)] px-3 py-2.5 text-[12.5px] text-[var(--mut)]"
        style={{ gridTemplateColumns: COLS[density] }}
      >
        <input
          type="checkbox"
          aria-label="Select all"
          checked={rows.length > 0 && sel.size === rows.length}
          onChange={() => setSel(sel.size === rows.length ? new Set() : new Set(rows.map((r) => r.id)))}
        />
        <span>Name</span>
        {density !== "compact" && <span className="text-right">Size</span>}
        <span>Status</span>
        {density === "full" && <span className="text-right">Speed</span>}
        {density === "full" && <span className="text-right">Time left</span>}
      </div>

      {/* Rows */}
      <div ref={listRef} onMouseDown={startMarquee} className="min-h-0 flex-1 select-none overflow-auto py-1">
        {rows.map((r, i) => (
          <Row
            key={r.id}
            row={r}
            index={i}
            selected={sel.has(r.id)}
            onSelect={(e) => selectRow(e, r, i)}
            onToggle={(shift) => toggleRow(r, shift)}
            onContext={(e) => openMenu(e, r)}
            onRequestDelete={setPendingDelete}
            actions={actions}
            density={density}
          />
        ))}
      </div>

      {marquee && (
        <div
          className="pointer-events-none fixed z-[55] border border-[var(--acc)] bg-[var(--acc)]/10 ease-out"
          style={{
            left: marquee.x, top: marquee.y, width: marquee.w, height: marquee.h,
            opacity: marquee.leaving ? 0 : 1,
            transition: marquee.leaving ? "opacity 320ms ease-out" : "none",
          }}
        />
      )}

      {/* Floating selection pill (same pattern as the file browser). */}
      {sel.size > 0 && (
        <SelectionPill
          rows={selectedRows}
          actions={actions}
          onClear={() => setSel(new Set())}
          onBulkDelete={() => setPendingBulk(selectedRows)}
        />
      )}
    </div>

      {/* Details panel - slides open/closed (width + fade on the sidebar's
          curve) instead of popping. Keeps the last row while it closes. */}
      <div
        aria-hidden={!panelOpen}
        className="flex shrink-0 items-end overflow-hidden motion-reduce:!transition-none"
        style={{
          height: panelOpen ? 232 : 0,
          marginTop: panelOpen ? 0 : -14,
          opacity: panelOpen ? 1 : 0,
          transition: "height 0.38s var(--side-ease), margin-top 0.38s var(--side-ease), opacity 0.24s ease",
        }}
      >
        {panelRow && (
          <InfoPanel
            row={panelRow}
            samples={(panelRow.jobId != null && speedHistory?.[panelRow.jobId]) || []}
            stats={panelRow.jobId != null ? statsFor?.(panelRow.jobId) : undefined}
            actions={actions}
            onRequestDelete={setPendingDelete}
          />
        )}
      </div>

      {menu && menuItems.length > 0 && (
        <ContextMenu x={menu.x} y={menu.y} items={menuItems} onClose={() => setMenu(null)} />
      )}

      {pendingDelete && (
        <DeleteDialog
          row={pendingDelete}
          onClose={() => setPendingDelete(null)}
          onConfirm={(withFiles) => { actions.onDelete?.(pendingDelete, withFiles); setPendingDelete(null); setSel(new Set()); }}
        />
      )}

      {pendingBulk && (
        <BulkDeleteDialog
          rows={pendingBulk}
          onClose={() => setPendingBulk(null)}
          onConfirm={(withFiles) => applyBulk(pendingBulk, withFiles)}
        />
      )}
    </div>
  );
}

/** Floating selection pill for the current selection (mirrors the file
 *  browser's): count + size, then the batch actions that apply. */
function SelectionPill({ rows, actions, onClear, onBulkDelete }: { rows: TransferRow[]; actions: RowActions; onClear: () => void; onBulkDelete: () => void }) {
  const retry = rows.filter(isRetryable);
  const pause = rows.filter(isPausable);
  const resume = rows.filter(isResumable);
  const stop = rows.filter((r) => (r.state === "downloading" || r.state === "uploading") && r.jobId != null);
  const size = rows.reduce((a, r) => a + (r.size || 0), 0);
  const act = "grid h-[36px] w-[36px] place-items-center rounded-[var(--r-ctl)] text-[var(--ink-soft)] transition-colors hover:bg-[var(--hover)] hover:text-[var(--ink)]";
  const Act = ({ icon: Icon, tip, onClick, danger }: { icon: typeof RotateCcw; tip: string; onClick: () => void; danger?: boolean }) => (
    <button onClick={onClick} aria-label={tip} data-tip={tip} className={`${act} ${danger ? "hover:!bg-[color-mix(in_srgb,var(--err)_12%,transparent)] hover:!text-[var(--err)]" : ""}`}>
      <Icon size={16} />
    </button>
  );
  return (
    <div className="ui-pop animate-pop absolute bottom-4 left-1/2 z-20 flex h-[48px] -translate-x-1/2 items-center gap-0.5 whitespace-nowrap !rounded-[var(--r-win)] p-[6px]">
      <span className="pl-2.5 pr-3 leading-tight">
        <span className="block text-[13px] text-[var(--ink)]">
          <span className="tnum font-semibold">{rows.length}</span> selected
        </span>
        <span className="tnum block text-[11.5px] text-[var(--mut)]">{formatBytes(size)}</span>
      </span>
      <span className="mr-1 h-6 w-px bg-[var(--edge)]" />
      {resume.length > 0 && <Act icon={Play} tip={`Resume ${resume.length}`} onClick={() => resume.forEach((r) => actions.onResumeQueued?.(r.queueId!))} />}
      {retry.length > 0 && <Act icon={RotateCcw} tip={`Retry ${retry.length}`} onClick={() => retry.forEach((r) => retryRow(r, actions))} />}
      {pause.length > 0 && <Act icon={Pause} tip={`Pause ${pause.length}`} onClick={() => pause.forEach((r) => actions.onPause?.(r.jobId!))} />}
      {stop.length > 0 && actions.onCancel && <Act icon={Square} tip={`Stop ${stop.length}`} danger onClick={() => stop.forEach((r) => actions.onCancel!(r.jobId!))} />}
      {actions.onDelete && <Act icon={Trash2} tip="Delete" danger onClick={onBulkDelete} />}
      <button onClick={onClear} aria-label="Clear selection" data-tip="Clear selection" className={`${act} ml-0.5 text-[var(--mut)]`}>
        <X size={15} />
      </button>
    </div>
  );
}
