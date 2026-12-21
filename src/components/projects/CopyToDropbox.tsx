import { useEffect, useMemo, useState } from "react";
import { Copy, ExternalLink, FolderOpen, X } from "lucide-react";
import { useApp } from "../../store/app";
import { useStorage } from "../../store/storage";
import { accountLabel, useAccountMeta } from "../../store/account-meta";
import { useToasts } from "../../store/toast";
import { followLinkCopies, useLinkCopies } from "../../store/link-copy";
import { dropboxLinkUrl, openWebLink, type Account } from "../../lib/tauri/commands";
import { linkCopyPlan, type LinkCopy } from "../../lib/tauri/projects";
import { forgetLink, isFileLink, lookInside } from "../../lib/projects/open-render";
import { formatBytes } from "../../lib/format";
import { AsyncButton } from "../ui/AsyncButton";
import { BusyLine } from "../ui/BusyLine";
import { Dialog } from "../ui/Dialog";
import { StatusPill } from "../ui/StatusPill";
import { ProviderIcon } from "../icons";

const said = (e: unknown) => (e instanceof Error ? e.message : String(e));
const openAt = (accountId: string, path: string) => useApp.getState().setView({ kind: "browse", accountId, section: "all", path });

/** App-wide: the question when a Dropbox link's folder isn't in FDM, and word of how each copy ended. */
export function CopyToDropboxHost() {
  const ask = useLinkCopies((s) => s.ask);
  useEffect(() => followLinkCopies(ended), []);
  return ask && <CopyToDropboxDialog key={ask.url} url={ask.url} name={ask.name} inside={!!ask.inside} onClose={() => useLinkCopies.getState().setAsk(null)} />;
}

function ended(c: LinkCopy) {
  const { push } = useToasts.getState();
  const { byId } = useAccountMeta.getState();
  const account = useApp.getState().accounts.find((a) => a.id === c.accountId);
  const where = account ? accountLabel(byId[account.id]?.label, account) : "Dropbox";
  // The link leads to this copy now.
  forgetLink(c.url);
  if (account) void useStorage.getState().fetch(account, true);
  if (c.state === "done") {
    const cut = c.path.lastIndexOf("/");
    push(
      <>
        Copied to {where}
        <button className="toast-action ml-2" onClick={() => openAt(c.accountId, c.files === 1 && /\.\w{2,5}$/.test(c.path) ? c.path.slice(0, Math.max(0, cut)) : c.path)}>Open</button>
      </>,
      "success", 12000, { title: c.name },
    );
  } else if (c.state === "failed") push(c.error ?? "It couldn't be copied.", "error", 15000, { title: `${c.name || "The folder"} wasn't fully copied` });
}

