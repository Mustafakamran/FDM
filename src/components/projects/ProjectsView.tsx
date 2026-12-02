import { useEffect, useMemo, useState } from "react";
import { Clapperboard, RefreshCw, Search } from "lucide-react";
import { useProjects, listenCopyProgress } from "../../store/projects";
import { useSettings } from "../../store/settings";
import { useUI } from "../../store/ui";
import { newSourceUrls, projectStage } from "../../lib/projects/pipeline";
import type { NotionProject } from "../../lib/tauri/projects";
import { Button, EmptyState, PageHeader } from "../ui";
import { ProjectCard } from "./ProjectCard";
import { DrivesPanel } from "./DrivesPanel";

type Filter = "pending" | "in-fdm" | "all" | "drives";
const FILTERS: Array<[Filter, string]> = [
  ["pending", "Not downloaded"],
  ["in-fdm", "In FDM"],
  ["all", "All active"],
  ["drives", "Drives"],
];

const isFinished = (progress: string) => ["success", "archived"].includes(progress.trim().toLowerCase());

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

/** "Projects": Notion projects with their sources, target drives, stage and next action. */
export function ProjectsView() {
  const projects = useProjects((s) => s.projects);
  const ledger = useProjects((s) => s.ledger);
  const sources = useProjects((s) => s.sources);
  const loading = useProjects((s) => s.loading);
  const listProgress = useProjects((s) => s.listProgress);
  const commentsLoading = useProjects((s) => s.commentsLoading);
  const error = useProjects((s) => s.error);
  const refresh = useProjects((s) => s.refresh);
  const refreshDrives = useProjects((s) => s.refreshDrives);
  const dbId = useSettings((s) => s.notionDbId);
  const autoCopy = useSettings((s) => s.autoCopy);
  const setAutoCopy = useSettings((s) => s.setAutoCopy);
  const openSettings = useUI((s) => s.openSettings);
  const [filter, setFilter] = useState<Filter>("pending");
  const [query, setQuery] = useState("");

  useEffect(() => {
    if (!dbId) return;
    void refreshDrives();
    if (useProjects.getState().projects.length === 0) void refresh();
  }, [dbId, refresh, refreshDrives]);

  useEffect(() => listenCopyProgress(), []);

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    const hasNew = (p: NotionProject) => newSourceUrls(sources[p.id], ledger[p.id]).length > 0;
    return projects.filter((p) => {
      const stage = projectStage(ledger[p.id]);
      const inFdm = stage !== "idle";
      // Downloaded-but-not-on-a-drive projects stay visible: their Copy action must not be hidden.
      const needsAction = stage === "downloaded" || stage === "copying" || stage === "failed";
      if (filter === "pending" && (isFinished(p.progress) || (inFdm && !needsAction && !hasNew(p)))) return false;
      if (filter === "in-fdm" && !inFdm) return false;
      if (!q) return true;
      return `${p.name} ${p.client}`.toLowerCase().includes(q);
    });
  }, [projects, ledger, sources, filter, query]);

  const connected = !!dbId;
  const loadingTitle =
    listProgress && listProgress.clientsTotal > 0
      ? `Looking up clients ${listProgress.clientsDone}/${listProgress.clientsTotal}…`
      : listProgress
        ? `Read ${listProgress.pages} projects…`
        : "Loading projects…";

  return (
    <div className="scroll-fade flex h-full flex-col gap-[14px] overflow-y-auto pb-4 pl-1 pr-4 pt-3">
      <PageHeader
        title="Projects"
        sub={connected ? `${visible.length} of ${projects.length} project${projects.length === 1 ? "" : "s"}` : "Notion projects and where their footage is."}
        actions={
          connected ? (
            <>
              <label className="flex items-center gap-2 text-[13px] text-[var(--mut)]">
                Auto-copy
                <Switch on={autoCopy} onChange={setAutoCopy} label="Auto-copy to drives" />
              </label>
              <Button variant="secondary" onClick={() => void refresh()} disabled={loading} aria-label="Refresh">
                <RefreshCw size={14} className={loading ? "animate-spin" : ""} /> Refresh
              </Button>
            </>
          ) : undefined
        }
      />

      {!connected ? (
        <div className="flex flex-col items-center gap-3">
          <EmptyState icon={<Clapperboard size={20} />} title="Connect Notion" body="Add your Notion token and projects database in Settings to see your projects here." />
          <Button variant="primary" onClick={openSettings}>
            Open Settings
          </Button>
        </div>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-3">
            <div className="seg" role="tablist">
              {FILTERS.map(([id, label]) => (
                <button key={id} role="tab" aria-selected={filter === id} title={id === "all" ? "Active projects only: Lost, Transfered, Archived, delivered and Success are hidden" : undefined} className={filter === id ? "on" : ""} onClick={() => setFilter(id)}>
                  {label}
                </button>
              ))}
            </div>
            {filter !== "drives" && (
              <label className="relative flex min-w-[200px] flex-1 items-center">
                <Search size={14} className="pointer-events-none absolute left-3 text-[var(--mut)]" />
                <input className="field w-full !pl-8" placeholder="Search projects" aria-label="Search projects" value={query} onChange={(e) => setQuery(e.target.value)} />
              </label>
            )}
          </div>
          {error && <div className="text-[13px] text-[var(--err)]">{error}</div>}
          {commentsLoading && <div className="text-[12px] text-[var(--mut)]">Checking comments for new links…</div>}
          {filter === "drives" ? (
            <DrivesPanel />
          ) : visible.length === 0 ? (
            <EmptyState
              icon={<Clapperboard size={20} />}
              title={loading ? loadingTitle : "Nothing to download"}
              body={loading ? "Reading your Notion database." : "No projects match this filter."}
            />
          ) : (
            <div className="flex flex-col gap-3">
              {visible.map((p) => (
                <ProjectCard key={p.id} project={p} entry={ledger[p.id]} />
              ))}
            </div>
          )}
        </>
      )}
    </div>
  );
}
