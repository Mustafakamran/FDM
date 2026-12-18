import { marqueeRadii } from "../../lib/marquee";
import { matches } from "../../lib/shortcuts";
import { copyAndTell } from "../ui/CopyText";
import { loadRaw, saveRaw } from "../../lib/persisted";
import { memo, useEffect, useMemo, useRef, useState } from "react";
import { Dialog } from "../ui/Dialog";
import { Pause, Play, X, Square, Zap, Trash2, RotateCcw, Copy, Link2, FolderOpen, FolderSymlink, AlertCircle, ExternalLink, FileArchive, Check, ArrowUp, MessageSquareText } from "lucide-react";
import { FileIcon } from "../ui/FileIcon";
import { useRowHover } from "../../lib/use-row-hover";
/** Where the hover icons are centred across the Name column: midway through the room between a
 *  typical name and the Size column, so the space either side of them looks even. */
const ACTION_CENTER = 0.71;
import { formatBytes, formatSpeed, formatEta } from "../../lib/format";
import { laneOf } from "../../lib/lane";
import { isArchive } from "../../lib/review";
import { openInFileManager, extractArchive, revealPath } from "../../lib/tauri/commands";
import { uploadSource } from "../../store/upload-sources";
import { usePreview } from "../../store/preview";
import { uploadReviewTarget } from "../../lib/review-upload";

const IS_MAC = typeof navigator !== "undefined" && /mac/i.test(navigator.platform || navigator.userAgent);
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
import { carrySelection, rowFill, panelRowFor, routeInfo } from "./row";
import { loadDlSettings } from "../../lib/dl-settings";
import { PaneGlyph } from "../ui/PaneGlyph";

/** Per-job stats the info panel can show when available (downloads only). */
export interface RowStats {
  startedAt?: number;
  peakSpeed?: number;
  minSpeed?: number;
}

interface TransferTableProps {
  rows: TransferRow[];
  /** Details panel expanded (true) or collapsed to a one-line strip (false). It's always there. */
  showDetails?: boolean;
  onToggleDetails?: () => void;
  /** Select mode (the Select button above): checkboxes and the selection pill show only while on.
   *  Outside it a click just highlights one transfer for the details panel, like Files. */
  selectMode?: boolean;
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
  /** Upload the original file again (a failed / cancelled upload). */
  onReupload?: (row: TransferRow, localPath: string) => void;
}

type RowActions = Omit<TransferTableProps, "rows" | "speedHistory" | "statsFor" | "selectMode">;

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
  // Uploads: the original file on this computer (remembered when the upload started).
  const original = row.upload ? uploadSource(row.accountId, row.dest, row.name) : undefined;
  if (row.upload && original && (row.state === "failed" || row.state === "cancelled") && a.onReupload) {
    items.push({ label: "Upload again", icon: RotateCcw, onClick: () => a.onReupload!(row, original) });
  }
  const review = row.upload && row.state === "completed" ? uploadReviewTarget(row.accountId, row.dest, row.name, row.size) : null;
  if (review) {
    items.push({ label: "Review in FDM", icon: MessageSquareText, onClick: () => usePreview.getState().open(row.accountId, review, [review], "review") });
  }
  if (row.upload && original) {
    items.push({ label: "Open file", icon: ExternalLink, separator: items.length > 0, onClick: () => void openInFileManager(original) });
    items.push({ label: IS_MAC ? "Show in Finder" : "Show in Explorer", icon: FolderOpen, onClick: () => void revealPath(original) });
  }
  if (done && row.item && a.onResumeFailed) {
    items.push({ label: row.state === "failed" ? "Retry" : "Download again", icon: RotateCcw, onClick: () => a.onResumeFailed!(row) });
  }
  // Navigate to source (in-app, Drive/Dropbox only) and open the local
  // destination in the OS file manager.
  const primary = !row.upload && laneOf(row.accountId) === "primary";
  // An upload's cloud folder (Drive / Dropbox) - open it in FDM.
  const toCloud = row.upload && laneOf(row.accountId) === "primary" && row.state !== "failed";
  // A finished download → open the actual file in its default app.
  if (row.state === "completed" && !row.upload && row.dest && row.name) {
    items.push({ label: "Open file", icon: ExternalLink, separator: items.length > 0, onClick: () => void openInFileManager(joinPath(row.dest, row.name)) });
    if (isArchive(row.name)) {
      items.push({ label: "Extract archive", icon: FileArchive, onClick: () => void extractHere(joinPath(row.dest, row.name)) });
    }
  }
  if (a.onGoToSource && primary) items.push({ label: "Go to source folder", icon: FolderSymlink, separator: items.length > 0 && row.state !== "completed", onClick: () => a.onGoToSource!(row) });
  if (a.onGoToSource && toCloud) items.push({ label: "Go to uploaded folder", icon: FolderSymlink, onClick: () => a.onGoToSource!(row) });
  if (a.onOpenDest && !row.upload && row.dest) items.push({ label: "Open destination folder", icon: FolderOpen, separator: items.length > 0 && !primary && row.state !== "completed", onClick: () => a.onOpenDest!(row) });
  if (a.onCopyLink && a.canCopyLink?.(row)) items.push({ label: "Copy link", icon: Link2, separator: true, onClick: () => a.onCopyLink!(row) });
  items.push({ label: "Copy name", icon: Copy, separator: !(a.onCopyLink && a.canCopyLink?.(row)), onClick: () => copyAndTell(row.name) });
  items.push({ label: "Copy source", icon: Copy, onClick: () => copy(original ?? row.source) });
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
/** The checkbox column is there only in Select mode. */
const cols = (d: Density, selecting: boolean) => (selecting ? COLS[d] : COLS[d].replace(/^22px /, ""));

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

