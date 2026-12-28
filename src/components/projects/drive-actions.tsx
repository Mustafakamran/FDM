import { useEffect, useRef, useState } from "react";
import { AppWindow, CheckSquare, Copy, CopyPlus, Eye, FileArchive, FolderOpen, FolderPlus, Link2, Pencil, Play, RefreshCw, Share, Trash2, type LucideIcon } from "lucide-react";
import { UploadIcon } from "../icons";
import { ContextMenu, type MenuItem } from "../ui/ContextMenu";
import { Dialog } from "../ui/Dialog";
import { FileIcon } from "../ui/FileIcon";
import { formatBytes } from "../../lib/format";
import { nameClash } from "../../lib/folder-name";
import { fileApps, fileCompress, fileCopy, fileDuplicate, fileNewFolder, fileOpen, fileQuickLook, fileRename, fileTrash } from "../../lib/tauri/files";
import { revealPath } from "../../lib/tauri/commands";
import { opensInFdm } from "../../lib/local-review";
import { isAudio, isVideo } from "../../lib/review";
import { ShareFiles } from "./ShareFiles";
import { UploadDialog } from "./UploadDialog";
import { clean, type FolderStatus } from "../../lib/projects/drive-files";
import { useDriveSizes } from "../../store/drive-sizes";
import { useToasts } from "../../store/toast";
import { isMac, REVEAL, type DriveItem, type Sized } from "./DriveFiles";

export const BIN = isMac ? "Trash" : "Recycle Bin";
const say = (e: unknown) => (e instanceof Error ? e.message : String(e));
const fail = (e: unknown) => void useToasts.getState().push(say(e), "error");
const count = (l: DriveItem[]) => (l.length === 1 ? `“${l[0].Name}”` : `${l.length} items`);

export type DriveActions = ReturnType<typeof useDriveActions>;

