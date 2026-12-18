import { useState } from "react";
import { ChevronDown, ChevronsUpDown, CornerUpLeft, Loader2, MoreHorizontal, Paperclip, Pencil, Trash2, X } from "lucide-react";
import { notionDeleteComment, notionEditComment, type CardComment, type NotionProject, type Person } from "../../lib/tauri/projects";
import { openWebLink } from "../../lib/tauri/commands";
import { toParts } from "../../lib/projects/mentions";
import { useHome } from "../../store/home";
import { Avatar } from "../ui/Avatar";
import { ContextMenu } from "../ui/ContextMenu";
import { Dialog } from "../ui/Dialog";
import { longDate, Picture, Text } from "./CardText";
import { CommentBox, MentionArea } from "./CommentBox";
import { ago } from "./model";

/** What can happen to the card's comments: one added, one with new words, one gone. */
export interface CommentChanges {
  add: (c: CardComment) => void;
  change: (c: CardComment) => void;
  remove: (id: string) => void;
}

export interface Thread { id: string; root: CardComment; replies: CardComment[] }

/** Comments by discussion, in the order the discussions began. Pure. */
export function threadsOf(list: CardComment[]): Thread[] {
  const by = new Map<string, Thread>();
  for (const c of list) {
    const id = c.thread || c.id;
    const t = by.get(id);
    if (t) t.replies.push(c);
    else by.set(id, { id, root: c, replies: [] });
  }
  return [...by.values()];
}

/** FDM can change any comment FDM posted, whoever wrote it: it only offers that for your own. Pure. */
export const isMine = (c: CardComment, userName: string) => !!c.fdm && c.author === (userName.trim() ? `FDM · ${userName.trim().slice(0, 60)}` : "FDM");

/** Longer than this, only the newest two discussions show until the rest are opened (as Notion does). */
const FOLD_OVER = 3;
const LAST = 2;

/** The card's discussions, with a line to start another. */
export function Comments({ p, list, changes, onOpen }: { p: NotionProject; list: CardComment[]; changes: CommentChanges; onOpen: (thread: string) => void }) {
  const [all, setAll] = useState(false);
  const threads = threadsOf(list);
  const older = threads.length > FOLD_OVER ? threads.slice(0, -LAST) : [];
  // Whoever wrote the folded ones, the latest first, each once.
  const faces = [...new Set(older.map((t) => t.root.author || "?").reverse())].slice(0, 4).reverse();
  return (
    <div className="flex min-w-0 flex-col gap-4">
      {!list.length && <p className="text-[12.5px] text-[var(--faint)]">No comments yet</p>}
      {older.length > 0 && (
        <button type="button" className="comments-more" aria-expanded={all} aria-label={all ? "Show fewer comments" : `Show ${older.length} more comments`} onClick={() => setAll(!all)}>
          <span className="avatars">{faces.map((f) => <Avatar key={f} name={f} size={22} />)}</span>
          {all ? "Show fewer" : `${older.length} more`}
          <ChevronsUpDown size={13} className="shrink-0 text-[var(--faint)]" aria-hidden />
        </button>
      )}
      {threads.slice(all ? 0 : older.length).map((t) => <ThreadView key={t.id} p={p} t={t} changes={changes} onOpen={() => onOpen(t.id)} />)}
      <CommentBox p={p} onPosted={changes.add} />
    </div>
  );
}

function ThreadView({ p, t, changes, onOpen }: { p: NotionProject; t: Thread; changes: CommentChanges; onOpen: () => void }) {
  const n = t.replies.length;
  const [open, setOpen] = useState(n <= LAST);
  return (
    <div className={n ? "thread" : ""}>
      <Comment p={p} c={t.root} changes={changes} onReply={onOpen} />
      {n > 0 && (
        <div className="thread-replies">
          <button type="button" className="thread-toggle" aria-expanded={open} onClick={() => setOpen(!open)}>
            <ChevronDown size={13} className={`transition-transform duration-200 ${open ? "" : "-rotate-90"}`} aria-hidden />
            {open ? (n === 1 ? "Hide reply" : "Hide replies") : `Show ${n} ${n === 1 ? "reply" : "replies"}`}
          </button>
          {open && t.replies.map((c) => <Comment key={c.id} p={p} c={c} changes={changes} size={24} />)}
          {open && <button type="button" className="self-start text-[13px] text-[var(--mut)] hover:text-[var(--ink)]" onClick={onOpen}>Reply…</button>}
        </div>
      )}
    </div>
  );
}

/** One discussion on its own: what it's about, the answers, and a line to answer. */
export function Discussion({ p, t, changes, onClose }: { p: NotionProject; t: Thread; changes: CommentChanges; onClose: () => void }) {
  return (
    <section className="panel-swap flex min-w-0 flex-col gap-4" aria-label="Discussion">
      <div className="flex min-w-0 items-center gap-2">
        <button type="button" className="icon-btn -ml-1.5" aria-label="Close discussion" data-tip="Back to the card" onClick={onClose}><X size={16} /></button>
        <h3 className="shrink-0 text-[15px] font-semibold text-[var(--ink)]">Discussion</h3>
        <span className="truncate text-[12.5px] text-[var(--faint)]">{p.name}</span>
      </div>
      <Comment p={p} c={t.root} changes={changes} />
      <hr className="border-[var(--line)]" />
      {t.replies.map((c) => <Comment key={c.id} p={p} c={c} changes={changes} />)}
      <CommentBox p={p} thread={t.id} onPosted={changes.add} />
    </section>
  );
}

