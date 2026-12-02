import { useEffect, useMemo, useState } from "react";
import { HardDrive, RefreshCw } from "lucide-react";
import { useProjects, allConfirmedMatches } from "../../store/projects";
import { useApp } from "../../store/app";
import { useSettings } from "../../store/settings";
import { Button, EmptyState, PageHeader } from "../ui";
import { formatBytes } from "../../lib/format";
import { mergeKnownProjects } from "../../lib/projects/pipeline";
import type { ExtDrive } from "../../lib/tauri/projects";
import { DriveDetail } from "./DriveDetail";

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));
const norm = (s: string) => s.trim().toLowerCase();

/** Drives: every connected drive, what's on it by client, and what can be freed (Success couples only). */
export function DrivesView() {
  const view = useApp((s) => s.view);
  const drives = useProjects((s) => s.drives);
  const projects = useProjects((s) => s.projects);
  const successProjects = useProjects((s) => s.successProjects);
  const hiddenProjects = useProjects((s) => s.hiddenProjects);
  const ledger = useProjects((s) => s.ledger);
  const confirmedMap = useProjects((s) => s.confirmedMatches);
  const projectsLoaded = useProjects((s) => s.projectsLoaded);
  const loading = useProjects((s) => s.loading);
  const storeError = useProjects((s) => s.error);
  const refreshDrives = useProjects((s) => s.refreshDrives);
  const dbId = useSettings((s) => s.notionDbId);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [picked, setPicked] = useState<string | null>(null);

  const wantPath = view.kind === "drives" ? view.drivePath : undefined;
  const focus = view.kind === "drives" ? view.focus : undefined;
  useEffect(() => {
    if (wantPath) setPicked(wantPath);
  }, [wantPath]);
  useEffect(() => {
    void refreshDrives();
  }, [refreshDrives]);
  // Opened before the Projects page this session: read Notion (cached list first) so the page can classify.
  const sync = useProjects((s) => s.sync);
  useEffect(() => {
    if (dbId && !useProjects.getState().lastSync) void sync();
  }, [dbId, sync]);

  // Projects not shown in the active list still decide what is safe: Success and the hidden statuses.
  // Re-runs whenever a cache is cleared (a Full resync), so the page never sticks on "Reading…".
  const needSuccess = successProjects === null;
  const needHidden = hiddenProjects === null;
  useEffect(() => {
    if (!dbId || (!needSuccess && !needHidden)) return;
    setLoadError(null);
    const st = useProjects.getState();
    Promise.all([st.loadSuccessProjects(), st.loadHiddenProjects()]).catch((e) => setLoadError(errText(e)));
  }, [dbId, needSuccess, needHidden]);

  const known = useMemo(
    () => mergeKnownProjects(projects, successProjects ?? [], hiddenProjects ?? [], undefined),
    [projects, successProjects, hiddenProjects],
  );
  const confirmed = useMemo(() => allConfirmedMatches({ ledger, confirmedMatches: confirmedMap }), [ledger, confirmedMap]);
  // Never classify before active + success + hidden have all loaded: a missing list can make a folder look safe.
  const ready = projectsLoaded && !loading && successProjects !== null && hiddenProjects !== null;
  const failure = loadError ?? (!projectsLoaded && !loading ? storeError : null);

  const selected: ExtDrive | undefined = drives.find((d) => d.path === picked) ?? drives[0];
  const offline = useMemo(() => {
    const counts = new Map<string, number>();
    for (const p of projects)
      for (const h of p.hardDrives)
        if (!drives.some((d) => norm(d.name) === norm(h))) counts.set(h, (counts.get(h) ?? 0) + 1);
    return [...counts.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  }, [projects, drives]);

  return (
    <div className="scroll-fade flex h-full flex-col gap-4 overflow-y-auto pb-6 pl-1 pr-4 pt-3">
      <PageHeader
        title="Drives"
        sub={`${drives.length} connected${offline.length ? ` · ${offline.length} more named in Notion` : ""}`}
        actions={
          <Button variant="secondary" onClick={() => void refreshDrives()}>
            <RefreshCw size={14} /> Rescan drives
          </Button>
        }
      />
      {drives.length === 0 ? (
        <EmptyState icon={<HardDrive size={20} />} title="No external drive connected" body="Plug in a drive to see its project folders and what is safe to delete." />
      ) : (
        <div className="grid items-start gap-5 min-[900px]:grid-cols-[230px_minmax(0,1fr)]">
          <nav aria-label="Drives" className="flex flex-col gap-1.5 min-[900px]:sticky min-[900px]:top-0">
            {drives.map((d) => {
              const pct = d.total > 0 ? Math.min(100, ((d.total - d.free) / d.total) * 100) : 0;
              const on = d.path === selected?.path;
              return (
                <button key={d.path} className={`drive-tile ${on ? "is-on" : ""}`} aria-pressed={on} onClick={() => setPicked(d.path)}>
                  <span className="truncate text-[13.5px] font-semibold text-[var(--ink)]">{d.name}</span>
                  <span className="tnum text-[12px] text-[var(--faint)]">{formatBytes(d.free)} free of {formatBytes(d.total)}</span>
                  <span className="mt-1.5 block h-1 overflow-hidden rounded-full bg-[var(--well)]">
                    <span className="block h-full rounded-full" style={{ width: `${pct}%`, background: "color-mix(in srgb, var(--ink) 45%, var(--well))" }} />
                  </span>
                </button>
              );
            })}
            {offline.length > 0 && (
              <>
                <div className="mt-3 px-1 text-[12px] text-[var(--faint)]">Named in Notion, not connected</div>
                {offline.map(([name, n]) => (
                  <div key={name} className="drive-tile is-offline">
                    <span className="truncate text-[13px] text-[var(--mut)]">{name}</span>
                    <span className="text-[12px] text-[var(--faint)]">{n} project{n === 1 ? "" : "s"}</span>
                  </div>
                ))}
              </>
            )}
          </nav>
          <div className="min-w-0">
            {!ready && failure && <div className="text-[13px] text-[var(--err)]">Couldn&apos;t read Notion projects: {failure}</div>}
            {!ready && !failure && <div className="text-[12.5px] text-[var(--mut)]">Reading Notion projects…</div>}
            {ready && selected && <DriveDetail key={selected.path} drive={selected} known={known} confirmed={confirmed} focus={focus} />}
          </div>
        </div>
      )}
    </div>
  );
}
