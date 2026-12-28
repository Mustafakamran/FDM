import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { ArrowDown, ArrowUp, Check, ChevronRight, Eye, Link2, Loader2, MoreHorizontal, Pencil, Play, Share, Trash2 } from "lucide-react";
import { UploadIcon } from "../icons";
import { FileIcon } from "../ui/FileIcon";
import { BusyLine } from "../ui/BusyLine";
import { FADE_MASK, FADE_NAME, FileGridSkeleton, FileListSkeleton, GroupHeader, NAME_CLIP, RowAction, useOverflowFade, type ViewMode } from "../BrowsePane";
import { actionStyle, useActionMode } from "../../lib/use-action-mode";
import { formatBytes, formatDate } from "../../lib/format";
import { typeText } from "../../lib/file-types";
import type { Group, SortField, SortState } from "../../lib/sort";
import type { RcItem } from "../../lib/rc/browse";
import { opensInFdm } from "../../lib/local-review";
import { isAudio, isVideo } from "../../lib/review";
import { clean, KIND_COLOR, KIND_LABEL, type FolderStatus } from "../../lib/projects/drive-files";
import { useMarquee } from "../../lib/use-marquee";
import { useDriveSizes } from "../../store/drive-sizes";
import { useSettings } from "../../store/settings";

/** A file or folder on a drive, in the Files browser's shape. `sub`: where it is, in lists that span folders. */
export type DriveItem = RcItem & { sub?: string };
export type DriveSort = Omit<SortState, "field"> & { field: SortField | "status" };
export type Sized = (i: DriveItem) => number | "err" | undefined;

export const isMac = typeof navigator !== "undefined" && /mac/i.test(navigator.platform || navigator.userAgent);
export const REVEAL = isMac ? "Show in Finder" : "Show in Explorer";
/** Drawn at once; a folder with more gets a button for the rest. */
const PAGE = 400;
type Keys = { shiftKey: boolean; metaKey: boolean; ctrlKey: boolean };

interface Shared {
  statuses: Map<string, FolderStatus>;
  sizeOf: Sized;
  /** Paths picked. */
  selected: Set<string>;
  /** Picking several: checkboxes show, and a click adds or takes away. */
  selecting: boolean;
  /** A click: on its own, adding (⌘, Ctrl, or while selecting), or up to here (Shift) in `list`. */
  onPick: (i: DriveItem, keys: Keys, list: DriveItem[]) => void;
  /** A folder opens, what FDM can show is shown, anything else opens in its own app. */
  onOpen: (i: DriveItem) => void;
  /** The menu for what's picked when `i` is part of it, else for `i`. */
  onMenu: (x: number, y: number, i: DriveItem) => void;
  onAct: (what: "upload" | "share" | "rename" | "path" | "trash" | "look", i: DriveItem, x: number, y: number) => void;
}
interface RowProps extends Shared {
  item: DriveItem;
  list: DriveItem[];
}

/**
 * A drive's files, drawn like the Files browser (its rows, groups, grid and columns) with one more column:
 * each project folder's place in Notion.
 */
