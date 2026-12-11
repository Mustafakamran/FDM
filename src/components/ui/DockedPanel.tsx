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
  children,
}: {
  open: boolean;
  width?: number;
  /** Extra classes on the outer (animating) wrapper, e.g. responsive hiding. */
  className?: string;
  /** Extra classes on the panel surface itself. */
  panelClassName?: string;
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

  return (
    <div
      aria-hidden={!open}
      // 1px of room on every side (offset by -1px margins) so the clip for the slide doesn't shave
      // the panel's 1px border ring.
      className={`-my-px flex min-h-0 shrink-0 overflow-hidden p-px motion-reduce:!transition-none ${className}`}
      style={{
        width: entered ? width + 2 : 0,
        marginLeft: entered ? -1 : -14,
        marginRight: -1,
        opacity: entered ? 1 : 0,
        transition: "width 0.38s var(--side-ease), margin-left 0.38s var(--side-ease), opacity 0.24s ease",
      }}
    >
      {mounted && (
        <div
          style={{
            width,
            transform: entered ? "translateX(0)" : "translateX(24px)",
            transition: "transform 0.38s var(--side-ease)",
          }}
          className={`ui-panel flex shrink-0 flex-col overflow-y-auto motion-reduce:!transform-none ${panelClassName}`}
        >
          {children}
        </div>
      )}
    </div>
  );
}
