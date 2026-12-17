import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { createPortal } from "react-dom";

/**
 * A plain floating panel under a button, drawn above everything. For menus inside moving
 * containers (Home grid cards), where MorphPopover's merged button-and-panel shape can't keep
 * its button on top. Click outside or Esc closes. Right-aligned to the anchor by default.
 */
export function PlainPopover({
  anchorRef,
  open,
  onClose,
  width,
  align = "right",
  className = "",
  children,
}: {
  anchorRef: RefObject<HTMLElement | null>;
  open: boolean;
  onClose: () => void;
  width: number;
  /** Which edge lines up with the anchor's. */
  align?: "left" | "right";
  className?: string;
  children: React.ReactNode;
}) {
  const panelRef = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);

  useLayoutEffect(() => {
    if (!open || !anchorRef.current) return;
    const r = anchorRef.current.getBoundingClientRect();
    const left = Math.max(8, Math.min(align === "left" ? r.left : r.right - width, window.innerWidth - width - 8));
    setPos({ left, top: r.bottom + 6 });
  }, [open, anchorRef, width, align]);

  useEffect(() => {
    if (!open) return;
    const down = (e: MouseEvent) => {
      const t = e.target as Node;
      if (panelRef.current?.contains(t) || anchorRef.current?.contains(t)) return;
      onClose();
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onClose();
      }
    };
    document.addEventListener("mousedown", down, true);
    document.addEventListener("keydown", key, true);
    return () => {
      document.removeEventListener("mousedown", down, true);
      document.removeEventListener("keydown", key, true);
    };
  }, [open, onClose, anchorRef]);

  if (!open || !pos) return null;
  return createPortal(
    <div ref={panelRef} data-popover role="dialog" className={`plain-popover ${className}`} style={{ left: pos.left, top: pos.top, width, maxHeight: `calc(100vh - ${pos.top + 12}px)`, overflowY: "auto" }}>
      {children}
    </div>,
    document.body,
  );
}
