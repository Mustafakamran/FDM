import { useEffect, useRef, useState } from "react";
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
  const lastSync = useProjects((s) => s.lastSync);
  const error = useProjects((s) => s.error);
  const [done, setDone] = useState<string | null>(null);
  const was = useRef(syncing);
  useEffect(() => {
    if (was.current === "full" && syncing !== "full") {
      setDone(error ? "Notion sync didn't finish" : `Notion synced${lastSync ? ` · ${lastSync.changed} changed` : ""}`);
      const t = window.setTimeout(() => setDone(null), 2600);
      was.current = syncing;
      return () => window.clearTimeout(t);
    }
    was.current = syncing;
  }, [syncing, error, lastSync]);

  if (syncing !== "full" && !done) return null;
  const f = syncFraction(progress);
  return (
    <div className="sync-pill" role="status" aria-live="polite">
      <NotionIcon size={14} className="shrink-0" />
      <span className="sync-pill-title">{syncing === "full" ? "Syncing Notion" : done}</span>
      {syncing === "full" && (
        <>
          <span className="sync-pill-detail">{syncActivity(progress, true).replace(/…$/, "")}</span>
          <span className="sync-pill-bar" aria-hidden>
            <span className={f == null ? "is-busy" : ""} style={f == null ? undefined : { width: `${Math.round(f * 100)}%` }} />
          </span>
        </>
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
