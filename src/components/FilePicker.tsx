import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { invoke } from "@tauri-apps/api/core";
import {
  ChevronLeft,
  ChevronRight,
  ArrowUp,
  Search,
  FolderPlus,
  Eye,
  EyeOff,
  Home,
  Monitor,
  Download,
  FileText,
  Film,
  Image as ImageIcon,
  HardDrive,
  Clock,
  X,
  AlertTriangle,
  Loader2,
  ChevronRight as Crumb,
  List as ListIcon,
  LayoutGrid,
  Columns3,
  Calculator,
  Copy,
  Check,
  CheckSquare,
  FolderOpen,
  Info,
} from "lucide-react";
import { ContextMenu, type MenuItem } from "./ui/ContextMenu";
import { revealPath } from "../lib/tauri/commands";
import { useFilePicker, type PickRequest, type PickResult } from "../store/file-picker";
import { useSavePrompt } from "../store/save-prompt";
import { FileIcon } from "./ui/FileIcon";
import { PaneGlyph } from "./ui/PaneGlyph";
import { formatBytes } from "../lib/format";
import { loadRaw, saveRaw, loadJson, saveJson } from "../lib/persisted";
import { BusyLine } from "./ui/BusyLine";

interface Entry {
  name: string;
  path: string;
  is_dir: boolean;
  size: number;
  modified: number;
  hidden: boolean;
}
interface Listing {
  path: string;
  parent: string | null;
  entries: Entry[];
}
interface Place {
  id: string;
  name: string;
  path: string;
}
interface Places {
  home: string;
  places: Place[];
  volumes: Place[];
  sep: string;
}
interface FolderSize {
  bytes: number;
  files: number;
  folders: number;
}
type SizeState = FolderSize | "busy" | "err";
type ViewMode = "list" | "grid" | "columns";

const PLACE_ICON: Record<string, typeof Home> = {
  home: Home,
  desktop: Monitor,
  downloads: Download,
  documents: FileText,
  videos: Film,
  pictures: ImageIcon,
};
const isMacUA = typeof navigator !== "undefined" && /mac/i.test(navigator.platform || navigator.userAgent);
const IMAGE_EXT = new Set(["jpg", "jpeg", "png", "gif", "webp", "bmp", "svg", "heic"]);

const leaf = (p: string) => p.replace(/[\\/]+$/, "").split(/[\\/]/).pop() || p;
const extOf = (n: string) => {
  const i = n.lastIndexOf(".");
  return i > 0 ? n.slice(i + 1).toLowerCase() : "";
};
const lastKey = (purpose?: string) => `picker_last_${purpose || "default"}`;
const VIEW_KEY = "picker_view_v1";
const INFO_KEY = "picker_info_v1";
const SIZE_KEY = "picker_size_v1";
const fmtDate = (ms: number) =>
  ms ? new Date(ms).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" }) : "";
