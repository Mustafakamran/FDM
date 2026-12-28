import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ChevronDown, Clapperboard, Columns3, ExternalLink, Rows3, Search, Table2, X } from "lucide-react";
import { useProjects, listenCopyProgress } from "../../store/projects";
import { useSettings } from "../../store/settings";
import { useUI } from "../../store/ui";
import { presenceOf } from "../../lib/projects/flow";
import type { Stage } from "../../lib/projects/state";
import { dedupeLinks, linkKey } from "../../lib/projects/links";
import { emptyCache, finishedMatching, finishedRecent, matchesSearch } from "../../lib/projects/cache";
import { useReview } from "../../store/review";
import { useHistory } from "../../store/history";
import { Button, EmptyState, PageHeader } from "../ui";
import { DrivePickDialog } from "./DrivePickDialog";
import { StepStrip } from "./StepStrip";
import { ProjectsOverview } from "./ProjectsOverview";
import { SyncButton } from "./SyncButton";
import { ProjectRow } from "./ProjectRow";
import { ColumnsMenu, ProjectTable } from "./ProjectTable";
import { FilterChips, FilterToggle } from "./FilterBar";
import { applyFilters, cleanFilters, filterActive, type Filter, type FilterProp } from "../../lib/projects/filters";
import { useKept, useKeptScroll } from "../../lib/kept";
import { loadPresets, savePresets, type Presets } from "../../lib/projects/presets";
import { PresetTabs, SavePreset } from "./PresetTabs";
import { loadSetup, saveSetup, type ColumnSetup } from "../../lib/projects/columns";
import { notionReviewCard } from "../../lib/tauri/projects";
import { useStatuses } from "../NotionStatus";
import { ProjectBoard } from "./ProjectBoard";
import type { ProjectsLayout } from "../../lib/projects/views";
import { NotionPanel } from "./NotionPanel";
import { linkContents, maybeRenders, useLinkKinds } from "../../lib/projects/open-render";
import { canOpenInFdm } from "../../lib/projects/renders";
import { openNotionLink } from "../../lib/tauri/commands";
import { ProjectDetail } from "./ProjectDetail";
import { STEPS, ago, buildRows, type Row, type RowContext } from "./model";
import { Reveal } from "../ui/Reveal";
import { PaneGlyph } from "../ui/PaneGlyph";
import { DockedPanel } from "../ui/DockedPanel";
import { Switch } from "../ui/Switch";
import { loadJson, saveJson } from "../../lib/persisted";

/** Whether the Projects details panel is open (per machine). */
const PANEL_KEY = "projects_panel";
/** The same for the table and board, which need the width: closed unless opened there. */
const PANEL_WIDE_KEY = "projects_panel_wide";

/** List, table or board (per machine). */
const LAYOUT_KEY = "projects_layout";
const LAYOUTS: Array<{ id: ProjectsLayout; label: string; icon: typeof Rows3 }> = [
  { id: "list", label: "List", icon: Rows3 },
  { id: "table", label: "Table", icon: Table2 },
  { id: "board", label: "Board", icon: Columns3 },
];

/** How a project's details look: FDM's own panel, or its whole Notion card (per machine). */
type PanelStyle = "fdm" | "notion";
const STYLE_KEY = "projects_panel_style";
const CARD_W_KEY = "projects_card_width";
/** Leaves the list enough room for its search, filters and view buttons. */
const clampCard = (w: number) => Math.round(Math.min(Math.max(420, window.innerWidth - 740), Math.max(400, Number.isFinite(w) ? w : 560)));

/** The filters in use (per machine). */
const FILTERS_KEY = "projects_filters";
/** Whether the row of filters shows (per machine). */
const FILTER_ROW_KEY = "projects_filter_row";

const COLLAPSE_AT = 5;
const LIST_SCROLL = "scroll-fade -mx-1 min-h-0 flex-1 overflow-y-auto px-1 pb-4";

