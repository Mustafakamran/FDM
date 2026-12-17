import { AlertCircle, Check, Clock, Download, Loader2, RefreshCw } from "lucide-react";
import { useUpdater } from "../store/updater";
import { formatBytes } from "../lib/format";
import { FeedbackButton } from "./ui/FeedbackButton";
import { useRestartForUpdate } from "./useRestartForUpdate";

/**
 * Settings → About & updates: what the updater is doing - checking, the
 * background download (with progress), ready to restart, or up to date - plus Check for updates.
 */
export function UpdateStatus({ appVersion }: { appVersion: string }) {
  const u = useUpdater();
  const { restart, dialog } = useRestartForUpdate();
  const pct =
    u.total > 0
      ? Math.min(100, Math.round((u.downloaded / u.total) * 100))
      : null;

  return (
    <div className="flex flex-col gap-3 py-1">
      <div className="flex items-center gap-3">
        <span className="grid h-9 w-9 shrink-0 place-items-center rounded-[var(--r-ctl)] bg-[var(--accw)] text-[var(--acc)]">
          {u.phase === "downloading" ||
          u.phase === "checking" ||
          u.phase === "installing" ? (
            <Loader2 size={16} className="animate-spin" />
          ) : u.phase === "ready" || u.phase === "waiting" ? (
            <Download size={16} />
          ) : u.phase === "error" ? (
            <AlertCircle size={16} className="text-[var(--err)]" />
          ) : u.phase === "notready" ? (
            <Clock size={16} />
          ) : (
            <Check size={16} />
          )}
        </span>
        <div className="min-w-0 flex-1">
          <div className="text-[14px] font-medium text-[var(--ink)]">
            {u.phase === "downloading"
              ? `Downloading FDM ${u.version}${pct != null ? ` · ${pct}%` : "…"}`
              : u.phase === "waiting"
                ? `FDM ${u.version} is available`
                : u.phase === "ready"
                  ? `FDM ${u.version} is ready to install`
                  : u.phase === "installing"
                    ? "Restarting to update…"
                    : u.phase === "checking"
                      ? "Checking for updates…"
                      : u.phase === "error"
                        ? u.version ? "The update didn't finish" : "Couldn't check for updates"
                        : u.phase === "notready"
                          ? "A new version is on its way"
                        : u.phase === "uptodate"
                          ? "You're on the latest version"
                          : "Updates"}
          </div>
          <div className="text-[12.5px] text-[var(--mut)]">
            {u.phase === "waiting" ? (
              "It downloads after your transfers finish, so they keep full speed."
            ) : u.phase === "downloading" ? (
              "In the background - keep working, you'll be asked to restart when it's done."
            ) : u.phase === "ready" ? (
              `You're on ${appVersion}. Restart FDM to finish.`
            ) : u.phase === "error" ? (
              <span title={u.errorDetail}>{u.error}</span>
            ) : u.phase === "notready" ? (
              "It's still being prepared for this computer. FDM will get it by itself when it's ready."
            ) : (
              "FDM checks automatically and downloads updates in the background."
            )}
          </div>
        </div>
        {u.phase === "ready" ? (
          <button className="btn primary shrink-0" onClick={restart}>
            <RefreshCw size={14} /> Restart to update
          </button>
        ) : u.phase === "waiting" ? (
          <button className="btn shrink-0" onClick={() => void u.downloadNow()}>
            <Download size={14} /> Download now
          </button>
        ) : u.phase === "downloading" || u.phase === "installing" ? null : (
          <FeedbackButton
            variant="secondary"
            onAction={async () => {
              await u.check(true);
              if (useUpdater.getState().phase === "error")
                throw new Error("check failed");
            }}
            disabled={u.phase === "checking"}
          >
            <RefreshCw size={15} /> Check for updates
          </FeedbackButton>
        )}
      </div>
      {u.phase === "downloading" && (
        <div>
          <div
            className="h-[6px] overflow-hidden rounded-full bg-[var(--hover)]"
            role="progressbar"
            aria-label="Update download"
            aria-valuenow={pct ?? undefined}
          >
            <div
              className={`h-full rounded-full bg-[var(--acc)] transition-[width] duration-500 ease-[var(--ease-out)] ${pct == null ? "w-1/3 animate-pulse" : ""}`}
              style={pct != null ? { width: `${pct}%` } : undefined}
            />
          </div>
          {u.total > 0 && (
            <div className="tnum mt-1.5 text-[11.5px] text-[var(--faint)]">
              {formatBytes(u.downloaded)} of {formatBytes(u.total)}
            </div>
          )}
        </div>
      )}
      {dialog}
    </div>
  );
}
