import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { LucideIcon } from "lucide-react";
import { ChevronRight } from "lucide-react";

export interface MenuItem {
  label: string;
  icon?: LucideIcon;
  onClick?: () => void;
  danger?: boolean;
  disabled?: boolean;
  /** Draw a divider above this item. */
  separator?: boolean;
  /** Nested submenu - a flyout beside the parent; the parent's `onClick` is ignored. */
  children?: MenuItem[];
}

interface Props {
  x: number;
  y: number;
  items: MenuItem[];
  onClose: () => void;
}

const EDGE = 8;
const GAP = 2;

/**
 * Cursor-anchored context menu (macOS-style), rendered in a portal.
 *
 * Placement FLIPS rather than clamps: it opens down-right of the cursor, but
 * when there isn't room it opens up and/or left of the cursor instead, so it
 * never gets squashed against a window edge. Measured with offsetWidth/Height
 * (layout size), not getBoundingClientRect, which would read the pop-in
 * animation's scaled-down box and under-clamp. The pop animation grows from the
 * corner touching the cursor.
 *
 * Submenus fly out to the right (left when there's no room) and shift up to
 * stay inside the window. Closes on click-outside / Esc / scroll / blur /
 * resize. Keyboard: up/down move, right/Enter open a submenu, left closes it.
 */
