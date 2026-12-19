import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { ArrowDown, ArrowUp, ChevronLeft, ChevronRight, Copy, FolderOpen, LayoutGrid, List as ListIcon, Play, Search, X } from "lucide-react";
import { FileIcon } from "../ui/FileIcon";
import { ContextMenu } from "../ui/ContextMenu";
import { BusyLine } from "../ui/BusyLine";
import { formatBytes } from "../../lib/format";
import { loadJson, saveJson } from "../../lib/persisted";
import { revealPath } from "../../lib/tauri/commands";
import { isLocalReviewable, openLocalFile } from "../../lib/local-review";
import { clean, crumbs, KIND_COLOR, KIND_LABEL, parentOf, type DriveKind, type FolderStatus } from "../../lib/projects/drive-files";
import { useDriveSizes } from "../../store/drive-sizes";

export interface DriveEntry {
  name: string;
  path: string;
  is_dir: boolean;
  size: number;
  /** ms, 0 when it isn't known. */
  modified: number;
  /** Where it is, in lists that span folders. */
  sub?: string;
}
type SortBy = "name" | "status" | "modified" | "size";
const VIEW_KEY = "drive_files_view";
const SORT_KEY = "drive_files_sort";
/** Rows drawn at once; a folder with more gets a button for the rest. */
const PAGE = 400;
const isMac = typeof navigator !== "undefined" && /mac/i.test(navigator.platform || navigator.userAgent);
export const REVEAL = isMac ? "Show in Finder" : "Show in Explorer";
const names = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });
const day = (ms: number) => (ms ? new Date(ms).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" }) : "");

/** Everything on a drive, folder by folder, with each project's place in Notion. Looking only: nothing here deletes. */
export function DriveFiles({
  root, driveName, statuses, projectFolders, sizeOf, kind, onClearKind, focus, stamp, selected, onSelect,
}: {
  root: string;
  driveName: string;
  statuses: Map<string, FolderStatus>;
  /** Every project folder on the drive: searched by name from anywhere above them, and listed by kind. */
  projectFolders: Array<{ client: string; couple: string; path: string }>;
  sizeOf: (e: DriveEntry) => number | "err" | undefined;
  /** Show only these, from the whole drive. */
  kind: DriveKind | null;
  onClearKind: () => void;
  /** Open here with this folder selected. */
  focus?: string;
  /** Changes when the drive was read again. */
  stamp: unknown;
  selected: DriveEntry | null;
  onSelect: (e: DriveEntry | null) => void;
}) {
  const [hist, setHist] = useState(() => ({ stack: [focus ? parentOf(focus) : root], i: 0 }));
  const path = hist.stack[hist.i];
  const [list, setList] = useState<{ path: string; entries: DriveEntry[] } | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const [view, setViewState] = useState<"list" | "grid">(() => loadJson(VIEW_KEY, "list"));
  const [sort, setSortState] = useState<{ by: SortBy; down: boolean }>(() => loadJson(SORT_KEY, { by: "name", down: false }));
  const [shown, setShown] = useState(PAGE);
  const [menu, setMenu] = useState<{ x: number; y: number; e: DriveEntry } | null>(null);
  const measure = useDriveSizes((s) => s.measure);
  const box = useRef<HTMLDivElement>(null);
  const wantFocus = useRef(focus);

  const go = useCallback((p: string) => {
    setHist((h) => (clean(h.stack[h.i]) === clean(p) ? h : { stack: [...h.stack.slice(0, h.i + 1), p], i: h.i + 1 }));
    setQ("");
    onSelect(null);
    onClearKind();
  }, [onSelect, onClearKind]);
  const step = (by: number) => {
    setHist((h) => ({ ...h, i: Math.max(0, Math.min(h.stack.length - 1, h.i + by)) }));
    setQ("");
    onSelect(null);
  };

  useEffect(() => {
    if (!focus) return;
    wantFocus.current = focus;
    go(parentOf(focus));
  }, [focus]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    let alive = true;
    setProblem(null);
    setShown(PAGE);
    invoke<{ entries: DriveEntry[] }>("local_list", { path, showHidden: false })
      .then((l) => {
        if (!alive) return;
        const entries = (l?.entries ?? []).filter((e) => !e.name.startsWith("$") && e.name !== "System Volume Information");
        setList({ path, entries });
        const want = wantFocus.current && entries.find((e) => clean(e.path) === clean(wantFocus.current!));
        wantFocus.current = undefined;
        if (want) {
          onSelect(want);
          requestAnimationFrame(() => box.current?.querySelector(`[data-folder="${CSS.escape(want.path)}"]`)?.scrollIntoView?.({ block: "center" }));
        }
      })
      .catch(() => alive && setProblem("This folder couldn't be opened. It may have been moved, or the drive disconnected."));
    return () => { alive = false; };
  }, [path, stamp, onSelect]);

  const entries = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const asEntry = (f: { client: string; couple: string; path: string }): DriveEntry => ({ name: f.couple, path: f.path, is_dir: true, size: 0, modified: 0, sub: f.client });
    const here = list && clean(list.path) === clean(path) ? list.entries : null;
    let out: DriveEntry[] | null = here;
    if (kind === "other") out = here && here.filter((e) => !statuses.has(clean(e.path)));
    else if (kind) out = projectFolders.filter((f) => statuses.get(clean(f.path))?.kind === kind).map(asEntry);
    if (!out) return null;
    if (needle) {
      out = out.filter((e) => `${e.name} ${e.sub ?? ""}`.toLowerCase().includes(needle));
      if (!kind) {
        const have = new Set(out.map((e) => clean(e.path)));
        const under = clean(path) + (path.includes("\\") ? "\\" : "/");
        out = [...out, ...projectFolders.filter((f) => f.path.startsWith(under) && !have.has(clean(f.path)) && f.couple.toLowerCase().includes(needle)).map(asEntry)];
      }
    }
    const size = (e: DriveEntry) => { const s = sizeOf(e); return typeof s === "number" ? s : -1; };
    const status = (e: DriveEntry) => statuses.get(clean(e.path))?.text ?? "\uffff";
    const by: Record<SortBy, (a: DriveEntry, b: DriveEntry) => number> = {
      name: (a, b) => Number(b.is_dir) - Number(a.is_dir) || names.compare(a.name, b.name) * (sort.down ? -1 : 1),
      status: (a, b) => names.compare(status(a), status(b)) * (sort.down ? -1 : 1),
      modified: (a, b) => (a.modified - b.modified) * (sort.down ? -1 : 1),
      size: (a, b) => (size(a) - size(b)) * (sort.down ? -1 : 1),
    };
    return [...out].sort((a, b) => by[sort.by](a, b) || names.compare(a.name, b.name));
  }, [list, path, q, kind, statuses, projectFolders, sort, sizeOf]);

  // What's on screen is measured before the rest of the drive. A client's folder adds up its projects.
  const visible = entries?.slice(0, shown);
  const toMeasure = (visible ?? []).filter((e) => e.is_dir && !(statuses.has(clean(e.path)) && clean(parentOf(e.path)) === clean(root) && !e.sub)).map((e) => e.path).join("\n");
  useEffect(() => {
    if (toMeasure) measure(toMeasure.split("\n"), { first: true });
  }, [toMeasure, measure]);

  const setView = (v: "list" | "grid") => { setViewState(v); saveJson(VIEW_KEY, v); };
  const setSort = (by: SortBy) => {
    const next = { by, down: sort.by === by ? !sort.down : by === "size" || by === "modified" };
    setSortState(next);
    saveJson(SORT_KEY, next);
  };
  const open = (e: DriveEntry) => {
    if (e.is_dir) return go(e.path);
    if (isLocalReviewable(e.path)) void openLocalFile(e.path, { justPlay: true }).catch(() => setProblem(`${e.name} couldn't be opened.`));
    else void revealPath(e.path).catch(() => {});
  };
  const onKey = (ev: React.KeyboardEvent) => {
    if (!visible?.length || (ev.target as HTMLElement).closest("input")) return;
    const at = visible.findIndex((e) => e.path === selected?.path);
    const move = ev.key === "ArrowDown" ? 1 : ev.key === "ArrowUp" ? -1 : 0;
    if (move) {
      const e = visible[Math.max(0, Math.min(visible.length - 1, at < 0 ? 0 : at + move))];
      onSelect(e);
      box.current?.querySelector(`[data-folder="${CSS.escape(e.path)}"]`)?.scrollIntoView?.({ block: "nearest" });
    } else if (ev.key === "Enter" && at >= 0) open(visible[at]);
    else if (ev.key === "Backspace" && hist.i > 0) step(-1);
    else if (ev.key === "Escape" && selected) onSelect(null);
    else return;
    ev.preventDefault();
  };

  const trail = crumbs(root, path, driveName);
  const bits = (e: DriveEntry) => ({
    "data-folder": e.path,
    "data-copy": e.name,
    onClick: () => onSelect(e),
    onDoubleClick: () => open(e),
    onContextMenu: (ev: React.MouseEvent) => {
      ev.preventDefault();
      ev.stopPropagation();
      onSelect(e);
      setMenu({ x: ev.clientX, y: ev.clientY, e });
    },
  });
  const sizeText = (e: DriveEntry) => {
    const s = sizeOf(e);
    return s === "err" ? "" : s === undefined ? "…" : formatBytes(s);
  };
  const head = (by: SortBy, label: string, className = "") => (
    <button
      className={`flex min-w-0 items-center gap-1 text-left hover:text-[var(--ink)] ${sort.by === by ? "text-[var(--ink-soft)]" : ""} ${className}`}
      aria-label={`Sort by ${label.toLowerCase()}`}
      onClick={() => setSort(by)}
    >
      {label}
      {sort.by === by && (sort.down ? <ArrowDown size={11} /> : <ArrowUp size={11} />)}
    </button>
  );

  return (
    <section aria-label="Files" className="proj-list !overflow-visible p-2">
      <div className="flex items-center gap-2 px-1 pb-2">
        <button className="icon-btn" aria-label="Back" data-tip="Back" disabled={hist.i === 0 && !kind} onClick={() => (kind ? onClearKind() : step(-1))}><ChevronLeft size={16} /></button>
        <button className="icon-btn" aria-label="Forward" data-tip="Forward" disabled={!!kind || hist.i >= hist.stack.length - 1} onClick={() => step(1)}><ChevronRight size={16} /></button>
        <nav aria-label="Folder" className="flex min-w-0 flex-[1_1_200px] items-center gap-1 overflow-hidden text-[13px]">
          {kind ? (
            <span className="inline-flex min-w-0 items-center gap-2 font-medium text-[var(--ink)]">
              <i aria-hidden className="h-2.5 w-2.5 shrink-0 rounded-[3px]" style={{ background: KIND_COLOR[kind] }} />
              <span className="truncate">{KIND_LABEL[kind]}</span>
              <button className="icon-btn" aria-label="Show everything" data-tip="Show everything" onClick={onClearKind}><X size={14} /></button>
            </span>
          ) : trail.map((c, i) => (
            <span key={c.path} className={`flex items-center gap-1 ${i === trail.length - 1 ? "min-w-0" : "min-w-[30px] shrink-[4]"}`}>
              {i > 0 && <span aria-hidden className="text-[var(--faint)]">/</span>}
              <button className={`truncate rounded-[var(--r-sm)] px-1 hover:bg-[var(--hover)] ${i === trail.length - 1 ? "font-medium text-[var(--ink)]" : "text-[var(--mut)]"}`} onClick={() => go(c.path)}>{c.name}</button>
            </span>
          ))}
        </nav>
        <label className="input flex h-[32px] min-w-[88px] flex-[0_3_190px] items-center gap-2 px-2.5">
          <Search size={13} className="shrink-0 text-[var(--faint)]" />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search" aria-label="Search this folder and its projects" className="min-w-0 flex-1 bg-transparent text-[12.5px] outline-none" />
        </label>
        <div className="seg shrink-0" role="group" aria-label="View">
          <button aria-label="List" aria-pressed={view === "list"} data-tip="List" className={view === "list" ? "on" : ""} onClick={() => setView("list")}><ListIcon size={14} /></button>
          <button aria-label="Grid" aria-pressed={view === "grid"} data-tip="Grid" className={view === "grid" ? "on" : ""} onClick={() => setView("grid")}><LayoutGrid size={14} /></button>
        </div>
      </div>

      <div ref={box} className="df-list outline-none" tabIndex={0} role="listbox" aria-label={`What's in ${trail[trail.length - 1].name}`} onKeyDown={onKey}>
        {problem && <p className="px-3 py-2 text-[12.5px] text-[var(--err)]">{problem}</p>}
        {!entries && !problem && <div className="px-3 py-3"><BusyLine kind="working" /></div>}
        {entries?.length === 0 && !problem && <p className="px-3 py-3 text-[13px] text-[var(--mut)]">{q ? `Nothing here is called “${q.trim()}”.` : kind ? "Nothing here." : "This folder is empty."}</p>}
        {!!visible?.length && view === "list" && (
          <>
            <div className="df-row !h-[28px] text-[11.5px] font-medium text-[var(--mut)] hover:!bg-transparent">
              {head("name", "Name")}
              {head("status", "In Notion")}
              {head("modified", "Modified", "df-when")}
              {head("size", "Size", "justify-end")}
            </div>
            {visible.map((e) => {
              const st = statuses.get(clean(e.path));
              const on = selected?.path === e.path;
              return (
                <div key={e.path} role="option" aria-selected={on} aria-label={e.name} className={`df-row ${on ? "is-on" : ""}`} {...bits(e)}>
                  <span className="flex min-w-0 items-center gap-2.5">
                    <span className="grid w-[22px] shrink-0 place-items-center"><FileIcon name={e.name} isDir={e.is_dir} size={22} /></span>
                    <span className="truncate text-[var(--ink)]">{e.name}</span>
                    {e.sub && <span className="min-w-0 truncate text-[12px] text-[var(--faint)]">{e.sub}</span>}
                  </span>
                  <StatusText st={st} />
                  <span className="df-when tnum truncate text-[12.5px] text-[var(--mut)]">{day(e.modified)}</span>
                  <span className="tnum truncate text-right text-[12.5px] text-[var(--mut)]">{sizeText(e)}</span>
                </div>
              );
            })}
          </>
        )}
        {!!visible?.length && view === "grid" && (
          <div className="df-grid">
            {visible.map((e) => {
              const st = statuses.get(clean(e.path));
              const on = selected?.path === e.path;
              return (
                <div key={e.path} role="option" aria-selected={on} aria-label={e.name} className={`df-tile ${on ? "is-on" : ""}`} {...bits(e)}>
                  <FileIcon name={e.name} isDir={e.is_dir} size={46} />
                  <span className="mt-1.5 line-clamp-2 w-full break-words text-[12.5px] leading-snug text-[var(--ink)]">{e.name}</span>
                  <span className="tnum text-[11.5px] text-[var(--faint)]">{sizeText(e)}</span>
                  <StatusText st={st} small />
                </div>
              );
            })}
          </div>
        )}
        {entries && entries.length > shown && (
          <button className="proj-more" onClick={() => setShown((n) => n + PAGE)}>Show {Math.min(PAGE, entries.length - shown).toLocaleString()} more of {entries.length.toLocaleString()}</button>
        )}
      </div>

      {menu && (
        <ContextMenu
          x={menu.x}
          y={menu.y}
          onClose={() => setMenu(null)}
          items={[
            ...(menu.e.is_dir
              ? [{ label: "Open", icon: FolderOpen, onClick: () => open(menu.e) }]
              : isLocalReviewable(menu.e.path) ? [{ label: "Play", icon: Play, onClick: () => open(menu.e) }] : []),
            { label: REVEAL, icon: FolderOpen, onClick: () => void revealPath(menu.e.path).catch(() => {}) },
            { label: "Copy path", icon: Copy, onClick: () => void navigator.clipboard?.writeText(menu.e.path).catch(() => {}) },
          ]}
        />
      )}
    </section>
  );
}

export function StatusText({ st, small }: { st?: FolderStatus; small?: boolean }) {
  if (!st) return small ? null : <span />;
  return (
    <span className={`flex min-w-0 max-w-full items-center gap-2 ${small ? "text-[11.5px]" : "text-[12.5px]"} text-[var(--mut)]`} title={KIND_LABEL[st.kind]}>
      <i aria-hidden className="h-2 w-2 shrink-0 rounded-[3px]" style={{ background: KIND_COLOR[st.kind] }} />
      <span className="truncate">{st.text}</span>
    </span>
  );
}
