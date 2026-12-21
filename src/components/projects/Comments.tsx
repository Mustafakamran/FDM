import { useState } from "react";
import { namesFor } from "../../lib/projects/open-render";
import { useKept } from "../../lib/kept";
import { ChevronsUpDown, CornerUpLeft, Loader2, MoreHorizontal, Pencil, Trash2 } from "lucide-react";
import { notionDeleteComment, notionEditComment, type CardComment, type NotionProject, type Person } from "../../lib/tauri/projects";
import { toParts } from "../../lib/projects/mentions";
import { useHome } from "../../store/home";
import { Avatar } from "../ui/Avatar";
import { ContextMenu } from "../ui/ContextMenu";
import { Dialog } from "../ui/Dialog";
import { FileButton, longDate, Picture, Text } from "./CardText";
import { CommentBox, MentionArea } from "./CommentBox";
import { ago } from "./model";

/** What can happen to the card's comments: one added, one with new words, one gone. */
export interface CommentChanges {
  add: (c: CardComment) => void;
  change: (c: CardComment) => void;
  remove: (id: string) => void;
}

/** FDM can change any comment FDM posted, whoever wrote it: it only offers that for your own. Pure. */
export const isMine = (c: CardComment, userName: string) => !!c.fdm && c.author === (userName.trim() ? `FDM · ${userName.trim().slice(0, 60)}` : "FDM");

/** The first and the newest comments always show; the ones between fold into a pill, as in Notion. */
const ENDS = 2;
/** Which comments stay in view at the start and the end, and which fold. One alone isn't worth folding. Pure. */
export function folded(list: CardComment[]): { first: CardComment[]; between: CardComment[]; last: CardComment[] } {
  if (list.length < ENDS * 2 + 2) return { first: list, between: [], last: [] };
  return { first: list.slice(0, ENDS), between: list.slice(ENDS, -ENDS), last: list.slice(-ENDS) };
}

/**
 * The card's comments, with a line to add one. Notion keeps a card's comments in one shared discussion
 * and doesn't tell apps which one answers which, so they're shown one after another, as Notion does.
 */
export function Comments({ p, list, changes }: { p: NotionProject; list: CardComment[]; changes: CommentChanges }) {
  const [all, setAll] = useKept(`projects:comments:${p.id}`, false);
  // Counts up, so answering the same person twice works.
  const [reply, setReply] = useState<{ to: string; n: number } | null>(null);
  const { first, between, last } = folded(list);
  // Whoever wrote the folded ones, the latest first, each once.
  const faces = [...new Set(between.map((c) => c.author || "?").reverse())].slice(0, 4).reverse();
  const show = (l: CardComment[]) => l.map((c) => <Comment key={c.id} p={p} c={c} changes={changes} onReply={() => setReply((r) => ({ to: c.author, n: (r?.n ?? 0) + 1 }))} />);
  return (
    <div className="flex min-w-0 flex-col gap-4">
      {!list.length && <p className="text-[12.5px] text-[var(--faint)]">No comments yet</p>}
      {show(first)}
      {between.length > 0 && (
        <button type="button" className="comments-more" aria-expanded={all} aria-label={all ? "Show fewer comments" : `Show ${between.length} more comments`} onClick={() => setAll(!all)}>
          <span className="avatars">{faces.map((f) => <Avatar key={f} name={f} size={22} />)}</span>
          {all ? "Show fewer" : `${between.length} more`}
          <ChevronsUpDown size={13} className="shrink-0 text-[var(--faint)]" aria-hidden />
        </button>
      )}
      {all && show(between)}
      {show(last)}
      <CommentBox p={p} reply={reply} onPosted={changes.add} />
    </div>
  );
}

function Comment({ p, c, changes, onReply }: { p: NotionProject; c: CardComment; changes: CommentChanges; onReply: () => void }) {
  const mine = isMine(c, useHome((s) => s.userName));
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const [editing, setEditing] = useState(false);
  const [deleting, setDeleting] = useState(false);
  return (
    <article className="comment relative flex min-w-0 gap-2.5">
      <Avatar name={c.author || "?"} size={28} />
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
          <FileButton key={i} p={p} url={f.url} name={f.name || "Attachment"} />
        ))}
      </div>
      {!editing && (
        <div className={`comment-tools ${menu ? "is-open" : ""}`}>
          <button type="button" className="icon-btn" aria-label="Reply" data-tip="Reply" onClick={onReply}><CornerUpLeft size={14} /></button>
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
  // A link is edited as its address, and goes back under the name it had.
  const was = (c.text ?? []).map((r) => r.href ?? r.text).join("");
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
      const names = await namesFor(text);
      onDone(await notionEditComment(c.id, toParts(text, picked, (u) => names(u) ?? c.text?.find((r) => r.href === u)?.text)));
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
