import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { HardDrive, Trash2 } from "lucide-react";
import { useProjects, allConfirmedMatches } from "../../store/projects";
import { Dialog } from "../ui/Dialog";
import { EmptyState } from "../ui";
import { formatBytes } from "../../lib/format";
import { classifyDriveFolders, mergeKnownProjects, projectLabel, type ClassifiedFolder } from "../../lib/projects/pipeline";
import { driveProjectFolders, localFolderSize, type DriveProjectFolder, type ExtDrive, type NotionProject } from "../../lib/tauri/projects";

const SIZE_CONCURRENCY = 3;
const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

function Section({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  return (
    <section aria-label={title} className="flex flex-col gap-1.5">
      <h3 className="text-[12px] font-semibold uppercase tracking-[0.04em] text-[var(--mut)]">{title}</h3>
      {hint && <p className="text-[12px] text-[var(--mut)]">{hint}</p>}
      <ul className="flex flex-col gap-1.5">{children}</ul>
    </section>
  );
}

function Row({ folder, sub, size, children }: { folder: DriveProjectFolder; sub?: string; size?: ReactNode; children?: ReactNode }) {
  return (
    <li className="flex items-center gap-3 rounded-[var(--r-ctl)] bg-[var(--well)] px-3 py-2">
      <div className="min-w-0 flex-1">
        <div className="truncate text-[13px] font-medium text-[var(--ink)]">{folder.client}/{folder.couple}</div>
        {sub && <div className="truncate text-[12px] text-[var(--mut)]">{sub}</div>}
      </div>
      {size !== undefined && <span className="tnum shrink-0 text-[12px] text-[var(--mut)]">{size}</span>}
      {children}
    </li>
  );
}

interface Pending { drive: ExtDrive; item: ClassifiedFolder; bytes: number | null }

function DriveCard({ drive, known, confirmed }: { drive: ExtDrive; known: NotionProject[]; confirmed: Record<string, string> }) {
  const confirmMatch = useProjects((s) => s.confirmMatch);
  const deleteFromDrive = useProjects((s) => s.deleteFromDrive);
  const unconfirmMatch = useProjects((s) => s.unconfirmMatch);
  const [folders, setFolders] = useState<DriveProjectFolder[] | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [sizes, setSizes] = useState<Record<string, number | "err">>({});
  const [pending, setPending] = useState<Pending | null>(null);
  const [deleting, setDeleting] = useState(false);
  const requested = useRef(new Set<string>());

  const load = useCallback(async () => {
    try {
      setFolders(await driveProjectFolders(drive.path));
      setProblem(null);
    } catch (e) {
      setProblem(errText(e));
      setFolders([]);
    }
  }, [drive.path]);
  useEffect(() => { void load(); }, [load]);

  const cls = useMemo(() => classifyDriveFolders(folders ?? [], known, confirmed), [folders, known, confirmed]);

  // Sizes only for folders that can be acted on, a few at a time. Keyed on the joined paths so unrelated
  // re-classifications (ledger changes) neither cancel nor repeat work; results survive in `sizes`.
  const clsRef = useRef(cls);
  clsRef.current = cls;
  const mounted = useRef(true);
  // Set true in the body too: StrictMode runs the cleanup once in dev and would otherwise leave it false.
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  const wantedKey = [...cls.safe, ...cls.confirm].map((i) => i.folder.path).join("\n");
  useEffect(() => {
    const queue = (wantedKey ? wantedKey.split("\n") : []).filter((p) => !requested.current.has(p));
    queue.forEach((p) => requested.current.add(p));
    const worker = async () => {
      for (let p = queue.shift(); p !== undefined; p = queue.shift()) {
        let v: number | "err";
        try {
          v = (await localFolderSize(p)).bytes;
        } catch {
          v = "err";
        }
        if (mounted.current) setSizes((s) => ({ ...s, [p]: v }));
        else requested.current.delete(p);
      }
    };
    for (let i = 0; i < Math.min(SIZE_CONCURRENCY, queue.length); i++) void worker();
  }, [wantedKey]);

  const sizeText = (path: string) => {
    const v = sizes[path];
    return v === undefined ? "…" : v === "err" ? "?" : formatBytes(v);
  };

  const used = Math.max(0, drive.total - drive.free);
  const pct = drive.total > 0 ? Math.min(100, Math.round((used / drive.total) * 100)) : 0;

  const doDelete = async () => {
    if (!pending) return;
    const path = pending.item.folder.path;
    // The dialog may have been open a while: delete only what is still classified safe right now.
    if (!clsRef.current.safe.some((i) => i.folder.path === path)) {
      setPending(null);
      setProblem("That folder is no longer safe to delete (the project data changed). Nothing was deleted.");
      return;
    }
    setDeleting(true);
    const err = await deleteFromDrive(drive, path, pending.item.group.cards.map((p) => p.id), { silent: true });
    requested.current.delete(path);
    if (!err) unconfirmMatch(path);
    await load();
    setDeleting(false);
    setPending(null);
    setProblem(err);
  };

  const hasAny = cls.safe.length + cls.confirm.length + cls.unknown.length + cls.other.length > 0;

  return (
    <div className="flex flex-col gap-3 rounded-[var(--r-card,12px)] bg-[var(--card,var(--well))] p-4 shadow-[inset_0_0_0_1px_var(--edge-strong)]">
      <div className="flex items-center gap-3">
        <HardDrive size={18} className="shrink-0 text-[var(--mut)]" />
        <div className="min-w-0 flex-1">
          <div className="truncate text-[14px] font-semibold text-[var(--ink)]">{drive.name}</div>
          <div className="tnum text-[12px] text-[var(--mut)]">{formatBytes(drive.free)} free of {formatBytes(drive.total)}</div>
        </div>
      </div>
      <div
        role="progressbar"
        aria-label={`${drive.name} used`}
        aria-valuenow={pct}
        aria-valuemin={0}
        aria-valuemax={100}
        className="h-2 overflow-hidden rounded-full bg-[var(--well)] shadow-[inset_0_0_0_1px_var(--edge-strong)]"
      >
        <div className="h-full rounded-full bg-[var(--acc)]" style={{ width: `${pct}%` }} />
      </div>

      {problem && <div className="text-[12.5px] text-[var(--err)]">{problem}</div>}
      {folders === null && <div className="text-[12.5px] text-[var(--mut)]">Reading folders…</div>}
      {folders !== null && !hasAny && !problem && <div className="text-[12.5px] text-[var(--mut)]">No project folders on this drive.</div>}

      {cls.safe.length > 0 && (
        <Section title="Safe to delete" hint="Success projects with a confirmed or unambiguous name match.">
          {cls.safe.map((i) => (
            <Row key={i.folder.path} folder={i.folder} sub={projectLabel(i.project)} size={sizeText(i.folder.path)}>
              <button
                className="btn danger"
                onClick={() => setPending({ drive, item: i, bytes: typeof sizes[i.folder.path] === "number" ? (sizes[i.folder.path] as number) : null })}
              >
                <Trash2 size={14} /> Delete
              </button>
            </Row>
          ))}
        </Section>
      )}
      {cls.confirm.length > 0 && (
        <Section title="Confirm match" hint="The name only partly matches a Success project, or it isn't in that project's client folder. Confirm it to allow deleting.">
          {cls.confirm.map((i) => (
            <Row key={i.folder.path} folder={i.folder} size={sizeText(i.folder.path)}>
              <button className="btn" onClick={() => confirmMatch(i.folder.path, i.project.id)}>Is this {projectLabel(i.project)}?</button>
            </Row>
          ))}
        </Section>
      )}
      {cls.other.length > 0 && (
        <Section title="Other projects" hint="Not Success yet. These are never offered for deletion.">
          {cls.other.map((i) => <Row key={i.folder.path} folder={i.folder} sub={`${i.project.name} · ${i.project.progress}`} />)}
        </Section>
      )}
      {cls.unknown.length > 0 && (
        <Section title="Unknown" hint="No matching Notion project.">
          {cls.unknown.map((i) => <Row key={i.folder.path} folder={i.folder} />)}
        </Section>
      )}

      {pending && (
        <Dialog
          onClose={() => setPending(null)}
          title={`Delete from ${pending.drive.name}?`}
          icon={<Trash2 size={18} />}
          tone="danger"
          width={480}
          busy={deleting}
          footer={
            <>
              <button className="btn" onClick={() => setPending(null)} disabled={deleting}>Cancel</button>
              <button className="btn danger-solid" onClick={() => void doDelete()} disabled={deleting}>Permanently delete</button>
            </>
          }
        >
          <div className="flex flex-col gap-3">
            <p className="font-medium text-[var(--ink)]">
              {pending.item.folder.client}/{pending.item.folder.couple} will be permanently deleted from {pending.drive.name}.
            </p>
            <div className="flex items-center justify-between gap-3 rounded-[var(--r-ctl)] bg-[var(--well)] px-3 py-2">
              <span className="min-w-0 truncate text-[var(--ink)]">{projectLabel(pending.item.project)}</span>
              <span className="tnum shrink-0 text-[12px] text-[var(--mut)]">{pending.bytes === null ? "size unknown" : formatBytes(pending.bytes)}</span>
            </div>
            <p>This cannot be undone and the folder does not go to the Trash.</p>
          </div>
        </Dialog>
      )}
    </div>
  );
}

/** Connected external drives: usage, project folders matched to Notion, and Success-only delete. */
export function DrivesPanel() {
  const drives = useProjects((s) => s.drives);
  const projects = useProjects((s) => s.projects);
  const successProjects = useProjects((s) => s.successProjects);
  const hiddenProjects = useProjects((s) => s.hiddenProjects);
  const ledger = useProjects((s) => s.ledger);
  const confirmedMap = useProjects((s) => s.confirmedMatches);
  const projectsLoaded = useProjects((s) => s.projectsLoaded);
  const loading = useProjects((s) => s.loading);
  const storeError = useProjects((s) => s.error);
  const [loadError, setLoadError] = useState<string | null>(null);

  // Success and hidden (Lost/Archived/...) projects aren't in the active list; the ambiguity guard needs both.
  // Re-runs whenever either cache is cleared (a Refresh), so the panel never sticks on "Reading...".
  const needSuccess = successProjects === null;
  const needHidden = hiddenProjects === null;
  useEffect(() => {
    if (!needSuccess && !needHidden) return;
    setLoadError(null);
    const st = useProjects.getState();
    Promise.all([st.loadSuccessProjects(), st.loadHiddenProjects()]).catch((e) => setLoadError(errText(e)));
  }, [needSuccess, needHidden]);

  const known = useMemo(
    () => mergeKnownProjects(projects, successProjects ?? [], hiddenProjects ?? [], undefined),
    [projects, successProjects, hiddenProjects],
  );
  const confirmed = useMemo(() => allConfirmedMatches({ ledger, confirmedMatches: confirmedMap }), [ledger, confirmedMap]);
  // Never classify before active + success + hidden have all loaded: a missing list can make a folder look safe.
  const ready = projectsLoaded && !loading && successProjects !== null && hiddenProjects !== null;
  const failure = loadError ?? (!projectsLoaded && !loading ? storeError : null);

  if (drives.length === 0) {
    return <EmptyState icon={<HardDrive size={20} />} title="No external drive connected" body="Plug in a drive to see its project folders and what is safe to delete." />;
  }
  return (
    <div className="flex flex-col gap-3">
      {!ready && failure && <div className="text-[13px] text-[var(--err)]">Couldn&apos;t read Notion projects: {failure}</div>}
      {!ready && !failure && <div className="text-[12.5px] text-[var(--mut)]">Reading Notion projects…</div>}
      {ready && drives.map((d) => <DriveCard key={d.path} drive={d} known={known} confirmed={confirmed} />)}
    </div>
  );
}
