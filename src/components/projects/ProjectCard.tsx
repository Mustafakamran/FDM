import { useMemo, useState } from "react";
import { Check, ExternalLink, Trash2 } from "lucide-react";
import { useProjects } from "../../store/projects";
import { classifyLink, type LinkKind } from "../../lib/projects/links";
import {
  projectStage, targetDrives, allSourcesDone, canRemoveLocal, newSourceUrls, topUpDrives, type LedgerEntry, type Stage,
} from "../../lib/projects/pipeline";
import type { NotionProject } from "../../lib/tauri/projects";
import { FeedbackButton } from "../ui/FeedbackButton";
import { formatBytes } from "../../lib/format";
import { DrivePickDialog } from "./DrivePickDialog";
import { Dialog } from "../ui/Dialog";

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
  const storedSources = useProjects((s) => s.sources[p.id]);
  const sources = useMemo(() => storedSources ?? [...p.rawLinks, ...p.briefLinks], [storedSources, p.rawLinks, p.briefLinks]);
  const drives = useProjects((s) => s.drives);
  const progress = useProjects((s) => s.copyProgress[p.id]);
  const newUrls = useMemo(() => newSourceUrls(storedSources, entry), [storedSources, entry]);
  const [picking, setPicking] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [removeBusy, setRemoveBusy] = useState(false);
  const startSource = useProjects((s) => s.startSource);
  const addToDropbox = useProjects((s) => s.addToDropbox);
  const copyTo = useProjects((s) => s.copyTo);
  const dropDrive = useProjects((s) => s.dropDrive);
  const removeLocal = useProjects((s) => s.removeLocal);

  const stage = projectStage(entry);
  const targets = targetDrives(p.hardDrives, drives);
  const size = formatSizeGb(p.sizeGb);
  const manager = p.accountManagerNames[0] ?? "the account manager";

  // Sources still to fetch: ledger rows not done/queued, or (no ledger yet) every Notion link.
  const pending = entry
    ? entry.sources.filter((s) => s.status === "todo" || s.status === "failed").map((s) => s.url)
    : sources;
  const failed = entry?.sources.find((s) => s.status === "failed");
  const driveErrors = Object.entries(entry?.drives ?? {}).filter(([, d]) => d.status === "failed" && d.error);
  const onlyDropbox = pending.length > 0 && pending.every((u) => classifyLink(u) === "dropbox");
  const driveNames = entry?.chosenDrives?.length ? entry.chosenDrives : Object.keys(entry?.drives ?? {});
  const clientMissing = !p.client.trim();
  // Sources that finished after the chosen drives verified: copy them to the same drives.
  const topUp = entry ? topUpDrives(entry) : [];
  const chosen = entry?.chosenDrives ?? [];
  const chosenConnected = chosen.every((n) => drives.some((d) => d.name.trim().toLowerCase() === n.trim().toLowerCase()));
  const showRemoveLocal = !!entry && canRemoveLocal(entry) && allSourcesDone(entry) && !entry.localRemoved;
  const verifiedOn = chosen.filter((n) => entry?.drives[n]?.status === "verified");

  const confirmRemove = async () => {
    setRemoveBusy(true);
    try {
      await removeLocal(p);
    } finally {
      setRemoveBusy(false);
      setRemoving(false);
    }
  };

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
        <div className="flex flex-col items-end gap-1.5">
          <span className="inline-flex items-center gap-1.5 text-[13px] text-[var(--ok)]">
            <Check size={14} /> On {driveNames.join(", ")}
          </span>
          {showRemoveLocal && (
            <button className="btn danger" onClick={() => setRemoving(true)}>
              <Trash2 size={14} /> Remove local copy
            </button>
          )}
        </div>
      );
    }
    if (stage === "copying" && progress && progress.total > 0) {
      const pct = Math.min(100, Math.round((progress.bytes / progress.total) * 100));
      return (
        <div className="flex min-w-[160px] flex-col gap-1">
          <span className="tnum text-[12px] text-[var(--mut)]">
            Copying to drive… {formatBytes(progress.bytes)} / {formatBytes(progress.total)}
          </span>
          <div
            className="h-1 overflow-hidden rounded-full bg-[var(--well)]"
            role="progressbar" aria-label="Copying to drive" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct}
          >
            <div className="h-full rounded-full bg-[var(--acc)]" style={{ width: `${pct}%` }} />
          </div>
        </div>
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
    // A blank client would put footage under "Untitled": nothing starts until Notion has it.
    if (clientMissing) {
      return <span className="text-[13px] text-[var(--warn)]">Client is missing in Notion (or couldn&apos;t be read) — Refresh</span>;
    }
    if (pending.length > 0) {
      return (
        <FeedbackButton onAction={startPending}>{onlyDropbox ? "Add to Dropbox" : "Download"}</FeedbackButton>
      );
    }
    if (entry && allSourcesDone(entry)) {
      if (topUp.length > 0) {
        return chosenConnected ? (
          <FeedbackButton onAction={() => copyTo(p, chosen)}>{`Copy new files to ${chosen.join(", ")}`}</FeedbackButton>
        ) : (
          <button className="btn" disabled title={`Connect ${chosen.join(" and ")} to copy the new files`}>
            Connect {chosen.join(", ")}
          </button>
        );
      }
      if (entry.needsDriveChoice && targets.connected.length > 0) {
        return <button className="btn primary" onClick={() => setPicking(true)}>Choose drive / review</button>;
      }
      if (targets.connected.length === 1) {
        const name = targets.connected[0].name;
        return <FeedbackButton onAction={() => copyTo(p, [name])}>{`Copy to ${name}`}</FeedbackButton>;
      }
      if (targets.connected.length > 1) {
        return <button className="btn primary" onClick={() => setPicking(true)}>Choose drive</button>;
      }
      return (
        <button className="btn" disabled title={`Connect ${p.hardDrives.join(" or ") || "a target drive"} to copy`}>
          No drive connected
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
      {driveErrors.map(([name, d]) => (
        <div key={name} className="flex items-center justify-between gap-3 text-[12.5px] text-[var(--err)]">
          <span className="min-w-0">{name}: {d.error}</span>
          {chosen.includes(name) && (
            <button className="btn shrink-0" onClick={() => dropDrive(p, name)}>Don&apos;t copy to {name}</button>
          )}
        </div>
      ))}
      {removing && entry && (
        <Dialog
          onClose={() => setRemoving(false)}
          title="Remove the local copy?"
          icon={<Trash2 size={18} />}
          tone="danger"
          width={480}
          busy={removeBusy}
          footer={
            <>
              <button className="btn" onClick={() => setRemoving(false)} disabled={removeBusy}>Cancel</button>
              <button className="btn danger-solid" onClick={() => void confirmRemove()} disabled={removeBusy}>Permanently delete local copy</button>
            </>
          }
        >
          <div className="flex flex-col gap-3">
            <p className="font-medium text-[var(--ink)]">
              The local staging copy of {p.name} ({p.client}) will be permanently deleted from this computer.
            </p>
            <p className="break-all text-[12.5px] text-[var(--mut)]">{entry.projectDir}</p>
            <div>A verified copy stays on:</div>
            <ul className="flex flex-col gap-1">
              {verifiedOn.map((n) => (
                <li key={n} className="flex items-center gap-2 rounded-[var(--r-ctl)] bg-[var(--well)] px-3 py-2 text-[var(--ink)]">
                  <Check size={14} className="text-[var(--ok)]" /> {n}
                </li>
              ))}
            </ul>
            <p>This cannot be undone and it does not go to the Trash.</p>
          </div>
        </Dialog>
      )}
      {picking && <DrivePickDialog project={p} onClose={() => setPicking(false)} />}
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
