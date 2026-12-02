import { Check, ExternalLink } from "lucide-react";
import { useProjects } from "../../store/projects";
import { classifyLink, type LinkKind } from "../../lib/projects/links";
import { projectStage, targetDrives, allSourcesDone, type LedgerEntry, type Stage } from "../../lib/projects/pipeline";
import type { NotionProject } from "../../lib/tauri/projects";
import { FeedbackButton } from "../ui/FeedbackButton";

export const KIND_LABEL: Record<LinkKind, string> = {
  dropbox: "Dropbox",
  drive: "Google Drive",
  wetransfer: "WeTransfer",
  mega: "MEGA",
  frameio: "Frame.io",
  filemail: "Filemail",
  other: "Link",
};

const STAGE_LABEL: Record<Stage, string> = {
  idle: "Not started",
  "cloud-pending": "Waiting for Dropbox",
  downloading: "Downloading",
  downloaded: "Downloaded",
  copying: "Copying to drive",
  "on-drive": "On drive",
  failed: "Needs attention",
};

export function formatSizeGb(gb: number | null): string | null {
  if (gb == null) return null;
  return gb >= 1000 ? `${(gb / 1000).toFixed(1)} TB` : `${Math.round(gb)} GB`;
}

function Chip({ children, tone }: { children: React.ReactNode; tone?: "ok" | "warn" | "err" }) {
  const color = tone === "ok" ? "var(--ok)" : tone === "warn" ? "var(--warn)" : tone === "err" ? "var(--err)" : undefined;
  return (
    <span className="chip" style={color ? { color } : undefined}>
      {children}
    </span>
  );
}

/** One Notion project: sources, target drives, statuses and the single next action. */
export function ProjectCard({ project: p, entry }: { project: NotionProject; entry: LedgerEntry | undefined }) {
  const sources = useProjects((s) => s.sources[p.id]) ?? [...p.rawLinks, ...p.briefLinks];
  const drives = useProjects((s) => s.drives);
  // Re-render when ledger/sources change; newSources() itself returns a fresh array so it can't be a selector.
  useProjects((s) => s.ledger[p.id]);
  const newUrls = useProjects.getState().newSources(p);
  const startSource = useProjects((s) => s.startSource);
  const addToDropbox = useProjects((s) => s.addToDropbox);
  const copyTo = useProjects((s) => s.copyTo);

  const stage = projectStage(entry);
  const targets = targetDrives(p.hardDrives, drives);
  const size = formatSizeGb(p.sizeGb);
  const manager = p.accountManagerNames[0] ?? "the account manager";

  // Sources still to fetch: ledger rows not done/queued, or (no ledger yet) every Notion link.
  const pending = entry
    ? entry.sources.filter((s) => s.status === "todo" || s.status === "failed").map((s) => s.url)
    : sources;
  const failed = entry?.sources.find((s) => s.status === "failed");
  const onlyDropbox = pending.length > 0 && pending.every((u) => classifyLink(u) === "dropbox");
  const driveNames = entry?.chosenDrives?.length ? entry.chosenDrives : Object.keys(entry?.drives ?? {});

  const startPending = async () => {
    for (const url of pending) {
      if (classifyLink(url) === "dropbox") await addToDropbox(p, url);
      else await startSource(p, url);
    }
  };

  const action = () => {
    if (sources.length === 0 && !entry) return <span className="text-[13px] text-[var(--warn)]">Download link is missing in Notion</span>;
    if (stage === "on-drive") {
      return (
        <span className="inline-flex items-center gap-1.5 text-[13px] text-[var(--ok)]">
          <Check size={14} /> On {driveNames.join(", ")}
        </span>
      );
    }
    if (stage === "downloading" || stage === "cloud-pending" || stage === "copying") {
      return (
        <div className="flex min-w-[140px] flex-col gap-1">
          <span className="text-[12px] text-[var(--mut)]">{STAGE_LABEL[stage]}…</span>
          <div className="h-1 overflow-hidden rounded-full bg-[var(--well)]" role="progressbar" aria-label={STAGE_LABEL[stage]}>
            <div className="h-full w-1/3 animate-pulse rounded-full bg-[var(--acc)]" />
          </div>
        </div>
      );
    }
    if (pending.length > 0) {
      return (
        <FeedbackButton onAction={startPending}>{onlyDropbox ? "Add to Dropbox" : "Download"}</FeedbackButton>
      );
    }
    if (entry && allSourcesDone(entry)) {
      if (targets.connected.length === 1) {
        const name = targets.connected[0].name;
        return <FeedbackButton onAction={() => copyTo(p, [name])}>{`Copy to ${name}`}</FeedbackButton>;
      }
      // Task 8 replaces this with the drive picker.
      return (
        <button className="btn" disabled title="Pick which connected drive to copy to">
          Choose drive
        </button>
      );
    }
    return null;
  };

  return (
    <div data-project={p.id} className="ui-panel flex flex-col gap-3 p-4">
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <h3 className="truncate text-[15px] font-medium text-[var(--ink)]">{p.name}</h3>
            <span className="truncate text-[13px] text-[var(--mut)]">· {p.client}</span>
            <a href={p.url} target="_blank" rel="noreferrer" aria-label="Open in Notion" className="icon-btn" data-tip="Open in Notion">
              <ExternalLink size={13} />
            </a>
          </div>
          <div className="mt-2 flex flex-wrap items-center gap-1.5">
            {sources.map((u) => (
              <Chip key={u}>{KIND_LABEL[classifyLink(u)]}</Chip>
            ))}
            {size && <span className="tnum text-[12px] text-[var(--mut)]">{size}</span>}
            {p.hardDrives.map((h) => {
              const on = targets.connected.some((d) => d.name.trim().toLowerCase() === h.trim().toLowerCase());
              return (
                <span key={h} className="inline-flex items-center gap-1.5 text-[12px] text-[var(--ink-soft)]">
                  <span className="h-1.5 w-1.5 rounded-full" style={{ background: on ? "var(--ok)" : "var(--faint)" }} aria-label={on ? "connected" : "not connected"} />
                  → {h}
                </span>
              );
            })}
          </div>
        </div>
        <div className="flex shrink-0 flex-col items-end gap-2">
          <div className="flex items-center gap-1.5">
            <Chip>{p.progress || "No status"}</Chip>
            <Chip tone={stage === "failed" ? "err" : stage === "on-drive" ? "ok" : undefined}>{STAGE_LABEL[stage]}</Chip>
          </div>
          {action()}
        </div>
      </div>
      {entry?.notionNote && <div className="text-[12.5px] text-[var(--mut)]">{entry.notionNote}</div>}
      {failed?.error && <div className="text-[12.5px] text-[var(--err)]">{failed.error}</div>}
      {newUrls.map((url) => (
        <div key={url} className="flex items-center justify-between gap-3 rounded-[var(--r-ctl)] bg-[var(--well)] px-3 py-2">
          <div className="min-w-0 text-[13px] text-[var(--ink)]">
            New files from {manager}
            <span className="ml-2 text-[12px] text-[var(--mut)]">{KIND_LABEL[classifyLink(url)]}</span>
          </div>
          <FeedbackButton variant="secondary" onAction={() => startSource(p, url)}>
            Download
          </FeedbackButton>
        </div>
      ))}
    </div>
  );
}