/** Pick one of the user's Dropbox accounts to copy the folder into, or only look inside it. */
function CopyToDropboxDialog({ url, name, inside, onClose }: { url: string; name: string; inside: boolean; onClose: () => void }) {
  const accounts = useApp((s) => s.accounts);
  const boxes = useMemo(() => accounts.filter((a) => a.provider === "dropbox" && !a.id.startsWith("dropboxlink_")), [accounts]);
  const storage = useStorage((s) => s.byAccount);
  const meta = useAccountMeta((s) => s.byId);
  const running = useLinkCopies((s) => s.running);
  const [plan, setPlan] = useState<{ files: number; bytes: number } | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [picked, setPicked] = useState<string | null>(null);

  useEffect(() => {
    for (const a of boxes) void useStorage.getState().fetch(a, true);
  }, [boxes]);
  useEffect(() => {
    let alive = true;
    linkCopyPlan(url).then((p) => alive && setPlan(p), (e) => alive && setProblem(said(e)));
    return () => { alive = false; };
  }, [url]);

  const room = (id: string) => (storage[id]?.total ? Math.max(0, storage[id].total - storage[id].used) : null);
  const fits = (id: string) => { const r = room(id); return !plan || r === null || r >= plan.bytes; };
  // The account with the most room, until another is picked.
  const best = [...boxes].filter((a) => fits(a.id)).sort((a, b) => (room(b.id) ?? 0) - (room(a.id) ?? 0))[0]?.id ?? null;
  const chosen = picked && fits(picked) ? picked : best;
  const already = !!chosen && running.some((c) => c.url === url && c.accountId === chosen);

  const copy = async () => {
    if (!chosen) return;
    try {
      await useLinkCopies.getState().start(url, chosen);
      onClose();
    } catch (e) {
      setProblem(said(e));
    }
  };
  const look = async () => {
    try {
      await lookInside(url, name);
      onClose();
    } catch (e) {
      setProblem(said(e));
    }
  };
  const browsable = !inside && !isFileLink(url);

  return (
    <Dialog
      onClose={onClose}
      width={520}
      icon={<ProviderIcon provider="dropbox" size={18} />}
      title={inside ? `Copy “${name}” to Dropbox` : `“${name}” isn't in your Dropbox`}
      subtitle={inside ? "Everything in the link goes into a folder of its own." : "It's only shared by a link. Copy it to one of your accounts to work with it in FDM."}
      footer={
        <>
          <button className="btn mr-auto" onClick={() => { void openWebLink(url); onClose(); }}><ExternalLink size={14} /> Browser</button>
          {browsable && <AsyncButton variant="secondary" onAction={look} disabled={!boxes.length}><FolderOpen size={14} /> Look inside</AsyncButton>}
          <AsyncButton onAction={copy} disabled={!chosen || !plan || already}><Copy size={14} /> {already ? "Copying already" : "Copy to Dropbox"}</AsyncButton>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <div className="tnum min-h-[20px] text-[13px] text-[var(--ink)]" role="status">
          {plan ? `${plan.files.toLocaleString()} file${plan.files === 1 ? "" : "s"} · ${formatBytes(plan.bytes)}` : problem ? null : <span className="inline-flex items-center gap-2 text-[var(--mut)]">Counting the files <BusyLine kind="size" /></span>}
        </div>
        <div role="radiogroup" aria-label="Dropbox account" className="flex max-h-[300px] flex-col gap-1.5 overflow-y-auto">
          {boxes.map((a) => {
            const label = accountLabel(meta[a.id]?.label, a);
            const left = room(a.id);
            const ok = fits(a.id);
            const s = storage[a.id];
            const on = chosen === a.id;
            return (
              <button
                key={a.id}
                type="button"
                role="radio"
                aria-checked={on}
                aria-label={label}
                disabled={!ok}
                onClick={() => setPicked(a.id)}
                className={`flex items-center gap-3 rounded-[var(--r-ctl)] px-3 py-2.5 text-left shadow-[inset_0_0_0_1px_var(--edge)] transition-colors disabled:opacity-55 ${on ? "bg-[var(--accw)] !shadow-[inset_0_0_0_1.5px_var(--acc)]" : "enabled:hover:bg-[var(--hover)]"}`}
              >
                <ProviderIcon provider="dropbox" size={16} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[13.5px] font-medium text-[var(--ink)]">{label}</span>
                  {meta[a.id]?.email && meta[a.id].email !== label && <span className="block truncate text-[12px] text-[var(--mut)]">{meta[a.id].email}</span>}
                </span>
                <span className="flex w-[150px] shrink-0 flex-col items-end gap-1.5">
                  <span className={`tnum text-[12.5px] ${ok ? "text-[var(--mut)]" : "text-[var(--err)]"}`}>{left === null ? "Space unknown" : ok ? `${formatBytes(left)} free` : `Only ${formatBytes(left)} free`}</span>
                  {!!s?.total && <span className="block h-[4px] w-full overflow-hidden rounded-full bg-[var(--well)]"><span className="block h-full rounded-full bg-[var(--acc)]" style={{ width: `${Math.min(100, (s.used / s.total) * 100)}%` }} /></span>}
                </span>
              </button>
            );
          })}
        </div>
        {problem && <p role="alert" className="text-[13px] text-[var(--err)]">{problem}</p>}
        {plan && !best && boxes.length > 0 && <p role="alert" className="text-[13px] text-[var(--err)]">None of your Dropbox accounts has {formatBytes(plan.bytes)} free.{browsable && " You can still look inside without copying."}</p>}
        <p className="text-[12.5px] text-[var(--mut)]">Dropbox copies the files itself where it can, so it mostly doesn&apos;t use your internet. Keep FDM open until it&apos;s done.{browsable && " Look inside opens the folder under Shared Links without copying it."}</p>
      </div>
    </Dialog>
  );
}

/** In a link's own folder in Files: what can be done with the whole link. */
export function LinkFolderActions({ account, name }: { account: Account; name: string }) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    setUrl(null);
    dropboxLinkUrl(account.id).then((u) => alive && setUrl(u ?? null), () => {});
    return () => { alive = false; };
  }, [account.id]);
  const copying = useLinkCopies((s) => !!url && s.running.some((c) => c.url === url));
  if (!url) return null;
  return (
    <>
      <button type="button" className="icon-btn shrink-0" aria-label="Open link in browser" data-tip="Open in browser" onClick={() => void openWebLink(url)}><ExternalLink size={15} /></button>
      <button type="button" className="btn primary" disabled={copying} data-tip={copying ? undefined : "Copy this link into one of your accounts"} onClick={() => useLinkCopies.getState().setAsk({ url, name, inside: true })}><Copy size={14} /> {copying ? "Copying…" : "Copy to Dropbox"}</button>
    </>
  );
}

