import { useEffect, useMemo, useState } from "react";
import { useProjects, allConfirmedMatches } from "../../store/projects";
import { useApp } from "../../store/app";
import { classifyDriveFolders, mergeKnownProjects } from "../../lib/projects/pipeline";
import { localFolderSize } from "../../lib/tauri/projects";
import { formatBytes } from "../../lib/format";

/**
 * "418 GB · 4 Success projects are still on Texas 2TB and Ohio 8TB": shown only when a Success couple
 * still sits on a connected drive. It never deletes; the button opens the Drives page.
 */
export function FreeUpStrip() {
  const drives = useProjects((s) => s.drives);
  const scans = useProjects((s) => s.scans);
  const projects = useProjects((s) => s.projects);
  const success = useProjects((s) => s.successProjects);
  const hidden = useProjects((s) => s.hiddenProjects);
  const ledger = useProjects((s) => s.ledger);
  const confirmedMap = useProjects((s) => s.confirmedMatches);
  const showDrives = useApp((s) => s.showDrives);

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

  if (found.length === 0) return null;
  const couples = new Set(found.map((f) => f.item.group.key + "|" + f.item.group.client)).size;
  const driveNames = [...new Set(found.map((f) => f.drive.name))];
  const known = found.map((f) => sizes[f.item.folder.path]);
  const counting = known.some((b) => b === undefined);
  const total = known.reduce<number>((a, b) => a + (b ?? 0), 0);
  // The drive with the most to free opens first.
  const best = driveNames
    .map((n) => ({ n, bytes: found.filter((f) => f.drive.name === n).reduce((a, f) => a + (sizes[f.item.folder.path] ?? 0), 0) }))
    .sort((a, b) => b.bytes - a.bytes)[0];
  const bestPath = found.find((f) => f.drive.name === best.n)!.drive.path;

  return (
    <section className="free-strip" aria-label="Free up space">
      <div className="tnum text-[20px] font-semibold tracking-[-0.01em] text-[var(--ok)]">{counting && total === 0 ? "Counting…" : formatBytes(total)}</div>
      <p className="min-w-0 flex-1 text-[13px] text-[var(--mut)]">
        <span className="font-medium text-[var(--ink)]">
          {couples} Success project{couples === 1 ? "" : "s"}
        </span>{" "}
        {couples === 1 ? "is" : "are"} still on {driveNames.join(" and ")}. You can free that space.
      </p>
      <button className="btn" onClick={() => showDrives(bestPath)}>Review on Drives page</button>
    </section>
  );
}
