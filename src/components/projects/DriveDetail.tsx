import { useEffect, useMemo, useRef, useState } from "react";
import { FolderOpen, Trash2 } from "lucide-react";
import { useProjects } from "../../store/projects";
import { Dialog } from "../ui/Dialog";
import { formatBytes } from "../../lib/format";
import { classifyDriveFolders, projectLabel, type ClassifiedFolder } from "../../lib/projects/pipeline";
import { localFolderSize, type ExtDrive, type NotionProject } from "../../lib/tauri/projects";
import { revealPath } from "../../lib/tauri/commands";
import { displayDriveName } from "../../lib/projects/couples";
import { DriveContents } from "./DriveContents";

const SIZE_CONCURRENCY = 3;
const KEEP_SHOWN = 6;

/** Capacity, what can be freed, and the drive's contents, for one connected drive. */
export function DriveDetail({
  drive, known, confirmed, focus,
}: {
  drive: ExtDrive;
  known: NotionProject[];
  confirmed: Record<string, string>;
  focus?: string;
}) {
  const folders = useProjects((s) => s.scans[drive.path]);
  const rescanDrives = useProjects((s) => s.rescanDrives);
  const refreshDrives = useProjects((s) => s.refreshDrives);
  const confirmMatch = useProjects((s) => s.confirmMatch);
  const deleteFromDrive = useProjects((s) => s.deleteFromDrive);
  const unconfirmMatch = useProjects((s) => s.unconfirmMatch);
  const [view, setView] = useState<"free" | "contents">("free");
  const [problem, setProblem] = useState<string | null>(null);
  const [sizes, setSizes] = useState<Record<string, number | "err">>({});
  const [unchecked, setUnchecked] = useState<Set<string>>(new Set());
  const [confirming, setConfirming] = useState<ClassifiedFolder[] | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [showAllKeep, setShowAllKeep] = useState(false);
  const requested = useRef(new Set<string>());

  useEffect(() => {
    if (!folders) void rescanDrives();
  }, [folders, rescanDrives]);

  const cls = useMemo(() => classifyDriveFolders(folders ?? [], known, confirmed), [folders, known, confirmed]);
  const clsRef = useRef(cls);
  clsRef.current = cls;

  // Sizes only for folders that can be acted on, a few at a time. Keyed on the joined paths so unrelated
  // re-classifications (ledger changes) neither cancel nor repeat work; results survive in `sizes`.
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true; // StrictMode runs the cleanup once in dev: set true in the body too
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

  // Deep link from the Projects page: highlight and scroll to one folder.
  useEffect(() => {
    if (!focus) return;
    const el = document.querySelector(`[data-folder="${CSS.escape(focus)}"]`);
    el?.scrollIntoView({ block: "center", behavior: "smooth" });
  }, [focus, folders]);

  const bytes = (path: string) => (typeof sizes[path] === "number" ? (sizes[path] as number) : 0);
  const sizeText = (path: string) => {
    const v = sizes[path];
    return v === undefined ? "…" : v === "err" ? "?" : formatBytes(v);
  };
  const selected = cls.safe.filter((i) => !unchecked.has(i.folder.path));
  const safeBytes = cls.safe.reduce((a, i) => a + bytes(i.folder.path), 0);
  const checkBytes = cls.confirm.reduce((a, i) => a + bytes(i.folder.path), 0);
  const selectedBytes = selected.reduce((a, i) => a + bytes(i.folder.path), 0);
  const used = Math.max(0, drive.total - drive.free);
  const pct = (b: number) => (drive.total > 0 ? Math.min(100, (b / drive.total) * 100) : 0);
  const restBytes = Math.max(0, used - safeBytes - checkBytes);

  const toggle = (path: string) =>
    setUnchecked((s) => {
      const n = new Set(s);
      if (n.has(path)) n.delete(path);
      else n.add(path);
      return n;
    });

  const doDelete = async () => {
    if (!confirming) return;
    setDeleting(true);
    let err: string | null = null;
    for (const item of confirming) {
      const path = item.folder.path;
      // The dialog may have been open a while: delete only what is still classified safe right now.
      if (!clsRef.current.safe.some((i) => i.folder.path === path)) {
        err = `${item.folder.client}/${item.folder.couple} is no longer safe to delete (the project data changed). It was not deleted.`;
        break;
      }
      err = await deleteFromDrive(drive, path, item.group.cards.map((p) => p.id), {
        silent: true,
        couple: { key: item.group.key, client: item.group.client },
      });
      if (err) break;
      requested.current.delete(path);
      unconfirmMatch(path);
    }
    await rescanDrives();
    await refreshDrives({ quiet: true });
    setDeleting(false);
    setConfirming(null);
    setProblem(err);
  };

  const byClient = groupByClient(cls.safe);
  const keep = [
    ...cls.other.map((i) => ({ path: i.folder.path, title: `${i.folder.client}/${i.folder.couple}`, note: keepNote(i) })),
    ...cls.unknown.map((i) => ({ path: i.folder.path, title: `${i.folder.client}/${i.folder.couple}`, note: "No Notion card matches" })),
  ];

  return (
    <div className="flex min-w-0 flex-col gap-5">
      <section className="proj-panel flex flex-col gap-3" aria-label={`${drive.name} usage`}>
        <div className="flex items-end justify-between gap-4">
          <div className="min-w-0">
            <h2 className="truncate text-[21px] font-semibold tracking-[-0.02em] text-[var(--ink)]" title={drive.name}>{displayDriveName(drive.name)}</h2>
            <p className="tnum text-[13px] text-[var(--mut)]">{formatBytes(drive.free)} free of {formatBytes(drive.total)}</p>
          </div>
          {cls.safe.length > 0 && (
            <div className="text-right">
              <div className="tnum text-[20px] font-semibold text-[var(--ok)]">{formatBytes(safeBytes)}</div>
              <div className="text-[12px] text-[var(--faint)]">can be freed</div>
            </div>
          )}
        </div>
        <div
          className="flex h-[30px] gap-[2px] overflow-hidden rounded-[9px] bg-[var(--well)]"
          role="progressbar" aria-label={`${drive.name} used`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(pct(used))}
        >
          <div style={{ width: `${pct(restBytes)}%`, background: "color-mix(in srgb, var(--ink) 30%, var(--well))" }} title={`Everything else ${formatBytes(restBytes)}`} />
          {safeBytes > 0 && <div style={{ width: `${pct(safeBytes)}%`, background: "var(--ok)" }} title={`Safe to delete ${formatBytes(safeBytes)}`} />}
          {checkBytes > 0 && <div style={{ width: `${pct(checkBytes)}%`, background: "var(--warn)" }} title={`Needs your check ${formatBytes(checkBytes)}`} />}
        </div>
        <ul className="flex flex-wrap gap-x-5 gap-y-1 text-[12.5px] text-[var(--mut)]">
          <Legend color="color-mix(in srgb, var(--ink) 30%, var(--well))" label="Everything else" value={formatBytes(restBytes)} />
          <Legend color="var(--ok)" label="Success, safe to delete" value={formatBytes(safeBytes)} />
          <Legend color="var(--warn)" label="Needs your check" value={formatBytes(checkBytes)} />
          <Legend color="var(--well)" ring label="Free" value={formatBytes(drive.free)} />
        </ul>
      </section>

      <div className="seg self-start" role="tablist" aria-label="Drive view">
        <button role="tab" aria-selected={view === "free"} className={view === "free" ? "on" : ""} onClick={() => setView("free")}>Free up space</button>
        <button role="tab" aria-selected={view === "contents"} className={view === "contents" ? "on" : ""} onClick={() => setView("contents")}>On this drive</button>
      </div>

      {problem && <div className="text-[12.5px] text-[var(--err)]">{problem}</div>}
      {!folders && <div className="text-[12.5px] text-[var(--mut)]">Reading {drive.name}…</div>}

      {view === "contents" ? (
        <DriveContents drive={drive} known={known} focus={focus} />
      ) : folders && (
        <>
          {cls.safe.length > 0 && (
            <Group title="Safe to delete" hint="Every card of the couple is Success in Notion, and the folder sits under that client.">
              <div className="proj-list">
                {byClient.map(([client, items]) => (
                  <div key={client}>
                    <div className="px-4 pb-1 pt-3 text-[12px] font-medium text-[var(--mut)]">{client}</div>
                    <ul>
                      {items.map((i) => (
                        <li key={i.folder.path} data-folder={i.folder.path} className={`drive-row ${focus === i.folder.path ? "is-focus" : ""}`}>
                          <input
                            type="checkbox"
                            className="drive-check"
                            checked={!unchecked.has(i.folder.path)}
                            onChange={() => toggle(i.folder.path)}
                            aria-label={`Select ${i.folder.couple}`}
                          />
                          <FolderTitle item={i} />
                          <span className="tnum text-right text-[12.5px] text-[var(--mut)]">{sizeText(i.folder.path)}</span>
                          <RevealButton path={i.folder.path} />
                        </li>
                      ))}
                    </ul>
                  </div>
                ))}
                <div className="flex items-center justify-between gap-3 px-4 py-2.5 shadow-[inset_0_1px_0_var(--line)]">
                  <span className="text-[13px] text-[var(--mut)]">
                    <span className="font-medium text-[var(--ink)]">{selected.length} selected</span> · frees {formatBytes(selectedBytes)}
                  </span>
                  <button className="btn danger-solid" disabled={selected.length === 0} onClick={() => setConfirming(selected)}>
                    <Trash2 size={14} /> Delete {selected.length} folder{selected.length === 1 ? "" : "s"}…
                  </button>
                </div>
              </div>
            </Group>
          )}

          {cls.confirm.length > 0 && (
            <Group title="Needs your check" hint="Looks like a Success project, but the name or client isn't an exact match.">
              <ul className="proj-list">
                {cls.confirm.map((i) => (
                  <li key={i.folder.path} data-folder={i.folder.path} className="drive-row">
                    <span />
                    <div className="min-w-0">
                      <div className="truncate text-[13px] font-medium text-[var(--ink)]">{i.folder.client}/{i.folder.couple}</div>
                      <div className="truncate text-[12px] text-[var(--faint)]" title={i.folder.path}>Closest card: {projectLabel(i.project)} · {i.project.progress}</div>
                    </div>
                    <span className="tnum text-right text-[12.5px] text-[var(--mut)]">{sizeText(i.folder.path)}</span>
                    <button className="btn" aria-label={`Yes, it's ${projectLabel(i.project)}`} onClick={() => confirmMatch(i.folder.path, i.project.id)}>
                      Yes, it&apos;s this project
                    </button>
                  </li>
                ))}
              </ul>
            </Group>
          )}

          {keep.length > 0 && (
            <Group title="Keep" hint="Not every card is Success yet, or no Notion card matches. Never offered for delete.">
              <ul className="proj-list">
                {(showAllKeep ? keep : keep.slice(0, KEEP_SHOWN)).map((k) => (
                  <li key={k.path} data-folder={k.path} className="drive-row is-keep">
                    <span />
                    <div className="min-w-0">
                      <div className="truncate text-[13px] text-[var(--ink)]">{k.title}</div>
                      <div className="truncate text-[12px] text-[var(--faint)]">{k.note}</div>
                    </div>
                    <span />
                    <RevealButton path={k.path} />
                  </li>
                ))}
                {!showAllKeep && keep.length > KEEP_SHOWN && (
                  <li>
                    <button className="proj-more" onClick={() => setShowAllKeep(true)}>Show {keep.length - KEEP_SHOWN} more</button>
                  </li>
                )}
              </ul>
            </Group>
          )}

          {cls.safe.length + cls.confirm.length + keep.length === 0 && (
            <p className="text-[13px] text-[var(--mut)]">No client/project folders on this drive.</p>
          )}
        </>
      )}

      {confirming && (
        <Dialog
          onClose={() => !deleting && setConfirming(null)}
          title={`Delete ${confirming.length} folder${confirming.length === 1 ? "" : "s"} from ${drive.name}?`}
          icon={<Trash2 size={18} />}
          tone="danger"
          width={520}
          busy={deleting}
          footer={
            <>
              <button className="btn" onClick={() => setConfirming(null)} disabled={deleting}>Cancel</button>
              <button className="btn danger-solid" onClick={() => void doDelete()} disabled={deleting}>Permanently delete</button>
            </>
          }
        >
          <div className="flex flex-col gap-3">
            <p className="font-medium text-[var(--ink)]">
              These folders will be permanently deleted from {drive.name}. FDM checks each couple is still Success in Notion first.
            </p>
            <ul className="flex flex-col gap-1.5">
              {confirming.map((i) => (
                <li key={i.folder.path} className="flex items-start justify-between gap-3 rounded-[var(--r-ctl)] bg-[var(--well)] px-3 py-2">
                  <div className="min-w-0">
                    <div className="truncate text-[var(--ink)]">{projectLabel(i.project)}{i.group.cards.length > 1 ? ` + ${i.group.cards.length - 1} more card${i.group.cards.length > 2 ? "s" : ""}` : ""}</div>
                    <div className="break-all text-[12px] text-[var(--mut)]">{i.folder.path}</div>
                  </div>
                  <span className="tnum shrink-0 text-[12.5px] text-[var(--mut)]">{sizeText(i.folder.path)}</span>
                </li>
              ))}
            </ul>
            <p>This cannot be undone and the folders do not go to the Trash.</p>
          </div>
        </Dialog>
      )}
    </div>
  );
}