/** Everything that can be done to files on a drive, with the menu and the dialogs it needs. */
export function useDriveActions({ folder, siblings, statuses, sizeOf, onOpen, onChanged, onSelectAll, onSelect }: {
  /** The open folder. */
  folder: string;
  siblings: DriveItem[];
  statuses: Map<string, FolderStatus>;
  sizeOf: Sized;
  onOpen: (i: DriveItem) => void;
  /** Files changed: read the drive again, and show this one if given. */
  onChanged: (show?: string) => Promise<void> | void;
  onSelectAll: () => void;
  /** Start picking several, from this one. */
  onSelect: (i: DriveItem) => void;
}) {
  const [menu, setMenu] = useState<{ x: number; y: number; items: DriveItem[] } | null>(null);
  const [naming, setNaming] = useState<{ item?: DriveItem } | null>(null);
  const [sharing, setSharing] = useState<{ items: DriveItem[]; x: number; y: number } | null>(null);
  const [uploading, setUploading] = useState<DriveItem[] | null>(null);
  const [trashing, setTrashing] = useState<DriveItem[] | null>(null);
  const [apps, setApps] = useState<{ path: string; list: Array<{ name: string; path: string }> } | null>(null);
  const one = menu?.items.length === 1 ? menu.items[0] : undefined;

  // macOS knows which apps open a file: asked for when its menu opens.
  useEffect(() => {
    if (!isMac || !one || one.IsDir) return;
    let alive = true;
    fileApps(one.Path).then((list) => alive && setApps({ path: one.Path, list: list ?? [] }), () => alive && setApps({ path: one.Path, list: [] }));
    return () => { alive = false; };
  }, [one]);

  const toast = (m: string) => void useToasts.getState().push(m, "success");
  const share = (items: DriveItem[], x: number, y: number) => setSharing({ items, x, y });
  const upload = (items: DriveItem[]) => items.length && setUploading(items);
  const copyPath = (items: DriveItem[]) =>
    void navigator.clipboard?.writeText(items.map((i) => i.Path).join("\n")).then(() => toast(items.length === 1 ? "Path copied" : `${items.length} paths copied`), fail);
  const copy = (items: DriveItem[]) => void fileCopy(items.map((i) => i.Path)).then(() => toast(`${count(items)} copied`), fail);
  const reveal = (path: string) => void revealPath(path).catch(fail);
  const rename = (item: DriveItem) => setNaming({ item });
  const newFolder = () => setNaming({});
  const trash = (items: DriveItem[]) => items.length && setTrashing(items);
  /** In FDM's own viewer when it can show it, else in macOS's Quick Look. */
  const quickLook = (i: DriveItem) => (!i.IsDir && opensInFdm(i.Path) ? onOpen(i) : isMac ? void fileQuickLook(i.Path).catch(fail) : undefined);
  /** Duplicating or zipping footage takes a while: say so until it's done. */
  const slow = async (doing: string, done: string, work: () => Promise<string>) => {
    const t = useToasts.getState();
    const id = t.push(doing, "loading", 0);
    try {
      const path = await work();
      t.update(id, done, "success");
      await onChanged(path);
    } catch (e) {
      t.update(id, say(e), "error");
    }
  };

  const itemsFor = (items: DriveItem[], x: number, y: number): MenuItem[] => {
    if (!items.length)
      return [
        { label: "New folder", icon: FolderPlus, onClick: newFolder },
        ...(siblings.length ? [{ label: "Select all", icon: CheckSquare, onClick: onSelectAll }] : []),
        { label: REVEAL, icon: FolderOpen, separator: true, onClick: () => reveal(folder) },
        { label: "Copy path", icon: Link2, onClick: () => void navigator.clipboard?.writeText(folder).then(() => toast("Path copied"), fail) },
      ];
    const all: MenuItem[] = [
      { label: "Upload…", icon: UploadIcon as LucideIcon, separator: true, onClick: () => upload(items) },
      { label: "Share…", icon: Share, onClick: () => share(items, x, y) },
      { label: "Copy", icon: Copy, onClick: () => copy(items) },
      { label: items.length > 1 ? "Copy paths" : "Copy path", icon: Link2, onClick: () => copyPath(items) },
    ];
    const bin: MenuItem = { label: `Move to ${BIN}`, icon: Trash2, danger: true, separator: true, onClick: () => trash(items) };
    if (items.length > 1) return [{ ...all[0], separator: false }, ...all.slice(1), bin];
    const i = items[0];
    const list = apps?.path === i.Path ? apps.list : null;
    const shows = !i.IsDir && opensInFdm(i.Path);
    return [
      ...(i.IsDir ? [{ label: "Open", icon: FolderOpen, onClick: () => onOpen(i) }] : []),
      ...(shows ? [{ label: isVideo(i.Name) || isAudio(i.Name) ? "Play in FDM" : "Open in FDM", icon: isVideo(i.Name) || isAudio(i.Name) ? Play : Eye, onClick: () => onOpen(i) }] : []),
      ...(i.IsDir ? [] : [{ label: "Open in its app", icon: AppWindow, onClick: () => void fileOpen(i.Path).catch(fail) }]),
      ...(isMac && !i.IsDir ? [{
        label: "Open with",
        icon: AppWindow,
        disabled: !list?.length,
        children: list?.length ? list.map((a, n) => ({ label: n === 0 ? `${a.name} (usual)` : a.name, separator: n === 1, onClick: () => void fileOpen(i.Path, a.path).catch(fail) })) : undefined,
      }] : []),
      ...(isMac && !shows ? [{ label: "Quick Look", icon: Eye, onClick: () => quickLook(i) }] : []),
      { label: "Select", icon: CheckSquare, onClick: () => onSelect(i) },
      ...all,
      { label: "Rename…", icon: Pencil, separator: true, onClick: () => rename(i) },
      { label: "Duplicate", icon: CopyPlus, onClick: () => void slow(`Duplicating “${i.Name}”…`, `“${i.Name}” duplicated`, () => fileDuplicate(i.Path)) },
      { label: "Compress", icon: FileArchive, onClick: () => void slow(`Compressing “${i.Name}”…`, `“${i.Name}” compressed`, () => fileCompress(i.Path)) },
      ...(i.IsDir ? [{ label: "Measure again", icon: RefreshCw, onClick: () => useDriveSizes.getState().measure([i.Path], { first: true, again: true }) }] : []),
      { label: REVEAL, icon: FolderOpen, separator: true, onClick: () => reveal(i.Path) },
      bin,
    ];
  };

  const ui = (
    <>
      {menu && <ContextMenu x={menu.x} y={menu.y} items={itemsFor(menu.items, menu.x, menu.y)} onClose={() => setMenu(null)} />}
      {sharing && (
        <ShareFiles
          items={sharing.items}
          at={sharing}
          sizeOf={sizeOf}
          onCopy={() => copy(sharing.items)}
          onCopyPath={() => copyPath(sharing.items)}
          onReveal={() => reveal(sharing.items[0].Path)}
          onError={fail}
          onClose={() => setSharing(null)}
        />
      )}
      {uploading && <UploadDialog items={uploading} sizeOf={sizeOf} onClose={() => setUploading(null)} />}
      {naming && (
        <NameDialog
          item={naming.item}
          siblings={siblings}
          onClose={() => setNaming(null)}
          onName={async (name) => {
            const i = naming.item;
            const to = i ? await fileRename(i.Path, name) : await fileNewFolder(folder, name);
            if (i?.IsDir) useDriveSizes.getState().rename(i.Path, to);
            setNaming(null);
            await onChanged(to);
          }}
        />
      )}
      {trashing && (
        <TrashDialog
          items={trashing}
          statuses={statuses}
          sizeOf={sizeOf}
          onClose={() => setTrashing(null)}
          onTrash={async () => {
            const { done, error } = await fileTrash(trashing.map((i) => i.Path));
            done.forEach((p) => useDriveSizes.getState().forget(p));
            setTrashing(null);
            if (error) fail(error);
            else toast(`${count(trashing)} moved to the ${BIN}`);
            if (done.length) await onChanged();
          }}
        />
      )}
    </>
  );
  return { openMenu: (x: number, y: number, items: DriveItem[]) => setMenu({ x, y, items }), upload, share, copyPath, copy, reveal, rename, newFolder, trash, quickLook, ui };
}

