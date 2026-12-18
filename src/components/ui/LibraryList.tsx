import { copyAndTell } from "./CopyText";
import { useMemo, useState, type ReactNode } from "react";
import { Copy, ChevronDown, ChevronRight, Download, FolderOpen, RefreshCw, Search, Trash2 } from "lucide-react";
import { ContextMenu, type MenuItem } from "./ContextMenu";

/** One row: a folder-like thing you can open and download (a Shared Link, a Shared Drive). */
export interface LibraryItem {
  id: string;
  name: string;
  /** Small icon for the row (≈26px). */
  icon: ReactNode;
  /** Big icon for the details panel (≈64px). */
  bigIcon: ReactNode;
  /** Second line under the name, and the "Account" column. */
  account: string;
  /** "Type" column, e.g. "Dropbox link", "Shared Drive". */
  type: string;
  onOpen: () => void;
  onDownload: () => void;
  onRemove?: () => void;
  removeLabel?: string;
  /** Values for custom columns, by column key. */
  cells?: Record<string, ReactNode>;
  /** Shown right after the name (e.g. a status badge). */
  badge?: ReactNode;
  /** Not looked at yet: an accent dot before the name. */
  fresh?: boolean;
  /** Already dealt with (opened): row is quieter. */
  dim?: boolean;
  /** Extra right-click items, after Open / Download. */
  menu?: MenuItem[];
  /** Details-panel facts (default: Type and Account). */
  details?: { k: string; v: ReactNode }[];
  downloadLabel?: string;
}

/** A custom column (after Name). Defaults to Account + Type. */
export interface LibraryColumn {
  key: string;
  label: string;
  /** CSS grid track, e.g. "140px". */
  width: string;
  align?: "right";
  /** Hide on narrow windows. */
  wide?: boolean;
}

export interface LibraryGroup {
  key: string;
  /** Section label, e.g. "Photographybynorthgate" or "Google Drive links". */
  title: ReactNode;
  /** Plain-text name of the section (for screen readers). */
  label: string;
  items: LibraryItem[];
  /** Still loading the first time: skeleton rows. */
  loading?: boolean;
  /** Spinning refresh button on the section header. */
  onRefresh?: () => void;
  refreshing?: boolean;
  empty?: string;
  /** Chips after the title (counts, sizes). */
  extra?: ReactNode;
  /** Buttons on the right of the header, shown on hover. */
  actions?: ReactNode;
  /** Click the header to fold the group. */
  collapsible?: boolean;
  /** A heading above this group when it starts a new part ("Your drives", "Shared with me"). */
  section?: string;
}

const DEFAULT_COLUMNS: LibraryColumn[] = [
  { key: "account", label: "Account", width: "minmax(140px,240px)", wide: true },
  { key: "type", label: "Type", width: "140px" },
];

/**
 * The Files screen's list look for collections that aren't folders in one account - Shared Links,
 * Shared Drives: a filter box, sections ("Folders · 353"-style), rows with Name / Account / Type,
 * hover actions, double-click to open, right-click menu, and a details panel for the selected row.
 */
