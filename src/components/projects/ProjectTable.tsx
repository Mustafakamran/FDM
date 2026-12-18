import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Check, ChevronDown, ChevronUp, SlidersHorizontal } from "lucide-react";
import { sortRows, type Sort, type SortKey } from "../../lib/projects/views";
import { COLUMNS, DEFAULT_SETUP, clampWidth, moveColumn, shownColumns, widthOf, type ColumnId, type ColumnSetup } from "../../lib/projects/columns";
import { displayDriveName } from "../../lib/projects/couples";
import { dedupeLinks } from "../../lib/projects/links";
import { loadJson, saveJson } from "../../lib/persisted";
import { openNotionLink } from "../../lib/tauri/commands";
import { useProjects } from "../../store/projects";
import { StatusPill } from "../NotionStatus";
import { CopyButton } from "../ui/CopyText";
import { PlainPopover } from "../ui/PlainPopover";
import { PlatformIcon, platformOf } from "./LinkChip";
import { ReviewButton } from "./ReviewButton";
import { STEPS, ago, shortDay, type Row } from "./model";

const SORT_KEY = "projects_table_sort";
/** How far the pointer goes before a press on a column's name moves the column. */
const DRAG_PX = 5;
const TITLE = Object.fromEntries(STEPS.map((s) => [s.id, s.title]));

/** Every column's width, then a stretchy end so a wide window has no gap at the side. */
const template = (s: ColumnSetup) => `${shownColumns(s).map((c) => `${widthOf(s, c.id)}px`).join(" ")} minmax(0, 1fr)`;
const total = (s: ColumnSetup) => shownColumns(s).reduce((n, c) => n + widthOf(s, c.id), 0) + 16;

/**
 * Every project as one line of a table. A column's name sorts by it (a second click turns it round),
 * dragging the name moves the column, and dragging its right edge resizes it.
 */
