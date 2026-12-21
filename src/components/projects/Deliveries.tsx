import { useEffect, useState } from "react";
import { ChevronRight, Loader2, Play, RotateCw } from "lucide-react";
import { kindOfFiles, linkContents, openLinkVideo, videosOf } from "../../lib/projects/open-render";
import { canOpenInFdm, type RenderLink } from "../../lib/projects/renders";
import type { LinkContents, NotionProject } from "../../lib/tauri/projects";
import { formatBytes } from "../../lib/format";
import { KIND_TEXT, OpenFolder, OpenInBrowser } from "./LinkActions";
import { PlatformIcon, brandColor, platformOf } from "./LinkChip";
import { ago } from "./model";

/** More links than this on one card and the oldest aren't looked into. */
const MAX = 10;
type Found = { contents?: LinkContents; error?: string };

/** Looks inside every link (a few at once). A link not in the answer is still being read. */
function useContents(links: RenderLink[]): [Record<string, Found>, (url: string) => void] {
  const [found, setFound] = useState<Record<string, Found>>({});
  const urls = links.map((l) => l.url).join("\n");
  const [again, setAgain] = useState<{ url: string } | null>(null);
  useEffect(() => {
    let live = true;
    const todo = urls.split("\n").filter((u) => u && canOpenInFdm(u));
    const read = async (url: string, fresh = false) => {
      const got = await linkContents(url, fresh).then((contents) => ({ contents }), (e) => ({ error: e instanceof Error ? e.message : String(e) }));
      if (live) setFound((f) => ({ ...f, [url]: got }));
    };
    if (again) void read(again.url, true);
    else void Promise.all([0, 1, 2].map(async () => { for (let u = todo.shift(); u && live; u = todo.shift()) await read(u); }));
    return () => void (live = false);
  }, [urls, again]);
  return [found, (url) => { setFound(({ [url]: _, ...rest }) => rest); setAgain({ url }); }];
}

/**
 * What the editor delivered. Every link on the card is looked into: the newest one with a video is the
 * render to review, older ones are earlier versions, and the rest (project files, songs) are listed as that.
 */
export function Deliveries({ p, renders }: { p: NotionProject; renders: RenderLink[] }) {
  const links = renders.slice(0, MAX);
  const [found, retry] = useContents(links);
  const [older, setOlder] = useState(false);
  const kind = (r: RenderLink) => {
    if (!canOpenInFdm(r.url)) return "video"; // can't look inside: taken at its word
    const f = found[r.url];
    return !f ? "reading" : f.contents ? kindOfFiles(f.contents.files) : "error";
  };
  // In order: the first that is a render, or that might still turn out to be.
  const main = links.find((r) => ["video", "reading"].includes(kind(r))) ?? links.find((r) => kind(r) === "error");
  const earlier = links.filter((r) => r !== main && ["video", "reading", "error"].includes(kind(r)) && links.indexOf(r) > links.indexOf(main!));
  const others = links.filter((r) => r !== main && !earlier.includes(r));

  return (
    <div className="flex flex-col gap-1.5">
      {main ? <Delivery p={p} r={main} found={found[main.url]} onRetry={() => retry(main.url)} /> : <p className="text-[12.5px] text-[var(--mut)]">No video in the editor&apos;s links yet.</p>}
      {others.map((r) => {
        const k = kind(r);
        return (
          <div key={r.url} className="delivery-other">
            <span className="shrink-0" style={{ color: brandColor(r.url) }}><PlatformIcon url={r.url} size={13} /></span>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[12.5px] text-[var(--ink)]" title={found[r.url]?.contents?.name}>{k === "error" ? "Couldn't be opened" : found[r.url]?.contents?.name || KIND_TEXT[k as keyof typeof KIND_TEXT]}</span>
              <span className="block truncate text-[11.5px] text-[var(--faint)]">{k !== "error" && found[r.url]?.contents?.name ? `${KIND_TEXT[k as keyof typeof KIND_TEXT]} · ` : ""}{who(r)}</span>
            </span>
            {found[r.url]?.contents?.folder && <OpenFolder p={p} url={r.url} label={false} />}
            <OpenInBrowser url={r.url} />
          </div>
        );
      })}
      {earlier.length > 0 && (
        <button type="button" aria-expanded={older} onClick={() => setOlder(!older)} className="flex items-center gap-1.5 self-start py-0.5 text-[11.5px] text-[var(--mut)] hover:text-[var(--ink)]">
          <ChevronRight size={12} className={`transition-transform duration-200 ${older ? "rotate-90" : ""}`} aria-hidden />
          Earlier versions <span className="tnum text-[var(--faint)]">{earlier.length}</span>
        </button>
      )}
      {older && <div className="fold-in flex flex-col gap-1.5">{earlier.map((r) => <Delivery key={r.url} p={p} r={r} found={found[r.url]} onRetry={() => retry(r.url)} />)}</div>}
    </div>
  );
}

const who = (r: RenderLink) => [r.by || "Someone on the team", r.at ? ago(new Date(r.at).toISOString()) : ""].filter(Boolean).join(" · ");

function Delivery({ p, r, found, onRetry }: { p: NotionProject; r: RenderLink; found?: Found; onRetry: () => void }) {
  const files = found?.contents ? videosOf(found.contents) : null;
  return (
    <div className="min-w-0 rounded-[var(--r-inner)] bg-[var(--well)] px-3 py-2.5">
      <div className="flex min-w-0 items-center gap-1.5 text-[12px] text-[var(--mut)]">
        <span className="shrink-0" style={{ color: brandColor(r.url) }}><PlatformIcon url={r.url} size={13} /></span>
        <span className="min-w-0 flex-1 truncate">{who(r)}</span>
        <span className="-mr-1.5 flex shrink-0"><OpenInBrowser url={r.url} /></span>
      </div>
      {r.note && <p className="mt-1 line-clamp-3 text-[12px] leading-snug text-[var(--ink-soft)]">{r.note}</p>}
      {!canOpenInFdm(r.url) ? (
        <p className="mt-1.5 text-[12px] text-[var(--faint)]">FDM can&apos;t play from {platformOf(r.url).label}. Open the link in your browser.</p>
      ) : !found ? (
        <p className="mt-1.5 flex items-center gap-1.5 text-[12px] text-[var(--faint)]"><Loader2 size={12} className="animate-spin" /> Looking inside the link…</p>
      ) : !files ? (
        <div className="mt-1.5 flex items-start justify-between gap-2 text-[12px] text-[var(--mut)]">
          <span className="min-w-0 [overflow-wrap:anywhere]">{found.error}</span>
          <button type="button" onClick={onRetry} className="flex shrink-0 items-center gap-1 text-[var(--ink)]"><RotateCw size={11} /> Try again</button>
        </div>
      ) : (
        <>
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
          {found.contents?.folder && <div className="mt-1"><OpenFolder p={p} url={r.url} /></div>}
        </>
      )}
    </div>
  );
}
