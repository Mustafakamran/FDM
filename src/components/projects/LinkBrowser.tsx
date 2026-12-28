import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ArrowUp, ChevronRight, Copy, ExternalLink, FolderOpen, X } from "lucide-react";
import { useApp } from "../../store/app";
import { useStorage } from "../../store/storage";
import { accountLabel, useAccountMeta } from "../../store/account-meta";
import { usePreview } from "../../store/preview";
import { useLinkCopies, type OpenedLink } from "../../store/link-copy";
import { listFolder, type RcItem } from "../../lib/rc/browse";
import { dropboxLinkList, openWebLink } from "../../lib/tauri/commands";
import { linkCopyPlan, linkOpen, linkOwn } from "../../lib/tauri/projects";
import { classifyLink } from "../../lib/projects/links";
import { lookInside, openDriveLink, useLinkNames } from "../../lib/projects/open-render";
import { isVideo } from "../../lib/review";
import { formatBytes } from "../../lib/format";
import { useEscape } from "../../lib/use-escape";
import { AsyncButton } from "../ui/AsyncButton";
import { BusyLine } from "../ui/BusyLine";
import { FileIcon } from "../ui/FileIcon";
import { Skeleton } from "../ui";
import { ProviderIcon } from "../icons";

const said = (e: unknown) => (e instanceof Error ? e.message : String(e));
const join = (a: string, b: string) => [a, b].filter(Boolean).join("/");
const day = (iso: string) => {
  const d = new Date(iso);
  return iso && !Number.isNaN(d.getTime()) ? d.toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" }) : "";
};
const sorted = (l: RcItem[]) => [...l].sort((a, b) => (a.IsDir === b.IsDir ? a.Name.localeCompare(b.Name, undefined, { numeric: true, sensitivity: "base" }) : a.IsDir ? -1 : 1));

/** Where the link is browsed: an account (the link's own id when it's nobody's), and the folder in it. */
interface Source { accountId: string; path: string; isFile: boolean }

/** Folders read so far, one at a time, each kept while the dialog is open. */
export function useFolder(accountId: string | null, path: string, seeded?: RcItem[]) {
  const seen = useRef(new Map<string, RcItem[]>());
  const [, drawn] = useState(0);
  const [error, setError] = useState("");
  const [again, setAgain] = useState(0);
  const key = `${accountId}:${path}`;
  if (seeded && accountId && !seen.current.has(key)) seen.current.set(key, seeded);
  useEffect(() => {
    setError("");
    if (!accountId || seen.current.has(key)) return;
    let alive = true;
    const account = useApp.getState().accounts.find((a) => a.id === accountId);
    const ask = accountId.startsWith("dropboxlink_") ? dropboxLinkList(accountId, path) : account ? listFolder(account, path) : Promise.reject(new Error("This account isn't connected any more."));
    ask.then(
      (l) => { seen.current.set(key, sorted(l ?? [])); if (alive) drawn((n) => n + 1); },
      (e) => alive && setError(said(e)),
    );
    return () => { alive = false; };
  }, [key, accountId, path, again]);
  return { items: accountId ? seen.current.get(key) : undefined, error, retry: () => setAgain((n) => n + 1), reload: () => { seen.current.delete(key); setAgain((n) => n + 1); } };
}

/**
 * What's behind a shared link, in FDM's file dialog: it opens at once and fills in. Beside the folder,
 * what can be done with it: a copy in one of the user's Dropbox accounts, or going to it in Files.
 */
