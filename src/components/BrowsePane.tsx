import { LinkFolderActions } from "./projects/CopyToDropbox";
import { marqueeRadii } from "../lib/marquee";
import { matches } from "../lib/shortcuts";
import { CopyButton, copyAndTell } from "./ui/CopyText";
import { Fragment, memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { PaneGlyph } from "./ui/PaneGlyph";
import { Dialog } from "./ui/Dialog";
import { CheckSquare, TextSearch, ChevronUp, X as XIcon, Download, Upload, Loader2, AlertCircle, List as ListIcon, LayoutGrid, Columns3, RefreshCw, Star, ChevronDown, ChevronLeft, ChevronRight, Check, Play, Eye, FolderSearch, FolderOpen, FileSearch, FileUp, FolderUp, ArrowUp, ArrowDown, FolderTree, Trash2, Calculator, Copy, Pause, HardDrive, Link2, FolderPlus, MoreHorizontal, Tag, Layers, FolderInput, ArrowDownUp, Users, X, Scale, Share2 } from "lucide-react";
import { pickOpen } from "../store/file-picker";
import { useApp, type Section, type ReviewTarget } from "../store/app";
import { isVideo, isPreviewable, extOf } from "../lib/review";
import { useIndex, sliceKey } from "../store/index-store";
import { useBrowse, browseKey, browseSearchKey, browseRecentKey } from "../store/browse";
import { useTransfers } from "../store/transfers";
import { useToasts } from "../store/toast";
import { starredList, useStarred } from "../store/starred";
import { useSelection, totalSelectedCount, totalSelectedSize, selectedDriveCount, type SelectedItem } from "../store/selection";
import { usePreview } from "../store/preview";
import { useHighlight } from "../store/highlight";
import { findMatches, nextBuffer, typeAheadMatch } from "../lib/type-ahead";
import { useVisited } from "../store/visited";
import { useNewFolders } from "../lib/use-new-folders";
import { useHistory } from "../store/history";
import { useSearch } from "../store/search";
import { useSettings } from "../store/settings";
import { useAccountMeta, accountLabel } from "../store/account-meta";
import { providerName, ProviderIcon } from "./icons";
import { Skeleton, EmptyState } from "./ui";
import { ConfirmSizeDialog, type SizedFolder } from "./projects/ConfirmSizeDialog";
import { ShareToNotion, type SharedItem } from "./projects/ShareToNotion";
import { NotionIcon } from "./icons";
import { ContextMenu, type MenuItem } from "./ui/ContextMenu";
import { FileIcon } from "./ui/FileIcon";
import { MorphPopover } from "./ui/MorphPopover";
import { useRowHover } from "../lib/use-row-hover";
import { useActionMode, actionStyle } from "../lib/use-action-mode";
import { createPortal } from "react-dom";
import { useFolderStatus, FOLDER_STATUS_META, FOLDER_STATUS_ORDER, type FolderStatus } from "../store/folder-status";
import { StatusBadge } from "./ui/StatusBadge";
import { DownloadBadge } from "./ui/DownloadBadge";
import { useDownloadStatusMap, type DlStatus } from "../lib/download-status";
import { SharePopover } from "./SharePopover";
import { ShareDialog } from "./ShareDialog";
import { MoveDialog } from "./MoveDialog";
import { typeText, fileType } from "../lib/file-types";
import { formatBytes, formatDate } from "../lib/format";
import { sortItems, groupItems, DEFAULT_SORT, type SortField, type SortState, type GroupBy } from "../lib/sort";
import { computeVirtualRange, nextRowHeight } from "../lib/virtual-rows";
import type { RcItem } from "../lib/rc/browse";
import { createFolder } from "../lib/rc/browse";
import { deleteItem, moveItem } from "../lib/tauri/commands";
import { nameClash } from "../lib/folder-name";
import type { Account, DownloadItem } from "../lib/tauri/commands";
import { pickDownloadDest } from "../lib/ingest";
import { openShortcutFolder, downloadShortcutFolder } from "../lib/drive-link";
import { loadJson, saveJson } from "../lib/persisted";
import { showError } from "../store/error-dialog";
import { UploadScene, type Delivery } from "./ui/UploadScene";
import { deliveryProgress } from "../lib/upload-delivery";
import { canWriteHere } from "../lib/drive-root";
import { BusyLine } from "./ui/BusyLine";

export const SORT_KEY = "browse_sort";
export const GROUP_KEY = "browse_group";
export const VIEW_KEY = "browse_view";
const PREVIEW_KEY = "browse_preview";
const EMPTY: RcItem[] = [];
/** How long a deleted row's red flash + bounce-out runs before it leaves the list (.animate-vanish). */
const VANISH_MS = 520;

/** Replace the browser's default drag image (a snapshot of the whole row) with a
 *  compact name pill, so an in-app drag shows just what's being moved. */
function setDragGhost(e: React.DragEvent, name: string) {
  const el = document.createElement("div");
  el.textContent = name;
  el.style.cssText =
    "position:fixed;top:-1000px;left:-1000px;max-width:280px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;" +
    "padding:6px 12px;border-radius:9px;background:var(--card);border:1px solid var(--line2);" +
    "font:600 12.5px -apple-system,system-ui,sans-serif;color:var(--ink);box-shadow:var(--shadow-lg);pointer-events:none;z-index:9999;";
  document.body.appendChild(el);
  try { e.dataTransfer.setDragImage(el, 14, 16); } catch { /* WKWebView may ignore */ }
  setTimeout(() => el.remove(), 0);
}

/** Base clipping for a single-line name (no ellipsis). */
export const NAME_CLIP = "min-w-0 overflow-hidden whitespace-nowrap";
/** Right-edge fade mask - applied ONLY when the name is actually clipped (see
 *  useOverflowFade), so short names never fade. Both props for WKWebView. */
export const FADE_MASK =
  "[mask-image:linear-gradient(to_right,#000_calc(100%-1.5rem),transparent)] [-webkit-mask-image:linear-gradient(to_right,#000_calc(100%-1.5rem),transparent)]";
/** Columns view: content-sized names still want fade-on-overflow; the mask there
 *  is harmless because the size meta sits in its own shrink-0 cell after it. */
export const FADE_NAME = `${NAME_CLIP} ${FADE_MASK}`;

/** True while `ref`'s element is horizontally clipped (scrollWidth > clientWidth).
 *  Lets a name fade only when it overflows, keeping the size/status badge right
 *  next to the text otherwise. */
export function useOverflowFade<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [over, setOver] = useState(false);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const check = () => setOver(el.scrollWidth - el.clientWidth > 1);
    check();
    const ro = new ResizeObserver(check);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, over] as const;
}

/** Explorer view mode - Finder-style columns, a flat list, or a grid of cards. */
export type ViewMode = "columns" | "list" | "grid";
export function loadView(): ViewMode {
  const v = loadJson<ViewMode>(VIEW_KEY, "list");
  return v === "columns" || v === "grid" ? v : "list";
}
const EMPTY_STARS: string[] = [];

/** Restore the persisted sort (field + direction + folders-first), falling back to the default. */
export function loadSort(): SortState {
  const p = loadJson<Partial<SortState>>(SORT_KEY, {});
  const fields: SortField[] = ["name", "size", "modified", "type"];
  if (fields.includes(p.field as SortField) && (p.dir === "asc" || p.dir === "desc")) {
    return { field: p.field as SortField, dir: p.dir, foldersFirst: p.foldersFirst !== false };
  }
  return DEFAULT_SORT;
}

const SECTION_TITLE: Record<Section, string> = {
  all: "All Files",
  recent: "Recent",
  starred: "Starred",
  shared: "Shared with me",
};

/** A folder's size: instant from the index, computed on demand, or unknown. */
type FolderSizeState =
  | { kind: "known"; bytes: number }
  | { kind: "loading" }
  | { kind: "indexing" }
  | { kind: "error" }
  | { kind: "unknown" };

/** Size cell: instant from the index, a spinner while computing, or a
 *  "Calculate" action for folders whose size we don't auto-compute (shared).
 *  Shared between list and grid views so both stay in sync. */
function SizeCell({ item, folderSize, onCalcSize }: { item: RcItem; folderSize: FolderSizeState; onCalcSize: (p: string) => void }) {
  if (!item.IsDir) return <>{item.Size > 0 ? formatBytes(item.Size) : <span className="text-[var(--text-3)]">·</span>}</>;
  if (folderSize.kind === "known") return <>{folderSize.bytes > 0 ? formatBytes(folderSize.bytes) : <span className="text-[var(--text-3)]">·</span>}</>;
  if (folderSize.kind === "loading") return <Loader2 size={13} className="inline animate-spin text-[var(--text-3)]" />;
  if (folderSize.kind === "indexing") return <BusyLine kind="index" className="max-w-full justify-end text-[11.5px]" />;
  return (
    <button
      onClick={() => onCalcSize(item.Path)}
      data-tip={folderSize.kind === "error" ? "Retry sizing" : "Calculate size"}
      className="-mr-1.5 rounded-[var(--r-sm)] px-1.5 py-0.5 text-xs text-[var(--text-3)] hover:bg-[var(--hover)] hover:text-[var(--accent)]"
    >
      {folderSize.kind === "error" ? "Retry" : "Calculate"}
    </button>
  );
}

/** Small corner badge on a folder's icon: a filled dot once something inside
 *  it has been downloaded, or a plain dot once it's just been opened. Shared
 *  between list and grid views so both stay in sync. */
function FolderBadge({ hasDownloads, visited }: { hasDownloads: boolean; visited: boolean }) {
  if (hasDownloads) {
    return (
      <span
        data-tip="Has downloads"
        className="absolute -bottom-0.5 -right-0.5 flex h-3.5 w-3.5 items-center justify-center rounded-full bg-[var(--dl)] ring-2 ring-[var(--surface)]"
      >
        <Check size={8} strokeWidth={3} className="text-white" />
      </span>
    );
  }
  if (visited) {
    return (
      <span
        data-tip="Opened"
        className="absolute -bottom-0.5 -right-0.5 h-2.5 w-2.5 rounded-full bg-[var(--text-3)] ring-2 ring-[var(--surface)]"
      />
    );
  }
  return null;
}

/** Section header shown above a group of items in the grid (and list via a
 *  spanning row) when grouping is on. */
export function GroupHeader({ label, count }: { label: string; count: number }) {
  return (
    <div className="flex items-center gap-2 pb-1.5 pt-4">
      <span className=" text-[12px] text-[var(--faint)]">{label}</span>
      <span className=" text-[10px] text-[var(--faint)]">· {count}</span>
      <span className="h-px flex-1 bg-[var(--line)]" />
    </div>
  );
}

/** Stable-callback props every row/grid-item shares - identical shape so both
 * FileRow and FileGridItem can take the same object. */
interface RowActions {
  toggle: (p: string, shiftKey?: boolean, list?: RcItem[]) => void;
  openFolder: (p: string) => void;
  /** Open a folder ROW: routes a Drive folder-shortcut to its id-rooted linked
   *  folder, else navigates by path. Use for folder clicks (openFolder is still
   *  used for path-only nav like breadcrumbs). */
  openDir: (item: RcItem) => void;
  /** Click on a row / card (not its checkbox or buttons). Single-click mode:
   *  open folder / show file. Default: select just this item (⌘/Ctrl adds,
   *  Shift selects a range) and show it in the details panel. */
  click: (item: RcItem, e: { shiftKey: boolean; metaKey: boolean; ctrlKey: boolean }, list?: RcItem[]) => void;
  /** Double-click: open a folder, preview a file. */
  dblClick: (item: RcItem) => void;
  /** Single-click a file: show it in the right preview panel. */
  focus: (item: RcItem) => void;
  /** Lightweight preview overlay (from the panel / actions). */
  openPreview: (item: RcItem) => void;
  /** Right-click → Review: the full reviewer screen. */
  openReview: (item: RcItem) => void;
  download: (item: RcItem) => void;
  /** Open the copy/share-link popover for this item. */
  share: (item: RcItem, anchor: { x: number; y: number }) => void;
  indexFolder: (p: string) => void;
  calcSize: (p: string) => void;
  toggleStar: (item: RcItem) => void;
  deleteOne: (item: RcItem) => void;
  contextMenu: (x: number, y: number, item: RcItem) => void;
  /** In-app drag-to-move/copy. dragStart records the dragged item; dragOverFolder
   *  returns true (and highlights) when `folder` is a valid drop target; drop
   *  performs the move (copy=true on ⌥/Alt); dragEnd clears state. */
  dragStart: (item: RcItem) => void;
  dragEnd: () => void;
  dragOverFolder: (folder: RcItem) => boolean;
  drop: (folder: RcItem, copy: boolean) => void;
}

function folderSizeEqual(a: FolderSizeState, b: FolderSizeState): boolean {
  if (a.kind !== b.kind) return false;
  return a.kind === "known" && b.kind === "known" ? a.bytes === b.bytes : true;
}

/**
 * The selection bar, portalled + fixed so the file panel's rounded clip can't
 * cut it off: centred under the anchor (the file list) and clamped inside the
 * window, so on a narrow pane it simply overhangs the neighbouring panels. Moves up when the
 * Transfers drawer is docked along the bottom beneath it (--dock-lift, set by DownloadsDock).
 */
export function FloatingBar({ anchorRef, z, children }: { anchorRef: React.RefObject<HTMLElement | null>; z: number; children: React.ReactNode }) {
  const barRef = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; bottom: number } | null>(null);
  useLayoutEffect(() => {
    const place = () => {
      const a = anchorRef.current;
      const b = barRef.current;
      if (!a || !b) return;
      const r = a.getBoundingClientRect();
      const w = b.offsetWidth;
      const centre = r.left + r.width / 2;
      const left = Math.max(16, Math.min(centre - w / 2, window.innerWidth - w - 16));
      const bottom = Math.max(16, window.innerHeight - r.bottom + 16);
      setPos((p) => (p && p.left === left && p.bottom === bottom ? p : { left, bottom }));
    };
    place();
    const ro = new ResizeObserver(place);
    if (anchorRef.current) ro.observe(anchorRef.current);
    if (barRef.current) ro.observe(barRef.current);
    window.addEventListener("resize", place);
    return () => {
      ro.disconnect();
      window.removeEventListener("resize", place);
    };
  });
  return createPortal(
    <div
      ref={barRef}
      className="ui-pop animate-pop fixed flex h-[48px] items-center gap-0.5 whitespace-nowrap !rounded-[var(--r-win)] p-[6px]"
      style={{ zIndex: z, left: pos?.left ?? -9999, bottom: pos?.bottom ?? 16, marginBottom: "var(--dock-lift, 0px)", visibility: pos ? "visible" : "hidden" }}
    >
      {children}
    </div>,
    document.body,
  );
}


