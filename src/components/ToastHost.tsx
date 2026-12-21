import { useEffect, useRef, useState } from "react";
import { Check, AlertCircle, Info, Loader2, X } from "lucide-react";
import { useToasts, type ToastType } from "../store/toast";

// TimerOS toast: a compact capsule with a solid round status badge.
const badge: Record<ToastType, { icon: React.ReactNode; cls: string }> = {
  success: { icon: <Check size={13} strokeWidth={2.5} />, cls: "bg-[var(--acc)] text-[var(--onacc)]" },
  error: { icon: <AlertCircle size={13} strokeWidth={2.5} />, cls: "bg-[var(--err)] text-white" },
  info: { icon: <Info size={13} strokeWidth={2.5} />, cls: "bg-[var(--well)] text-[var(--ink)]" },
  loading: { icon: <Loader2 size={13} strokeWidth={2.5} className="animate-spin" />, cls: "bg-[var(--well)] text-[var(--ink)]" },
};

/** Every in-app message, Sonner-style, in one stack at the top centre (see TopStack). */
export function ToastHost() {
  return <TopStack />;
}

/** Height of one top notification + the gap between them when fanned out. */
const TOP_ROW = 58;
const TOP_GAP = 8;
/** How many sit visibly behind the front one when stacked. */
const TOP_VISIBLE = 3;
/** A mouse that lies still on the stack this long is no longer reading it. */
const REST_MS = 6000;

/**
 * In-app notifications, Sonner-style, at the top centre: newest in front, older ones
 * tucked behind it (a little smaller, a little lower), fanned out into a list on hover.
 */
function TopStack() {
  const all = useToasts((s) => s.toasts);
  const dismiss = useToasts((s) => s.dismiss);
  const pause = useToasts((s) => s.pause);
  const resume = useToasts((s) => s.resume);
  const [expanded, setExpanded] = useState(false);
  const stack = useRef<HTMLElement>(null);
  const empty = all.length === 0;
  const mouse = useRef<{ x: number; y: number } | null>(null);
  /**
   * Fanned out only by a mouse that really moves onto it. The stack shifts by itself (a progress pill above
   * it comes and goes), and landing under a resting mouse isn't pointing at it: that would hold every
   * finished message open, and pile them up. A mouse left lying on it lets go after a while, too.
   */
  useEffect(() => {
    let open = false;
    let rest: ReturnType<typeof setTimeout> | undefined;
    const fan = (v: boolean) => {
      clearTimeout(rest);
      if (v) rest = setTimeout(() => fan(false), REST_MS);
      if (v === open) return;
      open = v;
      setExpanded(v);
      if (v) pause();
      else resume();
    };
    const move = (e: MouseEvent) => {
      const was = mouse.current;
      const moved = !!was && (was.x !== e.clientX || was.y !== e.clientY);
      mouse.current = { x: e.clientX, y: e.clientY };
      if (moved) fan(!!stack.current?.contains(e.target as Node));
    };
    const away = () => fan(false);
    window.addEventListener("mousemove", move, { passive: true });
    document.documentElement.addEventListener("mouseleave", away);
    window.addEventListener("blur", away);
    return () => {
      window.removeEventListener("mousemove", move);
      document.documentElement.removeEventListener("mouseleave", away);
      window.removeEventListener("blur", away);
      fan(false);
    };
    // Starts afresh once the last one has gone.
  }, [pause, resume, empty]);
  const items = [...all].reverse(); // newest first
  // Slots count only toasts that are staying, so the rest close up while one fades out; a
  // leaving toast keeps the slot it had (it fades in place, behind the others).
  const lastSlot = useRef(new Map<number, number>());
  const live = items.filter((t) => !t.leaving);
  const slotOf = (t: (typeof items)[number]) => {
    if (t.leaving) return lastSlot.current.get(t.id) ?? 0;
    const i = live.indexOf(t);
    lastSlot.current.set(t.id, i);
    return i;
  };
  if (items.length === 0) {
    lastSlot.current.clear();
    return null;
  }
  const n = Math.max(1, live.length);
  return (
    <section
      role="region"
      aria-label="Notifications"
      data-expanded={expanded}
      ref={stack}
      className="top-stack pointer-events-auto fixed left-1/2 top-[calc(58px+var(--sync-pill-h,0px)+var(--index-pill-h,0px))] z-[270] w-[360px] -translate-x-1/2"
      style={{ height: expanded ? n * (TOP_ROW + TOP_GAP) - TOP_GAP : TOP_ROW + (Math.min(n, TOP_VISIBLE) - 1) * 11 }}
    >
      {items.map((t) => {
        const i = slotOf(t);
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
              zIndex: t.leaving ? 0 : items.length - i,
              transform: `translateY(${y}px) scale(${scale})`,
              opacity: hidden ? 0 : 1,
            }}
          >
            <span className={`grid h-[26px] w-[26px] shrink-0 place-items-center rounded-full ${badge[t.type].cls}`}>{badge[t.type].icon}</span>
            <span className={`min-w-0 flex-1 ${!expanded && i > 0 ? "opacity-0" : "opacity-100"}`}>
              {t.title ? (
                <>
                  <span className="block truncate text-[13px] font-semibold leading-tight">{t.title}</span>
                  <span className="block truncate text-[12.5px] leading-snug text-[var(--mut)]">{t.message}</span>
                </>
              ) : (
                // No `block` here: it would override line-clamp's display and let long text spill out of the card.
                <span className="line-clamp-2 text-[13px] leading-snug text-[var(--ink)]" title={typeof t.message === "string" ? t.message : undefined}>
                  {t.message}
                </span>
              )}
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
