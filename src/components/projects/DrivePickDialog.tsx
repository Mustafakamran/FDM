import { useMemo, useState } from "react";
import { HardDrive, Trash2 } from "lucide-react";
import { useProjects, allConfirmedMatches } from "../../store/projects";import { Dialog } from "../ui/Dialog";
import { FeedbackButton } from "../ui/FeedbackButton";
import { formatBytes } from "../../lib/format";
import { safeFolderName } from "../../lib/projects/match";
import { classifyDriveFolders, copyDecision, mergeKnownProjects, projectLabel, suggestDeletions, targetDrives, type CopyDecision, type OnDriveProject } from "../../lib/projects/pipeline";
import {
  compareProject, driveProjectFolders, localFolderSize,
  type DirCompare, type ExtDrive, type NotionProject,
} from "../../lib/tauri/projects";

/** `pageIds`: every card of the folder's couple group (film, teaser, reels…), all re-checked before deleting. */
interface Folder {
  path: string; name: string; bytes: number; pageId: string; pageIds: string[]; project: string;
  /** The couple (key + client): Notion is asked live for all of its cards right before deleting. */
  couple: { key: string; client: string };
}
/** `null` = nothing eligible frees enough space. */
type Suggestion = { folders: Folder[]; frees: number } | null;
interface Result {
  drive: ExtDrive;
  cmp: DirCompare;
  decision: CopyDecision;
  suggestion?: Suggestion;
}
type Phase = "pick" | "checking" | "report" | "confirm" | "deleting";

const normPath = (p: string) => p.replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
const runnable = (r: Result) => ["copy", "finish", "skip"].includes(r.decision.action);

/**
 * Folders already on `drive` that FDM may offer to delete to make room: only another Notion project
 * whose progress is "success" and whose folder name is a strong (unambiguous) or user-confirmed match.
 */
async function safeFolders(drive: ExtDrive, project: NotionProject, dst: string) {
  const st = useProjects.getState();
  // Without the full active list a folder of an active project could look like a lone Success match.
  const notReady = () => !useProjects.getState().projectsLoaded || useProjects.getState().loading;
  if (notReady()) throw new Error("Notion projects haven't finished loading. Try again in a moment.");
  // Delivered and hidden (Lost/Archived/...) projects are not in the active list: load them on demand, once per session.
  const [success, hidden] = await Promise.all([st.loadSuccessProjects(), st.loadHiddenProjects()]);
  if (notReady()) throw new Error("Notion projects were refreshed while checking. Try again.");
  // Ambiguity spans active + success + hidden + the project being copied; fresh active entries win over cached ones.
  const known = mergeKnownProjects(useProjects.getState().projects, success, hidden, project);
  const confirmed = allConfirmedMatches(useProjects.getState());
  const folders = (await driveProjectFolders(drive.path)).filter((f) => normPath(f.path) !== normPath(dst));
  return classifyDriveFolders(folders, known, confirmed, { excludeProjectId: project.id }).safe;
}

async function suggestFor(drive: ExtDrive, project: NotionProject, dst: string, shortfall: number): Promise<Suggestion> {
  const safe = await safeFolders(drive, project, dst);
  const onDrive: OnDriveProject[] = [];
  const byPath = new Map<string, Folder>();
  for (const it of safe) {
    let bytes: number;
    try {
      bytes = (await localFolderSize(it.folder.path)).bytes;
    } catch {
      continue;
    }
    onDrive.push({ pageId: it.folder.path, progress: it.project.progress, bytes, match: it.confirmed ? "partial" : "strong", confirmed: it.confirmed });
    byPath.set(it.folder.path, {
      path: it.folder.path, name: `${it.folder.client}/${it.folder.couple}`, bytes, pageId: it.project.id,
      pageIds: it.group.cards.map((c) => c.id),
      couple: { key: it.group.key, client: it.group.client },
      project: it.group.cards.length > 1 ? `${projectLabel(it.project)} + ${it.group.cards.length - 1} more` : projectLabel(it.project),
    });
  }
  const pick = suggestDeletions(shortfall, onDrive);
  if (!pick) return null;
  return { folders: pick.pageIds.map((id) => byPath.get(id)!), frees: pick.frees };
}

