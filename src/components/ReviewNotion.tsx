import { useEffect, useMemo, useState } from "react";
import { Check, FileText, Link2, Loader2, Search, UserPlus, X } from "lucide-react";
import { matchProjects } from "../lib/projects/review-match";
import { notionReviewCard, notionSendReview, type CommentPart, type NotionProject, type Person, type ReviewCard } from "../lib/tauri/projects";
import { openWebLink } from "../lib/tauri/commands";
import { timecode } from "../lib/review";
import type { PdfNote } from "../lib/review-pdf";
import type { ReviewTarget } from "../store/app";
import { useProjects } from "../store/projects";
import { fileKey, useReview, type LinkedProject } from "../store/review";
import { notionReady, useSettings } from "../store/settings";
import { useToasts } from "../store/toast";
import { NotionIcon } from "./icons";
import { Dialog } from "./ui/Dialog";

export interface ReviewPdfFile {
  base64: string;
  name: string;
  notes: PdfNote[];
}
type Kind = "revisions" | "approved";
const TARGET: Record<Kind, string> = { revisions: "In Revision", approved: "approved" };

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
const when = (t: number) => new Date(t).toLocaleString(undefined, { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });

/** In the Review panel: the Notion card this video belongs to, and sending the review there. */
export function ReviewNotion({ accountId, target, notes, makePdf }: { accountId: string; target: ReviewTarget; notes: number; makePdf: () => Promise<ReviewPdfFile> }) {
  const ready = useSettings(notionReady);
  const review = useReview((s) => s.byFile[fileKey(accountId, target.path)]);
  const patchFile = useReview((s) => s.patchFile);
  const projects = useProjects((s) => s.projects);
  const [picking, setPicking] = useState(false);
  const [sending, setSending] = useState<Kind | null>(null);
  const linked = review?.project;

  // The cards may not have been read yet this session (Projects never opened).
  useEffect(() => {
    const p = useProjects.getState();
    if (ready && !p.projectsLoaded && !p.loading) void p.sync();
  }, [ready]);
  const matches = useMemo(() => (linked ? [] : matchProjects(target.path, projects)), [linked, target.path, projects]);

  if (!ready) return null;
  return (
    <div className="px-4 pb-3">
      {linked ? (
        <div className="rounded-[var(--r-inner)] bg-[var(--well)] p-2.5">
          <div className="flex items-center gap-2">
            <NotionIcon size={15} className="shrink-0 text-[var(--mut)]" />
            <button onClick={() => void openWebLink(linked.url)} className="min-w-0 flex-1 text-left" data-tip="Open in Notion">
              <span className="block truncate text-[13px] font-medium text-[var(--ink)]">{linked.name}</span>
              <span className="block truncate text-[11.5px] text-[var(--mut)]">
                {review?.sent ? `${review.sent.kind === "approved" ? "Approved" : "Revisions sent"} ${when(review.sent.at)}` : linked.client || "No client"}
              </span>
            </button>
            <button className="icon-btn shrink-0" onClick={() => patchFile(accountId, target.path, { project: undefined, sent: undefined })} aria-label="Unlink project" data-tip="Unlink project">
              <X size={14} />
            </button>
          </div>
          <div className="mt-2 flex gap-2">
            <button className="btn h-[30px] flex-1 justify-center px-2 text-[12px]" onClick={() => setSending("approved")}>
              Approve
            </button>
            <button className="btn h-[30px] flex-1 justify-center px-2 text-[12px]" onClick={() => setSending("revisions")} disabled={notes === 0} data-tip={notes === 0 ? "Add a comment first" : undefined}>
              Send revisions
            </button>
          </div>
        </div>
      ) : (
        <button onClick={() => setPicking(true)} className="flex w-full items-center gap-2 rounded-[var(--r-inner)] bg-[var(--well)] px-2.5 py-2 text-left text-[12.5px] text-[var(--ink-soft)] transition-colors hover:bg-[var(--hover)] hover:text-[var(--ink)]">
          <NotionIcon size={15} className="shrink-0 text-[var(--mut)]" />
          <span className="min-w-0 flex-1 truncate">Link a project</span>
          {matches.length > 0 && <span className="shrink-0 text-[11.5px] text-[var(--mut)]">{matches.length} match{matches.length === 1 ? "" : "es"}</span>}
        </button>
      )}

      {picking && (
        <PickProject
          file={target.name}
          matches={matches.map((m) => m.project)}
          onClose={() => setPicking(false)}
          onPick={(p) => {
            patchFile(accountId, target.path, { project: { id: p.id, name: p.name, client: p.client, url: p.url } });
            setPicking(false);
          }}
        />
      )}
      {sending && linked && (
        <SendReview
          kind={sending}
          file={target.name}
          notes={notes}
          project={linked}
          makePdf={makePdf}
          onClose={() => setSending(null)}
          onSent={() => {
            patchFile(accountId, target.path, { project: linked, sent: { at: Date.now(), kind: sending } });
            useReview.getState().setStatus(accountId, target.path, "reviewed");
          }}
        />
      )}
    </div>
  );
}

