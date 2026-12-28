import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Check, CheckSquare, ChevronLeft, ChevronRight, Columns3, Copy, FolderOpen, FolderPlus, FolderTree, HardDrive, Layers, LayoutGrid, Link2, List as ListIcon, MoreHorizontal, RefreshCw, Share, TextSearch, Trash2, X } from "lucide-react";
import { UploadIcon } from "../icons";
import { Button } from "../ui";
import { CopyButton } from "../ui/CopyText";
import { DockedPanel } from "../ui/DockedPanel";
import { MorphPopover } from "../ui/MorphPopover";
import { PaneGlyph } from "../ui/PaneGlyph";
import { FloatingBar, GROUP_KEY, loadSort, loadView, SORT_KEY, VIEW_KEY, type ViewMode } from "../BrowsePane";
import { groupItems, sortItems, type GroupBy, type SortResolvers } from "../../lib/sort";
import { useRowHover } from "../../lib/use-row-hover";
import { openLocalFile, opensInFdm } from "../../lib/local-review";
import { loadJson, saveJson } from "../../lib/persisted";
import { useProjects } from "../../store/projects";
import { useApp } from "../../store/app";
import { useToasts } from "../../store/toast";
import { fileOpen } from "../../lib/tauri/files";
import { Dialog } from "../ui/Dialog";
import { formatBytes } from "../../lib/format";
import { classifyDriveFolders, projectLabel, type ClassifiedFolder } from "../../lib/projects/pipeline";
import { type ExtDrive, type NotionProject } from "../../lib/tauri/projects";
import { revealPath } from "../../lib/tauri/commands";
import { useDriveName } from "../../lib/projects/use-drive-name";
import { clean, crumbs, parentOf as parentPath, folderStatuses, KIND_COLOR, KIND_LABEL, KINDS, pathsOfKind, type DriveKind } from "../../lib/projects/drive-files";
import { useDriveSizes } from "../../store/drive-sizes";
import { BIN, useDriveActions } from "./drive-actions";
import { DriveFiles, type DriveItem, type DriveSort } from "./DriveFiles";
import { DriveInfo } from "./DriveInfo";
import { StorageCard } from "./StorageCard";

/** Up to this many unmatched folders show directly; more start collapsed. */
const UNMATCHED_SHOWN = 5;

/** Whether the page's right panel is open (per machine). */
const PANEL_KEY = "drives_panel";
/** ...and whether the storage card is unfolded. */
const STORAGE_KEY = "drives_storage";
const names = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });
interface LocalEntry { name: string; path: string; is_dir: boolean; size: number; modified: number }
const toItem = (e: LocalEntry): DriveItem => ({
  Name: e.name, Path: e.path, Size: e.is_dir ? -1 : e.size, IsDir: e.is_dir, ModTime: e.modified ? new Date(e.modified).toISOString() : "", MimeType: "",
});
const listFolder = async (path: string, showHidden = false) => ((await invoke<{ entries: LocalEntry[] } | undefined>("local_list", { path, showHidden }))?.entries ?? []);

/**
 * One connected drive, laid out like the Files browser: the open folder as the page's title, its toolbar and
 * its files - with what takes up the drive's space above them, and what can be freed beside them.
 */