/** Name a new folder, or rename something. The part before the extension is selected, as in Finder. */
function NameDialog({ item, siblings, onClose, onName }: { item?: DriveItem; siblings: DriveItem[]; onClose: () => void; onName: (name: string) => Promise<void> }) {
  const [name, setName] = useState(item?.Name ?? "New folder");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const el = input.current;
    if (!el) return;
    el.focus();
    const dot = item && !item.IsDir ? item.Name.lastIndexOf(".") : -1;
    el.setSelectionRange(0, dot > 0 ? dot : el.value.length);
  }, [item]);
  const same = !!item && name.trim() === item.Name;
  const clash = nameClash(siblings.filter((s) => s.Path !== item?.Path), name);
  const submit = async () => {
    if (busy || !name.trim() || clash) return;
    if (same) return onClose();
    setBusy(true);
    setError(null);
    try {
      await onName(name.trim());
    } catch (e) {
      setError(say(e));
      setBusy(false);
    }
  };
  return (
    <Dialog
      onClose={onClose}
      busy={busy}
      title={item ? `Rename ${item.IsDir ? "folder" : "file"}` : "New folder"}
      icon={item ? <Pencil size={17} /> : <FolderPlus size={18} />}
      footer={
        <>
          <button className="btn" onClick={onClose} disabled={busy}>Cancel</button>
          <button className="btn primary" onClick={() => void submit()} disabled={busy || !name.trim() || !!clash}>{item ? "Rename" : "Create"}</button>
        </>
      }
    >
      <input
        ref={input}
        className="input w-full"
        value={name}
        aria-label="Name"
        aria-invalid={!!(clash || error)}
        onChange={(e) => { setName(e.target.value); setError(null); }}
        onKeyDown={(e) => { if (e.key === "Enter") void submit(); }}
      />
      {(clash || error) && <p role="alert" className="mt-2 text-[12.5px] text-[var(--err)]">{clash ?? error}</p>}
    </Dialog>
  );
}

const SHOWN = 6;
function TrashDialog({ items, statuses, sizeOf, onClose, onTrash }: { items: DriveItem[]; statuses: Map<string, FolderStatus>; sizeOf: Sized; onClose: () => void; onTrash: () => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  const status = (i: DriveItem) => statuses.get(clean(i.Path));
  const inUse = items.filter((i) => status(i)?.kind === "use");
  const sizes = items.map(sizeOf);
  const total = sizes.every((s) => typeof s === "number") ? (sizes as number[]).reduce((a, b) => a + b, 0) : null;
  return (
    <Dialog
      onClose={onClose}
      busy={busy}
      tone="danger"
      width={480}
      title={`Move ${count(items)} to the ${BIN}?`}
      subtitle={total ? formatBytes(total) : undefined}
      icon={<Trash2 size={18} />}
      footer={
        <>
          <button className="btn" onClick={onClose} disabled={busy}>Cancel</button>
          <button className="btn danger-solid" disabled={busy} onClick={() => { setBusy(true); void onTrash().catch((e) => { fail(e); onClose(); }); }}>{busy ? "Moving…" : `Move to ${BIN}`}</button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        {inUse.length > 0 && (
          <p role="alert" className="rounded-[var(--r-ctl)] bg-[var(--well)] px-3 py-2.5 text-[var(--ink)]">
            <span className="font-semibold text-[var(--warn)]">Still in use. </span>
            {inUse.length === 1 && status(inUse[0])!.cards.length
              ? `In Notion, ${status(inUse[0])!.cards.map((c) => `${c.name} is “${c.progress || "no status"}”`).join(", ")}.`
              : "Notion has projects in here that aren't Success yet."}
          </p>
        )}
        {items.length > 1 && (
          <ul className="flex flex-col gap-1.5">
            {items.slice(0, SHOWN).map((i) => (
              <li key={i.Path} className="flex min-w-0 items-center gap-2.5 text-[var(--ink)]">
                <FileIcon name={i.Name} isDir={i.IsDir} size={20} /> <span className="truncate">{i.Name}</span>
              </li>
            ))}
            {items.length > SHOWN && <li className="text-[12.5px]">and {items.length - SHOWN} more</li>}
          </ul>
        )}
        <p>
          {isMac
            ? "You can put it back from the Trash. The space on the drive is only freed when you empty the Trash."
            : "You can put it back from the Recycle Bin. A drive without a Recycle Bin, like most USB sticks, deletes it for good."}
        </p>
      </div>
    </Dialog>
  );
}
