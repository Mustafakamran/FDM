import { useState } from "react";
import { Check, ExternalLink } from "lucide-react";
import { openWebLink } from "../../lib/tauri/commands";
import { SaveLocationDialog } from "./SaveLocationDialog";
import { useProjects } from "../../store/projects";
import { classifyLink } from "../../lib/projects/links";
import type { Action } from "../../lib/projects/flow";
import type { LedgerEntry } from "../../lib/projects/pipeline";
import type { NotionProject } from "../../lib/tauri/projects";
import { AsyncButton } from "../ui/AsyncButton";
import { formatBytes } from "../../lib/format";

/** Start every link that still needs fetching: Dropbox through "Add to my Dropbox", the rest directly. */
export async function startPending(p: NotionProject, entry: LedgerEntry | undefined, sources: string[]) {
  // A project with nothing started yet (or only just placed in a location) starts every link.
  const pending = entry && entry.sources.length > 0
    ? entry.sources.filter((s) => s.status === "todo" || s.status === "failed").map((s) => s.url)
    : sources;
  await startLinks(p, pending);
}

/** Start these links: Dropbox through "Add to my Dropbox", the rest directly; hosts FDM can't fetch are left alone. */
export async function startLinks(p: NotionProject, urls: string[]) {
  const st = useProjects.getState();
  for (const url of urls) {
    const kind = classifyLink(url);
    if (kind === "other") continue; // no downloader: the row offers "Open link" for these
    if (kind === "dropbox") await st.addToDropbox(p, url);
    else await st.startSource(p, url);
  }
}

/** The single control a row shows for its next action (or a short status line instead). */
export function ActionButton({
  action, p, entry, sources, onChooseDrive,
}: {
  action: Action;
  p: NotionProject;
  entry: LedgerEntry | undefined;
  sources: string[];
  onChooseDrive: () => void;
}) {
  const progress = useProjects((s) => s.copyProgress[p.id]);
  const copyTo = useProjects((s) => s.copyTo);
  const stop = (e: React.SyntheticEvent) => e.stopPropagation();
  const beginProject = useProjects((s) => s.beginProject);
  const skipSources = useProjects((s) => s.skipSources);
  // A project's first download asks where it goes; later links reuse that folder.
  const [asking, setAsking] = useState(false);

  switch (action.kind) {
    case "dropbox":
    case "download":
      return (
        <span onClick={stop} onKeyDown={stop}>
          {entry ? (
            <AsyncButton onAction={() => startPending(p, entry, sources)}>{action.label}</AsyncButton>
          ) : (
            // The first download asks what to fetch and where it goes.
            <button className="btn primary" onClick={() => setAsking(true)}>{action.label}</button>
          )}
          {asking && (
            <SaveLocationDialog
              p={p}
              sources={sources}
              onClose={() => setAsking(false)}
              onStart={async (loc, note, urls) => {
                await beginProject(p, loc, note);
                skipSources(p, sources.filter((u) => !urls.includes(u)));
                setAsking(false);
                await startLinks(p, urls);
              }}
            />
          )}
        </span>
      );
    case "open-link":
      return (
        <button className="btn" onClick={(e) => { stop(e); void openWebLink(action.url!); }}>
          <ExternalLink size={14} /> Open link
        </button>
      );
    case "copy":
      return (
        <span onClick={stop} onKeyDown={stop}>
          <AsyncButton onAction={() => copyTo(p, [action.drive!])}>{action.label}</AsyncButton>
        </span>
      );
    case "copy-new":
      return (
        <span onClick={stop} onKeyDown={stop}>
          <AsyncButton onAction={() => copyTo(p, action.drives ?? [])}>{action.label}</AsyncButton>
        </span>
      );
    case "choose-drive":
      return (
        <button className="btn primary" onClick={(e) => { e.stopPropagation(); onChooseDrive(); }}>
          {action.label}
        </button>
      );
    case "connect-drive":
      return (
        <button className="btn" disabled title="Plug in the drive named on the Notion card">
          {action.label}
        </button>
      );
    case "busy": {
      const pct = progress && progress.total > 0 ? Math.min(100, Math.round((progress.bytes / progress.total) * 100)) : null;
      return (
        <div className="flex w-[150px] flex-col gap-1">
          <div className="flex justify-between text-[12px] text-[var(--mut)]">
            <span>{action.label}</span>
            {pct != null && <span className="tnum">{pct}%</span>}
          </div>
          <div className="h-[5px] overflow-hidden rounded-full bg-[var(--well)]" role="progressbar" aria-label={action.label} aria-valuenow={pct ?? undefined}>
            <div className={`h-full rounded-full bg-[var(--acc)] ${pct == null ? "w-1/3 animate-pulse" : ""}`} style={pct != null ? { width: `${pct}%` } : undefined} />
          </div>
          {progress && progress.total > 0 && (
            <span className="tnum text-[11.5px] text-[var(--faint)]">{formatBytes(progress.bytes)} of {formatBytes(progress.total)}</span>
          )}
        </div>
      );
    }
    case "on-drive":
      return (
        <span className="inline-flex items-center gap-1.5 text-[12.5px] text-[var(--ok)]">
          <Check size={14} /> {action.label}
        </span>
      );
    case "client-missing":
      return <span className="text-right text-[12.5px] text-[var(--warn)]">{action.label}</span>;
    case "checking":
    case "no-link":
      return <span className="text-right text-[12.5px] text-[var(--faint)]">{action.label}</span>;
    default:
      return null;
  }
}