export function DriveFiles({
  view, groups, columns, sort, onSort, empty, loading, focused, onClear, onAll, onDrag, ...shared
}: Shared & {
  view: ViewMode;
  /** The open folder's contents, sorted and grouped. */
  groups: Group[] | null;
  /** Columns view: every folder from the drive down to the open one. */
  columns: Array<{ path: string; name: string; groups: Group[] | null }>;
  sort: DriveSort;
  onSort: (f: DriveSort["field"]) => void;
  empty: string;
  loading: boolean;
  /** The one picked last: kept in view. */
  focused: DriveItem | null;
  onClear: () => void;
  onAll: (list: DriveItem[]) => void;
  /** A rectangle was dragged over these (and what was picked before, when adding). */
  onDrag: (list: DriveItem[]) => void;
}) {
  const { statuses, selected, onPick, onOpen, onAct } = shared;
  const [shown, setShown] = useState(PAGE);
  const box = useRef<HTMLDivElement>(null);
  const measure = useDriveSizes((s) => s.measure);
  const grouped = !!groups && (groups.length > 1 || !!groups[0]?.label);
  const total = groups?.reduce((n, g) => n + g.items.length, 0) ?? 0;
  const where = columns[columns.length - 1]?.path;
  useEffect(() => {
    setShown(PAGE);
    box.current?.scrollTo?.({ top: 0 });
  }, [where]);

  // Only the first `shown`, over all groups.
  const visible = useMemo(() => {
    let room = shown;
    return (groups ?? []).map((g) => {
      const items = g.items.slice(0, room) as DriveItem[];
      room -= items.length;
      return { ...g, items };
    }).filter((g) => g.items.length);
  }, [groups, shown]);
  const flat = useMemo(() => visible.flatMap((g) => g.items), [visible]);

  // What's on screen is measured before the rest of the drive. A client's folder adds up its projects instead.
  const toMeasure = flat.filter((i) => i.IsDir && !(statuses.get(clean(i.Path))?.client)).map((i) => i.Path).join("\n");
  useEffect(() => {
    if (toMeasure) measure(toMeasure.split("\n"), { first: true });
  }, [toMeasure, measure]);

  const before = useRef<string[]>([]);
  const dragged = useRef(false);
  // Bring the picked one into view (arrow keys, or a link from a project).
  useEffect(() => {
    // Not while a rectangle is dragged: it would pull the list back.
    if (dragged.current) dragged.current = false;
    else if (focused) box.current?.querySelector(`[data-path="${CSS.escape(focused.Path)}"]`)?.scrollIntoView?.({ block: "nearest" });
  }, [focused, groups]);

  const onKey = (ev: React.KeyboardEvent) => {
    if (!flat.length || view === "columns") return;
    const at = flat.findIndex((i) => i.Path === focused?.Path);
    const r = box.current?.getBoundingClientRect();
    const mod = ev.metaKey || ev.ctrlKey;
    const move = { ArrowDown: 1, ArrowUp: -1, ArrowRight: view === "grid" ? 1 : 0, ArrowLeft: view === "grid" ? -1 : 0 }[ev.key] ?? 0;
    if (move) onPick(flat[Math.max(0, Math.min(flat.length - 1, at < 0 ? 0 : at + move))], { shiftKey: ev.shiftKey, metaKey: false, ctrlKey: false }, flat);
    else if (ev.key === "Enter" && at >= 0) onOpen(flat[at]);
    else if (ev.key === " " && at >= 0 && !flat[at].IsDir) onAct("look", flat[at], 0, 0);
    else if (ev.key === "Escape" && selected.size) onClear();
    else if (ev.key.toLowerCase() === "a" && mod) onAll(flat);
    else if (ev.key === "F2" && at >= 0) onAct("rename", flat[at], 0, 0);
    else if (((ev.key === "Backspace" && mod) || ev.key === "Delete") && at >= 0) onAct("trash", flat[at], r?.left ?? 0, r?.top ?? 0);
    else return;
    ev.preventDefault();
  };
  const row = { ...shared, list: flat };
  const marquee = useMarquee((paths, add) => {
    const all = new Map((view === "columns" ? columns.flatMap((c) => c.groups ?? []) : visible).flatMap((g) => g.items as DriveItem[]).map((i) => [i.Path, i]));
    dragged.current = true;
    const want = new Set([...(add || shared.selecting ? before.current : []), ...paths]);
    onDrag([...want].flatMap((p) => all.get(p) ?? []));
  });
  const drag = (e: React.MouseEvent<HTMLElement>) => {
    before.current = [...selected];
    marquee.start(e);
  };
  const allOn = flat.length > 0 && flat.every((i) => selected.has(i.Path));

  const head = (f: DriveSort["field"], label: string, th: string) => (
    <th className={th}>
      <button
        onClick={() => onSort(f)}
        aria-label={`Sort by ${label.toLowerCase()}`}
        className={`inline-flex items-center gap-1 font-medium transition-colors hover:text-[var(--text)] ${sort.field === f ? "font-semibold text-[var(--acc)] hover:text-[var(--acc)]" : ""}`}
      >
        {label}
        {sort.field === f && (sort.dir === "asc" ? <ArrowUp size={11} /> : <ArrowDown size={11} />)}
      </button>
    </th>
  );

  return (
    <>
      {view === "columns" ? (
        <Columns columns={columns} onDrag={drag} {...shared} />
      ) : loading ? (
        <>
          <div className="px-1 pb-1 pt-2"><BusyLine kind="load-folder" /></div>
          {view === "grid" ? <FileGridSkeleton /> : <FileListSkeleton />}
        </>
      ) : total === 0 ? (
        <div className="flex flex-1 items-center justify-center px-6 py-12 text-[13px] text-[var(--mut)]">{empty}</div>
      ) : (
        <div ref={box} tabIndex={0} onKeyDown={onKey} onMouseDown={drag} aria-label="Files" onClick={(e) => e.target === e.currentTarget && onClear()} className="@container min-h-0 flex-1 overflow-auto px-3 pb-2 outline-none" data-testid="drive-files">
          {view === "grid" ? (
            visible.map((g) => (
              <section key={g.key}>
                {grouped && <GroupHeader label={g.label} count={groups!.find((x) => x.key === g.key)!.items.length} />}
                <div className={`grid grid-cols-[repeat(auto-fill,minmax(136px,1fr))] gap-1 ${grouped ? "pb-3 pt-1" : "py-2"}`}>
                  {g.items.map((i) => <Tile key={i.Path} item={i} {...row} />)}
                </div>
              </section>
            ))
          ) : (
            <table className="fl-bleed table-fixed border-collapse text-sm" style={{ "--bleed": "12px" } as React.CSSProperties}>
              <thead>
                <tr className="sticky top-0 z-10 bg-[var(--panel)] text-left text-[12.5px] text-[var(--mut)]">
                  <th data-selcol className="w-9 py-2.5 pl-1"><input type="checkbox" aria-label="Select all" checked={allOn} onChange={() => (allOn ? onClear() : onAll(flat))} /></th>
                  {head("name", "Name", "py-2.5 font-medium")}
                  {head("status", "In Notion", "w-40 whitespace-nowrap py-2.5 font-medium")}
                  {head("modified", "Modified", "hidden w-32 whitespace-nowrap py-2.5 font-medium @[760px]:table-cell")}
                  {head("size", "Size", "w-24 whitespace-nowrap py-2.5 text-right font-medium @max-[660px]:!pr-4")}
                  {head("type", "Type", "hidden w-24 py-2.5 pl-6 font-medium @[660px]:table-cell")}
                </tr>
              </thead>
              <tbody>
                {visible.map((g) => (
                  <Fragment key={g.key}>
                    {grouped && (
                      <tr>
                        <td colSpan={6} className="pb-1 pl-1 pt-4">
                          <span className="text-[12px] text-[var(--mut)]">{g.label} · {groups!.find((x) => x.key === g.key)!.items.length}</span>
                        </td>
                      </tr>
                    )}
                    {g.items.map((i) => <Row key={i.Path} item={i} {...row} />)}
                  </Fragment>
                ))}
              </tbody>
            </table>
          )}
          {total > shown && (
            <button className="proj-more" onClick={() => setShown((n) => n + PAGE)}>Show {Math.min(PAGE, total - shown).toLocaleString()} more of {total.toLocaleString()}</button>
          )}
        </div>
      )}
      {marquee.rect}
    </>
  );
}

