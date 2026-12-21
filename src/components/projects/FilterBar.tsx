import { useMemo, useRef, useState } from "react";
import { Briefcase, Calendar, CalendarCheck, CalendarDays, Check, ChevronDown, CircleDashed, HardDrive, ListFilter, Plus, Search, Trash2, User, Users, type LucideIcon } from "lucide-react";
import { DATE_RANGES, choicesFor, filterActive, isDateProp, type Filter, type FilterOp, type FilterProp } from "../../lib/projects/filters";
import { PlainPopover } from "../ui/PlainPopover";
import { StatusPill, useStatuses } from "../NotionStatus";
import { shortDay, type Row } from "./model";

const PROPS: Array<{ id: FilterProp; label: string; icon: LucideIcon }> = [
  { id: "progress", label: "Progress", icon: CircleDashed },
  { id: "client", label: "Client", icon: Briefcase },
  { id: "manager", label: "Account manager", icon: Users },
  { id: "assignee", label: "Assignee", icon: User },
  { id: "drive", label: "Hard drive", icon: HardDrive },
  { id: "date", label: "Date", icon: Calendar },
  { id: "start", label: "Start date", icon: CalendarDays },
  { id: "approved", label: "Approved date", icon: CalendarCheck },
];
const propOf = (id: FilterProp) => PROPS.find((p) => p.id === id)!;
const OPS: Array<{ id: FilterOp; label: string }> = [
  { id: "is", label: "is" }, { id: "not", label: "is not" }, { id: "empty", label: "is empty" }, { id: "filled", label: "is not empty" },
];

const unused = (filters: Filter[]) => PROPS.filter((p) => !filters.some((f) => f.prop === p.id));

/** The filter button in the bar, like Notion's: shows or hides the row of filters. Coloured while they narrow something. */
export function FilterToggle({ filters, open, onOpen }: { filters: Filter[]; open: boolean; onOpen: (o: boolean) => void }) {
  const label = open ? "Hide filters" : "Show filters";
  return (
    <button type="button" className={`icon-btn ${filters.some(filterActive) ? "!text-[var(--acc)]" : ""} ${open ? "on" : ""}`} aria-label={label} data-tip={label} aria-expanded={open} onClick={() => onOpen(!open)}>
      <ListFilter size={16} />
    </button>
  );
}

/** Adds a filter: what it's about, from a list. */
function AddFilter({ filters, onAdd }: { filters: Filter[]; onAdd: (p: FilterProp) => void }) {
  const ref = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const left = unused(filters);
  if (!left.length) return null;
  return (
    <>
      <button ref={ref} type="button" className={`filter-btn shrink-0 ${open ? "is-open" : ""}`} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        <Plus size={13} /> Filter
      </button>
      <PlainPopover anchorRef={ref} open={open} onClose={() => setOpen(false)} width={210} align="left" className="p-[5px]">
        <div role="menu" aria-label="Filter by">
          {left.map((p) => (
            <button key={p.id} role="menuitem" className="menu-item filter-menu-item w-full" onClick={() => { setOpen(false); onAdd(p.id); }}>
              <span className="filter-menu-icon"><p.icon size={14} /></span> {p.label}
            </button>
          ))}
        </div>
      </PlainPopover>
    </>
  );
}

/** The filters in use, one chip each, like Notion's. A project has to pass all of them. */
export function FilterChips({ rows, filters, onChange, opened, onOpened, children }: {
  rows: Row[];
  filters: Filter[];
  onChange: (f: Filter[]) => void;
  /** The chip whose options are open. */
  opened: FilterProp | null;
  onOpened: (p: FilterProp | null) => void;
  /** Shown after "Clear all". */
  children?: React.ReactNode;
}) {
  return (
    <div className="fold-in flex shrink-0 flex-wrap items-center gap-1.5" role="group" aria-label="Filters">
      {filters.map((f) => (
        <Chip
          key={f.prop}
          f={f}
          rows={rows}
          open={opened === f.prop}
          onOpen={(o) => onOpened(o ? f.prop : null)}
          onChange={(next) => onChange(filters.map((x) => (x.prop === f.prop ? next : x)))}
          onRemove={() => { onOpened(null); onChange(filters.filter((x) => x.prop !== f.prop)); }}
        />
      ))}
      <AddFilter filters={filters} onAdd={(prop) => { onChange([...filters, { prop, op: "is", values: [] }]); onOpened(prop); }} />
      {filters.length > 0 && <button type="button" className="filter-btn" onClick={() => { onOpened(null); onChange([]); }}>Clear all</button>}
      {children}
    </div>
  );
}

