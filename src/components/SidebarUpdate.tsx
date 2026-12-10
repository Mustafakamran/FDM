import { AlertCircle, Download, Loader2, RefreshCw } from "lucide-react";
import { useUpdater } from "../store/updater";
import { formatBytes } from "../lib/format";
import StarBorder from "./reactbits/StarBorder";
import { Shiny } from "./ui/Effects";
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
  const Icon = phase === "installing" ? Loader2 : phase === "error" ? AlertCircle : phase === "waiting" || phase === "downloading" ? Download : RefreshCw;

  if (collapsed) {
    const tip = phase === "ready" ? `FDM ${version} is ready - click to restart` : phase === "downloading" ? `Downloading FDM ${version} · ${pct}%` : `${title} · FDM ${version}`;
    const R = 17;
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
            <svg viewBox="0 0 38 38" className="s-upd3-ring" aria-hidden>
              <circle cx="19" cy="19" r={R} className="track" />
              <circle cx="19" cy="19" r={R} className="fill" strokeDasharray={C} strokeDashoffset={C * (1 - pct / 100)} />
            </svg>
          )}
          <Icon size={15} className={phase === "installing" ? "animate-spin" : ""} />
          {phase === "ready" && <span className="s-upd3-dot" />}
        </button>
        {dialog}
      </>
    );
  }

  const sub =
    phase === "waiting"
      ? "Downloads after your transfers finish"
      : phase === "downloading"
        ? "Downloading in the background"
        : phase === "installing"
          ? "Installing the update"
          : phase === "error"
            ? error || "Something went wrong"
            : "Restart FDM to finish";

  // Folder-style card: a soft blurred art band with the version, and a dark folder (with a tab)
  // holding what's happening and the one thing to do.
  return (
    <>
      <section className={`s-upd4 animate-pop is-${phase}`} aria-label="FDM update">
        <div className="s-upd4-artbox" aria-hidden>
          <div className="s-upd4-art" />
        </div>
        <span className="s-upd4-ver tnum">FDM {version}</span>
        <div className="s-upd4-body">
          {/* Folder tab: raised on the left, easing down into the body with an S-curve. */}
          <span className="s-upd4-tab" aria-hidden />
          <svg className="s-upd4-curve" viewBox="0 0 30 14" preserveAspectRatio="none" aria-hidden>
            <path d="M0 0 C 13 0, 15 14, 30 14 L 0 14 Z" />
          </svg>
          <div className="relative text-[14px] font-semibold leading-tight text-[var(--ink)]">
            {phase === "ready" || phase === "waiting" ? <Shiny>{title}</Shiny> : title}
          </div>
          <div className={`relative mt-[3px] line-clamp-2 text-[12px] leading-snug ${phase === "error" ? "text-[var(--err)]" : "text-[var(--mut)]"}`} title={phase === "error" ? error : undefined}>
            {sub}
          </div>

          {phase === "downloading" && (
            <>
              <div className="s-upd4-bar" role="progressbar" aria-label="Update download" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct}>
                <span style={{ width: `${Math.max(pct, 2)}%` }} />
              </div>
              <div className="tnum mt-[8px] flex items-end justify-between text-[var(--ink)]">
                <span className="leading-none">
                  <span className="text-[30px] font-semibold tracking-[-0.03em]">{pct}</span>
                  <span className="ml-[3px] text-[13px] text-[var(--mut)]">%</span>
                </span>
                {total > 0 && (
                  <span className="pb-[3px] text-[11.5px] font-medium text-[var(--ink)]">
                    {formatBytes(downloaded)} of {formatBytes(total)}
                  </span>
                )}
              </div>
            </>
          )}

          {phase === "waiting" && (
            <UpdateButton onClick={() => void downloadNow()}>
              <Download size={13} strokeWidth={2.4} /> Download now
            </UpdateButton>
          )}
          {phase === "ready" && (
            <UpdateButton onClick={restart}>
              <RefreshCw size={13} strokeWidth={2.4} /> Restart to update
            </UpdateButton>
          )}
          {phase === "error" && (
            <UpdateButton onClick={restart}>
              <RefreshCw size={13} strokeWidth={2.4} /> Try again
            </UpdateButton>
          )}
          {phase === "installing" && (
            <div className="mt-[12px] flex items-center gap-2 text-[12px] text-[var(--mut)]">
              <Loader2 size={14} className="animate-spin" /> One moment…
            </div>
          )}
        </div>
      </section>
      {dialog}
    </>
  );
}

/** The card's one action, with React Bits StarBorder: a small light laps its outline. */
function UpdateButton({ onClick, children }: { onClick: () => void; children: React.ReactNode }) {
  return (
    <StarBorder
      as="button"
      className="s-upd4-btn"
      onClick={onClick}
      color="#ffffff"
      backgroundColor="var(--acc)"
      textColor="var(--onacc)"
      borderColor="color-mix(in srgb, var(--onacc) 18%, transparent)"
      radius={10}
      duration={3.5}
      glow={0.8}
      hover="brighten"
    >
      {children}
    </StarBorder>
  );
}
