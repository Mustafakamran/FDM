import { createContext, Fragment, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { ChevronsUpDown, AtSign, Briefcase, CalendarDays, CheckSquare, ChevronRight, CircleDashed, Clock, Hash, Link as LinkIcon, List, Loader2, Paperclip, RotateCw, Sigma, Tag, TextQuote, Users, type LucideIcon } from "lucide-react";
import { notionCard, notionImage, type CardBlock, type CardComment, type CardProp, type NotionCard, type NotionProject, type TextRun } from "../../lib/tauri/projects";
import { openNotionLink, openWebLink } from "../../lib/tauri/commands";
import { canOpenInFdm } from "../../lib/projects/renders";
import { useProjects } from "../../store/projects";
import { COLORS, StatusSelect } from "../NotionStatus";
import { Avatar, People } from "../ui/Avatar";
import { CopyButton } from "../ui/CopyText";
import { Deliveries } from "./Deliveries";
import { CommentBox } from "./CommentBox";
import { ImageLightbox } from "../ui/ImageLightbox";
import { LinkCard } from "./LinkActions";
import { changeStatus } from "./moveCard";
import { ago, hasDeliveries, type Row } from "./model";

const FRESH_MS = 30_000;
const cards = new Map<string, { at: number; edited: string; card: NotionCard }>();

/** A card in full. What was read before shows at once while Notion is asked again. */
function useCard(p: NotionProject) {
  const [card, setCard] = useState<NotionCard | null>(() => cards.get(p.id)?.card ?? null);
  const [error, setError] = useState<string | null>(null);
  const [ask, setAsk] = useState(0);
  const edited = p.lastEdited ?? "";
  useEffect(() => {
    const had = cards.get(p.id);
    if (had && ask === 0 && had.edited === edited && Date.now() - had.at < FRESH_MS) return;
    let live = true;
    setError(null);
    notionCard(p.id).then(
      (c) => {
        cards.set(p.id, { at: Date.now(), edited, card: c });
        if (cards.size > 60) cards.delete(cards.keys().next().value!);
        if (live) setCard(c);
      },
      (e) => live && setError(e instanceof Error ? e.message : String(e)),
    );
    return () => void (live = false);
  }, [p.id, edited, ask]);
  /** A comment just posted: on the card at once. */
  const add = (c: CardComment) =>
    setCard((old) => {
      if (!old) return old;
      const card = { ...old, comments: [...old.comments, c] };
      cards.set(p.id, { at: Date.now(), edited, card });
      return card;
    });
  return { card, error, retry: () => setAsk((n) => n + 1), add };
}

/** Notion doesn't say in which order a card shows its properties: the ones a project is run by, then the rest. */
const FIRST = ["Clients", "Data checked", "tag", "Date", "Due", "assignee", "Priority", "Completion Date", "Reviewer Feedback", "progress", "AM/Review", "Account Manager", "Hard Drive", "start date", "approved date", "Length", "Size in Gbs", "Reference", "Brief", "Raw Data"].map((s) => s.toLowerCase());
const rank = (c: CardProp) => {
  const i = FIRST.indexOf(c.name.toLowerCase());
  return i === -1 ? FIRST.length : i;
};
const isEmpty = (c: CardProp) => c.value === null || c.value === undefined;

const ICON: Record<string, LucideIcon> = {
  select: List, multi_select: Tag, status: CircleDashed, date: CalendarDays, people: Users, number: Hash, checkbox: CheckSquare, rich_text: TextQuote,
  relation: Briefcase, formula: Sigma, rollup: Sigma, url: LinkIcon, email: AtSign, files: Paperclip, created_time: Clock, last_edited_time: Clock, created_by: Users, last_edited_by: Users,
};

/** A project as its Notion card: every property, the page's text and the whole conversation, with renders ready to review. */
export function NotionPanel({ row, header }: { row: Row; header: React.ReactNode }) {
  const { p } = row;
  const { card, error, retry, add } = useCard(p);
  // Every picture on the card, in reading order: one opens large, the others are a step away.
  const shots = useMemo(() => [
    ...(card?.blocks ?? []).filter((b) => b.kind === "image" && b.url).map((b) => ({ url: b.url!, name: b.text?.map((r) => r.text).join("") || fileName(b.url!) })),
    ...(card?.comments ?? []).flatMap((c) => c.files.filter((f) => f.image)),
  ], [card]);
  const [shown, setShown] = useState<string | null>(null);
  const show = useCallback((url: string) => setShown(bare(url)), []);
  const at = shown === null ? -1 : shots.findIndex((s) => bare(s.url) === shown);
  const renders = useProjects((s) => s.renders[p.id]);
  const [empties, setEmpties] = useState(false);
  const props = useMemo(() => [...(card?.props ?? [])].filter((c) => !(isEmpty(c) && ["button", "place"].includes(c.kind))).sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name)), [card]);
  const filled = props.filter((c) => !isEmpty(c));
  const blank = props.filter(isEmpty);

  return (
    <ShowPicture.Provider value={show}>
    <aside className="flex flex-col gap-6 px-7 pb-20 pt-[14px]" aria-label="Project details">
      {header}
      <div>
        <h3 data-copy={p.name} className="text-[25px] font-bold leading-tight tracking-[-0.02em] text-[var(--ink)]">
          <span className="select-text">{p.name}</span>
          <CopyButton text={p.name} label="Copy project name" className="ml-1.5 align-[-1px]" />
        </h3>
      </div>

      {hasDeliveries(row.stage) && !!renders?.length && (
        <Part title="Renders from the editor"><Deliveries key={p.id} p={p} renders={renders} /></Part>
      )}

      {error && (
        <div className="flex items-center justify-between gap-3 rounded-[var(--r-inner)] bg-[var(--well)] px-3 py-2 text-[12.5px] text-[var(--mut)]">
          <span className="min-w-0">Couldn&apos;t read this card: {error}</span>
          <button type="button" className="flex shrink-0 items-center gap-1 text-[var(--ink)]" onClick={retry}><RotateCw size={12} /> Try again</button>
        </div>
      )}
      {!card && !error && <p className="flex items-center gap-2 text-[13px] text-[var(--mut)]"><Loader2 size={14} className="animate-spin" /> Reading the card from Notion…</p>}

      {card && (
        <>
          <Part title="Properties">
            <dl className="ncard-props">
              {filled.map((c) => <Prop key={c.name} c={c} p={p} />)}
              {empties && blank.map((c) => <Prop key={c.name} c={c} p={p} />)}
            </dl>
            {blank.length > 0 && <Fold open={empties} onToggle={() => setEmpties(!empties)}>{empties ? "Hide" : "Show"} {blank.length} empty {blank.length === 1 ? "property" : "properties"}</Fold>}
          </Part>
          {card.blocks.some((b) => b.text || b.url) && <Part title="Page"><Blocks p={p} blocks={card.blocks} /></Part>}
          <Part title={`Comments${card.comments.length ? ` · ${card.comments.length}` : ""}`}><Comments key={p.id} p={p} list={card.comments} /><CommentBox key={`box-${p.id}`} p={p} onPosted={add} /></Part>
        </>
      )}
    </aside>
    {at >= 0 && (
      <ImageLightbox
        name={shots[at].name}
        load={() => picture(shots[at].url)}
        id={shown!}
        place={shots.length > 1 ? `${at + 1} of ${shots.length}` : ""}
        onStep={shots.length > 1 ? (by) => setShown(bare(shots[(at + by + shots.length) % shots.length].url)) : undefined}
        onBrowser={() => void openWebLink(shots[at].url)}
        onClose={() => setShown(null)}
      />
    )}
    </ShowPicture.Provider>
  );
}

