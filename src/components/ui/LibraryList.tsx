import { useMemo, useState, type ReactNode } from "react";
import { Download, FolderOpen, RefreshCw, Search, Trash2 } from "lucide-react";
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
}

export interface LibraryGroup {
  key: string;
  /** Section label, e.g. "Photographybyrafay" or "Google Drive links". */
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
}

/**
 * The Files screen's list look for collections that aren't folders in one account - Shared Links,
 * Shared Drives: a filter box, sections ("Folders · 353"-style), rows with Name / Account / Type,
 * hover actions, double-click to open, right-click menu, and a details panel for the selected row.
 */
export function LibraryList({ groups, toolbar, emptyFilter = "Nothing matches." }: { groups: LibraryGroup[]; toolbar?: ReactNode; emptyFilter?: string }) {
  const [q, setQ] = useState("");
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
    { label: "Download everything", icon: Download, onClick: it.onDownload },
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
          <div className="lib-row lib-head" role="presentation">
            <span>Name</span>
            <span className="hidden md:block">Account</span>
            <span>Type</span>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto pb-2" role="grid" aria-label="Items">
            {shown.map((g) => (
              <section key={g.key} role="rowgroup" aria-label={g.label}>
                <div className="lib-section">
                  <span className="min-w-0 truncate">{g.title}</span>
                  <span className="text-[var(--faint)]">· {g.loading ? "…" : g.items.length}</span>
                  <span className="flex-1" />
                  {g.onRefresh && (
                    <button onClick={g.onRefresh} aria-label={`Refresh ${g.label}`} data-tip="Refresh" className="icon-btn h-7 w-7">
                      <RefreshCw size={14} className={g.refreshing ? "animate-spin" : ""} />
                    </button>
                  )}
                </div>
                {g.loading && g.items.length === 0
                  ? [0, 1, 2].map((i) => (
                      <div key={i} className="lib-row">
                        <span className="flex items-center gap-3">
                          <span className="skeleton h-[26px] w-[26px] rounded-[6px]" />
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
                          className={`lib-row group cursor-pointer ${selectedId === it.id ? "is-selected" : ""}`}
                        >
                          <span className="flex min-w-0 items-center gap-3">
                            <span className="shrink-0">{it.icon}</span>
                            <span className="min-w-0 truncate font-medium text-[var(--ink)]">{it.name}</span>
                            <span className="ml-auto hidden shrink-0 items-center gap-0.5 pl-2 group-hover:flex group-focus-within:flex">
                              <RowAct label={`Open ${it.name}`} tip="Open" onClick={it.onOpen}>
                                <FolderOpen size={14} />
                              </RowAct>
                              <RowAct label={`Download ${it.name}`} tip="Download everything" onClick={it.onDownload}>
                                <Download size={14} />
                              </RowAct>
                              {it.onRemove && (
                                <RowAct label={`Remove ${it.name}`} tip={it.removeLabel ?? "Remove"} onClick={it.onRemove} danger>
                                  <Trash2 size={14} />
                                </RowAct>
                              )}
                            </span>
                          </span>
                          <span className="hidden truncate text-[var(--mut)] md:block">{it.account}</span>
                          <span className="truncate text-[var(--mut)]">{it.type}</span>
                        </div>
                      ))}
              </section>
            ))}
          </div>
        </div>

        <aside aria-label="Details" className="ui-panel hidden w-[300px] shrink-0 flex-col p-5 lg:flex">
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
                <div className="flex justify-between gap-3">
                  <dt className="text-[var(--mut)]">Type</dt>
                  <dd className="truncate text-[var(--ink)]">{selected.type}</dd>
                </div>
                <div className="flex justify-between gap-3">
                  <dt className="text-[var(--mut)]">Account</dt>
                  <dd className="truncate text-[var(--ink)]">{selected.account}</dd>
                </div>
              </dl>
              <div className="mt-6 flex flex-col gap-2">
                <button className="btn primary justify-center" onClick={selected.onDownload}>
                  <Download size={14} /> Download everything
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