function PickProject({ file, matches, onPick, onClose }: { file: string; matches: NotionProject[]; onPick: (p: NotionProject) => void; onClose: () => void }) {
  const all = useProjects((s) => s.projects);
  const loading = useProjects((s) => s.loading);
  const error = useProjects((s) => s.error);
  const [query, setQuery] = useState("");
  const q = query.trim().toLowerCase();
  const shown = q ? all.filter((p) => `${p.name} ${p.client}`.toLowerCase().includes(q)).slice(0, 30) : matches;
  return (
    <Dialog onClose={onClose} icon={<Link2 size={17} />} title="Which project is this video for?" subtitle={file}>
      <label className="relative flex items-center">
        <Search size={13} className="pointer-events-none absolute left-2.5 text-[var(--mut)]" />
        <input type="search" autoFocus aria-label="Search projects" placeholder="Search all projects" value={query} onChange={(e) => setQuery(e.target.value)} className="field w-full !pl-8" />
      </label>
      <ul className="-mx-2 mt-2 max-h-[300px] overflow-y-auto">
        {shown.map((p) => (
          <li key={p.id}>
            <button onClick={() => onPick(p)} className="flex w-full items-center gap-3 rounded-[var(--r-ctl)] px-2 py-2 text-left transition-colors hover:bg-[var(--hover)]">
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[13.5px] font-medium text-[var(--ink)]">{p.name}</span>
                <span className="block truncate text-[12px] text-[var(--mut)]">{p.client || "No client"}</span>
              </span>
              <span className="shrink-0 text-[12px] text-[var(--mut)]">{p.progress}</span>
            </button>
          </li>
        ))}
      </ul>
      {shown.length === 0 && (
        <p className="py-4 text-center text-[12.5px] text-[var(--mut)]">
          {loading && !all.length ? "Reading your Notion projects…" : error && !all.length ? error : q ? "No project with that name." : "No project matches this file name. Search for it above."}
        </p>
      )}
    </Dialog>
  );
}