/** Status: coloured dot + label (progress is drawn across the whole row). */
function StatusCell({ row, meta }: { row: TransferRow; meta?: string }) {
  const color = STATE_COLOR[row.state];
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
      {meta && <div className="tnum mt-[4px] truncate text-[11px] text-[var(--faint)]">{meta}</div>}
    </div>
  );
}

/** Hover actions inside the Name cell - same look as the file browser's row
 *  actions (24px faint icons, accent on hover, danger red). Built from the row's
 *  menu so the right actions show for each state. */
/** The hover actions a row shows (up to six, from its menu). */
function rowActionItems(row: TransferRow, actions: RowActions, onRequestDelete: (r: TransferRow) => void) {
  return buildMenu(row, actions, onRequestDelete).filter((m) => m.icon && m.icon !== Copy && m.icon !== FileArchive).slice(0, 6);
}
/** Width the hover icons take (24px buttons, 2px gaps, 8px padding): the text stops short of it. */
const actionsWidth = (n: number) => n * 24 + Math.max(0, n - 1) * 2 + 8;

function RowActionCluster({ row, actions, onRequestDelete }: { row: TransferRow; actions: RowActions; onRequestDelete: (r: TransferRow) => void }) {
  const items = rowActionItems(row, actions, onRequestDelete);
  if (!items.length) return null;
  return (
    // Centred on a fixed spot in the Name column (same as the file browser), so the icons line up
    // row to row; the name and path stop short of them while hovering (see the Name cell).
    <span
      className="absolute inset-y-0 z-10 hidden -translate-x-1/2 items-center gap-0.5 group-data-[hover]:flex"
      style={{ left: `${ACTION_CENTER * 100}%` }}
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
  row, index, selected, onSelect, onToggle, onContext, onRequestDelete, actions, density, selecting,
}: {
  density: Density;
  selecting: boolean;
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
  const fill = rowFill(row);
  return (
    <div
      role="row"
      data-row-id={row.id}
      data-hoverable
      onClick={onSelect}
      onContextMenu={onContext}
      aria-rowindex={index + 1}
      className={`group relative isolate grid cursor-pointer select-none items-center gap-3 px-5 py-[9px] text-[13px] transition-colors ${selected ? "bg-[var(--accw)]" : "data-[hover]:bg-[var(--hover)]"}`}
      style={{ gridTemplateColumns: cols(density, selecting) }}
    >
      {fill && (
        <span
          aria-hidden
          data-fill={fill.pct}
          className={`tt-fill ${fill.live ? "is-live" : ""}`}
          style={{ "--p": `${fill.pct}%`, "--pn": fill.pct / 100, "--c": STATE_COLOR[row.state] } as React.CSSProperties}
        />
      )}
      {selecting && (
        <input
          type="checkbox"
          aria-label={`Select ${row.name}`}
          checked={selected}
          onChange={() => {}}
          onClick={(e) => { e.stopPropagation(); onToggle(e.shiftKey); }}
        />
      )}
      <span className="relative flex min-w-0 items-center gap-3 self-stretch">
        <RowActionCluster row={row} actions={actions} onRequestDelete={onRequestDelete} />
        <span className="relative shrink-0">
          <FileIcon name={row.name} isDir={false} size={30} />
          {row.upload && (
            <span className="absolute -bottom-1 -right-1 grid h-[15px] w-[15px] place-items-center rounded-full bg-[var(--raised)] text-[var(--mut)] shadow-[var(--shadow-ring)]" data-tip="Upload">
              <ArrowUp size={9} strokeWidth={2.75} />
            </span>
          )}
        </span>
        <span
          className="min-w-0 leading-tight group-data-[hover]:[padding-right:calc(100%-var(--acts-l))]"
          style={{ "--acts-l": `calc(${ACTION_CENTER * 100}% - ${actionsWidth(rowActionItems(row, actions, onRequestDelete).length) / 2 + 10}px)` } as React.CSSProperties}
        >
          <span className="inline-block max-w-full truncate align-bottom font-medium text-[var(--ink)]">{row.name}</span>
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

/** "8:41 PM", or "Tue 8:41 PM" when it isn't today. */
function fmtClock(ms: number): string {
  const d = new Date(ms);
  const time = d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  return d.toDateString() === new Date().toDateString() ? time : `${d.toLocaleDateString(undefined, { weekday: "short" })} ${time}`;
}

function fmtDur(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ${String(s % 60).padStart(2, "0")}s`;
  const h = Math.floor(m / 60);
  return `${h}h ${String(m % 60).padStart(2, "0")}m`;
}

/** The details panel with nothing selected: the same frame, empty. */
function BlankPanel({ onCollapse, height }: { onCollapse?: () => void; height: number }) {
  return (
    <div className="ui-panel relative flex w-full flex-col items-center justify-center gap-1 px-[18px] py-[14px] text-center" style={{ height }}>
      {onCollapse && (
        <button onClick={onCollapse} aria-label="Collapse details" data-tip="Collapse details" className="icon-btn absolute right-[18px] top-[14px]">
          <PaneGlyph side="bottom" open />
        </button>
      )}
      <span className="text-[13px] text-[var(--faint)]">Select a transfer to see its details</span>
    </div>
  );
}


/** Right-hand details panel for the selected transfer (mirrors the Files
 *  details panel): file, status, progress ring, live graph, facts, actions. */
function InfoPanel({
  row, samples, stats, actions, onRequestDelete, onCollapse,
}: { row: TransferRow; samples: number[]; stats?: RowStats; actions: RowActions; onRequestDelete: (r: TransferRow) => void; onCollapse?: () => void }) {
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
  const startedAt = stats?.startedAt ?? (row.at && row.durationMs ? row.at - row.durationMs : undefined);
  const ext = row.name.includes(".") ? row.name.slice(row.name.lastIndexOf(".") + 1).toUpperCase() : "";
  const typeLabel = ext && ext.length <= 5 ? `${ext} file` : "";
  // Same actions as the row's right-click menu, minus the copy helpers.
  const buttons = buildMenu(row, actions, onRequestDelete).filter((m) => m.icon !== Copy);
  // Always the same nine facts in the same order ("–" where one doesn't apply), so every transfer's
  // panel - upload, download, failed - has the same shape and height, reflowing with the width.
  const dash = "–";
  const facts: { k: string; v: string }[] = [
    { k: "Started", v: startedAt ? fmtClock(startedAt) : dash },
    { k: done ? "Time taken" : "Running for", v: elapsedMs != null ? fmtDur(elapsedMs) : dash },
    { k: "Average speed", v: avg ? formatSpeed(avg) : dash },
    { k: "Peak speed", v: peak ? formatSpeed(peak) : dash },
    { k: "Type", v: typeLabel || dash },
    { k: "Account", v: row.account || dash },
    { k: row.upload ? "Uploaded from" : "Source", v: (row.upload ? uploadSource(row.accountId, row.dest, row.name) : undefined) ?? (row.source || dash) },
    { k: row.upload ? "Uploaded to" : "Saved to", v: row.dest || dash },
    active && row.eta != null && row.eta > 0 && row.eta < 72 * 3600
      ? { k: "Finishes", v: `around ${fmtClock(Date.now() + row.eta * 1000)}` }
      : { k: "Finished", v: row.at ? new Date(row.at).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" }) : dash },
  ];
  const eta = formatEta(row.eta);
  const route = routeInfo(row, loadDlSettings().connections);
  return (
    // Bottom details panel: who + actions | progress and live graph | the facts.
    <div className="ui-panel flex min-h-[232px] w-full flex-col gap-3 px-[18px] py-[14px]">
      {/* 1 - the file, its state, and what you can do with it */}
      <div className="flex min-w-0 items-center gap-3">
        <FileIcon name={row.name} isDir={false} size={34} />
        <div className="min-w-0 flex-1">
          <div className="select-text truncate text-[14.5px] font-medium text-[var(--ink)]" data-tip={row.name}>{row.name}</div>
          <div className="mt-0.5 inline-flex items-center gap-1.5 text-[12px] font-medium" style={{ color }}>
            <span className={`h-[7px] w-[7px] rounded-full ${active ? "animate-pulse" : ""}`} style={{ background: color }} />
            {stateLabel(row)}
          </div>
        </div>
        {buttons.length > 0 && (
          <div className="flex shrink-0 items-center gap-0.5 rounded-[var(--r-ctl)] bg-[var(--well)] p-[3px]">
            {buttons.map((b) => (
              <button
                key={b.label}
                onClick={() => b.onClick?.()}
                aria-label={b.label.replace("…", "")}
                data-tip={b.label.replace("…", "")}
                className={`grid h-[28px] w-[30px] place-items-center rounded-[var(--r-sm)] transition-colors ${
                  b.danger ? "text-[var(--err)] hover:bg-[color-mix(in_srgb,var(--err)_14%,transparent)]" : "text-[var(--mut)] hover:bg-[var(--raised)] hover:text-[var(--ink)]"
                }`}
              >
                {b.icon && <b.icon size={15} />}
              </button>
            ))}
          </div>
        )}
        {onCollapse && (
          <button onClick={onCollapse} aria-label="Collapse details" data-tip="Collapse details" className="icon-btn shrink-0">
            <PaneGlyph side="bottom" open />
          </button>
        )}
      </div>

      {/* 2 - progress, with the live speed graph beside it while it runs */}
      {/* One fixed height whatever sits here (graph, error, nothing), so panels never jump. */}
      <div className="flex h-[88px] min-w-0 items-stretch gap-4">
        <div className="flex w-[min(280px,40%)] shrink-0 flex-col justify-center">
          <div className="tnum flex items-baseline justify-between gap-2">
            <span className="text-[20px] font-semibold tracking-[-0.02em] text-[var(--ink)]">{pct}%</span>
            <span className="truncate text-[12px] text-[var(--mut)]">
              {formatBytes(moved)} of {formatBytes(row.size)}
            </span>
          </div>
          <div className="mt-2 h-[6px] overflow-hidden rounded-full bg-[var(--well)]">
            <div className="h-full rounded-full transition-[width] duration-700 ease-[var(--ease-out)]" style={{ width: `${pct}%`, background: color }} />
          </div>
          <div className="tnum mt-2 truncate text-[12px] text-[var(--mut)]">
            {active
              ? `${formatSpeed(row.speed)}${eta !== "·" ? ` · ${eta} left` : ""}`
              : !completed && remaining > 0
                ? `${formatBytes(remaining)} left`
                : completed
                  ? [elapsedMs != null ? `Done in ${fmtDur(elapsedMs)}` : "Done", row.at ? `finished ${fmtClock(row.at)}` : ""].filter(Boolean).join(" · ")
                  : ""}
          </div>
        </div>
        <div className="min-w-0 flex-1">
          {active ? (
            <SpeedGraph samples={samples} height={64} speed={row.speed} peak={peak} />
          ) : row.error ? (
            <div className="flex h-full items-center">
              <div
                className="inline-flex max-w-full items-center gap-1.5 rounded-full px-2.5 py-[5px] text-[12px] font-medium"
                style={{ color: row.state === "blocked" ? "var(--warn)" : "var(--err)", background: "color-mix(in srgb, currentColor 10%, transparent)" }}
              >
                <AlertCircle size={12} className="shrink-0" /> <span className="truncate" data-tip={row.error}>{row.error}</span>
              </div>
            </div>
          ) : null}
        </div>
        {/* Where it's coming from: server, service, protocol, connections / peers. */}
        <div className="hidden w-[250px] shrink-0 flex-col justify-center gap-[4px] border-l border-[var(--line)] pl-4 lg:flex">
          {/* Always four lines (blank ones keep their place) so the block is one size. */}
          {[...route, ...Array.from({ length: Math.max(0, 4 - route.length) }, () => ({ k: "", v: "" }))].slice(0, 4).map((f, i) => (
            <div key={i} className="flex h-[18px] min-w-0 items-baseline gap-2 text-[12px]">
              <span className="w-[78px] shrink-0 text-[var(--faint)]">{f.k}</span>
              <span className="tnum select-text truncate text-[var(--ink)]" data-tip={f.v.length > 24 ? f.v : undefined}>
                {f.v}
              </span>
            </div>
          ))}
        </div>
      </div>

      {/* 3 - the facts, reflowing to the width */}
      <div className="grid grid-cols-[repeat(auto-fill,minmax(150px,1fr))] content-start gap-x-5 gap-y-1.5 border-t border-[var(--line)] pt-2.5">
        {facts.map((f) => (
          <div key={f.k} className="min-w-0">
            <div className="text-[11px] text-[var(--faint)]">{f.k}</div>
            <div className="tnum select-text truncate text-[12.5px] text-[var(--ink)]" data-tip={f.v.length > 26 ? f.v : undefined}>
              {f.v}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

function DeleteDialog({ row, onClose, onConfirm }: { row: TransferRow; onClose: () => void; onConfirm: (withFiles: boolean) => void }) {
  return (
    <DeleteTransfersDialog
      title="Delete transfer"
      subtitle={row.name}
      body="Remove it from the list only, or also delete the downloaded files from disk? Deleting files can’t be undone."
      canDeleteFiles={!row.upload}
      onClose={onClose}
      onConfirm={onConfirm}
    />
  );
}

/** Confirm dialog for removing many transfers at once. */
function BulkDeleteDialog({ rows, onClose, onConfirm }: { rows: TransferRow[]; onClose: () => void; onConfirm: (withFiles: boolean) => void }) {
  return (
    <DeleteTransfersDialog
      title={`Delete ${rows.length} transfers`}
      body="Remove them from the list only, or also delete the downloaded files from disk? Deleting files can’t be undone."
      canDeleteFiles={rows.some((r) => !r.upload)}
      onClose={onClose}
      onConfirm={onConfirm}
    />
  );
}

function DeleteTransfersDialog({
  title,
  subtitle,
  body,
  canDeleteFiles,
  onClose,
  onConfirm,
}: {
  title: string;
  subtitle?: string;
  body: string;
  canDeleteFiles: boolean;
  onClose: () => void;
  onConfirm: (withFiles: boolean) => void;
}) {
  return (
    <Dialog
      onClose={onClose}
      tone="danger"
      icon={<Trash2 size={17} />}
      title={title}
      subtitle={subtitle && <span className="block truncate" data-tip={subtitle}>{subtitle}</span>}
      footer={
        <>
          <button onClick={onClose} className="btn">Cancel</button>
          <button onClick={() => onConfirm(false)} className="btn">Remove from list</button>
          {canDeleteFiles && (
            <button onClick={() => onConfirm(true)} className="btn danger-solid">
              <Trash2 size={15} /> Delete files too
            </button>
          )}
        </>
      }
    >
      {body}
    </Dialog>
  );
}

export function TransferTable({ rows, speedHistory, statsFor, showDetails = true, onToggleDetails, selectMode = false, ...actions }: TransferTableProps) {
  // Pointer-driven row hover (stays correct while the list scrolls under a
  // still cursor - WKWebView doesn't re-hit-test :hover on scroll).
  useRowHover();
  const [sel, setSel] = useState<Set<string>>(() => new Set());
  const anchorRef = useRef<string | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number; batch: boolean } | null>(null);
  const [pendingDelete, setPendingDelete] = useState<TransferRow | null>(null);
  const [pendingBulk, setPendingBulk] = useState<TransferRow[] | null>(null);

  // Keep the selection on the same transfers as they change state (queued →
  // downloading → finished get new row ids); drop only rows that are really gone,
  // so the details panel doesn't snap shut whenever a download starts or ends.
  // Done while rendering (React's "adjust state on prop change"), not in an effect, so the
  // panel never closes for a frame before the new selection applies.
  const [prevRows, setPrevRows] = useState(rows);
  if (prevRows !== rows) {
    setPrevRows(rows);
    const carried = carrySelection(sel, prevRows, rows);
    if (carried !== sel) setSel(carried);
  }

  // Leaving Select mode drops the picks, like Done in Files.
  const [prevMode, setPrevMode] = useState(selectMode);
  if (prevMode !== selectMode) {
    setPrevMode(selectMode);
    if (!selectMode && sel.size > 1) setSel(new Set());
  }

  const selectedRows = useMemo(() => rows.filter((r) => sel.has(r.id)), [rows, sel]);
  const single = sel.size === 1 ? selectedRows[0] : undefined;
  // The details panel is always there - about the selection, else the transfer that's running.
  const panelRow = panelRowFor(rows, sel);
  const panelOpen = showDetails;
  // The open panel is as tall as what it shows (it wraps on narrow windows) - measured, so the
  // open/close slide still animates to the right height.
  const openRef = useRef<HTMLDivElement>(null);
  const [openH, setOpenH] = useState(232);
  // The empty panel ("Select a transfer…") takes the details panel's height - remembered, so the
  // bar is one size whether or not a transfer is selected.
  const [infoH, setInfoH] = useState(() => Number(loadRaw("transfers_details_h_v1", "")) || 232);
  const hasPanelRow = !!panelRow;
  useEffect(() => {
    const el = openRef.current;
    if (!el) return;
    const measure = () => {
      const h = Math.max(232, Math.round(el.getBoundingClientRect().height));
      setOpenH(h);
      if (hasPanelRow) {
        setInfoH(h);
        saveRaw("transfers_details_h_v1", String(h));
      }
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [rows.length > 0, hasPanelRow]);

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
  const [marquee, setMarquee] = useState<{ x: number; y: number; w: number; h: number; leaving?: boolean; radii?: string } | null>(null);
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
      // Rounded corners that ease into the card's own rounding near its corners.
      const card = list.closest<HTMLElement>(".ui-panel")?.getBoundingClientRect();
      const radius = parseFloat(getComputedStyle(list.closest(".ui-panel") ?? list).borderTopLeftRadius) || 0;
      const radii = marqueeRadii({ x0: x, y0: y, x1: x + w, y1: y + h }, card && { l: card.left, t: card.top, r: card.right, b: card.bottom, radius })
        .map((v) => `${v}px`)
        .join(" ");
      setMarquee({ x, y, w, h, radii });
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
    // In Select mode a plain click adds or removes the row, as its checkbox would.
    if (selectMode && !e.shiftKey) {
      toggleRow(r, false);
      return;
    }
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
      else if (matches(e, "transfers.selectAll") && rows.length) {
        e.preventDefault();
        setSel(new Set(rows.map((r) => r.id)));
      } else if (matches(e, "transfers.delete") && sel.size && actions.onDelete) {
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
        style={{ gridTemplateColumns: cols(density, selectMode) }}
      >
        {selectMode && (
          <input
            type="checkbox"
            aria-label="Select all"
            checked={rows.length > 0 && sel.size === rows.length}
            onChange={() => setSel(sel.size === rows.length ? new Set() : new Set(rows.map((r) => r.id)))}
          />
        )}
        <span>Name</span>
        {density !== "compact" && <span className="text-right">Size</span>}
        <span>Status</span>
        {density === "full" && <span className="text-right">Speed</span>}
        {density === "full" && <span className="text-right">Time left</span>}
      </div>

      {/* Rows */}
      <div ref={listRef} onMouseDown={startMarquee} className={`min-h-0 flex-1 select-none overflow-auto pt-1 ${!panelOpen && onToggleDetails ? "pb-12" : "pb-1"}`}>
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
            selecting={selectMode}
          />
        ))}
      </div>

      {marquee && (
        <div
          className="pointer-events-none fixed z-[55] border border-[var(--acc)] bg-[var(--acc)]/10 ease-out"
          style={{
            left: marquee.x, top: marquee.y, width: marquee.w, height: marquee.h, borderRadius: marquee.radii,
            opacity: marquee.leaving ? 0 : 1,
            transition: marquee.leaving ? "opacity 320ms ease-out" : "none",
          }}
        />
      )}

      {/* With the details panel closed: a small "Details" button at the card's bottom-right opens it.
          Always there, easing in and out together with the panel's slide (no pop). */}
      {rows.length > 0 && onToggleDetails && (
        <button
          className="btn absolute bottom-3 right-3 z-10 h-[30px] gap-1.5 px-2.5 text-[12px] shadow-[var(--shadow-pop)] motion-reduce:!transition-none"
          onClick={onToggleDetails}
          aria-label="Show details"
          aria-hidden={panelOpen}
          tabIndex={panelOpen ? -1 : 0}
          style={{
            opacity: panelOpen ? 0 : 1,
            transform: panelOpen ? "translateY(6px) scale(0.96)" : "none",
            pointerEvents: panelOpen ? "none" : "auto",
            // In step with the panel's slide (same 0.38s and curve), both ways - no lag, no snap.
            transition: "opacity 0.38s var(--side-ease), transform 0.38s var(--side-ease)",
          }}
        >
          <PaneGlyph side="bottom" open={false} /> Details
        </button>
      )}

      {/* Floating selection pill (same pattern as the file browser). */}
      {selectMode && sel.size > 0 && (
        <SelectionPill
          rows={selectedRows}
          actions={actions}
          onClear={() => setSel(new Set())}
          onBulkDelete={() => setPendingBulk(selectedRows)}
        />
      )}
    </div>

      {/* Details panel: slides up from below the list when opened, and away completely when
          closed (the "Details" button on the list card brings it back). One element, no crossfade. */}
      {rows.length > 0 && (
        // 1px of room on every side (offset by -1px margins) so the clip for the slide doesn't shave
        // the card's 1px border ring; closed, it also takes back the gap above it.
        <div
          className="relative -mx-px -mb-px shrink-0 overflow-hidden motion-reduce:!transition-none"
          style={{
            height: panelOpen ? openH + 2 : 0,
            marginTop: panelOpen ? -1 : -15,
            transition: "height 0.38s var(--side-ease), margin-top 0.38s var(--side-ease)",
          }}
        >
          <div
            ref={openRef}
            aria-hidden={!panelOpen}
            inert={!panelOpen}
            className="absolute inset-x-px top-px"
            style={{ opacity: panelOpen ? 1 : 0, transition: "opacity 0.24s ease" }}
          >
            {panelRow ? (
              <InfoPanel
                row={panelRow}
                samples={(panelRow.jobId != null && speedHistory?.[panelRow.jobId]) || []}
                stats={panelRow.jobId != null ? statsFor?.(panelRow.jobId) : undefined}
                actions={actions}
                onRequestDelete={setPendingDelete}
                onCollapse={onToggleDetails}
              />
            ) : (
              <BlankPanel onCollapse={onToggleDetails} height={infoH} />
            )}
          </div>
        </div>
      )}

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
