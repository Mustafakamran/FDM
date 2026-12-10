import { useState } from "react";
import { Check, AlertCircle, Info, X } from "lucide-react";
import { useToasts, type ToastType } from "../store/toast";

// TimerOS toast: a compact capsule with a solid round status badge.
const badge: Record<ToastType, { icon: React.ReactNode; cls: string }> = {
  success: { icon: <Check size={13} strokeWidth={2.5} />, cls: "bg-[var(--acc)] text-[var(--onacc)]" },
  error: { icon: <AlertCircle size={13} strokeWidth={2.5} />, cls: "bg-[var(--err)] text-white" },
  info: { icon: <Info size={13} strokeWidth={2.5} />, cls: "bg-[var(--well)] text-[var(--ink)]" },
};

export function ToastHost() {
  const { toasts, dismiss } = useToasts();
  const corner = toasts.filter((t) => t.placement !== "top");
  return (
    <>
      <TopStack />
      {corner.length > 0 && (
        <div className="pointer-events-none fixed bottom-[74px] right-4 z-[260] flex flex-col items-end gap-2">
          {corner.map((t) => (
            <div
              key={t.id}
              className={`${t.leaving ? "animate-toast-out" : "animate-toast-in"} pointer-events-auto flex max-w-[420px] items-center gap-2.5 rounded-[var(--r-inner)] bg-[var(--raised)] py-2 pl-2.5 pr-2 text-[13.5px] text-[var(--ink)] shadow-[var(--shadow-pop)]`}
            >
              <span className={`grid h-[22px] w-[22px] shrink-0 place-items-center rounded-full ${badge[t.type].cls}`}>{badge[t.type].icon}</span>
              <span className="min-w-0 flex-1">{t.message}</span>
              <button className="grid h-6 w-6 shrink-0 place-items-center rounded-[var(--r-sm)] text-[var(--mut)] hover:bg-[var(--hover)] hover:text-[var(--ink)]" onClick={() => dismiss(t.id)} aria-label="Dismiss">
                <X size={12} />
              </button>
            </div>
          ))}
        </div>
      )}
    </>
  );
}

/** Height of one top notification + the gap between them when fanned out. */
const TOP_ROW = 58;
const TOP_GAP = 8;
/** How many sit visibly behind the front one when stacked. */
const TOP_VISIBLE = 3;

/**
 * Finished-transfer notifications, Sonner-style, at the top centre: newest in front, older ones
 * tucked behind it (a little smaller, a little lower), fanned out into a list on hover.
 */
function TopStack() {
  const all = useToasts((s) => s.toasts);
  const dismiss = useToasts((s) => s.dismiss);
  const [expanded, setExpanded] = useState(false);
  const items = all.filter((t) => t.placement === "top").reverse(); // newest first
  if (items.length === 0) return null;
  return (
    <section
      role="region"
      aria-label="Notifications"
      data-expanded={expanded}
      onMouseEnter={() => setExpanded(true)}
      onMouseLeave={() => setExpanded(false)}
      className="pointer-events-auto fixed left-1/2 top-[58px] z-[270] w-[360px] -translate-x-1/2"
      style={{ height: expanded ? items.length * (TOP_ROW + TOP_GAP) : TOP_ROW + (Math.min(items.length, TOP_VISIBLE) - 1) * 11 }}
    >
      {items.map((t, i) => {
        const hidden = !expanded && i >= TOP_VISIBLE;
        const y = expanded ? i * (TOP_ROW + TOP_GAP) : i * 11;
        const scale = expanded ? 1 : 1 - i * 0.05;
        return (
          <div
            key={t.id}
            role="status"
            className={`top-toast absolute inset-x-0 top-0 flex items-center gap-3 rounded-[var(--r-inner)] bg-[var(--raised)] px-3 text-[var(--ink)] shadow-[var(--shadow-pop)] ${t.leaving ? "is-leaving" : ""}`}
            style={{
              height: TOP_ROW,
              zIndex: items.length - i,
              transform: `translateY(${y}px) scale(${scale})`,
              opacity: hidden ? 0 : 1,
            }}
          >
            <span className={`grid h-[26px] w-[26px] shrink-0 place-items-center rounded-full ${badge[t.type].cls}`}>{badge[t.type].icon}</span>
            <span className={`min-w-0 flex-1 ${!expanded && i > 0 ? "invisible" : ""}`}>
              {t.title && <span className="block truncate text-[13px] font-semibold leading-tight">{t.title}</span>}
              <span className="block truncate text-[12.5px] leading-snug text-[var(--mut)]">{t.message}</span>
            </span>
            <button
              className="grid h-6 w-6 shrink-0 place-items-center rounded-[var(--r-sm)] text-[var(--mut)] hover:bg-[var(--hover)] hover:text-[var(--ink)]"
              onClick={() => dismiss(t.id)}
              aria-label="Dismiss"
            >
              <X size={12} />
            </button>
          </div>
        );
      })}
    </section>
  );
}
