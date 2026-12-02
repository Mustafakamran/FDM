import { useEffect, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";

/**
 * FDM's one dialog shell. No dimmed backdrop - the card floats over the app on
 * a strong shadow + edge ring (`.dlg-card`), rendered at the window root so
 * nothing in a screen's layout can clip or offset it. Click outside or Esc
 * closes (unless `busy`). Layout: header (icon tile, title, subtitle, close),
 * body, right-aligned footer.
 */
export function Dialog({
  onClose,
  title,
  subtitle,
  icon,
  tone = "default",
  width = 440,
  busy = false,
  footer,
  children,
  z = 170,
}: {
  onClose: () => void;
  title: ReactNode;
  subtitle?: ReactNode;
  icon?: ReactNode;
  /** danger = red icon tile (deletes). */
  tone?: "default" | "danger";
  width?: number;
  /** While true, outside-click / Esc / the close button do nothing. */
  busy?: boolean;
  footer?: ReactNode;
  children?: ReactNode;
  z?: number;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !busy) {
        e.stopPropagation();
        onClose();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose, busy]);

  return createPortal(
    <div className="fixed inset-0 flex items-center justify-center p-6" style={{ zIndex: z }} onMouseDown={() => !busy && onClose()}>
      <div
        role="dialog"
        aria-modal="true"
        className="dlg-card animate-pop flex max-h-full w-full flex-col"
        style={{ maxWidth: width }}
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className="flex items-start gap-3 px-5 pt-5">
          {icon && (
            <span
              className={`grid h-9 w-9 shrink-0 place-items-center rounded-[var(--r-ctl)] ${
                tone === "danger" ? "bg-[color-mix(in_srgb,var(--err)_12%,transparent)] text-[var(--err)]" : "bg-[var(--well)] text-[var(--ink)]"
              }`}
            >
              {icon}
            </span>
          )}
          <div className="min-w-0 flex-1 pt-[1px]">
            <h2 className="text-[15.5px] font-semibold leading-snug tracking-[-0.01em] text-[var(--ink)]">{title}</h2>
            {subtitle && <div className="mt-0.5 text-[12.5px] leading-snug text-[var(--mut)]">{subtitle}</div>}
          </div>
          <button onClick={() => !busy && onClose()} aria-label="Close" data-tip="Close (Esc)" className="icon-btn -mr-1.5 -mt-1 shrink-0">
            <X size={16} />
          </button>
        </div>
        {children && <div className="min-h-0 overflow-y-auto px-5 pt-3 text-[13px] leading-relaxed text-[var(--ink-soft)]">{children}</div>}
        {footer && <div className="flex items-center justify-end gap-2 px-5 pb-5 pt-5">{footer}</div>}
        {!footer && <div className="pb-5" />}
      </div>
    </div>,
    document.body,
  );
}