/** Click and double-click as in Files, including its "open with one click" setting. */
function useClicks({ item, list, selecting, onPick, onOpen, onMenu }: RowProps) {
  const single = useSettings((s) => s.singleClickOpen) && !selecting;
  return {
    onClick: (e: React.MouseEvent) => (single && item.IsDir && !e.shiftKey && !e.metaKey && !e.ctrlKey ? onOpen(item) : onPick(item, e, list)),
    onDoubleClick: () => { if (!selecting && !(single && item.IsDir)) onOpen(item); },
    onContextMenu: (e: React.MouseEvent) => {
      e.preventDefault();
      e.stopPropagation();
      onMenu(e.clientX, e.clientY, item);
    },
  };
}

function SizeText({ item, size }: { item: DriveItem; size: ReturnType<Sized> }) {
  const measure = useDriveSizes((s) => s.measure);
  if (typeof size === "number") return size > 0 ? <>{formatBytes(size)}</> : <span className="text-[var(--text-3)]">·</span>;
  if (size === undefined) return <Loader2 size={13} aria-label="Measuring" className="inline animate-spin text-[var(--text-3)]" />;
  return (
    <button data-rowbtn onClick={(e) => { e.stopPropagation(); measure([item.Path], { first: true, again: true }); }} className="-mr-1.5 rounded-[var(--r-sm)] px-1.5 py-0.5 text-xs text-[var(--text-3)] hover:bg-[var(--hover)] hover:text-[var(--accent)]">Retry</button>
  );
}

