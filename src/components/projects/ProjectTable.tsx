import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Check, ChevronDown, ChevronUp, SlidersHorizontal } from "lucide-react";
import { sortRows, type Sort, type SortKey } from "../../lib/projects/views";
import { COLUMNS, DEFAULT_SETUP, clampWidth, moveColumn, slideColumns, shownColumns, widthOf, type ColumnId, type ColumnSetup } from "../../lib/projects/columns";
import { displayDriveName } from "../../lib/projects/couples";
import { dedupeLinks } from "../../lib/projects/links";
import { loadJson, saveJson } from "../../lib/persisted";
import { openNotionLink } from "../../lib/tauri/commands";
import { useProjects } from "../../store/projects";
import { MenuMore, StatusPill } from "../NotionStatus";
import { People } from "../ui/Avatar";
import { CopyButton } from "../ui/CopyText";
import { PaneGlyph } from "../ui/PaneGlyph";
import { PlainPopover } from "../ui/PlainPopover";
import { PlatformIcon, platformOf } from "./LinkChip";
import { ReviewButton } from "./ReviewButton";
import { STEPS, ago, shortDay, type Row } from "./model";

const SORT_KEY = "projects_table_sort";
/** How long a dropped column takes to slide into place (matches .is-settling). */
const SETTLE_MS = 170;
/** How far the pointer goes before a press on a column's name moves the column. */
const DRAG_PX = 5;
const ROW_H = 40;
/** Rows drawn beyond what's in view, so scrolling never shows a gap. */
const SPARE = 12;
const TITLE = Object.fromEntries(STEPS.map((s) => [s.id, s.title]));

