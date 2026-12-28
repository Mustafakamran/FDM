import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Eye, FolderOpen, FolderPlus, Link2, MoreHorizontal, Pencil, Play, Share } from "lucide-react";
import { UploadIcon } from "../icons";
import { FileIcon } from "../ui/FileIcon";
import { CopyButton } from "../ui/CopyText";
import { PvRow } from "../BrowsePane";
import { formatBytes, formatDate } from "../../lib/format";
import { typeText } from "../../lib/file-types";
import { opensInFdm } from "../../lib/local-review";
import { isAudio, isVideo } from "../../lib/review";
import type { FolderStatus } from "../../lib/projects/drive-files";
import type { DriveActions } from "./drive-actions";
import { REVEAL, type DriveItem, type Sized } from "./DriveFiles";

const IMAGE = /\.(jpe?g|png|gif|webp|bmp|svg|heic)$/i;

/** The picked file or folder (or the open one), laid out like the Files browser's details panel. */
export function DriveInfo({ item, driveName, parentName, status, size, onOpen, current, actions }: {
  item: DriveItem;
  driveName: string;
  parentName?: string;
  status?: FolderStatus;
  size: ReturnType<Sized>;
  onOpen: (i: DriveItem) => void;
  /** It's the folder that's already open. */
  current?: boolean;
  actions: DriveActions;
}) {
  const [img, setImg] = useState<string | null>(null);
  useEffect(() => {
    setImg(null);
    if (item.IsDir || !IMAGE.test(item.Name)) return;
    let alive = true;
    void invoke<string | null>("local_image_preview", { path: item.Path }).then((u) => alive && setImg(u ?? null)).catch(() => {});
    return () => { alive = false; };
  }, [item.Path, item.IsDir, item.Name]);
  const plays = !item.IsDir && (isVideo(item.Name) || isAudio(item.Name));
  const shows = !item.IsDir && opensInFdm(item.Path);
  const sizeText = typeof size === "number" ? formatBytes(size) : size === "err" ? "-" : "Measuring…";

  return (
    <section aria-label={`About ${item.Name}`} className="flex min-h-full flex-col">
      {item.IsDir ? (
        <div className="flex flex-col items-center gap-2.5 px-6 pt-7 text-center">
          <FileIcon name={item.Name} isDir size={52} />
          <div data-copy={item.Name} className="select-text break-words text-[16px] font-medium tracking-[-0.01em] text-[var(--ink)]">{item.Name}</div>
          <div className="text-[12.5px] text-[var(--mut)]">{parentName && parentName !== driveName ? `${driveName} · ${parentName}` : driveName}</div>
        </div>
      ) : (
        <div className="px-[18px] pt-[18px]">
          <div
            className="relative flex aspect-video flex-col items-center justify-center gap-2 overflow-hidden rounded-[var(--r-inner)] shadow-[inset_0_0_0_1px_var(--edge)]"
            style={{ background: "repeating-linear-gradient(45deg,var(--well) 0 10px,var(--panel) 10px 20px)" }}
          >
            {img ? <img src={img} alt="" className="max-h-full max-w-full object-contain" /> : plays ? (
              <button onClick={() => onOpen(item)} className="flex h-10 w-10 items-center justify-center rounded-full bg-[var(--acc)] hover:opacity-90" aria-label={`Play ${item.Name} here`}>
                <Play size={15} className="text-[var(--onacc)]" fill="currentColor" />
              </button>
            ) : <FileIcon name={item.Name} isDir={false} size={44} />}
          </div>
          <div data-copy={item.Name} className="mt-3.5 break-words text-[16px] font-medium tracking-[-0.01em] text-[var(--ink)]">
            <span className="select-text">{item.Name}</span>
            <CopyButton text={item.Name} className="ml-1 align-[-3px]" />
          </div>
          <div className="mt-0.5 text-[12.5px] text-[var(--mut)]">{parentName && parentName !== driveName ? `${driveName} · ${parentName}` : driveName}</div>
        </div>
      )}
      <div className="flex flex-col gap-2.5 px-[18px] py-4">
        <PvRow k="Type" v={typeText(item.Name, item.IsDir)} />
        <PvRow k="Size" v={sizeText} mono />
        {item.ModTime && <PvRow k="Modified" v={formatDate(item.ModTime)} mono />}
        {status && !status.cards.length && <PvRow k="Notion" v={status.text} />}
        {status?.cards.map((c) => (
          <div key={c.id} className="flex justify-between gap-3 text-[13px]">
            <span className="shrink-0 text-[var(--mut)]">Notion</span>
            <span className="min-w-0 text-right">
              <span className="block select-text break-words text-[var(--ink)]">{c.name}</span>
              <span className="text-[12px] text-[var(--mut)]">{c.progress || "No status"}</span>
            </span>
          </div>
        ))}
        <PvRow k="Path" v={item.Path} wrap />
      </div>
      <div className="mt-auto flex flex-col gap-2 px-[18px] pb-[56px]">
        {plays ? (
          <button className="btn primary w-full" onClick={() => onOpen(item)}><Play size={15} /> Play</button>
        ) : !current ? (
          <button className="btn primary w-full" onClick={() => onOpen(item)}>{shows ? <Eye size={15} /> : <FolderOpen size={15} />} {item.IsDir || shows ? "Open" : "Open in its app"}</button>
        ) : null}
        {current ? (
          <button className="btn w-full" onClick={actions.newFolder}><FolderPlus size={14} /> New folder</button>
        ) : (
          <>
          <button className="btn w-full" onClick={() => actions.upload([item])}><UploadIcon size={14} /> Upload</button>
          <div className="flex gap-2">
            <button className="btn flex-1" onClick={(e) => actions.share([item], e.clientX, e.clientY)}><Share size={14} /> Share</button>
            <button className="btn flex-1" onClick={() => actions.rename(item)}><Pencil size={14} /> Rename</button>
            <button className="btn !px-2.5" aria-label="More" data-tip="More" onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); actions.openMenu(r.left, r.bottom + 4, [item]); }}><MoreHorizontal size={15} /></button>
          </div>
          </>
        )}
        <div className="flex gap-2">
          <button className="btn min-w-0 flex-1" onClick={() => actions.reveal(item.Path)}><FolderOpen size={14} /> {REVEAL}</button>
          <button className="btn !px-2.5" aria-label="Copy path" data-tip="Copy path" onClick={() => actions.copyPath([item])}><Link2 size={15} /></button>
        </div>
      </div>
    </section>
  );
}
