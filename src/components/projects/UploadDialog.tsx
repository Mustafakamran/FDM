import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ArrowUp, FolderPlus, Upload, X } from "lucide-react";
import { useApp } from "../../store/app";
import { useStorage } from "../../store/storage";
import { accountLabel, useAccountMeta } from "../../store/account-meta";
import { useTransfers } from "../../store/transfers";
import { createFolder, type RcItem } from "../../lib/rc/browse";
import { getOrCreateMyDrive, type Account } from "../../lib/tauri/commands";
import { baseOfMyDrive, myDriveOf } from "../../lib/lane";
import { nameClash } from "../../lib/folder-name";
import { loadJson, saveJson } from "../../lib/persisted";
import { formatBytes } from "../../lib/format";
import { useEscape } from "../../lib/use-escape";
import { AsyncButton } from "../ui/AsyncButton";
import { BusyLine } from "../ui/BusyLine";
import { FileIcon } from "../ui/FileIcon";
import { ProviderIcon } from "../icons";
import { AccountChoice, Crumbs, Heading, Loading, Rows, useFolder } from "./LinkBrowser";
import type { DriveItem, Sized } from "./DriveFiles";

const said = (e: unknown) => (e instanceof Error ? e.message : String(e));
const join = (a: string, b: string) => [a, b].filter(Boolean).join("/");
const LAST_KEY = "drive_upload_last_v1";

export interface UploadPlace {
  /** What it's uploaded through: a Dropbox account, a login's My Drive, or a Shared Drive. */
  id: string;
  provider: "dropbox" | "drive";
  label: string;
  /** The login whose room counts; none for a Shared Drive. */
  room?: Account;
}

/** Everywhere files can be put: each Dropbox, each Google login's My Drive, and the Shared Drives opened in FDM. Pure. */
export function uploadPlaces(accounts: Account[], nameOf: (a: Account) => string): UploadPlace[] {
  const boxes = accounts.filter((a) => a.id.startsWith("dropbox_")).map((a): UploadPlace => ({ id: a.id, provider: "dropbox", label: nameOf(a), room: a }));
  const mine = accounts.filter((a) => a.id.startsWith("drive_")).map((a): UploadPlace => ({ id: myDriveOf(a.id), provider: "drive", label: `${nameOf(a)} · My Drive`, room: a }));
  const shared = accounts.filter((a) => a.id.startsWith("teamdrive_")).map((a): UploadPlace => ({ id: a.id, provider: "drive", label: nameOf(a) }));
  return [...boxes, ...mine, ...shared];
}

/**
 * Upload files from a connected drive: pick the account, open the folder they should go in, upload. It opens
 * where the last one went.
 */
