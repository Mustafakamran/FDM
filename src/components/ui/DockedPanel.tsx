import { useEffect, useState, type ReactNode } from "react";

/**
 * A right-hand panel docked beside a page's content (like the Files details panel). It slides open
 * and closed on the sidebar's curve: width and the gap animate, the content slides in from the right.
 * Mounts first and starts the slide two frames later so WebKit always animates the opening; stays
 * mounted through the closing slide, then drops its content.
 */
export function DockedPanel({
  open,
  width = 300,
  className = "",
  panelClassName = "",
  onResize,
  keep,
  children,
}: {
  open: boolean;
  width?: number;
  /** Extra classes on the outer (animating) wrapper, e.g. responsive hiding. */
  className?: string;
  /** Extra classes on the panel surface itself. */
  panelClassName?: string;
  /** Makes the panel's left edge draggable: the width asked for, and whether the drag has ended. */
  onResize?: (width: number, done: boolean) => void;
  /** What its scroll position is kept under (lib/kept). */
  keep?: string;
  children: ReactNode;
}) {
  const [mounted, setMounted] = useState(open);
  const [entered, setEntered] = useState(open);
  useEffect(() => {
    if (open) {
      setMounted(true);
      let f2 = 0;
      const f1 = requestAnimationFrame(() => {
        f2 = requestAnimationFrame(() => setEntered(true));
      });
      return () => {
        cancelAnimationFrame(f1);
        cancelAnimationFrame(f2);
      };
    }
    setEntered(false);
    const t = window.setTimeout(() => setMounted(false), 400);
    return () => window.clearTimeout(t);
  }, [open]);

  const [dragging, setDragging] = useState(false);
  const grab = (e: React.PointerEvent) => {
    if (e.button !== 0 || !onResize) return;
    e.preventDefault();
    const from = e.clientX;
    let last = width;
    setDragging(true);
    document.body.style.cursor = "col-resize";
    const move = (ev: PointerEvent) => onResize((last = width + from - ev.clientX), false);
    const end = () => {
      for (const t of ["pointerup", "pointercancel", "blur"]) window.removeEventListener(t, end);
      window.removeEventListener("pointermove", move);
      document.body.style.cursor = "";
      setDragging(false);
      onResize(last, true);
    };
    window.addEventListener("pointermove", move);
    for (const t of ["pointerup", "pointercancel", "blur"]) window.addEventListener(t, end);
  };

  return (
    <div
      aria-hidden={!open}
      // 1px of room on every side (offset by -1px margins) so the clip for the slide doesn't shave
      // the panel's 1px border ring. Rounded like the panel: a square clip leaves a corner of its shadow showing.
      className={`relative -my-px flex min-h-0 shrink-0 overflow-hidden rounded-[calc(var(--r-win)+1px)] p-px motion-reduce:!transition-none ${className}`}
      style={{
        width: entered ? width + 2 : 0,
        marginLeft: entered ? -1 : -14,
        marginRight: -1,
        opacity: entered ? 1 : 0,
        transition: dragging ? "none" : "width 0.38s var(--side-ease), margin-left 0.38s var(--side-ease), opacity 0.24s ease",
      }}
    >
      {mounted && onResize && <span className="panel-resize" role="separator" aria-orientation="vertical" aria-label="Resize details" onPointerDown={grab} />}
      {mounted && (
        <div
          data-keep={keep}
          style={{
            width,
            transform: entered ? "translateX(0)" : "translateX(24px)",
            transition: "transform 0.38s var(--side-ease)",
          }}
          className={`ui-panel side-panel flex shrink-0 flex-col overflow-y-auto motion-reduce:!transform-none ${panelClassName}`}
        >
          {children}
        </div>
      )}
    </div>
  );
}
