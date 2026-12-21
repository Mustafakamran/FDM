import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { canDrag, canDropOn } from "../../lib/projects/views";
import type { Stage } from "../../lib/projects/state";
import { dedupeLinks } from "../../lib/projects/links";
import { useProjects } from "../../store/projects";
import { Avatar } from "../ui/Avatar";
import { CopyButton } from "../ui/CopyText";
import { StatusPill } from "../NotionStatus";
import { ReviewButton, hasWork } from "./ReviewButton";
import { ActionButton } from "./ActionButton";
import { PresenceList } from "./PresenceList";
import { moveToStage } from "./moveCard";
import { useKept } from "../../lib/kept";
import { STEPS, type Row } from "./model";

/** Cards a column starts with; a long one shows the rest when asked. */
const FIRST = 30;
/** How far the pointer goes before a press becomes a drag. */
const DRAG_PX = 6;

interface Drag { row: Row; x: number; y: number; dx: number; dy: number; w: number; over: Stage | null }

/**
 * Projects as cards in a column per stage. Dragging a card to another column changes its Notion
 * status; only the columns people decide (With the editor to Approved) take one. Pointer events, not
 * HTML drag and drop, which the app's window keeps for files.
 */
export function ProjectBoard({ byStep, selectedId, onSelect, onChooseDrive }: {
  byStep: Record<Stage, Row[]>;
  selectedId: string | null;
  onSelect: (id: string) => void;
  onChooseDrive: (r: Row) => void;
}) {
  const [drag, setDrag] = useState<Drag | null>(null);
  const [all, setAll] = useKept<Partial<Record<Stage, boolean>>>("projects:board-all", {});
  const board = useRef<HTMLDivElement>(null);
  const stop = useRef<(() => void) | null>(null);
  useEffect(() => () => stop.current?.(), []);

  const press = useCallback((e: React.PointerEvent<HTMLElement>, row: Row) => {
    if (e.button !== 0 || !canDrag(row) || (e.target as Element).closest("button, a, input")) return;
    const card = e.currentTarget.getBoundingClientRect();
    const from = { x: e.clientX, y: e.clientY };
    let live: Drag | null = null;
    let frame = 0;
    const columnAt = (x: number, y: number): Stage | null => {
      const s = document.elementFromPoint(x, y)?.closest<HTMLElement>("[data-stage]")?.dataset.stage as Stage | undefined;
      return s && s !== row.stage && canDropOn(s) ? s : null;
    };
    // Near the board's edge it scrolls, so a column that's out of view can be reached.
    const tick = () => {
      const el = board.current;
      if (live && el) {
        const r = el.getBoundingClientRect();
        const by = live.x < r.left + 60 ? -12 : live.x > r.right - 60 ? 12 : 0;
        if (by) {
          el.scrollLeft += by;
          live = { ...live, over: columnAt(live.x, live.y) };
          setDrag(live);
        }
      }
      frame = requestAnimationFrame(tick);
    };
    const move = (ev: PointerEvent) => {
      if (!live) {
        if (Math.hypot(ev.clientX - from.x, ev.clientY - from.y) < DRAG_PX) return;
        frame = requestAnimationFrame(tick);
        document.body.classList.add("is-dragging-card");
      }
      live = { row, x: ev.clientX, y: ev.clientY, dx: from.x - card.left, dy: from.y - card.top, w: card.width, over: columnAt(ev.clientX, ev.clientY) };
      setDrag(live);
    };
    const end = () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", end);
      window.removeEventListener("blur", end);
      window.removeEventListener("keydown", key, true);
      document.body.classList.remove("is-dragging-card");
      stop.current = null;
      setDrag(null);
    };
    const up = () => {
      const d = live;
      end();
      if (!d) return;
      // The release also clicks the card it lands on; a drag is not a click.
      const swallow = (ev: MouseEvent) => ev.stopPropagation();
      window.addEventListener("click", swallow, { capture: true, once: true });
      setTimeout(() => window.removeEventListener("click", swallow, true), 0);
      if (d.over) void moveToStage(row.p, d.over);
    };
    const key = (ev: KeyboardEvent) => {
      if (ev.key !== "Escape" || !live) return;
      ev.stopPropagation();
      end();
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", end);
    window.addEventListener("blur", end);
    window.addEventListener("keydown", key, true);
    stop.current = end;
  }, []);

  return (
    <div ref={board} data-keep="projects:board" className="proj-board" role="region" aria-label="Project board">
      {STEPS.map((s) => {
        const list = byStep[s.id];
        const shown = all[s.id] ? list : list.slice(0, FIRST);
        const no = drag && drag.row.stage !== s.id && !canDropOn(s.id);
        return (
          <section key={s.id} data-stage={s.id} aria-label={`${s.title}, ${list.length}`} className={`proj-col ${drag?.over === s.id ? "is-over" : ""} ${no ? "is-closed" : ""} ${list.length === 0 ? "is-empty" : ""}`}>
            <header>
              <h2 className="truncate">{s.title}</h2>
              <span className="tnum">{list.length}</span>
            </header>
            <div className="proj-col-cards" data-keep={`projects:board:${s.id}`}>
              {shown.map((r) => (
                <BoardCard key={r.p.id} row={r} selected={r.p.id === selectedId} lifted={drag?.row.p.id === r.p.id} onSelect={onSelect} onChooseDrive={onChooseDrive} onPress={press} />
              ))}
              {list.length > shown.length && (
                <button className="proj-col-more" onClick={() => setAll((a) => ({ ...a, [s.id]: true }))}>Show {list.length - shown.length} more</button>
              )}
            </div>
          </section>
        );
      })}
      {drag && createPortal(
        <div className="proj-card is-ghost" style={{ width: drag.w, transform: `translate(${drag.x - drag.dx}px, ${drag.y - drag.dy}px)` }} aria-hidden>
          <CardText row={drag.row} />
        </div>,
        document.body,
      )}
    </div>
  );
}

