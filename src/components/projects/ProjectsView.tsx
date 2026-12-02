import { useEffect, useMemo, useRef, useState } from "react";
import { ChevronDown, Clapperboard, RefreshCw, Search } from "lucide-react";
import { useProjects, listenCopyProgress } from "../../store/projects";
import { useSettings } from "../../store/settings";
import { useUI } from "../../store/ui";
import type { Step } from "../../lib/projects/flow";
import { Button, EmptyState, PageHeader } from "../ui";
import { DrivePickDialog } from "./DrivePickDialog";
import { StepStrip } from "./StepStrip";
import { ProjectsOverview } from "./ProjectsOverview";
import { ProjectRow } from "./ProjectRow";
import { ProjectDetail } from "./ProjectDetail";
import { STEPS, ago, buildRows, type Row } from "./model";
import { PaneGlyph } from "../ui/PaneGlyph";
import { loadJson, saveJson } from "../../lib/persisted";

/** Whether the Projects details panel is open (per machine). */
const PANEL_KEY = "projects_panel";

const COLLAPSE_AT = 5;

function Switch({ on, onChange, label }: { on: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <button
      onClick={() => onChange(!on)}
      role="switch"
      aria-checked={on}
      aria-label={label}
      className={`relative h-[22px] w-[38px] shrink-0 rounded-full transition-colors duration-200 ${on ? "bg-[var(--acc)]" : "bg-[var(--well)] shadow-[inset_0_0_0_1px_var(--edge-strong)]"}`}
    >
      <span
        className={`absolute left-[3px] top-[3px] h-4 w-4 rounded-full shadow-[0_1px_3px_rgba(0,0,0,.3)] transition-transform duration-200 ${on ? "translate-x-[16px] bg-[var(--onacc)]" : "bg-white"}`}
      />
    </button>
  );
}

