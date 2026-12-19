import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { FolderOpen, Play, X } from "lucide-react";
import { FileIcon } from "../ui/FileIcon";
import { formatBytes } from "../../lib/format";
import { typeText } from "../../lib/file-types";
import { revealPath } from "../../lib/tauri/commands";
import { isLocalReviewable, openLocalFile } from "../../lib/local-review";
import { useDriveSizes } from "../../store/drive-sizes";
import type { FolderStatus } from "../../lib/projects/drive-files";
import { REVEAL, StatusText, type DriveEntry } from "./DriveFiles";

const IMAGE = /\.(jpe?g|png|gif|webp|bmp|svg|heic)$/i;

/** The picked file or folder, in the Drives page's right panel. */
export function DriveInfo({ entry, status, size, onClose }: { entry: DriveEntry; status?: FolderStatus; size?: number | "err"; onClose: () => void }) {
  const [img, setImg] = useState<string | null>(null);
  const waiting = useDriveSizes((s) => !!s.pending[entry.path]);
  useEffect(() => {
    setImg(null);
    if (entry.is_dir || !IMAGE.test(entry.name)) return;
    let alive = true;
    void invoke<string | null>("local_image_preview", { path: entry.path }).then((u) => alive && setImg(u ?? null)).catch(() => {});
    return () => { alive = false; };
  }, [entry.path, entry.is_dir, entry.name]);

  return (
    <section key={entry.path} aria-label={`About ${entry.name}`} className="animate-fade flex flex-col gap-3 p-[18px]">
      <div className="relative grid h-[140px] place-items-center overflow-hidden rounded-[var(--r-inner)] bg-[var(--well)]">
        {img ? <img src={img} alt="" className="max-h-full max-w-full object-contain" /> : <FileIcon name={entry.name} isDir={entry.is_dir} size={58} />}
        <button className="icon-btn absolute right-1.5 top-1.5" aria-label="Close details" data-tip="Close" onClick={onClose}><X size={14} /></button>
      </div>
      <div>
        <h3 data-copy={entry.name} className="select-text break-words text-[13.5px] font-semibold leading-snug text-[var(--ink)]">{entry.name}</h3>
        <p className="mt-0.5 text-[12px] text-[var(--mut)]">{typeText(entry.name, entry.is_dir)}</p>
      </div>
      <dl className="flex flex-col text-[12px]">
        <Fact label="Size">{typeof size === "number" ? <span className="tnum">{formatBytes(size)}</span> : size === "err" ? "Couldn't be measured" : waiting ? "Measuring…" : "Not measured yet"}</Fact>
        {entry.modified > 0 && <Fact label="Modified">{new Date(entry.modified).toLocaleString(undefined, { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" })}</Fact>}
        {status && !status.cards.length && <Fact label="Notion"><StatusText st={status} small /></Fact>}
        {status?.cards.map((c) => (
          <Fact key={c.id} label="Notion">
            <span className="block break-words">{c.name}</span>
            <span className="text-[var(--mut)]">{c.progress || "No status"}</span>
          </Fact>
        ))}
        <Fact label="Where"><span className="select-text break-all">{entry.path}</span></Fact>
      </dl>
      <div className="flex flex-col gap-2">
        {!entry.is_dir && isLocalReviewable(entry.path) && (
          <button className="btn w-full" onClick={() => void openLocalFile(entry.path, { justPlay: true }).catch(() => {})}><Play size={14} /> Play</button>
        )}
        <button className="btn w-full" onClick={() => void revealPath(entry.path).catch(() => {})}><FolderOpen size={14} /> {REVEAL}</button>
      </div>
    </section>
  );
}

function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex gap-3 border-t border-[var(--line)] py-2 first:border-t-0">
      <dt className="w-[56px] shrink-0 text-[11.5px] text-[var(--mut)]">{label}</dt>
      <dd className="min-w-0 flex-1 text-[var(--ink)]">{children}</dd>
    </div>
  );
}