/** Exactly what will be posted, before anything is: who's tagged, the words, the PDF and the progress. */
function SendReview({ kind, file, notes, project, makePdf, onClose, onSent }: { kind: Kind; file: string; notes: number; project: LinkedProject; makePdf: () => Promise<ReviewPdfFile>; onClose: () => void; onSent: () => void }) {
  const toast = useToasts((s) => s.push);
  const alsoTag = useSettings((s) => s.reviewAlsoTag);
  const revisions = kind === "revisions";
  const [card, setCard] = useState<ReviewCard | null>(null);
  const [pdf, setPdf] = useState<ReviewPdfFile | null>(null);
  const [tags, setTags] = useState<Person[]>([]);
  const [text, setText] = useState(revisions ? `Revisions for ${file}: ${notes} note${notes === 1 ? "" : "s"} in the PDF.` : "GTG");
  const [adding, setAdding] = useState(false);
  const [find, setFind] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  // The comment is already on the card; only the progress still has to change.
  const [posted, setPosted] = useState(false);

  const readCard = async () => {
    const c = await notionReviewCard(project.id);
    setCard(c);
    return c;
  };
  useEffect(() => {
    let alive = true;
    readCard()
      .then((c) => {
        if (!alive) return;
        const main = revisions ? c.editors : c.accountManagers;
        const extra = revisions ? alsoTag.filter((p) => !main.some((m) => m.id === p.id)) : [];
        setTags([...main, ...extra]);
      })
      .catch((e) => alive && setError(message(e)));
    if (revisions) makePdf().then((p) => alive && setPdf(p)).catch((e) => alive && setError(`Couldn't make the PDF: ${message(e)}`));
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const missing = card && (revisions ? card.editors : card.accountManagers).length === 0;
  const to = TARGET[kind];
  const ready = !!card && (!revisions || !!pdf) && (text.trim() !== "" || tags.length > 0);

  const send = async () => {
    if (!card) return;
    setBusy(true);
    setError("");
    const people: CommentPart[] = tags.flatMap((t, i) => (i ? [{ text: " " }, { user: t.id }] : [{ user: t.id }]));
    const words = text.trim();
    const parts: CommentPart[] = revisions ? [...people, { text: people.length ? ` ${words}` : words }] : people.length ? [{ text: `${words} ` }, ...people] : [{ text: words }];
    try {
      const r = await notionSendReview(project.id, posted ? null : { parts, pdfBase64: pdf?.base64 ?? null, pdfName: pdf?.name ?? null }, card.progress, to);
      if (revisions && !posted) useSettings.getState().setReviewAlsoTag(tags.filter((t) => !card.editors.some((e) => e.id === t.id)));
      onSent();
      if (r.progressError) {
        setPosted(true);
        setError(`The comment is on the card, but its progress didn't change: ${r.progressError}`);
        return;
      }
      useProjects.setState((s) => ({ projects: s.projects.map((p) => (p.id === project.id ? { ...p, progress: to } : p)) }));
      toast(revisions ? `Revisions sent to ${project.name}` : `${project.name} approved`, "success");
      onClose();
    } catch (e) {
      setError(message(e));
      // The card may have moved on: show where it is now.
      void readCard().catch(() => {});
    } finally {
      setBusy(false);
    }
  };

  const others = (card?.people ?? []).filter((p) => !tags.some((t) => t.id === p.id) && p.name.toLowerCase().includes(find.trim().toLowerCase()));
  return (
    <Dialog
      onClose={onClose}
      busy={busy}
      width={520}
      icon={<NotionIcon size={17} />}
      title={revisions ? "Send revisions to Notion" : "Approve in Notion"}
      subtitle={[project.name, project.client].filter(Boolean).join(", ")}
      footer={
        <>
          <button className="btn" onClick={onClose} disabled={busy}>
            {posted ? "Close" : "Cancel"}
          </button>
          <button className="btn primary" onClick={() => void send()} disabled={!ready || busy}>
            {busy && <Loader2 size={14} className="animate-spin" />}
            {posted ? "Set progress again" : "Send to Notion"}
          </button>
        </>
      }
    >
      {!card && !error ? (
        <p className="flex items-center gap-2 py-6 text-[var(--mut)]">
          <Loader2 size={14} className="animate-spin" /> Reading the card…
        </p>
      ) : (
        <div className={`flex flex-col gap-4 ${posted ? "pointer-events-none opacity-60" : ""}`}>
          <div>
            <h3 className="mb-1.5 text-[12.5px] font-medium text-[var(--ink)]">Tagging</h3>
            <div className="flex flex-wrap items-center gap-1.5">
              {tags.map((t) => (
                <span key={t.id} className="inline-flex h-[26px] items-center gap-1 rounded-full bg-[var(--accw)] pl-2.5 pr-1 text-[12.5px] font-medium text-[var(--ink)]">
                  <span>@{t.name || "Someone"}</span>
                  <button onClick={() => setTags(tags.filter((x) => x.id !== t.id))} aria-label={`Don't tag ${t.name}`} className="grid h-[18px] w-[18px] place-items-center rounded-full text-[var(--mut)] hover:bg-[var(--hover)] hover:text-[var(--ink)]">
                    <X size={12} />
                  </button>
                </span>
              ))}
              <button onClick={() => setAdding((a) => !a)} aria-expanded={adding} className="inline-flex h-[26px] items-center gap-1.5 rounded-full px-2.5 text-[12.5px] text-[var(--mut)] shadow-[inset_0_0_0_1px_var(--edge-strong)] hover:text-[var(--ink)]">
                <UserPlus size={13} /> Also tag
              </button>
            </div>
            {missing && <p className="mt-1.5 text-[12px] text-[var(--warn)]">{revisions ? "No assignee on this card, so no editor is tagged." : "No Account Manager on this card, so nobody is tagged."}</p>}
            {adding && (
              <div className="mt-2 rounded-[var(--r-inner)] bg-[var(--well)] p-2">
                <input type="search" aria-label="Find a person" placeholder="Find a person" value={find} onChange={(e) => setFind(e.target.value)} className="field w-full" />
                <div className="mt-1.5 max-h-[140px] overflow-y-auto">
                  {others.map((p) => (
                    <button
                      key={p.id}
                      onClick={() => {
                        setTags([...tags, p]);
                        setAdding(false);
                        setFind("");
                      }}
                      className="block w-full truncate rounded-[var(--r-sm)] px-2 py-1.5 text-left text-[13px] text-[var(--ink-soft)] hover:bg-[var(--hover)] hover:text-[var(--ink)]"
                    >
                      {p.name}
                    </button>
                  ))}
                  {others.length === 0 && <p className="px-2 py-1.5 text-[12.5px] text-[var(--mut)]">Nobody found. FDM knows the people on this card, in its comments and in your workspace.</p>}
                </div>
              </div>
            )}
          </div>

          <label className="block">
            <span className="mb-1.5 block text-[12.5px] font-medium text-[var(--ink)]">Comment</span>
            <textarea rows={2} value={text} onChange={(e) => setText(e.target.value)} className="focus-accent w-full resize-none rounded-[var(--r-ctl)] bg-[var(--well)] px-3 py-2 text-[13px] leading-snug text-[var(--ink)]" />
          </label>

          {revisions && (
            <div>
              <h3 className="mb-1.5 flex items-center gap-1.5 text-[12.5px] font-medium text-[var(--ink)]">
                {pdf ? <FileText size={13} /> : <Loader2 size={13} className="animate-spin" />}
                <span className="truncate">{pdf ? pdf.name : "Making the PDF…"}</span>
              </h3>
              {pdf && (
                <ul className="max-h-[190px] overflow-y-auto rounded-[var(--r-inner)] bg-[var(--well)] p-2">
                  {pdf.notes.map((n, i) => (
                    <li key={i} className="flex items-center gap-2.5 py-1">
                      {n.frame && <img src={n.frame.data} alt="" className="h-[44px] w-[78px] shrink-0 rounded-[var(--r-sm)] bg-black object-contain" />}
                      <span className="tnum w-[42px] shrink-0 text-[12px] text-[var(--mut)]">{timecode(n.time)}</span>
                      <span className="line-clamp-2 min-w-0 text-[12.5px] leading-snug text-[var(--ink-soft)]">{n.text}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}

          {card && (
            <div className="flex items-center gap-2 text-[12.5px]">
              <span className="font-medium text-[var(--ink)]">Progress</span>
              {card.progress.toLowerCase() === to.toLowerCase() ? (
                <span className="text-[var(--mut)]">stays {to}</span>
              ) : (
                <>
                  <span className="text-[var(--mut)]">{card.progress || "Not set"}</span>
                  <span className="text-[var(--faint)]">to</span>
                  <span className="inline-flex items-center gap-1 font-medium text-[var(--ink)]">
                    <Check size={13} className="text-[var(--ok)]" />
                    <span>{to}</span>
                  </span>
                </>
              )}
            </div>
          )}
        </div>
      )}
      {error && <p role="alert" className="mt-3 text-[12.5px] text-[var(--err)]">{error}</p>}
    </Dialog>
  );
}