function CardText({ row: { p } }: { row: Row }) {
  return (
    <>
      <div className="flex min-w-0 items-start gap-1">
        <span className="line-clamp-2 min-w-0 text-[13px] font-medium leading-snug text-[var(--ink)]">{p.name}</span>
        <CopyButton text={p.name} label="Copy project name" className="on-hover" />
      </div>
      <div className="flex min-w-0 items-center gap-1.5 text-[12px] text-[var(--mut)]">
        <span className="truncate">{p.client || "No client"}</span>
        {p.assigneeNames?.[0] && <><Avatar name={p.assigneeNames[0]} size={16} /><span className="truncate">{p.assigneeNames[0]}</span></>}
      </div>
    </>
  );
}

/** Stages whose column doesn't already say the Notion status. */
const VARIED: Stage[] = ["on-drive", "editor", "finished"];

const BoardCard = memo(function BoardCard({ row, selected, lifted, onSelect, onChooseDrive, onPress }: {
  row: Row;
  selected: boolean;
  lifted: boolean;
  onSelect: (id: string) => void;
  onChooseDrive: (r: Row) => void;
  onPress: (e: React.PointerEvent<HTMLElement>, row: Row) => void;
}) {
  const { p, entry, state, presence } = row;
  const stored = useProjects((s) => s.sources[p.id]);
  const sources = useMemo(() => stored ?? dedupeLinks([...p.rawLinks, ...p.briefLinks]), [stored, p.rawLinks, p.briefLinks]);
  const footage = row.stage === "download" || row.stage === "fdm" || row.stage === "on-drive";
  const action = state.action.kind !== "none" && state.action.kind !== "on-drive";
  return (
    <div
      role="button"
      tabIndex={0}
      aria-label={`${p.name}, ${p.client || "no client"}`}
      aria-pressed={selected}
      data-project={p.id}
      data-copy={p.name}
      className={`proj-card focus-accent ${selected ? "is-selected" : ""} ${lifted ? "is-lifted" : ""} ${canDrag(row) ? "can-drag" : ""}`}
      onPointerDown={(e) => onPress(e, row)}
      onClick={() => onSelect(p.id)}
      onKeyDown={(e) => {
        if (e.target !== e.currentTarget || (e.key !== "Enter" && e.key !== " ")) return;
        e.preventDefault();
        onSelect(p.id);
      }}
    >
      <CardText row={row} />
      {VARIED.includes(row.stage) && <div className="mt-0.5 flex"><StatusPill name={row.orphanStatus ?? p.progress} /></div>}
      {footage && presence.length > 0 && <PresenceList presence={presence} compact target={row.stage === "download"} />}
      {state.note && <div className="truncate text-[11.5px] text-[var(--warn)]">{state.note.text}</div>}
      {!action && hasWork(row) && (row.stage === "review" || row.stage === "revision") && <div className="mt-1 flex"><ReviewButton row={row} /></div>}
      {action && <div className="mt-1 flex"><ActionButton action={state.action} p={p} entry={entry} sources={sources} onChooseDrive={() => onChooseDrive(row)} /></div>}
    </div>
  );
});
