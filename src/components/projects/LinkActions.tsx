import { useState } from "react";
import { ExternalLink, FolderOpen, Loader2, Play } from "lucide-react";
import { openWebLink } from "../../lib/tauri/commands";
import { openLinkFolder, reviewLinks, useLinkKinds, type LinkKind } from "../../lib/projects/open-render";
import { canOpenInFdm } from "../../lib/projects/renders";
import { linkKey } from "../../lib/projects/links";
import type { NotionProject } from "../../lib/tauri/projects";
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
      useToasts.getState().push(said(err), "error", 6000, { title: "Couldn't open the folder" });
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

export function OpenInBrowser({ url }: { url: string }) {
  return (
    <button type="button" className="icon-btn -my-1.5 shrink-0" aria-label={`Open ${platformOf(url).label} link in browser`} data-tip="Open in browser" onClick={(e) => { e.stopPropagation(); void openWebLink(url); }}>
      <ExternalLink size={13} />
    </button>
  );
}

/** A Dropbox or Drive link inside a comment or the card's text: what it holds, and what FDM can do with it. */
export function LinkCard({ p, url }: { p: NotionProject; url: string }) {
  const kind = useLinkKinds((s) => s.byLink[linkKey(url)]);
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
      <span className="min-w-0 flex-1 truncate text-[12.5px] text-[var(--ink)]" title={url}>{kind ? KIND_TEXT[kind] : `${platformOf(url).label} link`}</span>
      {canOpenInFdm(url) && (!kind || kind === "video") && (
        <button type="button" className="link-act" disabled={busy} onClick={() => void review()}>
          {busy ? <Loader2 size={13} className="animate-spin" /> : <Play size={12} />} Review
        </button>
      )}
      {canOpenInFdm(url) && <OpenFolder p={p} url={url} />}
      <OpenInBrowser url={url} />
    </span>
  );
}