export function DriveDetail({
  drive, known, confirmed, focus, offline, onRescan,
}: {
  drive: ExtDrive;
  known: NotionProject[];
  confirmed: Record<string, string>;
  focus?: string;
  /** The side panel while nothing is picked: the drives that aren't connected. */
  offline?: React.ReactNode;
  onRescan: () => void;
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
  // What's picked, and the one picked last (the details panel's).
  const [sel, setSel] = useState<DriveItem[]>([]);
  const [picked, setPickedOne] = useState<DriveItem | null>(null);
  const [selecting, setSelecting] = useState(false);
  const setPicked = useCallback((i: DriveItem | null) => {
    setSel(i ? [i] : []);
    setPickedOne(i);
    if (!i) setSelecting(false);
  }, []);
  const selPaths = useMemo(() => new Set(sel.map((i) => i.Path)), [sel]);
  const pick = (i: DriveItem, keys: { shiftKey: boolean; metaKey: boolean; ctrlKey: boolean }, list: DriveItem[]) => {
    const from = keys.shiftKey && picked ? list.findIndex((x) => x.Path === picked.Path) : -1;
    const to = list.findIndex((x) => x.Path === i.Path);
    if (from >= 0 && to >= 0) {
      const range = list.slice(Math.min(from, to), Math.max(from, to) + 1);
      setSel((s) => (selecting ? [...s.filter((x) => !range.some((y) => y.Path === x.Path)), ...range] : range));
      if (selecting) setPickedOne(i); // a plain Shift range keeps growing from where it began
    } else if (selecting || keys.metaKey || keys.ctrlKey) {
      setSel((s) => (s.some((x) => x.Path === i.Path) ? s.filter((x) => x.Path !== i.Path) : [...s, i]));
      setPickedOne(i);
    } else setPicked(i);
  };
  const filePanel = useRef<HTMLDivElement>(null);
  useRowHover();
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
        const l = await listFolder(p, true).catch(() => []);
        if (!alive) return;
        const sum = l.reduce((n, e) => n + (e.is_dir ? 0 : e.size), 0);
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
    (i: DriveItem) => (!i.IsDir ? i.Size : clientSizes.has(clean(i.Path)) ? clientSizes.get(clean(i.Path)) : sizes[i.Path]),
    [clientSizes, sizes],
  );

  // Which folder is open (or which kind is shown) is the app's view, so every way of going back works here.
  const root = drive.path;
  const appView = useApp((s) => s.view);
  const goBack = useApp((s) => s.goBack);
  const goForward = useApp((s) => s.goForward);
  const canGoBack = useApp((s) => s.back.length > 0);
  const canGoForward = useApp((s) => s.forward.length > 0);
  const inView = appView.kind === "drives" ? appView : undefined;
  const kind = inView?.only ?? null;
  const asked = inView?.path ?? (inView?.focus ? parentPath(inView.focus) : root);
  const path = `${clean(asked)}/`.replace(/\\/g, "/").startsWith(`${clean(root)}/`.replace(/\\/g, "/")) ? asked : root;
  const [q, setQ] = useState("");
  const wantFocus = useRef(focus);
  const go = useCallback((p: string, only?: DriveKind) => {
    useApp.getState().setView({ kind: "drives", drivePath: root, path: p, ...(only ? { only } : {}) });
  }, [root]);
  // Another folder: nothing found or picked there yet - but a link from a project picks its folder.
  useEffect(() => {
    setQ("");
    setPicked(null);
    if (!focus) return;
    wantFocus.current = focus;
    setView("files");
  }, [path, kind, focus, setPicked]);

  // View, sort and grouping are the Files browser's own, so the two always look alike.
  const [mode, setMode] = useState<ViewMode>(loadView);
  const [sort, setSort] = useState<DriveSort>(loadSort);
  const [groupBy, setGroupBy] = useState<GroupBy>(() => loadJson<GroupBy>(GROUP_KEY, "none"));
  const pickMode = (m: ViewMode) => { setMode(m); saveJson(VIEW_KEY, m); };
  const pickGroup = (g: GroupBy) => { setGroupBy(g); saveJson(GROUP_KEY, g); };
  const keepSort = (next: DriveSort) => {
    setSort(next);
    if (next.field !== "status") saveJson(SORT_KEY, next);
  };
  const [storage, setStorage] = useState<boolean>(() => loadJson<boolean>(STORAGE_KEY, true));
  const [options, setOptions] = useState(false);
  const optionsBtn = useRef<HTMLButtonElement>(null);
  const [panel, setPanelState] = useState<boolean>(() => loadJson<boolean>(PANEL_KEY, true));
  const setPanel = (v: boolean) => { setPanelState(v); saveJson(PANEL_KEY, v); };

  // Contents of the folders on screen: the open one, or in Columns every one on the way to it.
  const trail = useMemo(() => crumbs(root, path, shownName), [root, path, shownName]);
  const [lists, setLists] = useState<{ stamp: unknown; by: Record<string, DriveItem[] | "err"> }>({ stamp: folders, by: {} });
  const needed = (mode === "columns" ? trail.map((c) => c.path) : [path]).join("\n");
  useEffect(() => {
    let alive = true;
    for (const p of needed.split("\n"))
      listFolder(p)
        .then((l) => l.filter((e) => !e.name.startsWith("$") && e.name !== "System Volume Information").map(toItem), () => "err" as const)
        .then((l) => {
          if (!alive) return;
          setLists((m) => ({ stamp: folders, by: { ...(m.stamp === folders ? m.by : {}), [clean(p)]: l } }));
          const want = wantFocus.current && l !== "err" && l.find((i) => clean(i.Path) === clean(wantFocus.current!));
          if (want) {
            wantFocus.current = undefined;
            setPicked(want);
          }
        });
    return () => { alive = false; };
  }, [needed, folders, setPicked]);
  const here = lists.by[clean(path)];

  const open = useCallback((i: DriveItem) => {
    if (i.IsDir) return go(i.Path);
    const cant = (e: unknown) => void useToasts.getState().push(`${i.Name} couldn't be opened: ${e instanceof Error ? e.message : String(e)}`, "error");
    if (opensInFdm(i.Path)) void openLocalFile(i.Path, { justPlay: true }).catch(cant);
    else void fileOpen(i.Path).catch(cant); // a project file, say: in the app it belongs to
  }, [go]);

  // Folders get their sort size once it's known; until then they wait at the end.
  const arrange = useCallback((items: DriveItem[]) => {
    const res: SortResolvers = {
      sizeOf: (i) => { const s = sizeOf(i); return typeof s === "number" ? s : 0; },
      sizeKnown: (i) => typeof sizeOf(i) === "number",
      dateOf: (i) => i.ModTime,
    };
    const sorted = sort.field === "status"
      ? [...items].sort((a, b) => {
          const [x, y] = [statuses.get(clean(a.Path))?.text, statuses.get(clean(b.Path))?.text];
          // Folders with no place in Notion stay last, whichever way it's sorted.
          if (!x || !y) return Number(!x) - Number(!y) || names.compare(a.Name, b.Name);
          return names.compare(x, y) * (sort.dir === "asc" ? 1 : -1) || names.compare(a.Name, b.Name);
        })
      : sortItems(items, { ...sort, field: sort.field }, res);
    return groupItems(sorted, groupBy, res, Date.now());
  }, [sizeOf, sort, groupBy, statuses]);

  const pickAll = (list: DriveItem[]) => {
    setSel(list);
    setPickedOne(list[list.length - 1] ?? null);
    if (list.length > 1) setSelecting(true);
  };
  const actions = useDriveActions({
    folder: path,
    siblings: here && here !== "err" ? here : [],
    statuses,
    sizeOf,
    onOpen: open,
    onSelectAll: () => pickAll(items ?? []),
    onSelect: (i) => { setSel([i]); setPickedOne(i); setSelecting(true); },
    onChanged: async (show) => {
      setPicked(null);
      if (show && clean(parentPath(show)) === clean(path)) wantFocus.current = show;
      await rescanDrives();
      void refreshDrives({ quiet: true });
    },
  });
  const onMenu = (x: number, y: number, i: DriveItem) => {
    if (selPaths.has(i.Path)) return actions.openMenu(x, y, sel);
    if (!selecting) setPicked(i);
    actions.openMenu(x, y, [i]);
  };

  const needle = q.trim().toLowerCase();
  const items = useMemo(() => {
    const asItem = (f: { client: string; couple: string; path: string }): DriveItem => ({ Name: f.couple, Path: f.path, Size: -1, IsDir: true, ModTime: "", MimeType: "", sub: f.client });
    if (kind && kind !== "other")
      return (folders ?? []).filter((f) => statuses.get(clean(f.path))?.kind === kind).map(asItem).filter((i) => `${i.Name} ${i.sub}`.toLowerCase().includes(needle));
    if (!here || here === "err") return null;
    const own = here.filter((i) => i.Name.toLowerCase().includes(needle) && (kind !== "other" || !statuses.has(clean(i.Path))));
    if (!needle || kind) return own;
    // Finding also reaches the project folders further down.
    const have = new Set(own.map((i) => clean(i.Path)));
    const under = clean(path) + (path.includes("\\") ? "\\" : "/");
    return [...own, ...(folders ?? []).filter((f) => f.path.startsWith(under) && !have.has(clean(f.path)) && f.couple.toLowerCase().includes(needle)).map(asItem)];
  }, [kind, folders, statuses, here, needle, path]);
  const groups = useMemo(() => items && arrange(items), [items, arrange]);
  // A flat list from all over the drive (a kind, a search) has no columns.
  const asList = !!kind || !!needle;
  const shownMode: ViewMode = mode === "columns" && asList ? "list" : mode;
  const columns = useMemo(
    () => (shownMode === "columns" ? trail : trail.slice(-1)).map((c) => {
      const l = lists.by[clean(c.path)];
      return { ...c, groups: shownMode === "columns" && l ? arrange(l === "err" ? [] : l) : null };
    }),
    [trail, shownMode, lists, arrange],
  );

  const pickKind = (k: DriveKind) => {
    setView("files");
    // Again: back to the folder that was open. Other files are what lies on the drive itself.
    if (kind === k) go(path);
    else go(k === "other" ? root : path, k);
  };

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
  const files = view === "files";
  const title = files && kind ? KIND_LABEL[kind] : trail[trail.length - 1].name;
  const nFolders = items?.filter((i) => i.IsDir).length ?? 0;
  const nFiles = (items?.length ?? 0) - nFolders;
  const crumbBtn = "min-w-0 truncate rounded-[calc(6px*var(--r-scale))] px-1.5 py-0.5 -mx-0.5 transition-colors hover:bg-[var(--hover)] hover:text-[var(--ink)]";
  // The panel: what's picked, else the open folder; on the drive itself, the drives that aren't connected.
  const atRoot = trail.length === 1 || !!kind;
  const about: DriveItem | null = !files ? null : picked ?? (atRoot ? null : { Name: trail[trail.length - 1].name, Path: path, IsDir: true, Size: -1, ModTime: "", MimeType: "" });

  return (
    <div className="flex h-full min-h-0 flex-col gap-[14px] pl-1 pr-4 pt-[11px]">
      <div className="flex min-w-0 items-start gap-1.5">
        <div className="-ml-1.5 flex h-[37px] shrink-0 items-center">
          <button onClick={goBack} disabled={!canGoBack} aria-label="Back" data-tip="Back" className="icon-btn"><ChevronLeft size={20} /></button>
          <button onClick={goForward} disabled={!canGoForward} aria-label="Forward" data-tip="Forward" className="icon-btn"><ChevronRight size={20} /></button>
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex min-w-0 items-center gap-1.5">
            <h1
              className="page-h1 select-text min-w-0 truncate"
              title={trail.length === 1 && !kind && shownName !== drive.name ? drive.name : undefined}
              style={{ fontSize: title.length > 44 ? 22 : title.length > 28 ? 26 : undefined }}
            >
              {title}
            </h1>
            {trail.length > 1 && !kind && <CopyButton text={title} label="Copy folder name" />}
          </div>
          <nav aria-label="Folder" className="page-sub mt-[3px] flex min-w-0 items-center gap-1 overflow-hidden">
            <span className="flex h-[18px] w-[18px] shrink-0 items-center justify-center"><HardDrive size={13} /></span>
            {atRoot && !kind ? <span className="tnum shrink-0">External drive · {formatBytes(drive.free)} free</span> : (kind ? trail.slice(0, 1) : trail).map((c, i, all) => (
              <span key={c.path} className="flex min-w-0 items-center gap-1">
                {i > 0 && <span className="shrink-0 text-[var(--faint)]">/</span>}
                {i === all.length - 1 && !kind
                  ? <span aria-current="page" className="min-w-0 truncate px-1 text-[var(--ink-soft)]">{c.name}</span>
                  : <button className={crumbBtn} data-tip={c.name} onClick={() => go(c.path)}>{c.name}</button>}
              </span>
            ))}
            {files && !!items?.length && <span className="shrink-0 pl-1 text-[var(--faint)]">· {nFolders} {nFolders === 1 ? "folder" : "folders"} · {nFiles} {nFiles === 1 ? "file" : "files"}</span>}
          </nav>
        </div>
        <div className="flex h-[37px] shrink-0 items-center">
          <Button variant="secondary" onClick={onRescan}><RefreshCw size={14} /> Rescan drives</Button>
        </div>
      </div>


      <section aria-label={`${drive.name} usage`} className="shrink-0">
        <StorageCard
          label={shownName}
          title={shownName !== drive.name ? drive.name : undefined}
          total={drive.total}
          free={drive.free}
          open={storage}
          onToggle={() => { setStorage(!storage); saveJson(STORAGE_KEY, !storage); }}
          note={left > 0 && all.some((p) => pending[p]) ? `${all.length - left} of ${all.length} folders` : undefined}
          segments={KINDS.map((k) =>
            k === "other"
              // Until every folder is measured, the rest isn't known to be other files.
              ? { label: measuring ? "Calculating…" : KIND_LABEL.other, bytes: restBytes, color: KIND_COLOR.other, onPick: measuring ? undefined : () => pickKind("other"), picked: kind === "other" }
              : { label: KIND_LABEL[k], bytes: parts[k], color: KIND_COLOR[k], onPick: () => pickKind(k), picked: kind === k },
          )}
        />
      </section>

      <div className="browse-tb flex items-center gap-2">
        <div className="seg" role="tablist" aria-label="Drive view">
          <button role="tab" aria-selected={files} className={files ? "on" : ""} onClick={() => setView("files")}>Files</button>
          <button role="tab" aria-selected={!files} className={files ? "" : "on"} onClick={() => setView("free")}>
            Free up space
            {actionable > 0 && <span className="chip ml-1">{actionable}</span>}
          </button>
        </div>
        <div className="flex min-w-0 flex-1 justify-start px-1">
          {files && (
            <div className={`find-bar ${q ? "has-text" : ""}`} role="search">
              <TextSearch size={14} className="shrink-0 text-[var(--mut)]" />
              <input
                value={q}
                onChange={(e) => { setQ(e.target.value); setPicked(null); }}
                onKeyDown={(e) => { if (e.key === "Escape" && q) { e.stopPropagation(); setQ(""); } }}
                placeholder="Find in folder"
                aria-label="Find in folder"
              />
              {q && <button className="icon-btn h-6 w-6" onClick={() => setQ("")} aria-label="Clear" data-tip="Clear"><X size={14} /></button>}
            </div>
          )}
        </div>
        {files && (
          <>
            {!kind && (
              <button onClick={actions.newFolder} data-tip="New folder here" aria-label="New folder" className="btn primary">
                <FolderPlus size={15} /> <span className="hidden lg:inline">New folder</span>
              </button>
            )}
            <div className="seg">
              {!!items?.length && (
                <button aria-pressed={selecting} data-tip={selecting ? "Stop selecting" : "Pick several items"} className={selecting ? "on" : ""} onClick={() => (selecting ? setPicked(null) : setSelecting(true))}>
                  <CheckSquare size={14} /> <span className="hidden lg:inline">{selecting ? "Done" : "Select"}</span>
                </button>
              )}
              <div className="relative flex">
              <button ref={optionsBtn} onClick={() => setOptions((o) => !o)} data-tip="View options" aria-label="View options" className={`seg-btn ${options ? "on" : ""} ${groupBy !== "none" ? "text-[var(--acc)]" : ""}`}><MoreHorizontal size={16} /></button>
              <MorphPopover anchorRef={optionsBtn} open={options} onClose={() => setOptions(false)} width={220} className="p-2">
                <button onClick={() => keepSort({ ...sort, foldersFirst: !sort.foldersFirst })} className="menu-item">
                  <FolderTree size={14} />
                  <span className="flex-1">Folders first</span>
                  {sort.foldersFirst && <Check size={13} className="text-[var(--acc)]" />}
                </button>
                <div className="mx-2 my-1.5 h-px bg-[var(--line)]" />
                <div className="px-2.5 pb-1 pt-0.5 text-[11px] font-medium text-[var(--faint)]">Group by</div>
                {([["none", "No grouping"], ["type", "Type"], ["date", "Date modified"], ["size", "Size"]] as const).map(([g, label]) => (
                  <button key={g} onClick={() => pickGroup(g)} className="menu-item">
                    <Layers size={14} className={groupBy === g ? "" : "opacity-0"} />
                    <span className="flex-1">{label}</span>
                    {groupBy === g && <Check size={13} className="text-[var(--acc)]" />}
                  </button>
                ))}
              </MorphPopover>
              </div>
            </div>
            <div className="seg">
              {([["columns", Columns3, "Columns"], ["list", ListIcon, "List"], ["grid", LayoutGrid, "Grid"]] as const).map(([m, Icon, label]) => (
                <button key={m} onClick={() => pickMode(m)} aria-label={`${label} view`} aria-pressed={mode === m} data-tip={`${label} view`} className={mode === m ? "on" : ""}>
                  <Icon size={14} /> <span className="hidden xl:inline">{label}</span>
                </button>
              ))}
            </div>
          </>
        )}
        <span className="mx-0.5 h-5 w-px shrink-0 bg-[var(--edge-strong)]" aria-hidden />
        <button className={`icon-btn ${panel ? "on" : ""}`} onClick={() => setPanel(!panel)} aria-label={panel ? "Hide details" : "Show details"} data-tip={panel ? "Hide details" : "Show details"}>
          <PaneGlyph side="right" open={panel} />
        </button>
      </div>

      {problem && <div className="text-[12.5px] text-[var(--err)]">{problem}</div>}
      {!folders && <div className="text-[12.5px] text-[var(--mut)]">Reading {drive.name}…</div>}

      <div className="flex min-h-0 flex-1 gap-[14px]">
      {files ? (
        <div
          ref={filePanel}
          className={`ui-panel ${selecting ? "is-selecting" : "not-selecting"} relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden`}
          onContextMenu={(e) => {
            if (kind) return;
            e.preventDefault();
            actions.openMenu(e.clientX, e.clientY, []);
          }}
        >
          <DriveFiles
            view={shownMode}
            groups={groups}
            columns={columns}
            sort={sort}
            onSort={(f) => keepSort(sort.field === f ? { ...sort, dir: sort.dir === "asc" ? "desc" : "asc" } : { ...sort, field: f, dir: "asc" })}
            loading={!items && here !== "err"}
            empty={here === "err" && !kind ? "This folder couldn't be opened. It may have been moved, or the drive disconnected." : needle ? `Nothing here is called “${q.trim()}”.` : kind ? "Nothing here." : "This folder is empty."}
            statuses={statuses}
            sizeOf={sizeOf}
            selected={selPaths}
            selecting={selecting}
            focused={picked}
            onPick={pick}
            onClear={() => setPicked(null)}
            onAll={pickAll}
            onDrag={(list) => { setSel(list); setPickedOne(list[list.length - 1] ?? null); }}
            onOpen={open}
            onMenu={onMenu}
            onAct={(what, i, x, y) => {
              // On something that's picked along with others, it's about all of them.
              const them = selPaths.has(i.Path) ? sel : [i];
              if (what === "share") actions.share(them, x, y);
              else if (what === "upload") actions.upload(them);
              else if (what === "path") actions.copyPath(them);
              else if (what === "trash") actions.trash(them);
              else if (what === "look") actions.quickLook(i);
              else actions.rename(i);
            }}
          />
          {sel.length > 0 && (selecting || sel.length > 1) && (() => {
            const act = "grid h-[36px] w-[36px] place-items-center rounded-[var(--r-ctl)] text-[var(--ink-soft)] transition-colors hover:bg-[var(--hover)] hover:text-[var(--ink)]";
            const sizesOf = sel.map(sizeOf);
            return (
              <FloatingBar anchorRef={filePanel} z={35}>
                <span className="pl-2.5 pr-3 leading-tight">
                  <span className="block text-[13px] text-[var(--ink)]"><span className="tnum font-semibold">{sel.length.toLocaleString()}</span> selected</span>
                  {sizesOf.every((v) => typeof v === "number") && <span className="tnum block text-[11.5px] text-[var(--mut)]">{formatBytes((sizesOf as number[]).reduce((a, b) => a + b, 0))}</span>}
                </span>
                <span className="mr-1 h-6 w-px bg-[var(--edge)]" />
                <button className={act} aria-label="Upload selected" data-tip="Upload" onClick={() => actions.upload(sel)}><UploadIcon size={16} /></button>
                <button className={act} aria-label="Share selected" data-tip="Share" onClick={(e) => actions.share(sel, e.clientX, e.clientY)}><Share size={16} /></button>
                <button className={act} aria-label="Copy selected" data-tip="Copy" onClick={() => actions.copy(sel)}><Copy size={16} /></button>
                <button className={act} aria-label="Copy paths" data-tip="Copy paths" onClick={() => actions.copyPath(sel)}><Link2 size={16} /></button>
                <button className={`${act} hover:!bg-[var(--err)]/12 hover:!text-[var(--err)]`} aria-label={`Move selected to the ${BIN}`} data-tip={`Move to ${BIN}`} onClick={() => actions.trash(sel)}><Trash2 size={16} /></button>
                <button className={`${act} ml-0.5 text-[var(--mut)]`} aria-label="Clear selection" data-tip="Clear selection" onClick={() => setPicked(null)}><X size={15} /></button>
              </FloatingBar>
            );
          })()}
        </div>
      ) : folders && (
        <div className="scroll-fade flex min-w-0 flex-1 flex-col gap-5 overflow-y-auto pb-2">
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
        </div>
      )}
        <DockedPanel open={panel} width={300} className="max-[899px]:hidden">
          {about ? (
            <DriveInfo
              item={about}
              driveName={shownName}
              parentName={crumbs(root, parentPath(about.Path), shownName).pop()?.name}
              status={statuses.get(clean(about.Path))}
              size={sizeOf(about)}
              onOpen={open}
              current={!picked}
              actions={actions}
            />
          ) : offline ?? <p className="m-auto px-6 text-center text-[12.5px] text-[var(--mut)]">Select a file to see its details</p>}
        </DockedPanel>
      </div>

      {actions.ui}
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