export function LibraryList({
  groups,
  toolbar,
  emptyFilter = "Nothing matches.",
  columns = DEFAULT_COLUMNS,
}: {
  groups: LibraryGroup[];
  toolbar?: ReactNode;
  emptyFilter?: string;
  columns?: LibraryColumn[];
}) {
  const [q, setQ] = useState("");
  const [folded, setFolded] = useState<Set<string>>(() => new Set());
  const toggleFold = (k: string) =>
    setFolded((prev) => {
      const n = new Set(prev);
      if (n.has(k)) n.delete(k);
      else n.add(k);
      return n;
    });
  const gridStyle = { "--lib-cols": `minmax(0,1fr) ${columns.map((c) => c.width).join(" ")}`, "--lib-cols-narrow": `minmax(0,1fr) ${columns.filter((c) => !c.wide).map((c) => c.width).join(" ")}` } as React.CSSProperties;
  const cell = (it: LibraryItem, c: LibraryColumn) => (c.key === "account" ? it.account : c.key === "type" ? it.type : it.cells?.[c.key]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number; item: LibraryItem } | null>(null);

  const query = q.trim().toLowerCase();
  const shown = useMemo(
    () =>
      groups.map((g) => ({
        ...g,
        items: query ? g.items.filter((i) => i.name.toLowerCase().includes(query) || i.account.toLowerCase().includes(query)) : g.items,
      })),
    [groups, query],
  );
  const all = groups.flatMap((g) => g.items);
  const selected = all.find((i) => i.id === selectedId) ?? null;
  const total = all.length;
  const matches = shown.reduce((n, g) => n + g.items.length, 0);

  const menuItems = (it: LibraryItem): MenuItem[] => [
    { label: "Open", icon: FolderOpen, onClick: it.onOpen },
    { label: it.downloadLabel ?? "Download everything", icon: Download, onClick: it.onDownload },
    ...(it.menu ?? []),
    { label: "Copy name", icon: Copy, separator: true, onClick: () => copyAndTell(it.name) },
    ...(it.onRemove ? [{ label: it.removeLabel ?? "Remove", icon: Trash2, danger: true, separator: true, onClick: it.onRemove }] : []),
  ];

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-[12px]">
      <div className="flex shrink-0 items-center gap-2">
        <label className="relative flex w-[260px] items-center">
          <Search size={13} className="pointer-events-none absolute left-2.5 text-[var(--mut)]" />
          <input type="search" aria-label="Filter" placeholder="Filter by name or account" value={q} onChange={(e) => setQ(e.target.value)} className="field w-full !pl-8" />
        </label>
        <span className="text-[12px] text-[var(--faint)]">{query ? `${matches} of ${total}` : `${total} total`}</span>
        <span className="flex-1" />
        {toolbar}
      </div>

      <div className="flex min-h-0 flex-1 gap-[14px]">
        <div className="ui-panel flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
          <div className="lib-row lib-head" role="presentation" style={gridStyle}>
            <span>Name</span>
            {columns.map((c) => (
              <span key={c.key} className={`${c.wide ? "hidden md:block" : ""} ${c.align === "right" ? "text-right" : ""}`}>
                {c.label}
              </span>
            ))}
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto pb-2" role="grid" aria-label="Items">
            {shown.map((g, gi) => (
              <section key={g.key} role="rowgroup" aria-label={g.label}>
                {g.section && g.section !== shown[gi - 1]?.section && <div className="lib-part">{g.section}</div>}
                <div className="lib-section group/head">
                  {g.collapsible ? (
                    <button onClick={() => toggleFold(g.key)} aria-expanded={!folded.has(g.key)} aria-label={`${folded.has(g.key) ? "Expand" : "Collapse"} ${g.label}`} className="-ml-1 grid h-5 w-5 shrink-0 place-items-center text-[var(--faint)]">
                      {folded.has(g.key) ? <ChevronRight size={14} /> : <ChevronDown size={14} />}
                    </button>
                  ) : null}
                  <span className="min-w-0 truncate">{g.title}</span>
                  {g.extra ?? <span className="text-[var(--faint)]">· {g.loading ? "…" : g.items.length}</span>}
                  <span className="flex-1" />
                  {g.actions && <span className="flex items-center gap-0.5 opacity-0 transition-opacity group-hover/head:opacity-100">{g.actions}</span>}
                  {g.onRefresh && (
                    <button onClick={g.onRefresh} aria-label={`Refresh ${g.label}`} data-tip="Refresh" className="icon-btn h-7 w-7">
                      <RefreshCw size={14} className={g.refreshing ? "animate-spin" : ""} />
                    </button>
                  )}
                </div>
                {folded.has(g.key) ? null : g.loading && g.items.length === 0
                  ? [0, 1, 2].map((i) => (
                      <div key={i} className="lib-row" style={gridStyle}>
                        <span className="flex items-center gap-3">
                          <span className="skeleton h-[26px] w-[26px] rounded-[calc(6px*var(--r-scale))]" />
                          <span className="skeleton h-3 w-40 rounded" />
                        </span>
                      </div>
                    ))
                  : g.items.length === 0
                    ? <div className="px-5 py-3 text-[12.5px] text-[var(--faint)]">{query ? emptyFilter : (g.empty ?? "Nothing here.")}</div>
                    : g.items.map((it) => (
                        <div
                          key={it.id}
                          role="row"
                          aria-label={it.name}
                          aria-selected={selectedId === it.id}
                          tabIndex={0}
                          onClick={() => setSelectedId(it.id)}
                          onDoubleClick={it.onOpen}
                          onKeyDown={(e) => e.key === "Enter" && it.onOpen()}
                          onContextMenu={(e) => {
                            e.preventDefault();
                            setSelectedId(it.id);
                            setMenu({ x: e.clientX, y: e.clientY, item: it });
                          }}
                          style={gridStyle}
                          className={`lib-row group cursor-pointer ${selectedId === it.id ? "is-selected" : ""} ${it.dim ? "is-dim" : ""}`}
                        >
                          <span className="flex min-w-0 items-center gap-3">
                            <span className="relative shrink-0">
                              {it.icon}
                              {it.fresh && <span className="lib-fresh" aria-label="New" />}
                            </span>
                            <span className="min-w-0 truncate font-medium text-[var(--ink)]">{it.name}</span>
                            {it.badge}
                            <span className="ml-auto hidden shrink-0 items-center gap-0.5 pl-2 group-hover:flex group-focus-within:flex">
                              <RowAct label={`Open ${it.name}`} tip="Open" onClick={it.onOpen}>
                                <FolderOpen size={14} />
                              </RowAct>
                              <RowAct label={`Download ${it.name}`} tip={it.downloadLabel ?? "Download everything"} onClick={it.onDownload}>
                                <Download size={14} />
                              </RowAct>
                              {it.onRemove && (
                                <RowAct label={`Remove ${it.name}`} tip={it.removeLabel ?? "Remove"} onClick={it.onRemove} danger>
                                  <Trash2 size={14} />
                                </RowAct>
                              )}
                            </span>
                          </span>
                          {columns.map((c) => (
                            <span key={c.key} className={`tnum truncate text-[var(--mut)] ${c.wide ? "hidden md:block" : ""} ${c.align === "right" ? "text-right" : ""}`}>
                              {cell(it, c)}
                            </span>
                          ))}
                        </div>
                      ))}
              </section>
            ))}
          </div>
        </div>

        <aside aria-label="Details" className="ui-panel side-panel hidden w-[300px] shrink-0 flex-col p-5 lg:flex">
          {selected ? (
            <>
              <div className="flex flex-col items-center gap-3 pt-4 text-center">
                {selected.bigIcon}
                <div className="min-w-0">
                  <div className="break-words text-[16px] font-semibold text-[var(--ink)]">{selected.name}</div>
                  <div className="mt-1 text-[12.5px] text-[var(--mut)]">{selected.account}</div>
                </div>
              </div>
              <dl className="mt-6 flex flex-col gap-2.5 text-[13px]">
                {(selected.details ?? [
                  { k: "Type", v: selected.type },
                  { k: "Account", v: selected.account },
                ]).map((d) => (
                  <div key={d.k} className="flex justify-between gap-3">
                    <dt className="shrink-0 text-[var(--mut)]">{d.k}</dt>
                    <dd className="tnum min-w-0 truncate text-right text-[var(--ink)]">{d.v}</dd>
                  </div>
                ))}
              </dl>
              <div className="mt-6 flex flex-col gap-2">
                <button className="btn primary justify-center" onClick={selected.onDownload}>
                  <Download size={14} /> {selected.downloadLabel ?? "Download everything"}
                </button>
                <button className="btn justify-center" onClick={selected.onOpen}>
                  <FolderOpen size={14} /> Open
                </button>
              </div>
            </>
          ) : (
            <div className="m-auto text-center text-[12.5px] text-[var(--faint)]">Select one to see its details</div>
          )}
        </aside>
      </div>

      {menu && <ContextMenu x={menu.x} y={menu.y} onClose={() => setMenu(null)} items={menuItems(menu.item)} />}
    </div>
  );
}

function RowAct({ label, tip, onClick, danger, children }: { label: string; tip: string; onClick: () => void; danger?: boolean; children: ReactNode }) {
  return (
    <button
      aria-label={label}
      data-tip={tip}
      onClick={(e) => {
        e.stopPropagation();
        onClick();
      }}
      onDoubleClick={(e) => e.stopPropagation()}
      className={`grid h-7 w-7 place-items-center rounded-[var(--r-sm)] text-[var(--faint)] hover:bg-[var(--soft)] ${danger ? "hover:text-[var(--err)]" : "hover:text-[var(--acc)]"}`}
    >
      {children}
    </button>
  );
}