function Chip({ f, rows, open, onOpen, onChange, onRemove }: { f: Filter; rows: Row[]; open: boolean; onOpen: (o: boolean) => void; onChange: (f: Filter) => void; onRemove: () => void }) {
  const ref = useRef<HTMLButtonElement>(null);
  const statuses = useStatuses((s) => s.list);
  const choices = useMemo(() => (isDateProp(f.prop) ? [] : choicesFor(f.prop, rows, statuses)), [f.prop, rows, statuses]);
  const { label, icon: Icon } = propOf(f.prop);
  const said = summary(f, (v) => choices.find((c) => c.value === v)?.label ?? v);
  return (
    <>
      <button ref={ref} type="button" className={`filter-btn filter-chip ${filterActive(f) ? "is-on" : ""} ${open ? "is-open" : ""}`} aria-haspopup="dialog" aria-expanded={open} onClick={() => onOpen(!open)}>
        <Icon size={13} className="shrink-0" />
        <span className="truncate">{label}{said && `: ${said}`}</span>
        <ChevronDown size={12} className={`shrink-0 opacity-60 transition-transform duration-150 ${open ? "rotate-180" : ""}`} />
      </button>
      <PlainPopover anchorRef={ref} open={open} onClose={() => onOpen(false)} width={280} align="left" className="!overflow-hidden">
        <Editor f={f} label={label} choices={choices} onChange={onChange} onRemove={onRemove} />
      </PlainPopover>
    </>
  );
}

function summary(f: Filter, name: (v: string) => string): string {
  if (f.op === "empty") return "empty";
  if (f.op === "filled") return "not empty";
  if (!filterActive(f)) return "";
  const not = f.op === "not" ? "not " : "";
  if (isDateProp(f.prop)) {
    if (f.values[0] !== "custom") return not + (DATE_RANGES.find((r) => r.id === f.values[0])?.label ?? "");
    return not + (f.from && f.to ? `${shortDay(f.from)} to ${shortDay(f.to)}` : f.from ? `from ${shortDay(f.from)}` : `up to ${shortDay(f.to)}`);
  }
  return not + (f.values.length > 2 ? `${name(f.values[0])} +${f.values.length - 1}` : f.values.map(name).join(", "));
}

