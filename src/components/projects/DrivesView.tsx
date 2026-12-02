import { useEffect, useMemo, useState } from "react";
import { HardDrive, RefreshCw } from "lucide-react";
import { useProjects, allConfirmedMatches } from "../../store/projects";
import { useApp } from "../../store/app";
import { useSettings } from "../../store/settings";
import { Button, EmptyState, PageHeader } from "../ui";
import { formatBytes } from "../../lib/format";
import { mergeKnownProjects } from "../../lib/projects/pipeline";
import { displayDriveName } from "../../lib/projects/couples";
import type { ExtDrive } from "../../lib/tauri/projects";
import { DriveDetail } from "./DriveDetail";

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));
const OFFLINE_SHOWN = 6;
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
  // Drives named on Notion cards but not plugged in: one row per drive however it's spelled.
  const offline = useMemo(() => {
    const byKey = new Map<string, { spellings: Set<string>; count: number }>();
    for (const p of projects)
      for (const h of p.hardDrives) {
        if (!h.trim() || drives.some((d) => norm(d.name) === norm(h))) continue;
        const k = norm(h);
        const e = byKey.get(k) ?? { spellings: new Set<string>(), count: 0 };
        e.spellings.add(h.trim());
        e.count++;
        byKey.set(k, e);
      }
    return [...byKey.values()]
      .map((e) => ({ name: displayDriveName([...e.spellings][0]), spellings: [...e.spellings], count: e.count }))
      // Most-used drives first: they're the ones you're likely to plug in next.
      .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, undefined, { numeric: true }));
  }, [projects, drives]);
  const [showAllOffline, setShowAllOffline] = useState(false);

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
          <nav aria-label="Drives" className="ui-panel flex flex-col p-1.5 min-[900px]:sticky min-[900px]:top-0">
            <div className="px-2.5 pb-1 pt-1.5 text-[12px] font-medium text-[var(--mut)]">Connected</div>
            {drives.map((d) => {
              const pct = d.total > 0 ? Math.min(100, ((d.total - d.free) / d.total) * 100) : 0;
              const on = d.path === selected?.path;
              const shown = displayDriveName(d.name);
              return (
                <button
                  key={d.path}
                  className={`drive-nav ${on ? "is-on" : ""}`}
                  aria-pressed={on}
                  title={shown !== d.name ? d.name : undefined}
                  onClick={() => setPicked(d.path)}
                >
                  <span className="flex w-full items-baseline justify-between gap-2">
                    <span className="truncate text-[13px] font-medium text-[var(--ink)]">{shown}</span>
                    <span className="tnum shrink-0 text-[11.5px] text-[var(--faint)]">{formatBytes(d.free)} free</span>
                  </span>
                  <span className="mt-1.5 block h-[3px] overflow-hidden rounded-full bg-[var(--well)]">
                    <span className="block h-full rounded-full" style={{ width: `${pct}%`, background: "color-mix(in srgb, var(--ink) 45%, var(--well))" }} />
                  </span>
                </button>
              );
            })}
            {offline.length > 0 && (
              <section aria-label="Not connected" className="mt-2 flex flex-col pt-2 shadow-[inset_0_1px_0_var(--line)]">
                <div className="flex items-baseline justify-between px-2.5 pb-1 text-[12px] font-medium text-[var(--mut)]">
                  <span>Not connected</span>
                  <span className="font-normal text-[var(--faint)]">projects</span>
                </div>
                <ul className="flex flex-col">
                  {(showAllOffline ? offline : offline.slice(0, OFFLINE_SHOWN)).map((o) => (
                    <li
                      key={o.name}
                      title={o.spellings.some((s) => s !== o.name) ? `In Notion as: ${o.spellings.join(", ")}` : undefined}
                      className="flex items-center justify-between gap-2 rounded-[var(--r-ctl)] px-2.5 py-[5px] text-[12.5px]"
                    >
                      <span className="truncate text-[var(--mut)]">{o.name}</span>
                      <span className="tnum shrink-0 text-[var(--faint)]">{o.count}</span>
                    </li>
                  ))}
                </ul>
                {offline.length > OFFLINE_SHOWN && (
                  <button className="mx-1 mb-0.5 rounded-[var(--r-ctl)] px-1.5 py-1 text-left text-[12px] text-[var(--mut)] hover:bg-[var(--hover)] hover:text-[var(--ink)]" onClick={() => setShowAllOffline((v) => !v)}>
                    {showAllOffline ? "Show fewer" : `Show all ${offline.length}`}
                  </button>
                )}
              </section>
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