const ShowPicture = createContext<(url: string) => void>(() => {});

function Part({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="flex min-w-0 flex-col gap-2.5">
      <h4 className="text-[12.5px] font-medium text-[var(--mut)]">{title}</h4>
      {children}
    </section>
  );
}

function Fold({ open, onToggle, children }: { open: boolean; onToggle: () => void; children: React.ReactNode }) {
  return (
    <button type="button" aria-expanded={open} onClick={onToggle} className="flex items-center gap-1.5 self-start py-0.5 text-[12.5px] text-[var(--mut)] hover:text-[var(--ink)]">
      <ChevronRight size={13} className={`transition-transform duration-200 ${open ? "rotate-90" : ""}`} aria-hidden /> {children}
    </button>
  );
}

function Prop({ c, p }: { c: CardProp; p: NotionProject }) {
  const Icon = ICON[c.kind] ?? List;
  return (
    <>
      <dt title={c.name}><Icon size={14} className="shrink-0" aria-hidden /> <span className="truncate">{c.name}</span></dt>
      <dd>{c.name.toLowerCase() === "progress" ? <Progress p={p} /> : isEmpty(c) ? <span className="text-[var(--faint)]">Empty</span> : <Value c={c} p={p} />}</dd>
    </>
  );
}

function Progress({ p }: { p: NotionProject }) {
  const [busy, setBusy] = useState(false);
  return <StatusSelect label="Change status" align="left" value={p.progress} busy={busy} onChange={(to) => { setBusy(true); void changeStatus(p, to).finally(() => setBusy(false)); }} />;
}

