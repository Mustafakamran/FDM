import { useRef, useState } from "react";
import { ChevronDown, RefreshCw, RotateCcw } from "lucide-react";
import { useProjects } from "../../store/projects";
import { useToasts } from "../../store/toast";
import { ContextMenu } from "../ui/ContextMenu";

/**
 * Sync with Notion. A click asks Notion what changed since last time; the arrow holds "Full resync"
 * (read every card again). While it runs the button says so; afterwards a toast says how it went.
 */
export function SyncButton() {
  const sync = useProjects((s) => s.sync);
  const loading = useProjects((s) => s.loading);
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const arrow = useRef<HTMLButtonElement>(null);

  const run = async (full: boolean) => {
    await (full ? sync({ full: true }) : sync());
    const { error, lastSync } = useProjects.getState();
    const toast = useToasts.getState().push;
    if (error) toast(`Sync failed: ${error}`, "error");
    else if (full) toast("Full resync done", "success");
    else {
      const n = lastSync?.changed ?? 0;
      toast(n === 0 ? "Synced with Notion · nothing changed" : `Synced with Notion · ${n} card${n === 1 ? "" : "s"} changed`, "success");
    }
  };

  return (
    <div className="inline-flex items-stretch">
      <button className="btn rounded-r-none" onClick={() => void run(false)} disabled={loading} aria-label={loading ? "Syncing…" : "Sync now"}>
        <RefreshCw size={14} className={loading ? "animate-spin" : ""} /> {loading ? "Syncing…" : "Sync now"}
      </button>
      <button
        ref={arrow}
        className="btn rounded-l-none border-l border-[var(--edge-strong)] !px-2"
        aria-label="More sync options"
        aria-haspopup="menu"
        disabled={loading}
        onClick={() => {
          const r = arrow.current!.getBoundingClientRect();
          setMenu({ x: r.right - 200, y: r.bottom + 2 });
        }}
      >
        <ChevronDown size={14} />
      </button>
      {menu && (
        <ContextMenu
          x={menu.x}
          y={menu.y}
          onClose={() => setMenu(null)}
          items={[{ label: "Full resync (reads every card, slower)", icon: RotateCcw, onClick: () => void run(true) }]}
        />
      )}
    </div>
  );
}
