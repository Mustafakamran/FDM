import { useEffect, useMemo, useRef, useState } from "react";
import { SharePopover } from "./SharePopover";
import { RcClient } from "../lib/rc/client";
import { buildFs, type RcItem } from "../lib/rc/browse";
import type { Account } from "../lib/tauri/commands";
import { useToasts } from "../store/toast";
import { loadJson, saveJson } from "../lib/persisted";
import { ArrowDownUp, CheckSquare } from "lucide-react";
import { useShallow } from "zustand/react/shallow";
import { useApp, type TransferFilter } from "../store/app";
import { useTransfers } from "../store/transfers";
import { useHistory } from "../store/history";
import { formatSpeed } from "../lib/format";
import { openInFileManager, deleteDownloadFiles } from "../lib/tauri/commands";
import { Button, EmptyState, PageHeader } from "./ui";
import { SpeedGraph } from "./ui/SpeedGraph";
import { TransferTable } from "./transfers/TransferTable";
import { providerName } from "./icons";
import { jobRow, queueRow, queueForTab, historyRow, uploadEntryRow, type TransferRow, type LabelOf } from "./transfers/row";

const FILTERS: { key: TransferFilter; label: string }[] = [
  { key: "all", label: "All" },
  { key: "downloading", label: "Downloading" },
  { key: "uploading", label: "Uploading" },
  { key: "completed", label: "Completed" },
  { key: "failed", label: "Failed" },
];

/**
 * The unified Transfers screen: every download (Drive / Dropbox / web / torrent)
 * AND every upload in one torrent-style table, filtered by direction/state.
 * Replaces the separate Downloads, Web Downloads, and Uploads views.
 */
const DETAILS_KEY = "transfers_details_v1";

