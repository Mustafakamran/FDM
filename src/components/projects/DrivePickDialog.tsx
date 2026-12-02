import { useMemo, useState } from "react";
import { HardDrive, Trash2 } from "lucide-react";
import { useProjects } from "../../store/projects";
import { Dialog } from "../ui/Dialog";
import { FeedbackButton } from "../ui/FeedbackButton";
import { formatBytes } from "../../lib/format";
import { matchStrength, safeFolderName } from "../../lib/projects/match";
import { copyDecision, suggestDeletions, targetDrives, type CopyDecision, type OnDriveProject } from "../../lib/projects/pipeline";
import {
  compareProject, driveProjectFolders, localFolderSize,
  type DirCompare, type ExtDrive, type NotionProject,
} from "../../lib/tauri/projects";

interface Folder { path: string; name: string; bytes: number }
/** `null` = nothing eligible frees enough space. */
type Suggestion = { folders: Folder[]; frees: number } | null;
interface Result {
  drive: ExtDrive;
  cmp: DirCompare;
  decision: CopyDecision;
  suggestion?: Suggestion;
}
type Phase = "pick" | "checking" | "report" | "confirm" | "deleting";

const norm = (s: string) => s.trim().toLowerCase();
const normPath = (p: string) => p.replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
const runnable = (r: Result) => ["copy", "finish", "skip"].includes(r.decision.action);

/**
 * Folders already on `drive` that FDM may offer to delete to make room: only another Notion project
 * whose progress is "success" and whose folder name is a strong (unambiguous) or user-confirmed match.
 */
async function suggestFor(drive: ExtDrive, project: NotionProject, dst: string, shortfall: number): Promise<Suggestion> {
  const { projects, ledger, loadSuccessProjects } = useProjects.getState();
  // Delivered projects are not in the (active-only) list: load them on demand, once per session.
  const success = await loadSuccessProjects();
  const owners = success.filter((x) => x.id !== project.id);
  // Ambiguity spans active + success + the project being copied.
  const everyone = [...new Map([...projects, ...success, project].map((x) => [x.id, x])).values()];
  const folders = await driveProjectFolders(drive.path);
  const onDrive: OnDriveProject[] = [];
  const byPath = new Map<string, Folder>();
  for (const f of folders) {
    if (normPath(f.path) === normPath(dst)) continue;
    const confirmedBy = owners.find((x) => Object.values(ledger).some((e) => e.confirmedMatches?.[f.path] === x.id));
    // Ambiguity is judged over every known project, the one being copied included: a folder that also
    // strongly matches the current project may hold its own data, so it is never offered for deletion
    // unless the user explicitly confirmed it belongs to another project.
    const strong = everyone.filter((x) => matchStrength(x.name, f.couple) === "strong");
    // Ambiguous names (two projects match strongly) are never auto-trusted.
    const owner = confirmedBy ?? (strong.length === 1 && strong[0].id !== project.id ? strong[0] : undefined);
    if (!owner) continue;
    const eligible = norm(owner.progress) === "success";
    let bytes = 0;
    if (eligible) {
      try {
        bytes = (await localFolderSize(f.path)).bytes;
      } catch {
        continue;
      }
    }
    onDrive.push({ pageId: f.path, progress: owner.progress, bytes, match: confirmedBy ? "partial" : "strong", confirmed: !!confirmedBy });
    byPath.set(f.path, { path: f.path, name: `${f.client}/${f.couple}`, bytes });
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
          r.suggestion = await suggestFor(drive, p, dst, Math.max(0, decision.needBytes - drive.free));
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
    useProjects.setState({ error: null });
    for (const f of confirming.suggestion.folders) {
      await useProjects.getState().deleteFromDrive(drive, f.path);
      const err = useProjects.getState().error;
      if (err) {
        setProblem(`Stopped: ${err}`);
        setConfirming(null);
        setPhase("report");
        return;
      }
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
              <span className="min-w-0 truncate text-[var(--ink)]">{f.name}</span>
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
                  Not enough space: {formatBytes(r.decision.needBytes)} needed, {formatBytes(r.drive.free)} free.
                </div>
                {r.suggestion ? (
                  <>
                    <div>Success projects that would free enough room:</div>
                    <ul className="flex flex-col gap-1">
                      {r.suggestion.folders.map((f) => (
                        <li key={f.path} className="flex items-center justify-between gap-3 text-[12.5px]">
                          <span className="min-w-0 truncate">{f.name}</span>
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