function Comment({ p, c, changes, onReply, size = 28 }: { p: NotionProject; c: CardComment; changes: CommentChanges; onReply?: () => void; size?: number }) {
  const mine = isMine(c, useHome((s) => s.userName));
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const [editing, setEditing] = useState(false);
  const [deleting, setDeleting] = useState(false);
  return (
    <article className="comment relative flex min-w-0 gap-2.5">
      <Avatar name={c.author || "?"} size={size} />
      <div className="flex min-w-0 flex-1 flex-col gap-1.5 text-[13.5px] leading-[1.5] text-[var(--ink)]">
        <div className="flex min-w-0 items-baseline gap-2">
          <span className="truncate text-[13px] font-semibold">{c.author || "Someone"}</span>
          <time className="shrink-0 text-[11.5px] text-[var(--faint)]" dateTime={c.at} title={longDate(c.at)}>{ago(c.at)}</time>
        </div>
        {editing ? (
          <EditComment p={p} c={c} onDone={(next) => { if (next) changes.change(next); setEditing(false); }} />
        ) : (
          <Text p={p} runs={c.text} />
        )}
        {c.files.map((f, i) => f.image ? <Picture key={i} url={f.url} name={f.name} /> : (
          <button key={i} type="button" className="link-act self-start" onClick={() => void openWebLink(f.url)}><Paperclip size={13} /> <span className="truncate">{f.name || "Attachment"}</span></button>
        ))}
      </div>
      {!editing && (onReply || mine) && (
        <div className={`comment-tools ${menu ? "is-open" : ""}`}>
          {onReply && <button type="button" className="icon-btn" aria-label="Reply" data-tip="Reply" onClick={onReply}><CornerUpLeft size={14} /></button>}
          {mine && (
            <button
              type="button" className="icon-btn" aria-label="More" aria-haspopup="menu" data-tip="Edit or delete"
              onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); setMenu({ x: r.left, y: r.bottom }); }}
            >
              <MoreHorizontal size={15} />
            </button>
          )}
        </div>
      )}
      {menu && (
        <ContextMenu
          x={menu.x} y={menu.y} onClose={() => setMenu(null)}
          items={[{ label: "Edit", icon: Pencil, onClick: () => setEditing(true) }, { label: "Delete", icon: Trash2, separator: true, onClick: () => setDeleting(true) }]}
        />
      )}
      {deleting && <DeleteComment c={c} onClose={() => setDeleting(false)} onGone={() => changes.remove(c.id)} />}
    </article>
  );
}

const said = (e: unknown) => (e instanceof Error ? e.message : String(e));

function EditComment({ p, c, onDone }: { p: NotionProject; c: CardComment; onDone: (next: CardComment | null) => void }) {
  const was = (c.text ?? []).map((r) => r.text).join("");
  const [text, setText] = useState(was);
  // The people it tags stay tagged.
  const [picked, setPicked] = useState<Person[]>(() => (c.text ?? []).filter((r) => r.mention && r.user).map((r) => ({ id: r.user!, name: r.text.replace(/^@/, "") })));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const save = async () => {
    if (busy || !text.trim()) return;
    if (text.trim() === was.trim()) return onDone(null);
    setBusy(true);
    setError("");
    try {
      onDone(await notionEditComment(c.id, toParts(text, picked)));
    } catch (e) {
      setError(said(e));
      setBusy(false);
    }
  };
  return (
    <MentionArea
      cardId={p.id} label="Edit comment" autoFocus text={text} onText={setText} picked={picked} onPicked={setPicked} busy={busy} onSubmit={() => void save()} onCancel={() => !busy && onDone(null)} error={error}
      action={
        <span className="flex gap-1.5">
          <button type="button" className="btn h-[28px] px-3 text-[12.5px]" disabled={busy} onClick={() => onDone(null)}>Cancel</button>
          <button type="button" className="btn primary h-[28px] px-3 text-[12.5px]" disabled={busy || !text.trim()} onClick={() => void save()}>{busy && <Loader2 size={13} className="animate-spin" />} Save</button>
        </span>
      }
    />
  );
}

function DeleteComment({ c, onClose, onGone }: { c: CardComment; onClose: () => void; onGone: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const go = async () => {
    setBusy(true);
    setError("");
    try {
      await notionDeleteComment(c.id);
      onClose();
      onGone();
    } catch (e) {
      setError(said(e));
      setBusy(false);
    }
  };
  return (
    <Dialog
      tone="danger" icon={<Trash2 size={18} />} title="Delete this comment?" onClose={onClose} busy={busy}
      footer={
        <>
          <button className="btn" onClick={onClose} disabled={busy}>Cancel</button>
          <button className="btn danger-solid" onClick={() => void go()} disabled={busy}>{busy ? <Loader2 size={14} className="animate-spin" /> : <Trash2 size={14} />} Delete</button>
        </>
      }
    >
      <p className="text-[13.5px] leading-relaxed text-[var(--ink-soft)]">It&apos;s removed from the Notion card for everyone, and FDM can&apos;t bring it back.</p>
      {error && <p role="alert" className="mt-2 text-[12.5px] text-[var(--err)]">{error}</p>}
    </Dialog>
  );
}