function Row(p: RowProps) {
  const { item, list, statuses, sizeOf, selected, onOpen, onPick, onMenu, onAct } = p;
  const on = selected.has(item.Path);
  const size = sizeOf(item);
  const [nameRef, nameOver] = useOverflowFade<HTMLSpanElement>();
  const cellRef = useRef<HTMLTableCellElement>(null);
  const action = useActionMode(nameRef, cellRef);
  const sub = item.sub ?? (item.IsDir ? "" : `${typeText(item.Name, false)}${item.Size > 0 ? ` · ${formatBytes(item.Size)}` : ""}`);
  const buttons = (
    <>
      {!item.IsDir && opensInFdm(item.Path) && (isVideo(item.Name) || isAudio(item.Name)
        ? <RowAction onClick={() => onOpen(item)} tip="Play" label={`Play ${item.Name}`}><Play size={14} /></RowAction>
        : <RowAction onClick={() => onOpen(item)} tip="Open" label={`Open ${item.Name}`}><Eye size={14} /></RowAction>)}
      <RowAction onClick={() => onAct("upload", item, 0, 0)} tip="Upload" label={`Upload ${item.Name}`}><UploadIcon size={14} /></RowAction>
      <RowAction onClick={(e) => onAct("share", item, e.clientX, e.clientY)} tip="Share" label={`Share ${item.Name}`}><Share size={14} /></RowAction>
      <RowAction onClick={() => onAct("rename", item, 0, 0)} tip="Rename" label={`Rename ${item.Name}`}><Pencil size={14} /></RowAction>
      <RowAction onClick={() => onAct("path", item, 0, 0)} tip="Copy path" label={`Copy path of ${item.Name}`}><Link2 size={14} /></RowAction>
      <RowAction onClick={(e) => onAct("trash", item, e.clientX, e.clientY)} tip="Move to Trash" label={`Move ${item.Name} to the Trash`} danger><Trash2 size={14} /></RowAction>
      <RowAction onClick={(e) => { const b = e.currentTarget.getBoundingClientRect(); onMenu(b.left, b.bottom + 4, item); }} tip="More" label={`More for ${item.Name}`}><MoreHorizontal size={14} /></RowAction>
    </>
  );
  const clicks = useClicks(p);
  const guard = (f: (e: React.MouseEvent) => void) => (e: React.MouseEvent) => { if (!(e.target as HTMLElement).closest("[data-rowbtn],input")) f(e); };
  return (
    <tr
      data-path={item.Path}
      data-copy={item.Name}
      aria-label={item.Name}
      aria-selected={on}
      data-hoverable
      onMouseEnter={action.measure}
      onMouseMove={action.measure}
      onClick={guard(clicks.onClick)}
      onDoubleClick={guard(clicks.onDoubleClick)}
      onContextMenu={clicks.onContextMenu}
      className={`group cursor-pointer select-none border-b border-[var(--border)]/60 transition-colors duration-100 active:bg-[var(--accw)] ${on ? "bg-[var(--accw)]" : "data-[hover]:bg-[var(--hover)]"}`}
    >
      <td data-selcol className="w-9 py-2.5 pl-1">
        <input type="checkbox" aria-label={`Select ${item.Name}`} checked={on} onChange={() => {}} onClick={(e) => onPick(item, { shiftKey: e.shiftKey, metaKey: true, ctrlKey: false }, list)} />
      </td>
      <td ref={cellRef} className="relative min-w-0 py-1.5 pr-3">
        <span className="flex min-w-0 items-center gap-3 text-left">
          <span className="flex h-[34px] w-[34px] shrink-0 items-center justify-center"><FileIcon name={item.Name} isDir={item.IsDir} size={item.IsDir ? 28 : 32} /></span>
          <span className="min-w-0 flex-1">
            <span className="flex w-full min-w-0 items-center">
              <span ref={nameRef} className={`${NAME_CLIP} text-[13.5px] font-medium text-[var(--ink)] ${nameOver ? FADE_MASK : ""}`}>{item.Name}</span>
            </span>
            {sub && <span className="mt-0.5 block min-w-0 truncate text-[11.5px] text-[var(--faint)]">{sub}</span>}
          </span>
        </span>
        {action.mode === "flyout" ? (
          <div
            className="absolute bottom-full z-20 hidden items-center gap-0.5 whitespace-nowrap rounded-t-[var(--r-ctl)] px-1.5 pb-1.5 pt-1 group-data-[hover]:flex"
            style={{ ...actionStyle(action), background: `linear-gradient(${on ? "var(--accw)" : "var(--hover)"}, ${on ? "var(--accw)" : "var(--hover)"}), var(--panel)` }}
          >{buttons}</div>
        ) : (
          <div className={`row-acts absolute inset-y-0 hidden items-center gap-0.5 group-data-[hover]:flex ${on ? "is-sel" : ""}`} style={actionStyle(action)}>{buttons}</div>
        )}
      </td>
      <td className="py-2 pr-3"><StatusText st={statuses.get(clean(item.Path))} /></td>
      <td className="hidden whitespace-nowrap py-2 text-[var(--text-3)] @[760px]:table-cell">{item.ModTime ? formatDate(item.ModTime) : ""}</td>
      <td className="tnum whitespace-nowrap py-2 text-right text-[var(--text-2)] @max-[660px]:!pr-4"><SizeText item={item} size={size} /></td>
      <td className="hidden py-2.5 pl-6 text-[var(--text-3)] @[660px]:table-cell">{typeText(item.Name, item.IsDir)}</td>
    </tr>
  );
}