/** Projects: a mirror of Notion, with where each project's footage is and the one next step. */
export function ProjectsView() {
  const projects = useProjects((s) => s.projects);
  const ledger = useProjects((s) => s.ledger);
  const success = useProjects((s) => s.successProjects);
  const loading = useProjects((s) => s.loading);
  const listProgress = useProjects((s) => s.listProgress);
  const lastSync = useProjects((s) => s.lastSync);
  const error = useProjects((s) => s.error);
  const sync = useProjects((s) => s.sync);
  const refreshDrives = useProjects((s) => s.refreshDrives);
  const dbId = useSettings((s) => s.notionDbId);
  const autoCopy = useSettings((s) => s.autoCopy);
  const setAutoCopy = useSettings((s) => s.setAutoCopy);
  const openSettings = useUI((s) => s.openSettings);
  const [query, setQuery] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [showPanel, setShowPanelState] = useState<boolean>(() => loadJson<boolean>(PANEL_KEY, true));
  const setShowPanel = (v: boolean) => {
    setShowPanelState(v);
    saveJson(PANEL_KEY, v);
  };
  const [picking, setPicking] = useState<Row | null>(null);
  const [expanded, setExpanded] = useState<Partial<Record<Step, boolean>>>({});
  const [activeStep, setActiveStep] = useState<Step | null>(null);
  const sectionRefs = useRef<Partial<Record<Step, HTMLElement | null>>>({});

  useEffect(() => {
    if (!dbId) return;
    void refreshDrives();
    // Opening the page shows the cached list at once; a sync only asks Notion what changed.
    if (!useProjects.getState().lastSync) void sync();
  }, [dbId, sync, refreshDrives]);

  useEffect(() => listenCopyProgress(), []);

  const rows = useMemo(() => buildRows(projects, ledger, success ?? []), [projects, ledger, success]);
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return q ? rows.filter((r) => `${r.p.name} ${r.p.client}`.toLowerCase().includes(q)) : rows;
  }, [rows, query]);
  const byStep = useMemo(() => {
    const out: Record<Step, Row[]> = { download: [], fdm: [], check: [], editor: [] };
    for (const r of filtered) out[r.step].push(r);
    return out;
  }, [filtered]);
  const counts = { download: byStep.download.length, fdm: byStep.fdm.length, check: byStep.check.length, editor: byStep.editor.length };
  const selected = filtered.find((r) => r.p.id === selectedId) ?? null;

  const jump = (s: Step) => {
    setActiveStep(s);
    setExpanded((e) => ({ ...e, [s]: true }));
    sectionRefs.current[s]?.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  if (!dbId) {
    return (
      <div className="flex h-full flex-col gap-4 overflow-y-auto pb-4 pl-1 pr-4 pt-3">
        <PageHeader title="Projects" sub="Notion projects and where their footage is." />
        <div className="flex flex-col items-center gap-3">
          <EmptyState icon={<Clapperboard size={20} />} title="Connect Notion" body="Add your Notion token and projects database in Settings to see your projects here." />
          <Button variant="primary" onClick={openSettings}>Open Settings</Button>
        </div>
      </div>
    );
  }

  const syncLine = loading
    ? listProgress && listProgress.clientsTotal > 0
      ? `Looking up clients ${listProgress.clientsDone}/${listProgress.clientsTotal}…`
      : listProgress
        ? `Read ${listProgress.pages} projects…`
        : "Reading your Notion database…"
    : lastSync
      ? `Synced with Notion ${ago(lastSync.at)}${lastSync.full ? " · full listing" : ` · ${lastSync.changed} card${lastSync.changed === 1 ? "" : "s"} changed`}`
      : "Not synced yet";

  // The panel is open when the user wants it, and always when a project is picked.
  const panelOpen = showPanel || !!selected;
  // Mount the panel first, then start the slide two frames later (so WebKit always animates the
  // opening); keep it mounted through the closing slide, then drop it.
  const [panelMounted, setPanelMounted] = useState(panelOpen);
  const [entered, setEntered] = useState(panelOpen);
  useEffect(() => {
    if (panelOpen) {
      setPanelMounted(true);
      let f2 = 0;
      const f1 = requestAnimationFrame(() => { f2 = requestAnimationFrame(() => setEntered(true)); });
      return () => { cancelAnimationFrame(f1); cancelAnimationFrame(f2); };
    }
    setEntered(false);
    const t = window.setTimeout(() => setPanelMounted(false), 400);
    return () => window.clearTimeout(t);
  }, [panelOpen]);

  return (
    // Same frame as the Files view: header across the top, then the content and a docked details panel.
    <div className="flex h-full min-h-0 flex-col gap-[14px] pl-1 pr-4 pt-[11px]">
      <PageHeader
        title="Projects"
        sub={syncLine}
        actions={
          <>
            <label className="mr-1 flex items-center gap-2 text-[13px] text-[var(--mut)]">
              Copy to drive automatically
              <Switch on={autoCopy} onChange={setAutoCopy} label="Copy to drive automatically" />
            </label>
            <Button variant="secondary" onClick={() => void sync()} disabled={loading}>
              <RefreshCw size={14} className={loading ? "animate-spin" : ""} /> Sync now
            </Button>
            <span className="mx-0.5 h-5 w-px shrink-0 bg-[var(--edge-strong)]" aria-hidden />
            <button
              className={`icon-btn ${panelOpen ? "on" : ""}`}
              onClick={() => {
                if (panelOpen) {
                  setSelectedId(null);
                  setShowPanel(false);
                } else setShowPanel(true);
              }}
              aria-label={panelOpen ? "Hide details" : "Show details"}
              data-tip={panelOpen ? "Hide details" : "Show details"}
            >
              <PaneGlyph side="right" open={panelOpen} />
            </button>
          </>
        }
      />

      <div className="flex min-h-0 flex-1 gap-[14px]">
      <div className="scroll-fade flex min-w-0 flex-1 flex-col gap-4 overflow-y-auto pb-4">
      <StepStrip counts={counts} active={activeStep} onPick={jump} />

      <div className="flex items-center gap-3">
        <label className="relative flex min-w-[220px] max-w-[360px] flex-1 items-center">
          <Search size={14} className="pointer-events-none absolute left-3 text-[var(--mut)]" />
          <input className="field w-full !pl-8" placeholder="Search projects" aria-label="Search projects" value={query} onChange={(e) => setQuery(e.target.value)} />
        </label>
        {error && <div className="min-w-0 flex-1 truncate text-[12.5px] text-[var(--err)]" title={error}>{error}</div>}
      </div>

      {rows.length === 0 ? (
        <EmptyState
          icon={<Clapperboard size={20} />}
          title={loading ? "Reading your Notion database…" : "Nothing here yet"}
          body={loading ? syncLine : "No active projects in Notion."}
        />
      ) : (
          <div className="flex min-w-0 flex-col gap-6">
            {STEPS.map((s) => {
              const list = byStep[s.id];
              if (list.length === 0) return null;
              // Busy sections show everything; quiet ones start at five rows.
              const open = expanded[s.id] ?? !s.quiet;
              const shown = open ? list : list.slice(0, COLLAPSE_AT);
              const rest = list.length - shown.length;
              return (
                <section key={s.id} ref={(el) => { sectionRefs.current[s.id] = el; }} aria-labelledby={`sec-${s.id}`} className="flex scroll-mt-3 flex-col gap-2">
                  <div className="flex items-baseline gap-2.5 px-1">
                    <h2 id={`sec-${s.id}`} className="text-[15px] font-semibold text-[var(--ink)]">{s.title}</h2>
                    <span className="text-[12.5px] text-[var(--faint)]">{SECTION_NOTE[s.id]}</span>
                  </div>
                  <div className="proj-list">
                    {shown.map((r) => (
                      <ProjectRow
                        key={r.p.id}
                        row={r}
                        quiet={!!s.quiet}
                        selected={selectedId === r.p.id}
                        onSelect={() => setSelectedId(r.p.id)}
                        onChooseDrive={() => setPicking(r)}
                      />
                    ))}
                    {rest > 0 && (
                      <button className="proj-more" onClick={() => setExpanded((e) => ({ ...e, [s.id]: true }))}>
                        Show {rest} more <ChevronDown size={14} />
                      </button>
                    )}
                  </div>
                </section>
              );
            })}
          </div>
      )}
      {picking && <DrivePickDialog project={picking.p} onClose={() => setPicking(null)} />}
      </div>
      {/* Docked details panel (like Files): the selected project, or the overview. On narrow windows
          the overview hides and a selected project opens as a sheet over the list. */}
      {/* Slides open/closed on the sidebar's curve (width + the gap), like the Files details panel. */}
      <div
        aria-hidden={!panelOpen}
        className={`flex min-h-0 shrink-0 overflow-hidden motion-reduce:!transition-none ${selected ? "" : "max-[899px]:hidden"}`}
        style={{
          width: entered ? 300 : 0,
          marginLeft: entered ? 0 : -14,
          opacity: entered ? 1 : 0,
          transition: "width 0.38s var(--side-ease), margin-left 0.38s var(--side-ease), opacity 0.24s ease",
        }}
      >
        {panelMounted && (
          <div
            style={{
              transform: entered ? "translateX(0)" : "translateX(24px)",
              transition: "transform 0.38s var(--side-ease)",
            }}
            className={`ui-panel flex w-[300px] shrink-0 flex-col overflow-y-auto motion-reduce:!transform-none ${
              selected
                ? "max-[899px]:fixed max-[899px]:bottom-4 max-[899px]:right-4 max-[899px]:top-[64px] max-[899px]:z-40 max-[899px]:w-[330px] max-[899px]:shadow-[var(--shadow-pop)]"
                : ""
            }`}
          >
            {selected ? (
              <ProjectDetail row={selected} onClose={() => setSelectedId(null)} onChooseDrive={() => setPicking(selected)} />
            ) : (
              <ProjectsOverview syncLine={syncLine} loading={loading} onFullSync={() => void sync({ full: true })} />
            )}
          </div>
        )}
      </div>
      </div>
    </div>
  );
}

const SECTION_NOTE: Record<Step, string> = {
  download: "Links come from Raw Data, Brief and the account manager's comments",
  fdm: "Working now, or waiting for you",
  check: "Notion says downloaded. FDM checks the drive on the card.",
  editor: "Read-only. Shown so you know where the footage is.",
};
