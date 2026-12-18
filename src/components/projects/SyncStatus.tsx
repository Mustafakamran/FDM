import { useEffect, useRef, useState } from "react";
import { Check, ChevronDown, Loader2 } from "lucide-react";
import { NotionIcon } from "../icons";
import { useProjects } from "../../store/projects";
import { syncActivity } from "./SyncButton";

/** How far a full sync has got (0 to 1), or null while the total isn't known yet. */
export function syncFraction(p: { pages: number; clientsDone: number; clientsTotal: number } | null): number | null {
  if (!p || p.clientsTotal <= 0) return null;
  return Math.max(0, Math.min(1, p.clientsDone / p.clientsTotal));
}

/**
 * A full Notion sync, shown as a pill at the top centre of the window: what it's reading right now
 * and how far it's got. It stays a moment after finishing to say how it went. Quick syncs (every
 * two minutes) stay silent.
 */
export function SyncPill() {
  const syncing = useProjects((s) => s.syncing);
  const progress = useProjects((s) => s.listProgress);
  const log = useProjects((s) => s.syncLog) ?? [];
  const [done, setDone] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const was = useRef(syncing);
  // A full sync just ended: say how it went (read from the store at that moment).
  useEffect(() => {
    if (was.current === "full" && syncing !== "full") {
      const { error, lastSync } = useProjects.getState();
      setDone(error ? "Notion sync didn't finish" : `Notion synced${lastSync ? ` · ${lastSync.changed} changed` : ""}`);
    }
    was.current = syncing;
  }, [syncing]);
  // Its own timer, so a quick sync starting meanwhile can't keep it on screen.
  useEffect(() => {
    if (!done) return;
    // Open, it stays until closed; closed, it goes after a moment.
    if (open) return;
    const t = window.setTimeout(() => setDone(null), 2600);
    return () => window.clearTimeout(t);
  }, [done, open]);

  // Pop-ups at the top centre (ToastHost) make room for the pill, whatever its height.
  const pill = useRef<HTMLDivElement>(null);
  const shown = syncing === "full" || !!done;
  useEffect(() => {
    const el = pill.current;
    if (!shown || !el) return;
    const root = document.documentElement.style;
    const room = () => root.setProperty("--sync-pill-h", `${el.offsetHeight + 10}px`);
    room();
    const size = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(room);
    size?.observe(el);
    return () => {
      size?.disconnect();
      root.removeProperty("--sync-pill-h");
    };
  }, [shown]);

  if (!shown) return null;
  const f = syncFraction(progress);
  const running = syncing === "full";
  return (
    <div ref={pill} className={`sync-pill ${open ? "is-open" : ""}`} role="status" aria-live="polite">
      <button className="sync-pill-head" onClick={() => setOpen((o) => !o)} aria-expanded={open} aria-label={running ? `Syncing Notion: ${syncActivity(progress, true)}` : done ?? ""}>
        <NotionIcon size={14} className="shrink-0" />
        <span className="sync-pill-title">{running ? "Syncing Notion" : done}</span>
        {running && (
          <>
            <span className="sync-pill-detail">{syncActivity(progress, true).replace(/…$/, "")}</span>
            <span className="sync-pill-bar" aria-hidden>
              <span className={f == null ? "is-busy" : ""} style={f == null ? undefined : { width: `${Math.round(f * 100)}%` }} />
            </span>
          </>
        )}
        <ChevronDown size={13} className={`shrink-0 text-[var(--mut)] transition-transform duration-200 ${open ? "rotate-180" : ""}`} aria-hidden />
      </button>
      {open && (
        <ol className="sync-pill-list" aria-label="Sync steps">
          {log.map((l, i) => (
            <li key={i} className={l.done ? "is-done" : "is-now"}>
              {l.done ? <Check size={13} className="shrink-0 text-[var(--ok)]" /> : <Loader2 size={13} className="shrink-0 animate-spin text-[var(--acc)]" />}
              <span className="min-w-0 flex-1">
                {l.text}
                {!l.done && progress && progress.clientsTotal > 0 && <span className="block text-[11.5px] text-[var(--mut)]">{syncActivity(progress, true).replace(/…$/, "")}</span>}
              </span>
              <span className="tnum shrink-0 text-[11px] text-[var(--faint)]">{new Date(l.at).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit", second: "2-digit" })}</span>
            </li>
          ))}
          {log.length === 0 && <li className="is-now text-[var(--mut)]">Starting…</li>}
        </ol>
      )}
    </div>
  );
}

/** The sidebar's progress ring beside Projects while a full sync runs. */
export function SyncRing() {
  const syncing = useProjects((s) => s.syncing);
  const progress = useProjects((s) => s.listProgress);
  if (syncing !== "full") return null;
  const f = syncFraction(progress);
  const R = 7;
  const C = 2 * Math.PI * R;
  return (
    <svg width="14" height="14" viewBox="0 0 18 18" className={`s-fade ml-auto shrink-0 -rotate-90 ${f == null ? "animate-spin" : ""}`} aria-label="Syncing Notion" role="img">
      <circle cx="9" cy="9" r={R} fill="none" stroke="var(--edge-strong)" strokeWidth="2.2" />
      <circle
        cx="9" cy="9" r={R} fill="none" stroke="var(--acc)" strokeWidth="2.2" strokeLinecap="round"
        strokeDasharray={`${(f == null ? 0.28 : Math.max(f, 0.03)) * C} ${C}`}
        style={{ transition: "stroke-dasharray 0.5s var(--ease-out)" }}
      />
    </svg>
  );
}
