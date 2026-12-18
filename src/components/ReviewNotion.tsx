import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArrowRight, ChevronDown, FileText, Loader2, Plus, RefreshCw, Search, X } from "lucide-react";
import { coupleWords, matchProjects, waitingForReview } from "../lib/projects/review-match";
import { notionFindCoupleCards } from "../lib/tauri/projects";
import { reviewFileLink } from "../lib/review-link";
import { loadRaw, saveRaw } from "../lib/persisted";
import { useHome } from "../store/home";
import { notionReviewCard, notionSendReview, type CommentPart, type NotionProject, type Person, type ReviewCard } from "../lib/tauri/projects";
import { openNotionLink } from "../lib/tauri/commands";
import type { PdfNote } from "../lib/review-pdf";
import type { ReviewTarget } from "../store/app";
import { useProjects } from "../store/projects";
import { fileKey, useReview, type LinkedProject } from "../store/review";
import { notionReady, useSettings } from "../store/settings";
import { useToasts } from "../store/toast";
import { NotionIcon } from "./icons";
import { StatusPill, StatusSelect, useStatuses } from "./NotionStatus";
import { Dialog } from "./ui/Dialog";
import { LogoMark } from "./ui/Logo";
import { PlainPopover } from "./ui/PlainPopover";

export interface ReviewPdfFile {
  base64: string;
  name: string;
  notes: PdfNote[];
}
type Kind = "revisions" | "approved";
const TARGET: Record<Kind, string> = { revisions: "In Revision", approved: "approved" };

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
const when = (t: number) => new Date(t).toLocaleString(undefined, { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
const showProgress = (id: string, progress: string) => useProjects.setState((s) => ({ projects: s.projects.map((p) => (p.id === id ? { ...p, progress } : p)) }));

/** A card read fresh from Notion (its people and status), until another one is linked. */
function useCard(id: string | undefined) {
  const [card, setCard] = useState<ReviewCard | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [checkedAt, setCheckedAt] = useState(0);
  const want = useRef(id);
  want.current = id;
  const load = useCallback(async () => {
    if (!id) return;
    setLoading(true);
    try {
      const c = await notionReviewCard(id);
      if (want.current !== id) return;
      useStatuses.getState().remember(c.statuses ?? []);
      showProgress(id, c.progress);
      setCard(c);
      setError("");
      setCheckedAt(Date.now());
    } catch (e) {
      if (want.current === id) setError(message(e));
    } finally {
      if (want.current === id) setLoading(false);
    }
  }, [id]);
  useEffect(() => {
    setCard(null);
    setError("");
    void load();
  }, [load]);
  // Someone may move the card in Notion while you watch: look again every minute while FDM is in front.
  useEffect(() => {
    if (!id) return;
    const t = window.setInterval(() => document.visibilityState === "visible" && void load(), 60_000);
    const onFocus = () => void load();
    window.addEventListener("focus", onFocus);
    return () => {
      window.clearInterval(t);
      window.removeEventListener("focus", onFocus);
    };
  }, [id, load]);
  return { card, error, loading, checkedAt, load, setProgress: (progress: string) => setCard((c) => (c ? { ...c, progress } : c)) };
}

/** "just now", "3 min ago": when the card was last read. Re-renders itself each half minute. */
function Ago({ at }: { at: number }) {
  const [, tick] = useState(0);
  useEffect(() => {
    const t = window.setInterval(() => tick((n) => n + 1), 30_000);
    return () => window.clearInterval(t);
  }, []);
  const min = Math.floor((Date.now() - at) / 60_000);
  return <>{min < 1 ? "just now" : min < 60 ? `${min} min ago` : `${Math.floor(min / 60)} h ago`}</>;
}

/**
 * Cards for this file read live from Notion by the couple's names, any status: the regular sync
 * leaves out delivered and finished projects, but a render is often of one of those.
 */
function useLiveMatches(fileName: string, enabled: boolean) {
  const [found, setFound] = useState<NotionProject[]>([]);
  useEffect(() => {
    const words = coupleWords(fileName);
    const db = useSettings.getState().notionDbId;
    if (!enabled || !words.length || !db) return;
    let alive = true;
    notionFindCoupleCards(db, words).then((list) => alive && setFound(Array.isArray(list) ? list : []), () => {});
    return () => {
      alive = false;
    };
  }, [fileName, enabled]);
  return found;
}

const unique = (lists: NotionProject[][]) => {
  const seen = new Set<string>();
  return lists.flat().filter((p) => !seen.has(p.id) && !!seen.add(p.id));
};
const OPEN_KEY = "review_notion_open";

/** In the Review panel: the Notion card this video belongs to, its status, and sending the review there. */
export function ReviewNotion({ accountId, target, notes, makePdf }: { accountId: string; target: ReviewTarget; notes: number; makePdf: () => Promise<ReviewPdfFile> }) {
  const ready = useSettings(notionReady);
  const review = useReview((s) => s.byFile[fileKey(accountId, target.path)]);
  const patchFile = useReview((s) => s.patchFile);
  const projects = useProjects((s) => s.projects);
  const toast = useToasts((s) => s.push);
  const [picking, setPicking] = useState(false);
  const [sending, setSending] = useState<Kind | null>(null);
  const [moving, setMoving] = useState(false);
  const linked = review?.project;
  const { card, error, loading, checkedAt, load, setProgress } = useCard(ready ? linked?.id : undefined);
  const [open, setOpenRaw] = useState(() => loadRaw(OPEN_KEY, "1") === "1");
  const setOpen = (o: boolean) => {
    saveRaw(OPEN_KEY, o ? "1" : "0");
    setOpenRaw(o);
  };
  const live = useLiveMatches(target.name, ready && !linked);

  // The cards may not have been read yet this session (Projects never opened).
  useEffect(() => {
    const p = useProjects.getState();
    if (ready && !p.projectsLoaded && !p.loading) void p.sync();
  }, [ready]);
  const matches = useMemo(
    () => (linked ? [] : unique([matchProjects(target.path, projects).map((m) => m.project), live])),
    [linked, target.path, projects, live],
  );

  if (!ready) return null;
  const progress = card?.progress ?? projects.find((p) => p.id === linked?.id)?.progress ?? "";

  const changeStatus = async (to: string) => {
    if (!linked || !card) return;
    setMoving(true);
    try {
      const r = await notionSendReview(linked.id, null, card.progress, to);
      if (r.progressError) throw new Error(r.progressError);
      setProgress(to);
      showProgress(linked.id, to);
      toast(`${linked.name} is now ${to.trim()}`, "success");
    } catch (e) {
      toast(`Couldn't change the status: ${message(e)}`, "error");
      void load();
    } finally {
      setMoving(false);
    }
  };

  return (
    <div className="px-4 pb-3">
      {linked ? (
        <div className={`notion-card group/card rounded-[var(--r-inner)] bg-[var(--well)] p-3 ${loading ? "is-reading" : ""}`}>
          <div className="flex items-start gap-2.5">
            <NotionIcon size={16} className="mt-[2px] shrink-0 text-[var(--mut)]" />
            <button onClick={() => void openNotionLink(linked.url)} className="min-w-0 flex-1 text-left" data-tip="Open in Notion">
              <span className={`${open ? "line-clamp-2" : "truncate"} block text-[13.5px] font-semibold leading-snug text-[var(--ink)]`}>{linked.name}</span>
              {open && <span className="block truncate text-[12px] text-[var(--mut)]">{linked.client || "No client"}</span>}
            </button>
            {!open && progress && <StatusPill name={progress} />}
            <button className="icon-btn -mt-1 shrink-0" onClick={() => setOpen(!open)} aria-expanded={open} aria-label={open ? "Collapse" : "Expand"} data-tip={open ? "Collapse" : "Expand"}>
              <ChevronDown size={14} className={`transition-transform duration-200 ${open ? "" : "-rotate-90"}`} />
            </button>
            {open && (
              <button className="icon-btn -mr-1 -mt-1 shrink-0" onClick={() => patchFile(accountId, target.path, { project: undefined, sent: undefined })} aria-label="Unlink project" data-tip="Unlink project">
                <X size={14} />
              </button>
            )}
          </div>
          <div className={`notion-card-body ${open ? "is-open" : ""}`}>
          <div className="min-h-0 overflow-hidden">
          <div className="mt-2.5 flex min-h-[24px] items-center gap-2">
            {card ? (
              <span key={progress} className="notion-status-in">
                <StatusSelect label="Status" align="left" value={progress} busy={moving} onChange={(to) => void changeStatus(to)} />
              </span>
            ) : progress ? (
              <StatusPill name={progress} />
            ) : (
              <span className="notion-skeleton" aria-label="Reading the card" />
            )}
            <button
              onClick={() => void load()}
              className="ml-auto flex shrink-0 items-center gap-1.5 rounded-[var(--r-sm)] px-1.5 py-0.5 text-[11.5px] text-[var(--mut)] hover:bg-[var(--hover)] hover:text-[var(--ink)]"
              data-tip="Check Notion again"
            >
              <RefreshCw size={11} className={loading ? "animate-spin" : ""} />
              {loading ? "Checking…" : checkedAt ? <Ago at={checkedAt} /> : "Check"}
            </button>
          </div>
          {review?.sent && <p className="mt-1.5 truncate text-[11.5px] text-[var(--mut)]">{`${review.sent.kind === "approved" ? "Approved" : "Revisions sent"} ${when(review.sent.at)}`}</p>}
          {error && (
            <p className="mt-2 text-[12px] leading-snug text-[var(--err)]">
              {error}{" "}
              <button onClick={() => void load()} className="font-medium underline">
                Try again
              </button>
            </p>
          )}
          <div className="mt-3 flex gap-2">
            <button className="btn h-[30px] flex-1 justify-center px-2 text-[12px]" onClick={() => setSending("approved")} disabled={!card}>
              Approve
            </button>
            <button className="btn h-[30px] flex-1 justify-center px-2 text-[12px]" onClick={() => setSending("revisions")} disabled={!card || notes === 0} data-tip={notes === 0 ? "Add a comment first" : undefined}>
              Send revisions
            </button>
          </div>
          </div>
          </div>
        </div>
      ) : (
        <button onClick={() => setPicking(true)} className="flex w-full items-center gap-2.5 rounded-[var(--r-inner)] bg-[var(--well)] px-3 py-2.5 text-left transition-colors hover:bg-[var(--hover)]">
          <NotionIcon size={16} className="shrink-0 text-[var(--mut)]" />
          <span className="min-w-0 flex-1">
            <span className="block text-[13px] font-medium text-[var(--ink)]">Link a project</span>
            <span className="block truncate text-[12px] text-[var(--mut)]">{matches[0] ? (matches.length === 1 ? matches[0].name : `${matches[0].name} and ${matches.length - 1} more match`) : "Send this review to its Notion card"}</span>
          </span>
          <Plus size={15} className="shrink-0 text-[var(--mut)]" />
        </button>
      )}

      {picking && (
        <PickProject
          file={target.name}
          matches={matches}
          onClose={() => setPicking(false)}
          onPick={(p) => {
            patchFile(accountId, target.path, { project: { id: p.id, name: p.name, client: p.client, url: p.url } });
            setPicking(false);
          }}
        />
      )}
      {sending && linked && card && (
        <SendReview
          accountId={accountId}
          target={target}
          first={sending}
          file={target.name}
          notes={notes}
          project={linked}
          card={card}
          reload={load}
          makePdf={makePdf}
          onClose={() => setSending(null)}
          onSent={(kind, now) => {
            patchFile(accountId, target.path, { project: linked, sent: { at: Date.now(), kind } });
            useReview.getState().setStatus(accountId, target.path, "reviewed");
            setProgress(now);
            showProgress(linked.id, now);
          }}
        />
      )}
    </div>
  );
}

/** Find the card: this file's matches first, then what's waiting for a review; typing searches them all. */
function PickProject({ file, matches, onPick, onClose }: { file: string; matches: NotionProject[]; onPick: (p: NotionProject) => void; onClose: () => void }) {
  const all = useProjects((s) => s.projects);
  const loading = useProjects((s) => s.loading);
  const error = useProjects((s) => s.error);
  const [query, setQuery] = useState("");
  const q = query.trim().toLowerCase();
  // What you type is also looked up live in Notion, so delivered and finished projects show too.
  const [found, setFound] = useState<{ q: string; list: NotionProject[] } | null>(null);
  const [searching, setSearching] = useState(false);
  useEffect(() => {
    const words = q.split(/\s+/).filter((w) => w.length >= 2);
    const db = useSettings.getState().notionDbId;
    if (!words.length || !db) return;
    let alive = true;
    const t = window.setTimeout(() => {
      setSearching(true);
      notionFindCoupleCards(db, words)
        .then((list) => alive && setFound({ q, list: Array.isArray(list) ? list : [] }))
        .catch(() => {})
        .finally(() => alive && setSearching(false));
    }, 350);
    return () => {
      alive = false;
      window.clearTimeout(t);
    };
  }, [q]);
  const sections = q
    ? [{ title: "", list: unique([all.filter((p) => q.split(/\s+/).every((w) => `${p.name} ${p.client}`.toLowerCase().includes(w))), found?.q === q ? found.list : []]).slice(0, 40) }]
    : [
        { title: "Matches this file", list: matches },
        { title: "Waiting for review", list: waitingForReview(all).filter((p) => !matches.includes(p)) },
      ].filter((s) => s.list.length);
  const top = sections[0]?.list[0];
  return (
    <Dialog onClose={onClose} width={520} title="Link a project" subtitle={file}>
      <label className="relative flex items-center">
        <Search size={15} className="pointer-events-none absolute left-3 text-[var(--mut)]" />
        <input
          type="search"
          autoFocus
          aria-label="Search projects"
          placeholder="Search by couple or client"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && top && onPick(top)}
          className="field h-[38px] w-full !pl-9 text-[13.5px]"
        />
      </label>
      <div className="-mx-2.5 mt-3 max-h-[360px] min-h-[120px] overflow-y-auto">
        {sections.map((s) => (
          <section key={s.title} className="pb-3 last:pb-0">
            {s.title && <h3 className="px-2.5 pb-1 text-[12px] font-medium text-[var(--mut)]">{s.title}</h3>}
            {s.list.map((p) => (
              <button key={p.id} onClick={() => onPick(p)} className="flex w-full items-center gap-4 rounded-[var(--r-ctl)] px-2.5 py-2 text-left transition-colors hover:bg-[var(--hover)]">
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[13.5px] font-medium text-[var(--ink)]">{p.name}</span>
                  <span className="block truncate text-[12px] text-[var(--mut)]">{p.client || "No client"}</span>
                </span>
                <StatusPill name={p.progress} />
              </button>
            ))}
          </section>
        ))}
        {searching && <p className="flex items-center gap-2 px-2.5 py-1.5 text-[12px] text-[var(--mut)]"><Loader2 size={12} className="animate-spin" /> Also looking in delivered and finished projects…</p>}
        {!top && !searching && (
          <p className="px-6 py-10 text-center text-[13px] leading-relaxed text-[var(--mut)]">
            {loading && !all.length ? "Reading your Notion projects…" : error && !all.length ? error : q ? `No project or client called "${query.trim()}".` : "Nothing matches this file name. Type the couple's or the client's name."}
          </p>
        )}
      </div>
    </Dialog>
  );
}

/** The comment as it will look in Notion, and where the card goes. Nothing is posted until Send. */
function SendReview({
  accountId, target, first, file, notes, project, card, reload, makePdf, onClose, onSent,
}: {
  accountId: string;
  target: ReviewTarget;
  first: Kind;
  file: string;
  notes: number;
  project: LinkedProject;
  card: ReviewCard;
  reload: () => Promise<void>;
  makePdf: () => Promise<ReviewPdfFile>;
  onClose: () => void;
  onSent: (kind: Kind, progress: string) => void;
}) {
  const toast = useToasts((s) => s.push);
  const [kind, setKind] = useState<Kind>(first);
  const revisions = kind === "revisions";
  // Each side keeps its own words, people and status while you look at the other.
  const [texts, setTexts] = useState<Record<Kind, string>>({ revisions: `Revisions for ${file}: ${notes} note${notes === 1 ? "" : "s"} in the PDF.`, approved: "GTG" });
  // The file's link goes in by default (its existing share link or its address in the cloud), on a
  // line of its own; nothing is shared to get it. Added once it's known, unless you've typed by then.
  const typed = useRef<Record<Kind, boolean>>({ revisions: false, approved: false });
  useEffect(() => {
    let alive = true;
    reviewFileLink(accountId, target).then((link) => {
      if (!alive || !link) return;
      setTexts((t) => ({
        revisions: typed.current.revisions ? t.revisions : `${t.revisions}\n${link}`,
        approved: typed.current.approved ? t.approved : `${t.approved}\n${link}`,
      }));
    });
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const [tagged, setTagged] = useState<Record<Kind, Person[]>>(() => ({
    revisions: [...card.editors, ...useSettings.getState().reviewAlsoTag.filter((p) => !card.editors.some((m) => m.id === p.id))],
    approved: card.accountManagers,
  }));
  const [targets, setTargets] = useState(TARGET);
  const [pdf, setPdf] = useState<ReviewPdfFile | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  // The comment is already on the card; only the status still has to change.
  const [posted, setPosted] = useState(false);
  const addRef = useRef<HTMLButtonElement>(null);
  const [adding, setAdding] = useState(false);
  const [find, setFind] = useState("");

  // The PDF goes with revisions, and with an approval too when there are notes on the cut.
  const withNotes = revisions || notes > 0;
  const asked = useRef(false);
  useEffect(() => {
    if (!withNotes || asked.current) return;
    asked.current = true;
    makePdf().then(setPdf, (e) => setError(`Couldn't make the PDF: ${message(e)}`));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [withNotes]);

  const tags = tagged[kind];
  const setTags = (list: Person[]) => setTagged({ ...tagged, [kind]: list });
  const text = texts[kind];
  const to = targets[kind];
  const main = revisions ? card.editors : card.accountManagers;
  const ready = (!withNotes || !!pdf) && (text.trim() !== "" || tags.length > 0);
  const author = useHome((s) => s.userName);
  const others = card.people.filter((p) => !tags.some((t) => t.id === p.id) && p.name.toLowerCase().includes(find.trim().toLowerCase()));

  const send = async () => {
    setBusy(true);
    setError("");
    const people: CommentPart[] = tags.flatMap((t, i) => (i ? [{ text: " " }, { user: t.id }] : [{ user: t.id }]));
    const words = text.trim();
    const parts: CommentPart[] = !people.length ? [{ text: words }] : revisions ? [...people, { text: ` ${words}` }] : words ? [{ text: `${words} ` }, ...people] : people;
    const withPdf = withNotes && pdf;
    try {
      const r = await notionSendReview(project.id, posted ? null : { parts, pdfBase64: withPdf ? pdf.base64 : null, pdfName: withPdf ? pdf.name : null, author: author || null }, card.progress, to);
      if (revisions && !posted) useSettings.getState().setReviewAlsoTag(tags.filter((t) => !card.editors.some((e) => e.id === t.id)));
      onSent(kind, r.progressError ? card.progress : to);
      if (r.progressError) {
        setPosted(true);
        setError(`The comment is on the card, but its status didn't change: ${r.progressError}`);
        return;
      }
      toast(revisions ? `Revisions sent to ${project.name}` : `${project.name} approved`, "success");
      onClose();
    } catch (e) {
      setError(message(e));
      // The card may have moved on: show where it is now.
      void reload();
    } finally {
      setBusy(false);
    }
  };

  const chips = (
    <span className="contents">
      {tags.map((t) => (
        <span key={t.id} className="inline-flex h-[24px] items-center gap-0.5 rounded-[var(--r-sm)] bg-[var(--accw)] pl-2 pr-0.5 text-[13px] font-medium text-[var(--ink)]">
          <span>@{t.name || "Someone"}</span>
          <button onClick={() => setTags(tags.filter((x) => x.id !== t.id))} aria-label={`Don't tag ${t.name}`} className="grid h-[20px] w-[18px] place-items-center text-[var(--mut)] hover:text-[var(--ink)]">
            <X size={12} />
          </button>
        </span>
      ))}
      <button ref={addRef} onClick={() => setAdding((a) => !a)} aria-expanded={adding} className="inline-flex h-[24px] items-center gap-1 rounded-[var(--r-sm)] px-1.5 text-[12.5px] text-[var(--mut)] hover:bg-[var(--hover)] hover:text-[var(--ink)]">
        <Plus size={13} /> Tag someone
      </button>
    </span>
  );
  const frames = pdf?.notes.filter((n) => n.frame) ?? [];

  return (
    <Dialog
      onClose={onClose}
      busy={busy}
      width={560}
      title={project.name}
      subtitle={project.client || undefined}
      footer={
        <>
          <button className="btn" onClick={onClose} disabled={busy}>
            {posted ? "Close" : "Cancel"}
          </button>
          <button className="btn primary" onClick={() => void send()} disabled={!ready || busy}>
            {busy && <Loader2 size={14} className="animate-spin" />}
            {posted ? "Set status again" : "Send to Notion"}
          </button>
        </>
      }
    >
      <div className={posted ? "pointer-events-none opacity-60" : ""}>
        <div className="seg viewer-seg mt-1" role="group" aria-label="What to send">
          <button className={revisions ? "on" : ""} aria-pressed={revisions} onClick={() => setKind("revisions")} disabled={notes === 0} data-tip={notes === 0 ? "Add a comment first" : undefined}>
            Revisions
          </button>
          <button className={revisions ? "" : "on"} aria-pressed={!revisions} onClick={() => setKind("approved")}>
            Approved
          </button>
        </div>

        {/* The comment, laid out like Notion's own. */}
        <div className="mt-4 flex gap-3">
          <span className="mt-[1px] shrink-0">
            <LogoMark size={28} />
          </span>
          <div className="min-w-0 flex-1">
            <div className="text-[13px] font-semibold leading-[18px] text-[var(--ink)]">{author ? `FDM · ${author}` : "FDM"}</div>
            <div className="mt-2 rounded-[var(--r-inner)] bg-[var(--well)] p-3 focus-within:shadow-[inset_0_0_0_1.5px_var(--acc)]">
              {revisions && <div className="mb-2 flex flex-wrap items-center gap-1.5">{chips}</div>}
              <textarea rows={3} aria-label="Comment" value={text} onChange={(e) => {
                  typed.current[kind] = true;
                  setTexts({ ...texts, [kind]: e.target.value });
                }} className="block w-full resize-none bg-transparent text-[13.5px] leading-[1.45] text-[var(--ink)] focus:outline-none" />
              {!revisions && <div className="mt-2 flex flex-wrap items-center gap-1.5">{chips}</div>}
              {withNotes && (
                <div className="mt-3 rounded-[var(--r-ctl)] bg-[var(--panel)] p-2.5 shadow-[inset_0_0_0_1px_var(--edge)]">
                  <div className="flex items-center gap-2 text-[12.5px]">
                    {pdf ? <FileText size={15} className="shrink-0 text-[var(--mut)]" /> : <Loader2 size={15} className="shrink-0 animate-spin text-[var(--mut)]" />}
                    <span className="min-w-0 flex-1 truncate font-medium text-[var(--ink)]">{pdf ? pdf.name : "Making the PDF…"}</span>
                    <span className="shrink-0 text-[var(--mut)]">{notes} note{notes === 1 ? "" : "s"}</span>
                  </div>
                  {frames.length > 0 && (
                    <div className="mt-2 grid grid-cols-4 gap-1.5">
                      {frames.slice(0, 4).map((n, i) => (
                        <span key={i} className="relative block overflow-hidden rounded-[var(--r-sm)] bg-black" title={n.text}>
                          <img src={n.frame!.data} alt="" className="aspect-video w-full object-contain" />
                          {i === 3 && frames.length > 4 && <span className="absolute inset-0 grid place-items-center bg-black/60 text-[13px] font-semibold text-white">+{frames.length - 4}</span>}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
            {main.length === 0 && <p className="mt-2 text-[12px] text-[var(--warn)]">{revisions ? "This card has no assignee, so no editor is tagged." : "This card has no Account Manager, so nobody is tagged."}</p>}
          </div>
        </div>

        <div className="mt-4 flex items-center gap-2.5 border-t border-[var(--line)] pt-4">
          <span className="mr-auto text-[13px] font-medium text-[var(--ink)]">Status</span>
          {!same(card.progress, to) && (
            <>
              <StatusPill name={card.progress} />
              <ArrowRight size={14} className="shrink-0 text-[var(--faint)]" />
            </>
          )}
          <StatusSelect label="New status" value={to} onChange={(name) => setTargets({ ...targets, [kind]: name })} />
        </div>
      </div>
      {error && (
        <p role="alert" className="mt-3 text-[12.5px] leading-snug text-[var(--err)]">
          {error}
        </p>
      )}

      <PlainPopover anchorRef={addRef} open={adding} onClose={() => setAdding(false)} width={240} align="left" className="p-2">
        <input type="search" autoFocus aria-label="Find a person" placeholder="Find a person" value={find} onChange={(e) => setFind(e.target.value)} className="field w-full" />
        <div className="mt-1.5 max-h-[200px] overflow-y-auto">
          {others.map((p) => (
            <button
              key={p.id}
              onClick={() => {
                setTags([...tags, p]);
                setAdding(false);
                setFind("");
              }}
              className="block h-[30px] w-full truncate rounded-[var(--r-sm)] px-2 text-left text-[13px] text-[var(--ink-soft)] hover:bg-[var(--hover)] hover:text-[var(--ink)]"
            >
              {p.name}
            </button>
          ))}
          {others.length === 0 && <p className="px-2 py-2 text-[12.5px] leading-snug text-[var(--mut)]">Nobody found. FDM knows the people on this card, in its comments and in your workspace.</p>}
        </div>
      </PlainPopover>
    </Dialog>
  );
}
