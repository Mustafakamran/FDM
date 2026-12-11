import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Check, ChevronDown, ChevronRight } from "lucide-react";

/** One choice; `group` starts a small heading above it (e.g. "Dropbox"). */
export interface FilterOption {
  value: string;
  label: string;
  icon?: React.ReactNode;
  group?: string;
  /** A row that opens a submenu of these (e.g. Shared Drives ›) instead of being chosen. */
  children?: FilterOption[];
}

/** Every choosable option, submenus included. */
function flat(options: FilterOption[]): FilterOption[] {
  return options.flatMap((o) => (o.children ? flat(o.children) : [o]));
}

/**
 * A quiet filter button (icon + label, no outline) that opens FDM's own menu. Shows the
 * chosen option in the accent colour while it narrows something. The menu is drawn above
 * everything (so a pop-up like search can't clip it) and marked `data-popover`, which the
 * search box treats as part of itself - picking an option doesn't close the search.
 */
export function FilterMenu({
  label,
  icon,
  value,
  options,
  on,
  onChange,
}: {
  label: string;
  icon: React.ReactNode;
  value: string;
  options: FilterOption[];
  on: boolean;
  onChange: (v: string) => void;
}) {
  const btnRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const subRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [sub, setSub] = useState<{ index: number; left: number; top: number } | null>(null);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  const current = flat(options).find((o) => o.value === value)?.label ?? label;
  const openSub = (index: number, el: HTMLElement) => {
    const r = el.getBoundingClientRect();
    const w = 220;
    const left = r.right + 4 + w > window.innerWidth ? r.left - w - 4 : r.right + 4;
    setSub({ index, left, top: Math.max(8, r.top - 5) });
  };
  const choose = (v: string) => {
    onChange(v);
    setOpen(false);
    setSub(null);
  };

  useLayoutEffect(() => {
    if (!open || !btnRef.current) return;
    const r = btnRef.current.getBoundingClientRect();
    setPos({ left: r.left, top: r.bottom + 6 });
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const down = (e: MouseEvent) => {
      const t = e.target as Node;
      if (menuRef.current?.contains(t) || subRef.current?.contains(t) || btnRef.current?.contains(t)) return;
      setOpen(false);
      setSub(null);
    };
    // Esc closes just this menu (captured first, so it doesn't also close the search).
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        e.preventDefault();
        setOpen(false);
        setSub(null);
        btnRef.current?.focus();
      }
    };
    document.addEventListener("mousedown", down, true);
    document.addEventListener("keydown", key, true);
    return () => {
      document.removeEventListener("mousedown", down, true);
      document.removeEventListener("keydown", key, true);
    };
  }, [open]);

  return (
    <>
      <button
        ref={btnRef}
        type="button"
        className={`filter-btn ${on ? "is-on" : ""} ${open ? "is-open" : ""}`}
        onClick={() => {
          setOpen((o) => !o);
          setSub(null);
        }}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`${label}: ${current}`}
      >
        {icon}
        <span className="truncate">{on ? current : label}</span>
        <ChevronDown size={12} className={`shrink-0 opacity-60 transition-transform duration-150 ${open ? "rotate-180" : ""}`} />
      </button>
      {open &&
        pos &&
        createPortal(
          <div ref={menuRef} data-popover role="menu" className="filter-menu" style={{ left: pos.left, top: pos.top }}>
            {options.map((o, i) => (
              <div key={o.value}>
                {o.group && o.group !== options[i - 1]?.group && <div className="filter-menu-group">{o.group}</div>}
                {o.children ? (
                  <button
                    role="menuitem"
                    aria-haspopup="menu"
                    aria-expanded={sub?.index === i}
                    className={`menu-item filter-menu-item ${sub?.index === i ? "is-sub-open" : ""}`}
                    onMouseEnter={(e) => openSub(i, e.currentTarget)}
                    onClick={(e) => openSub(i, e.currentTarget)}
                  >
                    {o.icon && <span className="filter-menu-icon">{o.icon}</span>}
                    <span className="flex-1 truncate">{o.label}</span>
                    {o.children.some((c) => c.value === value) && <Check size={13} className="text-[var(--acc)]" />}
                    <ChevronRight size={13} className="text-[var(--faint)]" />
                  </button>
                ) : (
                  <button
                    role="menuitemradio"
                    aria-checked={o.value === value}
                    className="menu-item filter-menu-item"
                    onMouseEnter={() => setSub(null)}
                    onClick={() => choose(o.value)}
                  >
                    {o.icon && <span className="filter-menu-icon">{o.icon}</span>}
                    <span className="flex-1 truncate">{o.label}</span>
                    {o.value === value && <Check size={13} className="text-[var(--acc)]" />}
                  </button>
                )}
              </div>
            ))}
          </div>,
          document.body,
        )}
      {open &&
        sub &&
        options[sub.index]?.children &&
        createPortal(
          <div ref={subRef} data-popover role="menu" className="filter-menu" style={{ left: sub.left, top: sub.top, minWidth: 200 }}>
            {options[sub.index].children!.map((c) => (
              <button key={c.value} role="menuitemradio" aria-checked={c.value === value} className="menu-item filter-menu-item" onClick={() => choose(c.value)}>
                {c.icon && <span className="filter-menu-icon">{c.icon}</span>}
                <span className="flex-1 truncate">{c.label}</span>
                {c.value === value && <Check size={13} className="text-[var(--acc)]" />}
              </button>
            ))}
          </div>,
          document.body,
        )}
    </>
  );
}
