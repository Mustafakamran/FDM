import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { ArrowUp, AtSign, Loader2, Paperclip, X } from "lucide-react";
import { notionPostComment, notionReviewCard, type CardComment, type NotionProject, type Person } from "../../lib/tauri/projects";
import { findPeople, mentionAt, toParts } from "../../lib/projects/mentions";
import { asPng, pastedPicture, pickPicture, type Picture } from "../../lib/picture";
import { namesFor } from "../../lib/projects/open-render";
import { useProjects } from "../../store/projects";
import { Avatar } from "../ui/Avatar";
import { useHome } from "../../store/home";

/** Who can be tagged on a card, asked once per card. */
const people = new Map<string, Promise<Person[]>>();
function peopleOf(id: string): Promise<Person[]> {
  const had = people.get(id);
  if (had) return had;
  const got = notionReviewCard(id).then((c) => c?.people ?? []);
  people.set(id, got);
  got.catch(() => people.delete(id));
  return got;
}

/** What was typed but not sent, so looking at another project doesn't lose it. */
const drafts = new Map<string, { text: string; picked: Person[]; pic: Picture | null }>();

/** Write a comment on the project's Notion card. Typing @ offers the people to tag; a picture can be pasted in.
 *  `reply` starts it with the person being answered tagged, so Notion tells them. */