function Tile(p: RowProps) {
  const { item, statuses, sizeOf, selected, selecting } = p;
  const on = selected.has(item.Path);
  const size = sizeOf(item);
  return (
    <button
      data-path={item.Path}
      data-copy={item.Name}
      aria-label={item.Name}
      aria-pressed={on}
      data-hoverable
      {...useClicks(p)}
      className="animate-item group relative flex min-w-0 select-none flex-col items-center gap-1.5 rounded-[var(--r-inner)] px-1 pb-2.5 pt-3"
    >
      {selecting && <span className="absolute left-2 top-2 z-10"><span aria-hidden className={`flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded-[var(--r-sm)] border ${on ? "border-[var(--acc)] bg-[var(--acc)]" : "border-[var(--edge-strong)]"}`}>{on && <Check size={8} strokeWidth={4} className="text-[var(--onacc)]" />}</span></span>}
      <span className={`flex h-[64px] w-[64px] items-center justify-center rounded-[var(--r-win)] transition-colors ${on ? "bg-[var(--accw)]" : "group-data-[hover]:bg-[var(--soft)]"}`}>
        <FileIcon name={item.Name} isDir={item.IsDir} size={item.IsDir ? 46 : 50} />
      </span>
      <span className={`mt-0.5 line-clamp-2 max-w-full break-words rounded-[var(--r-sm)] px-1.5 text-center text-[12.5px] leading-tight ${on ? "bg-[var(--acc)] text-[var(--onacc)]" : "text-[var(--text)]"}`}>{item.Name}</span>
      {typeof size === "number" && size > 0 && <span className="tnum text-[11px] text-[var(--text-3)]">{formatBytes(size)}</span>}
      <StatusText st={statuses.get(clean(item.Path))} small />
    </button>
  );
}