export function LinkBrowser({ link, onClose }: { link: OpenedLink; onClose: () => void }) {
  const { url, project } = link;
  const dropbox = classifyLink(url) === "dropbox";
  const [name, setName] = useState(link.name ?? "");
  const [source, setSource] = useState<Source | null>(null);
  const [top, setTop] = useState<RcItem[]>();
  const [failed, setFailed] = useState("");
  const [tries, setTries] = useState(0);
  // Null: in none of their accounts. Undefined: still finding out.
  const [own, setOwn] = useState<{ accountId: string; path: string } | null | undefined>(undefined);

  useEffect(() => {
    let alive = true;
    setFailed("");
    if (dropbox) {
      linkOpen(url).then((l) => {
        if (!alive) return;
        setName(l.name);
        useLinkNames.getState().learn(url, l.name);
        setTop(sorted(l.items));
        setSource({ accountId: l.accountId, path: "", isFile: l.isFile });
      }, (e) => alive && setFailed(said(e)));
      linkOwn(url).then((o) => alive && setOwn(o ?? null), () => alive && setOwn(null));
    } else {
      openDriveLink(project, url).then((at) => {
        if (!alive) return;
        setName(at.name);
        setSource({ accountId: at.accountId, path: at.path, isFile: false });
        setOwn(at);
      }, (e) => alive && setFailed(said(e)));
    }
    return () => { alive = false; };
  }, [url, dropbox, project, tries]);

  const [path, setPath] = useState("");
  const here = useFolder(source?.accountId ?? null, source ? join(source.path, path) : "", path ? undefined : top);

  // Choosing where the copy goes takes the place of the link's folder.
  const [choosing, setChoosing] = useState<{ accountId: string; path: string } | null>(null);
  const there = useFolder(choosing?.accountId ?? null, choosing?.path ?? "");
  const [dest, setDest] = useState<{ accountId: string; path: string }>({ accountId: "", path: "" });

  const open = (i: RcItem) => {
    if (i.IsDir) return setPath(join(path, i.Name));
    if (!source || !isVideo(i.Name)) return;
    const target = (f: RcItem) => ({ path: f.Path, name: f.Name, fileId: f.ID ?? "", size: f.Size, ext: (f.Name.split(".").pop() ?? "").toLowerCase(), modTime: f.ModTime || undefined });
    usePreview.getState().open(source.accountId, target(i), (here.items ?? []).filter((f) => isVideo(f.Name)).map(target));
    onClose();
  };
  const goUp = () => {
    if (choosing) setChoosing({ ...choosing, path: choosing.path.split("/").slice(0, -1).join("/") });
    else setPath(path.split("/").slice(0, -1).join("/"));
  };

  useEscape(() => (choosing ? setChoosing(null) : onClose()));
  const card = useRef<HTMLDivElement>(null);
  useEffect(() => card.current?.focus({ preventScroll: true }), []);
  const title = name || (dropbox ? "Dropbox folder" : "Google Drive folder");
  const at = choosing?.path ?? path;
  const root = choosing ? <AccountName id={choosing.accountId} /> : title;
  const problem = choosing ? there.error : failed || here.error;
  const items = choosing ? there.items : here.items;

  return createPortal(
    <div
      className="animate-fade fixed inset-0 z-[170] flex items-center justify-center p-6"
      onMouseDown={onClose}
    >
      <div
        ref={card}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className="animate-pop relative flex h-[min(640px,100%)] w-[min(1000px,100%)] flex-col gap-3 rounded-[var(--r-win)] bg-[var(--outer-flat)] p-3 outline-none dlg-shadow"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-3 px-2 pt-1">
          <ProviderIcon provider={dropbox ? "dropbox" : "drive"} size={20} />
          <div className="min-w-0 flex-1">
            <h2 className="truncate text-[16px] font-semibold tracking-[-0.01em] text-[var(--ink)]" title={title}>{title}</h2>
            <div className="truncate text-[12.5px] text-[var(--mut)]">{project ? `Shared link on ${project.name}` : "Shared link"}</div>
          </div>
          <button type="button" className="icon-btn" aria-label="Open link in browser" data-tip="Open in browser" onClick={() => void openWebLink(url)}><ExternalLink size={15} /></button>
          <button type="button" className="icon-btn" aria-label="Close" onClick={onClose}><X size={16} /></button>
        </div>

        <div className="flex min-h-0 flex-1 gap-3">
          <div className="ui-card flex min-w-0 flex-1 flex-col overflow-hidden">
            <div className="flex h-[48px] shrink-0 items-center gap-1.5 border-b border-[var(--line)] px-2.5">
              <button type="button" className="icon-btn disabled:opacity-30" aria-label="Up" data-tip="Enclosing folder" disabled={!at} onClick={goUp}><ArrowUp size={16} /></button>
              <Crumbs root={root} path={at} onGo={(p) => (choosing ? setChoosing({ ...choosing, path: p }) : setPath(p))} />
              {choosing && (
                <span className="ml-auto flex shrink-0 gap-1.5">
                  <button type="button" className="btn h-[30px]" onClick={() => setChoosing(null)}>Cancel</button>
                  <button type="button" className="btn primary h-[30px]" onClick={() => { setDest(choosing); setChoosing(null); }}>Use this folder</button>
                </span>
              )}
            </div>
            {problem ? (
              <div className="flex flex-1 flex-col items-center justify-center gap-3 px-6 text-center">
                <p role="alert" className="max-w-[380px] text-[13px] text-[var(--mut)] [overflow-wrap:anywhere]">{problem}</p>
                <button type="button" className="btn" onClick={() => (choosing ? there.retry() : failed ? setTries((n) => n + 1) : here.retry())}>Try again</button>
              </div>
            ) : !items ? (
              <Loading />
            ) : (
              <Rows key={`${choosing?.accountId ?? ""}:${at}`} items={choosing ? items.filter((i) => i.IsDir) : items} empty={choosing ? "No folders in here" : "This folder is empty"} onOpen={choosing ? (i) => setChoosing({ ...choosing, path: join(choosing.path, i.Name) }) : open} />
            )}
          </div>

          <aside className="ui-card flex w-[288px] shrink-0 flex-col overflow-y-auto p-4" aria-label="What to do with this link">
            {failed ? null : own ? (
              <Owned own={own} dropbox={dropbox} onClose={onClose} />
            ) : dropbox ? (
              <CopyPanel url={url} name={title} ready={!!source} checking={own === undefined} isFile={!!source?.isFile} dest={dest} onAccount={(id) => { setDest({ accountId: id, path: "" }); setChoosing(null); }} onChoose={(id) => setChoosing({ accountId: id, path: dest.accountId === id ? dest.path : "" })} onClose={onClose} />
            ) : (
              <PanelLoading />
            )}
          </aside>
        </div>
      </div>
    </div>,
    document.body,
  );
}

