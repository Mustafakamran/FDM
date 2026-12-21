import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { ArrowLeft, ArrowRight, BookmarkPlus, ChevronDown, Pencil, RotateCcw, Save, Trash2 } from "lucide-react";
import { movePreset, placePreset, sameFilters, type Preset, type Presets } from "../../lib/projects/presets";
import { filterActive, type Filter } from "../../lib/projects/filters";
import { useToasts } from "../../store/toast";
import { ContextMenu, type MenuItem } from "../ui/ContextMenu";
import { PlainPopover } from "../ui/PlainPopover";

const NAME_MAX = 40;

const GAP = 4;
const MORE_W = 74;
/** How far the pointer goes before a press becomes a drag. */
const DRAG_PX = 5;
const SETTLE_MS = 180;
interface Drag { id: string; from: number; to: number; dx: number; w: number; settling: boolean }

/** Which place a tab dragged this far is over: it takes a neighbour's once it covers half of it. Pure. */
export function dropAt(boxes: { left: number; width: number }[], from: number, dx: number): number {
  const left = boxes[from].left + dx;
  const right = left + boxes[from].width;
  let to = from;
  while (to < boxes.length - 1 && right > boxes[to + 1].left + boxes[to + 1].width / 2) to++;
  while (to > 0 && left < boxes[to - 1].left + boxes[to - 1].width / 2) to--;
  return to;
}

/** How many presets show beside "All projects" (the first width) in this much room; the rest go under "more". Pure. */
export function tabsThatFit([all = 0, ...tabs]: number[], room: number): number {
  const upTo = (n: number) => tabs.slice(0, n).reduce((w, t) => w + t + GAP, all + 2);
  if (room <= 0 || upTo(tabs.length) <= room) return tabs.length;
  let n = tabs.length - 1;
  while (n > 1 && upTo(n) + GAP + MORE_W > room) n--;
  return Math.max(1, n);
}

