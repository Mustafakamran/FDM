import { memo, useMemo, useState } from "react";
import { ChevronDown, ChevronUp } from "lucide-react";
import { sortRows, type Sort, type SortKey } from "../../lib/projects/views";
import { displayDriveName } from "../../lib/projects/couples";
import { dedupeLinks } from "../../lib/projects/links";
import { loadJson, saveJson } from "../../lib/persisted";
import { openNotionLink } from "../../lib/tauri/commands";
import { useProjects } from "../../store/projects";
import { StatusPill } from "../NotionStatus";
import { CopyButton } from "../ui/CopyText";
import { PlatformIcon, platformOf } from "./LinkChip";
import { STEPS, ago, type Row } from "./model";

const SORT_KEY = "projects_table_sort";

const COLUMNS: Array<{ label: string; key?: SortKey; descFirst?: boolean }> = [
  { label: "Project", key: "name" },
  { label: "Client", key: "client" },
  { label: "Stage", key: "stage" },
  { label: "Notion status" },
  { label: "Links" },
  { label: "Drive", key: "drive" },
  { label: "Account manager", key: "manager" },
  { label: "Last review", key: "review", descFirst: true },
  { label: "Edited", key: "edited", descFirst: true },
];

const TITLE = Object.fromEntries(STEPS.map((s) => [s.id, s.title]));

/** Every project as one line of a table. A column's name sorts by it; a second click turns it round. */
export function ProjectTable({ rows, selectedId, onSelect }: { rows: Row[]; selectedId: string | null; onSelect: (id: string) => void }) {
  const [sort, setSortState] = useState<Sort>(() => loadJson<Sort>(SORT_KEY, { key: "stage", desc: false }));
  const sorted = useMemo(() => sortRows(rows, sort), [rows, sort]);
  const setSort = (key: SortKey, descFirst = false) => {
    const next = sort.key === key ? { key, desc: !sort.desc } : { key, desc: descFirst };
    setSortState(next);
    saveJson(SORT_KEY, next);
  };

  return (
    <div className="proj-table" role="table" aria-label="Projects" aria-rowcount={rows.length + 1}>
      <div className="proj-tr is-head" role="row">
        {COLUMNS.map((c) => {
          const on = !!c.key && sort.key === c.key;
          return (
            <div key={c.label} role="columnheader" aria-sort={on ? (sort.desc ? "descending" : "ascending") : undefined}>
              {c.key ? (
                <button className={on ? "on" : ""} onClick={() => setSort(c.key!, c.descFirst)}>
                  <span className="truncate">{c.label}</span>
                  {on && (sort.desc ? <ChevronDown size={13} /> : <ChevronUp size={13} />)}
                </button>
              ) : (
                <span className="truncate">{c.label}</span>
              )}
            </div>
          );
        })}
      </div>
      {sorted.map((r) => <TableRow key={r.p.id} row={r} selected={r.p.id === selectedId} onSelect={onSelect} />)}
    </div>
  );
}

const TableRow = memo(function TableRow({ row, selected, onSelect }: { row: Row; selected: boolean; onSelect: (id: string) => void }) {
  const { p, presence, review, state } = row;
  const stored = useProjects((s) => s.sources[p.id]);
  const links = useMemo(() => stored ?? dedupeLinks([...p.rawLinks, ...p.briefLinks]), [stored, p.rawLinks, p.briefLinks]);
  const drive = presence[0];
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
      <div role="cell" className="gap-1 text-[var(--ink)]">
        <span className="truncate font-medium">{p.name}</span>
        <CopyButton text={p.name} label="Copy project name" className="on-hover" />
      </div>
      <div role="cell"><span className="truncate">{p.client}</span></div>
      <div role="cell">
        <span className={`truncate ${state.note ? "text-[var(--warn)]" : ""}`} data-tip={state.note?.text}>{TITLE[row.stage]}</span>
      </div>
      <div role="cell"><StatusPill name={row.orphanStatus ?? p.progress} /></div>
      <div role="cell" className="gap-0.5">
        {links.slice(0, 3).map((u) => (
          <button
            key={u}
            type="button"
            className="proj-tlink"
            aria-label={`Open ${platformOf(u).label} link`}
            data-tip={`Open ${platformOf(u).label}`}
            onClick={(e) => {
              e.stopPropagation();
              void openNotionLink(u);
            }}
          >
            <PlatformIcon url={u} size={13} />
          </button>
        ))}
        {links.length > 3 && <span className="pl-1 text-[11.5px] text-[var(--faint)]">+{links.length - 3}</span>}
      </div>
      <div role="cell" className="gap-2">
        {drive && (
          <>
            <span aria-hidden className="h-[7px] w-[7px] shrink-0 rounded-full" style={drive.state === "on" ? { background: "var(--ok)" } : { boxShadow: "inset 0 0 0 1.5px var(--faint)" }} />
            <span className="truncate" data-tip={drive.state === "on" ? "Footage found" : drive.state === "offline" ? "Not connected" : "Footage not confirmed"}>
              {displayDriveName(drive.drive)}{presence.length > 1 ? ` +${presence.length - 1}` : ""}
            </span>
          </>
        )}
      </div>
      <div role="cell"><span className="truncate">{p.accountManagerNames[0]}</span></div>
      <div role="cell">
        {review && <span className="truncate" data-tip={review.file}>{review.kind === "approved" ? "Approved" : "Revisions"} {ago(new Date(review.at).toISOString())}</span>}
      </div>
      <div role="cell"><span className="truncate">{p.lastEdited ? ago(p.lastEdited) : ""}</span></div>
    </div>
  );
});
