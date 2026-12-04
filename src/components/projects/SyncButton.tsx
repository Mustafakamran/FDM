import { useRef, useState } from "react";
import { ChevronDown, RotateCcw } from "lucide-react";
import { useProjects } from "../../store/projects";
import { useToasts } from "../../store/toast";
import { ContextMenu } from "../ui/ContextMenu";
import { FeedbackButton } from "../ui/FeedbackButton";

/**
 * Sync with Notion. A click asks Notion what changed since last time: the button spins while it
 * runs, draws a check when done (or shakes on failure) and a toast says what changed. The arrow
 * holds "Full resync" (read every card again).
 */
export function SyncButton() {
  const sync = useProjects((s) => s.sync);
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const group = useRef<HTMLDivElement>(null);

  const run = async (full: boolean) => {
    await (full ? sync({ full: true }) : sync());
    const { error, lastSync } = useProjects.getState();
    const toast = useToasts.getState().push;
    if (error) {
      toast(`Sync failed: ${error}`, "error");
      throw new Error(error); // the button shakes
    }
    if (full) toast("Full resync done", "success");
    else {
      const n = lastSync?.changed ?? 0;
      toast(n === 0 ? "Synced with Notion · nothing changed" : `Synced with Notion · ${n} card${n === 1 ? "" : "s"} changed`, "success");
    }
  };

  return (
    <div ref={group} className="inline-flex items-center gap-1.5">
      <FeedbackButton onAction={() => run(false)}>Sync now</FeedbackButton>
      {/* A separate small button, not glued to Sync: it only opens the Full resync option. */}
      <button
        className="icon-btn"
        aria-label="More sync options"
        aria-haspopup="menu"
        data-tip="More sync options"
        onClick={() => {
          const r = group.current!.getBoundingClientRect();
          setMenu({ x: r.left, y: r.bottom });
        }}
      >
        <ChevronDown size={14} />
      </button>
      {menu && (
        <ContextMenu
          x={menu.x}
          y={menu.y}
          onClose={() => setMenu(null)}
          items={[{ label: "Full resync", icon: RotateCcw, onClick: () => void run(true).catch(() => {}) }]}
        />
      )}
    </div>
  );
}
