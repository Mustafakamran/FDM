import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Check, ChevronDown } from "lucide-react";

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
  options: [string, string][];
  on: boolean;
  onChange: (v: string) => void;
}) {
  const btnRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  const current = options.find(([v]) => v === value)?.[1] ?? label;

  useLayoutEffect(() => {
    if (!open || !btnRef.current) return;
    const r = btnRef.current.getBoundingClientRect();
    setPos({ left: r.left, top: r.bottom + 6 });
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const down = (e: MouseEvent) => {
      const t = e.target as Node;
      if (menuRef.current?.contains(t) || btnRef.current?.contains(t)) return;
      setOpen(false);
    };
    // Esc closes just this menu (captured first, so it doesn't also close the search).
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        e.preventDefault();
        setOpen(false);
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
        onClick={() => setOpen((o) => !o)}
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
            {options.map(([v, t]) => (
              <button
                key={v}
                role="menuitemradio"
                aria-checked={v === value}
                className="menu-item"
                onClick={() => {
                  onChange(v);
                  setOpen(false);
                }}
              >
                <span className="flex-1 truncate">{t}</span>
                {v === value && <Check size={14} className="text-[var(--acc)]" />}
              </button>
            ))}
          </div>,
          document.body,
        )}
    </>
  );
}