export function TransfersView({ filter }: { filter: TransferFilter }) {
  // Right-hand details panel, toggleable like the file browser's (remembered).
  const [selectMode, setSelectMode] = useState(false);
  const [showDetails, setShowDetailsRaw] = useState(() => loadJson<boolean>(DETAILS_KEY, true));
  const setShowDetails = (f: (v: boolean) => boolean) =>
    setShowDetailsRaw((v) => {
      const n = f(v);
      saveJson(DETAILS_KEY, n);
      return n;
    });
  const showTransfers = useApp((s) => s.showTransfers);
  const setView = useApp((s) => s.setView);
  const accounts = useApp((s) => s.accounts);
  const jobs = useTransfers((s) => s.jobs);
  const queue = useTransfers((s) => s.queue);
  const uploads = useTransfers((s) => s.uploads);
  const inflight = useTransfers((s) => s.inflight);
  const speedHistory = useTransfers((s) => s.speedHistory);
  const { cancel, pause, resumePaused, removeQueued, forceStart, deleteJob, enqueue, dismissUpload } = useTransfers(
    useShallow((s) => ({
      cancel: s.cancel,
      pause: s.pause,
      resumePaused: s.resumePaused,
      removeQueued: s.removeQueued,
      forceStart: s.forceStart,
      deleteJob: s.deleteJob,
      enqueue: s.enqueue,
      dismissUpload: s.dismissUpload,
    })),
  );
  const history = useHistory((s) => s.items);
  // Finished uploads persist separately (they used to vanish once toasted).
  const uploadHistory = useHistory((s) => s.uploads);
  const clearHistory = useHistory((s) => s.clear);
  const removeEntry = useHistory((s) => s.removeEntry);
  const removeUpload = useHistory((s) => s.removeUpload);

  const labelOf = useMemo<LabelOf>(() => {
    const byId = new Map(accounts.map((a) => [a.id, a.label]));
    return (id: string) => byId.get(id) ?? id;
  }, [accounts]);

  // Account label with its provider, e.g. "Google Drive · filmsbynorthgate", for
  // the info panel's Account field.
  const accountDisplay = useMemo(() => {
    const byId = new Map(accounts.map((a) => [a.id, a]));
    return (id: string) => {
      const a = byId.get(id);
      return a ? `${providerName(a.provider)} · ${a.label}` : labelOf(id);
    };
  }, [accounts, labelOf]);

  // Split the raw state into direction/state buckets.
  const dlActive = jobs.filter((j) => !j.finished && !j.cancelled);
  const upActive = uploads.filter((u) => !u.finished && !u.cancelled);

  const activeCount = dlActive.length + upActive.length + queue.filter((q) => !q.paused).length;
  const totalSpeed =
    dlActive.reduce((s, j) => s + Math.max(0, j.speed), 0) +
    upActive.reduce((s, u) => s + Math.max(0, u.speed), 0);
  const completedCount = history.filter((h) => h.status === "success").length + uploadHistory.filter((u) => u.status === "success").length;
  const hasHistory = history.length > 0 || uploadHistory.length > 0;

  const rows: TransferRow[] = [];
  const showDl = filter === "all" || filter === "downloading";
  const showUp = filter === "all" || filter === "uploading";
  const showCompleted = filter === "all" || filter === "completed";
  const showFailed = filter === "all" || filter === "failed";
  const itemByJob = new Map(inflight.map((i) => [i.jobId, i.item]));
  if (showDl) {
    for (const j of dlActive) rows.push(jobRow(j, labelOf, itemByJob.get(j.jobId)));
  }
  // Queued downloads: ones that need attention belong to Failed (where they're counted).
  const queuePos = new Map(queue.map((q, i) => [q.id, i + 1]));
  for (const q of queueForTab(queue, filter)) rows.push(queueRow(q, queuePos.get(q.id)!, labelOf));
  if (showUp) {
    for (const u of upActive) rows.push(jobRow(u, labelOf));
  }
  if (showCompleted || showFailed) {
    for (const h of history) {
      const ok = h.status === "success";
      if ((ok && showCompleted) || (!ok && showFailed)) rows.push(historyRow(h, labelOf));
    }
    // Finished uploads: shown in All / Completed / Failed, and in the
    // Uploading tab too so its history is visible there.
    for (const u of uploadHistory) {
      const ok = u.status === "success";
      if ((ok && showCompleted) || (!ok && showFailed)) rows.push(uploadEntryRow(u, labelOf));
    }
  }
  if (filter === "uploading") {
    for (const u of uploadHistory) rows.push(uploadEntryRow(u, labelOf));
  }

  // Show the provider alongside the account name in the info panel (queue rows
  // keep their "· #position" label).
  for (const r of rows) if (!r.queueId) r.account = accountDisplay(r.accountId);

  // ---- Copy link: the real Drive / Dropbox share link of the transferred file.
  // Downloads use the source item (Drive by file id); uploads look the file up
  // at its destination (Drive needs its id first, via operations/stat).
  const [share, setShare] = useState<{ account: Account; item: RcItem; anchor?: { x: number; y: number } } | null>(null);
  const lastPointer = useRef<{ x: number; y: number } | undefined>(undefined);
  useEffect(() => {
    const down = (e: MouseEvent) => (lastPointer.current = { x: e.clientX, y: e.clientY });
    document.addEventListener("mousedown", down, true);
    return () => document.removeEventListener("mousedown", down, true);
  }, []);
  const cloudAccount = (r: TransferRow) => {
    const a = accounts.find((x) => x.id === r.accountId);
    return a && (a.provider === "drive" || a.provider === "dropbox") ? a : undefined;
  };
  const cloudPath = (r: TransferRow) => {
    if (r.upload) return r.dest && r.name ? `${r.dest.replace(/\/+$/, "")}/${r.name}`.replace(/^\/+/, "") : "";
    return r.item?.path ?? "";
  };
  const canCopyLink = (r: TransferRow) => !!cloudAccount(r) && !!cloudPath(r) && (!r.upload || r.state === "completed");
  const copyLink = async (r: TransferRow) => {
    const account = cloudAccount(r);
    const path = cloudPath(r);
    if (!account || !path) return;
    const anchor = lastPointer.current;
    let id = !r.upload && r.item?.id && !/^https?:/i.test(r.item.id) ? r.item.id : undefined;
    if (account.provider === "drive" && !id) {
      try {
        const res = await new RcClient().call<{ item?: RcItem }>("operations/stat", { fs: buildFs(account), remote: path });
        id = res.item?.ID;
      } catch (e) {
        useToasts.getState().push(`Couldn’t find ${r.name} on Drive: ${e instanceof Error ? e.message : String(e)}`, "error");
        return;
      }
    }
    setShare({ account, anchor, item: { Name: r.name, Path: path, Size: r.size, IsDir: false, ModTime: "", MimeType: "", ID: id } });
  };

  const statsFor = (jobId: number) => inflight.find((i) => i.jobId === jobId)?.stats;

  // Tile + tab numbers.
  const queuedCount = queue.filter((q) => !q.paused).length;
  const failedCount =
    history.filter((h) => h.status === "failed").length +
    uploadHistory.filter((u) => u.status === "failed").length +
    queue.filter((q) => q.blocked).length;
  // Total speed over time: sum the live jobs' recent samples (aligned at the end).
  const totalSamples = (() => {
    const series = [...dlActive, ...upActive].map((j) => speedHistory[j.jobId] ?? []).filter((a) => a.length);
    const n = Math.max(0, ...series.map((a) => a.length));
    return Array.from({ length: n }, (_, k) => series.reduce((sum, a) => sum + (a[a.length - n + k] ?? 0), 0));
  })();
  const counts: Record<TransferFilter, number> = {
    all: 0,
    downloading: dlActive.length + queueForTab(queue, "downloading").length,
    uploading: upActive.length,
    completed: completedCount,
    failed: failedCount,
  };

  return (
    <div className="flex h-full min-h-0 flex-col gap-[14px] pl-1 pr-4 pt-[11px]">
      <PageHeader
        title="Transfers"
        sub={
          <>
            {activeCount} active · <span className="font-medium text-[var(--ink)]">{totalSpeed > 0 ? formatSpeed(totalSpeed) : "0 B/s"}</span> total · {completedCount} completed
          </>
        }
      />
      {/* Slim live summary: total-speed sparkline + inline stats. */}
      <div className="ui-panel flex h-[64px] shrink-0 items-center gap-5 overflow-hidden pl-4 pr-5">
        <div className="flex min-w-[150px] flex-col justify-center">
          <span className="text-[12px] text-[var(--mut)]">Total speed</span>
          <span className="tnum text-[19px] font-semibold leading-tight tracking-[-0.02em] text-[var(--ink)]">
            {totalSpeed > 0 ? formatSpeed(totalSpeed) : "Idle"}
          </span>
        </div>
        <div className="h-[40px] min-w-0 flex-1">{totalSamples.length > 1 && <SpeedGraph samples={totalSamples} height={40} color="var(--acc)" />}</div>
        {[
          { label: "Downloading", value: dlActive.length, onClick: () => showTransfers("downloading") },
          { label: "Uploading", value: upActive.length, onClick: () => showTransfers("uploading") },
          { label: "Queued", value: queuedCount, onClick: () => showTransfers("downloading") },
          { label: "Completed", value: completedCount, onClick: () => showTransfers("completed") },
          { label: "Attention", value: failedCount, onClick: () => showTransfers("failed"), warn: failedCount > 0 },
        ].map((st) => (
          <button key={st.label} onClick={st.onClick} className="flex shrink-0 flex-col items-start rounded-[var(--r-ctl)] px-2 py-1 transition-colors hover:bg-[var(--hover)]">
            <span className="text-[12px] text-[var(--mut)]">{st.label}</span>
            <span className={`tnum text-[16px] font-semibold leading-tight ${st.warn ? "text-[var(--err)]" : "text-[var(--ink)]"}`}>{st.value}</span>
          </button>
        ))}
      </div>

      <div className="flex items-center gap-2">
        <div className="seg">
          {FILTERS.map((t) => {
            const n = counts[t.key];
            return (
              <button key={t.key} onClick={() => showTransfers(t.key)} className={filter === t.key ? "on" : ""}>
                {t.label}
                {n > 0 && <span className="tnum text-[11.5px] text-[var(--mut)]">{n}</span>}
              </button>
            );
          })}
        </div>
        <div className="flex-1" />
        {rows.length > 0 && (
          <button
            onClick={() => setSelectMode((on) => !on)}
            aria-pressed={selectMode}
            data-tip={selectMode ? "Stop selecting" : "Pick several transfers"}
            className={`btn h-[30px] gap-1.5 px-2.5 text-[12.5px] ${selectMode ? "select-on" : ""}`}
          >
            <CheckSquare size={14} /> {selectMode ? "Done" : "Select"}
          </button>
        )}
        {hasHistory && (
          <Button variant="ghost" onClick={() => clearHistory()}>
            Clear history
          </Button>
        )}
      </div>

      <div className="flex min-h-0 flex-1 flex-col">
        {rows.length === 0 ? (
          <div className="ui-panel flex flex-1 items-center justify-center">
          <EmptyState
            icon={<ArrowDownUp size={20} />}
            title={
              filter === "failed" ? "No failed transfers"
              : filter === "completed" ? "No completed transfers yet"
              : filter === "uploading" ? "Nothing uploading"
              : filter === "downloading" ? "Nothing downloading"
              : "No transfers yet"
            }
            body="Downloads and uploads show up here."
          />
          </div>
        ) : (
          <TransferTable
            rows={rows}
            selectMode={selectMode}
            showDetails={showDetails}
            onToggleDetails={() => setShowDetails((v) => !v)}
            speedHistory={speedHistory}
            statsFor={statsFor}
            onPause={pause}
            onCancel={cancel}
            onResumeQueued={resumePaused}
            onRemoveQueued={removeQueued}
            onForceStart={forceStart}
            onResumeFailed={(r) => { if (r.item) { enqueue(r.accountId, [r.item], r.dest); if (r.jobId != null) removeEntry(r.jobId); } }}
            onGoToSource={(r) => {
              // An upload: its cloud folder. A download: the folder it came from.
              const parent = r.upload ? r.dest.replace(/^\/+|\/+$/g, "") : r.source.includes("/") ? r.source.split("/").slice(0, -1).join("/") : "";
              setView({ kind: "browse", accountId: r.accountId, section: "all", path: parent });
            }}
            onReupload={(r, localPath) => void useTransfers.getState().startUploads(r.accountId, [localPath], r.dest)}
            onOpenDest={(r) => { void openInFileManager(r.dest); }}
            canCopyLink={canCopyLink}
            onCopyLink={(r) => void copyLink(r)}
            onDelete={async (r, withFiles) => {
              if (r.queueId) removeQueued(r.queueId);
              else if (r.jobId != null) { if (r.upload) { dismissUpload(r.jobId); removeUpload(r.jobId); } else await deleteJob(r.jobId); }
              if (withFiles && !r.upload && r.name) {
                try { await deleteDownloadFiles(r.dest, r.name); } catch { /* file may already be gone */ }
              }
            }}
          />
        )}
      </div>
      {share && <SharePopover account={share.account} item={share.item} anchor={share.anchor} onClose={() => setShare(null)} />}
    </div>
  );
}
