import { useEffect, useMemo, useRef, useState } from "react";
import { FolderOpen, Trash2 } from "lucide-react";
import { useProjects } from "../../store/projects";
import { Dialog } from "../ui/Dialog";
import { formatBytes } from "../../lib/format";
import { classifyDriveFolders, projectLabel, type ClassifiedFolder } from "../../lib/projects/pipeline";
import { localFolderSize, type ExtDrive, type NotionProject } from "../../lib/tauri/projects";
import { revealPath } from "../../lib/tauri/commands";
import { useDriveName } from "../../lib/projects/use-drive-name";
import { DriveContents } from "./DriveContents";
import { StorageBar } from "./StorageBar";

const SIZE_CONCURRENCY = 3;
/** Up to this many unmatched folders show directly; more start collapsed. */
const UNMATCHED_SHOWN = 5;

/** Capacity, what can be freed, and the drive's contents, for one connected drive. */
export function DriveDetail({
  drive, known, confirmed, focus,
}: {
  drive: ExtDrive;
  known: NotionProject[];
  confirmed: Record<string, string>;
  focus?: string;
}) {
  const shownName = useDriveName(drive.name);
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
  const [showAllUnmatched, setShowAllUnmatched] = useState(false);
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
  const actionable = cls.safe.length + cls.confirm.length;

  return (
    <div className="flex min-w-0 flex-col gap-5">
      <section className="proj-panel flex flex-col gap-3" aria-label={`${drive.name} usage`}>
        <div className="flex items-end justify-between gap-4">
          <div className="min-w-0">
            <h2 data-copy={shownName} className="select-text truncate text-[21px] font-semibold tracking-[-0.02em] text-[var(--ink)]" title={shownName !== drive.name ? drive.name : undefined}>{shownName}</h2>
            <p className="tnum text-[13px] text-[var(--mut)]">{formatBytes(drive.free)} free of {formatBytes(drive.total)}</p>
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
          segments={[
            { label: "Other files", bytes: restBytes, color: "color-mix(in srgb, var(--ink) 32%, var(--well))" },
            { label: "Safe to delete", bytes: safeBytes, color: "var(--ok)" },
            { label: "Needs your check", bytes: checkBytes, color: "var(--warn)" },
          ]}
        />
      </section>

      <div className="seg self-start" role="tablist" aria-label="Drive view">
        <button role="tab" aria-selected={view === "free"} className={view === "free" ? "on" : ""} onClick={() => setView("free")}>
          Free up space
          {actionable > 0 && <span className="chip ml-1.5">{actionable}</span>}
        </button>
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