const plainText = (v: unknown): string => (Array.isArray(v) ? v.map(plainText).join(", ") : v && typeof v === "object" ? String((v as { name?: string }).name ?? "") : String(v));

function Value({ c, p }: { c: CardProp; p: NotionProject }) {
  const v = c.value;
  if (c.kind === "rich_text") return <LongText p={p} runs={v as TextRun[]} />;
  if (typeof v === "boolean") return <span className={`filter-box ${v ? "is-on" : ""}`} role="img" aria-label={v ? "Yes" : "No"}>{v && <CheckMark />}</span>;
  if (v && typeof v === "object" && "start" in v) {
    const d = v as { start: string; end: string | null };
    return <span>{longDate(d.start)}{d.end ? ` to ${longDate(d.end)}` : ""}</span>;
  }
  if (Array.isArray(v) && v.every((o) => o && typeof o === "object" && "color" in o)) {
    return (
      <span className="flex flex-wrap gap-1.5">
        {(v as { name: string; color: string }[]).map((o) => (
          <span key={o.name} className="ncard-tag" style={{ background: `color-mix(in srgb, ${COLORS[o.color] ?? COLORS.default} 20%, transparent)` }}>{o.name.trim()}</span>
        ))}
      </span>
    );
  }
  if (c.kind === "people" && Array.isArray(v)) return <People names={v.map(plainText)} wrap />;
  if (c.kind === "url" && typeof v === "string") return <Text p={p} runs={[{ text: v, href: v }]} />;
  return <span className="[overflow-wrap:anywhere]">{plainText(v)}</span>;
}

const CheckMark = () => <svg width="10" height="10" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="3" aria-hidden><path d="M3 8.5l3.2 3L13 5" /></svg>;

/** "November 25, 2026 4:37 PM"; a plain date has no time. */
function longDate(iso: string): string {
  const day = /^\d{4}-\d{2}-\d{2}$/.test(iso);
  const d = day ? new Date(`${iso}T00:00:00`) : new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const date = d.toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" });
  return day ? date : `${date} ${d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })}`;
}

const isHttp = (u: string | undefined): u is string => !!u && /^https?:\/\//i.test(u);

