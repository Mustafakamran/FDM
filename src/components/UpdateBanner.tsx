import { Download, X, Loader2, RefreshCw } from "lucide-react";
import { useUpdater } from "../store/updater";
import { formatBytes } from "../lib/format";

/**
 * OTA update notice - a floating card under the top bar (not a full-width
 * strip that pushes the layout down). Available → Later / Restart; downloading
 * → progress in the same card; ready → restarting.
 */
export function UpdateBanner() {
  const { phase, version, downloaded, total, dismissed, install, dismiss } = useUpdater();

  if (phase === "available" && !dismissed) {
    return (
      <Card>
        <Badge>
          <Download size={16} />
        </Badge>
        <div className="min-w-0 flex-1">
          <div className="text-[13.5px] font-medium text-[var(--ink)]">FDM {version} is available</div>
          <div className="mt-[2px] text-[12px] text-[var(--mut)]">Installs in seconds, then FDM restarts.</div>
          <div className="mt-3 flex gap-2">
            <button onClick={() => void install()} className="btn primary h-[32px] px-3 text-[12.5px]">
              <RefreshCw size={13} /> Install and restart
            </button>
            <button onClick={dismiss} className="btn h-[32px] px-3 text-[12.5px]">
              Later
            </button>
          </div>
        </div>
        <button onClick={dismiss} aria-label="Dismiss" className="icon-btn -mr-1 -mt-1 h-7 w-7">
          <X size={14} />
        </button>
      </Card>
    );
  }

  if (phase === "downloading") {
    const pct = total > 0 ? Math.min(100, Math.round((downloaded / total) * 100)) : 0;
    return (
      <Card>
        <Badge>
          <Loader2 size={16} className="animate-spin" />
        </Badge>
        <div className="min-w-0 flex-1">
          <div className="flex items-baseline justify-between gap-2">
            <span className="text-[13.5px] font-medium text-[var(--ink)]">Downloading FDM {version}</span>
            <span className="tnum text-[12px] font-medium text-[var(--mut)]">{total > 0 ? `${pct}%` : ""}</span>
          </div>
          <div className="mt-2 h-[4px] overflow-hidden rounded-full bg-[var(--well)]">
            <div className="h-full rounded-full bg-[var(--acc)] transition-[width] duration-500" style={{ width: `${total > 0 ? pct : 30}%` }} />
          </div>
          <div className="tnum mt-1.5 text-[11.5px] text-[var(--mut)]">
            {total > 0 ? `${formatBytes(downloaded)} of ${formatBytes(total)}` : formatBytes(downloaded)}
          </div>
        </div>
      </Card>
    );
  }

  if (phase === "ready") {
    return (
      <Card>
        <Badge>
          <RefreshCw size={16} />
        </Badge>
        <div className="min-w-0 flex-1 self-center text-[13.5px] font-medium text-[var(--ink)]">Update installed, restarting…</div>
      </Card>
    );
  }

  return null;
}

function Card({ children }: { children: React.ReactNode }) {
  return (
    <div className="animate-pop fixed right-4 top-[64px] z-[95] flex w-[340px] items-start gap-3 rounded-[var(--r-win)] bg-[var(--raised)] p-3.5 shadow-[var(--shadow-pop)]" style={{ transformOrigin: "top right" }}>
      {children}
    </div>
  );
}

function Badge({ children }: { children: React.ReactNode }) {
  return <span className="grid h-[34px] w-[34px] shrink-0 place-items-center rounded-full bg-[var(--accw)] text-[var(--acc)]">{children}</span>;
}