export function CommentBox({ p, reply = null, onPosted }: { p: NotionProject; reply?: { to: string; n: number } | null; onPosted: (c: CardComment) => void }) {
  const author = useHome((s) => s.userName);
  const [text, setText] = useState(() => drafts.get(p.id)?.text ?? "");
  const [picked, setPicked] = useState<Person[]>(() => drafts.get(p.id)?.picked ?? []);
  const [pic, setPic] = useState<Picture | null>(() => drafts.get(p.id)?.pic ?? null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => void (text || pic ? drafts.set(p.id, { text, picked, pic }) : drafts.delete(p.id)), [p.id, text, picked, pic]);

  const [focus, setFocus] = useState(0);
  const answering = reply?.n;
  useEffect(() => {
    if (!reply) return;
    let live = true;
    const name = reply.to.replace(/^FDM\s*·\s*/i, "").trim().toLowerCase();
    peopleOf(p.id).catch(() => []).then((all) => {
      if (!live) return;
      const who = all.find((x) => x.name.trim().toLowerCase() === name);
      if (who) {
        setText((t) => (t.startsWith(`@${who.name}`) ? t : `@${who.name} ${t}`));
        setPicked((l) => [...l.filter((x) => x.id !== who.id), who]);
      }
      setFocus((n) => n + 1);
    });
    return () => void (live = false);
    // Once for each time Reply is pressed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [answering]);

  const addPicture = async (get: Promise<Picture | null>) => {
    setError("");
    try {
      const got = await get;
      if (got) setPic(got);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  const send = async () => {
    if (busy || !text.trim()) return;
    setBusy(true);
    setError("");
    try {
      const c = await notionPostComment(p.id, toParts(text, picked, await namesFor(text)), author || null, pic && { name: pic.name, base64: pic.url.slice(pic.url.indexOf(",") + 1) });
      drafts.delete(p.id);
      setText("");
      setPicked([]);
      setPic(null);
      onPosted(c);
      // A link in it may be the editor's render.
      if (/https?:\/\//.test(text)) void useProjects.getState().refreshComments(p.id);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="relative flex min-w-0 gap-2.5">
      <Avatar name={author || "FDM"} size={28} />
      <MentionArea
        line
        focus={focus}
        cardId={p.id}
        text={text}
        onText={setText}
        picked={picked}
        onPicked={setPicked}
        busy={busy}
        onSubmit={() => void send()}
        note={text.trim() ? postsAs(author) : pic ? "Write a few words to go with it" : ""}
        picture={pic}
        onPicture={(f) => void (f ? addPicture(asPng(f)) : setPic(null))}
        onAttach={() => void addPicture(pickPicture())}
        error={error}
        action={
          <button type="button" className="comment-send" aria-label="Comment" data-tip="Comment" disabled={busy || !text.trim()} onClick={() => void send()}>
            {busy ? <Loader2 size={14} className="animate-spin" /> : <ArrowUp size={15} strokeWidth={2.4} />}
          </button>
        }
      />
    </div>
  );
}

export const postsAs = (author: string) => `Posts to Notion as ${author ? `FDM · ${author}` : "FDM"}`;

/** The text of a comment, with people to tag offered after an "@". `picked` are the ones chosen so far (see toParts). */
export function MentionArea({ cardId, text, onText, picked, onPicked, busy = false, onSubmit, note = "", error = "", action, picture = null, onPicture, onAttach, line = false, label = "Write a comment", placeholder = "Add a comment…", autoFocus = false, focus = 0, onCancel }: {
  cardId: string;
  text: string;
  onText: (t: string) => void;
  picked: Person[];
  onPicked: (p: Person[]) => void;
  busy?: boolean;
  onSubmit?: () => void;
  note?: string;
  error?: string;
  action?: React.ReactNode;
  picture?: Picture | null;
  /** Takes a picture that was pasted (null takes the one there away again). Without it, text only. */
  onPicture?: (file: File | null) => void;
  /** The paperclip. */
  onAttach?: () => void;
  /** One bare line with its buttons at the end (it grows as you write), instead of a box. */
  line?: boolean;
  label?: string;
  placeholder?: string;
  /** Ready to type in, with the caret at the end. */
  autoFocus?: boolean;
  /** Each new number puts the caret at the end, ready to type. */
  focus?: number;
  /** Esc. */
  onCancel?: () => void;
}) {
  const [list, setList] = useState<Person[] | null>(null);
  const [caret, setCaret] = useState(0);
  const [pick, setPick] = useState(0);
  /** Esc put the list away for this "@". */
  const [away, setAway] = useState(-1);
  const area = useRef<HTMLTextAreaElement>(null);
  const put = useRef<number | null>(null);

  // As tall as what's in it.
  useLayoutEffect(() => {
    const el = area.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 220)}px`;
    if (put.current !== null) {
      el.focus();
      el.setSelectionRange(put.current, put.current);
      setCaret(put.current);
      put.current = null;
    }
  }, [text]);

  useEffect(() => {
    const el = area.current;
    if (!autoFocus || !el) return;
    el.focus({ preventScroll: true });
    el.setSelectionRange(el.value.length, el.value.length);
    // Only as it appears.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const el = area.current;
    if (!focus || !el) return;
    el.focus();
    el.setSelectionRange(el.value.length, el.value.length);
    setCaret(el.value.length);
  }, [focus]);

  const asked = mentionAt(text, caret);
  const on = !!asked && asked.from !== away;
  useEffect(() => setList(null), [cardId]);
  useEffect(() => {
    if (!on || list) return;
    let live = true;
    peopleOf(cardId).then((l) => live && setList(l), () => live && setList([]));
    return () => void (live = false);
  }, [on, list, cardId]);
  const found = on && list ? findPeople(list, asked.query) : [];
  const at = Math.min(pick, Math.max(0, found.length - 1));

  const choose = (who: Person) => {
    if (!asked) return;
    put.current = asked.from + who.name.length + 2;
    onText(`${text.slice(0, asked.from)}@${who.name} ${text.slice(caret).replace(/^ /, "")}`);
    onPicked([...picked.filter((x) => x.id !== who.id), who]);
    setPick(0);
  };
  const startTag = () => {
    const before = text.slice(0, caret);
    const add = before && !/\s$/.test(before) ? " @" : "@";
    put.current = caret + add.length;
    setAway(-1);
    onText(before + add + text.slice(caret));
  };

  const tagButton = (
    <button type="button" className={`icon-btn ${line ? "" : "-ml-1"}`} aria-label="Tag someone" data-tip="Tag someone" disabled={busy} onClick={startTag}><AtSign size={15} /></button>
  );
  const attach = onAttach && (
    <button type="button" className="icon-btn" aria-label="Attach a picture" data-tip="Attach a picture (or paste one)" disabled={busy} onClick={onAttach}><Paperclip size={15} /></button>
  );
  return (
    <div className={`comment-box ${line ? "is-line" : ""}`}>
      <div className="comment-row">
        <textarea
          ref={area}
          rows={1}
          aria-label={label}
          placeholder={placeholder}
          value={text}
          readOnly={busy}
          onChange={(e) => { onText(e.target.value); setCaret(e.target.selectionStart); setPick(0); }}
          onPaste={(e) => {
            const file = onPicture && !busy ? pastedPicture(e.clipboardData) : null;
            if (!file) return;
            e.preventDefault();
            onPicture!(file);
          }}
          onSelect={(e) => setCaret(e.currentTarget.selectionStart)}
          onKeyDown={(e) => {
            if (found.length) {
              const took = () => { e.preventDefault(); e.stopPropagation(); e.nativeEvent.stopImmediatePropagation(); };
              if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                took();
                return setPick((at + (e.key === "ArrowDown" ? 1 : -1) + found.length) % found.length);
              }
              if ((e.key === "Enter" || e.key === "Tab") && !e.nativeEvent.isComposing) {
                took();
                return choose(found[at]);
              }
              if (e.key === "Escape") {
                took();
                return setAway(asked!.from);
              }
            }
            if (e.key === "Escape" && onCancel) {
              e.preventDefault();
              e.stopPropagation();
              return onCancel();
            }
            if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
              e.preventDefault();
              onSubmit?.();
            }
          }}
        />
        {line && <div className="flex h-[28px] shrink-0 items-center gap-0.5">{attach}{tagButton}{action}</div>}
      </div>
      {picture && (
        <div className="relative my-1 w-max max-w-full">
          <img src={picture.url} alt={picture.name} className="block max-h-[160px] max-w-full rounded-[var(--r-sm)] object-contain shadow-[var(--shadow-ring)]" />
          {!busy && (
            <button type="button" aria-label="Remove picture" data-tip="Remove picture" onClick={() => onPicture?.(null)} className="absolute right-1.5 top-1.5 grid h-6 w-6 place-items-center rounded-full bg-black/60 text-white hover:bg-black/80">
              <X size={13} />
            </button>
          )}
        </div>
      )}
      {line ? (
        note && <p className="truncate text-[11.5px] text-[var(--faint)]">{note}</p>
      ) : (
        <div className="flex items-center gap-1">
          {tagButton}
          {attach}
          <span className="min-w-0 flex-1 truncate text-[11.5px] text-[var(--faint)]">{note}</span>
          {action}
        </div>
      )}
      {error && <p role="alert" className="pb-1 text-[12px] text-[var(--err)] [overflow-wrap:anywhere]">{error}</p>}
      {on && (found.length > 0 || !list) && (
        <div className="comment-people" role="listbox" aria-label="People to tag">
          {!list && <p className="flex items-center gap-2 px-2.5 py-2 text-[12.5px] text-[var(--mut)]"><Loader2 size={12} className="animate-spin" /> Finding people…</p>}
          {found.map((who, i) => (
            <button key={who.id} type="button" role="option" aria-selected={i === at} className={`menu-item filter-menu-item w-full ${i === at ? "is-sub-open" : ""}`} onMouseEnter={() => setPick(i)} onMouseDown={(e) => e.preventDefault()} onClick={() => choose(who)}>
              <Avatar name={who.name} size={20} /> <span className="truncate">{who.name}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
