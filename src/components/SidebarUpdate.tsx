import { AlertCircle, ArrowDown, Check, RefreshCw, X } from "lucide-react";
import { useUpdater } from "../store/updater";
import { formatBytes } from "../lib/format";
import { FeedbackButton } from "./ui/FeedbackButton";

/**
 * Software-update card at the bottom of the sidebar. One element that follows
 * the sidebar: expanded it's a card (title, version, progress, actions);
 * collapsed it narrows to a single rail button whose ring shows the progress.
 * Its badge sits on the rail's icon line in both states, so only the width
 * animates (same rule as every other sidebar row - see .s-upd in index.css).
 */
export function SidebarUpdate({ collapsed }: { collapsed: boolean }) {
  const { phase, version, downloaded, total, dismissed, error, install, dismiss } = useUpdater();

  const show = (phase === "available" && !dismissed) || phase === "downloading" || phase === "ready" || (phase === "error" && !!version);
  if (!show) return null;

  const pct = total > 0 ? Math.min(100, (downloaded / total) * 100) : null;

  const title =
    phase === "available" ? "Update available" : phase === "downloading" ? "Downloading update" : phase === "ready" ? "Restarting…" : "Update failed";
  const sub =
    phase === "available"
      ? `Version ${version}`
      : phase === "downloading"
        ? total > 0
          ? `${formatBytes(downloaded)} of ${formatBytes(total)}`
          : `FDM ${version}`
        : phase === "ready"
          ? `Installing FDM ${version}`
          : error || "Something went wrong";
  const tip =
    phase === "available"
      ? `FDM ${version} available - click to install`
      : phase === "downloading"
        ? `Downloading FDM ${version}${pct !== null ? ` · ${Math.round(pct)}%` : ""}`
        : phase === "ready"
          ? "Restarting…"
          : "Update failed - click to retry";

  // Collapsed: the whole card is one button (install / retry); expanded the
  // explicit buttons do that instead.
  const railAction = collapsed && (phase === "available" || phase === "error") ? () => void install() : undefined;

  return (
    <div
      className={`s-upd animate-pop ${collapsed ? "is-rail" : ""} ${railAction ? "cursor-pointer" : ""}`}
      data-tip={collapsed ? tip : undefined}
      onClick={railAction}
      role={railAction ? "button" : undefined}
      aria-label={railAction ? tip : undefined}
    >
      <div className="flex items-center gap-[10px]">
        <Ring pct={phase === "downloading" ? pct : phase === "ready" ? 100 : null} spin={phase === "downloading" && pct === null}>
          {phase === "available" ? (
            <ArrowDown size={14} strokeWidth={2.4} />
          ) : phase === "ready" ? (
            <Check size={14} strokeWidth={2.4} />
          ) : phase === "error" ? (
            <AlertCircle size={14} />
          ) : (
            <span className="tnum text-[9px] font-semibold">{pct !== null ? Math.round(pct) : ""}</span>
          )}
        </Ring>
        <div className="s-fade min-w-0 flex-1">
          <div className="truncate text-[13px] font-medium leading-[17px] text-[var(--ink)]">{title}</div>
          <div className={`tnum truncate text-[11.5px] leading-[15px] ${phase === "error" ? "text-[var(--err)]" : "text-[var(--mut)]"}`} title={sub}>
            {sub}
          </div>
        </div>
        {phase === "available" && (
          <button onClick={dismiss} aria-label="Later" data-tip="Later" className="s-fade grid h-6 w-6 shrink-0 place-items-center self-start rounded-[var(--r-sm)] text-[var(--mut)] hover:bg-[var(--hover)] hover:text-[var(--ink)]">
            <X size={13} />
          </button>
        )}
      </div>

      {/* Second line: progress bar while downloading, actions otherwise. Folds
          away when the sidebar collapses. */}
      <div className="s-upd-more">
        <div>
          {phase === "downloading" ? (
            <div className="mt-2.5 h-[4px] overflow-hidden rounded-full bg-[var(--hover)]">
              <div
                className={`h-full rounded-full bg-[var(--acc)] transition-[width] duration-500 ${pct === null ? "animate-pulse" : ""}`}
                style={{ width: `${pct ?? 30}%` }}
              />
            </div>
          ) : (
            <FeedbackButton
              state={phase === "ready" ? "done" : undefined}
              onAction={() => void install()}
              className="mt-2.5 h-[30px] w-full text-[12.5px]"
            >
              <RefreshCw size={13} /> {phase === "ready" ? "Restarting" : phase === "error" ? "Try again" : "Install and restart"}
            </FeedbackButton>
          )}
        </div>
      </div>
    </div>
  );
}

/** 26px badge with a progress ring (pct null = no ring, spin = indeterminate). */
function Ring({ pct, spin, children }: { pct: number | null; spin?: boolean; children: React.ReactNode }) {
  const R = 11.5;
  const C = 2 * Math.PI * R;
  const dash = spin ? C * 0.28 : pct === null ? 0 : (C * pct) / 100;
  return (
    <span className="s-ico relative grid h-[26px] w-[26px] shrink-0 place-items-center rounded-full bg-[var(--accw)] text-[var(--acc)]">
      {(pct !== null || spin) && (
        <svg viewBox="0 0 26 26" className={`absolute inset-0 -rotate-90 ${spin ? "animate-spin" : ""}`} aria-hidden>
          <circle
            cx="13"
            cy="13"
            r={R}
            fill="none"
            stroke="var(--acc)"
            strokeWidth="2"
            strokeLinecap="round"
            strokeDasharray={`${dash} ${C}`}
            style={{ transition: "stroke-dasharray 0.4s var(--ease-out)" }}
          />
        </svg>
      )}
      {children}
    </span>
  );
}
