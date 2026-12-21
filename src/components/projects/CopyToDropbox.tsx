import { useEffect, useState } from "react";
import { Copy, ExternalLink, X } from "lucide-react";
import { useApp } from "../../store/app";
import { useStorage } from "../../store/storage";
import { accountLabel, useAccountMeta } from "../../store/account-meta";
import { useToasts } from "../../store/toast";
import { followLinkCopies, useLinkCopies } from "../../store/link-copy";
import { dropboxLinkUrl, openWebLink, type Account } from "../../lib/tauri/commands";
import type { LinkCopy } from "../../lib/tauri/projects";
import { forgetLink } from "../../lib/projects/open-render";
import { formatBytes } from "../../lib/format";
import { StatusPill } from "../ui/StatusPill";
import { LinkBrowser } from "./LinkBrowser";

const openAt = (accountId: string, path: string) => useApp.getState().setView({ kind: "browse", accountId, section: "all", path });

/** App-wide: the link browser, and word of how each copy ended. */
export function LinkBrowserHost() {
  const open = useLinkCopies((s) => s.open);
  useEffect(() => followLinkCopies(ended), []);
  return open && <LinkBrowser key={open.url} link={open} onClose={() => useLinkCopies.getState().show(null)} />;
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
      <button type="button" className="btn primary" disabled={copying} data-tip={copying ? undefined : "Copy this link into one of your accounts"} onClick={() => useLinkCopies.getState().show({ url, name })}><Copy size={14} /> {copying ? "Copying…" : "Copy to Dropbox"}</button>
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