/** Text with Notion's styling. Links open in the browser; ones FDM can open follow as cards. */
function Text({ p, runs }: { p: NotionProject; runs: TextRun[] | null }) {
  if (!runs) return null;
  const links = [...new Set(runs.map((r) => r.href).filter((u): u is string => isHttp(u) && canOpenInFdm(u)))];
  // A run that is just such a link's address says nothing its card doesn't.
  const shown = runs.filter((r) => !(r.href && links.includes(r.href) && /^https?:\/\//.test(r.text.trim())));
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

const LONG = 700;
/** A brief can run for pages: the start, with the rest a click away. */
function LongText({ p, runs }: { p: NotionProject; runs: TextRun[] }) {
  const text = runs.map((r) => r.text).join("");
  const long = text.length > LONG || text.split("\n").length > 14;
  const [all, setAll] = useState(false);
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <div className={`flex min-w-0 flex-col gap-1.5 leading-[1.55] ${long && !all ? "ncard-clip" : ""}`}><Text p={p} runs={runs} /></div>
      {long && <button type="button" className="self-start text-[12.5px] font-medium text-[var(--mut)] hover:text-[var(--ink)]" aria-expanded={all} onClick={() => setAll(!all)}>{all ? "Show less" : "Show all"}</button>}
    </div>
  );
}

function Blocks({ p, blocks }: { p: NotionProject; blocks: CardBlock[] }) {
  let n = 0;
  return (
    <div className="flex min-w-0 flex-col gap-1.5 text-[13.5px] leading-[1.55] text-[var(--ink)]">
      {blocks.map((b, i) => {
        n = b.kind === "numbered_list_item" ? n + 1 : 0;
        const pad = { paddingLeft: b.depth * 20 };
        if (b.kind === "divider") return <hr key={i} className="my-1 border-[var(--line)]" />;
        if (b.kind === "image" && b.url) return <Picture key={i} url={b.url} name="Picture on the card" />;
        if (b.url) return <div key={i} style={pad}><Text p={p} runs={[{ text: b.text?.map((r) => r.text).join("") || fileName(b.url), href: b.url }]} /></div>;
        if (!b.text) return null;
        const mark = b.kind === "bulleted_list_item" || b.kind === "toggle" ? "•" : b.kind === "numbered_list_item" ? `${n}.` : null;
        const look = b.kind.startsWith("heading") ? "mt-2 text-[16px] font-semibold" : b.kind === "callout" || b.kind === "quote" || b.kind === "code" ? "rounded-[var(--r-inner)] bg-[var(--well)] px-3 py-2" : "";
        return (
          <div key={i} style={pad} className={`flex min-w-0 gap-2 ${look}`}>
            {mark && <span className="shrink-0 text-[var(--mut)]" aria-hidden>{mark}</span>}
            {b.kind === "to_do" && <span className={`filter-box mt-[3px] ${b.checked ? "is-on" : ""}`} role="img" aria-label={b.checked ? "Done" : "Not done"}>{b.checked && <CheckMark />}</span>}
            <div className="flex min-w-0 flex-col gap-1.5"><Text p={p} runs={b.text} /></div>
          </div>
        );
      })}
    </div>
  );
}

function fileName(url: string): string {
  try {
    return decodeURIComponent(new URL(url).pathname.split("/").pop() || url);
  } catch {
    return url;
  }
}

/** Longer than this, only the newest two comments show until the rest are opened (as Notion does). */
const FOLD_OVER = 3;
const LAST = 2;
function Comments({ p, list }: { p: NotionProject; list: CardComment[] }) {
  const [all, setAll] = useState(false);
  if (!list.length) return <p className="text-[12.5px] text-[var(--faint)]">No comments yet</p>;
  const older = list.length > FOLD_OVER ? list.slice(0, -LAST) : [];
  const hidden = all ? 0 : older.length;
  // Whoever wrote the folded ones, the latest first, each once.
  const faces = [...new Set(older.map((c) => c.author || "?").reverse())].slice(0, 4).reverse();
  return (
    <div className="flex min-w-0 flex-col gap-4">
      {older.length > 0 && (
        <button type="button" className="comments-more" aria-expanded={all} aria-label={all ? "Show fewer comments" : `Show ${older.length} more comments`} onClick={() => setAll(!all)}>
          <span className="avatars">{faces.map((f) => <Avatar key={f} name={f} size={22} />)}</span>
          {all ? "Show fewer" : `${older.length} more`}
          <ChevronsUpDown size={13} className="shrink-0 text-[var(--faint)]" aria-hidden />
        </button>
      )}
      {list.slice(hidden).map((c) => (
        <article key={c.id} className="flex min-w-0 gap-2.5">
          <Avatar name={c.author || "?"} size={28} />
          <div className="flex min-w-0 flex-1 flex-col gap-1.5 text-[13.5px] leading-[1.5] text-[var(--ink)]">
            <div className="flex min-w-0 items-baseline gap-2">
              <span className="truncate text-[13px] font-semibold">{c.author || "Someone"}</span>
              <time className="shrink-0 text-[11.5px] text-[var(--faint)]" dateTime={c.at} title={longDate(c.at)}>{ago(c.at)}</time>
            </div>
            <Text p={p} runs={c.text} />
            {c.files.map((f, i) => f.image ? <Picture key={i} url={f.url} name={f.name} /> : (
              <button key={i} type="button" className="link-act self-start" onClick={() => void openWebLink(f.url)}><Paperclip size={13} /> <span className="truncate">{f.name || "Attachment"}</span></button>
            ))}
          </div>
        </article>
      ))}
    </div>
  );
}

/** A picture's address without its signature, which Notion renews each time the card is read. */
const bare = (url: string) => url.split("?")[0];
const pictures = new Map<string, Promise<string>>();
/** A picture as a data URL, read once. */
function picture(url: string): Promise<string> {
  const key = bare(url);
  const had = pictures.get(key);
  if (had) return had;
  const got = notionImage(url);
  pictures.set(key, got);
  if (pictures.size > 40) pictures.delete(pictures.keys().next().value!);
  got.catch(() => pictures.delete(key));
  return got;
}

function Picture({ url, name }: { url: string; name: string }) {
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