export function ProjectTable({ rows, selectedId, onSelect, setup, onSetup }: {
  rows: Row[];
  selectedId: string | null;
  onSelect: (id: string) => void;
  setup: ColumnSetup;
  onSetup: (s: ColumnSetup) => void;
}) {
  const [sort, setSortState] = useState<Sort>(() => loadJson<Sort>(SORT_KEY, { key: "stage", desc: false }));
  const sorted = useMemo(() => sortRows(rows, sort), [rows, sort]);
  const columns = useMemo(() => shownColumns(setup), [setup]);
  const ids = useMemo(() => columns.map((c) => c.id), [columns]);
  const table = useRef<HTMLDivElement>(null);
  const head = useRef<HTMLDivElement>(null);
  const [scrolled, setScrolled] = useState(false);
  /** The column being moved, and the line where it would land. */
  const [move, setMove] = useState<{ id: ColumnId; before: ColumnId | null; x: number } | null>(null);
  const stop = useRef<(() => void) | null>(null);
  useEffect(() => () => stop.current?.(), []);

  const setSort = (key: SortKey, descFirst = false) => {
    const next = sort.key === key ? { key, desc: !sort.desc } : { key, desc: descFirst };
    setSortState(next);
    saveJson(SORT_KEY, next);
  };

  /** Follow the pointer until it's let go. `done(false)` when it was called off. */
  const track = (onMove: (e: PointerEvent) => void, done: (ok: boolean) => void, cursor: string) => {
    const end = (ok: boolean) => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", cancel);
      window.removeEventListener("blur", cancel);
      window.removeEventListener("keydown", key, true);
      document.body.style.cursor = "";
      stop.current = null;
      done(ok);
    };
    const up = () => end(true);
    const cancel = () => end(false);
    const key = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      end(false);
    };
    document.body.style.cursor = cursor;
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", cancel);
    window.addEventListener("blur", cancel);
    window.addEventListener("keydown", key, true);
    stop.current = cancel;
  };

  const startResize = (e: React.PointerEvent, id: ColumnId) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    const from = e.clientX;
    const was = widthOf(setup, id);
    let next = setup;
    const apply = (s: ColumnSetup) => {
      // Straight on the element: redrawing every row for each pixel would lag behind the pointer.
      table.current?.style.setProperty("--cols", template(s));
      table.current?.style.setProperty("--cols-w", `${total(s)}px`);
    };
    track(
      (ev) => {
        next = { ...setup, widths: { ...setup.widths, [id]: clampWidth(id, was + ev.clientX - from) } };
        apply(next);
      },
      (ok) => (ok && next !== setup ? onSetup(next) : apply(setup)),
      "col-resize",
    );
  };

  const startMove = (e: React.PointerEvent, id: ColumnId) => {
    if (e.button !== 0 || id === "name") return;
    const from = e.clientX;
    let at: { id: ColumnId; before: ColumnId | null; x: number } | null = null;
    track(
      (ev) => {
        if (!at && Math.abs(ev.clientX - from) < DRAG_PX) return;
        document.body.style.cursor = "grabbing";
        const left = table.current!.getBoundingClientRect().left;
        const cells = [...head.current!.querySelectorAll<HTMLElement>("[data-col]")].map((el) => ({ id: el.dataset.col as ColumnId, r: el.getBoundingClientRect() }));
        const rest = cells.filter((c) => c.id !== "name");
        const before = rest.find((c) => ev.clientX < c.r.left + c.r.width / 2) ?? null;
        const last = rest[rest.length - 1];
        at = { id, before: before?.id ?? null, x: (before ? before.r.left : last.r.right) - left };
        setMove(at);
      },
      (ok) => {
        setMove(null);
        if (!at) return;
        // Letting go also clicks the name; a drag doesn't sort.
        const swallow = (ev: MouseEvent) => ev.stopPropagation();
        window.addEventListener("click", swallow, { capture: true, once: true });
        setTimeout(() => window.removeEventListener("click", swallow, true), 0);
        if (ok && at.before !== id) onSetup(moveColumn(setup, id, at.before));
      },
      "",
    );
  };

  return (
    <div role="region" aria-label="Project list" className={`proj-table-wrap ${scrolled ? "is-scrolled" : ""}`} onScroll={(e) => setScrolled(e.currentTarget.scrollLeft > 0)}>
      <div ref={table} className="proj-table" role="table" aria-label="Projects" aria-rowcount={rows.length + 1} style={{ "--cols": template(setup), "--cols-w": `${total(setup)}px` } as React.CSSProperties}>
        <div ref={head} className="proj-tr is-head" role="row">
          {columns.map((c) => {
            const on = !!c.sort && sort.key === c.sort;
            return (
              <div key={c.id} role="columnheader" data-col={c.id} className={move?.id === c.id ? "is-moving" : ""} aria-sort={on ? (sort.desc ? "descending" : "ascending") : undefined} onPointerDown={(e) => startMove(e, c.id)}>
                {c.sort ? (
                  <button className={on ? "on" : ""} onClick={() => setSort(c.sort!, c.descFirst)}>
                    <span className="truncate">{c.label}</span>
                    {on && (sort.desc ? <ChevronDown size={13} className="shrink-0" /> : <ChevronUp size={13} className="shrink-0" />)}
                  </button>
                ) : (
                  <span className="truncate">{c.label}</span>
                )}
                <span
                  className="col-resize"
                  role="separator"
                  aria-orientation="vertical"
                  aria-label={`Resize ${c.label}`}
                  onPointerDown={(e) => startResize(e, c.id)}
                  onDoubleClick={() => onSetup({ ...setup, widths: { ...setup.widths, [c.id]: undefined } })}
                />
              </div>
            );
          })}
        </div>
        {sorted.map((r) => <TableRow key={r.p.id} row={r} columns={ids} selected={r.p.id === selectedId} onSelect={onSelect} />)}
        {move && <span className="col-drop" style={{ left: move.x }} aria-hidden />}
      </div>
    </div>
  );
}

/** Which columns show, and back to how the table started. */
export function ColumnsMenu({ setup, onSetup }: { setup: ColumnSetup; onSetup: (s: ColumnSetup) => void }) {
  const ref = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  return (
    <>
      <button ref={ref} type="button" className={`icon-btn shrink-0 ${open ? "on" : ""}`} aria-label="Columns" data-tip="Columns" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        <SlidersHorizontal size={15} />
      </button>
      <PlainPopover anchorRef={ref} open={open} onClose={() => setOpen(false)} width={210} className="p-[5px]">
        <div role="menu" aria-label="Columns">
          {setup.order.filter((id) => id !== "name").map((id) => {
            const on = !setup.hidden.includes(id);
            return (
              <button key={id} role="menuitemcheckbox" aria-checked={on} className="menu-item filter-option w-full" onClick={() => onSetup({ ...setup, hidden: on ? [...setup.hidden, id] : setup.hidden.filter((x) => x !== id) })}>
                <span className={`filter-box ${on ? "is-on" : ""}`} aria-hidden>{on && <Check size={11} strokeWidth={3} />}</span>
                {COLUMNS.find((c) => c.id === id)!.label}
              </button>
            );
          })}
          <button role="menuitem" className="menu-item filter-option mt-1 w-full border-t border-[var(--line)]" onClick={() => onSetup(DEFAULT_SETUP)}>Reset columns</button>
        </div>
      </PlainPopover>
    </>
  );
}

