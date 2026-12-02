import { useEffect, useMemo, useState } from "react";
import { useProjects, allConfirmedMatches } from "../../store/projects";
import { useApp } from "../../store/app";
import { classifyDriveFolders, mergeKnownProjects } from "../../lib/projects/pipeline";
import { displayDriveName } from "../../lib/projects/couples";
import { localFolderSize } from "../../lib/tauri/projects";
import { formatBytes } from "../../lib/format";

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
  const byDrive = [...new Set(found.map((f) => f.drive.path))]
    .map((path) => {
      const items = found.filter((f) => f.drive.path === path);
      return { drive: items[0].drive, bytes: items.reduce((a, f) => a + (sizes[f.item.folder.path] ?? 0), 0) };
    })
    .sort((a, b) => b.bytes - a.bytes);
  const counting = found.some((f) => sizes[f.item.folder.path] === undefined);
  const total = byDrive.reduce((a, d) => a + d.bytes, 0);
  return { couples, byDrive, counting, total };
}

/**
 * The right sidebar when no project is selected. Only what the list doesn't already show: whether Notion
 * is up to date, what can be freed, and the connected drives.
 */
export function ProjectsOverview({ syncLine, loading, onFullSync }: { syncLine: string; loading: boolean; onFullSync: () => void }) {
  const drives = useProjects((s) => s.drives);
  const commentsLoading = useProjects((s) => s.commentsLoading);
  const error = useProjects((s) => s.error);
  const showDrives = useApp((s) => s.showDrives);
  const { couples, byDrive, counting, total } = useFreeUp();

  return (
    <aside className="flex flex-col" aria-label="Overview">
      <Section title="Notion">
        <p className="text-[12.5px] leading-snug text-[var(--ink-soft)]">
          {syncLine}
          {commentsLoading ? " · checking comments…" : ""}
        </p>
        {error && <p className="text-[12px] leading-snug text-[var(--err)]">{error}</p>}
        <button
          className="self-start text-[12px] text-[var(--mut)] underline decoration-[var(--edge-strong)] underline-offset-2 hover:text-[var(--ink)] disabled:opacity-50"
          disabled={loading}
          title="Read every card again (slower). Normally FDM only asks Notion what changed."
          onClick={onFullSync}
        >
          Full resync
        </button>
      </Section>

      {couples > 0 && (
        <Section title="Free up space" label="Free up space">
          <div className="tnum text-[22px] font-semibold leading-none tracking-[-0.02em] text-[var(--ink)]">
            {counting && total === 0 ? "Counting…" : formatBytes(total)}
          </div>
          <p className="text-[12.5px] leading-snug text-[var(--mut)]">
            {couples} Success project{couples === 1 ? " is" : "s are"} still on{" "}
            {byDrive.map((d) => displayDriveName(d.drive.name)).join(" and ")}.
          </p>
          <button className="btn self-start" onClick={() => showDrives(byDrive[0].drive.path)}>Review on Drives page</button>
        </Section>
      )}

      <Section title="Drives">
        {drives.length === 0 ? (
          <p className="text-[12.5px] text-[var(--faint)]">No external drive connected.</p>
        ) : (
          <ul className="-mx-2 flex flex-col">
            {drives.map((d) => {
              const pct = d.total > 0 ? Math.min(100, ((d.total - d.free) / d.total) * 100) : 0;
              return (
                <li key={d.path}>
                  <button
                    className="flex w-full flex-col gap-1.5 rounded-[var(--r-ctl)] px-2 py-1.5 text-left transition-colors hover:bg-[var(--hover)]"
                    title={d.name}
                    onClick={() => showDrives(d.path)}
                  >
                    <span className="flex w-full items-baseline justify-between gap-2 text-[12.5px]">
                      <span className="truncate text-[var(--ink)]">{displayDriveName(d.name)}</span>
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
      </Section>

      <p className="px-[18px] py-4 text-[12px] leading-snug text-[var(--faint)]">Select a project to see its steps, links and where the files go.</p>
    </aside>
  );
}

function Section({ title, label, children }: { title: string; label?: string; children: React.ReactNode }) {
  return (
    <section aria-label={label ?? title} className="flex flex-col gap-2 px-[18px] py-4 [&+&]:shadow-[inset_0_1px_0_var(--line)]">
      <h4 className="text-[12px] font-medium text-[var(--mut)]">{title}</h4>
      {children}
    </section>
  );
}