const fmtDateTime = (ms: number) =>
  ms ? new Date(ms).toLocaleString(undefined, { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" }) : "-";
const sortEntries = (list: Entry[]) =>
  [...list].sort((a, b) => (a.is_dir === b.is_dir ? a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" }) : a.is_dir ? -1 : 1));

/** Mounted once in AppShell: the in-app picker for `pickFolder/pickSave/pickOpen`. */
export function FilePickerHost() {
  const current = useFilePicker((s) => s.current);
  const finish = useFilePicker((s) => s.finish);
  if (!current) return null;
  return <FilePickerDialog req={current} onDone={finish} />;
}

/**
 * FDM's own file browser - places sidebar, path bar, List / Grid / Columns
 * views, a details panel (image preview, folder size) - in three modes: save
 * (name + folder), folder (choose a destination) and open (pick files or
 * folders). Resizable; remembers its size, view and last folder.
 */
export function FilePickerDialog({
  req,
  onDone,
  source,
}: {
  req: PickRequest;
  onDone: (r: PickResult | null) => void;
  /** save: where the download came from (shown under the title). */
  source?: string;
}) {
  const recent = useSavePrompt((s) => s.recent);
  const [places, setPlaces] = useState<Places | null>(null);
  // Listings cache + the open column chain; the LAST column is the current folder.
  const [lists, setLists] = useState<Record<string, Listing>>({});
  const [cols, setCols] = useState<string[]>([]);
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState("");
  const [hist, setHist] = useState<{ stack: string[]; i: number }>({ stack: [], i: -1 });
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [focus, setFocus] = useState<Entry | null>(null);
  const [anchor, setAnchor] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const [showHidden, setShowHidden] = useState(false);
  const [name, setName] = useState(req.defaultName ?? "");
  const [newFolder, setNewFolder] = useState<string | null>(null);
  const [folderErr, setFolderErr] = useState("");
  const [leaving, setLeaving] = useState(false);
  const [view, setView] = useState<ViewMode>(() => (loadRaw(VIEW_KEY, "list") as ViewMode) || "list");
  const [info, setInfo] = useState(() => loadRaw(INFO_KEY, "1") === "1");
  const [sizes, setSizes] = useState<Record<string, SizeState>>({});
  const [size, setSize] = useState(() => {
    const saved = loadJson<{ w: number; h: number } | null>(SIZE_KEY, null);
    return {
      w: Math.min(saved?.w ?? 1180, window.innerWidth - 32),
      h: Math.min(saved?.h ?? 760, window.innerHeight - 32),
    };
  });
  const nameRef = useRef<HTMLInputElement>(null);
  const colsRef = useRef<HTMLDivElement>(null);

  const mode = req.mode;
  const cwd = cols[cols.length - 1] ?? "";
  const listing = lists[cwd] ?? null;
  const pickDirs = mode === "folder" || (mode === "open" && req.directory);
  const exts = req.extensions?.map((e) => e.toLowerCase());
  /** Several picks allowed (upload files / folders): checkboxes, drag-select, ⌘/⇧. */
  const multi = mode === "open" && !!req.multiple;
  const [menu, setMenu] = useState<{ x: number; y: number; entry: Entry | null } | null>(null);
  const [box, setBox] = useState<{ x0: number; y0: number; x1: number; y1: number } | null>(null);

  const fetchListing = useCallback(
    async (path: string) => {
      const l = await invoke<Listing>("local_list", { path, showHidden });
      setLists((m) => ({ ...m, [l.path]: l, [path]: l }));
      return l;
    },
    [showHidden],
  );

  /** Navigate to a folder (resets the column chain; records history). */
  const load = useCallback(
    async (path: string, push = true) => {
      setLoading(true);
      setErr("");
      try {
        const l = await fetchListing(path);
        setCols([l.path]);
        setSel(new Set());
        setFocus(null);
        setAnchor(null);
        setQ("");
        if (push) setHist((h) => ({ stack: [...h.stack.slice(0, h.i + 1), l.path], i: h.i + 1 }));
      } catch (e) {
        setErr(String(e));
      } finally {
        setLoading(false);
      }
    },
    [fetchListing],
  );

  /** Columns view: open `path` as the column after column `i`. */
  const openColumn = async (i: number, path: string) => {
    setCols((c) => [...c.slice(0, i + 1), path]);
    if (!lists[path]) {
      try {
        await fetchListing(path);
      } catch (e) {
        setErr(String(e));
      }
    }
  };

  // Boot: places, then the start folder (explicit → last used → Downloads → home).
  useEffect(() => {
    void invoke<Places>("local_places")
      .then((p) => {
        setPlaces(p);
        const start = req.startDir || loadRaw(lastKey(req.purpose), "") || p.places.find((x) => x.id === "downloads")?.path || p.home;
        void load(start);
      })
      .catch((e) => setErr(String(e)));
    if (mode === "save") {
      requestAnimationFrame(() => {
        const el = nameRef.current;
        if (!el) return;
        el.focus();
        const dot = (req.defaultName ?? "").lastIndexOf(".");
        el.setSelectionRange(0, dot > 0 ? dot : (req.defaultName ?? "").length);
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Re-list when "show hidden" flips.
  useEffect(() => {
    if (cwd) void load(cwd, false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showHidden]);

  // Columns: keep the newest column in view.
  useEffect(() => {
    const el = colsRef.current;
    if (el && view === "columns") el.scrollTo({ left: el.scrollWidth, behavior: "smooth" });
  }, [cols.length, view]);

  const filterRows = (l: Listing | undefined | null) => {
    if (!l) return [];
    const needle = q.trim().toLowerCase();
    return sortEntries(l.entries.filter((e) => !needle || e.name.toLowerCase().includes(needle)));
  };
  const rows = useMemo(() => filterRows(listing), [listing, q]); // eslint-disable-line react-hooks/exhaustive-deps

  /** Can this entry be selected as the answer in this mode? */
  const pickable = (e: Entry) => {
    if (mode === "save") return !e.is_dir;
    if (pickDirs) return e.is_dir;
    if (e.is_dir) return false;
    return !exts || exts.includes(extOf(e.name));
  };

  const close = (r: PickResult | null) => {
    if (r !== null && cwd) saveRaw(lastKey(req.purpose), cwd);
    setLeaving(true);
    window.setTimeout(() => onDone(r), 140);
  };

  const existing = mode === "save" && listing?.entries.find((e) => !e.is_dir && e.name === name.trim());
  const selected = [...sel];
  const canConfirm = !!cwd && (mode === "save" ? req.nameLocked || name.trim().length > 0 : mode === "folder" ? true : selected.length > 0);

  const confirm = () => {
    if (!canConfirm) return;
    if (mode === "save") close({ dir: cwd, name: req.nameLocked ? req.defaultName ?? "" : name.trim() });
    else if (mode === "folder") close(selected[0] ?? cwd);
    else close(selected);
  };

  const onEntryClick = (e: Entry, ev: React.MouseEvent, list: Entry[], colIndex?: number) => {
    setFocus(e);
    if (colIndex !== undefined) {
      if (e.is_dir) void openColumn(colIndex, e.path);
      else setCols((c) => c.slice(0, colIndex + 1));
    }
    if (mode === "save") {
      if (!e.is_dir) setName(e.name);
      return;
    }
    if (!pickable(e)) {
      if (colIndex === undefined) setSel(new Set());
      return;
    }
    const multi = mode === "open" && req.multiple;
    if (multi && ev.shiftKey && anchor) {
      const paths = list.filter(pickable).map((r) => r.path);
      const a = paths.indexOf(anchor);
      const b = paths.indexOf(e.path);
      if (a >= 0 && b >= 0) {
        const [lo, hi] = a < b ? [a, b] : [b, a];
        setSel(new Set(paths.slice(lo, hi + 1)));
        return;
      }
    }
    if (multi && (ev.metaKey || ev.ctrlKey)) {
      setSel((s) => {
        const n = new Set(s);
        if (n.has(e.path)) n.delete(e.path);
        else n.add(e.path);
        return n;
      });
    } else setSel(new Set([e.path]));
    setAnchor(e.path);
  };

  const toggleOne = (e: Entry) => {
    if (!pickable(e)) return;
    setSel((s) => {
      const n = new Set(s);
      if (n.has(e.path)) n.delete(e.path);
      else n.add(e.path);
      return n;
    });
    setAnchor(e.path);
    setFocus(e);
  };

  /** Rubber-band select on empty space (List / Grid, multi modes only). Hit-
   *  tests rendered items ([data-pick]) against the box; ⌘/⇧ adds to the
   *  existing selection. A plain click on empty space clears it. */
  const startMarquee = (ev: React.MouseEvent<HTMLDivElement>) => {
    if (ev.button !== 0 || (ev.target as HTMLElement).closest("[data-entry],button,input")) return;
    const container = ev.currentTarget;
    const additive = ev.shiftKey || ev.metaKey || ev.ctrlKey;
    const base = additive ? new Set(sel) : new Set<string>();
    if (!multi) {
      setSel(new Set());
      setFocus(null);
      return;
    }
    ev.preventDefault();
    // The box lives in the FILE AREA: clamped to the container's rect, and the
    // start corner is pinned in content coords so it rides along when the list
    // auto-scrolls (drag past the top/bottom edge to scroll).
    const x0 = ev.clientX;
    const startTop = container.scrollTop;
    const y0c = ev.clientY + startTop; // content-space y of the start corner
    let last = { x: ev.clientX, y: ev.clientY };
    let moved = false;
    let raf = 0;
    const paint = () => {
      const cr = container.getBoundingClientRect();
      const cx = Math.max(cr.left, Math.min(cr.right, last.x));
      const cy = Math.max(cr.top, Math.min(cr.bottom, last.y));
      const sy = Math.max(cr.top, Math.min(cr.bottom, y0c - container.scrollTop));
      const b = { x0: Math.max(cr.left, Math.min(cr.right, x0)), y0: sy, x1: cx, y1: cy };
      setBox(b);
      // Hit-test against the full (unclamped-by-scroll) span in content space.
      const top = Math.min(y0c, last.y + container.scrollTop) - container.scrollTop;
      const bot = Math.max(y0c, last.y + container.scrollTop) - container.scrollTop;
      const L = Math.min(b.x0, b.x1), R = Math.max(b.x0, b.x1);
      const next = new Set(base);
      container.querySelectorAll<HTMLElement>("[data-pick]").forEach((el) => {
        const r = el.getBoundingClientRect();
        if (r.right > L && r.left < R && r.bottom > top && r.top < bot) next.add(el.dataset.pick!);
      });
      setSel(next);
    };
    const tick = () => {
      const cr = container.getBoundingClientRect();
      const edge = 28;
      let dy = 0;
      if (last.y < cr.top + edge) dy = -Math.ceil((cr.top + edge - last.y) / 3);
      else if (last.y > cr.bottom - edge) dy = Math.ceil((last.y - (cr.bottom - edge)) / 3);
      if (dy) {
        container.scrollTop += dy;
        paint();
      }
      raf = requestAnimationFrame(tick);
    };
    const move = (m: MouseEvent) => {
      last = { x: m.clientX, y: m.clientY };
      if (!moved && Math.hypot(m.clientX - x0, m.clientY - (y0c - startTop)) < 4) return;
      if (!moved) raf = requestAnimationFrame(tick);
      moved = true;
      paint();
    };
    const up = () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("mousemove", move);
      window.removeEventListener("mouseup", up);
      setBox(null);
      if (!moved) {
        setSel(base);
        setFocus(null);
      }
    };
    window.addEventListener("mousemove", move);
    window.addEventListener("mouseup", up);
  };

  const copyPath = (path: string) => void navigator.clipboard?.writeText(path).catch(() => {});

  /** Right-click menu: an item, or (entry = null) the open folder's empty space. */
  const menuItems = (e: Entry | null): MenuItem[] => {
    const reveal = { label: isMacUA ? "Reveal in Finder" : "Show in Explorer", icon: FolderOpen, onClick: () => void revealPath(e?.path ?? cwd) };
    const copy = { label: "Copy path", icon: Copy, onClick: () => copyPath(e?.path ?? cwd) };
    if (!e) {
      const out: MenuItem[] = [];
      if (mode !== "open") out.push({ label: "New folder", icon: FolderPlus, onClick: () => (setNewFolder("untitled folder"), setFolderErr("")) });
      if (multi && rows.some(pickable)) out.push({ label: "Select all", icon: CheckSquare, onClick: () => setSel(new Set(rows.filter(pickable).map((x) => x.path))) });
      if (mode === "folder") out.push({ label: "Choose this folder", icon: Check, onClick: () => close(cwd) });
      out.push(
        { label: "Calculate folder size", icon: Calculator, separator: out.length > 0, onClick: () => (setFocus(null), setInfo(true), void calcSize(cwd)) },
        { label: showHidden ? "Hide hidden files" : "Show hidden files", icon: showHidden ? EyeOff : Eye, onClick: () => setShowHidden((v) => !v) },
        { ...reveal, separator: true },
        copy,
      );
      return out;
    }
    const out: MenuItem[] = [];
    if (e.is_dir) out.push({ label: "Open", icon: FolderOpen, onClick: () => void load(e.path) });
    if (mode === "open" && pickable(e)) {
      if (multi) out.push({ label: sel.has(e.path) ? "Deselect" : "Select", icon: CheckSquare, onClick: () => toggleOne(e) });
      out.push({ label: e.is_dir ? `Choose “${e.name}”` : "Open", icon: Check, onClick: () => close(multi && sel.has(e.path) ? [...sel] : [e.path]) });
    }
    if (mode === "folder" && e.is_dir) out.push({ label: "Choose this folder", icon: Check, onClick: () => close(e.path) });
    if (mode === "save" && !e.is_dir) out.push({ label: "Use this name", icon: FileText, onClick: () => setName(e.name) });
    if (e.is_dir) out.push({ label: "Calculate size", icon: Calculator, separator: out.length > 0, onClick: () => (setFocus(e), setInfo(true), void calcSize(e.path)) });
    out.push({ label: "Show details", icon: Info, onClick: () => (setFocus(e), setInfo(true)) });
    out.push({ ...reveal, separator: true }, copy);
    return out;
  };
  const onMenu = (ev: React.MouseEvent, e: Entry | null) => {
    ev.preventDefault();
    ev.stopPropagation();
    if (e) setFocus(e);
    setMenu({ x: ev.clientX, y: ev.clientY, entry: e });
  };

  const onEntryDouble = (e: Entry) => {
    if (e.is_dir) void load(e.path);
    else if (mode === "open" && pickable(e)) close([e.path]);
    else if (mode === "save") {
      setName(e.name);
      requestAnimationFrame(() => nameRef.current?.focus());
    }
  };

  const calcSize = async (path: string) => {
    setSizes((m) => ({ ...m, [path]: "busy" }));
    try {
      const r = await invoke<FolderSize>("local_folder_size", { path });
      setSizes((m) => ({ ...m, [path]: r }));
    } catch {
      setSizes((m) => ({ ...m, [path]: "err" }));
    }
  };

  const createFolder = async () => {
    if (newFolder === null || !cwd) return;
    if (!newFolder.trim()) {
      setNewFolder(null);
      return;
    }
    try {
      const path = await invoke<string>("local_mkdir", { parent: cwd, name: newFolder });
      setNewFolder(null);
      setFolderErr("");
      await load(path);
    } catch (e) {
      setFolderErr(String(e));
    }
  };

  const goBack = () => hist.i > 0 && (setHist((h) => ({ ...h, i: h.i - 1 })), void load(hist.stack[hist.i - 1], false));
  const goFwd = () => hist.i < hist.stack.length - 1 && (setHist((h) => ({ ...h, i: h.i + 1 })), void load(hist.stack[hist.i + 1], false));
  const goUp = () => listing?.parent != null && void load(listing.parent);

  const setViewMode = (v: ViewMode) => {
    setView(v);
    saveRaw(VIEW_KEY, v);
    if (v !== "columns") setCols((c) => c.slice(-1));
  };
  const toggleInfo = () =>
    setInfo((v) => {
      saveRaw(INFO_KEY, v ? "0" : "1");
      return !v;
    });

  // Resize from the right edge, bottom edge or corner. The dialog is centred,
  // so it grows on both sides: twice the pointer delta keeps the edge under it.
  const startResize = (e: React.PointerEvent, dx: 0 | 1, dy: 0 | 1) => {
    e.preventDefault();
    const x0 = e.clientX;
    const y0 = e.clientY;
    const { w: w0, h: h0 } = size;
    const move = (ev: PointerEvent) => {
      setSize({
        w: dx ? Math.max(760, Math.min(window.innerWidth - 16, w0 + (ev.clientX - x0) * 2)) : w0,
        h: dy ? Math.max(480, Math.min(window.innerHeight - 16, h0 + (ev.clientY - y0) * 2)) : h0,
      });
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      setSize((s) => {
        saveJson(SIZE_KEY, s);
        return s;
      });
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };

  // Breadcrumb segments of the current path.
  const crumbs = useMemo(() => {
    if (!cwd) return [] as { label: string; path: string }[];
    const sep = places?.sep ?? "/";
    const win = sep === "\\";
    const parts = cwd.split(/[\\/]/).filter(Boolean);
    const out: { label: string; path: string }[] = [];
    let acc = win ? "" : "/";
    if (!win) out.push({ label: "Computer", path: "/" });
    parts.forEach((p, i) => {
      acc = win ? (i === 0 ? `${p}\\` : `${acc}${acc.endsWith("\\") ? "" : "\\"}${p}`) : `${acc}${acc.endsWith("/") ? "" : "/"}${p}`;
      out.push({ label: p, path: acc });
    });
    const home = places?.home;
    if (home && cwd.startsWith(home)) {
      const idx = out.findIndex((c) => c.path.replace(/[\\/]$/, "") === home.replace(/[\\/]$/, ""));
      if (idx >= 0) return [{ label: "Home", path: out[idx].path }, ...out.slice(idx + 1)];
    }
    return out;
  }, [cwd, places]);

  const title =
    req.title ?? (mode === "save" ? "Save download" : mode === "folder" ? "Choose a folder" : req.directory ? "Choose folders" : req.multiple ? "Choose files" : "Choose a file");
  const confirmLabel = req.confirmLabel ?? (mode === "save" ? (existing ? "Replace" : "Save") : mode === "folder" ? (selected[0] ? "Choose" : "Choose this folder") : "Open");

  const isOn = (e: Entry) => sel.has(e.path) || (mode === "save" && !e.is_dir && e.name === name.trim());
  const sizeCell = (e: Entry) => {
    if (!e.is_dir) return formatBytes(e.size);
    const s = sizes[e.path];
    if (s === "busy") return <Loader2 size={12} className="ml-auto animate-spin" />;
    if (s && s !== "err") return formatBytes(s.bytes);
    return (
      <button
        onClick={(ev) => {
          ev.stopPropagation();
          void calcSize(e.path);
        }}
        className="rounded-[var(--r-sm)] px-1.5 py-0.5 text-[11.5px] text-[var(--mut)] hover:bg-[var(--hover)] hover:text-[var(--ink)]"
      >
        {s === "err" ? "Retry" : "Calculate"}
      </button>
    );
  };

  const inlineFolder = (variant: "row" | "tile" | "col") =>
    newFolder !== null && (
      <InlineNewFolder
        key="__new__"
        variant={variant}
        value={newFolder}
        onChange={setNewFolder}
        onSubmit={() => void createFolder()}
        onCancel={() => {
          setNewFolder(null);
          setFolderErr("");
        }}
      />
    );

  // What the details panel shows: the clicked item, else the open folder.
  const detail: Entry | null =
    focus ?? (cwd ? { name: leaf(cwd) || cwd, path: cwd, is_dir: true, size: 0, modified: 0, hidden: false } : null);

  return createPortal(
    <div
      className={`fixed inset-0 z-[240] flex items-center justify-center transition-opacity duration-150 ${leaving ? "opacity-0" : "animate-fade"}`}
      onMouseDown={() => close(null)}
      onKeyDown={(e) => {
        const typing = (e.target as HTMLElement).tagName === "INPUT";
        if (e.key === "Escape") {
          e.stopPropagation();
          if (newFolder !== null) setNewFolder(null);
          else close(null);
        } else if (e.key === "Enter" && (e.target as HTMLElement).tagName !== "BUTTON" && newFolder === null) {
          e.preventDefault();
          confirm();
        } else if (!typing && (e.key === "Backspace" || (e.metaKey && e.key === "ArrowUp"))) {
          e.preventDefault();
          goUp();
        }
      }}
    >
      <div
        role="dialog"
        aria-label={title}
        style={{ width: size.w, height: size.h }}
        className={`relative flex flex-col gap-3 rounded-[var(--r-win)] bg-[var(--outer-flat)] p-3 dlg-shadow ${leaving ? "scale-[0.98] transition-transform duration-150" : "animate-pop"}`}
        onMouseDown={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-3 px-2 pt-1">
          <div className="flex min-w-0 items-center gap-3">
          {mode === "save" && req.defaultName && <FileIcon name={req.defaultName} isDir={false} size={34} />}
          <div className="min-w-0 flex-1">
            <div className="text-[16px] font-semibold tracking-[-0.01em] text-[var(--ink)]">{title}</div>
            <div className="truncate text-[12.5px] text-[var(--mut)]">
              {req.subtitle ?? (source ? `From ${source}` : mode === "save" ? "Pick a folder and a name" : mode === "folder" ? "Open a folder, then choose it" : "Select, then open")}
            </div>
          </div>
          </div>
          {/* Filter, top centre. */}
          <label className="flex h-[36px] w-[min(380px,34vw)] items-center gap-2 rounded-[var(--r-ctl)] bg-[var(--well)] px-3">
            <Search size={14} className="shrink-0 text-[var(--faint)]" />
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Filter this folder" aria-label="Filter" spellCheck={false} className="w-full bg-transparent text-[13px] text-[var(--ink)] placeholder:text-[var(--faint)] focus:outline-none" />
          </label>
          <button onClick={() => close(null)} aria-label="Close" data-tip="Cancel" className="icon-btn justify-self-end">
            <X size={16} />
          </button>
        </div>

        <div className="flex min-h-0 flex-1 gap-3">
          {/* Places */}
          <nav className="ui-card flex w-[200px] shrink-0 flex-col gap-[2px] overflow-y-auto p-2">
            <Section label="Places" />
            {places?.places.map((p) => (
              <PlaceRow key={p.id} Icon={PLACE_ICON[p.id] ?? HardDrive} label={p.name} on={cwd === p.path} onClick={() => void load(p.path)} />
            ))}
            {recent.length > 0 && <Section label="Recent" />}
            {recent.slice(0, 4).map((r) => (
              <PlaceRow key={r} Icon={Clock} label={leaf(r)} tip={r} on={cwd === r} onClick={() => void load(r)} />
            ))}
            {!!places?.volumes.length && <Section label={places.sep === "\\" ? "Drives" : "Locations"} />}
            {places?.volumes.map((v) => (
              <PlaceRow key={v.id} Icon={HardDrive} label={v.name} tip={v.path} on={cwd === v.path} onClick={() => void load(v.path)} />
            ))}
          </nav>

          {/* Browser - a click on any empty part of it clears the selection
              (items, buttons, fields and the details panel excluded). ⌘/⇧
              clicks keep it, for additive drag-select. */}
          <div
            className="ui-card flex min-w-0 flex-1 flex-col overflow-hidden"
            onMouseDown={(ev) => {
              if (ev.button !== 0 || ev.shiftKey || ev.metaKey || ev.ctrlKey) return;
              if ((ev.target as HTMLElement).closest("[data-entry],button,input,a,label,.picker-info")) return;
              setSel(new Set());
              setFocus(null);
            }}
          >
            <div className="flex items-center gap-1.5 border-b border-[var(--line)] px-2.5 py-2">
              <button onClick={goBack} disabled={hist.i <= 0} aria-label="Back" data-tip="Back" className="icon-btn disabled:opacity-30">
                <ChevronLeft size={17} />
              </button>
              <button onClick={goFwd} disabled={hist.i >= hist.stack.length - 1} aria-label="Forward" data-tip="Forward" className="icon-btn disabled:opacity-30">
                <ChevronRight size={17} />
              </button>
              <button onClick={goUp} disabled={listing?.parent == null} aria-label="Up" data-tip="Enclosing folder" className="icon-btn disabled:opacity-30">
                <ArrowUp size={16} />
              </button>
              <div className="mx-1 flex min-w-0 flex-1 items-center overflow-hidden text-[13px]">
                {crumbs.map((c, i) => (
                  <span key={c.path} className={`flex min-w-0 items-center ${i < crumbs.length - 2 ? "shrink" : "shrink-0"}`}>
                    {i > 0 && <Crumb size={13} className="mx-0.5 shrink-0 text-[var(--faint)]" />}
                    <button
                      onClick={() => void load(c.path)}
                      className={`truncate rounded-[var(--r-sm)] px-1.5 py-0.5 hover:bg-[var(--hover)] ${i === crumbs.length - 1 ? "font-medium text-[var(--ink)]" : "text-[var(--mut)]"}`}
                    >
                      {c.label}
                    </button>
                  </span>
                ))}
              </div>
              <div className="seg ml-1">
                {([
                  { m: "list" as const, Icon: ListIcon, label: "List" },
                  { m: "grid" as const, Icon: LayoutGrid, label: "Grid" },
                  { m: "columns" as const, Icon: Columns3, label: "Columns" },
                ]).map(({ m, Icon, label }) => (
                  <button key={m} onClick={() => setViewMode(m)} aria-label={`${label} view`} data-tip={`${label} view`} className={view === m ? "on" : ""}>
                    <Icon size={14} />
                  </button>
                ))}
              </div>
              <button onClick={() => setShowHidden((v) => !v)} aria-label="Show hidden files" data-tip={showHidden ? "Hide hidden files" : "Show hidden files"} className={`icon-btn ${showHidden ? "on" : ""}`}>
                {showHidden ? <Eye size={15} /> : <EyeOff size={15} />}
              </button>
              {mode !== "open" && (
                <button
                  onClick={() => {
                    setNewFolder("untitled folder");
                    setFolderErr("");
                  }}
                  disabled={!cwd}
                  aria-label="New folder"
                  data-tip="New folder"
                  className="icon-btn disabled:opacity-30"
                >
                  <FolderPlus size={16} />
                </button>
              )}
              <span className="mx-0.5 h-5 w-px bg-[var(--edge-strong)]" />
              <button onClick={toggleInfo} aria-label={info ? "Hide details" : "Show details"} data-tip={info ? "Hide details" : "Show details"} className={`icon-btn ${info ? "on" : ""}`}>
                <PaneGlyph side="right" open={info} />
              </button>
            </div>

            <div className="flex min-h-0 flex-1">
              <div className="flex min-w-0 flex-1 flex-col">
                {folderErr && <div className="mx-2 mt-1 px-2 text-[12px] text-[var(--err)]">{folderErr}</div>}

                {err ? (
                  <div className="flex flex-1 flex-col items-center justify-center gap-2 text-center">
                    <AlertTriangle size={20} className="text-[var(--err)]" />
                    <p className="max-w-[360px] text-[12.5px] text-[var(--mut)]">{err.includes("ermission") ? "FDM doesn't have permission to open this folder." : err}</p>
                  </div>
                ) : loading && !listing ? (
                  <div className="grid flex-1 place-items-center text-[var(--mut)]">
                    <Loader2 size={18} className="animate-spin" />
                  </div>
                ) : view === "columns" ? (
                  <div ref={colsRef} className="flex min-h-0 flex-1 overflow-x-auto" onContextMenu={(ev) => onMenu(ev, null)}>
                    {cols.map((path, i) => {
                      const list = i === cols.length - 1 ? rows : sortEntries(lists[path]?.entries ?? []);
                      const next = cols[i + 1];
                      return (
                        <div key={path} className="flex w-[240px] shrink-0 flex-col border-r border-[var(--line)]">
                          <div className="scroll-fade min-h-0 flex-1 overflow-y-auto p-1.5" onMouseDown={startMarquee}>
                            {!lists[path] ? (
                              <div className="grid h-full place-items-center text-[var(--mut)]">
                                <Loader2 size={16} className="animate-spin" />
                              </div>
                            ) : list.length === 0 && !(newFolder !== null && i === cols.length - 1) ? (
                              <div className="grid h-full place-items-center text-[12px] text-[var(--faint)]">Empty</div>
                            ) : (
                              ([i === cols.length - 1 ? inlineFolder("col") : null] as React.ReactNode[]).concat(list.map((e) => {
                                const open = e.path === next;
                                const on = isOn(e) || open || focus?.path === e.path;
                                return (
                                  <div
                                    key={e.path}
                                    data-entry
                                    data-pick={pickable(e) ? e.path : undefined}
                                    onClick={(ev) => onEntryClick(e, ev, list, i)}
                                    onContextMenu={(ev) => onMenu(ev, e)}
                                    onDoubleClick={() => !e.is_dir && onEntryDouble(e)}
                                    className={`flex h-[30px] cursor-default select-none items-center gap-2 rounded-[var(--r-sm)] px-2 ${rowTone(on)} ${pickable(e) || e.is_dir ? "" : "opacity-40"}`}
                                  >
                                    {multi && (pickable(e) ? <PickCheck on={sel.has(e.path)} onToggle={() => toggleOne(e)} /> : <span className="w-[13px] shrink-0" />)}
                                    <FileIcon name={e.name} isDir={e.is_dir} size={18} />
                                    <span className="min-w-0 flex-1 truncate text-[12.5px] text-[var(--ink)]">{e.name}</span>
                                    {e.is_dir && <ChevronRight size={13} className="shrink-0 text-[var(--faint)]" />}
                                  </div>
                                );
                              }) as React.ReactNode[])
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                ) : rows.length === 0 && newFolder === null ? (
                  <div className="grid flex-1 place-items-center text-[12.5px] text-[var(--mut)]">{q ? "No matches" : "This folder is empty"}</div>
                ) : view === "grid" ? (
                  <div
                    className="scroll-fade grid min-h-0 flex-1 content-start gap-1.5 overflow-y-auto p-3 [grid-template-columns:repeat(auto-fill,minmax(112px,1fr))]"
                    onMouseDown={startMarquee}
                    onContextMenu={(ev) => onMenu(ev, null)}
                  >
                    {inlineFolder("tile")}
                    {rows.map((e) => {
                      const on = isOn(e) || focus?.path === e.path;
                      return (
                        <div
                          key={e.path}
                          data-entry
                          data-pick={pickable(e) ? e.path : undefined}
                          onClick={(ev) => onEntryClick(e, ev, rows)}
                          onDoubleClick={() => onEntryDouble(e)}
                          onContextMenu={(ev) => onMenu(ev, e)}
                          className={`group/tile relative flex cursor-default select-none flex-col items-center gap-1.5 rounded-[var(--r-inner)] px-1.5 pb-2 pt-3 ${rowTone(on)} ${pickable(e) || e.is_dir ? "" : "opacity-40"}`}
                        >
                          {multi && pickable(e) && (
                            <PickCheck on={sel.has(e.path)} onToggle={() => toggleOne(e)} className={`absolute left-2 top-2 ${sel.has(e.path) ? "" : "opacity-0 group-hover/tile:opacity-100"}`} />
                          )}
                          <FileIcon name={e.name} isDir={e.is_dir} size={46} />
                          <span className="line-clamp-2 w-full break-words text-center text-[12px] leading-tight text-[var(--ink)]">{e.name}</span>
                          <span className="tnum text-[10.5px] text-[var(--faint)]">{e.is_dir ? fmtDate(e.modified) : formatBytes(e.size)}</span>
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <>
                    <div className={`grid ${multi ? "grid-cols-[14px_minmax(0,1fr)_140px_96px]" : "grid-cols-[minmax(0,1fr)_140px_96px]"} items-center gap-3 px-4 pb-1.5 pt-2.5 text-[11.5px] font-medium text-[var(--mut)]`}>
                      {multi && (
                        <PickCheck
                          on={rows.some(pickable) && rows.filter(pickable).every((e) => sel.has(e.path))}
                          onToggle={() => {
                            const all = rows.filter(pickable).map((e) => e.path);
                            setSel((s) => (all.every((p) => s.has(p)) ? new Set() : new Set(all)));
                          }}
                          label="Select all"
                        />
                      )}
                      <span>Name</span>
                      <span>Modified</span>
                      <span className="text-right">Size</span>
                    </div>
                    <div className="scroll-fade min-h-0 flex-1 overflow-y-auto px-2 pb-2" onMouseDown={startMarquee} onContextMenu={(ev) => onMenu(ev, null)}>
                      {inlineFolder("row")}
                      {rows.map((e) => {
                        const on = isOn(e) || focus?.path === e.path;
                        return (
                          <div
                            key={e.path}
                            data-entry
                            data-pick={pickable(e) ? e.path : undefined}
                            onClick={(ev) => onEntryClick(e, ev, rows)}
                            onDoubleClick={() => onEntryDouble(e)}
                            onContextMenu={(ev) => onMenu(ev, e)}
                            className={`grid h-[36px] cursor-default select-none ${multi ? "grid-cols-[14px_minmax(0,1fr)_140px_96px]" : "grid-cols-[minmax(0,1fr)_140px_96px]"} items-center gap-3 rounded-[var(--r-ctl)] px-2 ${rowTone(on)} ${pickable(e) || e.is_dir ? "" : "opacity-40"} ${e.hidden ? "opacity-60" : ""}`}
                          >
                            {multi && (pickable(e) ? <PickCheck on={sel.has(e.path)} onToggle={() => toggleOne(e)} /> : <span />)}
                            <span className="flex min-w-0 items-center gap-2.5">
                              <FileIcon name={e.name} isDir={e.is_dir} size={22} />
                              <span className={`truncate text-[13px] text-[var(--ink)] ${on ? "font-medium" : ""}`}>{e.name}</span>
                            </span>
                            <span className="tnum truncate text-[12px] text-[var(--mut)]">{fmtDate(e.modified)}</span>
                            <span className="tnum flex justify-end text-[12px] text-[var(--mut)]">{sizeCell(e)}</span>
                          </div>
                        );
                      })}
                    </div>
                  </>
                )}
              </div>

              {/* Details */}
              <aside className={`picker-info shrink-0 overflow-hidden border-l border-[var(--line)] ${info ? "open" : ""}`}>
                <div className="flex h-full w-[270px] flex-col overflow-y-auto p-4">
                  {detail && <Details entry={detail} size={sizes[detail.path]} onCalc={() => void calcSize(detail.path)} count={detail.is_dir ? lists[detail.path]?.entries.length : undefined} />}
                </div>
              </aside>
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="flex items-center gap-3 px-1 pb-0.5">
          {mode === "save" && !req.nameLocked ? (
            <label className="flex min-w-0 flex-1 items-center gap-2.5">
              <span className="shrink-0 text-[12.5px] font-medium text-[var(--mut)]">Name</span>
              <input ref={nameRef} value={name} onChange={(e) => setName(e.target.value)} spellCheck={false} className="field h-[34px] min-w-0 max-w-[520px] flex-1" />
            </label>
          ) : (
            <div className="min-w-0 flex-1 truncate text-[12.5px] text-[var(--mut)]" title={selected[0] ?? cwd}>
              {mode === "save"
                ? `Saves into ${leaf(cwd) || "…"} - named from the video's title`
                : mode === "folder"
                  ? `Folder: ${leaf(selected[0] ?? cwd) || "…"}`
                  : selected.length
                    ? `${selected.length} selected${selected.length === 1 ? ` · ${leaf(selected[0])}` : ""}`
                    : req.directory
                      ? "Select one or more folders"
                      : exts
                        ? // A short list reads well ("Select a .torrent file"); a long one is just noise.
                          exts.length <= 2
                          ? `Select a ${exts.map((x) => `.${x}`).join(" / ")} file`
                          : "Select a file"
                        : "Select files"}
            </div>
          )}
          {existing && <span className="shrink-0 text-[12px] text-[var(--warn)]">Replaces the existing file</span>}
          <button onClick={() => close(null)} className="btn">
            Cancel
          </button>
          <button onClick={confirm} disabled={!canConfirm} className="btn primary min-w-[96px] disabled:opacity-40">
            {confirmLabel}
          </button>
        </div>

        {menu && <ContextMenu x={menu.x} y={menu.y} items={menuItems(menu.entry)} onClose={() => setMenu(null)} />}

        {/* Portalled: the dialog's pop-in transform would otherwise become the
            containing block for position:fixed and offset the box. */}
        {box &&
          createPortal(
            <div
              className="pointer-events-none fixed z-[250] rounded-[4px] bg-[color-mix(in_srgb,var(--acc)_12%,transparent)] shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--acc)_60%,transparent)]"
              style={{ left: Math.min(box.x0, box.x1), top: Math.min(box.y0, box.y1), width: Math.abs(box.x1 - box.x0), height: Math.abs(box.y1 - box.y0) }}
            />,
            document.body,
          )}

        {/* Resize handles: right edge, bottom edge, corner */}
        <div onPointerDown={(e) => startResize(e, 1, 0)} className="absolute bottom-6 right-[-4px] top-6 w-2 cursor-ew-resize" />
        <div onPointerDown={(e) => startResize(e, 0, 1)} className="absolute bottom-[-4px] left-6 right-6 h-2 cursor-ns-resize" />
        <div onPointerDown={(e) => startResize(e, 1, 1)} className="absolute bottom-[-4px] right-[-4px] h-5 w-5 cursor-nwse-resize" aria-label="Resize" />
      </div>
    </div>,
    document.body,
  );
}

/** A new folder being named in place (Finder-style) - row, grid tile or column entry. */
function InlineNewFolder({
  variant,
  value,
  onChange,
  onSubmit,
  onCancel,
}: {
  variant: "row" | "tile" | "col";
  value: string;
  onChange: (v: string) => void;
  onSubmit: () => void;
  onCancel: () => void;
}) {
  const ref = useRef<HTMLInputElement>(null);
  const done = useRef(false);
  useEffect(() => {
    ref.current?.focus();
    ref.current?.select();
  }, []);
  const finish = (ok: boolean) => {
    if (done.current) return;
    done.current = true;
    if (ok) onSubmit();
    else onCancel();
  };
  const input = (
    <input
      ref={ref}
      value={value}
      spellCheck={false}
      aria-label="New folder name"
      onChange={(e) => onChange(e.target.value)}
      onBlur={() => finish(true)}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === "Enter") {
          e.preventDefault();
          finish(true);
        } else if (e.key === "Escape") finish(false);
      }}
      onMouseDown={(e) => e.stopPropagation()}
      className={`h-[24px] min-w-0 rounded-[calc(6px*var(--r-scale))] bg-[var(--raised)] px-1.5 text-[12.5px] text-[var(--ink)] shadow-[inset_0_0_0_1.5px_var(--acc)] outline-none ${variant === "tile" ? "w-full text-center" : "flex-1"}`}
    />
  );
  if (variant === "tile")
    return (
      <div className="flex flex-col items-center gap-1.5 rounded-[var(--r-inner)] bg-[var(--accw)] px-1.5 pb-2 pt-3">
        <FileIcon name="" isDir size={46} />
        {input}
      </div>
    );
  return (
    <div className={`flex items-center gap-2.5 rounded-[var(--r-ctl)] bg-[var(--accw)] px-2 ${variant === "row" ? "h-[36px]" : "h-[30px]"}`}>
      <FileIcon name="" isDir size={variant === "row" ? 22 : 18} />
      {input}
    </div>
  );
}

/** Selection checkbox (multi-pick modes). Clicks don't reach the row. */
function PickCheck({ on, onToggle, className = "", label }: { on: boolean; onToggle: () => void; className?: string; label?: string }) {
  return (
    <input
      type="checkbox"
      checked={on}
      aria-label={label ?? "Select"}
      onChange={onToggle}
      onClick={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
      className={`pick-check shrink-0 ${className}`}
    />
  );
}

const rowTone = (on: boolean) =>
  on ? "bg-[var(--accw)] shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--acc)_45%,transparent)]" : "hover:bg-[var(--hover)]";

/** Details panel: preview (images) or big icon, then the facts. */
function Details({ entry, size, onCalc, count }: { entry: Entry; size?: SizeState; onCalc: () => void; count?: number }) {
  const [img, setImg] = useState<string | null>(null);
  const isImage = !entry.is_dir && IMAGE_EXT.has(extOf(entry.name));
  useEffect(() => {
    setImg(null);
    if (!isImage) return;
    let alive = true;
    void invoke<string | null>("local_image_preview", { path: entry.path })
      .then((u) => alive && setImg(u))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [entry.path, isImage]);

  return (
    <div key={entry.path} className="animate-fade flex flex-col">
      <div className="grid h-[150px] place-items-center overflow-hidden rounded-[var(--r-inner)] bg-[var(--well)]">
        {img ? <img src={img} alt="" className="max-h-full max-w-full object-contain" /> : <FileIcon name={entry.name} isDir={entry.is_dir} size={64} />}
      </div>
      <div className="mt-3 break-words text-[13.5px] font-semibold leading-snug text-[var(--ink)]">{entry.name}</div>
      <div className="mt-0.5 text-[12px] text-[var(--mut)]">{entry.is_dir ? "Folder" : extOf(entry.name) ? `${extOf(entry.name).toUpperCase()} file` : "File"}</div>

      <dl className="mt-3 flex flex-col">
        {entry.is_dir ? (
          <>
            <Fact label="Size">
              {size === "busy" ? (
                <span className="flex items-center gap-1.5 text-[var(--mut)]">
                  <BusyLine kind="size" />
                </span>
              ) : size && size !== "err" ? (
                formatBytes(size.bytes)
              ) : (
                <button onClick={onCalc} className="btn h-[26px] px-2.5 text-[12px]">
                  <Calculator size={13} /> {size === "err" ? "Retry" : "Calculate"}
                </button>
              )}
            </Fact>
            {size && size !== "busy" && size !== "err" && <Fact label="Contains">{`${size.files.toLocaleString()} files · ${size.folders.toLocaleString()} folders`}</Fact>}
            {count !== undefined && !(size && size !== "busy" && size !== "err") && <Fact label="Items">{count.toLocaleString()}</Fact>}
          </>
        ) : (
          <Fact label="Size">{formatBytes(entry.size)}</Fact>
        )}
        {entry.modified > 0 && <Fact label="Modified">{fmtDateTime(entry.modified)}</Fact>}
        <Fact label="Where">
          <span className="tnum break-all">{entry.path}</span>
        </Fact>
      </dl>
    </div>
  );
}

function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex gap-3 border-t border-[var(--line)] py-2 first:border-t-0">
      <dt className="w-[64px] shrink-0 text-[11.5px] text-[var(--mut)]">{label}</dt>
      <dd className="min-w-0 flex-1 text-[12px] text-[var(--ink)]">{children}</dd>
    </div>
  );
}

function Section({ label }: { label: string }) {
  return <div className="px-2.5 pb-1 pt-2.5 text-[11.5px] font-medium text-[var(--mut)] first:pt-1">{label}</div>;
}

function PlaceRow({ Icon, label, on, onClick, tip }: { Icon: typeof Home; label: string; on: boolean; onClick: () => void; tip?: string }) {
  return (
    <button
      onClick={onClick}
      data-tip={tip}
      className={`flex h-[34px] w-full shrink-0 items-center gap-2.5 rounded-[var(--r-ctl)] px-2.5 text-left text-[13px] ${on ? "bg-[var(--acc)] text-[var(--onacc)] shadow-[var(--shadow-panel)]" : "text-[var(--ink-soft)] transition-colors hover:bg-[var(--hover)] hover:text-[var(--ink)]"}`}
    >
      <Icon size={15} className={on ? "" : "text-[var(--mut)]"} />
      <span className="truncate">{label}</span>
    </button>
  );
}