function Editor({ f, label, choices, onChange, onRemove }: { f: Filter; label: string; choices: ReturnType<typeof choicesFor>; onChange: (f: Filter) => void; onRemove: () => void }) {
  const [ops, setOps] = useState(false);
  const [q, setQ] = useState("");
  const pick = (vs: string[], on: boolean) => onChange({ ...f, values: on ? [...new Set([...f.values, ...vs])] : f.values.filter((v) => !vs.includes(v)) });
  const shown = choices.filter((c) => c.label.toLowerCase().includes(q.trim().toLowerCase()));
  const groups = [...new Set(shown.map((c) => c.group ?? ""))];
  const takesValues = f.op === "is" || f.op === "not";

  return (
    <div className="flex max-h-[min(460px,60vh)] flex-col" role="group" aria-label={`Filter by ${label}`}>
      <div className="flex items-center gap-1 px-3 pb-1.5 pt-2.5 text-[12.5px] text-[var(--mut)]">
        <span className="truncate">{label}</span>
        <button type="button" className="flex items-center gap-0.5 rounded-[var(--r-sm)] px-1 font-medium text-[var(--ink)] hover:bg-[var(--hover)]" aria-expanded={ops} aria-label={`Condition: ${OPS.find((o) => o.id === f.op)!.label}`} onClick={() => setOps(!ops)}>
          {OPS.find((o) => o.id === f.op)!.label} <ChevronDown size={12} className="opacity-60" />
        </button>
        <button type="button" className="icon-btn -my-1 -mr-1.5 ml-auto" aria-label={`Remove ${label} filter`} data-tip="Remove filter" onClick={onRemove}><Trash2 size={13} /></button>
      </div>
      {ops && (
        <div className="fold-in mx-[5px] mb-1 flex flex-col border-b border-[var(--line)] pb-1" role="radiogroup" aria-label="Condition">
          {OPS.map((o) => (
            <button key={o.id} type="button" role="radio" aria-checked={f.op === o.id} className="menu-item filter-menu-item w-full" onClick={() => { onChange({ ...f, op: o.id }); setOps(false); }}>
              <span className="flex-1">{o.label}</span> {f.op === o.id && <Check size={13} className="text-[var(--acc)]" />}
            </button>
          ))}
        </div>
      )}
      {takesValues && isDateProp(f.prop) && (
        <div className="min-h-0 flex-1 overflow-y-auto px-[5px] pb-[5px]">
          {DATE_RANGES.map((r) => (
            <button key={r.id} type="button" role="radio" aria-checked={f.values[0] === r.id} className="menu-item filter-menu-item w-full" onClick={() => onChange({ ...f, values: f.values[0] === r.id ? [] : [r.id] })}>
              <span className="flex-1">{r.label}</span> {f.values[0] === r.id && <Check size={13} className="text-[var(--acc)]" />}
            </button>
          ))}
          {f.values[0] === "custom" && (
            <div className="fold-in grid grid-cols-2 gap-2 px-2 pb-1.5 pt-1">
              {(["from", "to"] as const).map((k) => (
                <label key={k} className="flex min-w-0 flex-col gap-1 text-[11.5px] text-[var(--mut)]">
                  {k === "from" ? "From" : "To"}
                  <input type="date" className="field w-full !px-2 text-[12px]" value={f[k] ?? ""} onChange={(e) => onChange({ ...f, [k]: e.target.value || undefined })} />
                </label>
              ))}
            </div>
          )}
        </div>
      )}
      {takesValues && !isDateProp(f.prop) && (
        <>
          {choices.length > 8 && (
            <label className="relative mx-2 mb-1.5 flex items-center">
              <Search size={13} className="pointer-events-none absolute left-2.5 text-[var(--mut)]" />
              <input autoFocus className="field h-[32px] w-full !pl-8 text-[12.5px]" placeholder="Search" aria-label={`Search ${label.toLowerCase()}`} value={q} onChange={(e) => setQ(e.target.value)} />
            </label>
          )}
          <div className="min-h-0 flex-1 overflow-y-auto px-[5px] pb-[5px]">
            {shown.length === 0 && <p className="px-2 py-2 text-[12.5px] text-[var(--faint)]">{q ? "Nothing found" : "Nothing to pick from"}</p>}
            {groups.map((g) => {
              const list = shown.filter((c) => (c.group ?? "") === g);
              const all = list.every((c) => f.values.includes(c.value));
              return (
                <div key={g}>
                  {g && <Option on={all} part={list.some((c) => f.values.includes(c.value))} onClick={() => pick(list.map((c) => c.value), !all)}><span className="font-medium text-[var(--mut)]">{g}</span></Option>}
                  {list.map((c) => (
                    <Option key={c.value} on={f.values.includes(c.value)} inset={!!g} count={c.count} onClick={() => pick([c.value], !f.values.includes(c.value))}>
                      {f.prop === "progress" ? <StatusPill name={c.label} /> : <span className="truncate">{c.label}</span>}
                    </Option>
                  ))}
                </div>
              );
            })}
          </div>
        </>
      )}
    </div>
  );
}

function Option({ on, part = false, inset = false, count, onClick, children }: { on: boolean; part?: boolean; inset?: boolean; count?: number; onClick: () => void; children: React.ReactNode }) {
  return (
    <button type="button" role="checkbox" aria-checked={on ? true : part ? "mixed" : false} className={`menu-item filter-option w-full ${inset ? "pl-5" : ""}`} onClick={onClick}>
      <span className={`filter-box ${on ? "is-on" : part ? "is-part" : ""}`} aria-hidden>{on && <Check size={11} strokeWidth={3} />}</span>
      <span className="flex min-w-0 flex-1">{children}</span>
      {count !== undefined && <span className="tnum shrink-0 text-[11.5px] text-[var(--faint)]">{count}</span>}
    </button>
  );
}