function keepNote(i: ClassifiedFolder): string {
  if (i.blockers.length) {
    const b = i.blockers.map((p) => `${p.name} · ${p.progress || "no status"}`).join(", ");
    return `${b} — still needs this footage`;
  }
  return `${i.project.name} · ${i.project.progress || "no status"}`;
}

function groupByClient(items: ClassifiedFolder[]): Array<[string, ClassifiedFolder[]]> {
  const m = new Map<string, ClassifiedFolder[]>();
  for (const i of items) {
    const c = i.group.client.trim() || i.folder.client;
    m.set(c, [...(m.get(c) ?? []), i]);
  }
  return [...m.entries()].sort((a, b) => a[0].localeCompare(b[0]));
}

function FolderTitle({ item }: { item: ClassifiedFolder }) {
  const cards = item.group.cards;
  return (
    <div className="min-w-0">
      <div className="truncate text-[13px] font-medium text-[var(--ink)]">
        {cards[0].name}
        {cards.length > 1 && <span className="font-normal text-[var(--faint)]"> + {cards.slice(1).map((c) => c.name).join(", ")}</span>}
      </div>
      <div className="truncate text-[12px] text-[var(--faint)]" title={item.folder.path}>{item.folder.path}</div>
    </div>
  );
}

function RevealButton({ path }: { path: string }) {
  return (
    <button className="icon-btn justify-self-end" aria-label="Show in Finder" data-tip="Show in Finder" onClick={() => void revealPath(path).catch(() => {})}>
      <FolderOpen size={15} />
    </button>
  );
}

function Group({ title, hint, children }: { title: string; hint: string; children: React.ReactNode }) {
  return (
    <section aria-label={title} className="flex flex-col gap-2">
      <div className="flex items-baseline gap-2.5 px-1">
        <h3 className="text-[15px] font-semibold text-[var(--ink)]">{title}</h3>
        <span className="text-[12.5px] text-[var(--faint)]">{hint}</span>
      </div>
      {children}
    </section>
  );
}

function Legend({ color, label, value, ring }: { color: string; label: string; value: string; ring?: boolean }) {
  return (
    <li className="inline-flex items-center gap-2">
      <i aria-hidden className="inline-block h-2.5 w-2.5 rounded-[3px]" style={{ background: color, boxShadow: ring ? "inset 0 0 0 1px var(--edge-strong)" : undefined }} />
      {label} <span className="tnum font-medium text-[var(--ink)]">{value}</span>
    </li>
  );
}