/** Where a column is while one is being dragged. */
const SLIDE = Object.fromEntries(COLUMNS.map((c) => [c.id, { "--m": `var(--m-${c.id}, 0px)` }])) as unknown as Record<ColumnId, React.CSSProperties>;
const slide = (id: ColumnId) => SLIDE[id];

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
  const wrap = useRef<HTMLDivElement>(null);
  const [scrolled, setScrolled] = useState(false);
  /** The column being moved (its cells ride above the others'). */
  const [moving, setMoving] = useState<ColumnId | null>(null);
  // Only the rows in view are drawn: hundreds of projects with every column would make dragging stutter.
  const [view, setView] = useState({ first: 0, count: Infinity });
  const measure = useCallback(() => {
    const el = wrap.current;
    if (!el || !el.clientHeight) return;
    const first = Math.max(0, Math.floor(el.scrollTop / ROW_H / 4) * 4 - SPARE);
    const count = Math.ceil(el.clientHeight / ROW_H) + SPARE * 2 + 4;
    setView((v) => (v.first === first && v.count === count ? v : { first, count }));
  }, []);
  useLayoutEffect(() => {
    measure();
    if (typeof ResizeObserver === "undefined" || !wrap.current) return;
    const ro = new ResizeObserver(measure);
    ro.observe(wrap.current);
    return () => ro.disconnect();
  }, [measure, rows.length]);
  const shown = sorted.slice(view.first, view.first + view.count);
  const stop = useRef<(() => void) | null>(null);
  /** Finishes a column that's still settling, at once. */
  const settle = useRef<(() => void) | null>(null);
  useEffect(() => () => {
    stop.current?.();
    settle.current?.();
  }, []);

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

  /**
   * Drag a column by its name: the whole column lifts and follows the pointer, and the others slide out
   * of its way as it passes them. Everything moves through CSS variables, so no row is redrawn.
   */
  const startMove = (e: React.PointerEvent, id: ColumnId) => {
    if (e.button !== 0 || id === "name") return;
    const el = table.current!;
    const box = wrap.current!;
    const widths = ids.map((c) => ({ id: c, w: widthOf(setup, c) }));
    const grab = e.clientX - el.getBoundingClientRect().left;
    const from = e.clientX;
    let at = e.clientX;
    let frame = 0;
    let state: ReturnType<typeof slideColumns> | null = null;
    const place = (s: ReturnType<typeof slideColumns>) => {
      for (const c of ids) el.style.setProperty(`--m-${c}`, `${s.shift[c] ?? 0}px`);
    };
    const update = () => {
      // Measured each time: the table itself moves when it scrolls.
      state = slideColumns(widths, id, at - el.getBoundingClientRect().left - grab);
      place(state);
    };
    const tick = () => {
      const r = box.getBoundingClientRect();
      const left = r.left + widths[0].w;
      const by = at > r.right - 48 ? 10 : at < left + 24 && at > left - 60 ? -10 : 0;
      if (by) {
        const was = box.scrollLeft;
        box.scrollLeft += by;
        if (box.scrollLeft !== was) update();
      }
      frame = requestAnimationFrame(tick);
    };
    track(
      (ev) => {
        at = ev.clientX;
        if (!state) {
          if (Math.abs(at - from) < DRAG_PX) return;
          setMoving(id);
          document.body.style.cursor = "grabbing";
          frame = requestAnimationFrame(tick);
        }
        update();
      },
      (ok) => {
        cancelAnimationFrame(frame);
        if (!state) return;
        // Letting go also clicks the name; a drag doesn't sort.
        const swallow = (ev: MouseEvent) => ev.stopPropagation();
        window.addEventListener("click", swallow, { capture: true, once: true });
        setTimeout(() => window.removeEventListener("click", swallow, true), 0);
        // The column settles into its place, then the new order takes over without a jump.
        const end = ok ? state : slideColumns(widths, id, 0);
        el.classList.add("is-settling");
        place({ ...end, shift: { ...end.shift, [id]: end.settle } });
        const finish = () => {
          window.clearTimeout(timer);
          settle.current = null;
          el.classList.remove("is-settling");
          for (const c of ids) el.style.removeProperty(`--m-${c}`);
          setMoving(null);
          if (end.before !== id) onSetup(moveColumn(setup, id, end.before));
        };
        const timer = window.setTimeout(finish, SETTLE_MS);
        settle.current = finish;
      },
      "",
    );
  };

  return (
    <div ref={wrap} data-keep="projects:table" role="region" aria-label="Project list" className={`proj-table-wrap ${scrolled ? "is-scrolled" : ""}`} onScroll={(e) => { setScrolled(e.currentTarget.scrollLeft > 0); measure(); }}>
      {moving && <style>{`.proj-table.is-moving .proj-tr > [data-c="${moving}"]{z-index:2;transition:none;background:var(--panel);box-shadow:var(--shadow-col)}.proj-table.is-settling .proj-tr > [data-c="${moving}"]{transition:transform ${SETTLE_MS}ms var(--side-ease)}`}</style>}
      <div ref={table} className={`proj-table ${moving ? "is-moving" : ""}`} role="table" aria-label="Projects" aria-rowcount={rows.length + 1} style={{ "--cols": template(setup), "--cols-w": `${total(setup)}px` } as React.CSSProperties}>
        <div className="proj-tr is-head" role="row">
          {columns.map((c) => {
            const on = !!c.sort && sort.key === c.sort;
            return (
              <div key={c.id} role="columnheader" data-col={c.id} data-c={c.id} style={slide(c.id)} aria-sort={on ? (sort.desc ? "descending" : "ascending") : undefined} onPointerDown={(e) => startMove(e, c.id)}>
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
        {view.first > 0 && <div style={{ height: view.first * ROW_H }} aria-hidden />}
        {shown.map((r) => <TableRow key={r.p.id} row={r} columns={ids} selected={r.p.id === selectedId} onSelect={onSelect} />)}
        {sorted.length > view.first + shown.length && <div style={{ height: (sorted.length - view.first - shown.length) * ROW_H }} aria-hidden />}
      </div>
    </div>
  );
}

/** Columns the menu lists before "Show more". */
const COLUMNS_SHORT = 6;

/** Which columns show, and back to how the table started. */
export function ColumnsMenu({ setup, onSetup }: { setup: ColumnSetup; onSetup: (s: ColumnSetup) => void }) {
  const ref = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [all, setAll] = useState(false);
  const ids = setup.order.filter((id) => id !== "name");
  const shown = all || ids.length <= COLUMNS_SHORT + 1 ? ids : ids.slice(0, COLUMNS_SHORT);
  return (
    <>
      <button ref={ref} type="button" className={`icon-btn shrink-0 ${open ? "on" : ""}`} aria-label="Columns" data-tip="Columns" aria-haspopup="menu" aria-expanded={open} onClick={() => { setAll(false); setOpen((o) => !o); }}>
        <SlidersHorizontal size={15} />
      </button>
      <PlainPopover anchorRef={ref} open={open} onClose={() => setOpen(false)} width={210} className="p-[5px]">
        <div role="menu" aria-label="Columns">
          {shown.map((id) => {
            const on = !setup.hidden.includes(id);
            return (
              <button key={id} role="menuitemcheckbox" aria-checked={on} className="menu-item filter-option w-full" onClick={() => onSetup({ ...setup, hidden: on ? [...setup.hidden, id] : setup.hidden.filter((x) => x !== id) })}>
                <span className={`filter-box ${on ? "is-on" : ""}`} aria-hidden>{on && <Check size={11} strokeWidth={3} />}</span>
                {COLUMNS.find((c) => c.id === id)!.label}
              </button>
            );
          })}
          {shown.length < ids.length && <MenuMore n={ids.length - shown.length} onClick={() => setAll(true)} />}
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
      {columns.map((id) => <div key={id} role="cell" data-c={id} style={slide(id)}>{CELL[id](row)}{id === "name" && !selected && (
        // The row opens it too; this says so, like Notion's.
        <button type="button" tabIndex={-1} className="row-open" aria-label={`Open ${p.name}`} onClick={(e) => { e.stopPropagation(); onSelect(p.id); }}><PaneGlyph side="right" open size={14} /> Open</button>
      )}</div>)}
    </div>
  );
});

const text = (s: string | undefined, tip?: string) => (s ? <span className="truncate" data-tip={tip}>{s}</span> : null);
const people = (names: string[] = []) => <People names={names} />;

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
