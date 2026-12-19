import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { FolderOpen, Trash2 } from "lucide-react";
import { useProjects } from "../../store/projects";
import { Dialog } from "../ui/Dialog";
import { formatBytes } from "../../lib/format";
import { classifyDriveFolders, projectLabel, type ClassifiedFolder } from "../../lib/projects/pipeline";
import { type ExtDrive, type NotionProject } from "../../lib/tauri/projects";
import { revealPath } from "../../lib/tauri/commands";
import { useDriveName } from "../../lib/projects/use-drive-name";
import { clean, parentOf as parentPath, folderStatuses, KIND_COLOR, KIND_LABEL, KINDS, pathsOfKind, type DriveKind, type FolderStatus } from "../../lib/projects/drive-files";
import { useDriveSizes } from "../../store/drive-sizes";
import { DriveFiles, type DriveEntry } from "./DriveFiles";
import { StorageBar } from "./StorageBar";

/** Up to this many unmatched folders show directly; more start collapsed. */
const UNMATCHED_SHOWN = 5;
const NO_FOLDERS: never[] = [];

export interface Picked {
  entry: DriveEntry;
  status?: FolderStatus;
  size?: number | "err";
}

/** One connected drive: what takes up its space, its files, and what can be freed. */
export function DriveDetail({
  drive, known, confirmed, focus, onPicked, closed,
}: {
  drive: ExtDrive;
  known: NotionProject[];
  confirmed: Record<string, string>;
  focus?: string;
  /** What's selected in the files, for the page's side panel. */
  onPicked: (p: Picked | null) => void;
  /** Goes up when the side panel's own close button was used. */
  closed: number;
}) {
  const shownName = useDriveName(drive.name);
  const folders = useProjects((s) => s.scans[drive.path]);
  const rescanDrives = useProjects((s) => s.rescanDrives);
  const refreshDrives = useProjects((s) => s.refreshDrives);
  const confirmMatch = useProjects((s) => s.confirmMatch);
  const deleteFromDrive = useProjects((s) => s.deleteFromDrive);
  const unconfirmMatch = useProjects((s) => s.unconfirmMatch);
  const [view, setView] = useState<"files" | "free">("files");
  const [problem, setProblem] = useState<string | null>(null);
  const sizes = useDriveSizes((s) => s.sizes);
  const pending = useDriveSizes((s) => s.pending);
  const measure = useDriveSizes((s) => s.measure);
  const forget = useDriveSizes((s) => s.forget);
  const [kind, setKind] = useState<DriveKind | null>(null);
  const [picked, setPicked] = useState<DriveEntry | null>(null);
  const [unchecked, setUnchecked] = useState<Set<string>>(new Set());
  const [confirming, setConfirming] = useState<ClassifiedFolder[] | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [showAllUnmatched, setShowAllUnmatched] = useState(false);

  useEffect(() => {
    if (!folders) void rescanDrives();
  }, [folders, rescanDrives]);

  const cls = useMemo(() => classifyDriveFolders(folders ?? [], known, confirmed), [folders, known, confirmed]);
  const clsRef = useRef(cls);
  clsRef.current = cls;

  const statuses = useMemo(() => folderStatuses(cls), [cls]);
  const kinds = useMemo(() => pathsOfKind(cls), [cls]);

  // Every project folder is measured (what can be acted on first), so the bar says what fills the drive.
  const wantedKey = [...kinds.safe, ...kinds.check, ...kinds.use, ...kinds.none].join("\n");
  useEffect(() => {
    if (wantedKey) measure(wantedKey.split("\n"));
  }, [wantedKey, measure]);

  // A client's folder is its projects plus the files lying beside them: no need to read it all twice.
  const [loose, setLoose] = useState<Record<string, number>>({});
  const clientsKey = [...new Set((folders ?? []).map((f) => parentPath(f.path)))].join("\n");
  useEffect(() => {
    let alive = true;
    void (async () => {
      for (const p of clientsKey ? clientsKey.split("\n") : []) {
        const l = await invoke<{ entries: DriveEntry[] } | undefined>("local_list", { path: p, showHidden: true }).catch(() => undefined);
        if (!alive) return;
        const sum = (l?.entries ?? []).reduce((n, e) => n + (e.is_dir ? 0 : e.size), 0);
        setLoose((m) => ({ ...m, [p]: sum }));
      }
    })();
    return () => { alive = false; };
  }, [clientsKey, folders]);
  const clientSizes = useMemo(() => {
    const out = new Map<string, number | undefined>();
    for (const f of folders ?? []) {
      const c = parentPath(f.path);
      const had = out.has(c) ? out.get(c) : loose[c];
      const v = sizes[f.path];
      out.set(c, had === undefined || v === undefined ? undefined : had + (v === "err" ? 0 : v));
    }
    return out;
  }, [folders, sizes, loose]);
  const sizeOf = useCallback(
    (e: DriveEntry) => (!e.is_dir ? e.size : clientSizes.has(clean(e.path)) ? clientSizes.get(clean(e.path)) : sizes[e.path]),
    [clientSizes, sizes],
  );

  // The side panel follows the selection, and what gets known about it.
  const pickedStatus = picked ? statuses.get(clean(picked.path)) : undefined;
  const pickedSize = picked ? sizeOf(picked) : undefined;
  useEffect(() => {
    onPicked(picked && view === "files" ? { entry: picked, status: pickedStatus, size: pickedSize } : null);
  }, [picked, view, pickedStatus, pickedSize, onPicked]);
  useEffect(() => {
    if (closed) setPicked(null);
  }, [closed]);
  const clearKind = useCallback(() => setKind(null), []);
  const pickKind = (k: DriveKind) => {
    setView("files");
    setPicked(null);
    setKind((now) => (now === k ? null : k));
  };

  // Deep link from the Projects page: that folder, among the files.
  useEffect(() => {
    if (focus) setView("files");
  }, [focus]);

  const bytes = (path: string) => (typeof sizes[path] === "number" ? (sizes[path] as number) : 0);
  const sizeText = (path: string) => {
    const v = sizes[path];
    return v === undefined ? "…" : v === "err" ? "?" : formatBytes(v);
  };
  const selected = cls.safe.filter((i) => !unchecked.has(i.folder.path));
  const sum = (paths: string[]) => paths.reduce((a, p) => a + bytes(p), 0);
  const safeBytes = sum(kinds.safe);
  const selectedBytes = selected.reduce((a, i) => a + bytes(i.folder.path), 0);
  const used = Math.max(0, drive.total - drive.free);
  const parts = { use: sum(kinds.use), safe: safeBytes, check: sum(kinds.check), none: sum(kinds.none) };
  const restBytes = Math.max(0, used - parts.use - parts.safe - parts.check - parts.none);
  const all = wantedKey ? wantedKey.split("\n") : [];
  const left = all.filter((p) => !(p in sizes)).length;
  const measuring = !folders || left > 0;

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
      forget(path);
      unconfirmMatch(path);
    }
    await rescanDrives();
    await refreshDrives({ quiet: true });
    setDeleting(false);
    setConfirming(null);
    setProblem(err);
  };

  const byClient = groupByClient(cls.safe);
  const actionable = cls.safe.length + cls.confirm.length;

  return (
    <div className="flex min-w-0 flex-col gap-5">
      <section className="proj-panel flex flex-col gap-3" aria-label={`${drive.name} usage`}>
        <div className="flex items-end justify-between gap-4">
          <div className="min-w-0">
            <h2 data-copy={shownName} className="select-text truncate text-[21px] font-semibold tracking-[-0.02em] text-[var(--ink)]" title={shownName !== drive.name ? drive.name : undefined}>{shownName}</h2>
            <p className="tnum text-[13px] text-[var(--mut)]">{formatBytes(drive.free)} free of {formatBytes(drive.total)}</p>
            {left > 0 && all.some((p) => pending[p]) && (
              <p role="status" className="tnum mt-0.5 text-[12px] text-[var(--faint)]">Measuring folders, {all.length - left} of {all.length} done</p>
            )}
          </div>
          {safeBytes > 0 && (
            <div className="text-right">
              <div className="tnum text-[20px] font-semibold text-[var(--ok)]">{formatBytes(safeBytes)}</div>
              <div className="text-[12px] text-[var(--faint)]">can be freed</div>
            </div>
          )}
        </div>
        <StorageBar
          label={shownName}
          total={drive.total}
          free={drive.free}
          segments={KINDS.map((k) =>
            k === "other"
              // Until every folder is measured, the rest isn't known to be other files.
              ? { label: measuring ? "Not measured yet" : KIND_LABEL.other, bytes: restBytes, color: KIND_COLOR.other, onPick: measuring ? undefined : () => pickKind("other"), picked: kind === "other" }
              : { label: KIND_LABEL[k], bytes: parts[k], color: KIND_COLOR[k], onPick: () => pickKind(k), picked: kind === k },
          )}
        />
      </section>

      <div className="seg self-start" role="tablist" aria-label="Drive view">
        <button role="tab" aria-selected={view === "files"} className={view === "files" ? "on" : ""} onClick={() => setView("files")}>Files</button>
        <button role="tab" aria-selected={view === "free"} className={view === "free" ? "on" : ""} onClick={() => setView("free")}>
          Free up space
          {actionable > 0 && <span className="chip ml-1.5">{actionable}</span>}
        </button>
      </div>

      {problem && <div className="text-[12.5px] text-[var(--err)]">{problem}</div>}
      {!folders && <div className="text-[12.5px] text-[var(--mut)]">Reading {drive.name}…</div>}

      {view === "files" ? (
        <DriveFiles
          root={drive.path}
          driveName={shownName}
          statuses={statuses}
          projectFolders={folders ?? NO_FOLDERS}
          sizeOf={sizeOf}
          kind={kind}
          onClearKind={clearKind}
          focus={focus}
          stamp={folders}
          selected={picked}
          onSelect={setPicked}
        />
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
                  <li key={i.folder.path} data-folder={i.folder.path} className="drive-row !grid-cols-[minmax(0,1fr)_76px_auto]">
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

          {actionable === 0 && (
            <p className="text-[13px] text-[var(--mut)]">
              Nothing to free on {shownName}. Every project here is still in use, or doesn&apos;t match a Notion card.
            </p>
          )}

          {cls.other.length > 0 && (
            <Group title="Still in use" hint="A card of the couple isn't Success yet. Never offered for delete.">
              <ul className="proj-list">
                {cls.other.map((i) => (
                  <PlainRow key={i.folder.path} path={i.folder.path} title={i.folder.couple} sub={`${i.folder.client} · ${keepNote(i)}`} focus={focus} />
                ))}
              </ul>
            </Group>
          )}

          {cls.unknown.length > 0 && (
            <Group title="Not matched" hint="No single Notion card matches these folders. Never offered for delete.">
              <ul className="proj-list">
                {(showAllUnmatched || cls.unknown.length <= UNMATCHED_SHOWN ? cls.unknown : []).map((i) => (
                  <PlainRow key={i.folder.path} path={i.folder.path} title={i.folder.couple} sub={i.folder.client} focus={focus} />
                ))}
                {cls.unknown.length > UNMATCHED_SHOWN && (
                  <li>
                    <button className="proj-more" onClick={() => setShowAllUnmatched((v) => !v)}>
                      {showAllUnmatched ? "Hide" : `Show ${cls.unknown.length} folders`}
                    </button>
                  </li>
                )}
              </ul>
            </Group>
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
  const cards = i.blockers.length ? i.blockers : [i.project];
  return cards.map((p) => `${p.name} · ${p.progress || "no status"}`).join(", ");
}

/** A folder that can't be acted on: name, one muted line, Show in Finder. No checkbox gap. */
function PlainRow({ path, title, sub, focus }: { path: string; title: string; sub: string; focus?: string }) {
  return (
    <li data-folder={path} data-copy={title} className={`drive-row is-plain ${focus === path ? "is-focus" : ""}`}>
      <div className="min-w-0">
        <div className="truncate text-[13px] text-[var(--ink)]">{title}</div>
        <div className="truncate text-[12px] text-[var(--faint)]" title={path}>{sub}</div>
      </div>
      <RevealButton path={path} />
    </li>
  );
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
    <div data-copy={cards[0].name} className="min-w-0">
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