/** One copy's progress, with the other work at the top of the window. */
export function CopyPill({ c }: { c: LinkCopy }) {
  const [open, setOpen] = useState(false);
  const account = useApp((s) => s.accounts.find((a) => a.id === c.accountId));
  const label = useAccountMeta((s) => s.byId[c.accountId]?.label);
  const where = account ? accountLabel(label, account) : "Dropbox";
  const counted = c.files > 0;
  const detail = counted ? `${c.doneFiles.toLocaleString()} of ${c.files.toLocaleString()} files · to ${where}` : `Getting ready · to ${where}`;
  return (
    <StatusPill
      className="is-stacked"
      icon={<Copy size={13} className="shrink-0 text-[var(--acc)]" aria-hidden />}
      title={c.name || "Copying to Dropbox"}
      detail={detail}
      fraction={counted ? (c.bytes ? c.doneBytes / c.bytes : c.doneFiles / c.files) : null}
      open={open}
      onToggle={() => setOpen((o) => !o)}
      label={`Copying ${c.name || "a folder"} to ${where}: ${detail}`}
      action={
        <button onClick={() => useLinkCopies.getState().stop(c.id)} data-tip="Stop copying" aria-label="Stop copying" className="grid h-6 w-6 place-items-center rounded-[var(--r-sm)] text-[var(--mut)] hover:bg-[var(--hover)] hover:text-[var(--ink)]"><X size={14} /></button>
      }
    >
      <dl className="sync-facts" aria-label="Copy details">
        {([
          ["To", `${where}${c.path ? ` / ${c.path}` : ""}`],
          ["Copied", `${formatBytes(c.doneBytes)} of ${formatBytes(c.bytes)}`],
          ...(c.now ? [["Now", c.now]] : []),
          ...(c.hereBytes ? [["Through this computer", `${formatBytes(c.hereBytes)}, for files Dropbox couldn't fetch itself`]] : []),
        ] as [string, string][]).map(([k, v]) => (
          <div key={k} className="contents"><dt>{k}</dt><dd>{v}</dd></div>
        ))}
      </dl>
    </StatusPill>
  );
}