export function BrowsePane({ account, section, path, onNavigate }: { account: Account; section: Section; path: string; onNavigate?: (section: Section, path: string) => void }) {
  const setView = useApp((s) => s.setView);
  const canGoBack = useApp((s) => s.back.length > 0);
  const canGoForward = useApp((s) => s.forward.length > 0);
  const goBack = useApp((s) => s.goBack);
  const goForward = useApp((s) => s.goForward);
  const openReview = useApp((s) => s.openReview);
  // Embedded mode (e.g. the Shared Drive slide-over): navigation is handled by the
  // host via onNavigate so it stays inside the panel instead of switching the
  // whole app's view. When absent, navigate the global view as usual.
  const embedded = !!onNavigate;
  const navigate = useCallback(
    (sec: Section, p: string) => {
      if (onNavigate) onNavigate(sec, p);
      else setView({ kind: "browse", accountId: account.id, section: sec, path: p });
    },
    [onNavigate, setView, account.id],
  );
  const entry = useIndex((s) => s.byAccount[account.id]);
  const enqueue = useTransfers((s) => s.enqueue);
  // Active downloads for THIS account - powers the status-footer "N DOWNLOADING".
  const toast = useToasts((s) => s.push);
  const q = useSearch((s) => s.q);
  const starred = useStarred((s) => s.byAccount[account.id]) ?? EMPTY_STARS;
  const toggleStar = useStarred((s) => s.toggle);
  const folderStatusMap = useFolderStatus((s) => s.byAccount[account.id]);
  const setFolderStatus = useFolderStatus((s) => s.set);
  // Live transfer status per source path (Downloading %/Downloaded/Failed/…),
  // so a file/folder shows its download state right here in the browser.
  const dlStatusMap = useDownloadStatusMap(account.id);

  // Folder badges: "visited" (opened at least once) persists across restarts;
  // "has downloads" is derived from history rather than stored separately, so
  // it can never drift from what was actually downloaded.
  const visitedList = useVisited((s) => s.byAccount[account.id]) ?? EMPTY_STARS;
  const visitedSet = useMemo(() => new Set(visitedList), [visitedList]);
  // "New" tag: a folder you haven't opened that's new here - made in FDM, or new on the drive
  // since FDM last looked (the same folders Recent Folders lists). Opening it clears the tag.
  const freshList = useVisited((s) => s.fresh[account.id]) ?? EMPTY_STARS;
  const { groups: newGroups } = useNewFolders();
  const newSet = useMemo(() => {
    const set = new Set(freshList);
    for (const g of newGroups) if (g.account.id === account.id) for (const f of g.folders) set.add(f.Path);
    return set;
  }, [freshList, newGroups, account.id]);
  const isNewFolder = (it: RcItem) => it.IsDir && newSet.has(it.Path) && !visitedSet.has(it.Path);
  // The folder just made: a short bounce + flash once it lands in the list.
  const [popPath, setPopPath] = useState<string | null>(null);
  // Items being deleted: a red flash and a bounce-out before they leave the list.
  const [vanishing, setVanishing] = useState<Set<string>>(() => new Set());
  const historyItems = useHistory((s) => s.items);
  const downloadedPaths = useMemo(() => {
    const set = new Set<string>();
    for (const h of historyItems) {
      if (h.accountId === account.id && h.status === "success" && h.item?.path) set.add(h.item.path);
    }
    return set;
  }, [historyItems, account.id]);
  const folderHasDownloads = (folderPath: string) => {
    if (downloadedPaths.has(folderPath)) return true;
    const prefix = `${folderPath}/`;
    for (const p of downloadedPaths) {
      if (p.startsWith(prefix)) return true;
    }
    return false;
  };
  const displayLabel = accountLabel(useAccountMeta((s) => s.byId[account.id]?.label), account);

  // Selection lives in a global store keyed by drive, so it PERSISTS across
  // folder and drive navigation - you can build up a selection across drives
  // and download it all at once.
  const selectionForAccount = useSelection((s) => s.byAccount[account.id]);
  const selected = useMemo(() => new Set(Object.keys(selectionForAccount ?? {})), [selectionForAccount]);
  const lastToggledPath = useRef<string | null>(null);
  const [view, setViewMode] = useState<ViewMode>(loadView);
  const [showPreview, setShowPreview] = useState<boolean>(() => loadJson<boolean>(PREVIEW_KEY, true));
  // Keep the panel mounted through its closing slide, then drop it.
  const [previewMounted, setPreviewMounted] = useState(showPreview);
  useEffect(() => {
    if (showPreview) {
      setPreviewMounted(true);
      return;
    }
    const t = window.setTimeout(() => setPreviewMounted(false), 400);
    return () => window.clearTimeout(t);
  }, [showPreview]);
  useEffect(() => { saveJson(PREVIEW_KEY, showPreview); }, [showPreview]);
  const grid = view === "grid";
  const columns = view === "columns";
  useEffect(() => { saveJson(VIEW_KEY, view); }, [view]);
  // Right preview panel target: the last single-clicked item (file or folder).
  // Cleared on folder navigation so the panel reflects where you are.
  const [focused, setFocused] = useState<RcItem | null>(null);
  useEffect(() => { setFocused(null); }, [path, section, account.id]);
  const [sort, setSort] = useState<SortState>(loadSort);
  const [groupBy, setGroupBy] = useState<GroupBy>(() => {
    const g = loadJson<GroupBy>(GROUP_KEY, "none");
    return g === "type" || g === "date" || g === "size" ? g : "none";
  });
  useEffect(() => { saveJson(GROUP_KEY, groupBy); }, [groupBy]);
  const [groupOpen, setGroupOpen] = useState(false);
  const [uploadOpen, setUploadOpen] = useState(false);
  // Drag-and-drop upload target while an OS drag hovers the browser: null = not
  // dragging, "" = the current folder (empty area), else the hovered folder's
  // path. Drives the drop highlight + where a dropped file/folder uploads to.
  const [dropTarget, setDropTarget] = useState<string | null>(null);
  const dropTargetRef = useRef<string | null>(null);

  // List-view virtualization: a folder full of raw footage can hold thousands
  // of files, and rendering every row as a real DOM node is exactly what was
  // freezing the app on large folders. Only the rows in (or near) the
  // viewport are ever mounted - see the `computeVirtualRange` call below.
  const bodyRef = useRef<HTMLDivElement>(null);
  // The file panel (exists in list, grid AND columns views) - anchors the selection bar.
  const filePanelRef = useRef<HTMLDivElement>(null);
  const uploadBtnRef = useRef<HTMLButtonElement>(null);
  const groupBtnRef = useRef<HTMLButtonElement>(null);
  useRowHover();
  // Outer view container (list/grid/columns) - the drag-drop hit-test zone, so a
  // drop works in every view, not just the virtualized list body.
  const viewRef = useRef<HTMLDivElement>(null);
  const scrollRaf = useRef<number | null>(null);
  const [scrollTop, setScrollTop] = useState(0);
  const [viewportH, setViewportH] = useState(0);
  const [rowHeight, setRowHeight] = useState(50); // corrected once a real row is measured below

  useEffect(() => {
    const el = bodyRef.current;
    if (!el) return;
    const onScroll = () => {
      if (scrollRaf.current != null) return;
      scrollRaf.current = requestAnimationFrame(() => {
        scrollRaf.current = null;
        setScrollTop(el.scrollTop);
      });
    };
    const ro = new ResizeObserver(() => setViewportH(el.clientHeight));
    el.addEventListener("scroll", onScroll, { passive: true });
    ro.observe(el);
    setViewportH(el.clientHeight);
    return () => {
      el.removeEventListener("scroll", onScroll);
      ro.disconnect();
      if (scrollRaf.current != null) cancelAnimationFrame(scrollRaf.current);
    };
  }, []);

  // Persist sort field + direction + folders-first so it sticks across sessions.
  useEffect(() => {
    saveJson(SORT_KEY, sort);
  }, [sort]);

  // Live, server-side Search + Recent - the "like the web" path. We NEVER crawl an
  // account into a local index automatically (Drive's "Shared with me" alone is
  // tens of TB). Search asks the provider directly (Drive files.list / Dropbox
  // search_v2); Recent uses Drive's modifiedTime sort. The store debounces the
  // outbound request and caches results per query, so typing fast doesn't fire
  // a request per keystroke and re-visiting a query is instant.
  const searching = q.trim().length > 0;
  const showingRecent = section === "recent" && !searching;
  const dropboxRecent = showingRecent && account.provider === "dropbox";
  const resultKey = searching ? browseSearchKey(account.id, q.trim()) : browseRecentKey(account.id);
  const serverItems = useBrowse((s) => (searching || showingRecent ? s.searchResults[resultKey] : undefined)) ?? EMPTY;
  const serverResultLoading = useBrowse((s) => s.searchLoading[resultKey]) ?? false;
  const serverResultError = useBrowse((s) => s.searchErrors[resultKey]);
  const serverState: "idle" | "loading" | "error" | "dropbox-recent" = !(searching || showingRecent)
    ? "idle"
    : dropboxRecent
      ? "dropbox-recent"
      : serverResultError
        ? "error"
        : serverResultLoading
          ? "loading"
          : "idle";

  useEffect(() => {
    if (dropboxRecent) return;
    if (searching) useBrowse.getState().search(account, q.trim());
    else if (showingRecent) useBrowse.getState().recent(account);
  }, [q, searching, showingRecent, dropboxRecent, account]);

  // The index stays in Rust (a big account's is tens of MB - shipping it here
  // froze the window). This screen reads the slice for the folder it shows,
  // plus facts merged from every slice loaded so far (`infos`).
  const indexReady = !!entry?.ready;
  const indexRev = entry?.rev ?? 0;
  const slice = useIndex((s) => s.slices[sliceKey(account.id, path)]);
  const infos = useIndex((s) => s.infos[account.id]);
  const status = entry?.status ?? "idle";
  useEffect(() => {
    if (!indexReady) return;
    // The open folder, plus its ancestors for the Columns view's earlier columns.
    const parts = path ? path.split("/") : [];
    for (let i = 0; i <= parts.length; i++) void useIndex.getState().loadSlice(account.id, parts.slice(0, i).join("/"));
  }, [account.id, path, indexReady, indexRev]);

  const browseSizes = useBrowse((s) => s.sizes);
  const aggOf = (p: string) => infos?.[p];
  // A folder is "indexed" once the crawl captured its subtree (facts or children present).
  const folderIndexed = (p: string) => !!(infos?.[p] || (p === path && slice?.children));

  // Folder-size resolution. Owned accounts are crawled once at link time, so the
  // index aggregate gives an instant size. Shared ("Shared with me") folders are
  // NOT in the index and intentionally NOT auto-walked - they can be enormous or
  // not owned - so they read "unknown" until the user calculates one on demand.
  // The folder being indexed right now (and anything inside it) shows that on its row.
  const indexingPath = status === "crawling" ? entry?.targetPath : undefined;
  const folderSizeState = (p: string): FolderSizeState => {
    if (indexingPath != null && (p === indexingPath || p.startsWith(`${indexingPath}/`))) return { kind: "indexing" };
    if (folderIndexed(p)) return { kind: "known", bytes: aggOf(p)?.size ?? 0 };
    const v = browseSizes[browseKey(account.id, p)];
    if (typeof v === "number") return { kind: "known", bytes: v };
    if (v === "loading") return { kind: "loading" };
    if (v === "error") return { kind: "error" };
    return { kind: "unknown" };
  };
  const calcSize = (p: string) => void useBrowse.getState().computeSize(account, p);

  const sizeOf = (i: RcItem): number => {
    if (!i.IsDir) return Math.max(0, i.Size);
    const st = folderSizeState(i.Path);
    return st.kind === "known" ? st.bytes : 0;
  };
  // A folder's size counts for sorting only once it's actually known - so
  // still-computing folders park stably at the bottom instead of jumping.
  const sizeKnownOf = (i: RcItem): boolean => (i.IsDir ? folderSizeState(i.Path).kind === "known" : true);
  // Folder date: index "latest file" if crawled, else the folder's own mod time
  // (instant from the live listing). Files use their own mod time.
  const dateOf = (i: RcItem) => (i.IsDir ? (aggOf(i.Path)?.latest || i.ModTime) : i.ModTime);
  // A folder's recursive file count, once the index has captured its subtree.
  const fileCountOf = (i: RcItem): number | undefined => (i.IsDir ? aggOf(i.Path)?.fileCount : undefined);
  // Recursive totals for a folder: ALL files + ALL subfolders anywhere beneath
  // it (not just direct children). Pulled from the crawl index; `indexed` is
  // false until the subtree has been captured (then the panel offers to index).
  const folderStats = (p: string): { files: number; folders: number; indexed: boolean } => {
    if (!folderIndexed(p)) return { files: 0, folders: 0, indexed: false };
    const info = aggOf(p);
    return { files: info?.fileCount ?? 0, folders: info?.folderCount ?? 0, indexed: true };
  };
  const indexFolder = (folderPath: string) => void useIndex.getState().indexFolder(account, folderPath);
  // Index several folders: the backend runs one crawl per account at a time, so
  // queue them - start the next once the previous settles. Stops on error or
  // when the user hits Stop on the indexing pill.
  const indexFolders = async (paths: string[]) => {
    const settled = () =>
      new Promise<void>((resolve) => {
        const busy = (st: ReturnType<typeof useIndex.getState>) => {
          const x = st.byAccount[account.id]?.status;
          return x === "crawling" || x === "loading";
        };
        if (!busy(useIndex.getState())) return resolve();
        const unsub = useIndex.subscribe((st) => {
          if (!busy(st)) {
            unsub();
            resolve();
          }
        });
      });
    const startedAt = Date.now();
    const stopped = () => (useIndex.getState().cancelledAt[account.id] ?? 0) >= startedAt;
    for (let i = 0; i < paths.length; i++) {
      await settled();
      if (stopped()) return;
      // Only an error from a crawl THIS queue started stops it (not a stale one).
      if (i > 0 && useIndex.getState().byAccount[account.id]?.status === "error") return;
      await useIndex.getState().indexFolder(account, paths[i]);
    }
  };

  // Delete (with confirm). Cloud deletes go to the provider Trash (recoverable).
  // pendingDelete holds one item (per-row trash) or many (selection-bar delete).
  const dropPath = useIndex((s) => s.dropPath);
  const [pendingDelete, setPendingDelete] = useState<RcItem[] | null>(null);
  // Right-click context menu (cursor-anchored, one item at a time).
  const [menu, setMenu] = useState<{ x: number; y: number; item: RcItem } | null>(null);
  // Background menu - right-clicking the empty space of a folder view.
  const [bgMenu, setBgMenu] = useState<{ x: number; y: number } | null>(null);
  // Marquee (click-drag rubber-band) selection rectangle, in viewport coords.
  // `leaving` drives the macOS-style fade-out on release.
  const [marquee, setMarquee] = useState<{ x0: number; y0: number; x1: number; y1: number; leaving?: boolean; card?: { l: number; t: number; r: number; b: number; radius: number } } | null>(null);
  const [share, setShare] = useState<{ item: RcItem; anchor: { x: number; y: number } } | null>(null);
  // The full Share dialog (people, roles, link access) - Drive and Dropbox accounts.
  // Folders whose size and file count are being sent to their Notion card.
  const [confirmSize, setConfirmSize] = useState<SizedFolder[] | null>(null);
  const [shareNotion, setShareNotion] = useState<SharedItem[] | null>(null);
  const notionOn = useSettings((s) => !!s.notionDbId);
  const [shareFull, setShareFull] = useState<RcItem | null>(null);
  const canShareFull = (account.provider === "drive" || account.provider === "dropbox") && !account.id.startsWith("dropboxlink_");
  const [moveItems, setMoveItems] = useState<RcItem[] | null>(null);
  const [newFolder, setNewFolder] = useState<string | null>(null);
  const [pendingNewName, setPendingNewName] = useState<string | null>(null);
  const [creatingFolder, setCreatingFolder] = useState(false);
  const submitNewFolder = async () => {
    const name = (newFolder ?? "").trim();
    if (creatingFolder) return;
    if (!name) {
      setNewFolder(null);
      return;
    }
    if (nameClash(items, name)) return; // the inline note says why
    setCreatingFolder(true);
    try {
      await createFolder(account, path, name);
      useVisited.getState().markFresh(account.id, path ? `${path}/${name}` : name);
      setNewFolder(null);
      // Once it shows up in the listing, scroll to it and flash it.
      setPendingNewName(name);
      await useBrowse.getState().ensure(account, path); // refresh so the new folder appears
    } catch (e) {
      useToasts.getState().push(`Couldn't create folder: ${e instanceof Error ? e.message : String(e)}`, "error");
    } finally {
      setCreatingFolder(false);
    }
  };
  // Delete feels instant: the items vanish (and the dialog closes) right away while the real
  // delete runs in the background. A toast says when it's done; anything that couldn't be
  // deleted comes back.
  function confirmDelete() {
    const list = pendingDelete;
    if (!list || list.length === 0) return;
    const acct = account;
    const browse = useBrowse.getState();
    // The rows flash red and bounce out, then leave the list (the real delete runs behind).
    const paths = list.map((it) => it.Path);
    setVanishing(new Set(paths));
    window.setTimeout(() => {
      browse.hidePaths(acct.id, paths);
      setVanishing(new Set());
    }, VANISH_MS);
    useSelection.getState().clearAccount(acct.id);
    setPendingDelete(null);
    const label = list.length === 1 ? list[0].Name : `${list.length} items`;
    const toasts = useToasts.getState();
    const tid = toasts.push(`Deleting ${label}…`, "loading", 0);
    // Start once the rows have bounced out, so a quick delete can't cut the animation short.
    window.setTimeout(() => void (async () => {
      let ok = 0;
      const fails: string[] = [];
      for (const it of list) {
        try {
          await deleteItem(acct.id, it.Path, it.IsDir);
          dropPath(acct.id, it.Path);
          const folder = it.Path.includes("/") ? it.Path.slice(0, it.Path.lastIndexOf("/")) : "";
          useBrowse.getState().forgetPaths(acct.id, folder, [it.Path]);
          ok++;
        } catch (e) {
          useBrowse.getState().unhidePaths(acct.id, [it.Path]);
          fails.push(`${it.Name}: ${e instanceof Error ? e.message : String(e)}`);
        }
      }
      const done = list.length === 1 ? list[0].Name : `${ok} item${ok > 1 ? "s" : ""}`;
      if (fails.length === 0) toasts.update(tid, `Deleted ${done} (moved to Trash)`, "success");
      else {
        const why = `Couldn't delete ${fails[0]}${fails.length > 1 ? ` (+${fails.length - 1} more)` : ""}`;
        toasts.update(tid, ok ? `Deleted ${done} · ${why}` : why, "error", 7000);
      }
    })(), VANISH_MS);
  }
  const reviewTarget = (i: RcItem): ReviewTarget => ({ path: i.Path, name: i.Name, fileId: i.ID ?? "", size: sizeOf(i), ext: extOf(i.Name), modTime: i.ModTime });

  // Marquee selection: drag on empty space (list, grid, OR columns) to rubber-band
  // select. Holding Shift/Cmd adds to the existing selection. Hit-tests rendered
  // items by their DOM rects within the container the drag started in.
  const startMarquee = (e: React.MouseEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    const t = e.target as HTMLElement;
    if (t.closest("[data-row],[data-item],button,input,a,thead")) return; // real interaction
    const container = e.currentTarget;
    e.preventDefault(); // don't start a native text selection
    const prevUserSelect = document.body.style.userSelect;
    document.body.style.userSelect = "none";
    const additive = e.shiftKey || e.metaKey;
    const base = additive ? Object.values(useSelection.getState().byAccount[account.id] ?? {}) : [];
    // Resolve any hit path to its RcItem across ALL loaded listings of this
    // account (so the Columns view's ancestor columns resolve too).
    const byPath = new Map<string, RcItem>();
    const allListings = useBrowse.getState().listings;
    const prefix = `${account.id} `;
    for (const k in allListings) if (k.startsWith(prefix)) for (const it of allListings[k] ?? []) byPath.set(it.Path, it);
    for (const it of items) byPath.set(it.Path, it);
    // Keep the rectangle (and hit-test) inside the file section - never spill
    // over the sidebar or the preview panel.
    const cr = container.getBoundingClientRect();
    // The rounded card the list sits in: the rectangle is clipped to its corners, not just its sides.
    let cardEl: HTMLElement | null = container;
    while (cardEl && parseFloat(getComputedStyle(cardEl).borderTopLeftRadius) === 0) cardEl = cardEl.parentElement;
    const cardBox = cardEl?.getBoundingClientRect();
    const card = cardBox ? { l: cardBox.left, t: cardBox.top, r: cardBox.right, b: cardBox.bottom, radius: parseFloat(getComputedStyle(cardEl!).borderTopLeftRadius) } : undefined;
    const clampX = (v: number) => Math.max(cr.left, Math.min(v, cr.right));
    const clampY = (v: number) => Math.max(cr.top, Math.min(v, cr.bottom));
    const sx = clampX(e.clientX), sy = clampY(e.clientY);
    let moved = false;
    const onMove = (ev: MouseEvent) => {
      if (Math.abs(ev.clientX - sx) < 4 && Math.abs(ev.clientY - sy) < 4) return; // ignore jitter
      moved = true;
      ev.preventDefault();
      window.getSelection()?.removeAllRanges();
      const cx = clampX(ev.clientX), cy = clampY(ev.clientY);
      const x0 = Math.min(sx, cx), y0 = Math.min(sy, cy);
      const x1 = Math.max(sx, cx), y1 = Math.max(sy, cy);
      setMarquee({ x0, y0, x1, y1, card });
      const hits: SelectedItem[] = [];
      container.querySelectorAll<HTMLElement>("[data-path]").forEach((el) => {
        const r = el.getBoundingClientRect();
        if (r.right > x0 && r.left < x1 && r.bottom > y0 && r.top < y1) {
          const it = byPath.get(el.dataset.path!);
          if (it) hits.push({ item: it, size: sizeOf(it) });
        }
      });
      useSelection.getState().setAccount(account.id, [...base, ...hits]);
    };
    const onUp = () => {
      // Fade the rectangle out (macOS-style) instead of snapping it away.
      if (moved) {
        setMarquee((m) => (m ? { ...m, leaving: true } : null));
        setTimeout(() => setMarquee(null), 340);
      } else {
        setMarquee(null);
      }
      document.body.style.userSelect = prevUserSelect;
      // A plain click on empty space (no drag) clears the selection AND the
      // focus, so the preview panel falls back to the current folder.
      if (!moved && !additive) { useSelection.getState().clearAccount(account.id); setFocused(null); }
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  };

  // In-app drag-to-move/copy. The dragged item lives in a ref (available during
  // dragover, unlike dataTransfer); `moveOver` is the folder path being hovered
  // (drives the drop highlight). Move/copy is server-side on Drive/Dropbox.
  const draggedRef = useRef<RcItem | null>(null);
  // True while an IN-APP drag (move/copy) is in flight. On macOS WKWebView an
  // element drag is a native drag session that comes through the OS drag handler
  // (HTML5 dragover/drop don't fire), so the OS handler routes to MOVE while this
  // is set - highlight the hovered folder, suppress the upload overlay, and move
  // on drop. `moveTargetRef` holds the valid folder path currently under cursor.
  const inAppDragRef = useRef(false);
  const moveTargetRef = useRef<string | null>(null);
  // Can the dragged item be dropped into folder `fp` (path-only, for the OS
  // handler which only has the path string)?
  const canDropOnPath = (fp: string): boolean => {
    const d = draggedRef.current;
    if (!d || d.Path === fp) return false;
    if (d.IsDir && (fp === d.Path || fp.startsWith(`${d.Path}/`))) return false;
    return fp !== parentOf(d.Path);
  };
  async function performMoveToPath(dstDir: string, copy: boolean) {
    const d = draggedRef.current;
    draggedRef.current = null;
    inAppDragRef.current = false;
    moveTargetRef.current = null;
    setMoveOver(null);
    if (!d || !canDropOnPath(dstDir)) return;
    try {
      await moveItem(account.id, d.Path, dstDir, d.IsDir, copy);
      if (!copy) dropPath(account.id, d.Path);
      void useBrowse.getState().ensure(account, parentOf(d.Path));
      void useBrowse.getState().ensure(account, dstDir);
      useSelection.getState().clearAccount(account.id);
      toast(`${copy ? "Copied" : "Moved"} ${d.Name} → ${dstDir === "" ? "root" : dstDir.split("/").pop()}`, "success");
    } catch (e) {
      toast(`${copy ? "Copy" : "Move"} failed: ${e instanceof Error ? e.message : String(e)}`, "error");
    }
  }
  const [moveOver, setMoveOver] = useState<string | null>(null);
  const parentOf = (p: string) => (p.includes("/") ? p.slice(0, p.lastIndexOf("/")) : "");
  const canDropOn = (folder: RcItem): boolean => {
    const d = draggedRef.current;
    if (!d || !folder.IsDir || d.Path === folder.Path) return false;
    // Not into itself/a descendant, and not a no-op onto its current parent.
    if (d.IsDir && (folder.Path === d.Path || folder.Path.startsWith(`${d.Path}/`))) return false;
    if (folder.Path === parentOf(d.Path)) return false;
    return true;
  };
  async function performMove(folder: RcItem, copy: boolean) {
    const d = draggedRef.current;
    draggedRef.current = null;
    setMoveOver(null);
    if (!d || !canDropOn(folder)) return;
    try {
      await moveItem(account.id, d.Path, folder.Path, d.IsDir, copy);
      if (!copy) dropPath(account.id, d.Path);
      void useBrowse.getState().ensure(account, parentOf(d.Path));
      void useBrowse.getState().ensure(account, folder.Path);
      useSelection.getState().clearAccount(account.id);
      toast(`${copy ? "Copied" : "Moved"} ${d.Name} → ${folder.Name}`, "success");
    } catch (e) {
      toast(`${copy ? "Copy" : "Move"} failed: ${e instanceof Error ? e.message : String(e)}`, "error");
    }
  }

  // Browse is LIVE: each folder is listed on demand (instant), independent of the
  // background index (which now only powers Recent + Search). Index entries are a
  // fallback shown until the live listing arrives.
  const folderView = section === "all" || section === "shared";
  const indexItems = folderView ? (slice?.children ?? undefined) : undefined;
  const liveItems = useBrowse((s) => (folderView ? s.listings[browseKey(account.id, path)] : undefined));
  const liveLoading = useBrowse((s) => (folderView ? s.loading[browseKey(account.id, path)] : false)) ?? false;
  const liveError = useBrowse((s) => (folderView ? s.errors[browseKey(account.id, path)] : undefined));

  // A failed folder listing pops the global error dialog ONCE (Retry / Close) -
  // no inline banner. Keyed on path+error so it fires once per distinct failure.
  const shownErrRef = useRef<string>("");
  useEffect(() => {
    const key = `${path}|${liveError ?? ""}`;
    if (!folderView || !liveError || key === shownErrRef.current) return;
    shownErrRef.current = key;
    const notFound = /not found/i.test(liveError);
    showError(
      "Could not open this folder",
      notFound
        ? "This folder is not where FDM expected it. It may have been unshared, renamed, or moved on the cloud. Try Retry, or reach it from search or a Drive link."
        : "FDM could not list this folder. Check your connection, then Retry.",
      liveError,
      () => void useBrowse.getState().ensure(account, path),
    );
  }, [folderView, liveError, path, account]);

  // A failed account index/crawl also pops the dialog once (Retry = re-index),
  // instead of a raw-dump inline card.
  const indexError = status === "error" ? entry?.error : undefined;
  const shownIdxErrRef = useRef<string>("");
  useEffect(() => {
    if (!indexError || indexError === shownIdxErrRef.current) return;
    shownIdxErrRef.current = indexError;
    showError(
      "Could not index this account",
      "FDM could not read this account's folders. Check the connection, then Retry.",
      indexError,
      () => useIndex.getState().recrawl(account),
    );
  }, [indexError, account]);

  // List the current folder live whenever it changes, never wait for the crawl.
  useEffect(() => {
    if (folderView) {
      void useBrowse.getState().ensure(account, path);
      useVisited.getState().markVisited(account.id, path);
    }
  }, [folderView, path, account]);

  // Restore the saved index from disk on every account open (no crawl) - so
  // folder sizes/counts persist across restarts and updates without re-indexing,
  // regardless of the auto-index setting. Only an explicit Re-index (or a new
  // upload's targeted per-folder index) re-crawls.
  useEffect(() => {
    void useIndex.getState().ensureLoaded(account);
  }, [account.id]);

  // Auto-index the drive in the background (when enabled) so every folder's
  // total SIZE + FILE COUNT is available by default. ensure() is idempotent
  // (serves from memory/disk, only crawls once) and runs on background threads,
  // so the main thread stays smooth - the crawl only shows a progress bar.
  const autoIndex = useSettings((s) => s.autoIndex);
  // Your own drives are kept up to date without this (store/catalog); shared links aren't part of them.
  const kept = useSettings((s) => s.liveIndex) && !/^(drive|dropbox)link_/.test(account.id);
  useEffect(() => {
    if (!autoIndex || kept) return;
    // Don't auto-retry a crawl that ended in error - that would re-hammer the
    // provider on every visit to the account. The manual Re-index button still
    // lets the user retry. (ensure() itself skips loading/crawling/ready.)
    if (useIndex.getState().byAccount[account.id]?.status === "error") return;
    // ensureAuto() (not ensure()) so a crawl the user cancelled - which settles
    // status back to "idle" - is NOT silently restarted every time this pane
    // remounts (e.g. after a search or account switch).
    void useIndex.getState().ensureAuto(account);
  }, [account, autoIndex, kept]);

  // Reset scroll position on navigation (selection now persists - it lives in
  // the global store, not here). Otherwise the virtualization window below would
  // briefly compute from the PREVIOUS folder's scroll offset.
  useEffect(() => {
    if (bodyRef.current) bodyRef.current.scrollTop = 0;
    setScrollTop(0);
  }, [section, path, q]);

  // A pending highlight (e.g. jumped here from a search result): once this folder
  // has loaded the item, select it, scroll it into view, and flash it briefly so
  // you can see exactly which file the search meant.
  const [blinkPath, setBlinkPath] = useState<string | null>(null);
  // Select mode: checkboxes and the selection bar show only while it's on (Select / Done).
  const [selectMode, setSelectMode] = useState(false);
  useEffect(() => setSelectMode(false), [path, account.id]);
  // Outside Select mode, jumping to an item (type-to-jump, Find, a search result) highlights it
  // without selecting it. Cleared when you select something or leave the folder.
  const [cursorPath, setCursorPath] = useState<string | null>(null);
  useEffect(() => setCursorPath(null), [path, account.id]);

  // Starred: the details saved with each star, refreshed from the index when one is built.
  const [starredItems, setStarredItems] = useState<RcItem[]>(EMPTY);
  useEffect(() => {
    if (section !== "starred") {
      setStarredItems(EMPTY);
      return;
    }
    setStarredItems(starredList(account.id, starred, []));
    if (!indexReady) return;
    let alive = true;
    void useIndex
      .getState()
      .loadItems(account.id, starred)
      .then((r) => alive && setStarredItems(starredList(account.id, starred, r)));
    return () => {
      alive = false;
    };
  }, [section, starred, account.id, indexReady, indexRev]);

  const hidden = useBrowse((s) => s.hidden[account.id]);
  const base: RcItem[] = useMemo(() => {
    // Search + Recent are LIVE server-side queries (no crawl). Starred reads from
    // an index ONLY if one was already built on demand (never auto-crawled).
    const pick = () => {
      if (q.trim()) return serverItems;
      if (section === "recent") return serverItems;
      if (section === "starred") return starredItems;
      // all / shared: the LIVE listing is the source of truth (instant). If it's
      // empty or failed, fall back to an already-built index so folders still show.
      if (liveItems && liveItems.length) return liveItems;
      if (indexItems && indexItems.length) return indexItems;
      return liveItems ?? EMPTY;
    };
    // Drop exact double-listings of the SAME object (same provider id). Genuinely
    // distinct files that share a name (Drive allows this) are kept - they're
    // real duplicates in the drive, not a listing artifact.
    const seen = new Set<string>();
    const gone = (p: string) => !!hidden?.some((h) => p === h || p.startsWith(`${h}/`)); // being deleted
    return pick().filter((it) => {
      if (gone(it.Path)) return false;
      const k = it.ID ? `id:${it.ID}` : `p:${it.Path}`;
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
  }, [q, section, starredItems, indexItems, liveItems, serverItems, hidden]);

  const items = useMemo(() => {
    return sortItems(base, sort, { sizeOf, dateOf, sizeKnown: sizeKnownOf });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [base, sort, infos, browseSizes]);

  // Optional grouping (Type / Date / Size) over the sorted list - opt-in; "none"
  // yields a single unlabeled group so the render path is uniform.
  const grouped = groupBy !== "none";
  const groups = useMemo(
    () => groupItems(items, groupBy, { sizeOf, dateOf, sizeKnown: sizeKnownOf }, Date.now()),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [items, groupBy, infos, browseSizes],
  );
  // Apply the current sort to any listing (used by the Columns view's columns).
  const sortList = useCallback(
    (list: RcItem[]) => sortItems(list, sort, { sizeOf, dateOf, sizeKnown: sizeKnownOf }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [sort, infos, browseSizes],
  );
  // Sort + group any listing into sections (Columns view; macOS groups every view).
  const arrange = useCallback(
    (list: RcItem[]) => groupItems(sortList(list), groupBy, { sizeOf, dateOf, sizeKnown: sizeKnownOf }, Date.now()),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [sortList, groupBy, infos, browseSizes],
  );

  // Row / card renderers shared by the flat and grouped paths (so grouping never
  // duplicates the per-item wiring).
  const renderGrid = (item: RcItem, gi: number) => (
    <FileGridItem
      key={item.ID ?? item.Path}
      item={item}
      gridIndex={gi}
      isSelected={selected.has(item.Path) || item.Path === cursorPath}
      isDropTarget={item.IsDir && (item.Path === dropTarget || item.Path === moveOver)}
      blink={item.Path === blinkPath}
      isNew={isNewFolder(item)}
      isStarred={starred.includes(item.Path)}
      pop={item.Path === popPath}
      vanish={vanishing.has(item.Path)}
      folderSize={folderSizeState(item.Path)}
      folderCount={fileCountOf(item)}
      visited={item.IsDir && visitedSet.has(item.Path)}
      hasDownloads={item.IsDir && folderHasDownloads(item.Path)}
      status={folderStatusMap?.[item.Path] ?? (item.IsDir && folderHasDownloads(item.Path) ? ("downloaded" as const) : undefined)}
      dl={dlStatusMap.get(item.Path)}
      actions={rowActions}
    />
  );
  const renderRow = (item: RcItem) => (
    <FileRow
      key={item.ID ?? item.Path}
      item={item}
      isSelected={selected.has(item.Path) || item.Path === cursorPath}
      isDropTarget={item.IsDir && (item.Path === dropTarget || item.Path === moveOver)}
      blink={item.Path === blinkPath}
      isNew={isNewFolder(item)}
      pop={item.Path === popPath}
      vanish={vanishing.has(item.Path)}
      isStarred={starred.includes(item.Path)}
      dateStr={formatDate(dateOf(item))}
      folderSize={folderSizeState(item.Path)}
      folderCount={fileCountOf(item)}
      showCrawl={showCrawl}
      folderIndexedFlag={folderIndexed(item.Path)}
      visited={item.IsDir && visitedSet.has(item.Path)}
      hasDownloads={item.IsDir && folderHasDownloads(item.Path)}
      status={folderStatusMap?.[item.Path] ?? (item.IsDir && folderHasDownloads(item.Path) ? ("downloaded" as const) : undefined)}
      dl={dlStatusMap.get(item.Path)}
      actions={rowActions}
    />
  );

  // NOTE: folder sizes are no longer auto-computed for every visible folder.
  // Owned folders get an instant size from the persisted index; shared / unindexed
  // folders show a "Calculate" action (renderFolderSize) so we never silently
  // recursive-walk a huge shared drive the user didn't ask about.

  // Correct the ROW_HEIGHT guess against the rendered rows so the virtual
  // spacer heights (below) match actual scroll height instead of drifting.
  // Uses the most common row height and only a few corrections per folder: going
  // by the first row alone could flip between two heights forever when rows
  // differ (each change shifts which row is first), and React crashes the app.
  const rowFixes = useRef(0);
  useEffect(() => {
    rowFixes.current = 0;
  }, [path, grid]);
  useLayoutEffect(() => {
    if (grid) return;
    const rows = bodyRef.current?.querySelectorAll<HTMLElement>("tbody tr[data-row]") ?? [];
    const next = nextRowHeight(rowHeight, Array.from(rows, (r) => r.getBoundingClientRect().height), rowFixes.current);
    if (next != null) {
      rowFixes.current++;
      setRowHeight(next);
    }
  }, [items, grid, rowHeight]);

  const virtualRange = grid || columns ? { start: 0, end: items.length } : computeVirtualRange(scrollTop, viewportH, rowHeight, items.length);
  const visibleItems = items.slice(virtualRange.start, virtualRange.end);

  // Consume a pending highlight for THIS folder: select the item, scroll it into
  // view, and flash it. Runs once the target is present in `items`.
  // A folder we just created: hand it to the highlight below as soon as it's in the listing.
  useEffect(() => {
    if (!pendingNewName) return;
    const it = items.find((i) => i.IsDir && i.Name === pendingNewName);
    if (!it) return;
    setPendingNewName(null);
    setPopPath(it.Path);
    window.setTimeout(() => setPopPath((p) => (p === it.Path ? null : p)), 1400);
    useHighlight.getState().set(account.id, it.Path);
  }, [items, pendingNewName, account.id]);
  const hlAccount = useHighlight((s) => s.accountId);
  const hlPath = useHighlight((s) => s.path);
  useEffect(() => {
    if (hlAccount !== account.id || !hlPath) return;
    const idx = items.findIndex((i) => i.Path === hlPath);
    if (idx === -1) return; // not loaded yet - wait for items to fill in
    const it = items[idx];
    // Jumping to an item (search result, type-to-jump, Find): in Select mode it becomes the
    // selection; otherwise it's only highlighted.
    if (selectMode) {
      useSelection.getState().clearAccount(account.id);
      useSelection.getState().add(account.id, [{ item: it, size: sizeOf(it) }]);
    } else {
      setCursorPath(it.Path);
    }
    jumpIdxRef.current = idx;
    // Center the row in the viewport (list view is virtualized by scrollTop).
    if (!grid && bodyRef.current && rowHeight > 0) {
      const target = Math.max(0, idx * rowHeight - bodyRef.current.clientHeight / 2 + rowHeight);
      // Smooth: the scroll listener keeps the virtual window in step as it glides.
      bodyRef.current.scrollTo({ top: target, behavior: "smooth" });
    } else if (grid) {
      requestAnimationFrame(() =>
        bodyRef.current?.querySelector<HTMLElement>(`[data-path="${CSS.escape(it.Path)}"]`)?.scrollIntoView({ block: "center", behavior: "smooth" }),
      );
    }
    setBlinkPath(hlPath);
    useHighlight.getState().clear();
    const t = setTimeout(() => setBlinkPath(null), 1800);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hlAccount, hlPath, items, rowHeight, grid, account.id, selectMode]);
  useEffect(() => {
    if (selected.size) setCursorPath(null);
  }, [selected]);

  // ---- Finding things in this folder without filtering it ------------------------------
  // Type to jump: letters typed while the list has the keyboard land on the first name that
  // starts with them (repeat a letter to step through its matches). Find bar (⌘F / Ctrl+F):
  // every name containing the text, stepped with Enter / Shift+Enter. Both select the item,
  // glide to it and flash it - nothing is hidden.
  const jumpIdxRef = useRef(-1);
  const typedRef = useRef({ buf: "", at: 0 });
  const [findQ, setFindQ] = useState("");
  const [findAt, setFindAt] = useState(0);
  const findInputRef = useRef<HTMLInputElement>(null);
  const names = useMemo(() => items.map((i) => i.Name), [items]);
  const findHits = useMemo(() => findMatches(names, findQ), [names, findQ]);
  const jumpTo = useCallback(
    (idx: number) => {
      const it = items[idx];
      if (it) useHighlight.getState().set(account.id, it.Path);
    },
    [items, account.id],
  );
  useEffect(() => {
    setFindAt(0);
    if (findHits.length) jumpTo(findHits[0]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [findQ]);
  const stepFind = (dir: 1 | -1) => {
    if (!findHits.length) return;
    const next = (findAt + dir + findHits.length) % findHits.length;
    setFindAt(next);
    jumpTo(findHits[next]);
  };
  const openFind = () => {
    const el = findInputRef.current;
    if (!el) return;
    el.focus();
    el.select();
  };
  const closeFind = () => {
    setFindQ("");
    findInputRef.current?.blur();
  };
  useEffect(() => setFindQ(""), [path, account.id]);
  useEffect(() => {
    if (embedded) return;
    const onKey = (e: KeyboardEvent) => {
      const t = e.target instanceof Element ? e.target : null;
      if (usePreview.getState().current) return; // the viewer has the keyboard
      if (matches(e, "files.find")) {
        e.preventDefault();
        openFind();
        return;
      }
      if (e.metaKey || e.ctrlKey || e.altKey || e.key.length !== 1 || e.key === " ") return;
      if (t && (t.closest("input,textarea,select,[contenteditable=true],[role=dialog],[role=menu]"))) return;
      const now = Date.now();
      const buf = nextBuffer(typedRef.current.buf, typedRef.current.at, e.key, now);
      typedRef.current = { buf, at: now };
      const idx = typeAheadMatch(names, buf, jumpIdxRef.current);
      if (idx >= 0) {
        e.preventDefault();
        jumpTo(idx);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [names, jumpTo, embedded]);

  const allSelected = items.length > 0 && items.every((i) => selected.has(i.Path));
  // Totals span EVERY drive's selection (the bar aggregates cross-drive).
  const selectionAll = useSelection((s) => s.byAccount);
  const globalCount = totalSelectedCount(selectionAll);
  const globalSize = totalSelectedSize(selectionAll);
  const globalDrives = selectedDriveCount(selectionAll);

  // Shift+Click selects everything between the last-toggled row and this one
  // (inclusive) - the conventional Finder/Explorer/Gmail range-select. Only a
  // ref, not state: it doesn't need to trigger a render on its own. `list`
  // scopes the lookup + range to a specific listing (the columns view passes
  // the clicked column's items; list/grid default to the current folder).
  function toggle(p: string, shiftKey?: boolean, list?: RcItem[]) {
    const scope = list ?? items;
    const entryFor = (pp: string): SelectedItem | null => {
      const it = scope.find((i) => i.Path === pp);
      return it ? { item: it, size: sizeOf(it) } : null;
    };
    if (shiftKey && lastToggledPath.current) {
      const paths = scope.map((i) => i.Path);
      const a = paths.indexOf(lastToggledPath.current);
      const b = paths.indexOf(p);
      if (a !== -1 && b !== -1) {
        const [lo, hi] = a < b ? [a, b] : [b, a];
        const range = paths.slice(lo, hi + 1).map(entryFor).filter((e): e is SelectedItem => !!e);
        useSelection.getState().add(account.id, range);
        lastToggledPath.current = p;
        return;
      }
    }
    const e = entryFor(p);
    if (e) useSelection.getState().toggle(account.id, e);
    lastToggledPath.current = p;
  }

  // Upload local renders into the CURRENT folder. Editors connect their own
  // account and upload into a folder the owner shared with them (Editor
  // permission) - no credentials change hands. Dropbox links are read-only.
  // An empty folder you can upload to shows its own drop zone (see EmptyFolderDrop).
  const emptyDropShownFor = (n: number) => n === 0 && !q && section === "all";
  const canUpload =
    folderView &&
    !searching &&
    !account.id.startsWith("dropboxlink_") &&
    (account.provider === "drive" || account.provider === "dropbox") &&
    canWriteHere(account, path);
  // New folders: same rule (a Drive account's top level is "Shared with me" - see canWriteHere).
  const canMakeFolder = folderView && !account.id.startsWith("dropboxlink_") && canWriteHere(account, path);
  // Uploads into the empty folder play a delivery (see UploadScene): the scene stays up until the
  // upload finishes and the plane has flown off, then the folder shows what arrived.
  const [delivery, setDelivery] = useState<{ id: number; names: string[]; at: { x: number; y: number } | null; jobIds: number[] | null } | null>(null);
  const uploadsAll = useTransfers((s) => s.uploads);
  const deliveryState = deliveryProgress(delivery?.jobIds ?? null, uploadsAll);
  useEffect(() => setDelivery(null), [account.id, path]);
  useEffect(() => {
    // A failed upload ends the show (its toast says what went wrong).
    if (deliveryState.failed) setDelivery(null);
  }, [deliveryState.failed]);
  const emptyDropShown = canUpload && (emptyDropShownFor(items.length) || (delivery !== null && !q && section === "all"));
  const emptyDropShownRef = useRef(emptyDropShown);
  emptyDropShownRef.current = emptyDropShown;
  /** Start uploads into this folder - as a delivery when it's the empty drop zone. */
  function uploadHere(paths: string[], at: { x: number; y: number } | null) {
    if (!emptyDropShownRef.current) {
      void useTransfers.getState().startUploads(account.id, paths, path);
      return;
    }
    const id = Date.now();
    const names = paths.map((x) => x.split(/[\\/]/).filter(Boolean).pop() ?? x);
    setDelivery({ id, names, at, jobIds: null });
    void useTransfers.getState().startUploads(account.id, paths, path).then((created) =>
      setDelivery((d) => (d && d.id === id ? (created.length ? { ...d, jobIds: created.map((c) => c.jobId) } : null) : d)),
    );
  }
  const uploadHereRef = useRef(uploadHere);
  uploadHereRef.current = uploadHere;
  // Names of the files/folders being dragged in from the OS (shown in the empty drop zone).
  const [dragNames, setDragNames] = useState<string[]>([]);
  async function pickUpload(directory: boolean) {
    setUploadOpen(false);
    const paths = await pickOpen({
      directory,
      multiple: true,
      title: directory ? "Upload folders" : "Upload files",
      subtitle: `Into ${path ? path.split("/").pop() : "this folder"}`,
      confirmLabel: "Upload",
      purpose: "upload",
    });
    if (!paths) return;
    uploadHere(paths, null);
  }

  // OS drag-and-drop upload: drop files/folders onto the browser to upload them.
  // Hovering a folder row targets THAT folder; the empty area targets the current
  // folder. Tauri reports the pointer in physical px, so divide by devicePixelRatio
  // before elementFromPoint (which wants CSS px).
  useEffect(() => {
    if (!canUpload) return;
    let un: (() => void) | undefined;
    let disposed = false;
    void (async () => {
      try {
        const { getCurrentWebview } = await import("@tauri-apps/api/webview");
        const unlisten = await getCurrentWebview().onDragDropEvent((ev) => {
          const pl = ev.payload;
          const inApp = inAppDragRef.current; // an in-app move drag (vs external upload)
          if (pl.type === "leave") {
            setDragNames([]);
            dropTargetRef.current = null; setDropTarget(null);
            moveTargetRef.current = null; setMoveOver(null);
            return;
          }
          // The OS hands over what's being dragged when it enters - show their names.
          if (pl.type === "enter" && !inApp) {
            const ps = ((pl as { paths?: unknown[] }).paths ?? []).filter((x): x is string => typeof x === "string");
            setDragNames(ps.map((x) => x.split(/[\\/]/).filter(Boolean).pop() ?? x));
          }
          if (pl.type === "enter" || pl.type === "over") {
            // Tauri reports the pointer in PHYSICAL px on some platforms and
            // already-logical px on others. elementFromPoint wants CSS (logical)
            // px, so only scale an axis down when it exceeds the CSS viewport
            // (i.e. it's physical) - dividing an already-logical coord would
            // land the hit-test on the wrong (higher/left) row.
            const dpr = window.devicePixelRatio || 1;
            const x = pl.position.x > window.innerWidth ? pl.position.x / dpr : pl.position.x;
            const y = pl.position.y > window.innerHeight ? pl.position.y / dpr : pl.position.y;
            const el = document.elementFromPoint(x, y) as HTMLElement | null;
            const body = viewRef.current;
            const folderEl = el && body && body.contains(el) ? (el.closest("[data-folder-path]") as HTMLElement | null) : null;
            const folderPath = folderEl?.getAttribute("data-folder-path") ?? null;
            if (inApp) {
              // Move: highlight ONLY a valid destination folder - never the
              // background (dropping a folder into its own folder is a no-op).
              const tgt = folderPath !== null && canDropOnPath(folderPath) ? folderPath : null;
              if (tgt !== moveTargetRef.current) { moveTargetRef.current = tgt; setMoveOver(tgt); }
              return;
            }
            // Upload: folder under cursor, else the current folder (background).
            const inBody = !!(el && body && body.contains(el));
            const tgt = inBody ? (folderPath ?? "") : null;
            if (tgt !== dropTargetRef.current) { dropTargetRef.current = tgt; setDropTarget(tgt); }
            return;
          }
          if (pl.type === "drop") {
            if (inApp) {
              const dragged = draggedRef.current;
              // Dropped on the Transfers drawer → download it (like Download).
              const dpr = window.devicePixelRatio || 1;
              const dx = pl.position.x > window.innerWidth ? pl.position.x / dpr : pl.position.x;
              const dy = pl.position.y > window.innerHeight ? pl.position.y / dpr : pl.position.y;
              const onDrawer = (document.elementFromPoint(dx, dy) as HTMLElement | null)?.closest("[data-transfer-drop]");
              if (onDrawer && dragged) {
                void enqueueItems([dragged]);
              } else if (moveTargetRef.current !== null) {
                void performMoveToPath(moveTargetRef.current, false);
              }
              inAppDragRef.current = false; draggedRef.current = null;
              moveTargetRef.current = null; setMoveOver(null);
              useTransfers.getState().setDragActive(false);
              return;
            }
            const tgt = dropTargetRef.current;
            setDragNames([]);
            dropTargetRef.current = null; setDropTarget(null);
            if (tgt === null) return; // dropped outside the browser body
            const paths = (pl.paths ?? []).filter((p): p is string => typeof p === "string");
            if (paths.length === 0) return;
            if (tgt === "") {
              const dpr = window.devicePixelRatio || 1;
              const x = pl.position.x > window.innerWidth ? pl.position.x / dpr : pl.position.x;
              const y = pl.position.y > window.innerHeight ? pl.position.y / dpr : pl.position.y;
              uploadHereRef.current(paths, { x, y });
              return;
            }
            void useTransfers.getState().startUploads(account.id, paths, tgt);
          }
        });
        if (disposed) unlisten(); else un = unlisten;
      } catch { /* not running inside a Tauri webview (e.g. tests) */ }
    })();
    return () => { disposed = true; un?.(); dropTargetRef.current = null; setDropTarget(null); };
  }, [canUpload, account.id, path]);

  // Queue a set of items from THIS account, always prompting for a destination.
  async function enqueueItems(its: RcItem[]) {
    if (its.length === 0) return;
    const dest = await pickDownloadDest();
    if (!dest) return;
    // Drive folders download via their id-rooted linked folder (their Path is an
    // id chain / shared_with_me can't be name-pathed); everything else directly.
    for (const l of its.filter((i) => i.LinkFolderId)) {
      await downloadShortcutFolder(account.id, l.Name, l.LinkFolderId!, dest);
    }
    const normal = its.filter((i) => !i.LinkFolderId);
    if (normal.length === 0) return;
    const chosen: DownloadItem[] = normal.map((i) => ({ path: i.Path, name: i.Name, isDir: i.IsDir, size: sizeOf(i), id: i.ID ?? "" }));
    enqueue(account.id, chosen, dest);
    toast(`Queued ${chosen.length} download${chosen.length === 1 ? "" : "s"}`, "success");
  }

  // Download EVERY selected item across ALL drives (the selection persists across
  // drives), then clear the whole selection.
  async function download() {
    const byAccount = useSelection.getState().byAccount;
    if (totalSelectedCount(byAccount) === 0) return;
    const dest = await pickDownloadDest();
    if (!dest) return;
    let queued = 0;
    for (const [accId, map] of Object.entries(byAccount)) {
      const entries = Object.values(map);
      if (entries.length === 0) continue;
      // Drive folder-shortcuts route through their id-rooted linked folder.
      for (const e of entries.filter((e) => e.item.LinkFolderId)) {
        await downloadShortcutFolder(accId, e.item.Name, e.item.LinkFolderId!, dest);
        queued += 1;
      }
      const normal = entries.filter((e) => !e.item.LinkFolderId);
      if (normal.length === 0) continue;
      const chosen: DownloadItem[] = normal.map((e) => ({ path: e.item.Path, name: e.item.Name, isDir: e.item.IsDir, size: e.size, id: e.item.ID ?? "" }));
      enqueue(accId, chosen, dest);
      queued += chosen.length;
    }
    useSelection.getState().clearAll();
    toast(`Queued ${queued} download${queued === 1 ? "" : "s"}`, "success");
  }

  // Stable row-facing callbacks: FileRow/FileGridItem are memoized, and every
  // closure above (enqueueItems, reviewTarget, indexFolder, etc.) is recreated
  // on every render, so passing them straight through would defeat the memo.
  // The ref always holds the LATEST closures; the wrappers below never change
  // identity, so rows only re-render when their own props actually change.
  const actionsRef = useRef<RowActions>(null!);
  actionsRef.current = {
    toggle,
    openFolder: (p) => navigate("all", p),
    openDir: (item) =>
      item.LinkFolderId
        ? void openShortcutFolder(account.id, item.Name, item.LinkFolderId)
        : navigate("all", item.Path),
    focus: (item) => setFocused(item),
    click: (item, e, list) => {
      if (e.shiftKey) {
        toggle(item.Path, true, list);
        return;
      }
      if (useSettings.getState().singleClickOpen) {
        if (item.IsDir) actionsRef.current.openDir(item);
        else setFocused(item);
        return;
      }
      if (e.metaKey || e.ctrlKey) toggle(item.Path, false, list);
      else {
        // Plain click: this item becomes the whole selection.
        useSelection.getState().setAccount(account.id, [{ item, size: sizeOf(item) }]);
        lastToggledPath.current = item.Path;
      }
      setFocused(item);
    },
    dblClick: (item) => {
      if (item.IsDir) {
        if (!useSettings.getState().singleClickOpen) actionsRef.current.openDir(item);
      } else if (isPreviewable(item.Name)) actionsRef.current.openPreview(item);
      else setFocused(item);
    },
    // The viewer gets this folder's other viewable files, in on-screen order, for ← / →.
    openPreview: (item) =>
      usePreview.getState().open(
        account.id,
        reviewTarget(item),
        (items.some((i) => i.Path === item.Path) ? items : [item]).filter((i) => !i.IsDir && isPreviewable(i.Name)).map(reviewTarget),
      ),
    openReview: (item) => openReview(account.id, reviewTarget(item)),
    download: (item) => void enqueueItems([item]),
    share: (item, anchor) => setShare({ item, anchor }),
    indexFolder,
    calcSize,
    toggleStar: (item) => toggleStar(account.id, item.Path, item),
    deleteOne: (item) => setPendingDelete([item]),
    contextMenu: (x, y, item) => setMenu({ x, y, item }),
    dragStart: (item) => { draggedRef.current = item; inAppDragRef.current = true; useTransfers.getState().setDragActive(true); },
    dragEnd: () => { draggedRef.current = null; inAppDragRef.current = false; setMoveOver(null); useTransfers.getState().setDragActive(false); },
    dragOverFolder: (folder) => {
      if (!canDropOn(folder)) return false;
      if (moveOver !== folder.Path) setMoveOver(folder.Path);
      return true;
    },
    drop: (folder, copy) => void performMove(folder, copy),
  };
  const rowActions = useRef<RowActions>({
    toggle: (p, shiftKey, list) => actionsRef.current.toggle(p, shiftKey, list),
    openFolder: (p) => actionsRef.current.openFolder(p),
    openDir: (item) => actionsRef.current.openDir(item),
    focus: (item) => actionsRef.current.focus(item),
    click: (item, e, list) => actionsRef.current.click(item, e, list),
    dblClick: (item) => actionsRef.current.dblClick(item),
    openPreview: (item) => actionsRef.current.openPreview(item),
    openReview: (item) => actionsRef.current.openReview(item),
    download: (item) => actionsRef.current.download(item),
    share: (item, anchor) => actionsRef.current.share(item, anchor),
    indexFolder: (p) => actionsRef.current.indexFolder(p),
    calcSize: (p) => actionsRef.current.calcSize(p),
    toggleStar: (item) => actionsRef.current.toggleStar(item),
    deleteOne: (item) => actionsRef.current.deleteOne(item),
    contextMenu: (x, y, item) => actionsRef.current.contextMenu(x, y, item),
    dragStart: (item) => actionsRef.current.dragStart(item),
    dragEnd: () => actionsRef.current.dragEnd(),
    dragOverFolder: (folder) => actionsRef.current.dragOverFolder(folder),
    drop: (folder, copy) => actionsRef.current.drop(folder, copy),
  }).current;

  // Build the right-click menu for one item - reuses every existing row action.
  const menuItems = (item: RcItem): MenuItem[] => {
    const isStar = starred.includes(item.Path);
    const picked = selected.has(item.Path) ? items.filter((i) => selected.has(i.Path)) : [item];
    // Alike ones share a submenu; one with nothing beside it stays in the menu itself.
    const group = (label: string, icon: MenuItem["icon"], children: MenuItem[], alone?: string): MenuItem[] =>
      children.length > 1 ? [{ label, icon, children }] : children.map((c) => ({ ...c, icon: c.icon ?? icon, label: alone ?? c.label }));
    const notionIcon = NotionIcon as unknown as MenuItem["icon"];
    const isDropbox = account.provider === "dropbox" && canShareFull;

    // Get to it, or move it.
    const go: MenuItem[] = [];
    if (item.IsDir) go.push({ label: "Open", icon: FolderOpen, onClick: () => actionsRef.current.openDir(item) });
    else if (isPreviewable(item.Name)) go.push({ label: "Preview", icon: Eye, onClick: () => usePreview.getState().open(account.id, reviewTarget(item)) });
    go.push({ label: "Download", icon: Download, onClick: () => void enqueueItems([item]) });
    if (canUpload) go.push({ label: "Move to…", icon: FolderInput, onClick: () => setMoveItems(picked) });

    // Give it to somebody.
    const share: MenuItem[] = [{ label: "Copy link", icon: Link2, onClick: () => setShare({ item, anchor: { x: menu?.x ?? window.innerWidth / 2, y: menu?.y ?? window.innerHeight / 2 } }) }];
    if (canShareFull) share.push({ label: "People and access…", icon: Users, onClick: () => setShareFull(item) });
    const notion: MenuItem[] = [];
    if (notionOn && isDropbox) notion.push({ label: "Share link…", icon: Link2, onClick: () => setShareNotion(picked.map((i) => ({ path: i.Path, name: i.Name, isDir: i.IsDir, id: i.ID }))) });
    if (notionOn && item.IsDir) {
      notion.push({
        label: "Confirm size…",
        icon: Scale,
        onClick: () => setConfirmSize(picked.filter((i) => i.IsDir).map((i) => ({ path: i.Path, name: i.Name, date: dateOf(i), ...(folderIndexed(i.Path) ? { bytes: sizeOf(i), files: fileCountOf(i) } : {}) }))),
      });
    }
    const give = [
      ...group("Share", Share2, share),
      ...group("Notion", notionIcon, notion, item.IsDir ? "Confirm size in Notion…" : "Share link to Notion…").map((m) => ({ ...m, icon: notionIcon })),
    ];

    // Keep it in order.
    const tidy: MenuItem[] = [];
    if (item.IsDir) {
      // Manual workflow status: clicking the active one clears it.
      const cur = folderStatusMap?.[item.Path];
      const STATUS_ICON = { downloading: Download, on_hold: Pause, downloaded: Check, copied: HardDrive } as const;
      tidy.push({
        label: cur ? `Status: ${FOLDER_STATUS_META[cur].label}` : "Status",
        icon: cur ? STATUS_ICON[cur] : Tag,
        children: FOLDER_STATUS_ORDER.map((st) => ({
          label: cur === st ? `${FOLDER_STATUS_META[st].label} ✓` : FOLDER_STATUS_META[st].label,
          icon: STATUS_ICON[st],
          onClick: () => setFolderStatus(account.id, item.Path, cur === st ? null : st),
        })),
      });
    }
    tidy.push({ label: isStar ? "Unstar" : "Star", icon: Star, onClick: () => toggleStar(account.id, item.Path, item) });
    const more: MenuItem[] = [{ label: "Copy name", icon: Copy, onClick: () => copyAndTell(item.Name) }];
    if (item.IsDir) {
      more.push({ label: "Calculate size", icon: Calculator, onClick: () => calcSize(item.Path) });
      more.push({ label: folderIndexed(item.Path) ? "Re-index folder" : "Index folder", icon: FolderSearch, disabled: showCrawl, onClick: () => indexFolder(item.Path) });
    }
    tidy.push(...group("More", MoreHorizontal, more));

    const split = (l: MenuItem[]) => l.map((m, i) => (i ? m : { ...m, separator: true }));
    return [...go, ...split(give), ...split(tidy), { label: "Delete", icon: Trash2, danger: true, separator: true, onClick: () => setPendingDelete([item]) }];
  };

  // Menu for right-clicking the empty space of a folder view (no item under it).
  const bgMenuItems = (): MenuItem[] => {
    const out: MenuItem[] = [];
    // Sort + Group submenus - the only way to sort in Columns view (no headers).
    const SORT_FIELDS: { f: SortField; label: string }[] = [
      { f: "name", label: "Name" }, { f: "modified", label: "Date modified" },
      { f: "size", label: "Size" }, { f: "type", label: "Type" },
    ];
    out.push({
      label: "Sort by",
      icon: ArrowDownUp,
      children: [
        ...SORT_FIELDS.map((s) => ({
          label: sort.field === s.f ? `${s.label} ✓` : s.label,
          onClick: () => setSort((cur) => ({ ...cur, field: s.f })),
        })),
        { label: sort.dir === "asc" ? "Ascending ✓" : "Ascending", icon: ArrowUp, separator: true, onClick: () => setSort((cur) => ({ ...cur, dir: "asc" })) },
        { label: sort.dir === "desc" ? "Descending ✓" : "Descending", icon: ArrowDown, onClick: () => setSort((cur) => ({ ...cur, dir: "desc" })) },
        { label: sort.foldersFirst ? "Folders first ✓" : "Folders first", icon: FolderTree, separator: true, onClick: () => setSort((cur) => ({ ...cur, foldersFirst: !cur.foldersFirst })) },
      ],
    });
    out.push({
      label: "Group by",
      icon: Layers,
      children: ([
        { g: "none" as const, label: "None" }, { g: "type" as const, label: "Type" },
        { g: "date" as const, label: "Date modified" }, { g: "size" as const, label: "Size" },
      ]).map(({ g, label }) => ({ label: groupBy === g ? `${label} ✓` : label, onClick: () => setGroupBy(g) })),
    });
    if (canMakeFolder) out.push({ label: "New folder", icon: FolderPlus, separator: true, onClick: () => setNewFolder("untitled folder") });
    if (canUpload) {
      out.push({ label: "Upload files…", icon: FileUp, separator: out.length > 0, onClick: () => void pickUpload(false) });
      out.push({ label: "Upload folder…", icon: FolderUp, onClick: () => void pickUpload(true) });
    }
    if (items.length > 0) {
      out.push({ label: "Select all", icon: Check, separator: out.length > 0, onClick: () => useSelection.getState().add(account.id, items.map((i) => ({ item: i, size: sizeOf(i) }))) });
    }
    out.push({ label: "Refresh", icon: RefreshCw, separator: out.length > 0, onClick: () => void useBrowse.getState().ensure(account, path) });
    return out;
  };

  const segments = path ? path.split("/") : [];
  const showCrawl = status === "crawling" || status === "loading";
  // Folder views spin only while the LIVE listing is loading; Recent/Starred/Search
  // spin while their background index is still building.
  // Search + Recent spin on the live server query; folder views on the live list;
  // Starred never spins (it reads an already-built index or shows empty).
  const onServerQuery = q.trim().length > 0 || section === "recent";
  const spinner = onServerQuery
    ? serverState === "loading"
    : folderView
      ? // Also before the first fetch has even flagged "loading" (the frame
        // right after opening Files) - otherwise that gap shows a blank panel.
        (liveLoading || (liveItems === undefined && !liveError)) && items.length === 0
      : false;

  // Title + crumb data for the header.
  const crumbTitle = q.trim()
    ? "Search results"
    : folderView
      ? segments.length ? segments[segments.length - 1] : displayLabel
      : SECTION_TITLE[section];
  const nFolders = items.filter((i) => i.IsDir).length;
  const nFiles = items.length - nFolders;
  const countLine = `${nFolders} ${nFolders === 1 ? "folder" : "folders"} · ${nFiles} ${nFiles === 1 ? "file" : "files"}`;
  const crumbBtn = "min-w-0 truncate rounded-[calc(6px*var(--r-scale))] px-1.5 py-0.5 -mx-0.5 transition-colors hover:bg-[var(--hover)] hover:text-[var(--ink)]";
  const crumbs = (
    <div className="flex min-w-0 items-center gap-1 overflow-hidden">
      <span className="flex h-[18px] w-[18px] shrink-0 items-center justify-center">
        <ProviderIcon provider={account.provider} size={13} />
      </span>
      {q.trim() ? (
        <span className="truncate">“{q}” in {displayLabel}</span>
      ) : folderView ? (
        segments.length === 0 ? (
          // Top level: the title already names the account - say which service.
          <span className="truncate">{providerName(account.provider)}</span>
        ) : (
          // Inside folders: the path UP TO the parent (the title is the current
          // folder), starting at the account. Deep paths collapse to root / … / parent.
          <>
            <button className={`${crumbBtn} shrink-[2]`} onClick={() => navigate(section, "")} data-tip={displayLabel}>
              {displayLabel}
            </button>
            {segments.length > 4 && (
              <span className="flex shrink-0 items-center gap-1">
                <span className="text-[var(--faint)]">/</span>
                <button className={crumbBtn} data-tip={segments.slice(0, -2).join(" / ")} aria-label="Parent folders" onClick={() => navigate(section, segments.slice(0, -2).join("/"))}>
                  …
                </button>
              </span>
            )}
            {(segments.length > 4 ? [segments.length - 2] : segments.slice(0, -1).map((_, k) => k)).map((k) => {
              const seg = segments[k];
              return (
                <span key={k} className="flex min-w-0 items-center gap-1">
                  <span className="shrink-0 text-[var(--faint)]">/</span>
                  <button
                    className={`${crumbBtn} max-w-[220px] shrink-[2]`}
                    onClick={() => setView({ kind: "browse", accountId: account.id, section, path: segments.slice(0, k + 1).join("/") })}
                    data-tip={seg}
                    data-copy={seg}
                  >
                    {seg}
                  </button>
                </span>
              );
            })}
          </>
        )
      ) : (
        <span className="truncate">{displayLabel}</span>
      )}
      {!embedded && items.length > 0 && <span className="shrink-0 pl-1 text-[var(--faint)]">· {countLine}</span>}
    </div>
  );

  return (
    <div className={embedded ? "flex h-full min-h-0 flex-col" : "flex h-full min-h-0 flex-col gap-[14px] pl-1 pr-4 pt-[11px]"}>
      {/* Indexing/crawl progress is shown by the floating IndexBanner, not here. */}

      {/* Header - TimerOS page head: big title (the current folder) over a
          clickable crumb line. Embedded (the Shared Drive dock) keeps just the
          compact crumb line. */}
      {embedded ? (
        <div className="px-5 pb-1 pt-4 text-[13.5px] text-[var(--mut)]">{crumbs}</div>
      ) : (
        <div className="min-w-0">
          {/* Back / forward sit with the title, like a page's own navigation. */}
          <div className="flex min-w-0 items-start gap-1.5">
            <div className="-ml-1.5 flex h-[37px] shrink-0 items-center">
              <button onClick={goBack} disabled={!canGoBack} aria-label="Back" data-tip="Back" className="icon-btn">
                <ChevronLeft size={20} />
              </button>
              <button onClick={goForward} disabled={!canGoForward} aria-label="Forward" data-tip="Forward" className="icon-btn">
                <ChevronRight size={20} />
              </button>
            </div>
            <div className="min-w-0 flex-1">
          {/* Long folder names step the title down instead of shouting. */}
          <div className="flex min-w-0 items-center gap-1.5">
          <h1
            className="page-h1 select-text min-w-0 truncate"
            data-tip={String(crumbTitle).length > 28 ? String(crumbTitle) : undefined}
            style={{ fontSize: String(crumbTitle).length > 44 ? 22 : String(crumbTitle).length > 28 ? 26 : undefined }}
          >
            {crumbTitle}
          </h1>
          {folderView && segments.length > 0 && !q.trim() && <CopyButton text={segments[segments.length - 1]} label="Copy folder name" />}
          </div>
          <div className="page-sub mt-[3px]">{crumbs}</div>
            </div>
          </div>
        </div>
      )}

      {/* Toolbar: history + section segments left; actions + view mode right. */}
      <div className={`browse-tb flex items-center gap-2 ${embedded ? "px-5 pb-3" : ""}`}>
        {!embedded && !q.trim() && (
          <div className="seg">
            {/* "Shared with me" dropped - the Shared Drives screen covers it. */}
            {(Object.keys(SECTION_TITLE) as Section[]).filter((k) => k !== "shared").map((k) => (
              <button key={k} onClick={() => navigate(k, "")} className={section === k ? "on" : ""}>
                {SECTION_TITLE[k]}
              </button>
            ))}
          </div>
        )}
        <div className="flex min-w-0 flex-1 justify-start px-1">
        {!embedded && folderView && (
            <div className={`find-bar ${findQ ? "has-text" : ""}`} role="search">
              <TextSearch size={14} className="shrink-0 text-[var(--mut)]" />
              <input
                ref={findInputRef}
                value={findQ}
                onChange={(e) => setFindQ(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    stepFind(e.shiftKey ? -1 : 1);
                  } else if (e.key === "Escape") {
                    e.preventDefault();
                    e.stopPropagation();
                    closeFind();
                  }
                }}
                placeholder="Find in folder"
                aria-label="Find in folder"
              />
              <span className="tnum shrink-0 text-[12px] text-[var(--mut)]">
                {findQ.trim() ? (findHits.length ? `${findAt + 1} of ${findHits.length}` : "No match") : ""}
              </span>
              {findQ && (<>
              <button className="icon-btn h-6 w-6" onClick={() => stepFind(-1)} disabled={!findHits.length} aria-label="Previous match" data-tip="Previous">
                <ChevronUp size={14} />
              </button>
              <button className="icon-btn h-6 w-6" onClick={() => stepFind(1)} disabled={!findHits.length} aria-label="Next match" data-tip="Next">
                <ChevronDown size={14} />
              </button>
              <button className="icon-btn h-6 w-6" onClick={closeFind} aria-label="Close find" data-tip="Close">
                <XIcon size={14} />
              </button>
              </>)}
            </div>
          )}
        </div>

        {!embedded && account.id.startsWith("dropboxlink_") && <LinkFolderActions account={account} name={displayLabel} />}

        {/* Upload local files/folders into the current folder (files land where
            you're looking). Hidden on read-only sources (Dropbox links). */}
        {canUpload && (
          <div className="relative">
            <button ref={uploadBtnRef} onClick={() => setUploadOpen((o) => !o)} data-tip="Upload here" className="btn primary">
              <Upload size={15} /> Upload <ChevronDown size={13} className="opacity-70" />
            </button>
            <MorphPopover anchorRef={uploadBtnRef} open={uploadOpen} onClose={() => setUploadOpen(false)} width={200} className="p-2.5">
                  <button onClick={() => void pickUpload(false)} className="menu-item">
                    <FileUp size={14} /> Upload files…
                  </button>
                  <button onClick={() => void pickUpload(true)} className="menu-item">
                    <FolderUp size={14} /> Upload folder…
                  </button>
                </MorphPopover>
          </div>
        )}

        {/* New folder sits with Upload as the toolbar's accent actions. */}
        {canMakeFolder && (
          <button onClick={() => setNewFolder("untitled folder")} data-tip="New folder in this folder" aria-label="New folder" className="btn primary">
            <FolderPlus size={15} /> <span className="hidden lg:inline">New folder</span>
          </button>
        )}

        {/* Select and the view options share one control, like the view switch beside them. */}
        <div className="seg">
        {!embedded && folderView && items.length > 0 && (
          <button
            onClick={() => {
              // Done: leave Select mode with nothing selected.
              if (selectMode) useSelection.getState().clearAccount(account.id);
              setSelectMode((m) => !m);
            }}
            aria-pressed={selectMode}
            data-tip={selectMode ? "Stop selecting" : "Pick several items"}
            className={selectMode ? "on" : ""}
          >
            <CheckSquare size={14} /> <span className="hidden lg:inline">{selectMode ? "Done" : "Select"}</span>
          </button>
        )}

        {/* View options: folders first, grouping and re-index, tucked into one menu. */}
        <div className="relative flex">
          <button
            ref={groupBtnRef}
            onClick={() => setGroupOpen((o) => !o)}
            data-tip="View options"
            aria-label="View options"
            className={`seg-btn ${groupOpen ? "on" : ""} ${groupBy !== "none" ? "text-[var(--acc)]" : ""}`}
          >
            {showCrawl ? <RefreshCw size={16} className="animate-spin" /> : <MoreHorizontal size={16} />}
          </button>
          <MorphPopover anchorRef={groupBtnRef} open={groupOpen} onClose={() => setGroupOpen(false)} width={220} className="p-2">
            <button onClick={() => setSort((s) => ({ ...s, foldersFirst: !s.foldersFirst }))} className="menu-item">
              <FolderTree size={14} />
              <span className="flex-1">Folders first</span>
              {sort.foldersFirst && <Check size={13} className="text-[var(--acc)]" />}
            </button>
            <div className="mx-2 my-1.5 h-px bg-[var(--line)]" />
            <div className="px-2.5 pb-1 pt-0.5 text-[11px] font-medium text-[var(--faint)]">Group by</div>
            {([
              { g: "none" as const, label: "No grouping" },
              { g: "type" as const, label: "Type" },
              { g: "date" as const, label: "Date modified" },
              { g: "size" as const, label: "Size" },
            ]).map(({ g, label }) => (
              <button key={g} onClick={() => setGroupBy(g)} className="menu-item">
                <Layers size={14} className={groupBy === g ? "" : "opacity-0"} />
                <span className="flex-1">{label}</span>
                {groupBy === g && <Check size={13} className="text-[var(--acc)]" />}
              </button>
            ))}
            <div className="mx-2 my-1.5 h-px bg-[var(--line)]" />
            <button
              className="menu-item"
              disabled={showCrawl}
              onClick={() => {
                void useIndex.getState().recrawl(account);
                setGroupOpen(false);
              }}
            >
              <RefreshCw size={14} className={showCrawl ? "animate-spin" : ""} />
              <span className="flex-1">{showCrawl ? "Re-indexing…" : "Re-index this drive"}</span>
            </button>
          </MorphPopover>
        </div>
        </div>

        <div className="seg">
          {([
            { m: "columns" as const, Icon: Columns3, label: "Columns" },
            { m: "list" as const, Icon: ListIcon, label: "List" },
            { m: "grid" as const, Icon: LayoutGrid, label: "Grid" },
          ]).map(({ m, Icon, label }) => (
            <button key={m} onClick={() => setViewMode(m)} aria-label={`${label} view`} data-tip={`${label} view`} className={view === m ? "on" : ""}>
              <Icon size={14} /> <span className="hidden xl:inline">{label}</span>
            </button>
          ))}
        </div>

        {/* Details panel toggle sits at the far right, next to the panel it opens. */}
        <span className="mx-0.5 h-5 w-px shrink-0 bg-[var(--edge-strong)]" aria-hidden />
        <button
          className={`icon-btn ${showPreview ? "on" : ""}`}
          onClick={() => setShowPreview((v) => !v)}
          aria-label={showPreview ? "Hide details" : "Show details"}
          data-tip={showPreview ? "Hide details" : "Show details"}
        >
          <PaneGlyph side="right" open={showPreview} />
        </button>
      </div>

      {/* Main area: file view + right preview panel */}
      <div ref={viewRef} className={`flex min-h-0 flex-1 ${embedded ? "border-t border-[var(--line)]" : "gap-[14px]"}`}>
      <div
        ref={filePanelRef}
        className={`relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden ${embedded ? "" : "ui-panel"} ${selectMode || embedded ? "is-selecting" : "not-selecting"}`}
        onContextMenu={(e) => {
          // Only when right-clicking empty space - rows/cards handle their own.
          if ((e.target as HTMLElement).closest("[data-row],[data-item]")) return;
          if (!folderView && !canUpload && items.length === 0) return;
          e.preventDefault();
          setBgMenu({ x: e.clientX, y: e.clientY });
        }}
      >
        {spinner && !(columns && folderView && !q.trim()) ? (
          <>
            <div className="px-1 pb-1 pt-2">
              <BusyLine kind="load-folder" />
            </div>
            {grid ? <FileGridSkeleton /> : <FileListSkeleton />}
          </>
        ) : serverState === "error" ? (
          <div className="flex flex-col items-center justify-center gap-2 py-16 text-center text-sm text-[var(--mut)]">
            <AlertCircle size={18} className="text-[var(--err)]" /> Couldn’t search this account. Check the connection and try again.
          </div>
        ) : serverState === "dropbox-recent" ? (
          <div className="flex flex-col items-center justify-center gap-2 py-16 text-center text-sm text-[var(--mut)]">
            Recent isn’t available for Dropbox. Use <span className="font-semibold text-[var(--ink)]">Search</span> or browse <span className="font-semibold text-[var(--ink)]">All Files</span>.
          </div>
        ) : columns && folderView && !q.trim() ? (
          // Columns handles its own loading/empty per column, so parent columns
          // stay visible while a newly opened folder loads. Search/Recent/Starred
          // results always render as a flat list.
          <ColumnsView account={account} rootLabel={displayLabel} path={path} focusedPath={focused?.Path ?? null} selectedPaths={selected} folderSizeState={folderSizeState} dropTarget={dropTarget ?? moveOver} actions={rowActions} visitedSet={visitedSet} folderHasDownloads={folderHasDownloads} folderStatusMap={folderStatusMap} dlStatusMap={dlStatusMap} arrange={arrange} onMarquee={startMarquee} />
        ) : items.length === 0 || emptyDropShown ? (
          emptyDropShown ? (
            <div className="flex min-h-0 flex-1 flex-col p-3">
              {newFolder !== null && (
                <div className="mb-2">
                  <NewFolderInline value={newFolder} busy={creatingFolder} problem={nameClash(items, newFolder)} onChange={setNewFolder} onSubmit={() => void submitNewFolder()} onCancel={() => setNewFolder(null)} />
                </div>
              )}
              <EmptyFolderDrop
                dragging={dropTarget === ""}
                names={dragNames}
                delivery={delivery ? { id: delivery.id, names: delivery.names, at: delivery.at, done: deliveryState.done && !deliveryState.failed } : null}
                progress={deliveryState}
                onDelivered={() => setDelivery(null)}
                target={segments.length ? segments[segments.length - 1] : displayLabel}
                onUploadFiles={() => void pickUpload(false)}
                onUploadFolder={() => void pickUpload(true)}
                onNewFolder={() => setNewFolder("untitled folder")}
              />
            </div>
          ) : (
            <div className="flex-1 px-6 pt-4"><BrowseEmptyState q={q} section={section} /></div>
          )
        ) : (
          <div ref={bodyRef} onMouseDown={startMarquee} className={`@container min-h-0 flex-1 overflow-auto pb-2 ${embedded ? "px-6" : "px-3"}`} data-testid="file-list">
          {grid ? (
          grouped ? (
            groups.map((g) => (
              <section key={g.key}>
                <GroupHeader label={g.label} count={g.items.length} />
                <div className="grid grid-cols-[repeat(auto-fill,minmax(136px,1fr))] gap-1 pb-3 pt-1">
                  {g.items.map((item, gi) => renderGrid(item, gi))}
                </div>
              </section>
            ))
          ) : (
          <div className="grid grid-cols-[repeat(auto-fill,minmax(136px,1fr))] gap-1 py-2">
            {newFolder !== null && (
              <NewFolderInline tile value={newFolder} busy={creatingFolder} problem={nameClash(items, newFolder)} onChange={setNewFolder} onSubmit={() => void submitNewFolder()} onCancel={() => setNewFolder(null)} />
            )}
            {items.map((item, gi) => renderGrid(item, gi))}
          </div>
        )) : (
          <table
            className="fl-bleed table-fixed border-collapse text-sm"
            style={{ "--bleed": embedded ? "24px" : "12px" } as React.CSSProperties}
          >
            <thead>
              <tr className="sticky top-0 z-10 bg-[var(--panel)] text-left text-[12.5px] text-[var(--mut)]">
                <th data-selcol className="w-9 py-2.5 pl-1"><input type="checkbox" aria-label="Select all" checked={allSelected} onChange={() => (allSelected ? useSelection.getState().clearAccount(account.id) : useSelection.getState().add(account.id, items.map((i) => ({ item: i, size: sizeOf(i) }))))} /></th>
                {/* Clickable headers: click to sort by that column, click again
                    to flip ascending/descending. Arrow marks the active field. */}
                {([
                  { f: "name" as const, label: "Name", th: "py-2.5 font-medium" },
                  { f: "modified" as const, label: "Modified", th: "hidden w-32 whitespace-nowrap py-2.5 font-medium lg:table-cell" },
                  { f: "size" as const, label: "Size", th: "w-24 whitespace-nowrap py-2.5 text-right font-medium" },
                  { f: "type" as const, label: "Type", th: "hidden w-24 py-2.5 pl-6 font-medium lg:table-cell" },
                ]).map(({ f, label, th }) => (
                  <th key={f} className={th}>
                    <button
                      onClick={() => setSort((s) => (s.field === f ? { ...s, dir: s.dir === "asc" ? "desc" : "asc" } : { ...s, field: f, dir: "asc" }))}
                      title={`Sort by ${label.toLowerCase()}`}
                      className={`inline-flex items-center gap-1 font-medium transition-colors hover:text-[var(--text)] ${sort.field === f ? "font-semibold text-[var(--acc)] hover:text-[var(--acc)]" : ""}`}
                    >
                      {label}
                      {sort.field === f && (sort.dir === "asc" ? <ArrowUp size={11} /> : <ArrowDown size={11} />)}
                    </button>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {newFolder !== null && (
                <tr className="animate-item">
                  <td data-selcol className="py-2 pl-1" />
                  <td colSpan={4} className="py-2 pr-3">
                    <NewFolderInline value={newFolder} busy={creatingFolder} problem={nameClash(items, newFolder)} onChange={setNewFolder} onSubmit={() => void submitNewFolder()} onCancel={() => setNewFolder(null)} />
                  </td>
                </tr>
              )}
              {grouped ? (
                // Grouped: header rows + all items (virtualization off - opt-in).
                groups.map((g) => (
                  <Fragment key={g.key}>
                    <tr>
                      <td colSpan={5} className="pb-1 pl-1 pt-4">
                        <span className="text-[12px] text-[var(--mut)]">{g.label} · {g.items.length}</span>
                      </td>
                    </tr>
                    {g.items.map((item) => renderRow(item))}
                  </Fragment>
                ))
              ) : (
                <>
                  {/* Spacer rows reserve the scroll height of the rows scrolled past
                      above/below the window, so the scrollbar and sticky header stay
                      accurate without every row actually being mounted. */}
                  {virtualRange.start > 0 && (
                    <tr aria-hidden style={{ height: virtualRange.start * rowHeight }}>
                      <td colSpan={5} />
                    </tr>
                  )}
                  {visibleItems.map((item) => renderRow(item))}
                  {virtualRange.end < items.length && (
                    <tr aria-hidden style={{ height: (items.length - virtualRange.end) * rowHeight }}>
                      <td colSpan={5} />
                    </tr>
                  )}
                </>
              )}
            </tbody>
          </table>
          )}
          </div>
        )}

        {/* Marquee rubber-band rectangle (viewport-anchored). Fades + shrinks
            slightly on release, like macOS. */}
        {marquee && (
          <div
            className="pointer-events-none fixed z-[55] border border-[var(--acc)] bg-[var(--acc)]/10 ease-out"
            style={{
              left: marquee.x0, top: marquee.y0,
              width: marquee.x1 - marquee.x0, height: marquee.y1 - marquee.y0,
              opacity: marquee.leaving ? 0 : 1,
              transition: marquee.leaving ? "opacity 320ms ease-out" : "none",
              borderRadius: marqueeRadii(marquee, marquee.card).map((v) => `${v}px`).join(" "),
            }}
          />
        )}

        {/* Drop overlay - shown while dragging over the background (upload to the
            CURRENT folder). Hovering a folder row highlights that row instead. */}
        {dropTarget === "" && !emptyDropShown && (
          <div className="animate-fade pointer-events-none absolute inset-2 z-30 flex items-center justify-center rounded-[var(--r-win)] border-2 border-dashed border-[var(--acc)] bg-[var(--accw)]">
            <div className="animate-pop flex items-center gap-2.5 rounded-[var(--r-inner)] bg-[var(--raised)] px-4 py-2.5 shadow-[var(--shadow-pop)]">
              <FileUp size={15} className="text-[var(--acc)]" />
              <span className="text-[12.5px] font-semibold text-[var(--ink)]">
                Drop to upload to <span className="text-[var(--acc)]">{segments.length ? segments[segments.length - 1] : displayLabel}</span>
              </span>
            </div>
          </div>
        )}

        {/* Floating selection bar - spans EVERY drive's selection; the bulk
            actions below apply to this drive's selected items. */}
        {globalCount > 0 && (selectMode || embedded) && (() => {
          // From the selection store, not `items`: in Columns view the selection lives
          // in deeper columns than the current path.
          const sel = Object.values(selectionForAccount ?? {}).map((e) => e.item);
          const dirs = sel.filter((i) => i.IsDir);
          const files = sel.length - dirs.length;
          const allStarred = sel.length > 0 && sel.every((i) => starred.includes(i.Path));
          const parts = [
            dirs.length ? `${dirs.length} folder${dirs.length > 1 ? "s" : ""}` : null,
            files ? `${files} file${files > 1 ? "s" : ""}` : null,
            globalSize > 0 ? formatBytes(globalSize) : null,
            globalDrives > 1 ? `${globalDrives} drives` : null,
          ].filter(Boolean);
          const act = "grid h-[36px] w-[36px] place-items-center rounded-[var(--r-ctl)] text-[var(--ink-soft)] transition-colors hover:bg-[var(--hover)] hover:text-[var(--ink)] disabled:opacity-35 disabled:hover:bg-transparent";
          // The Shared Drive dock (z-40) hosts its own embedded pane: the main
          // pane's bar sits UNDER it, the dock's own bar above it.
          return (
            <FloatingBar anchorRef={filePanelRef} z={embedded ? 45 : 35}>
              <span className="pl-2.5 pr-3 leading-tight">
                <span className="block text-[13px] text-[var(--ink)]">
                  <span className="tnum font-semibold">{globalCount.toLocaleString()}</span> selected
                </span>
                {parts.length > 0 && <span className="tnum block text-[11.5px] text-[var(--mut)]">{parts.join(" · ")}</span>}
              </span>
              <span className="mr-1 h-6 w-px bg-[var(--edge)]" />
              {dirs.length > 0 && (
                <button onClick={() => void indexFolders(dirs.map((d) => d.Path))} disabled={showCrawl} aria-label="Index selected folders" data-tip={dirs.length > 1 ? `Index ${dirs.length} folders` : "Index folder"} className={act}>
                  <FolderSearch size={16} />
                </button>
              )}
              {dirs.length > 0 && (
                <button onClick={() => dirs.forEach((d) => calcSize(d.Path))} aria-label="Calculate size" data-tip="Calculate size" className={act}>
                  <Calculator size={16} />
                </button>
              )}
              {sel.length > 0 && (
                <button
                  onClick={() => sel.filter((i) => allStarred || !starred.includes(i.Path)).forEach((i) => toggleStar(account.id, i.Path, i))}
                  aria-label={allStarred ? "Unstar" : "Star"}
                  data-tip={allStarred ? "Unstar" : "Star"}
                  className={act}
                >
                  <Star size={16} className={allStarred ? "fill-current text-[var(--acc)]" : ""} />
                </button>
              )}
              {sel.length === 1 && (
                <button
                  onClick={(e) => {
                    const r = e.currentTarget.getBoundingClientRect();
                    setShare({ item: sel[0], anchor: { x: r.left + r.width / 2, y: r.top } });
                  }}
                  aria-label="Copy link"
                  data-tip="Copy link"
                  className={act}
                >
                  <Link2 size={16} />
                </button>
              )}
              {sel.length > 0 && canUpload && (
                <button onClick={() => setMoveItems(sel)} aria-label="Move selected" data-tip="Move to…" className={act}>
                  <FolderInput size={16} />
                </button>
              )}
              {sel.length > 0 && (
                <button onClick={() => setPendingDelete(sel)} aria-label="Delete selected" data-tip="Delete" className={`${act} hover:!bg-[var(--err)]/12 hover:!text-[var(--err)]`}>
                  <Trash2 size={16} />
                </button>
              )}
              <button onClick={download} className="btn primary ml-1.5 h-[36px] px-4">
                <Download size={14} /> Download{globalDrives > 1 ? " all" : ""}
              </button>
              <button onClick={() => useSelection.getState().clearAll()} aria-label="Clear selection" data-tip="Clear selection" className={`${act} ml-0.5 text-[var(--mut)]`}>
                <X size={15} />
              </button>
            </FloatingBar>
          );
        })()}
      </div>

      {/* Right preview panel - toggleable so it doesn't obstruct browsing */}
      {/* Details panel slides open/closed (width on the sidebar curve) instead
          of popping; it stays mounted until the closing slide has finished. */}
      <div
        aria-hidden={!showPreview}
        className={`flex min-h-0 shrink-0 overflow-hidden motion-reduce:!transition-none ui-panel side-panel`}
        style={{
          width: showPreview ? 300 : 0,
          marginLeft: showPreview || embedded ? 0 : -14,
          opacity: showPreview ? 1 : 0,
          transition: "width 0.38s var(--side-ease), margin-left 0.38s var(--side-ease), opacity 0.24s ease",
        }}
      >
      {previewMounted && (
      <PreviewPanel
        item={focused}
        rootLabel={displayLabel}
        currentFolderName={segments.length ? segments[segments.length - 1] : displayLabel}
        size={focused ? sizeOf(focused) : 0}
        dateStr={focused ? formatDate(dateOf(focused)) : ""}
        parentName={segments.length ? segments[segments.length - 1] : "ROOT"}
        isStarred={focused ? starred.includes(focused.Path) : false}
        dl={focused ? dlStatusMap.get(focused.Path) : undefined}
        folderSize={focused && focused.IsDir ? folderSizeState(focused.Path) : undefined}
        folderStats={folderStats(focused && focused.IsDir ? focused.Path : path)}
        onIndexFolder={() => indexFolder(focused && focused.IsDir ? focused.Path : path)}
        indexing={showCrawl}
        actions={rowActions}
      />
      )}
      </div>
      </div>

      {/* Delete confirmation (cloud deletes go to the provider Trash - recoverable). */}
      {pendingDelete && pendingDelete.length > 0 && (
        <Dialog
          onClose={() => setPendingDelete(null)}
          tone="danger"
          icon={<Trash2 size={17} />}
          title={`Delete ${pendingDelete.length === 1 ? pendingDelete[0].Name : `${pendingDelete.length} items`}?`}
          subtitle={<>From <span className="text-[var(--ink)]">{displayLabel}</span></>}
          footer={
            <>
              <button className="btn" onClick={() => setPendingDelete(null)}>Cancel</button>
              <button className="btn danger-solid" onClick={confirmDelete}>
                <Trash2 size={15} /> Delete
              </button>
            </>
          }
        >
          {pendingDelete.some((i) => i.IsDir) ? "This includes folders and everything inside them. " : ""}
          It moves to the provider's Trash (Google Drive Trash / Dropbox history) and can be restored there for a limited time.
        </Dialog>
      )}

      {/* New-folder dialog - only for the Columns view (List / Grid name the
          new folder inline, in place, like Finder / Explorer). */}
      {newFolder !== null && (view === "columns" || (grid && grouped)) && (
        <Dialog
          onClose={() => setNewFolder(null)}
          busy={creatingFolder}
          width={400}
          icon={<FolderPlus size={17} />}
          title="New folder"
          subtitle={<>In <span className="text-[var(--ink)]">{segments.length ? segments[segments.length - 1] : displayLabel}</span></>}
          footer={
            <>
              <button className="btn" onClick={() => setNewFolder(null)} disabled={creatingFolder}>Cancel</button>
              <button className="btn primary" onClick={() => void submitNewFolder()} disabled={!newFolder.trim() || creatingFolder}>
                {creatingFolder ? <Loader2 size={15} className="animate-spin" /> : <FolderPlus size={15} />} Create
              </button>
            </>
          }
        >
            <input
              autoFocus
              value={newFolder}
              placeholder="Folder name"
              onChange={(e) => setNewFolder(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") void submitNewFolder();
                else if (e.key === "Escape") setNewFolder(null);
              }}
              className="field w-full outline-none placeholder:text-[var(--text-3)]"
            />
        </Dialog>
      )}

      {/* Right-click context menu (an item, or the empty background) */}
      {menu && <ContextMenu x={menu.x} y={menu.y} items={menuItems(menu.item)} onClose={() => setMenu(null)} />}
      {bgMenu && <ContextMenu x={bgMenu.x} y={bgMenu.y} items={bgMenuItems()} onClose={() => setBgMenu(null)} />}
      {share && <SharePopover account={account} item={share.item} anchor={share.anchor} onClose={() => setShare(null)} />}
      {shareFull && (
        <ShareDialog
          account={account}
          item={{ path: shareFull.Path, id: shareFull.ID ?? "", isDir: shareFull.IsDir }}
          name={shareFull.Name}
          onClose={() => setShareFull(null)}
        />
      )}
      {shareNotion && <ShareToNotion account={account} items={shareNotion} onClose={() => setShareNotion(null)} />}
      {confirmSize && <ConfirmSizeDialog account={account} folders={confirmSize} onClose={() => setConfirmSize(null)} />}
      {moveItems && moveItems.length > 0 && <MoveDialog account={account} items={moveItems} onClose={() => setMoveItems(null)} onMoved={() => setMoveItems(null)} />}
    </div>
  );
}

/** A single hover-revealed row action (index / star / delete). Fixed 28px box so
 *  the cluster reserves consistent width and toggling opacity never shifts layout. */
export function RowAction({
  onClick,
  disabled,
  tip,
  label,
  active,
  danger,
  green,
  children,
}: {
  onClick: (e: React.MouseEvent) => void;
  disabled?: boolean;
  tip: string;
  label: string;
  active?: boolean;
  danger?: boolean;
  green?: boolean;
  children: ReactNode;
}) {
  const hover = danger ? "hover:text-[var(--err)]" : green ? "hover:text-[var(--dl)]" : "hover:text-[var(--acc)]";
  return (
    <button
      onClick={onClick}
      disabled={disabled}
      data-rowbtn
      data-tip={tip}
      aria-label={label}
      className={`flex h-6 w-6 items-center justify-center rounded-[var(--r-sm)] hover:bg-[var(--soft)] disabled:opacity-40 ${
        active ? "text-[var(--acc)]" : `text-[var(--faint)] ${hover}`
      }`}
    >
      {children}
    </button>
  );
}

/**
 * One list-view row. Memoized: without this, resolving a folder's size (which
 * updates `browseSizes` and re-triggers the `items` sort) or ticking the
 * selection Set for one row re-rendered every visible row on every folder in
 * the account. Props are per-row primitives/derived values (not raw store
 * state) precisely so the comparator can tell "did THIS row change".
 */
/**
 * A new folder being named in place (Finder/Explorer style): folder icon +
 * a selected name field, as a list row or a grid tile. Enter or clicking away
 * creates it; Esc cancels.
 */
function NewFolderInline({
  value,
  busy,
  onChange,
  onSubmit,
  onCancel,
  tile,
  problem,
}: {
  value: string;
  busy: boolean;
  /** Why this name won't work (taken / bad character) - shown under it; Enter waits. */
  problem?: string | null;
  onChange: (v: string) => void;
  onSubmit: () => void;
  onCancel: () => void;
  tile?: boolean;
}) {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    ref.current?.focus();
    ref.current?.select();
  }, []);
  const input = (
    <input
      ref={ref}
      value={value}
      disabled={busy}
      spellCheck={false}
      aria-label="New folder name"
      onChange={(e) => onChange(e.target.value)}
      onBlur={() => !busy && !problem && onSubmit()}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === "Enter" && !problem) onSubmit();
        else if (e.key === "Escape") onCancel();
      }}
      aria-invalid={!!problem || undefined}
      onMouseDown={(e) => e.stopPropagation()}
      className={`h-[32px] min-w-0 rounded-[var(--r-sm)] bg-[var(--raised)] px-2.5 text-[13.5px] font-medium text-[var(--ink)] outline-none ${problem ? "shadow-[inset_0_0_0_1.5px_var(--err)]" : "shadow-[inset_0_0_0_1.5px_var(--acc)]"} ${tile ? "w-full text-center" : "w-[420px] max-w-full"}`}
    />
  );
  // Mouse-down (not click) so the input doesn't blur - and submit - first.
  const cancel = !busy && (
    <button
      type="button"
      onMouseDown={(e) => {
        e.preventDefault();
        e.stopPropagation();
        onCancel();
      }}
      aria-label="Cancel new folder"
      data-tip="Cancel"
      className="grid h-6 w-6 shrink-0 place-items-center rounded-[var(--r-sm)] text-[var(--mut)] hover:bg-[var(--hover)] hover:text-[var(--ink)]"
    >
      <X size={13} />
    </button>
  );
  const note = problem && !busy && (
    <span role="alert" className="truncate text-[11.5px] text-[var(--err)]">
      {problem}
    </span>
  );
  if (tile)
    return (
      <div className="animate-item relative flex flex-col items-center gap-1.5 rounded-[var(--r-inner)] bg-[var(--accw)] px-2 pb-2.5 pt-3">
        <span className="absolute right-1 top-1">{cancel}</span>
        <FileIcon name="" isDir size={56} />
        {input}
        {note}
        {busy && <BusyLine kind="new-folder" className="text-[11.5px]" />}
      </div>
    );
  return (
    <div className="flex h-[44px] items-center gap-3 rounded-[var(--r-ctl)] bg-[var(--accw)] pl-1 pr-2">
      <span className="flex h-[34px] w-[34px] shrink-0 items-center justify-center">
        <FileIcon name="" isDir size={28} />
      </span>
      {input}
      {note}
      {busy && <BusyLine kind="new-folder" />}
      <span className="flex-1" />
      {cancel}
    </div>
  );
}

const FileRow = memo(function FileRow({
  item,
  isSelected,
  isDropTarget,
  blink,
  isNew,
  pop,
  vanish,
  isStarred,
  dateStr,
  folderSize,
  folderCount,
  showCrawl,
  folderIndexedFlag,
  visited,
  hasDownloads,
  status,
  dl,
  actions,
}: {
  item: RcItem;
  isSelected: boolean;
  isDropTarget: boolean;
  blink: boolean;
  /** A folder not opened yet that's new here (made in FDM, or new on the drive): "New" tag. */
  isNew?: boolean;
  /** Just created: a little bounce and flash. */
  pop?: boolean;
  /** Being deleted: red flash, bounce out. */
  vanish?: boolean;
  isStarred: boolean;
  dateStr: string;
  folderSize: FolderSizeState;
  folderCount: number | undefined;
  showCrawl: boolean;
  folderIndexedFlag: boolean;
  visited: boolean;
  hasDownloads: boolean;
  status: FolderStatus | undefined;
  dl: DlStatus | undefined;
  actions: RowActions;
}) {
  const ext = extOf(item.Name).replace(/^\./, "").slice(0, 4).toUpperCase();
  const sub = item.IsDir
    ? folderCount != null
      ? `${folderCount.toLocaleString()} file${folderCount === 1 ? "" : "s"}`
      : ""
    : `${ext || "FILE"}${item.Size > 0 ? ` · ${formatBytes(item.Size)}` : ""}`;
  const previewableFlag = !item.IsDir && isPreviewable(item.Name);
  const [nameRef, nameOver] = useOverflowFade<HTMLSpanElement>();
  const cellRef = useRef<HTMLTableCellElement>(null);
  const action = useActionMode(nameRef, cellRef);

  const tile = item.IsDir ? (
    <span className="relative flex h-[34px] w-[34px] shrink-0 items-center justify-center">
      <FileIcon name={item.Name} isDir size={28} />
      {isNew ? <span className="new-badge">New</span> : <FolderBadge hasDownloads={hasDownloads} visited={visited} />}
      {isStarred && <StarBadge beside={isNew ? "new" : hasDownloads || visited ? "dot" : undefined} />}
    </span>
  ) : (
    <span className="relative flex h-[34px] w-[34px] shrink-0 items-center justify-center">
      <FileIcon name={item.Name} isDir={false} size={32} />
      {isStarred && <StarBadge />}
    </span>
  );
  const body = (
    <>
      {tile}
      <span className="min-w-0 flex-1">
        <span className="flex w-full min-w-0 items-center gap-1.5">
          <span ref={nameRef} className={`${NAME_CLIP} text-[13.5px] font-medium text-[var(--ink)] ${nameOver ? FADE_MASK : ""}`}>{item.Name}</span>
        </span>
        {/* Status/download badge sits on the sub-line (with the size/count) so it
            never collides with the fixed hover actions in the Name column. */}
        {(dl || status || sub) && (
          <span className="mt-0.5 flex items-center gap-1.5">
            {dl ? <DownloadBadge status={dl} /> : status ? <StatusBadge status={status} /> : null}
            {sub && <span className="min-w-0 truncate text-[11.5px] text-[var(--faint)]">{sub}</span>}
          </span>
        )}
      </span>
    </>
  );
  const nameCell = <span className="flex min-w-0 items-center gap-3 text-left">{body}</span>;
  // Clicking anywhere on the row (not an interactive child) acts like clicking
  // the name: open a folder, focus a file (double-click previews it).
  const primaryClick = (e: React.MouseEvent) => {
    if ((e.target as HTMLElement).closest("button,input,a,[data-rowbtn]")) return;
    actions.click(item, e);
  };
  const primaryDouble = (e: React.MouseEvent) => {
    if ((e.target as HTMLElement).closest("button,input,a,[data-rowbtn]")) return;
    actions.dblClick(item);
  };
  return (
    <tr
      data-row
      data-path={item.Path}
      data-folder-path={item.IsDir ? item.Path : undefined}
      draggable
      onClick={primaryClick}
      onDoubleClick={primaryDouble}
      onDragStart={(e) => { e.dataTransfer.effectAllowed = "copyMove"; setDragGhost(e, item.Name); actions.dragStart(item); }}
      onDragEnd={() => actions.dragEnd()}
      onDragOver={item.IsDir ? (e) => { if (actions.dragOverFolder(item)) { e.preventDefault(); e.dataTransfer.dropEffect = e.altKey ? "copy" : "move"; } } : undefined}
      onDrop={item.IsDir ? (e) => { e.preventDefault(); actions.drop(item, e.altKey); } : undefined}
      onContextMenu={(e) => { e.preventDefault(); actions.contextMenu(e.clientX, e.clientY, item); }}
      data-hoverable
      onMouseEnter={action.measure}
      onMouseMove={action.measure}
      className={`group cursor-pointer select-none border-b border-[var(--border)]/60 transition-colors duration-100 active:bg-[var(--accw)] ${isDropTarget ? "bg-[var(--accw)] outline-dashed outline-1 -outline-offset-1 outline-[var(--acc)]" : isSelected ? "bg-[var(--accw)]" : blink ? "animate-flash" : "data-[hover]:bg-[var(--hover)]"} ${pop ? "animate-new-pop" : ""} ${vanish ? "animate-vanish" : ""}`}
    >
      <td data-selcol className="w-9 py-2.5 pl-1">
        <input
          type="checkbox"
          aria-label={`Select ${item.Name}`}
          checked={isSelected}
          onChange={() => {}}
          onClick={(e) => { actions.toggle(item.Path, e.shiftKey); actions.focus(item); }}
        />
      </td>
      <td ref={cellRef} className="relative min-w-0 py-1.5 pr-3">
        <div className="flex min-w-0 items-center gap-3">
          {nameCell}
        </div>
        {/* Hover actions - 3 states from useActionMode (fixed / inline-shift / flyout). All share
            the same measured horizontal `left`; with a long name they lift above the row as a
            popover tab, so the name stays readable. */}
        {action.mode === "flyout" ? (
          <div
            className="absolute bottom-full z-20 hidden items-center gap-0.5 whitespace-nowrap rounded-t-[var(--r-ctl)] px-1.5 pb-1.5 pt-1 group-data-[hover]:flex"
            style={{
              ...actionStyle(action),
              // The row tints are translucent; layer them over the solid panel so the row above
              // never shows through the lifted tab.
              background: `linear-gradient(${isSelected || isDropTarget ? "var(--accw)" : "var(--hover)"}, ${isSelected || isDropTarget ? "var(--accw)" : "var(--hover)"}), var(--panel)`,
            }}
          >
            <ActionButtons />
          </div>
        ) : (
          // Full row height (inset-y-0, no translate centring) so it never sits half a row up.
          <div
            className={`row-acts absolute inset-y-0 hidden items-center gap-0.5 group-data-[hover]:flex ${isSelected || isDropTarget ? "is-sel" : ""}`}
            style={actionStyle(action)}
          >
            <ActionButtons />
          </div>
        )}
      </td>
      <td className="hidden whitespace-nowrap py-2 text-[var(--text-3)] lg:table-cell">{dateStr}</td>
      <td className="tnum whitespace-nowrap py-2 text-right text-[var(--text-2)]">
        <SizeCell item={item} folderSize={folderSize} onCalcSize={actions.calcSize} />
      </td>
      <td className="hidden py-2.5 pl-6 text-[var(--text-3)] lg:table-cell">{typeText(item.Name, item.IsDir)}</td>
    </tr>
  );

  function ActionButtons() {
    return (
      <>
            {previewableFlag && (
              <RowAction onClick={() => actions.openPreview(item)} tip="Preview" label={`Preview ${item.Name}`}>
                <Eye size={14} />
              </RowAction>
            )}
            <RowAction onClick={() => actions.download(item)} tip="Download" label={`Download ${item.Name}`} green>
              <Download size={14} />
            </RowAction>
            <RowAction onClick={(e) => actions.share(item, { x: e.clientX, y: e.clientY })} tip="Copy link" label={`Copy link to ${item.Name}`}>
              <Link2 size={14} />
            </RowAction>
            {item.IsDir && (
              <RowAction
                onClick={() => actions.indexFolder(item.Path)}
                disabled={showCrawl}
                tip={folderIndexedFlag ? "Re-index folder" : "Index folder"}
                label={`Index ${item.Name}`}
              >
                <FolderSearch size={14} />
              </RowAction>
            )}
            <RowAction
              onClick={() => actions.toggleStar(item)}
              tip={isStarred ? "Unstar" : "Star"}
              label="Star"
              active={isStarred}
            >
              <Star size={14} fill={isStarred ? "currentColor" : "none"} />
            </RowAction>
            <RowAction onClick={() => actions.deleteOne(item)} tip="Move to Trash" label={`Delete ${item.Name}`} danger>
              <Trash2 size={14} />
            </RowAction>
      </>
    );
  }
},
(prev, next) =>
  prev.item === next.item &&
  prev.isSelected === next.isSelected &&
  prev.isDropTarget === next.isDropTarget &&
  prev.blink === next.blink &&
  prev.isNew === next.isNew &&
  prev.pop === next.pop &&
  prev.vanish === next.vanish &&
  prev.isStarred === next.isStarred &&
  prev.dateStr === next.dateStr &&
  prev.folderCount === next.folderCount &&
  prev.showCrawl === next.showCrawl &&
  prev.folderIndexedFlag === next.folderIndexedFlag &&
  prev.visited === next.visited &&
  prev.hasDownloads === next.hasDownloads &&
  prev.status === next.status &&
  prev.dl?.state === next.dl?.state &&
  prev.dl?.pct === next.dl?.pct &&
  folderSizeEqual(prev.folderSize, next.folderSize));

/** One grid-view card - same memoization rationale as FileRow. */
const FileGridItem = memo(function FileGridItem({
  item,
  isSelected,
  isDropTarget,
  blink,
  isNew,
  isStarred,
  pop,
  vanish,
  folderSize,
  folderCount,
  visited,
  hasDownloads,
  status,
  dl,
  gridIndex,
  actions,
}: {
  item: RcItem;
  isSelected: boolean;
  isDropTarget: boolean;
  blink: boolean;
  isNew?: boolean;
  isStarred?: boolean;
  pop?: boolean;
  vanish?: boolean;
  folderSize: FolderSizeState;
  folderCount: number | undefined;
  visited: boolean;
  hasDownloads: boolean;
  status: FolderStatus | undefined;
  dl: DlStatus | undefined;
  gridIndex: number;
  actions: RowActions;
}) {
  // Size + count line (gray, under the name). macOS-style: shown only when known.
  const sizeStr = !item.IsDir
    ? (item.Size > 0 ? formatBytes(item.Size) : "")
    : (folderSize.kind === "known" && folderSize.bytes > 0 ? formatBytes(folderSize.bytes) : "");
  const countStr = item.IsDir && folderCount != null ? `${folderCount.toLocaleString()} file${folderCount === 1 ? "" : "s"}` : "";
  const meta = [sizeStr, countStr].filter(Boolean).join(" · ");
  return (
    <div
      data-item
      data-path={item.Path}
      data-folder-path={item.IsDir ? item.Path : undefined}
      draggable
      onDragStart={(e) => { e.dataTransfer.effectAllowed = "copyMove"; setDragGhost(e, item.Name); actions.dragStart(item); }}
      onDragEnd={() => actions.dragEnd()}
      onDragOver={item.IsDir ? (e) => { if (actions.dragOverFolder(item)) { e.preventDefault(); e.dataTransfer.dropEffect = e.altKey ? "copy" : "move"; } } : undefined}
      onDrop={item.IsDir ? (e) => { e.preventDefault(); actions.drop(item, e.altKey); } : undefined}
      onContextMenu={(e) => { e.preventDefault(); actions.contextMenu(e.clientX, e.clientY, item); }}
      style={{ animationDelay: `${Math.min(gridIndex, 16) * 22}ms` }}
      data-hoverable
      className={`animate-item group relative flex select-none flex-col items-center rounded-[var(--r-inner)] px-1 pb-2.5 pt-3 transition-colors duration-100 ${isDropTarget ? "bg-[var(--accw)] outline-dashed outline-1 -outline-offset-1 outline-[var(--acc)]" : blink ? "animate-flash" : ""} ${pop ? "animate-new-pop" : ""} ${vanish ? "animate-vanish" : ""}`}
    >
      <input
        type="checkbox"
        aria-label={`Select ${item.Name}`}
        checked={isSelected}
        onChange={() => {}}
        onClick={(e) => { actions.toggle(item.Path, e.shiftKey); actions.focus(item); }}
        data-selcheck
        className={`absolute left-2 top-2 z-10 transition-opacity ${isSelected ? "opacity-100" : "opacity-0"}`}
      />
      <button
        className="flex w-full flex-col items-center gap-1.5"
        onClick={(e) => actions.click(item, e)}
        onDoubleClick={() => actions.dblClick(item)}
      >
        {/* Icon "container" - big glyph on a rounded tile that lights up on
            hover/selection (the macOS Finder look). The name sits BELOW it. */}
        <span className={`relative flex h-[64px] w-[64px] items-center justify-center rounded-[var(--r-win)] transition-colors ${isSelected ? "bg-[var(--accw)]" : "group-data-[hover]:bg-[var(--soft)]"}`}>
          <FileIcon name={item.Name} isDir={item.IsDir} size={item.IsDir ? 46 : 50} />
          {isNew ? <span className="new-badge is-big">New</span> : item.IsDir && <FolderBadge hasDownloads={hasDownloads} visited={visited} />}
          {isStarred && <StarBadge big beside={isNew ? "new" : item.IsDir && (hasDownloads || visited) ? "dot" : undefined} />}
        </span>
        {/* Name under the icon; selected name gets a macOS-style pill. */}
        <span className={`mt-0.5 line-clamp-2 max-w-full rounded-[var(--r-sm)] px-1.5 text-center text-[12.5px] leading-tight ${isSelected ? "bg-[var(--acc)] text-[var(--onacc)]" : "text-[var(--text)]"}`}>{item.Name}</span>
        {meta && <span className="tnum text-[11px] text-[var(--text-3)]">{meta}</span>}
        {dl ? <DownloadBadge status={dl} /> : status ? <StatusBadge status={status} /> : null}
      </button>
    </div>
  );
},
(prev, next) =>
  prev.item === next.item &&
  prev.isSelected === next.isSelected &&
  prev.isDropTarget === next.isDropTarget &&
  prev.blink === next.blink &&
  prev.isNew === next.isNew &&
  prev.isStarred === next.isStarred &&
  prev.pop === next.pop &&
  prev.vanish === next.vanish &&
  prev.folderCount === next.folderCount &&
  prev.visited === next.visited &&
  prev.hasDownloads === next.hasDownloads &&
  prev.status === next.status &&
  prev.dl?.state === next.dl?.state &&
  prev.dl?.pct === next.dl?.pct &&
  prev.gridIndex === next.gridIndex &&
  folderSizeEqual(prev.folderSize, next.folderSize));

/**
 * A starred file or folder: a small star badge on the icon's bottom-right corner, like the New tag.
 * When that corner already has the New tag or a folder dot, the star sits just to its left.
 */
function StarBadge({ big = false, beside }: { big?: boolean; beside?: "new" | "dot" }) {
  return (
    <span className={`star-badge ${big ? "is-big" : ""} ${beside ? `beside-${beside}` : ""}`} aria-label="Starred">
      <Star size={big ? 10 : 8} fill="currentColor" strokeWidth={0} />
    </span>
  );
}

/** Shimmer placeholder rows shown while a folder/index loads, shaped like the
 *  file table so the transition to real rows reads as instant. */
/** One TYPE/SIZE/… row in the preview panel. */
export function PvRow({ k, v, mono, wrap }: { k: string; v: string; mono?: boolean; wrap?: boolean }) {
  return (
    <div className={`flex justify-between gap-3 text-[13px] ${wrap ? "" : "items-center"}`}>
      <span className="shrink-0 text-[var(--mut)]">{k}</span>
      <span className={`${mono ? "tnum" : ""} select-text text-[var(--ink)] ${wrap ? "break-all text-right" : "truncate"}`}>{v}</span>
    </div>
  );
}

/** Right preview panel - a focused file's details + actions, or a folder card. */
function PreviewPanel({
  item, rootLabel, currentFolderName, size, dateStr, parentName, isStarred, dl, folderSize, folderStats, onIndexFolder, indexing, actions,
}: {
  item: RcItem | null;
  rootLabel: string;
  currentFolderName: string;
  size: number;
  dateStr: string;
  parentName: string;
  isStarred: boolean;
  dl: DlStatus | undefined;
  folderSize: FolderSizeState | undefined;
  folderStats: { files: number; folders: number; indexed: boolean };
  onIndexFolder: () => void;
  indexing: boolean;
  actions: RowActions;
}) {
  if (item && !item.IsDir) {
    const ft = fileType(item.Name, false);
    const previewable = isPreviewable(item.Name);
    const kind = isVideo(item.Name) ? "VIDEO PREVIEW" : previewable ? "PREVIEW" : (extOf(item.Name).replace(/^\./, "").toUpperCase() || "FILE");
    const downloading = dl?.state === "downloading";
    return (
      <div className="flex w-[300px] shrink-0 flex-col overflow-y-auto">
        <div className="px-[18px] pt-[18px]">
          <div
            className="relative flex aspect-video flex-col items-center justify-center gap-2 overflow-hidden rounded-[var(--r-inner)] shadow-[inset_0_0_0_1px_var(--edge)]"
            style={{ background: "repeating-linear-gradient(45deg,var(--well) 0 10px,var(--panel) 10px 20px)" }}
          >
            {previewable ? (
              <button onClick={() => actions.openPreview(item)} className="flex h-10 w-10 items-center justify-center rounded-full bg-[var(--acc)] hover:opacity-90" aria-label="Preview">
                <Play size={15} className="text-[var(--onacc)]" fill="currentColor" />
              </button>
            ) : (
              <FileIcon name={item.Name} isDir={false} size={44} />
            )}
            <span className="text-[11.5px] text-[var(--mut)]">{kind.charAt(0) + kind.slice(1).toLowerCase()}</span>
          </div>
          <div data-copy={item.Name} className="mt-3.5 break-all text-[16px] font-medium tracking-[-0.01em] text-[var(--ink)]">
            <span className="select-text">{item.Name}</span>
            <CopyButton text={item.Name} className="ml-1 align-[-3px]" />
          </div>
          <div className="mt-0.5 text-[12.5px] text-[var(--mut)]">{rootLabel} · {parentName}</div>
        </div>
        <div className="flex flex-col gap-2.5 px-[18px] py-4">
          <PvRow k="Type" v={ft.ext ? (ft.label === ft.ext ? ft.ext : `${ft.ext} · ${ft.label}`) : ft.label} />
          <PvRow k="Size" v={size > 0 ? formatBytes(size) : "-"} mono />
          <PvRow k="Modified" v={dateStr || "-"} mono />
          <PvRow k="Path" v={"/" + item.Path} wrap />
        </div>
        <div className="mt-auto flex flex-col gap-2 px-[18px] pb-[18px]">
          {downloading && dl && (
            <div className="flex items-center gap-2">
              <span className="block h-1.5 flex-1 overflow-hidden rounded-full bg-[var(--well)]"><span className="block h-full rounded-full bg-[var(--acc)]" style={{ width: `${dl.pct ?? 0}%` }} /></span>
              <span className="tnum text-[12px] font-semibold text-[var(--ink)]">{dl.pct ?? 0}%</span>
            </div>
          )}
          <button onClick={() => actions.download(item)} className="btn primary w-full">
            <Download size={15} /> Download
          </button>
          <div className="flex gap-2">
            {previewable && (
              <button onClick={() => actions.openPreview(item)} className="btn flex-1">
                <Eye size={14} /> Preview
              </button>
            )}
            <button onClick={() => actions.toggleStar(item)} className="btn flex-1">
              <Star size={14} fill={isStarred ? "currentColor" : "none"} className={isStarred ? "text-[var(--warn)]" : ""} /> Star
            </button>
          </div>
          <button onClick={(e) => actions.share(item, { x: e.clientX, y: e.clientY })} className="btn w-full">
            <Link2 size={14} /> Copy link
          </button>
        </div>
      </div>
    );
  }
  // Folder focused, or nothing focused → show the current/selected folder with
  // its RECURSIVE totals (all files + all subfolders anywhere beneath it).
  const name = item ? item.Name : currentFolderName;
  const sizeStr = folderSize?.kind === "known" && folderSize.bytes > 0 ? formatBytes(folderSize.bytes) : folderSize?.kind === "loading" ? "…" : "-";
  const fmt = (n: number) => n.toLocaleString();
  return (
    <div className="ui-panel flex w-[300px] shrink-0 flex-col overflow-y-auto">
      <div className="flex flex-col items-center gap-2.5 px-6 pt-7 text-center">
        <FileIcon name={name} isDir size={52} />
        <div className="break-all text-[16px] font-medium tracking-[-0.01em] text-[var(--ink)]">{name}</div>
        <div className="text-[12.5px] text-[var(--mut)]">{rootLabel}</div>
      </div>

      <div className="flex flex-col gap-2.5 px-[18px] py-4">
        <PvRow k="Type" v="Folder" />
        <PvRow k="Size" v={sizeStr} mono />
        {/* Recursive totals - every file/subfolder anywhere beneath this folder,
            not just its direct children. Available once the subtree is indexed. */}
        {folderStats.indexed ? (
          <>
            <PvRow k="Files" v={fmt(folderStats.files)} mono />
            <PvRow k="Folders" v={fmt(folderStats.folders)} mono />
          </>
        ) : (
          <div className="flex items-center justify-between gap-3 text-[13px]">
            <span className="text-[var(--mut)]">Contents</span>
            <button onClick={onIndexFolder} disabled={indexing} className="btn h-[28px] px-2.5 text-[12px]">
              {indexing ? <Loader2 size={12} className="animate-spin" /> : <FolderSearch size={12} />} Count all
            </button>
          </div>
        )}
      </div>

      <div className="mt-auto flex flex-col gap-2 px-[18px] pb-[18px]">
        {item ? (
          <button onClick={() => actions.download(item)} className="btn primary w-full">
            <Download size={15} /> Download folder
          </button>
        ) : (
          <div className="py-4 text-center text-[12.5px] text-[var(--mut)]">Select a file to see its details</div>
        )}
      </div>
    </div>
  );
}

/** Finder-style Miller-columns view: one column per path level, the active
 *  child highlighted; click a folder to descend, a file to preview it. Each
 *  ancestor level is listed on demand from the browse cache. */
function ColumnsView({
  account, rootLabel, path, focusedPath, selectedPaths, folderSizeState, dropTarget, actions,
  visitedSet, folderHasDownloads, folderStatusMap, dlStatusMap, arrange, onMarquee,
}: {
  account: Account;
  rootLabel: string;
  path: string;
  focusedPath: string | null;
  selectedPaths: Set<string>;
  folderSizeState: (p: string) => FolderSizeState;
  dropTarget: string | null;
  actions: RowActions;
  visitedSet: Set<string>;
  folderHasDownloads: (p: string) => boolean;
  folderStatusMap: Record<string, FolderStatus> | undefined;
  dlStatusMap: Map<string, DlStatus>;
  arrange: (items: RcItem[]) => { key: string; label: string; items: RcItem[] }[];
  onMarquee: (e: React.MouseEvent<HTMLDivElement>) => void;
}) {
  const listings = useBrowse((s) => s.listings);
  const hiddenCols = useBrowse((s) => s.hidden[account.id]);
  const segs = path ? path.split("/") : [];
  const prefixes: string[] = [];
  for (let i = 0; i <= segs.length; i++) prefixes.push(segs.slice(0, i).join("/"));
  const scrollerRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    for (const p of prefixes) void useBrowse.getState().ensure(account, p);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [account, path]);
  useEffect(() => {
    const el = scrollerRef.current;
    if (el) el.scrollLeft = el.scrollWidth;
  }, [path]);

  return (
    <div ref={scrollerRef} onMouseDown={onMarquee} data-testid="file-list" className="flex min-h-0 flex-1 overflow-x-auto">
      {prefixes.map((prefix, i) => {
        const raw0 = listings[browseKey(account.id, prefix)];
        // Items being deleted vanish at once (see confirmDelete).
        const raw = raw0 && hiddenCols?.length ? raw0.filter((it) => !hiddenCols.some((h) => it.Path === h || it.Path.startsWith(`${h}/`))) : raw0;
        const groups = raw ? arrange(raw) : undefined;
        const list = groups ? groups.flatMap((g) => g.items) : undefined;
        const activeName = segs[i]; // the child descended into (undefined in the last column)
        const header = i === 0 ? rootLabel : (segs[i - 1] ?? "");
        return (
          <div key={prefix || "root"} className="w-[250px] shrink-0 overflow-y-auto border-r border-[var(--line)] p-2">
            <div className="flex justify-between px-2 pb-2 pt-1">
              <span className="truncate text-[12px] text-[var(--mut)]">{header || "Drive"}</span>
              <span className="shrink-0 text-[9.5px] text-[var(--faint)]">{list?.length ?? ""}</span>
            </div>
            {list === undefined ? (
              // Skeleton confined to THIS column - already-loaded columns stay visible.
              <div data-testid="column-skeleton">
                {Array.from({ length: 8 }).map((_, si) => (
                  <div key={si} className="flex items-center gap-2 px-2 py-[7px]" style={{ opacity: Math.max(0.25, 1 - si * 0.1) }}>
                    <Skeleton className="h-[16px] w-[14px] shrink-0 rounded-[4px]" />
                    <Skeleton className="h-[9px] rounded-full" style={{ width: `${45 + ((si * 19) % 40)}%` }} />
                  </div>
                ))}
              </div>
            ) : list.length === 0 ? (
              <div className="px-2 py-2 text-[11px] text-[var(--faint)]">Empty</div>
            ) : (
              groups!.map((g) => (
                <Fragment key={g.key}>
                  {g.label && (
                    <div className="flex items-center gap-2 px-2 pb-1 pt-2.5">
                      <span className=" text-[12px] text-[var(--faint)]">{g.label}</span>
                      <span className=" text-[9px] text-[var(--faint)]">· {g.items.length}</span>
                    </div>
                  )}
                  {g.items.map((it) => {
                const active = it.IsDir && it.Name === activeName;
                const focused = it.Path === focusedPath;
                const checked = selectedPaths.has(it.Path);
                const fs = it.IsDir ? folderSizeState(it.Path) : undefined;
                const meta = it.IsDir
                  ? (fs?.kind === "known" && fs.bytes > 0 ? formatBytes(fs.bytes) : "")
                  : (it.Size > 0 ? formatBytes(it.Size) : "");
                const hi = active || focused || checked;
                const hasDl = it.IsDir && folderHasDownloads(it.Path);
                const visited = it.IsDir && visitedSet.has(it.Path);
                const dl = dlStatusMap.get(it.Path);
                const st = folderStatusMap?.[it.Path] ?? (hasDl ? ("downloaded" as const) : undefined);
                return (
                  <div
                    key={it.ID ?? it.Path}
                    data-item
                    data-path={it.Path}
                    data-folder-path={it.IsDir ? it.Path : undefined}
                    draggable
                    onDragStart={(e) => { e.dataTransfer.effectAllowed = "copyMove"; setDragGhost(e, it.Name); actions.dragStart(it); }}
                    onDragEnd={() => actions.dragEnd()}
                    onDragOver={it.IsDir ? (e) => { if (actions.dragOverFolder(it)) { e.preventDefault(); e.dataTransfer.dropEffect = e.altKey ? "copy" : "move"; } } : undefined}
                    onDrop={it.IsDir ? (e) => { e.preventDefault(); actions.drop(it, e.altKey); } : undefined}
                    onClick={(e) => (e.shiftKey ? actions.toggle(it.Path, true, list) : it.IsDir ? actions.openDir(it) : actions.focus(it))}
                    onDoubleClick={() => !it.IsDir && isPreviewable(it.Name) && actions.openPreview(it)}
                    onContextMenu={(e) => { e.preventDefault(); actions.contextMenu(e.clientX, e.clientY, it); }}
                    data-hoverable
                    className={`group flex cursor-pointer select-none items-center gap-2 rounded-[var(--r-ctl)] px-2 py-1.5 ${it.Path === dropTarget ? "bg-[var(--accw)] outline-dashed outline-1 outline-[var(--acc)]" : hi ? "bg-[var(--accw)]" : "data-[hover]:bg-[var(--soft)]"}`}
                  >
                    {/* Selection tick - folders too. Shift ranges within this column. */}
                    <button
                      onClick={(e) => { e.stopPropagation(); actions.toggle(it.Path, e.shiftKey, list); actions.focus(it); }}
                      aria-label={`Select ${it.Name}`}
                      className={`flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded-[var(--r-sm)] border ${checked ? "border-[var(--acc)] bg-[var(--acc)]" : "border-[var(--line2)] opacity-0 group-data-[hover]:opacity-100"}`}
                    >
                      {checked && <Check size={8} strokeWidth={4} className="text-[var(--onacc)]" />}
                    </button>
                    <span className="relative shrink-0">
                      <FileIcon name={it.Name} isDir={it.IsDir} size={it.IsDir ? 16 : 17} />
                      {/* Mini open/downloaded dot - column-sized version of FolderBadge. */}
                      {(hasDl || visited) && (
                        <span
                          data-tip={hasDl ? "Has downloads" : "Opened"}
                          className={`absolute -bottom-0.5 -right-0.5 h-1.5 w-1.5 rounded-full ring-2 ring-[var(--surface)] ${hasDl ? "bg-[var(--dl)]" : "bg-[var(--text-3)]"}`}
                        />
                      )}
                    </span>
                    <span className={`min-w-0 flex-1 text-[12.5px] ${FADE_NAME} ${hi ? "font-semibold text-[var(--acc)]" : "text-[var(--ink)]"}`}>{it.Name}</span>
                    {dl ? <DownloadBadge status={dl} /> : st ? <StatusBadge status={st} /> : meta ? <span className="shrink-0 text-[10px] text-[var(--faint)]">{meta}</span> : null}
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        const r = e.currentTarget.getBoundingClientRect();
                        actions.contextMenu(r.left, r.bottom + 2, it);
                      }}
                      aria-label={`Actions for ${it.Name}`}
                      className="hidden shrink-0 rounded-[var(--r-sm)] p-0.5 text-[var(--faint)] hover:bg-[var(--line)] hover:text-[var(--ink)] group-data-[hover]:block"
                    >
                      <MoreHorizontal size={13} />
                    </button>
                    {it.IsDir && <ChevronRight size={12} className={`shrink-0 ${active ? "text-[var(--acc)]" : "text-[var(--faint)]"}`} />}
                  </div>
                );
                  })}
                </Fragment>
              ))
            )}
          </div>
        );
      })}
      <div className="min-w-[24px] flex-1" />
    </div>
  );
}

/** Loading placeholder that mirrors a real list row - checkbox, file tile,
 *  name + meta line, Modified / Size / Type - so content lands in place with no
 *  jump. One shimmer sweeps across every bar together (fixed attachment), and
 *  rows fade out further down to read as "more coming". */
const SKELETON_NAME = [46, 62, 38, 70, 52, 34, 58, 44, 66, 40];
export function FileListSkeleton() {
  return (
    <table className="w-full table-fixed border-collapse" data-testid="file-list-skeleton" aria-hidden>
      <tbody>
        {SKELETON_NAME.map((w, i) => (
          <tr key={i} className="border-b border-[var(--border)]/60" style={{ opacity: Math.max(0.25, 1 - i * 0.085) }}>
            <td className="w-9 py-2.5 pl-1">
              <Skeleton className="h-[14px] w-[14px] rounded-[4px]" />
            </td>
            <td className="py-1.5 pr-3">
              <div className="flex items-center gap-3">
                <Skeleton className="h-[30px] w-[26px] shrink-0 rounded-[calc(7px*var(--r-scale))]" />
                <div className="min-w-0 flex-1">
                  <Skeleton className="h-[11px] rounded-full" style={{ width: `${w}%`, maxWidth: 360 }} />
                  <Skeleton className="mt-[7px] h-[8px] rounded-full" style={{ width: `${Math.round(w * 0.45)}%`, maxWidth: 140 }} />
                </div>
              </div>
            </td>
            <td className="hidden w-32 py-2.5 lg:table-cell">
              <Skeleton className="h-[9px] w-[72px] rounded-full" />
            </td>
            <td className="w-24 py-2.5">
              <Skeleton className="ml-auto h-[9px] w-[44px] rounded-full" />
            </td>
            <td className="hidden w-24 py-2.5 pl-6 lg:table-cell">
              <Skeleton className="h-[9px] w-[34px] rounded-full" />
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** Grid-view counterpart of FileListSkeleton: tiles laid out on the SAME
 *  auto-fill grid as real items (icon block, name, meta), fading row by row. */
export function FileGridSkeleton() {
  return (
    <div className="grid grid-cols-[repeat(auto-fill,minmax(136px,1fr))] gap-1 py-2" data-testid="file-grid-skeleton" aria-hidden>
      {Array.from({ length: 24 }).map((_, i) => (
        <div
          key={i}
          className="flex flex-col items-center px-1 pb-2.5 pt-3"
          style={{ opacity: Math.max(0.25, 1 - Math.floor(i / 6) * 0.2) }}
        >
          <span className="flex h-[64px] w-[64px] items-center justify-center">
            <Skeleton className={i % 3 === 0 ? "h-[40px] w-[48px] rounded-[calc(9px*var(--r-scale))]" : "h-[50px] w-[42px] rounded-[calc(9px*var(--r-scale))]"} />
          </span>
          <Skeleton className="mt-2.5 h-[10px] rounded-full" style={{ width: `${SKELETON_NAME[i % SKELETON_NAME.length] + 18}%` }} />
          <Skeleton className="mt-[6px] h-[8px] w-[34%] rounded-full" />
        </div>
      ))}
    </div>
  );
}

/** Friendly empty-state copy for the three empty cases (search / starred / folder). */
/**
 * An empty folder you can upload to: a dashed drop zone - drop files anywhere here, or pick them -
 * with other ways to get started (new folder, upload files, upload a folder). Dropbox-style.
 */
function EmptyFolderDrop({
  dragging,
  delivery = null,
  progress,
  onDelivered,
  names = [],
  target,
  onUploadFiles,
  onUploadFolder,
  onNewFolder,
}: {
  dragging: boolean;
  delivery?: Delivery | null;
  progress?: { total: number; finished: number };
  onDelivered?: () => void;
  names?: string[];
  target: string;
  onUploadFiles: () => void;
  onUploadFolder: () => void;
  onNewFolder: () => void;
}) {
  const zoneRef = useRef<HTMLDivElement>(null);
  const anchorRef = useRef<HTMLDivElement>(null);
  return (
    <div ref={zoneRef} className={`empty-drop relative flex min-h-[320px] flex-1 flex-col items-center justify-center gap-4 overflow-hidden px-6 py-10 text-center ${dragging ? "is-drag" : ""}`}>
      <UploadScene zoneRef={zoneRef} anchorRef={anchorRef} dragging={dragging} delivery={delivery} onDelivered={onDelivered} />
      {/* where the package sits (the scene draws it there) */}
      <div ref={anchorRef} className="relative h-[150px] w-[240px] shrink-0" />
      <div>
        <div className="text-[15px] font-semibold text-[var(--ink)]">
          {delivery ? (
            progress && progress.total > 0 && progress.finished === progress.total ? (
              <>Uploaded to <span className="text-[var(--acc)]">{target}</span></>
            ) : (
              <>Uploading to <span className="text-[var(--acc)]">{target}</span></>
            )
          ) : dragging ? (
            <>Drop to upload to <span className="text-[var(--acc)]">{target}</span></>
          ) : (
            "This folder is empty"
          )}
        </div>
        <div className="mt-1 text-[13px] text-[var(--mut)]">
          {delivery ? (
            progress && progress.total > 1 ? (
              `${progress.finished} of ${progress.total} done`
            ) : (
              <span className="busy-text">{delivery.names.length === 1 ? delivery.names[0] : `${delivery.names.length} items`}</span>
            )
          ) : dragging ? (
            names.length > 0 ? (
              <span className="mt-2 inline-flex max-w-[520px] flex-wrap justify-center gap-1.5">
                {names.slice(0, 3).map((n, i) => (
                  <span key={`${n}-${i}`} className="drag-chip" style={{ animationDelay: `${i * 60}ms` }}>
                    <FileIcon name={n} isDir={!/\.[A-Za-z0-9]{1,8}$/.test(n)} size={16} />
                    <span className="truncate">{n}</span>
                  </span>
                ))}
                {names.length > 3 && <span className="drag-chip">+{names.length - 3} more</span>}
              </span>
            ) : (
              "Let go to start uploading"
            )
          ) : (
            <>
              Drop anything here to{" "}
              <button onClick={onUploadFiles} className="font-semibold text-[var(--ink)] underline decoration-[var(--edge-strong)] underline-offset-4 hover:decoration-[var(--ink)]">
                upload
              </button>
            </>
          )}
        </div>
      </div>
      <div className={`mt-6 transition-opacity duration-200 ${dragging || delivery ? "pointer-events-none opacity-0" : ""}`}>
        <div className="mb-2.5 text-[12px] text-[var(--faint)]">Other ways to get started</div>
        <div className="flex flex-wrap justify-center gap-2">
          <button onClick={onNewFolder} className="btn">
            <FolderPlus size={14} /> Create a folder
          </button>
          <button onClick={onUploadFiles} className="btn">
            <FileUp size={14} /> Upload files
          </button>
          <button onClick={onUploadFolder} className="btn">
            <FolderUp size={14} /> Upload a folder
          </button>
        </div>
      </div>
    </div>
  );
}

function BrowseEmptyState({ q, section }: { q: string; section: Section }) {
  const Icon = q ? FileSearch : section === "starred" ? Star : FolderOpen;
  const title = q ? "No matches" : section === "starred" ? "No starred items yet" : "This folder is empty";
  const body = q
    ? `Nothing matches “${q}”.`
    : section === "starred"
      ? "Starred items show up here."
      : "No files here.";
  return <EmptyState icon={<Icon size={20} />} title={title} body={body} />;
}