/** The user's saved filters as tabs, like Notion's views. */
export function PresetTabs({ presets, filters, onPresets, onFilters }: {
  presets: Presets;
  filters: Filter[];
  onPresets: (p: Presets) => void;
  onFilters: (f: Filter[]) => void;
}) {
  const [menu, setMenu] = useState<{ x: number; y: number; id: string } | null>(null);
  const [naming, setNaming] = useState<string | null>(null);
  const row = useRef<HTMLDivElement>(null);
  const namingRef = useRef<HTMLElement | null>(null);
  const latest = useRef(presets);
  latest.current = presets;
  const { list, active } = presets;
  const [drag, setDrag] = useState<Drag | null>(null);
  const [more, setMore] = useState(false);
  const moreRef = useRef<HTMLButtonElement>(null);
  const sizer = useRef<HTMLDivElement>(null);
  const [fit, setFit] = useState(Infinity);
  useLayoutEffect(() => {
    const el = row.current;
    if (!el || !sizer.current) return;
    const measure = () => {
      const widths = [...sizer.current!.children].map((c) => (c as HTMLElement).offsetWidth);
      setFit(tabsThatFit(widths, el.clientWidth));
    };
    measure();
    const size = new ResizeObserver(measure);
    size.observe(el);
    return () => size.disconnect();
  }, [list, active]);

  const tabOf = (id: string) => row.current?.querySelector<HTMLElement>(`[data-preset="${id}"]`) ?? null;
  const pick = (p: Preset | null) => {
    onFilters(p?.filters ?? []);
    onPresets({ list, active: p?.id ?? null });
  };
  const remove = (p: Preset) => {
    const at = list.indexOf(p);
    onPresets({ list: list.filter((x) => x !== p), active: active === p.id ? null : active });
    if (active === p.id) onFilters([]);
    useToasts.getState().push(
      <>
        Deleted “{p.name}”
        <button className="toast-action ml-2" onClick={() => restore(p, at)}>Undo</button>
      </>,
      "success",
    );
  };
  const restore = (p: Preset, at: number) => {
    const now = latest.current;
    if (now.list.some((x) => x.id === p.id)) return;
    onPresets({ ...now, list: [...now.list.slice(0, at), p, ...now.list.slice(at)] });
  };
  const items = (p: Preset): MenuItem[] => {
    const at = list.indexOf(p);
    const changed = p.id === active && !sameFilters(filters, p.filters);
    return [
      ...(changed ? [
        { label: "Save changes", icon: Save, onClick: () => onPresets(withFilters(presets, filters)) },
        { label: "Undo changes", icon: RotateCcw, onClick: () => onFilters(p.filters) },
      ] : []),
      { label: "Rename", icon: Pencil, separator: changed, onClick: () => { namingRef.current = tabOf(p.id) ?? moreRef.current; setNaming(p.id); } },
      { label: "Move left", icon: ArrowLeft, disabled: at === 0, onClick: () => onPresets({ list: movePreset(list, p.id, -1), active }) },
      { label: "Move right", icon: ArrowRight, disabled: at === list.length - 1, onClick: () => onPresets({ list: movePreset(list, p.id, 1), active }) },
      { label: "Delete", icon: Trash2, danger: true, separator: true, onClick: () => remove(p) },
    ];
  };
  const named = list.find((p) => p.id === naming);
  const open = menu && list.find((p) => p.id === menu.id);
  // The open one is always in view: it takes the last place when it wouldn't fit.
  const at = list.findIndex((p) => p.id === active);
  const inView = list.slice(0, fit);
  if (at >= fit && fit > 0) inView[fit - 1] = list[at];
  const hidden = list.filter((p) => !inView.includes(p));
  const views = inView.map((p) => p.id);
  const stop = useRef<(() => void) | null>(null);
  useEffect(() => () => stop.current?.(), []);
  // Dragged with the pointer, not HTML drag and drop, which the app's window keeps for files.
  const press = (e: React.PointerEvent<HTMLElement>, id: string) => {
    if (e.button !== 0 || drag || views.length < 2) return;
    const x0 = e.clientX;
    const boxes = views.map((v) => tabOf(v)!.getBoundingClientRect());
    const from = views.indexOf(id);
    let to = from;
    let live = false;
    const move = (ev: PointerEvent) => {
      const dx = ev.clientX - x0;
      if (!live && Math.abs(dx) < DRAG_PX) return;
      live = true;
      to = dropAt(boxes, from, dx);
      setDrag({ id, from, to, dx, w: boxes[from].width, settling: false });
    };
    const off = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", cancel);
      window.removeEventListener("blur", cancel);
      window.removeEventListener("keydown", key, true);
      stop.current = null;
    };
    const land = (at: number) => {
      off();
      if (!live) return;
      // Glides into its place first, then the order changes with nothing left to move.
      const passed = at > from ? boxes.slice(from + 1, at + 1) : boxes.slice(at, from);
      const dx = passed.reduce((n, b) => n + b.width + GAP, 0) * (at > from ? 1 : -1);
      setDrag({ id, from, to: at, dx, w: boxes[from].width, settling: true });
      const t = window.setTimeout(() => {
        stop.current = null;
        setDrag(null);
        if (at === from) return;
        const now = latest.current;
        onPresets({ ...now, list: placePreset(now.list, id, views[at], at > from ? "after" : "before") });
      }, SETTLE_MS);
      stop.current = () => window.clearTimeout(t);
    };
    const up = () => {
      if (live) {
        // The release also clicks the tab; a drag is not a click.
        const swallow = (ev: MouseEvent) => ev.stopPropagation();
        window.addEventListener("click", swallow, { capture: true, once: true });
        window.setTimeout(() => window.removeEventListener("click", swallow, true));
      }
      land(to);
    };
    const cancel = () => land(from);
    const key = (ev: KeyboardEvent) => {
      if (ev.key !== "Escape" || !live) return;
      ev.preventDefault();
      ev.stopPropagation();
      cancel();
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", cancel);
    window.addEventListener("blur", cancel);
    window.addEventListener("keydown", key, true);
    stop.current = off;
  };
  const styleOf = (i: number): React.CSSProperties | undefined => {
    if (!drag) return;
    const glide = `transform ${SETTLE_MS}ms var(--side-ease)`;
    if (i === drag.from) return { transform: `translateX(${drag.dx}px)`, transition: drag.settling ? glide : "none", zIndex: 1, position: "relative" };
    const by = i > drag.from && i <= drag.to ? -1 : i < drag.from && i >= drag.to ? 1 : 0;
    return { transform: `translateX(${by * (drag.w + GAP)}px)`, transition: glide };
  };
  const none = !active && !filters.some(filterActive);

  return (
    <div ref={row} className="relative flex min-w-0 flex-1 items-center gap-1 overflow-hidden p-px" role="group" aria-label="Filter presets">
      {/* Every tab at its full width, never seen: what's measured to know how many fit. */}
      <div ref={sizer} className="pointer-events-none invisible absolute left-0 top-0 flex h-0 gap-1 overflow-hidden" aria-hidden>
        <span className="filter-btn preset-tab">All projects</span>
        {list.map((p) => <span key={p.id} className="filter-btn preset-tab"><span className="truncate">{p.name}</span>{p.id === active && <ChevronDown size={12} />}</span>)}
      </div>
      <button type="button" className={`filter-btn preset-tab shrink-0 ${none ? "is-current" : ""}`} aria-pressed={none} onClick={() => pick(null)}>All projects</button>
      {inView.map((p, i) => {
        const on = p.id === active;
        return (
          <button
            key={p.id}
            type="button"
            data-preset={p.id}
            style={styleOf(i)}
            onPointerDown={(e) => press(e, p.id)}
            className={`filter-btn preset-tab ${drag?.id === p.id ? "is-lifted" : ""} ${on ? "is-current" : "shrink-0"}`}
            aria-pressed={on}
            aria-haspopup={on ? "menu" : undefined}
            onClick={(e) => {
              if (!on) return pick(p);
              const r = e.currentTarget.getBoundingClientRect();
              setMenu({ x: r.left - 2, y: r.bottom + 4, id: p.id });
            }}
            onContextMenu={(e) => { e.preventDefault(); setMenu({ x: e.clientX, y: e.clientY, id: p.id }); }}
          >
            <span className="truncate">{p.name}</span>
            {on && <ChevronDown size={12} className="-mr-0.5 shrink-0 opacity-60" />}
          </button>
        );
      })}
      {hidden.length > 0 && (
        <button ref={moreRef} type="button" className={`filter-btn shrink-0 ${more ? "is-open" : ""}`} aria-haspopup="menu" aria-expanded={more} onClick={() => setMore((m) => !m)}>{hidden.length} more…</button>
      )}
      <PlainPopover anchorRef={moreRef} open={more && hidden.length > 0} onClose={() => setMore(false)} width={220} align="left" className="p-[5px]">
        <div role="menu" aria-label="More presets">
          {hidden.map((p) => (
            <button key={p.id} role="menuitem" className="menu-item filter-menu-item w-full" onClick={() => { setMore(false); pick(p); }} onContextMenu={(e) => { e.preventDefault(); setMore(false); setMenu({ x: e.clientX, y: e.clientY, id: p.id }); }}>
              <span className="truncate">{p.name}</span>
            </button>
          ))}
        </div>
      </PlainPopover>
      {menu && open && <ContextMenu x={menu.x} y={menu.y} items={items(open)} onClose={() => setMenu(null)} />}
      {named && (
        <NamePopover
          key={named.id}
          anchorRef={namingRef}
          start={named.name}
          title="Rename preset"
          action="Rename"
          onClose={() => setNaming(null)}
          onName={(name) => onPresets({ list: list.map((p) => (p === named ? { ...p, name } : p)), active })}
        />
      )}
    </div>
  );
}