export function UploadDialog({ items, sizeOf, onClose }: { items: DriveItem[]; sizeOf: Sized; onClose: () => void }) {
  const accounts = useApp((s) => s.accounts);
  const meta = useAccountMeta((s) => s.byId);
  const storage = useStorage((s) => s.byAccount);
  const places = useMemo(() => uploadPlaces(accounts, (a) => accountLabel(meta[a.id]?.label, a)), [accounts, meta]);
  useEffect(() => {
    for (const p of places) if (p.room) void useStorage.getState().fetch(p.room, true);
    // Once: room doesn't change while choosing.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const sizes = items.map(sizeOf);
  const bytes = sizes.every((s) => typeof s === "number") ? (sizes as number[]).reduce((a, b) => a + b, 0) : null;
  const left = useCallback((p: UploadPlace) => {
    const s = p.room && storage[p.room.id];
    return s?.total ? Math.max(0, s.total - s.used) : null;
  }, [storage]);
  const fits = (p: UploadPlace) => { const r = left(p); return bytes === null || r === null || r >= bytes; };

  const [at, setAt] = useState<{ id: string; path: string }>(() => loadJson(LAST_KEY, { id: "", path: "" }));
  const place = places.find((p) => p.id === at.id) ?? places[0];
  const path = place?.id === at.id ? at.path : "";

  // A login's My Drive is a drive of its own in FDM: made the first time it's used.
  const known = !!place && accounts.some((a) => a.id === place.id);
  const [problem, setProblem] = useState("");
  const [tries, setTries] = useState(0);
  const missing = place && !known ? place.id : null;
  useEffect(() => {
    if (!missing) return;
    let alive = true;
    setProblem("");
    getOrCreateMyDrive(baseOfMyDrive(missing)).then(() => useApp.getState().loadAccounts()).catch((e) => alive && setProblem(said(e)));
    return () => { alive = false; };
  }, [missing, tries]);

  const here = useFolder(known ? place!.id : null, path);
  const go = (to: string) => { setNaming(null); place && setAt({ id: place.id, path: to }); };
  const failed = problem || here.error;
  const again = () => (problem ? setTries((n) => n + 1) : here.retry());

  // What's there already under the same name gets replaced (a folder: added to), so say it first.
  const twice = items.filter((i) => here.items?.some((h) => h.Name.toLowerCase() === i.Name.toLowerCase()));

  const [naming, setNaming] = useState<string | null>(null);
  const [making, setMaking] = useState(false);
  const clash = naming !== null && naming.trim() ? nameClash(here.items ?? [], naming) : null;
  const [nameError, setNameError] = useState("");
  const make = async () => {
    const name = naming?.trim();
    const account = accounts.find((a) => a.id === place?.id);
    if (!name || clash || making || !account) return;
    setMaking(true);
    setNameError("");
    try {
      await createFolder(account, path, name);
      here.reload();
      go(join(path, name));
    } catch (e) {
      setNameError(said(e));
    } finally {
      setMaking(false);
    }
  };

  const upload = async () => {
    if (!place) return;
    const created = await useTransfers.getState().startUploads(place.id, items.map((i) => i.Path), path);
    // It says itself what went wrong; the dialog stays for another try.
    if (!created.length) return;
    saveJson(LAST_KEY, { id: place.id, path });
    onClose();
  };

  useEscape(() => (naming !== null ? setNaming(null) : onClose()));
  const card = useRef<HTMLDivElement>(null);
  useEffect(() => card.current?.focus({ preventScroll: true }), []);
  const one = items.length === 1 ? items[0] : null;
  const title = one ? `Upload “${one.Name}”` : `Upload ${items.length} items`;
  const folder = path ? path.split("/").pop()! : place?.label;

  return createPortal(
    <div
      className="animate-fade fixed inset-0 z-[170] flex items-center justify-center p-6"
      onMouseDown={onClose}
      // The keys of the drive behind this (Delete, F2, arrows) aren't meant for it now.
      onKeyDown={(e) => e.stopPropagation()}
    >
      <div
        ref={card}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className="animate-pop relative flex h-[min(640px,100%)] w-[min(1000px,100%)] flex-col gap-3 rounded-[var(--r-win)] bg-[var(--outer-flat)] p-3 outline-none dlg-shadow"
        onMouseDown={(e) => e.stopPropagation()}
        onContextMenu={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-3 px-2 pt-1">
          {one ? <FileIcon name={one.Name} isDir={one.IsDir} size={26} /> : <Upload size={19} className="text-[var(--mut)]" />}
          <div className="min-w-0 flex-1">
            <h2 className="truncate text-[16px] font-semibold tracking-[-0.01em] text-[var(--ink)]" title={title}>{title}</h2>
            <div className="tnum flex min-h-[19px] items-center truncate text-[12.5px] text-[var(--mut)]">{bytes !== null ? formatBytes(bytes) : sizes.includes("err") ? "Size unknown" : <BusyLine kind="size" />}</div>
          </div>
          <button type="button" className="icon-btn" aria-label="Close" onClick={onClose}><X size={16} /></button>
        </div>

        <div className="flex min-h-0 flex-1 gap-3">
          <div className="ui-card flex min-w-0 flex-1 flex-col overflow-hidden !p-0">
            <div className="flex h-[48px] shrink-0 items-center gap-1.5 border-b border-[var(--line)] px-2.5">
              <button type="button" className="icon-btn disabled:opacity-30" aria-label="Up" data-tip="Enclosing folder" disabled={!path} onClick={() => go(path.split("/").slice(0, -1).join("/"))}><ArrowUp size={16} /></button>
              <Crumbs root={place?.label ?? ""} path={path} onGo={go} />
              <button type="button" className="btn h-[30px] shrink-0" disabled={!here.items || naming !== null} onClick={() => { setNameError(""); setNaming(""); }}><FolderPlus size={14} /> New folder</button>
            </div>
            {naming !== null && (
              <div className="shrink-0 border-b border-[var(--line)] px-3 py-2.5">
                <div className="flex items-center gap-2">
                  <input autoFocus className="field h-[32px] min-w-0 flex-1" placeholder="Folder name" aria-label="Folder name" value={naming} disabled={making} onChange={(e) => { setNaming(e.target.value); setNameError(""); }} onKeyDown={(e) => { if (e.key === "Enter") void make(); }} />
                  <button type="button" className="btn h-[32px]" disabled={making} onClick={() => setNaming(null)}>Cancel</button>
                  <button type="button" className="btn primary h-[32px]" disabled={making || !naming.trim() || !!clash} onClick={() => void make()}>{making ? "Creating…" : "Create"}</button>
                </div>
                {(clash || nameError) && <p role="alert" className="mt-1.5 text-[12.5px] text-[var(--err)] [overflow-wrap:anywhere]">{clash || nameError}</p>}
              </div>
            )}
            {!place ? (
              <div className="grid flex-1 place-items-center px-6 text-center text-[13px] text-[var(--mut)]">Connect a Dropbox or Google Drive account in the sidebar to upload.</div>
            ) : failed ? (
              <div className="flex flex-1 flex-col items-center justify-center gap-3 px-6 text-center">
                <p role="alert" className="max-w-[380px] text-[13px] text-[var(--mut)] [overflow-wrap:anywhere]">{failed}</p>
                <div className="flex gap-2">
                  {path && <button type="button" className="btn" onClick={() => go("")}>Go to the top</button>}
                  <button type="button" className="btn" onClick={again}>Try again</button>
                </div>
              </div>
            ) : !here.items ? (
              <Loading />
            ) : (
              <Rows key={`${place.id}:${path}`} foldersOnly items={here.items} empty="This folder is empty" onOpen={(i: RcItem) => go(join(path, i.Name))} />
            )}
          </div>

          <aside className="ui-card flex w-[288px] shrink-0 flex-col gap-3 overflow-hidden !p-4" aria-label="Where to upload">
            <Heading>Upload to</Heading>
            <div role="radiogroup" aria-label="Account" className="scroll-fade -mx-1 flex min-h-0 flex-1 flex-col gap-1.5 overflow-y-auto px-1 py-px">
              {places.map((p) => (
                <AccountChoice key={p.id} label={p.label} icon={<ProviderIcon provider={p.provider} size={14} />} on={p.id === place?.id} fits={fits(p)} left={left(p)} storage={p.room && storage[p.room.id]} onPick={() => { setNaming(null); if (p.id !== place?.id) setAt({ id: p.id, path: "" }); }} />
              ))}
            </div>
            {place && (
              <div className="flex flex-col gap-2">
                {!fits(place) ? (
                  <p role="alert" className="text-[12.5px] text-[var(--err)]">There isn&apos;t enough room in this account.</p>
                ) : twice.length > 0 && (
                  <p role="alert" className="text-[12.5px] leading-snug text-[var(--ink-soft)] [overflow-wrap:anywhere]">
                    {twice.length === 1
                      ? twice[0].IsDir ? `“${twice[0].Name}” is already here. Its files are added to it, and ones with the same name replaced.` : `“${twice[0].Name}” is already here and will be replaced.`
                      : `${twice.length} of these are already here. Files with the same name will be replaced.`}
                  </p>
                )}
                <div className="truncate text-[12.5px] text-[var(--mut)]" title={path || undefined}>Into <span className="text-[var(--ink)]">{folder}</span></div>
                <AsyncButton className="w-full justify-center" onAction={upload} disabled={!here.items || !!failed || !fits(place) || making}><Upload size={14} /> {twice.length ? "Upload and replace" : "Upload here"}</AsyncButton>
              </div>
            )}
          </aside>
        </div>
      </div>
    </div>,
    document.body,
  );
}
