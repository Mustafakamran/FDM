import { useRef, useState } from "react";
import { Check, ChevronDown, Loader2 } from "lucide-react";
import { create } from "zustand";
import type { StatusOption } from "../lib/tauri/projects";
import { loadJson, saveJson } from "../lib/persisted";
import { PlainPopover } from "./ui/PlainPopover";

/** Notion's own colours for its status dots. */
export const COLORS: Record<string, string> = {
  default: "#9b9a97", gray: "#9b9a97", brown: "#a0704f", orange: "#d9730d", yellow: "#cb912f",
  green: "#448361", blue: "#337ea9", purple: "#9065b0", pink: "#c14c8a", red: "#d44c47",
};

const KEY = "notion_statuses_v1";
/** The database's statuses, remembered so lists can colour them before a card is read. */
export const useStatuses = create<{ list: StatusOption[]; remember: (l: StatusOption[]) => void }>((set) => ({
  list: loadJson<StatusOption[]>(KEY, []),
  remember: (list) => {
    if (!list.length) return;
    saveJson(KEY, list);
    set({ list });
  },
}));
const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/** A card's progress as Notion shows it: a coloured dot and the name. */
export function StatusPill({ name, children }: { name: string; children?: React.ReactNode }) {
  const color = COLORS[useStatuses((s) => s.list.find((o) => same(o.name, name)))?.color ?? "default"] ?? COLORS.default;
  return (
    <span className="inline-flex h-[24px] max-w-full items-center gap-1.5 rounded-full px-2.5 text-[12px] font-medium text-[var(--ink)]" style={{ background: `color-mix(in srgb, ${color} 18%, transparent)` }}>
      <span className="h-[7px] w-[7px] shrink-0 rounded-full" style={{ background: color }} />
      <span className="truncate">{name.trim() || "No status"}</span>
      {children}
    </span>
  );
}

/** The pill as a dropdown of every status, grouped the way Notion groups them. */
export function StatusSelect({ value, onChange, label, busy = false, align }: { align?: "left" | "right"; value: string; onChange: (name: string) => void; label: string; busy?: boolean }) {
  const list = useStatuses((s) => s.list);
  const ref = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  if (!list.length) return <StatusPill name={value} />;
  const groups = [...new Set(list.map((o) => o.group))];
  return (
    <>
      <button ref={ref} disabled={busy} onClick={() => setOpen((o) => !o)} aria-haspopup="listbox" aria-expanded={open} aria-label={`${label}: ${value.trim() || "No status"}`} className="focus-accent max-w-full rounded-full transition-opacity hover:opacity-80">
        <StatusPill name={value}>{busy ? <Loader2 size={12} className="shrink-0 animate-spin" /> : <ChevronDown size={12} className="-mr-0.5 shrink-0 text-[var(--mut)]" />}</StatusPill>
      </button>
      <PlainPopover anchorRef={ref} open={open} onClose={() => setOpen(false)} width={232} align={align} className="p-2">
        <div role="listbox" aria-label={label}>
          {groups.map((g) => (
            <div key={g} className="pb-1 last:pb-0">
              {g && <div className="px-2 pb-1 pt-1.5 text-[11.5px] text-[var(--mut)]">{g}</div>}
              {list.filter((o) => o.group === g).map((o) => (
                <button
                  key={o.name}
                  role="option"
                  aria-selected={same(o.name, value)}
                  onClick={() => {
                    setOpen(false);
                    if (!same(o.name, value)) onChange(o.name);
                  }}
                  className="flex h-[30px] w-full items-center gap-2 rounded-[var(--r-sm)] px-2 text-left text-[13px] text-[var(--ink-soft)] hover:bg-[var(--hover)] hover:text-[var(--ink)]"
                >
                  <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: COLORS[o.color] ?? COLORS.default }} />
                  <span className="min-w-0 flex-1 truncate">{o.name.trim()}</span>
                  {same(o.name, value) && <Check size={14} className="shrink-0 text-[var(--acc)]" />}
                </button>
              ))}
            </div>
          ))}
        </div>
      </PlainPopover>
    </>
  );
}