export function AccountName({ id }: { id: string }) {
  const account = useApp((s) => s.accounts.find((a) => a.id === id));
  const label = useAccountMeta((s) => s.byId[id]?.label);
  return <>{account ? accountLabel(label, account) : id.startsWith("dropbox") ? "Dropbox" : "Google Drive"}</>;
}

export function Crumbs({ root, path, onGo }: { root: React.ReactNode; path: string; onGo: (path: string) => void }) {
  const parts = path ? path.split("/") : [];
  const crumb = (label: React.ReactNode, to: string, last: boolean) => (
    <button type="button" aria-current={last ? "page" : undefined} className={`truncate rounded-[var(--r-sm)] px-1.5 py-0.5 hover:bg-[var(--hover)] ${last ? "font-medium text-[var(--ink)]" : "text-[var(--mut)]"}`} onClick={() => onGo(to)}>{label}</button>
  );
  return (
    <nav className="flex min-w-0 flex-1 items-center overflow-hidden text-[13px]" aria-label="Folder">
      {crumb(root, "", !parts.length)}
      {parts.map((p, i) => (
        <span key={i} className="flex min-w-0 items-center">
          <ChevronRight size={13} className="mx-0.5 shrink-0 text-[var(--faint)]" aria-hidden />
          {crumb(p, parts.slice(0, i + 1).join("/"), i === parts.length - 1)}
        </span>
      ))}
    </nav>
  );
}

const COLS = "grid grid-cols-[minmax(0,1fr)_110px_84px] items-center gap-3";

export function Rows({ items, empty, onOpen, foldersOnly }: { items: RcItem[]; empty: string; onOpen: (i: RcItem) => void; /** Files are only there to be seen. */ foldersOnly?: boolean }) {
  if (!items.length) return <div className="grid flex-1 place-items-center text-[12.5px] text-[var(--mut)]">{empty}</div>;
  return (
    <>
      <div className={`${COLS} px-4 pb-1.5 pt-2.5 text-[11.5px] font-medium text-[var(--mut)]`}><span>Name</span><span>Modified</span><span className="text-right">Size</span></div>
      <ul className="scroll-fade fold-in min-h-0 flex-1 overflow-y-auto px-2 pb-2" aria-label="Files">
        {items.map((i) => {
          const opens = i.IsDir || (!foldersOnly && isVideo(i.Name));
          return (
            <li key={i.ID ?? i.Name}>
              <button type="button" className={`${COLS} h-[38px] w-full rounded-[var(--r-ctl)] px-2 text-left ${opens ? "hover:bg-[var(--hover)]" : `cursor-default ${foldersOnly ? "opacity-55" : ""}`}`} onClick={opens ? () => onOpen(i) : undefined}>
                <span className="flex min-w-0 items-center gap-2.5"><FileIcon name={i.Name} isDir={i.IsDir} size={22} /><span className="truncate text-[13px] text-[var(--ink)]">{i.Name}</span></span>
                <span className="tnum truncate text-[12px] text-[var(--mut)]">{day(i.ModTime)}</span>
                <span className="tnum text-right text-[12px] text-[var(--mut)]">{i.IsDir || i.Size < 0 ? "" : formatBytes(i.Size)}</span>
              </button>
            </li>
          );
        })}
      </ul>
    </>
  );
}

