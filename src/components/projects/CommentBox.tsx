import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { AtSign, Loader2 } from "lucide-react";
import { notionPostComment, notionReviewCard, type CardComment, type NotionProject, type Person } from "../../lib/tauri/projects";
import { findPeople, mentionAt, toParts } from "../../lib/projects/mentions";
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
const drafts = new Map<string, { text: string; picked: Person[] }>();

/** Write a comment on the project's Notion card. Typing @ offers the people to tag. */
export function CommentBox({ p, onPosted }: { p: NotionProject; onPosted: (c: CardComment) => void }) {
  const author = useHome((s) => s.userName);
  const [text, setText] = useState(() => drafts.get(p.id)?.text ?? "");
  const [picked, setPicked] = useState<Person[]>(() => drafts.get(p.id)?.picked ?? []);
  const [list, setList] = useState<Person[] | null>(null);
  const [caret, setCaret] = useState(0);
  const [pick, setPick] = useState(0);
  /** Esc put the list away for this "@". */
  const [away, setAway] = useState(-1);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const area = useRef<HTMLTextAreaElement>(null);
  const put = useRef<number | null>(null);

  useEffect(() => void (text ? drafts.set(p.id, { text, picked }) : drafts.delete(p.id)), [p.id, text, picked]);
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

  const asked = mentionAt(text, caret);
  const on = !!asked && asked.from !== away;
  useEffect(() => {
    if (!on || list) return;
    let live = true;
    peopleOf(p.id).then((l) => live && setList(l), () => live && setList([]));
    return () => void (live = false);
  }, [on, list, p.id]);
  const found = on && list ? findPeople(list, asked.query) : [];
  const at = Math.min(pick, Math.max(0, found.length - 1));

  const choose = (who: Person) => {
    if (!asked) return;
    put.current = asked.from + who.name.length + 2;
    setText(`${text.slice(0, asked.from)}@${who.name} ${text.slice(caret).replace(/^ /, "")}`);
    setPicked((l) => [...l.filter((x) => x.id !== who.id), who]);
    setPick(0);
  };
  const startTag = () => {
    const before = text.slice(0, caret);
    const add = before && !/\s$/.test(before) ? " @" : "@";
    put.current = caret + add.length;
    setAway(-1);
    setText(before + add + text.slice(caret));
  };

  const send = async () => {
    if (busy || !text.trim()) return;
    setBusy(true);
    setError("");
    try {
      const c = await notionPostComment(p.id, toParts(text, picked), author || null);
      drafts.delete(p.id);
      setText("");
      setPicked([]);
      onPosted(c);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="relative mt-2 flex min-w-0 gap-2.5">
      <span className="ncard-face" aria-hidden>{(author || "F").trim().charAt(0).toUpperCase()}</span>
      <div className="comment-box">
        <textarea
          ref={area}
          rows={1}
          aria-label="Write a comment"
          placeholder="Add a comment…"
          value={text}
          readOnly={busy}
          onChange={(e) => { setText(e.target.value); setCaret(e.target.selectionStart); setPick(0); }}
          onSelect={(e) => setCaret(e.currentTarget.selectionStart)}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (found.length) {
              if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                e.preventDefault();
                return setPick((at + (e.key === "ArrowDown" ? 1 : -1) + found.length) % found.length);
              }
              if ((e.key === "Enter" || e.key === "Tab") && !e.nativeEvent.isComposing) {
                e.preventDefault();
                return choose(found[at]);
              }
              if (e.key === "Escape") {
                e.preventDefault();
                return setAway(asked!.from);
              }
            }
            if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
              e.preventDefault();
              void send();
            }
          }}
        />
        <div className="flex items-center gap-1">
          <button type="button" className="icon-btn -ml-1" aria-label="Tag someone" data-tip="Tag someone" disabled={busy} onClick={startTag}><AtSign size={15} /></button>
          <span className="min-w-0 flex-1 truncate text-[11.5px] text-[var(--faint)]">{text.trim() ? `Posts to Notion as ${author ? `FDM · ${author}` : "FDM"}` : ""}</span>
          <button type="button" className="btn primary h-[28px] px-3 text-[12.5px]" disabled={busy || !text.trim()} onClick={() => void send()}>
            {busy && <Loader2 size={13} className="animate-spin" />} Comment
          </button>
        </div>
        {error && <p role="alert" className="pb-1 text-[12px] text-[var(--err)] [overflow-wrap:anywhere]">{error}</p>}
        {on && (found.length > 0 || !list) && (
          <div className="comment-people" role="listbox" aria-label="People to tag">
            {!list && <p className="flex items-center gap-2 px-2.5 py-2 text-[12.5px] text-[var(--mut)]"><Loader2 size={12} className="animate-spin" /> Finding people…</p>}
            {found.map((who, i) => (
              <button key={who.id} type="button" role="option" aria-selected={i === at} className={`menu-item filter-menu-item w-full ${i === at ? "is-sub-open" : ""}`} onMouseEnter={() => setPick(i)} onMouseDown={(e) => e.preventDefault()} onClick={() => choose(who)}>
                <span className="truncate">{who.name}</span>
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
