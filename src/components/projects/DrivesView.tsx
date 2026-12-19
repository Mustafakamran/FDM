import { useEffect, useMemo, useState } from "react";
import { HardDrive, RefreshCw } from "lucide-react";
import { useProjects, allConfirmedMatches } from "../../store/projects";
import { useApp } from "../../store/app";
import { useSettings } from "../../store/settings";
import { Button, EmptyState, PageHeader } from "../ui";
import { mergeKnownProjects } from "../../lib/projects/pipeline";
import { displayDriveName, driveKey, sameDrive } from "../../lib/projects/couples";
import type { ExtDrive } from "../../lib/tauri/projects";
import { DriveDetail, type Picked } from "./DriveDetail";
import { DriveInfo } from "./DriveInfo";
import { useDriveSizes } from "../../store/drive-sizes";
import { PaneGlyph } from "../ui/PaneGlyph";
import { DockedPanel } from "../ui/DockedPanel";
import { loadJson, saveJson } from "../../lib/persisted";

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));
const OFFLINE_SHOWN = 12;
/** Whether the Drives page's "Not connected" panel is open (per machine). */
const PANEL_KEY = "drives_panel";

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
        if (!h.trim() || drives.some((d) => sameDrive(d.name, h))) continue;
        const k = driveKey(h);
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
  const [showPanel, setShowPanelState] = useState<boolean>(() => loadJson<boolean>(PANEL_KEY, true));
  const setShowPanel = (v: boolean) => {
    setShowPanelState(v);
    saveJson(PANEL_KEY, v);
  };
  // The panel is about what's selected in the files; with nothing selected, the drives that aren't here.
  const [info, setInfo] = useState<Picked | null>(null);
  const [closed, setClosed] = useState(0);
  const hasPanel = !!info || offline.length > 0;
  const panelOpen = showPanel && hasPanel;
  const panelLabel = panelOpen ? "Hide side panel" : "Show side panel";

  const rescan = async () => {
    await refreshDrives();
    const folders = selected ? useProjects.getState().scans[selected.path] ?? [] : [];
    useDriveSizes.getState().measure(folders.map((f) => f.path), { again: true });
  };

  return (
    // Same frame as Files and Projects: header across the top, the selected drive, and a docked panel.
    <div className="flex h-full min-h-0 flex-col gap-[14px] pl-1 pr-4 pt-[11px]">
      <PageHeader
        title="Drives"
        sub={`${drives.length} connected${offline.length ? ` · ${offline.length} more named in Notion` : ""}`}
        actions={
          <>
            <Button variant="secondary" onClick={() => void rescan()}>
              <RefreshCw size={14} /> Rescan drives
            </Button>
            {hasPanel && (
              <>
                <span className="mx-0.5 h-5 w-px shrink-0 bg-[var(--edge-strong)]" aria-hidden />
                <button className={`icon-btn ${panelOpen ? "on" : ""}`} onClick={() => setShowPanel(!panelOpen)} aria-label={panelLabel} data-tip={panelLabel}>
                  <PaneGlyph side="right" open={panelOpen} />
                </button>
              </>
            )}
          </>
        }
      />

      <div className="flex min-h-0 flex-1 gap-[14px]">
        {/* Connected drives are listed in the app sidebar (like accounts); this page is the selected one. */}
        <div className="scroll-fade flex min-w-0 flex-1 flex-col gap-4 overflow-y-auto pb-6">
          {drives.length === 0 ? (
            <EmptyState icon={<HardDrive size={20} />} title="No external drive connected" body="Plug in a drive to see its project folders and what is safe to delete." />
          ) : (
            <div className="min-w-0">
              {!ready && failure && <div className="text-[13px] text-[var(--err)]">Couldn&apos;t read Notion projects: {failure}</div>}
              {!ready && !failure && <div className="text-[12.5px] text-[var(--mut)]">Reading Notion projects…</div>}
              {ready && selected && <DriveDetail key={selected.path} drive={selected} known={known} confirmed={confirmed} focus={focus} onPicked={setInfo} closed={closed} />}
            </div>
          )}
        </div>

        <DockedPanel open={panelOpen} width={260} className="max-[899px]:hidden">
          {info ? (
            <DriveInfo entry={info.entry} status={info.status} size={info.size} onClose={() => setClosed((n) => n + 1)} />
          ) : (
          <section aria-label="Not connected" className="flex flex-col gap-3 p-[18px]">
            <div className="flex flex-col gap-1">
              <h3 className="text-[13px] font-semibold text-[var(--ink)]">Not connected</h3>
              <p className="text-[12px] leading-snug text-[var(--faint)]">Drives named on Notion cards, with how many projects use each.</p>
            </div>
            <ul className="-mx-2 flex flex-col">
              {(showAllOffline ? offline : offline.slice(0, OFFLINE_SHOWN)).map((o) => (
                <li
                  key={o.name}
                  title={o.spellings.some((sp) => sp !== o.name) ? `In Notion as: ${o.spellings.join(", ")}` : undefined}
                  className="flex items-center gap-2.5 rounded-[var(--r-ctl)] px-2 py-[7px] text-[12.5px]"
                >
                  <HardDrive size={13} className="shrink-0 text-[var(--faint)]" />
                  <span className="min-w-0 flex-1 truncate text-[var(--ink-soft)]">{o.name}</span>
                  <span className="tnum shrink-0 text-[var(--faint)]">{o.count}</span>
                </li>
              ))}
            </ul>
            {offline.length > OFFLINE_SHOWN && (
              <button
                className="-mx-2 self-start rounded-[var(--r-ctl)] px-2 py-1 text-[12px] text-[var(--mut)] hover:bg-[var(--hover)] hover:text-[var(--ink)]"
                onClick={() => setShowAllOffline((v) => !v)}
              >
                {showAllOffline ? "Show fewer" : `Show all ${offline.length}`}
              </button>
            )}
          </section>
          )}
        </DockedPanel>
      </div>
    </div>
  );
}