const WIDTHS = [46, 62, 38, 70, 52, 34, 58, 44, 66];
/** The rows to come, and what FDM is up to. */
export function Loading() {
  return (
    <div className="relative min-h-0 flex-1 overflow-hidden" data-testid="link-loading">
      <div className="px-4 pb-1 pt-3"><BusyLine kind="load-folder" /></div>
      <div className="px-2" aria-hidden>
        {WIDTHS.map((w, i) => (
          <div key={i} className={`${COLS} h-[38px] px-2`} style={{ opacity: Math.max(0.2, 1 - i * 0.1) }}>
            <span className="flex items-center gap-2.5"><Skeleton className="h-[20px] w-[22px] shrink-0 rounded-[5px]" /><Skeleton className="h-[10px] rounded-full" style={{ width: `${w}%` }} /></span>
            <Skeleton className="h-[9px] w-[70px] rounded-full" />
            <Skeleton className="ml-auto h-[9px] w-[46px] rounded-full" />
          </div>
        ))}
      </div>
    </div>
  );
}
function PanelLoading() {
  return (
    <div className="flex flex-col gap-3" aria-hidden>
      <Skeleton className="h-[12px] w-[110px] rounded-full" />
      {[0, 1, 2].map((i) => <Skeleton key={i} className="h-[56px] w-full rounded-[var(--r-ctl)]" />)}
    </div>
  );
}

export const Heading = ({ children }: { children: React.ReactNode }) => <h3 className="text-[13.5px] font-semibold text-[var(--ink)]">{children}</h3>;

/** It's in one of their accounts already. */
function Owned({ own, dropbox, onClose }: { own: { accountId: string; path: string }; dropbox: boolean; onClose: () => void }) {
  const linked = own.accountId.startsWith("drivelink_");
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3">
      <Heading>{linked ? "Shared with you" : `Already in your ${dropbox ? "Dropbox" : "Google Drive"}`}</Heading>
      <div className="rounded-[var(--r-ctl)] px-3 py-2.5 shadow-[inset_0_0_0_1px_var(--edge)]">
        <div className="truncate text-[13px] font-medium text-[var(--ink)]"><AccountName id={own.accountId} /></div>
        {own.path && <div className="mt-0.5 text-[12px] text-[var(--mut)] [overflow-wrap:anywhere]">{own.path.split("/").join(" / ")}</div>}
      </div>
      <button type="button" className="btn primary mt-auto w-full justify-center" onClick={() => { onClose(); useApp.getState().setView({ kind: "browse", accountId: own.accountId, section: "all", path: own.path }); }}><FolderOpen size={14} /> Open in Files</button>
    </div>
  );
}

/** An account to put something in, with the room it has. */
export function AccountChoice({ label, icon, on, fits, left, storage: s, onPick }: { label: string; icon?: React.ReactNode; on: boolean; fits: boolean; /** Null: not known. */ left: number | null; storage?: { used: number; total: number }; onPick: () => void }) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={on}
      aria-label={label}
      data-tip={label}
      disabled={!fits}
      onClick={onPick}
      className={`flex shrink-0 flex-col gap-1.5 rounded-[var(--r-ctl)] px-3 py-2.5 text-left shadow-[inset_0_0_0_1px_var(--edge)] transition-colors disabled:opacity-55 ${on ? "bg-[var(--accw)] !shadow-[inset_0_0_0_1.5px_var(--acc)]" : "enabled:hover:bg-[var(--hover)]"}`}
    >
      <span className="flex w-full items-center gap-2">
        {icon}
        <span className="min-w-0 flex-1 truncate text-[13px] font-medium text-[var(--ink)]">{label}</span>
        <span className={`tnum shrink-0 text-[12px] ${fits ? "text-[var(--mut)]" : "text-[var(--err)]"}`}>{left === null ? (icon ? "" : "Space unknown") : fits ? `${formatBytes(left)} free` : `Only ${formatBytes(left)} free`}</span>
      </span>
      {!!s?.total && <span className="block h-[4px] w-full overflow-hidden rounded-full bg-[var(--well)]"><span className="block h-full rounded-full bg-[var(--acc)]" style={{ width: `${Math.min(100, (s.used / s.total) * 100)}%` }} /></span>}
    </button>
  );
}