/** Pick which connected target drive(s) to copy a downloaded project to, with space and duplicate checks. */
export function DrivePickDialog({ project: p, onClose }: { project: NotionProject; onClose: () => void }) {
  const drives = useProjects((s) => s.drives);
  const entry = useProjects((s) => s.ledger[p.id]);
  const copyTo = useProjects((s) => s.copyTo);
  const targets = useMemo(() => targetDrives(p.hardDrives, drives).connected, [p.hardDrives, drives]);
  const [checked, setChecked] = useState<Set<string>>(() => (targets.length === 1 ? new Set([targets[0].name]) : new Set()));
  const [phase, setPhase] = useState<Phase>("pick");
  const [results, setResults] = useState<Result[]>([]);
  const [confirming, setConfirming] = useState<Result | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  const dstFor = (d: ExtDrive) =>
    `${d.path.replace(/[\\/]+$/, "")}/${safeFolderName(entry?.client ?? p.client)}/${safeFolderName(entry?.couple ?? p.name)}`;
  const busy = phase === "checking" || phase === "deleting";

  const toggle = (name: string) =>
    setChecked((prev) => {
      const next = new Set(prev);
      if (next.has(name)) next.delete(name);
      else next.add(name);
      return next;
    });

  const start = (names: string[]) => {
    void copyTo(p, names);
    onClose();
  };

  const check = async (): Promise<boolean> => {
    if (!entry) return false;
    setPhase("checking");
    setProblem(null);
    try {
      const out: Result[] = [];
      for (const drive of targets.filter((d) => checked.has(d.name))) {
        const dst = dstFor(drive);
        const cmp = await compareProject(entry.projectDir, dst);
        const decision = copyDecision(cmp, drive.free);
        const r: Result = { drive, cmp, decision };
        if (decision.action === "need-space") {
          // needBytes is already the shortfall (incl. the free-space margin).
          r.suggestion = await suggestFor(drive, p, dst, decision.needBytes);
        }
        out.push(r);
      }
      if (out.every((r) => r.decision.action === "copy" || r.decision.action === "finish")) {
        start(out.map((r) => r.drive.name));
        return true;
      }
      setResults(out);
      setPhase("report");
    } catch (err) {
      setProblem(err instanceof Error ? err.message : String(err));
      setPhase("pick");
    }
    return false;
  };

  /** Explicitly confirmed: permanently delete the suggested folders, then copy. */
  const deleteAndCopy = async () => {
    if (!confirming?.suggestion) return;
    const drive = useProjects.getState().drives.find((d) => normPath(d.path) === normPath(confirming.drive.path));
    if (!drive) {
      setProblem("That drive isn't connected any more.");
      setPhase("report");
      return;
    }
    setPhase("deleting");
    const stop = (msg: string) => {
      setProblem(`Stopped: ${msg}`);
      setConfirming(null);
      setPhase("report");
    };
    for (const f of confirming.suggestion.folders) {
      // The dialog may have been open a while: delete only what is still classified safe right now
      // (the store also re-reads the project's Notion status before deleting).
      let stillSafe: boolean;
      try {
        stillSafe = (await safeFolders(drive, p, dstFor(drive))).some((i) => normPath(i.folder.path) === normPath(f.path) && i.project.id === f.pageId);
      } catch (err) {
        return stop(err instanceof Error ? err.message : String(err));
      }
      if (!stillSafe) return stop(`${f.name} is no longer safe to delete (the project data changed). It was not deleted.`);
      const err = await useProjects.getState().deleteFromDrive(drive, f.path, f.pageIds, { silent: true, couple: f.couple });
      if (err) return stop(err);
    }
    const names = new Set(results.filter(runnable).map((r) => r.drive.name));
    names.add(confirming.drive.name);
    start([...names]);
  };

  const ready = results.filter(runnable);
  const onlySkips = ready.length > 0 && ready.every((r) => r.decision.action === "skip");

  let body: React.ReactNode;
  let footer: React.ReactNode;
  let title = `Copy ${p.name} to…`;
  let subtitle: React.ReactNode = `${p.client}. Pick the drive(s) to copy to.`;
  let tone: "default" | "danger" = "default";

  if (phase === "confirm" && confirming?.suggestion) {
    tone = "danger";
    title = `Delete from ${confirming.drive.name}?`;
    subtitle = undefined;
    body = (
      <div className="flex flex-col gap-3">
        <p className="font-medium text-[var(--ink)]">These folders will be permanently deleted from {confirming.drive.name}.</p>
        <p>This cannot be undone and they do not go to the Trash.</p>
        <ul className="flex flex-col gap-1.5">
          {confirming.suggestion.folders.map((f) => (
            <li key={f.path} className="flex items-center justify-between gap-3 rounded-[var(--r-ctl)] bg-[var(--well)] px-3 py-2">
              <span className="min-w-0 truncate text-[var(--ink)]">{f.name}<span className="ml-2 text-[12px] text-[var(--mut)]">{f.project}</span></span>
              <span className="tnum shrink-0 text-[12px] text-[var(--mut)]">{formatBytes(f.bytes)}</span>
            </li>
          ))}
        </ul>
        <p>Then {p.name} will be copied there.</p>
      </div>
    );
    footer = (
      <>
        <button className="btn" onClick={() => setPhase("report")}>Cancel</button>
        <button className="btn danger-solid" onClick={() => void deleteAndCopy()}>Permanently delete and copy</button>
      </>
    );
  } else if (phase === "report" || phase === "deleting") {
    body = (
      <div className="flex flex-col gap-3">
        {results.map((r) => (
          <div key={r.drive.name} className="flex flex-col gap-1.5 rounded-[var(--r-ctl)] bg-[var(--well)] px-3 py-2.5">
            <div className="font-medium text-[var(--ink)]">{r.drive.name}</div>
            {r.decision.action === "skip" && <div>Already on {r.drive.name}</div>}
            {r.decision.action === "finish" && <div>Partly copied already. The rest ({formatBytes(r.decision.needBytes)}) will be finished.</div>}
            {r.decision.action === "copy" && <div>Ready to copy.</div>}
            {r.decision.action === "conflict" && r.cmp.kind === "Different" && (
              <>
                <div className="text-[var(--err)]">Different files with the same names are already there. Nothing is overwritten.</div>
                <ul className="list-disc pl-5 text-[12.5px]">
                  {r.cmp.conflicts.slice(0, 8).map((c) => <li key={c}>{c}</li>)}
                  {r.cmp.conflicts.length > 8 && <li>and {r.cmp.conflicts.length - 8} more</li>}
                </ul>
              </>
            )}
            {r.decision.action === "need-space" && (
              <>
                <div className="text-[var(--warn)]">
                  Not enough space: {formatBytes(r.decision.needBytes)} more needed ({formatBytes(r.drive.free)} free).
                </div>
                {r.suggestion ? (
                  <>
                    <div>Success projects that would free enough room:</div>
                    <ul className="flex flex-col gap-1">
                      {r.suggestion.folders.map((f) => (
                        <li key={f.path} className="flex items-center justify-between gap-3 text-[12.5px]">
                          <span className="min-w-0 truncate">{f.name} · {f.project}</span>
                          <span className="tnum shrink-0 text-[var(--mut)]">{formatBytes(f.bytes)}</span>
                        </li>
                      ))}
                    </ul>
                    <div>
                      <button className="btn" disabled={busy} onClick={() => { setConfirming(r); setPhase("confirm"); }}>
                        <Trash2 size={14} /> Delete these and copy
                      </button>
                    </div>
                  </>
                ) : (
                  <div>Not enough space even after deleting Success projects.</div>
                )}
              </>
            )}
          </div>
        ))}
        {problem && <div className="text-[var(--err)]">{problem}</div>}
      </div>
    );
    footer = (
      <>
        <button className="btn" onClick={onClose} disabled={busy}>Stop</button>
        {ready.length > 0 && (
          <FeedbackButton onAction={() => start(ready.map((r) => r.drive.name))} disabled={busy}>
            {onlySkips ? "Done" : "Copy"}
          </FeedbackButton>
        )}
      </>
    );
  } else {
    body =
      targets.length === 0 ? (
        <div>None of this project&apos;s drives ({p.hardDrives.join(", ") || "none set in Notion"}) are connected.</div>
      ) : (
        <div className="flex flex-col gap-2">
          {targets.map((d) => (
            <label key={d.name} className="flex cursor-pointer items-center gap-3 rounded-[var(--r-ctl)] bg-[var(--well)] px-3 py-2.5">
              <input type="checkbox" aria-label={d.name} checked={checked.has(d.name)} onChange={() => toggle(d.name)} disabled={busy} />
              <span className="min-w-0 flex-1 truncate font-medium text-[var(--ink)]">{d.name}</span>
              <span className="tnum shrink-0 text-[12px] text-[var(--mut)]">{formatBytes(d.free)} free of {formatBytes(d.total)}</span>
            </label>
          ))}
          {targets.length > 1 && <div className="text-[12px] text-[var(--mut)]">Several drives share this name pattern. Check the exact one(s) to copy to.</div>}
          {problem && <div className="text-[var(--err)]">{problem}</div>}
        </div>
      );
    footer = (
      <>
        <button className="btn" onClick={onClose} disabled={busy}>Cancel</button>
        <FeedbackButton onAction={check} disabled={checked.size === 0 || busy}>Copy</FeedbackButton>
      </>
    );
  }

  return (
    <Dialog
      onClose={onClose}
      title={title}
      subtitle={subtitle}
      icon={tone === "danger" ? <Trash2 size={18} /> : <HardDrive size={18} />}
      tone={tone}
      width={520}
      busy={busy}
      footer={footer}
    >
      {body}
    </Dialog>
  );
}
