import { useEffect, useMemo, useState } from "react";
import { HardDrive } from "lucide-react";
import { useProjects, allConfirmedMatches } from "../../store/projects";
import { useApp } from "../../store/app";
import { classifyDriveFolders, mergeKnownProjects } from "../../lib/projects/pipeline";
import { localFolderSize } from "../../lib/tauri/projects";
import { formatBytes } from "../../lib/format";
import type { Step } from "../../lib/projects/flow";

/** Success couples still on connected drives, with their total size (loaded lazily). Never deletes. */
function useFreeUp() {
  const drives = useProjects((s) => s.drives);
  const scans = useProjects((s) => s.scans);
  const projects = useProjects((s) => s.projects);
  const success = useProjects((s) => s.successProjects);
  const hidden = useProjects((s) => s.hiddenProjects);
  const ledger = useProjects((s) => s.ledger);
  const confirmedMap = useProjects((s) => s.confirmedMatches);

  const found = useMemo(() => {
    if (!success?.length) return [];
    const known = mergeKnownProjects(projects, success, hidden ?? []);
    const confirmed = allConfirmedMatches({ ledger, confirmedMatches: confirmedMap });
    return drives.flatMap((d) =>
      classifyDriveFolders(scans[d.path] ?? [], known, confirmed).safe.map((it) => ({ drive: d, item: it })),
    );
  }, [drives, scans, projects, success, hidden, ledger, confirmedMap]);

  const [sizes, setSizes] = useState<Record<string, number | null>>({});
  const key = found.map((f) => f.item.folder.path).join("|");
  useEffect(() => {
    let alive = true;
    (async () => {
      for (const f of found) {
        const path = f.item.folder.path;
        if (path in sizes) continue;
        let bytes: number | null = null;
        try {
          bytes = (await localFolderSize(path))?.bytes ?? null;
        } catch {
          bytes = null;
        }
        if (!alive) return;
        setSizes((s) => ({ ...s, [path]: bytes }));
      }
    })();
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  const couples = new Set(found.map((f) => f.item.group.key + "|" + f.item.group.client)).size;
  const byDrive = [...new Set(found.map((f) => f.drive.path))].map((path) => {
    const items = found.filter((f) => f.drive.path === path);
    return { drive: items[0].drive, bytes: items.reduce((a, f) => a + (sizes[f.item.folder.path] ?? 0), 0), count: items.length };
  }).sort((a, b) => b.bytes - a.bytes);
  const counting = found.some((f) => sizes[f.item.folder.path] === undefined);
  const total = byDrive.reduce((a, d) => a + d.bytes, 0);
  return { couples, byDrive, counting, total };
}

/**
 * The right sidebar when no project is selected: Notion sync, what needs you, what can be freed, and the
 * connected drives.
 */
export function ProjectsOverview({
  syncLine, loading, onSync, counts,
}: {
  syncLine: string;
  loading: boolean;
  onSync: (full: boolean) => void;
  counts: Record<Step, number>;
}) {
  const drives = useProjects((s) => s.drives);
  const commentsLoading = useProjects((s) => s.commentsLoading);
  const error = useProjects((s) => s.error);
  const showDrives = useApp((s) => s.showDrives);
  const { couples, byDrive, counting, total } = useFreeUp();

  return (
    <aside className="flex flex-col gap-6 p-[18px]" aria-label="Overview">
      <h3 className="text-[16px] font-semibold tracking-[-0.01em] text-[var(--ink)]">Overview</h3>

      <section aria-label="Notion" className="flex flex-col gap-2">
        <h4 className="text-[12px] font-medium text-[var(--mut)]">Notion</h4>
        <p className="text-[12.5px] leading-snug text-[var(--ink-soft)]">
          {syncLine}
          {commentsLoading && <span className="text-[var(--faint)]"> · checking comments…</span>}
        </p>
        {error && <p className="text-[12px] leading-snug text-[var(--err)]">{error}</p>}
        <div className="flex items-center gap-2">
          <button className="btn" disabled={loading} onClick={() => onSync(false)}>Sync now</button>
          <button
            className="btn ghost"
            disabled={loading}
            title="Read every card again (slower). Normally FDM only asks Notion what changed."
            onClick={() => onSync(true)}
          >
            Full resync
          </button>
        </div>
      </section>

      <section aria-label="Needs you" className="flex flex-col gap-1.5">
        <h4 className="text-[12px] font-medium text-[var(--mut)]">Right now</h4>
        <Stat n={counts.download} label="to download" />
        <Stat n={counts.fdm} label="in FDM" />
        <Stat n={counts.check} label="downloaded, check the drive" />
        <Stat n={counts.editor} label="with the editor" />
      </section>

      {couples > 0 && (
        <section aria-label="Free up space" className="flex flex-col gap-2">
          <h4 className="text-[12px] font-medium text-[var(--mut)]">Free up space</h4>
          <div className="tnum text-[24px] font-semibold leading-none tracking-[-0.02em] text-[var(--ink)]">
            {counting && total === 0 ? "Counting…" : formatBytes(total)}
          </div>
          <p className="text-[12.5px] leading-snug text-[var(--mut)]">
            {couples} Success project{couples === 1 ? " is" : "s are"} still on {byDrive.map((d) => d.drive.name).join(" and ")}.
          </p>
          <button className="btn self-start" onClick={() => showDrives(byDrive[0].drive.path)}>Review on Drives page</button>
        </section>
      )}

      <section aria-label="Drives" className="flex flex-col gap-2">
        <h4 className="text-[12px] font-medium text-[var(--mut)]">Drives</h4>
        {drives.length === 0 ? (
          <p className="text-[12.5px] text-[var(--faint)]">No external drive connected.</p>
        ) : (
          <ul className="flex flex-col gap-1">
            {drives.map((d) => {
              const pct = d.total > 0 ? Math.min(100, ((d.total - d.free) / d.total) * 100) : 0;
              return (
                <li key={d.path}>
                  <button
                    className="flex w-full flex-col gap-1 rounded-[var(--r-inner)] px-2 py-1.5 text-left hover:bg-[var(--hover)]"
                    onClick={() => showDrives(d.path)}
                  >
                    <span className="flex w-full items-center justify-between gap-2 text-[12.5px]">
                      <span className="flex min-w-0 items-center gap-1.5 text-[var(--ink)]">
                        <HardDrive size={13} className="shrink-0 text-[var(--faint)]" />
                        <span className="truncate">{d.name}</span>
                      </span>
                      <span className="tnum shrink-0 text-[var(--faint)]">{formatBytes(d.free)} free</span>
                    </span>
                    <span className="block h-1 overflow-hidden rounded-full bg-[var(--well)]">
                      <span className="block h-full rounded-full" style={{ width: `${pct}%`, background: "color-mix(in srgb, var(--ink) 40%, var(--well))" }} />
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <p className="text-[12px] leading-snug text-[var(--faint)]">Select a project to see its steps, links and where the files go.</p>
    </aside>
  );
}

function Stat({ n, label }: { n: number; label: string }) {
  return (
    <div className={`flex items-baseline gap-2 text-[12.5px] ${n === 0 ? "text-[var(--faint)]" : "text-[var(--ink-soft)]"}`}>
      <span className="tnum w-7 text-right text-[15px] font-semibold text-[var(--ink)]" style={n === 0 ? { color: "var(--faint)" } : undefined}>{n}</span>
      {label}
    </div>
  );
}
