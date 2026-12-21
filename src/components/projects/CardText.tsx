import { createContext, Fragment, useContext, useEffect, useState } from "react";
import { Download, Loader2, Paperclip } from "lucide-react";
import { notionImage, type NotionProject, type TextRun } from "../../lib/tauri/projects";
import { openNotionLink, openWebLink } from "../../lib/tauri/commands";
import { saveCardFile } from "../../lib/projects/card-file";
import { canOpenInFdm } from "../../lib/projects/renders";
import { linkify } from "../../lib/projects/mentions";
import { LinkCard } from "./LinkActions";

/** Opens a picture of the card large. */
export const ShowPicture = createContext<(url: string) => void>(() => {});

/** "November 25, 2026 4:37 PM"; a plain date has no time. */
export function longDate(iso: string): string {
  const day = /^\d{4}-\d{2}-\d{2}$/.test(iso);
  const d = day ? new Date(`${iso}T00:00:00`) : new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const date = d.toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" });
  return day ? date : `${date} ${d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })}`;
}

export const isHttp = (u: string | undefined): u is string => !!u && /^https?:\/\//i.test(u);

/** Text with Notion's styling. Links open in the browser; ones FDM can open follow as cards. */
export function Text({ p, runs: given }: { p: NotionProject; runs: TextRun[] | null }) {
  if (!given) return null;
  const runs = linkify(given);
  const links = [...new Set(runs.map((r) => r.href).filter((u): u is string => isHttp(u) && canOpenInFdm(u)))];
  // A link that's just its address, or alone on its line (its folder's name), says nothing its card doesn't.
  const alone = (i: number) => (i === 0 || /\n\s*$/.test(runs[i - 1].text)) && (i === runs.length - 1 || /^\s*\n/.test(runs[i + 1].text));
  const shown = runs.filter((r, i) => !(r.href && links.includes(r.href) && (/^https?:\/\//.test(r.text.trim()) || alone(i))));
  // Taking a link out can leave blank lines where it stood.
  while (shown[0] && !shown[0].text.trim()) shown.shift();
  while (shown.length && !shown[shown.length - 1].text.trim()) shown.pop();
  if (shown[0]) shown[0] = { ...shown[0], text: shown[0].text.trimStart() };
  if (shown.length) shown[shown.length - 1] = { ...shown[shown.length - 1], text: shown[shown.length - 1].text.trimEnd() };
  const words = shown.some((r) => r.text.trim());
  return (
    <>
      {words && (
        <span className="select-text whitespace-pre-wrap [overflow-wrap:anywhere]">
          {shown.map((r, i) => <Run key={i} r={r} />)}
        </span>
      )}
      {links.map((u) => <LinkCard key={u} p={p} url={u} />)}
    </>
  );
}

function Run({ r }: { r: TextRun }) {
  const cls = [r.bold && "font-semibold", r.italic && "italic", r.strike && "line-through", r.code && "rounded bg-[var(--well)] px-1 font-mono text-[0.9em]", r.mention && "text-[var(--mut)]"].filter(Boolean).join(" ");
  if (isHttp(r.href)) {
    const href = r.href;
    return (
      <a href={href} className={`ncard-link ${cls}`} title={href} onClick={(e) => { e.preventDefault(); void openNotionLink(href); }}>{r.text}</a>
    );
  }
  return cls ? <span className={cls}>{r.text}</span> : <Fragment>{r.text}</Fragment>;
}

export function fileName(url: string): string {
  try {
    return decodeURIComponent(new URL(url).pathname.split("/").pop() || url);
  } catch {
    return url;
  }
}

/** A file on the card: a click asks where to save it, then downloads it. */
export function FileButton({ p, url, name }: { p: NotionProject; url: string; name: string }) {
  const [busy, setBusy] = useState(false);
  return (
    <button
      type="button" className="link-act max-w-full self-start" disabled={busy} aria-label={`Download ${name}`} data-tip="Download"
      onClick={() => { setBusy(true); void saveCardFile(p.id, { name, url }).finally(() => setBusy(false)); }}
    >
      <Paperclip size={13} className="shrink-0" /> <span className="truncate">{name}</span>
      {busy ? <Loader2 size={13} className="shrink-0 animate-spin text-[var(--mut)]" /> : <Download size={13} className="shrink-0 text-[var(--mut)]" />}
    </button>
  );
}

/** A picture's address without its signature, which Notion renews each time the card is read. */
export const bare = (url: string) => url.split("?")[0];
const pictures = new Map<string, Promise<string>>();
/** A picture as a data URL, read once. */
export function picture(url: string): Promise<string> {
  const key = bare(url);
  const had = pictures.get(key);
  if (had) return had;
  const got = notionImage(url);
  pictures.set(key, got);
  if (pictures.size > 40) pictures.delete(pictures.keys().next().value!);
  got.catch(() => pictures.delete(key));
  return got;
}

export function Picture({ url, name }: { url: string; name: string }) {
  const show = useContext(ShowPicture);
  const [src, setSrc] = useState("");
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let live = true;
    picture(url).then((d) => live && setSrc(d), () => live && setFailed(true));
    return () => void (live = false);
    // A renewed address is the same picture.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bare(url)]);
  if (failed) return <button type="button" className="link-act self-start" onClick={() => void openWebLink(url)}><Paperclip size={13} /> <span className="truncate">{name || "Picture"}</span></button>;
  if (!src) return <span className="h-24 w-40 animate-pulse rounded-[var(--r-inner)] bg-[var(--well)]" aria-label="Loading picture" />;
  return (
    <button type="button" className="cursor-zoom-in self-start" aria-label={`View ${name || "picture"}`} onClick={() => show(url)}>
      <img src={src} alt={name} className="max-h-[260px] max-w-full rounded-[var(--r-inner)] object-contain" />
    </button>
  );
}
