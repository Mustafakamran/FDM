import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Copy, FolderOpen, Link2, MoreHorizontal, Share } from "lucide-react";
import { FileIcon } from "../ui/FileIcon";
import { BusyLine } from "../ui/BusyLine";
import { formatBytes } from "../../lib/format";
import { fileShare, fileShareTargets, fileShareTo, type ShareTarget } from "../../lib/tauri/files";
import { isMac, REVEAL, type DriveItem, type Sized } from "./DriveFiles";

const W = 300;
const EDGE = 12;

/** Share files: what they are, the places this Mac shares to, and the plain ways of passing a file on. */
export function ShareFiles({ items, at, sizeOf, onCopy, onCopyPath, onReveal, onError, onClose }: {
  items: DriveItem[];
  at: { x: number; y: number };
  sizeOf: Sized;
  onCopy: () => void;
  onCopyPath: () => void;
  onReveal: () => void;
  onError: (e: unknown) => void;
  onClose: () => void;
}) {
  const [targets, setTargets] = useState<ShareTarget[] | null>(isMac ? null : []);
  const box = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number; origin: string } | null>(null);
  const paths = items.map((i) => i.Path);

  useEffect(() => {
    if (!isMac) return;
    let alive = true;
    fileShareTargets(paths).then((t) => alive && setTargets(t ?? []), () => alive && setTargets([]));
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useLayoutEffect(() => {
    const h = box.current?.offsetHeight ?? 0;
    const left = Math.max(EDGE, Math.min(at.x, window.innerWidth - W - EDGE));
    const top = Math.max(EDGE, Math.min(at.y, window.innerHeight - h - EDGE));
    setPos({ left, top, origin: `${at.x - left}px ${at.y - top}px` });
  }, [at, targets]);
  useEffect(() => {
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") { e.stopPropagation(); onClose(); } };
    document.addEventListener("keydown", key, true);
    return () => document.removeEventListener("keydown", key, true);
  }, [onClose]);

  const then = (f: () => unknown) => () => { onClose(); f(); };
  const sizes = items.map(sizeOf);
  const total = sizes.every((s) => typeof s === "number") ? formatBytes((sizes as number[]).reduce((a, b) => a + b, 0)) : null;
  const row = "flex h-[32px] w-full items-center gap-2.5 rounded-[var(--r-sm)] px-2 text-left text-[13px] text-[var(--ink-soft)] hover:bg-[var(--hover)] hover:text-[var(--ink)]";

  return createPortal(
    <>
      <div className="fixed inset-0 z-[260]" onMouseDown={onClose} onContextMenu={(e) => { e.preventDefault(); onClose(); }} />
      <div
        ref={box}
        role="dialog"
        aria-label="Share"
        className={`fixed z-[261] flex flex-col rounded-[var(--r-win)] bg-[var(--raised)] p-2.5 shadow-[var(--shadow-pop)] ${pos ? "animate-pop" : ""}`}
        style={{ width: W, left: pos?.left ?? at.x, top: pos?.top ?? at.y, transformOrigin: pos?.origin, visibility: pos ? "visible" : "hidden" }}
      >
        <div className="flex items-center gap-3 px-2 pb-2.5 pt-1">
          <span className="grid w-[34px] shrink-0 place-items-center"><FileIcon name={items[0].Name} isDir={items[0].IsDir} size={items[0].IsDir ? 30 : 34} /></span>
          <div className="min-w-0">
            <div className="truncate text-[13.5px] font-semibold text-[var(--ink)]">{items.length === 1 ? items[0].Name : `${items.length} items`}</div>
            {total && <div className="tnum text-[12px] text-[var(--mut)]">{total}</div>}
          </div>
        </div>
        {targets === null && <div className="px-2 pb-3"><BusyLine kind="working" /></div>}
        {!!targets?.length && (
          <div className="grid max-h-[236px] grid-cols-4 gap-1 overflow-y-auto pb-1.5">
            {targets.map((t) => (
              <button key={t.name} title={t.name} aria-label={`Share with ${t.name}`} onClick={then(() => void fileShareTo(paths, t.name).catch(onError))} className="flex min-w-0 flex-col items-center gap-1.5 rounded-[var(--r-ctl)] px-1 py-2 hover:bg-[var(--hover)]">
                {t.icon ? <img src={t.icon} alt="" className="h-8 w-8 object-contain" /> : <span className="grid h-8 w-8 place-items-center rounded-full bg-[var(--well)] text-[var(--ink-soft)]"><Share size={15} /></span>}
                <span className="line-clamp-2 w-full break-words text-center text-[11px] leading-tight text-[var(--ink-soft)]">{t.name}</span>
              </button>
            ))}
          </div>
        )}
        {targets !== null && targets.length > 0 && <div className="mx-2 my-1 h-px bg-[var(--edge)]" />}
        <button className={row} onClick={then(onCopy)}><Copy size={14} className="opacity-75" /> {items.length > 1 ? "Copy files" : items[0].IsDir ? "Copy folder" : "Copy file"}</button>
        <button className={row} onClick={then(onCopyPath)}><Link2 size={14} className="opacity-75" /> {items.length > 1 ? "Copy paths" : "Copy path"}</button>
        {items.length === 1 && <button className={row} onClick={then(onReveal)}><FolderOpen size={14} className="opacity-75" /> {REVEAL}</button>}
        {isMac && <button className={row} onClick={then(() => void fileShare(paths, at.x, at.y).catch(onError))}><MoreHorizontal size={14} className="opacity-75" /> macOS share menu</button>}
      </div>
    </>,
    document.body,
  );
}