/** The open preset with these filters in place of its own. */
const withFilters = (p: Presets, filters: Filter[]): Presets => ({ ...p, list: p.list.map((x) => (x.id === p.active ? { ...x, filters: filters.filter(filterActive) } : x)) });

/** After the filter chips: keep them as a new preset, or in the one that's open once they differ from it. */
export function SavePreset({ presets, filters, onPresets }: { presets: Presets; filters: Filter[]; onPresets: (p: Presets) => void }) {
  const ref = useRef<HTMLButtonElement>(null);
  const [naming, setNaming] = useState(false);
  const open = presets.list.find((p) => p.id === presets.active);
  const kept = filters.filter(filterActive);
  if (!kept.length || (open && sameFilters(open.filters, kept))) return null;
  return (
    <>
      {open && (
        <button type="button" className="filter-btn !text-[var(--acc)]" onClick={() => onPresets(withFilters(presets, filters))}>
          <Save size={13} className="shrink-0" /> <span className="truncate">Save to {open.name}</span>
        </button>
      )}
      <button ref={ref} type="button" className={`filter-btn ${naming ? "is-open" : ""}`} aria-haspopup="dialog" aria-expanded={naming} onClick={() => setNaming((n) => !n)}>
        <BookmarkPlus size={13} className="shrink-0" /> {open ? "Save as new" : "Save as preset"}
      </button>
      {naming && (
        <NamePopover
          anchorRef={ref}
          start=""
          title="New preset"
          action="Save"
          onClose={() => setNaming(false)}
          onName={(name) => {
            const id = `p${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
            onPresets({ list: [...presets.list, { id, name, filters: kept }], active: id });
          }}
        />
      )}
    </>
  );
}

function NamePopover({ anchorRef, start, title, action, onName, onClose }: { anchorRef: RefObject<HTMLElement | null>; start: string; title: string; action: string; onName: (name: string) => void; onClose: () => void }) {
  const [name, setName] = useState(start);
  const clean = name.trim().replace(/\s+/g, " ");
  return (
    <PlainPopover anchorRef={anchorRef} open onClose={onClose} width={260} align="left" className="p-3">
      <form className="flex flex-col gap-2" aria-label={title} onSubmit={(e) => { e.preventDefault(); if (!clean) return; onName(clean); onClose(); }}>
        <label className="flex flex-col gap-1.5 text-[12.5px] text-[var(--mut)]">
          {title}
          <input autoFocus className="field w-full" placeholder="Name" maxLength={NAME_MAX} value={name} onFocus={(e) => e.target.select()} onChange={(e) => setName(e.target.value)} />
        </label>
        <button type="submit" className="btn primary self-end" disabled={!clean}>{action}</button>
      </form>
    </PlainPopover>
  );
}