export function ContextMenu({ x, y, items, onClose }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number; origin: string } | null>(null);
  const [sub, setSub] = useState<number | null>(null);
  const [subLeft, setSubLeft] = useState(false);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const w = el.offsetWidth;
    const h = el.offsetHeight;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const flipX = x + GAP + w > vw - EDGE && x - GAP - w >= EDGE;
    const flipY = y + GAP + h > vh - EDGE && y - GAP - h >= EDGE;
    let left = flipX ? x - GAP - w : x + GAP;
    let top = flipY ? y - GAP - h : y + GAP;
    // Last resort for a tiny window: keep it fully inside.
    left = Math.max(EDGE, Math.min(left, vw - w - EDGE));
    top = Math.max(EDGE, Math.min(top, vh - h - EDGE));
    setPos({ left, top, origin: `${flipY ? "bottom" : "top"} ${flipX ? "right" : "left"}` });
    setSubLeft(left + w + 200 > vw - EDGE);
    // Focus the menu so arrow keys work straight away.
    el.focus({ preventScroll: true });
  }, [x, y]);

  useEffect(() => {
    const onScroll = () => onClose();
    // Fallback when focus isn't inside the menu (the menu's own handler marks
    // events it consumed via preventDefault).
    const onDocKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !e.defaultPrevented) onClose();
    };
    document.addEventListener("keydown", onDocKey);
    document.addEventListener("scroll", onScroll, true);
    window.addEventListener("resize", onClose);
    window.addEventListener("blur", onClose);
    return () => {
      document.removeEventListener("keydown", onDocKey);
      document.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("resize", onClose);
      window.removeEventListener("blur", onClose);
    };
  }, [onClose]);

  const onKey = (e: React.KeyboardEvent) => {
    const root = ref.current;
    if (!root) return;
    if (e.key === "Escape") {
      e.preventDefault();
      if (sub !== null) setSub(null);
      else onClose();
      return;
    }
    // Navigate within the open submenu if focus is in it, else the main menu.
    const active = document.activeElement as HTMLElement | null;
    const scope = (active?.closest("[data-menu-level]") as HTMLElement | null) ?? root;
    const btns = [...scope.querySelectorAll<HTMLButtonElement>(":scope > div > [role=menuitem]:not(:disabled)")];
    const i = btns.indexOf(active as HTMLButtonElement);
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      const n = btns.length;
      if (!n) return;
      const next = i < 0 ? (e.key === "ArrowDown" ? 0 : n - 1) : (i + (e.key === "ArrowDown" ? 1 : -1) + n) % n;
      btns[next].focus();
    } else if (e.key === "ArrowRight" && active?.dataset.sub) {
      e.preventDefault();
      setSub(Number(active.dataset.sub));
      requestAnimationFrame(() =>
        root.querySelector<HTMLButtonElement>("[data-menu-level=sub] [role=menuitem]:not(:disabled)")?.focus(),
      );
    } else if (e.key === "ArrowLeft" && scope !== root) {
      e.preventDefault();
      const idx = sub;
      setSub(null);
      root.querySelector<HTMLButtonElement>(`[data-sub="${idx}"]`)?.focus();
    }
  };

  const itemButton = (it: MenuItem, subIndex?: number) => {
    const hasSub = subIndex !== undefined;
    return (
      <button
        role="menuitem"
        disabled={it.disabled}
        data-sub={hasSub ? subIndex : undefined}
        aria-haspopup={hasSub || undefined}
        aria-expanded={hasSub ? sub === subIndex : undefined}
        onClick={() => {
          if (it.disabled) return;
          if (hasSub) {
            setSub(subIndex);
            return;
          }
          onClose();
          it.onClick?.();
        }}
        className={`flex h-[28px] w-full items-center gap-2 rounded-[var(--r-sm)] px-2 text-left text-[13px] outline-none transition-colors duration-75 disabled:opacity-40 ${
          it.danger
            ? "text-[var(--error)] hover:bg-[var(--error)]/12 focus-visible:bg-[var(--error)]/12"
            : `text-[var(--ink-soft)] hover:bg-[var(--hover)] hover:text-[var(--ink)] focus-visible:bg-[var(--hover)] ${hasSub && sub === subIndex ? "bg-[var(--hover)] text-[var(--ink)]" : ""}`
        }`}
      >
        {it.icon ? <it.icon size={14} strokeWidth={1.9} className="shrink-0 opacity-75" /> : <span className="w-[14px] shrink-0" />}
        <span className="min-w-0 flex-1 truncate">{it.label}</span>
        {hasSub && <ChevronRight size={12} className="-mr-0.5 shrink-0 opacity-50" />}
      </button>
    );
  };

  const divider = <div className="mx-2 my-[3px] h-px bg-[var(--edge)]" />;

  return createPortal(
    <>
      {/* Invisible full-screen catcher: any click/right-click outside closes. */}
      <div className="fixed inset-0 z-[260]" onMouseDown={onClose} onContextMenu={(e) => { e.preventDefault(); onClose(); }} />
      <div
        ref={ref}
        role="menu"
        tabIndex={-1}
        onKeyDown={onKey}
        className={`morph-body menu-stagger fixed z-[261] w-max min-w-[180px] max-w-[280px] rounded-[var(--r-win)] bg-[var(--raised)] p-2.5 shadow-[var(--shadow-pop)] outline-none ${pos ? "animate-pop" : ""}`}
        style={{
          left: pos?.left ?? x,
          top: pos?.top ?? y,
          transformOrigin: pos?.origin,
          visibility: pos ? "visible" : "hidden",
        }}
        onMouseDown={(e) => e.stopPropagation()}
      >
        {items.map((it, i) => {
          const hasSub = !!it.children?.length;
          return (
            <div key={i} className="relative" onMouseEnter={() => setSub(hasSub ? i : null)}>
              {it.separator && divider}
              {itemButton(it, hasSub ? i : undefined)}
              {hasSub && sub === i && (
                <Submenu left={subLeft}>
                  {it.children!.map((c, j) => (
                    <div key={j}>
                      {c.separator && divider}
                      {itemButton(c)}
                    </div>
                  ))}
                </Submenu>
              )}
            </div>
          );
        })}
      </div>
    </>,
    document.body,
  );
}

/** Flyout panel beside its parent item; nudges itself up to stay on-screen. */
function Submenu({ left, children }: { left: boolean; children: React.ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [dy, setDy] = useState(0);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    // Parent row's top (the flyout's natural top is 4px above it).
    const top = (el.parentElement?.getBoundingClientRect().top ?? 0) - 4;
    const over = top + el.offsetHeight - (window.innerHeight - EDGE);
    setDy(over > 0 ? -over : 0);
  }, []);
  return (
    <div
      ref={ref}
      role="menu"
      data-menu-level="sub"
      className={`morph-body menu-stagger animate-pop absolute z-[262] w-max min-w-[168px] max-w-[260px] rounded-[var(--r-win)] bg-[var(--raised)] p-2.5 shadow-[var(--shadow-pop)] ${
        left ? "right-full mr-1" : "left-full ml-1"
      }`}
      style={{ top: -4 + dy, transformOrigin: left ? "top right" : "top left" }}
    >
      {children}
    </div>
  );
}
