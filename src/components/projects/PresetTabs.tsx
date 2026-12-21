import { useRef, useState, type RefObject } from "react";
import { ArrowLeft, ArrowRight, BookmarkPlus, ChevronDown, Pencil, RotateCcw, Save, Trash2 } from "lucide-react";
import { movePreset, sameFilters, type Preset, type Presets } from "../../lib/projects/presets";
import { filterActive, type Filter } from "../../lib/projects/filters";
import { useToasts } from "../../store/toast";
import { ContextMenu, type MenuItem } from "../ui/ContextMenu";
import { PlainPopover } from "../ui/PlainPopover";

const NAME_MAX = 40;

/** The user's saved filters as tabs, like Notion's views. Nothing shows until one is saved. */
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
  if (!list.length) return null;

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
      { label: "Rename", icon: Pencil, separator: changed, onClick: () => { namingRef.current = tabOf(p.id); setNaming(p.id); } },
      { label: "Move left", icon: ArrowLeft, disabled: at === 0, onClick: () => onPresets({ list: movePreset(list, p.id, -1), active }) },
      { label: "Move right", icon: ArrowRight, disabled: at === list.length - 1, onClick: () => onPresets({ list: movePreset(list, p.id, 1), active }) },
      { label: "Delete", icon: Trash2, danger: true, separator: true, onClick: () => remove(p) },
    ];
  };
  const named = list.find((p) => p.id === naming);
  const open = menu && list.find((p) => p.id === menu.id);

  return (
    <div ref={row} className="flex shrink-0 flex-wrap items-center gap-1" role="group" aria-label="Filter presets">
      <button type="button" className={`filter-btn preset-tab ${!active && !filters.some(filterActive) ? "is-current" : ""}`} aria-pressed={!active && !filters.some(filterActive)} onClick={() => pick(null)}>All projects</button>
      {list.map((p) => {
        const on = p.id === active;
        return (
          <button
            key={p.id}
            type="button"
            data-preset={p.id}
            className={`filter-btn preset-tab ${on ? "is-current" : ""}`}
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
