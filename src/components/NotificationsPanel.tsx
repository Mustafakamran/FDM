import { useRef } from "react";
import { MorphPopover } from "./ui/MorphPopover";
import { X, FolderClock, Bell, Check } from "lucide-react";
import { useNotifications } from "../store/notifications";
import { useApp } from "../store/app";
import { ProviderIcon } from "./icons";
import { openInFileManager } from "../lib/tauri/commands";
import { formatBytes, formatDate } from "../lib/format";

const W = 380;

/** "just now", "5m", "3h", "Yesterday", or a date. */
function ago(when: number | string): string {
  const ts = typeof when === "number" ? when : Date.parse(when);
  if (!Number.isFinite(ts)) return "";
  const s = (Date.now() - ts) / 1000;
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  if (s < 172800) return "Yesterday";
  return formatDate(new Date(ts).toISOString());
}

/**
 * Activity panel - morphs out of the bell into a dropdown below it (shared
 * MorphPopover). Click outside / Esc closes.
 */
export function NotificationsPanel() {
  const { panelOpen, items, togglePanel, clear, remove } = useNotifications();
  const dismissOne = (id: string) => remove(id);
  const clearAll = () => clear();
  const setView = useApp((s) => s.setView);
  // The bell lives in the top bar; the popover morphs out of it.
  const bellRef = useRef<HTMLElement | null>(null);
  bellRef.current =
    typeof document !== "undefined"
      ? document.querySelector<HTMLElement>("[data-notif-toggle]")
      : null;

  const openNotification = (n: (typeof items)[number]) => {
    if (n.kind === "transfer") {
      if (n.dest) void openInFileManager(n.dest);
    } else {
      setView({
        kind: "browse",
        accountId: n.accountId,
        section: "all",
        path: n.path,
      });
    }
    togglePanel(false);
  };

  return (
    <MorphPopover
      anchorRef={bellRef}
      open={panelOpen}
      onClose={() => togglePanel(false)}
      width={W}
    >
      <div className="flex flex-col">
        <div className="flex items-center gap-2 px-[18px] pb-3 pt-4">
          <div className="min-w-0 flex-1">
            <div className="card-title">Activity</div>
            <div className="card-sub">
              {items.length
                ? `${items.length} update${items.length === 1 ? "" : "s"}`
                : "You're all caught up"}
            </div>
          </div>
          {items.length > 0 && (
            <button
              className="btn h-[30px] px-3 text-[12.5px]"
              onClick={clearAll}
            >
              Clear
            </button>
          )}
          <button
            className="icon-btn"
            onClick={() => togglePanel(false)}
            aria-label="Close activity"
            data-tip="Close"
          >
            <X size={16} />
          </button>
        </div>

        {items.length === 0 ? (
          <div className="mx-[6px] mb-[6px] flex flex-col items-center gap-2 rounded-[var(--r-ctl)] bg-[var(--well)] px-6 py-10 text-center">
            <span className="grid h-10 w-10 place-items-center rounded-full bg-[var(--raised)] text-[var(--mut)] shadow-[var(--shadow-ring)]">
              <Bell size={18} />
            </span>
            <p className="text-[13px] font-medium text-[var(--ink)]">
              Nothing new
            </p>
            <p className="text-[12px] text-[var(--mut)]">
              New client folders and finished transfers show up here.
            </p>
          </div>
        ) : (
          <div className="flex min-h-0 flex-col gap-[2px] overflow-y-auto px-[6px] pb-[6px]">
            {items.map((n) => {
              const transfer = n.kind === "transfer";
              return (
                <div
                  key={n.id}

                  role="button"
                  tabIndex={0}
                  onClick={() => openNotification(n)}
                  onKeyDown={(e) => e.key === "Enter" && openNotification(n)}
                  className="group flex cursor-pointer items-center gap-3 rounded-[var(--r-ctl)] px-3 py-[9px] transition-colors hover:bg-[var(--hover)]"
                >
                  <span
                    className="grid h-[32px] w-[32px] shrink-0 place-items-center rounded-full"
                    style={
                      transfer
                        ? {
                            background:
                              "color-mix(in srgb, var(--ok) 15%, transparent)",
                            color: "var(--ok)",
                          }
                        : { background: "var(--accw)", color: "var(--acc)" }
                    }
                  >
                    {transfer ? (
                      <Check size={15} strokeWidth={2.75} />
                    ) : (
                      <FolderClock size={15} />
                    )}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-[13.5px] font-medium text-[var(--ink)]">
                      {n.folderName}
                    </div>
                    <div className="tnum mt-[2px] flex min-w-0 items-center gap-1.5 text-[12px] text-[var(--mut)]">
                      {n.provider && (
                        <ProviderIcon provider={n.provider} size={11} />
                      )}
                      <span className="truncate">
                        {transfer ? "Download complete" : n.accountLabel}
                        {n.size != null
                          ? ` · ${formatBytes(n.size)}`
                          : transfer
                            ? ""
                            : " · sizing…"}
                        {!transfer && n.uploader ? ` · by ${n.uploader}` : ""}
                      </span>
                    </div>
                  </div>
                  <span className="relative shrink-0 self-start pt-[2px] text-[11.5px] text-[var(--faint)]">
                    <span className="group-hover:invisible group-focus-within:invisible">
                      {ago(transfer ? n.at : n.modTime)}
                    </span>
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        dismissOne(n.id);
                      }}
                      aria-label={`Clear ${n.folderName}`}
                      data-tip="Clear"
                      className="absolute right-0 top-0 hidden h-6 w-6 place-items-center rounded-[var(--r-sm)] text-[var(--mut)] hover:bg-[var(--soft)] hover:text-[var(--ink)] group-hover:grid group-focus-within:grid"
                    >
                      <X size={13} />
                    </button>
                  </span>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </MorphPopover>
  );
}
