import { useEffect, useState } from "react";
import { ChevronRight, ExternalLink, Loader2, Play, RotateCw } from "lucide-react";
import { openWebLink } from "../../lib/tauri/commands";
import { linkVideos, openLinkVideo } from "../../lib/projects/open-render";
import { canOpenInFdm, type RenderLink } from "../../lib/projects/renders";
import type { LinkFile, NotionProject } from "../../lib/tauri/projects";
import { formatBytes } from "../../lib/format";
import { PlatformIcon, brandColor, platformOf } from "./LinkChip";
import { ago } from "./model";

/** What the editor delivered: the newest link with its videos ready to review, older ones folded. */
export function Deliveries({ p, renders }: { p: NotionProject; renders: RenderLink[] }) {
  const [older, setOlder] = useState(false);
  if (!renders.length) return null;
  return (
    <div className="flex flex-col gap-1.5">
      <Delivery key={renders[0].url} p={p} r={renders[0]} />
      {renders.length > 1 && (
        <button type="button" aria-expanded={older} onClick={() => setOlder(!older)} className="flex items-center gap-1.5 self-start text-[11.5px] text-[var(--mut)] hover:text-[var(--ink)]">
          <ChevronRight size={12} className={`transition-transform duration-200 ${older ? "rotate-90" : ""}`} aria-hidden />
          Earlier versions <span className="tnum text-[var(--faint)]">{renders.length - 1}</span>
        </button>
      )}
      {older && <div className="fold-in flex flex-col gap-1.5">{renders.slice(1).map((r) => <Delivery key={r.url} p={p} r={r} />)}</div>}
    </div>
  );
}

function Delivery({ p, r }: { p: NotionProject; r: RenderLink }) {
  const here = canOpenInFdm(r.url);
  const [state, setState] = useState<{ files?: LinkFile[]; error?: string }>({});
  const [ask, setAsk] = useState(0);
  useEffect(() => {
    if (!here) return;
    let live = true;
    setState({});
    linkVideos(r.url, ask > 0).then((files) => live && setState({ files }), (e) => live && setState({ error: e instanceof Error ? e.message : String(e) }));
    return () => {
      live = false;
    };
  }, [r.url, here, ask]);
  const { files, error } = state;

  return (
    <div className="min-w-0 rounded-[var(--r-inner)] bg-[var(--well)] px-3 py-2.5">
      <div className="flex min-w-0 items-center gap-1.5 text-[12px] text-[var(--mut)]">
        <span className="shrink-0" style={{ color: brandColor(r.url) }}><PlatformIcon url={r.url} size={13} /></span>
        <span className="truncate">{[r.by || "Someone on the team", r.at ? ago(new Date(r.at).toISOString()) : ""].filter(Boolean).join(" · ")}</span>
        <button type="button" className="icon-btn -my-1.5 -mr-1.5 ml-auto shrink-0" aria-label={`Open ${platformOf(r.url).label} link in browser`} data-tip="Open in browser" onClick={() => void openWebLink(r.url)}>
          <ExternalLink size={13} />
        </button>
      </div>
      {r.note && <p className="mt-1 line-clamp-3 text-[12px] leading-snug text-[var(--ink-soft)]">{r.note}</p>}
      {!here ? (
        <p className="mt-1.5 text-[12px] text-[var(--faint)]">FDM can&apos;t play from {platformOf(r.url).label}. Open the link in your browser.</p>
      ) : error ? (
        <Again text={error} onAgain={() => setAsk((n) => n + 1)} />
      ) : !files ? (
        <p className="mt-1.5 flex items-center gap-1.5 text-[12px] text-[var(--faint)]"><Loader2 size={12} className="animate-spin" /> Looking for the video…</p>
      ) : files.length === 0 ? (
        <Again text="No video in this link yet. It may still be uploading." onAgain={() => setAsk((n) => n + 1)} />
      ) : (
        <ul className="-mx-1.5 mt-1.5 flex flex-col" aria-label="Videos in this link">
          {files.slice(0, 8).map((f) => (
            <li key={f.path}>
              <button type="button" className="delivery-file" onClick={() => openLinkVideo(p, r.url, files, f)} aria-label={`Review ${f.name}`}>
                <span className="delivery-play"><Play size={11} fill="currentColor" aria-hidden /></span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[12.5px] font-medium text-[var(--ink)]" title={f.path}>{f.name}</span>
                  <span className="tnum block truncate text-[11.5px] text-[var(--faint)]">{formatBytes(f.size)}{f.modified ? ` · ${ago(f.modified)}` : ""}</span>
                </span>
              </button>
            </li>
          ))}
          {files.length > 8 && <li className="px-1.5 pt-1 text-[11.5px] text-[var(--faint)]">and {files.length - 8} more. Open one to step through them all.</li>}
        </ul>
      )}
    </div>
  );
}

function Again({ text, onAgain }: { text: string; onAgain: () => void }) {
  return (
    <div className="mt-1.5 flex items-start justify-between gap-2 text-[12px] text-[var(--mut)]">
      <span className="min-w-0 [overflow-wrap:anywhere]">{text}</span>
      <button type="button" onClick={onAgain} className="flex shrink-0 items-center gap-1 text-[var(--ink)]"><RotateCw size={11} /> Check again</button>
    </div>
  );
}
