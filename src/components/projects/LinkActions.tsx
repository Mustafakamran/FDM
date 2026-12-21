import { useEffect, useState } from "react";
import { ExternalLink, FolderOpen, Loader2, Play, Scale } from "lucide-react";
import { openWebLink } from "../../lib/tauri/commands";
import { learnName, linkContents, NotInAccounts, openLinkFolder, placeOfLink, reviewLinks, useLinkKinds, useLinkNames, type LinkKind } from "../../lib/projects/open-render";
import { canOpenInFdm } from "../../lib/projects/renders";
import { classifyLink, linkKey } from "../../lib/projects/links";
import { useLinkCopies } from "../../store/link-copy";
import type { NotionProject } from "../../lib/tauri/projects";
import { useProjects } from "../../store/projects";
import { useApp } from "../../store/app";
import type { Account } from "../../lib/tauri/commands";
import { ConfirmSizeDialog, type SizedFolder } from "./ConfirmSizeDialog";
import { useToasts } from "../../store/toast";
import { PlatformIcon, brandColor, platformOf } from "./LinkChip";

export const KIND_TEXT: Record<LinkKind, string> = { video: "Render", project: "Project files", music: "Songs", other: "Files", empty: "Nothing uploaded yet" };

const said = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Opens a link's folder in Files, wherever it is among the user's accounts. */
export function OpenFolder({ p, url, label = true }: { p: NotionProject; url: string; label?: boolean }) {
  const [busy, setBusy] = useState(false);
  const open = async (e: React.MouseEvent) => {
    e.stopPropagation();
    setBusy(true);
    try {
      await openLinkFolder(p, url);
    } catch (err) {
      // One Dropbox file that isn't theirs yet: offer to copy it.
      if (err instanceof NotInAccounts && classifyLink(url) === "dropbox") useLinkCopies.getState().setAsk({ url, name: err.folder });
      else useToasts.getState().push(said(err), "error", 6000, { title: "Couldn't open the folder" });
    } finally {
      setBusy(false);
    }
  };
  return (
    <button type="button" className={label ? "link-act" : "icon-btn -my-1.5 shrink-0"} aria-label="Open folder in FDM" data-tip={label ? undefined : "Open folder in FDM"} disabled={busy} onClick={(e) => void open(e)}>
      {busy ? <Loader2 size={13} className="animate-spin" /> : <FolderOpen size={13} />} {label && "Open folder"}
    </button>
  );
}

/** Counts a link's folder and posts its size and number of files on the card, to be confirmed before downloading. */
export function ConfirmSize({ p, url }: { p: NotionProject; url: string }) {
  const [busy, setBusy] = useState(false);
  const [ask, setAsk] = useState<{ account: Account; folder: SizedFolder } | null>(null);
  const open = async () => {
    setBusy(true);
    try {
      const at = await placeOfLink(p, url);
      const account = at && useApp.getState().accounts.find((a) => a.id === at.accountId);
      if (!at && classifyLink(url) === "dropbox") return useLinkCopies.getState().setAsk({ url, name: (await linkContents(url)).name });
      if (!at || !account) throw new Error("This folder isn't in any of your accounts yet, so FDM can't count it.");
      setAsk({ account, folder: { path: at.path, name: at.name, date: "" } });
    } catch (err) {
      useToasts.getState().push(said(err), "error", 6000, { title: "Couldn't count the folder" });
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <button type="button" className="link-act" disabled={busy} onClick={(e) => { e.stopPropagation(); void open(); }}>
        {busy ? <Loader2 size={13} className="animate-spin" /> : <Scale size={13} />} Confirm size
      </button>
      {ask && <ConfirmSizeDialog account={ask.account} folders={[ask.folder]} project={p} onClose={() => setAsk(null)} />}
    </>
  );
}

export function OpenInBrowser({ url }: { url: string }) {
  return (
    <button type="button" className="icon-btn -my-1.5 shrink-0" aria-label={`Open ${platformOf(url).label} link in browser`} data-tip="Open in browser" onClick={(e) => { e.stopPropagation(); void openWebLink(url); }}>
      <ExternalLink size={13} />
    </button>
  );
}

/**
 * A Dropbox or Drive link inside a comment or the card's text: the folder's name, and what FDM can do with it.
 * Only what the editor delivered is a render; the account manager's links are footage, even when full of videos.
 */
export function LinkCard({ p, url }: { p: NotionProject; url: string }) {
  const key = linkKey(url);
  const kind = useLinkKinds((s) => s.byLink[key]);
  const name = useLinkNames((s) => s.byLink[key]);
  const delivered = useProjects((s) => !!s.renders[p.id]?.some((r) => linkKey(r.url) === key));
  const given = useProjects((s) => !delivered && [...(s.sources[p.id] ?? []), ...p.rawLinks, ...p.briefLinks].some((u) => linkKey(u) === key));
  useEffect(() => {
    if (name || !canOpenInFdm(url)) return;
    let here = true;
    learnName(url, () => here);
    return () => { here = false; };
  }, [url, name]);
  const what = delivered && kind ? KIND_TEXT[kind] : "";
  const [busy, setBusy] = useState(false);
  const review = async () => {
    setBusy(true);
    try {
      await reviewLinks(p, [url]);
    } catch (err) {
      useToasts.getState().push(said(err), "error", 6000, { title: "Couldn't open the video" });
    } finally {
      setBusy(false);
    }
  };
  return (
    <span className="link-card">
      <span className="shrink-0" style={{ color: brandColor(url) }}><PlatformIcon url={url} size={14} /></span>
      <span className="min-w-0 flex-1 truncate text-[12.5px] text-[var(--ink)]" title={name ?? url}>{name || what || `${platformOf(url).label} link`}</span>
      {name && what && <span className="shrink-0 text-[11.5px] text-[var(--mut)]">{what}</span>}
      {canOpenInFdm(url) && !given && (!kind || kind === "video") && (
        <button type="button" className="link-act" disabled={busy} onClick={() => void review()}>
          {busy ? <Loader2 size={13} className="animate-spin" /> : <Play size={12} />} Review
        </button>
      )}
      {canOpenInFdm(url) && <OpenFolder p={p} url={url} />}
      <OpenInBrowser url={url} />
    </span>
  );
}