const TableRow = memo(function TableRow({ row, columns, selected, onSelect }: { row: Row; columns: ColumnId[]; selected: boolean; onSelect: (id: string) => void }) {
  const { p } = row;
  return (
    <div
      role="row"
      tabIndex={0}
      aria-selected={selected}
      data-project={p.id}
      data-copy={p.name}
      className={`proj-tr focus-accent ${selected ? "is-selected" : ""}`}
      onClick={() => onSelect(p.id)}
      onKeyDown={(e) => {
        if (e.target !== e.currentTarget || (e.key !== "Enter" && e.key !== " ")) return;
        e.preventDefault();
        onSelect(p.id);
      }}
    >
      {columns.map((id) => <div key={id} role="cell">{CELL[id](row)}</div>)}
    </div>
  );
});

const text = (s: string | undefined, tip?: string) => (s ? <span className="truncate" data-tip={tip}>{s}</span> : null);
const people = (names: string[] = []) => text(names.filter(Boolean).join(", "), names.length > 1 ? names.join(", ") : undefined);

const CELL: Record<ColumnId, (r: Row) => React.ReactNode> = {
  name: ({ p }) => (
    <span className="flex min-w-0 items-center gap-1 text-[var(--ink)]">
      <span className="truncate font-medium">{p.name}</span>
      <CopyButton text={p.name} label="Copy project name" className="on-hover" />
    </span>
  ),
  client: ({ p }) => text(p.client),
  stage: ({ stage, state }) => <span className={`truncate ${state.note ? "text-[var(--warn)]" : ""}`} data-tip={state.note?.text}>{TITLE[stage]}</span>,
  status: ({ p, orphanStatus }) => <StatusPill name={orphanStatus ?? p.progress} />,
  render: (r) => <ReviewButton row={r} small />,
  assignee: ({ p }) => people(p.assigneeNames),
  manager: ({ p }) => people(p.accountManagerNames),
  start: ({ p }) => text(shortDay(p.startDate)),
  approved: ({ p }) => text(shortDay(p.approvedDate)),
  drive: ({ presence }) => {
    const d = presence[0];
    return d ? (
      <span className="flex min-w-0 items-center gap-2">
        <span aria-hidden className="h-[7px] w-[7px] shrink-0 rounded-full" style={d.state === "on" ? { background: "var(--ok)" } : { boxShadow: "inset 0 0 0 1.5px var(--faint)" }} />
        <span className="truncate" data-tip={d.state === "on" ? "Footage found" : d.state === "offline" ? "Not connected" : "Footage not confirmed"}>
          {displayDriveName(d.drive)}{presence.length > 1 ? ` +${presence.length - 1}` : ""}
        </span>
      </span>
    ) : null;
  },
  links: (r) => <Links row={r} />,
  review: ({ review }) => review && <span className="truncate" data-tip={review.file}>{review.kind === "approved" ? "Approved" : "Revisions"} {ago(new Date(review.at).toISOString())}</span>,
  edited: ({ p }) => text(p.lastEdited ? ago(p.lastEdited) : ""),
};

function Links({ row: { p } }: { row: Row }) {
  const stored = useProjects((s) => s.sources[p.id]);
  const links = useMemo(() => stored ?? dedupeLinks([...p.rawLinks, ...p.briefLinks]), [stored, p.rawLinks, p.briefLinks]);
  const open = useCallback((e: React.MouseEvent, u: string) => {
    e.stopPropagation();
    void openNotionLink(u);
  }, []);
  return (
    <span className="flex min-w-0 items-center gap-0.5">
      {links.slice(0, 3).map((u) => (
        <button key={u} type="button" className="proj-tlink" aria-label={`Open ${platformOf(u).label} link`} data-tip={`Open ${platformOf(u).label}`} onClick={(e) => open(e, u)}>
          <PlatformIcon url={u} size={13} />
        </button>
      ))}
      {links.length > 3 && <span className="pl-1 text-[11.5px] text-[var(--faint)]">+{links.length - 3}</span>}
    </span>
  );
}
