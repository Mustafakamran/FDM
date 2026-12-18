import { AlertCircle, CircleArrowUp, Clock, Download, Loader2, RefreshCw } from "lucide-react";
import { formatUiBuild, UI_BUILD } from "../lib/ui-build";
import { useUpdater } from "../store/updater";
import { formatBytes } from "../lib/format";
import { FeedbackButton } from "./ui/FeedbackButton";
import { useRestartForUpdate } from "./useRestartForUpdate";

/**
 * Settings → About: what the updater is doing - checking, the
 * background download (with progress), ready to restart, or up to date - plus Check for updates.
 */
export function UpdateStatus({ appVersion }: { appVersion: string }) {
  const u = useUpdater();
  const { restart, dialog } = useRestartForUpdate();
  const pct =
    u.total > 0
      ? Math.min(100, Math.round((u.downloaded / u.total) * 100))
      : null;

  const built = formatUiBuild(UI_BUILD);
  const version = [`Version ${appVersion || "-"}`, built && `interface ${built}`].filter(Boolean).join(" · ");
  // With nothing else to say about the update, the line is the version itself.
  const quiet = ["idle", "checking", "uptodate"].includes(u.phase);
  const working = ["downloading", "checking", "installing"].includes(u.phase);

  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center gap-4">
        <span className={`grid w-[46px] shrink-0 place-items-center ${u.phase === "error" ? "text-[var(--err)]" : "text-[var(--acc)]"}`}>
          {working ? (
            <Loader2 size={21} className="animate-spin" />
          ) : u.phase === "ready" || u.phase === "waiting" ? (
            <Download size={21} />
          ) : u.phase === "error" ? (
            <AlertCircle size={21} />
          ) : u.phase === "notready" ? (
            <Clock size={21} />
          ) : (
            <CircleArrowUp size={22} />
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
                          ? "FDM is up to date"
                          : "FDM"}
          </div>
          <div className="tnum select-text text-[12.5px] text-[var(--mut)]">
            {quiet ? version : u.phase === "waiting" ? (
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
              version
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