function Columns({ columns, onDrag, ...row }: Omit<RowProps, "item" | "list"> & { onDrag: (e: React.MouseEvent<HTMLElement>) => void; columns: Array<{ path: string; name: string; groups: Group[] | null }> }) {
  const { statuses, sizeOf, selected, selecting, onPick, onOpen, onMenu } = row;
  const scroller = useRef<HTMLDivElement>(null);
  const last = columns[columns.length - 1]?.path;
  useEffect(() => {
    const el = scroller.current;
    if (el) el.scrollLeft = el.scrollWidth;
  }, [last]);
  return (
    <div ref={scroller} className="flex min-h-0 flex-1 overflow-x-auto" data-testid="drive-files">
      {columns.map((c, n) => {
        const next = columns[n + 1] && clean(columns[n + 1].path);
        const count = c.groups?.reduce((a, g) => a + g.items.length, 0);
        return (
          <div key={c.path} onMouseDown={onDrag} className="w-[250px] shrink-0 overflow-y-auto border-r border-[var(--line)] p-2">
            <div className="flex justify-between px-2 pb-2 pt-1">
              <span className="truncate text-[12px] text-[var(--mut)]">{c.name}</span>
              <span className="shrink-0 text-[9.5px] text-[var(--faint)]">{count ?? ""}</span>
            </div>
            {!c.groups && <div className="px-2"><BusyLine kind="load-folder" /></div>}
            {count === 0 && <div className="px-2 py-2 text-[11px] text-[var(--faint)]">Empty</div>}
            {c.groups?.map((g) => (
              <Fragment key={g.key}>
                {g.label && <div className="px-2 pb-1 pt-2.5 text-[12px] text-[var(--faint)]">{g.label} · {g.items.length}</div>}
                {(g.items.slice(0, PAGE) as DriveItem[]).map((i) => {
                  const active = i.IsDir && clean(i.Path) === next;
                  const picked = selected.has(i.Path);
                  const on = picked || (active && !selecting);
                  const within = g.items as DriveItem[];
                  const st = statuses.get(clean(i.Path));
                  const size = sizeOf(i);
                  return (
                    <button
                      key={i.Path}
                      data-path={i.Path}
                      data-copy={i.Name}
                      aria-label={i.Name}
                      aria-pressed={on}
                      data-hoverable
                      onClick={(e) => (i.IsDir && !selecting && !e.shiftKey && !e.metaKey && !e.ctrlKey ? onOpen(i) : onPick(i, e, within))}
                      onDoubleClick={() => { if (!i.IsDir && !selecting) onOpen(i); }}
                      onContextMenu={(e) => { e.preventDefault(); e.stopPropagation(); onMenu(e.clientX, e.clientY, i); }}
                      className={`flex w-full select-none items-center gap-2 rounded-[var(--r-ctl)] px-2 py-1.5 text-left ${on ? "bg-[var(--accw)]" : "data-[hover]:bg-[var(--soft)]"}`}
                    >
                      {selecting && <span aria-hidden className={`flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded-[var(--r-sm)] border ${picked ? "border-[var(--acc)] bg-[var(--acc)]" : "border-[var(--edge-strong)]"}`}>{picked && <Check size={8} strokeWidth={4} className="text-[var(--onacc)]" />}</span>}
                      <FileIcon name={i.Name} isDir={i.IsDir} size={i.IsDir ? 16 : 17} />
                      <span className={`min-w-0 flex-1 text-[12.5px] ${FADE_NAME} ${on ? "font-semibold text-[var(--acc)]" : "text-[var(--ink)]"}`}>{i.Name}</span>
                      {st && <i role="img" aria-label={st.text} data-tip={st.text} className="h-2 w-2 shrink-0 rounded-[3px]" style={{ background: KIND_COLOR[st.kind] }} />}
                      {typeof size === "number" && size > 0 && <span className="tnum shrink-0 text-[10px] text-[var(--faint)]">{formatBytes(size)}</span>}
                      {i.IsDir && <ChevronRight size={12} className={`shrink-0 ${active ? "text-[var(--acc)]" : "text-[var(--faint)]"}`} />}
                    </button>
                  );
                })}
              </Fragment>
            ))}
          </div>
        );
      })}
      <div className="min-w-[24px] flex-1" />
    </div>
  );
}

export function StatusText({ st, small }: { st?: FolderStatus; small?: boolean }) {
  if (!st) return null;
  return (
    <span className={`flex min-w-0 max-w-full items-center gap-2 ${small ? "text-[11px]" : "text-[13px]"} text-[var(--mut)]`} title={KIND_LABEL[st.kind]}>
      <i aria-hidden className="h-2 w-2 shrink-0 rounded-[3px]" style={{ background: KIND_COLOR[st.kind] }} />
      <span className="truncate">{st.text}</span>
    </span>
  );
}
