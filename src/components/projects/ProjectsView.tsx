import { useEffect, useMemo, useRef, useState } from "react";
import { ChevronDown, Clapperboard, MoreHorizontal, RefreshCw, Search } from "lucide-react";
import { useProjects, listenCopyProgress } from "../../store/projects";
import { useSettings } from "../../store/settings";
import { useUI } from "../../store/ui";
import type { Step } from "../../lib/projects/flow";
import { Button, EmptyState, PageHeader } from "../ui";
import { MorphPopover } from "../ui/MorphPopover";
import { DrivePickDialog } from "./DrivePickDialog";
import { StepStrip } from "./StepStrip";
import { FreeUpStrip } from "./FreeUpStrip";
import { ProjectRow } from "./ProjectRow";
import { ProjectDetail } from "./ProjectDetail";
import { STEPS, ago, buildRows, type Row } from "./model";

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
  const commentsLoading = useProjects((s) => s.commentsLoading);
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
  const [picking, setPicking] = useState<Row | null>(null);
  const [expanded, setExpanded] = useState<Partial<Record<Step, boolean>>>({});
  const [activeStep, setActiveStep] = useState<Step | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const moreRef = useRef<HTMLButtonElement>(null);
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

  return (
    <div className="scroll-fade flex h-full flex-col gap-4 overflow-y-auto pb-6 pl-1 pr-4 pt-3">
      <PageHeader
        title="Projects"
        sub={
          <>
            {syncLine}
            {commentsLoading && <span className="text-[var(--faint)]"> · checking comments…</span>}
          </>
        }
        actions={
          <>
            <label className="mr-1 flex items-center gap-2 text-[13px] text-[var(--mut)]">
              Copy to drive automatically
              <Switch on={autoCopy} onChange={setAutoCopy} label="Copy to drive automatically" />
            </label>
            <Button variant="secondary" onClick={() => void sync()} disabled={loading}>
              <RefreshCw size={14} className={loading ? "animate-spin" : ""} /> Sync now
            </Button>
            <button ref={moreRef} className="icon-btn" aria-label="More sync options" aria-haspopup="menu" onClick={() => setMenuOpen((o) => !o)}>
              <MoreHorizontal size={16} />
            </button>
            <MorphPopover anchorRef={moreRef} open={menuOpen} onClose={() => setMenuOpen(false)} width={240}>
              <div role="menu" className="flex flex-col p-1">
                <button role="menuitem" aria-label="Full resync" className="menu-item" onClick={() => { setMenuOpen(false); void sync({ full: true }); }}>
                  <span className="flex flex-col items-start">
                    <span>Full resync</span>
                    <span className="text-[11.5px] text-[var(--faint)]">Read every card again (slower)</span>
                  </span>
                </button>
              </div>
            </MorphPopover>
          </>
        }
      />

      <StepStrip counts={counts} active={activeStep} onPick={jump} />
      <FreeUpStrip />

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
        <div className="grid items-start gap-4 min-[1100px]:grid-cols-[minmax(0,1fr)_300px]">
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
          {selected ? (
            <div className="min-[1100px]:sticky min-[1100px]:top-0 max-[1099px]:fixed max-[1099px]:bottom-3 max-[1099px]:right-4 max-[1099px]:top-[64px] max-[1099px]:z-40 max-[1099px]:w-[330px] max-[1099px]:overflow-y-auto max-[1099px]:rounded-[var(--r-win)] max-[1099px]:shadow-[var(--shadow-pop)]">
              <ProjectDetail row={selected} onClose={() => setSelectedId(null)} onChooseDrive={() => setPicking(selected)} />
            </div>
          ) : (
            <div className="proj-panel hidden text-[13px] text-[var(--faint)] min-[1100px]:sticky min-[1100px]:top-0 min-[1100px]:block">
              Select a project to see its steps and links.
            </div>
          )}
        </div>
      )}
      {picking && <DrivePickDialog project={picking.p} onClose={() => setPicking(null)} />}
    </div>
  );
}

const SECTION_NOTE: Record<Step, string> = {
  download: "Links come from Raw Data, Brief and the account manager's comments",
  fdm: "Working now, or waiting for you",
  check: "Notion says downloaded. FDM checks the drive on the card.",
  editor: "Read-only. Shown so you know where the footage is.",
};