/** Which of the user's Dropbox accounts gets a copy, and where in it. */
function CopyPanel({ url, name, ready, checking, isFile, dest, onAccount, onChoose, onClose }: {
  url: string;
  name: string;
  /** The link has been read. */
  ready: boolean;
  /** Still finding out whether one of the accounts has it. */
  checking: boolean;
  isFile: boolean;
  dest: { accountId: string; path: string };
  onAccount: (id: string) => void;
  onChoose: (accountId: string) => void;
  onClose: () => void;
}) {
  const accounts = useApp((s) => s.accounts);
  const boxes = useMemo(() => accounts.filter((a) => a.provider === "dropbox" && !a.id.startsWith("dropboxlink_")), [accounts]);
  const storage = useStorage((s) => s.byAccount);
  const meta = useAccountMeta((s) => s.byId);
  const running = useLinkCopies((s) => s.running);
  const [plan, setPlan] = useState<{ files: number; bytes: number } | null>(null);
  const [problem, setProblem] = useState("");
  useEffect(() => {
    for (const a of boxes) void useStorage.getState().fetch(a, true);
  }, [boxes]);
  useEffect(() => {
    if (!ready) return;
    let alive = true;
    linkCopyPlan(url).then((p) => alive && setPlan(p), (e) => alive && setProblem(said(e)));
    return () => { alive = false; };
  }, [url, ready]);

  const room = useCallback((id: string) => (storage[id]?.total ? Math.max(0, storage[id].total - storage[id].used) : null), [storage]);
  const fits = (id: string) => { const r = room(id); return !plan || r === null || r >= plan.bytes; };
  // The account with the most room, until another is picked.
  const best = [...boxes].filter((a) => fits(a.id)).sort((a, b) => (room(b.id) ?? 0) - (room(a.id) ?? 0))[0]?.id ?? null;
  const chosen = dest.accountId && fits(dest.accountId) ? dest.accountId : best;
  const folder = dest.accountId === chosen ? dest.path : "";
  const already = !!chosen && running.some((c) => c.url === url && c.accountId === chosen);

  const copy = async () => {
    if (!chosen) return;
    setProblem("");
    try {
      await useLinkCopies.getState().start(url, chosen, folder);
      onClose();
    } catch (e) {
      setProblem(said(e));
    }
  };
  const inFiles = async () => {
    setProblem("");
    try {
      await lookInside(url, name);
      onClose();
    } catch (e) {
      setProblem(said(e));
    }
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3">
      <div>
        <Heading>Copy to Dropbox</Heading>
        <div className="tnum mt-1 flex min-h-[20px] items-center text-[12.5px] text-[var(--mut)]">
          {plan && !checking ? `${plan.files.toLocaleString()} file${plan.files === 1 ? "" : "s"}, ${formatBytes(plan.bytes)}` : (!problem || checking) && <BusyLine kind="size" />}
        </div>
      </div>
      <div role="radiogroup" aria-label="Dropbox account" className="flex flex-col gap-1.5">
        {!boxes.length && <p className="text-[12.5px] text-[var(--mut)]">Connect a Dropbox account to copy this.</p>}
        {boxes.map((a) => {
          const label = accountLabel(meta[a.id]?.label, a);
          const left = room(a.id);
          const ok = fits(a.id);
          const s = storage[a.id];
          const on = chosen === a.id;
          return <AccountChoice key={a.id} label={label} on={on} fits={ok} left={left} storage={s} onPick={() => onAccount(a.id)} />;
        })}
      </div>
      {chosen && (
        <div className="flex items-center gap-2 text-[12.5px]">
          <span className="shrink-0 text-[var(--mut)]">Into</span>
          <span className="min-w-0 flex-1 truncate text-[var(--ink)]" title={folder || undefined}>{folder ? folder.split("/").join(" / ") : "Top level"}</span>
          <button type="button" className="link-act" onClick={() => onChoose(chosen)}>Choose folder</button>
        </div>
      )}
      {problem && <p role="alert" className="text-[12.5px] text-[var(--err)] [overflow-wrap:anywhere]">{problem}</p>}
      {plan && !best && boxes.length > 0 && <p role="alert" className="text-[12.5px] text-[var(--err)]">None of your Dropbox accounts has {formatBytes(plan.bytes)} free.</p>}
      <div className="mt-auto flex flex-col gap-2 pt-1">
        <AsyncButton className="w-full justify-center" onAction={copy} disabled={!chosen || !plan || already || checking}><Copy size={14} /> {already ? "Copying already" : "Copy to Dropbox"}</AsyncButton>
        {!isFile && <AsyncButton variant="secondary" className="w-full justify-center" onAction={inFiles} disabled={!ready || !boxes.length}><FolderOpen size={14} /> Open in Files</AsyncButton>}
      </div>
    </div>
  );
}
