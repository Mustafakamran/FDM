import { AlertCircle, Download, Loader2, RefreshCw, Sparkles } from "lucide-react";
import { useUpdater } from "../store/updater";
import { formatBytes } from "../lib/format";
import { useRestartForUpdate } from "./useRestartForUpdate";

/**
 * The update card at the bottom of the sidebar. It shows up as soon as FDM finds an update and stays
 * until you restart: waiting (while your transfers run - it won't steal their bandwidth), downloading
 * (with progress), then Restart to update. Collapsed, it's the rail icon with a progress ring / dot.
 */
export function SidebarUpdate({ collapsed }: { collapsed: boolean }) {
  const { phase, version, error, downloaded, total, downloadNow } = useUpdater();
  const { restart, dialog } = useRestartForUpdate();

  const show = phase === "waiting" || phase === "downloading" || phase === "ready" || phase === "installing" || (phase === "error" && !!version);
  if (!show) return null;

  const pct = total > 0 ? Math.min(100, Math.round((downloaded / total) * 100)) : 0;
  const title =
    phase === "waiting"
      ? "New update"
      : phase === "downloading"
        ? "Downloading update"
        : phase === "installing"
          ? "Restarting…"
          : phase === "error"
            ? "Update didn't finish"
            : "Update ready";
  const Icon = phase === "installing" ? Loader2 : phase === "error" ? AlertCircle : phase === "waiting" || phase === "downloading" ? Download : Sparkles;

  if (collapsed) {
    const tip = phase === "ready" ? `FDM ${version} is ready - click to restart` : phase === "downloading" ? `Downloading FDM ${version} · ${pct}%` : `${title} · FDM ${version}`;
    const R = 16;
    const C = 2 * Math.PI * R;
    return (
      <>
        <button
          className={`s-upd3-rail animate-pop ${phase === "ready" ? "is-ready" : ""}`}
          data-tip={tip}
          aria-label={tip}
          onClick={phase === "ready" || phase === "error" ? restart : phase === "waiting" ? () => void downloadNow() : undefined}
        >
          {phase === "downloading" && (
            <svg viewBox="0 0 36 36" className="s-upd3-ring" aria-hidden>
              <circle cx="18" cy="18" r={R} className="track" />
              <circle cx="18" cy="18" r={R} className="fill" strokeDasharray={C} strokeDashoffset={C * (1 - pct / 100)} />
            </svg>
          )}
          <Icon size={15} className={phase === "installing" ? "animate-spin" : ""} />
          {phase === "ready" && <span className="s-upd3-dot" />}
        </button>
        {dialog}
      </>
    );
  }

  return (
    <>
      <section className={`s-upd3 animate-pop is-${phase}`} aria-label="FDM update">
        <div className="flex items-center gap-[10px]">
          <span className="s-upd3-ico">
            <Icon size={16} className={phase === "installing" ? "animate-spin" : ""} />
          </span>
          <span className="min-w-0 flex-1 leading-tight">
            <span className="block truncate text-[13px] font-semibold text-[var(--ink)]">{title}</span>
            <span className="tnum block truncate text-[11.5px] text-[var(--mut)]">FDM {version}</span>
          </span>
        </div>

        {phase === "waiting" && (
          <>
            <p className="s-upd3-note">Downloads after your transfers finish, so they keep full speed.</p>
            <button className="s-upd3-btn is-quiet" onClick={() => void downloadNow()}>
              <Download size={13} strokeWidth={2.3} /> Download now
            </button>
          </>
        )}

        {phase === "downloading" && (
          <div className="mt-[10px]">
            <div className="s-upd3-bar" role="progressbar" aria-label="Update download" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct}>
              <span style={{ width: `${Math.max(pct, 3)}%` }} />
            </div>
            <div className="tnum mt-[6px] flex justify-between text-[11px] text-[var(--faint)]">
              <span>{pct}%</span>
              {total > 0 && (
                <span>
                  {formatBytes(downloaded)} of {formatBytes(total)}
                </span>
              )}
            </div>
          </div>
        )}

        {phase === "ready" && (
          <>
            <p className="s-upd3-note">Downloaded. Restart FDM to finish updating.</p>
            <button className="s-upd3-btn" onClick={restart}>
              <RefreshCw size={13} strokeWidth={2.4} /> Restart to update
            </button>
          </>
        )}

        {phase === "error" && (
          <>
            <p className="s-upd3-note text-[var(--err)]" title={error}>
              {error ? error.slice(0, 90) : "Something went wrong."}
            </p>
            <button className="s-upd3-btn is-quiet" onClick={restart}>
              <RefreshCw size={13} strokeWidth={2.4} /> Try again
            </button>
          </>
        )}
      </section>
      {dialog}
    </>
  );
}
