import { useRef, useState } from "react";
import { ChevronDown, RotateCcw } from "lucide-react";
import { useProjects } from "../../store/projects";
import { useToasts } from "../../store/toast";
import { ContextMenu } from "../ui/ContextMenu";
import { FeedbackButton } from "../ui/FeedbackButton";
import { NotionIcon } from "../icons";

/**
 * Sync with Notion. A click asks Notion what changed since last time: the button spins while it
 * runs, draws a check when done (or shakes on failure) and a toast says what changed. The arrow
 * holds "Full resync" (read every card again).
 */
/** What a running sync is doing, from the backend's progress (cards read, clients looked up). */
export function syncActivity(p: { pages: number; clientsDone: number; clientsTotal: number } | null, full: boolean): string {
  if (p && p.clientsTotal > 0) return `Looking up clients ${p.clientsDone} of ${p.clientsTotal}…`;
  if (p && p.pages > 0) return full ? `Reading every card from Notion: ${p.pages} so far…` : `Reading changed cards: ${p.pages} so far…`;
  return full ? "Reading every card from Notion…" : "Asking Notion what changed…";
}

export function SyncButton() {
  const sync = useProjects((s) => s.sync);
  const progress = useProjects((s) => s.listProgress);
  const syncing = useProjects((s) => s.syncing);
  const commentsLoading = useProjects((s) => s.commentsLoading);
  const [running, setRunning] = useState<null | "delta" | "full">(null);
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const group = useRef<HTMLDivElement>(null);

  const run = async (full: boolean) => {
    setRunning(full ? "full" : "delta");
    try {
      await (full ? sync({ full: true }) : sync());
    } finally {
      setRunning(null);
    }
    const { error, lastSync, projects, successProjects, hiddenProjects } = useProjects.getState();
    const toast = useToasts.getState().push;
    if (error) {
      toast(`Sync failed: ${error}`, "error");
      throw new Error(error); // the button shakes
    }
    const n = lastSync?.changed ?? 0;
    if (full) {
      const total = projects.length + (successProjects?.length ?? 0) + (hiddenProjects?.length ?? 0);
      toast(`Full resync done: ${total} cards read, ${n === 0 ? "nothing had changed" : `${n} changed`}`, "success");
    } else {
      toast(n === 0 ? "Synced with Notion" : `Synced with Notion · ${n} card${n === 1 ? "" : "s"} changed`, "success");
    }
  };

  return (
    <div ref={group} className="inline-flex items-center gap-1.5">
      {/* A Full resync starts from the menu, so it drives the button from here: it spins until it's done. */}
      <FeedbackButton
        onAction={() => run(false)}
        state={running === "full" || syncing === "full" ? "loading" : undefined}
        data-tip={running ? syncActivity(progress, running === "full") : commentsLoading ? "Checking the account managers' comments for links…" : "Ask Notion what changed since the last sync"}
      >
        <span className="inline-flex items-center gap-1.5">
          <NotionIcon size={14} /> Sync Notion
        </span>
      </FeedbackButton>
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
          items={[{ label: "Full resync", icon: RotateCcw, disabled: running !== null || syncing === "full", onClick: () => void run(true).catch(() => {}) }]}
        />
      )}
    </div>
  );
}
