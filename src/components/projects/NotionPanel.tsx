import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { AtSign, Briefcase, CalendarDays, CheckSquare, ChevronRight, CircleDashed, Clock, Hash, Link as LinkIcon, List, Loader2, Paperclip, RotateCw, Sigma, Tag, TextQuote, Users, type LucideIcon } from "lucide-react";
import { notionCard, type CardBlock, type CardComment, type CardProp, type NotionCard, type NotionProject, type TextRun } from "../../lib/tauri/projects";
import { openWebLink } from "../../lib/tauri/commands";
import { useProjects } from "../../store/projects";
import { COLORS, StatusSelect } from "../NotionStatus";
import { People } from "../ui/Avatar";
import { CopyButton } from "../ui/CopyText";
import { Deliveries } from "./Deliveries";
import { bare, fileName, longDate, picture, Picture, ShowPicture, Text } from "./CardText";
import { Comments, Discussion, threadsOf, type CommentChanges } from "./Comments";
import { ImageLightbox } from "../ui/ImageLightbox";
import { changeStatus } from "./moveCard";
import { hasDeliveries, type Row } from "./model";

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
  /** What was just done to a comment: on the card at once. */
  const comments = (next: (list: CardComment[]) => CardComment[]) =>
    setCard((old) => {
      if (!old) return old;
      const card = { ...old, comments: next(old.comments) };
      cards.set(p.id, { at: Date.now(), edited, card });
      return card;
    });
  const changes: CommentChanges = {
    add: (c) => comments((l) => [...l, c]),
    change: (c) => comments((l) => l.map((x) => (x.id === c.id ? { ...x, text: c.text } : x))),
    remove: (id) => comments((l) => l.filter((x) => x.id !== id)),
  };
  return { card, error, retry: () => setAsk((n) => n + 1), changes };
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
  const { card, error, retry, changes } = useCard(p);
  // A discussion opened on its own, in place of the card; closing it goes back to where the card was.
  const [talk, setTalk] = useState<string | null>(null);
  const thread = talk && card ? threadsOf(card.comments).find((t) => t.id === talk) : undefined;
  const here = useRef<HTMLElement>(null);
  const was = useRef(0);
  const scroller = () => here.current?.closest<HTMLElement>(".side-panel");
  const openTalk = (id: string) => {
    was.current = scroller()?.scrollTop ?? 0;
    setTalk(id);
  };
  const talking = !!thread;
  const first = useRef(true);
  useLayoutEffect(() => {
    if (!first.current) scroller()?.scrollTo({ top: talking ? 0 : was.current });
    first.current = false;
  }, [talking]);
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
    <aside ref={here} className="flex flex-col gap-6 px-7 pb-20 pt-[14px]" aria-label="Project details">
      {header}
      {thread ? <Discussion key={thread.id} p={p} t={thread} changes={changes} onClose={() => setTalk(null)} /> : <>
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
          <Part title={`Comments${card.comments.length ? ` · ${card.comments.length}` : ""}`}><Comments key={p.id} p={p} list={card.comments} changes={changes} onOpen={openTalk} /></Part>
        </>
      )}
      </>}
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