/** Projects: a mirror of Notion, with where each project's footage is and the one next step. */
export function ProjectsView() {
  const projects = useProjects((s) => s.projects);
  const ledger = useProjects((s) => s.ledger);
  const success = useProjects((s) => s.successProjects);
  const loading = useProjects((s) => s.loading);
  // Only a first, quick read says how far it is here: a full sync ticks many times a second, for the pill.
  const listProgress = useProjects((s) => (s.loading && s.syncing !== "full" ? s.listProgress : null));
  const lastSync = useProjects((s) => s.lastSync);
  const syncing = useProjects((s) => s.syncing);
  const error = useProjects((s) => s.error);
  const sync = useProjects((s) => s.sync);
  const refreshDrives = useProjects((s) => s.refreshDrives);
  const dbId = useSettings((s) => s.notionDbId);
  const autoCopy = useSettings((s) => s.autoCopy);
  const setAutoCopy = useSettings((s) => s.setAutoCopy);
  const openSettings = useUI((s) => s.openSettings);
  const [query, setQuery] = useKept("projects:query", "");
  const [selectedId, setSelectedId] = useKept<string | null>("projects:selected", null);
  const [layout, setLayoutState] = useState<ProjectsLayout>(() => {
    const saved = loadJson<ProjectsLayout>(LAYOUT_KEY, "list");
    return LAYOUTS.some((l) => l.id === saved) ? saved : "list";
  });
  const setLayout = (l: ProjectsLayout) => {
    setLayoutState(l);
    setActiveStep(null);
    saveJson(LAYOUT_KEY, l);
  };
  const [setup, setSetupState] = useState<ColumnSetup>(loadSetup);
  const setSetup = (s: ColumnSetup) => {
    setSetupState(s);
    saveSetup(s);
  };
  const [filters, setFiltersState] = useState<Filter[]>(() => cleanFilters(loadJson<unknown>(FILTERS_KEY, [])));
  const [presets, setPresetsState] = useState<Presets>(loadPresets);
  const setPresets = (p: Presets) => {
    setPresetsState(p);
    savePresets(p);
  };
  const [openFilter, setOpenFilter] = useState<FilterProp | null>(null);
  const setFilters = (f: Filter[]) => {
    setFiltersState(f);
    saveJson(FILTERS_KEY, f);
  };
  const [filterRow, setFilterRowState] = useState(() => loadJson<boolean>(FILTER_ROW_KEY, filters.length > 0));
  const setFilterRow = (v: boolean) => {
    setFilterRowState(v);
    setOpenFilter(null);
    saveJson(FILTER_ROW_KEY, v);
  };
  const clearFilters = () => {
    setFilters([]);
    if (presets.active) setPresets({ ...presets, active: null });
  };
  const [style, setStyleState] = useState<PanelStyle>(() => (loadJson<string>(STYLE_KEY, "fdm") === "notion" ? "notion" : "fdm"));
  const setStyle = (s: PanelStyle) => {
    setStyleState(s);
    saveJson(STYLE_KEY, s);
  };
  const [cardW, setCardW] = useState(() => loadJson<number>(CARD_W_KEY, 560));
  // A smaller window narrows the card too (the width that was chosen comes back with the window).
  const [, setWinW] = useState(() => window.innerWidth);
  useEffect(() => {
    const on = () => setWinW(window.innerWidth);
    window.addEventListener("resize", on);
    return () => window.removeEventListener("resize", on);
  }, []);
  // Too narrow for the view buttons' names: their icons alone, so nothing runs under the side panel.
  const [tight, setTight] = useState(false);
  const watchBar = useCallback((el: HTMLDivElement | null) => {
    if (!el || typeof ResizeObserver === "undefined") return;
    const size = new ResizeObserver(() => setTight(el.clientWidth < 760));
    size.observe(el);
    return () => size.disconnect();
  }, []);
  const [panel, setPanel] = useState(() => ({ list: loadJson<boolean>(PANEL_KEY, true), wide: loadJson<boolean>(PANEL_WIDE_KEY, false) }));
  const wide = layout !== "list";
  const showPanel = wide ? panel.wide : panel.list;
  const setShowPanel = (v: boolean) => {
    setPanel((p) => (wide ? { ...p, wide: v } : { ...p, list: v }));
    saveJson(wide ? PANEL_WIDE_KEY : PANEL_KEY, v);
  };
  const [picking, setPicking] = useState<Row | null>(null);
  const [expanded, setExpanded] = useKept<Partial<Record<Stage, boolean>>>("projects:expanded", {});
  const [activeStep, setActiveStep] = useKept<Stage | null>("projects:step", null);
  // Going to another screen and back finds this one as it was, scrolled to the same place.
  const page = useRef<HTMLDivElement>(null);
  const keepScroll = useKeptScroll(page);
  const sectionRefs = useRef<Partial<Record<Stage, HTMLElement | null>>>({});

  useEffect(() => {
    if (!dbId) return;
    void refreshDrives();
    // Opening the page shows the cached list at once; a sync only asks Notion what changed.
    if (!useProjects.getState().lastSync) void sync();
  }, [dbId, sync, refreshDrives]);

  useEffect(() => listenCopyProgress(), []);

  const storedSources = useProjects((s) => s.sources);
  const commentsKnown = useProjects((s) => s.commentsKnown);
  const drives = useProjects((s) => s.drives);
  const scans = useProjects((s) => s.scans);
  const knownClients = useProjects((s) => s.knownClients);
  const posted = useProjects((s) => s.renders);
  // Links known to hold project files or songs aren't what "Latest render" means.
  const kinds = useLinkKinds((s) => s.byLink);
  const renders = useMemo(() => Object.fromEntries(Object.entries(posted).map(([id, l]) => [id, maybeRenders(l, kinds)])), [posted, kinds]);
  // The database's statuses (names, colours, order), for the pills and the Progress filter.
  const firstCard = projects[0]?.id;
  useEffect(() => {
    if (!firstCard || useStatuses.getState().list.length) return;
    notionReviewCard(firstCard).then((c) => useStatuses.getState().remember(c?.statuses ?? [])).catch(() => {});
  }, [firstCard]);
  const byFile = useReview((s) => s.byFile);
  const uploads = useHistory((s) => s.uploads);
  const hidden = useProjects((s) => s.hiddenProjects);
  const ctx = useMemo((): RowContext => {
    const clients = knownClients();
    return {
      sources: (p) => storedSources[p.id] ?? dedupeLinks([...p.rawLinks, ...p.briefLinks]),
      presence: (p) => presenceOf(p, drives, scans, clients),
      drives,
      commentsKnown: (id) => !!commentsKnown[id],
      byFile,
      uploads,
      renders,
    };
  }, [storedSources, commentsKnown, drives, scans, knownClients, byFile, uploads, renders]);
  const listed = useMemo(
    () => buildRows(projects, ledger, success ?? [], ctx, finishedRecent({ ...emptyCache(""), success: success ?? [], hidden: hidden ?? [] }, Date.now())),
    [projects, ledger, success, hidden, ctx],
  );
  // The list keeps finished projects for 30 days; searching finds them all, however old. One that's open
  // stays open when the search is cleared.
  const sought = query.trim().toLowerCase();
  const older = useMemo(() => {
    const shown = new Set(listed.map((r) => r.p.id));
    const found = finishedMatching([...(success ?? []), ...(hidden ?? [])], sought, selectedId).filter((p) => !shown.has(p.id));
    return buildRows([], Object.fromEntries(found.flatMap((p) => (ledger[p.id] ? [[p.id, ledger[p.id]]] : []))), [], ctx, found);
  }, [listed, success, hidden, sought, selectedId, ledger, ctx]);
  const rows = useMemo(() => (older.length ? [...listed, ...older] : listed), [listed, older]);
  const filtered = useMemo(
    () => applyFilters(sought ? rows : listed, filters).filter((r) => matchesSearch(r.p, sought)),
    [rows, listed, sought, filters],
  );
  const narrowed = !!query.trim() || filters.some(filterActive);
  const byStep = useMemo(() => {
    const out = Object.fromEntries(STEPS.map((s) => [s.id, [] as Row[]])) as Record<Stage, Row[]>;
    for (const r of filtered) out[r.stage].push(r);
    return out;
  }, [filtered]);
  const counts = Object.fromEntries(STEPS.map((s) => [s.id, byStep[s.id].length])) as Record<Stage, number>;
  // Found in every row: changing a filter doesn't close the project that's open.
  const selected = rows.find((r) => r.p.id === selectedId) ?? null;

  const tableRows = useMemo(() => (activeStep ? filtered.filter((r) => r.stage === activeStep) : filtered), [filtered, activeStep]);
  const select = useCallback((id: string) => setSelectedId(id), [setSelectedId]);
  const choose = useCallback((r: Row) => setPicking(r), []);

  // Cards waiting on a review: look into their newest link in the background, one at a time, so the
  // table knows which link is the render before anyone clicks.
  const tried = useRef(new Set<string>());
  const [looked, setLooked] = useState(0);
  const peek = useMemo(() => {
    void looked;
    return rows.find((r) => (r.stage === "review" || r.stage === "revision") && r.delivery && canOpenInFdm(r.delivery.url) && !kinds[linkKey(r.delivery.url)] && !tried.current.has(r.delivery.url))?.delivery?.url;
  }, [rows, kinds, looked]);
  useEffect(() => {
    if (!peek) return;
    const t = window.setTimeout(() => {
      tried.current.add(peek);
      void linkContents(peek).catch(() => {}).then(() => setLooked((n) => n + 1));
    }, 400);
    return () => window.clearTimeout(t);
  }, [peek]);

  const jump = (s: Stage) => {
    // In the table a stage filters it (a second click shows everything again); in the list it scrolls there.
    if (layout === "table") return setActiveStep((a) => (a === s ? null : s));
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

  // A full sync's progress shows in the pill at the top (SyncStatus), so here it's just the last sync.
  const syncLine = loading && syncing !== "full"
    ? listProgress && listProgress.clientsTotal > 0
      ? `Looking up clients ${listProgress.clientsDone}/${listProgress.clientsTotal}…`
      : listProgress
        ? `Read ${listProgress.pages} projects…`
        : "Reading your Notion database…"
    : lastSync
      ? `Synced with Notion ${ago(lastSync.at)}${!lastSync.full && lastSync.changed > 0 ? ` · ${lastSync.changed} card${lastSync.changed === 1 ? "" : "s"} changed` : ""}`
      : "Not synced yet";

  // The panel is open when the user wants it, and always when a project is picked.
  const panelOpen = showPanel || !!selected;

  const card = !!selected && style === "notion";
  const header = selected && (
    <div className="flex items-center gap-1">
      <div className="seg" role="group" aria-label="Details style">
        {([["fdm", "Details"], ["notion", "Notion card"]] as const).map(([id, label]) => (
          <button key={id} className={style === id ? "on" : ""} aria-pressed={style === id} onClick={() => setStyle(id)}>{label}</button>
        ))}
      </div>
      <span className="flex-1" />
      {card && selected.p.url && (
        <button className="icon-btn" aria-label="Open in Notion" data-tip="Open in Notion" onClick={() => void openNotionLink(selected.p.url)}><ExternalLink size={15} /></button>
      )}
      <button className="icon-btn" aria-label="Close details" onClick={() => setSelectedId(null)}><X size={15} /></button>
    </div>
  );

  return (
    // Same frame as the Files view: header across the top, then the content and a docked details panel.
    <div ref={page} onScrollCapture={keepScroll} className="flex h-full min-h-0 flex-col gap-[14px] pl-1 pr-4 pt-[11px]">
      <PageHeader
        title="Projects"
        sub={syncLine}
        actions={
          <>
            <label className="mr-1 flex items-center gap-2 text-[13px] text-[var(--mut)]">
              Copy to drive automatically
              <Switch on={autoCopy} onChange={setAutoCopy} label="Copy to drive automatically" />
            </label>
            <SyncButton />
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
      {/* Step cards and search stay put; only the project list below them scrolls. */}
      <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-4">
      {/* The board's columns already carry the stages and their counts. */}
      {layout !== "board" && <StepStrip counts={counts} active={activeStep} onPick={jump} />}

      {/* One bar right above the projects, like Notion's: the presets, then what narrows and shows them. */}
      <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-2.5">
      <div ref={watchBar} className="flex shrink-0 items-center gap-3">
        <PresetTabs presets={presets} filters={filters} onPresets={setPresets} onFilters={(f) => { setOpenFilter(null); setFilters(f); }} />
        <div className="flex shrink-0 items-center gap-1">
          <FilterToggle filters={filters} open={filterRow} onOpen={setFilterRow} />
          <label className={`proj-search ${query ? "is-used" : ""}`} data-tip={query ? undefined : "Search"}>
            <Search size={15} className="shrink-0" aria-hidden />
            <input
              placeholder="Search projects"
              aria-label="Search projects"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); setQuery(""); e.currentTarget.blur(); } }}
            />
          </label>
          {layout === "table" && <ColumnsMenu setup={setup} onSetup={setSetup} />}
          <div className="seg ml-1.5" role="group" aria-label="View">
            {LAYOUTS.map((l) => (
              <button key={l.id} className={layout === l.id ? "on" : ""} aria-pressed={layout === l.id} aria-label={l.label} data-tip={tight ? l.label : undefined} onClick={() => setLayout(l.id)}>
                <l.icon size={14} /> {!tight && l.label}
              </button>
            ))}
          </div>
        </div>
      </div>
      {error && <div className="shrink-0 truncate text-[12.5px] text-[var(--err)]" title={error}>{error}</div>}
      <Reveal open={filterRow} gap={10}>
        <FilterChips rows={rows} filters={filters} onChange={(f) => (f.length ? setFilters(f) : clearFilters())} opened={openFilter} onOpened={setOpenFilter}>
          <SavePreset presets={presets} filters={filters} onPresets={setPresets} />
        </FilterChips>
      </Reveal>

      {rows.length > 0 && (layout === "table" ? tableRows : filtered).length === 0 && (narrowed || activeStep) ? (
        <div className="flex flex-col items-center gap-3">
          <EmptyState icon={<Search size={20} />} title="No projects match" body="Change the search or the filters to see more." />
          <Button variant="secondary" onClick={() => { clearFilters(); setQuery(""); setActiveStep(null); }}>Show every project</Button>
        </div>
      ) : layout === "table" && rows.length > 0 ? (
        <ProjectTable rows={tableRows} selectedId={selectedId} onSelect={select} setup={setup} onSetup={setSetup} />
      ) : layout === "board" && rows.length > 0 ? (
        <ProjectBoard byStep={byStep} selectedId={selectedId} onSelect={select} onChooseDrive={choose} />
      ) : (
      <div role="region" aria-label="Project list" data-keep="projects:list" className={LIST_SCROLL}>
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
      </div>
      )}
      </div>
      {picking && <DrivePickDialog project={picking.p} onClose={() => setPicking(null)} />}
      </div>
      {/* Docked details panel (like Files): the selected project, or the overview. On narrow windows
          the overview hides and a selected project opens as a sheet over the list. */}
      {/* Slides open/closed on the sidebar's curve (width + the gap), like the Files details panel. */}
      <DockedPanel
        open={panelOpen}
        keep={`projects:panel:${selected ? `${selected.p.id}:${style}` : "overview"}`}
        width={card ? clampCard(cardW) : 300}
        onResize={card ? (w, done) => { const v = clampCard(w); setCardW(v); if (done) saveJson(CARD_W_KEY, v); } : undefined}
        className={selected ? "" : "max-[899px]:hidden"}
        panelClassName={
          selected
            ? "max-[899px]:fixed max-[899px]:bottom-4 max-[899px]:right-4 max-[899px]:top-[64px] max-[899px]:z-40 max-[899px]:!w-[330px] max-[899px]:shadow-[var(--shadow-pop)]"
            : ""
        }
      >
        {/* Keyed so each new project (or back to the overview) slides in on the sidebar's curve. */}
        <div key={selected?.p.id ?? "overview"} className="panel-swap">
          {selected && card ? (
            <NotionPanel row={selected} header={header} />
          ) : selected ? (
            <ProjectDetail row={selected} header={header} onChooseDrive={() => setPicking(selected)} />
          ) : (
            <ProjectsOverview syncLine={syncLine} />
          )}
        </div>
      </DockedPanel>
      </div>
    </div>
  );
}

const SECTION_NOTE: Record<Stage, string> = {
  download: "Links come from Raw Data, Brief and the account manager's comments",
  fdm: "Working now, or waiting for you",
  "on-drive": "The footage is on the drive named on the card.",
  editor: "With the editor. Shown so you know where the footage is.",
  review: "Done in Notion. Review the render, then approve or send revisions.",
  revision: "Revisions sent. Waiting for the next cut.",
  approved: "Signed off.",
  finished: "Delivered or Success in the last 30 days.",
};
