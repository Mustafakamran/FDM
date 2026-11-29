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
  if (toasts.length === 0) return null;

  return (
    <div className="pointer-events-none fixed bottom-[74px] right-4 z-[260] flex flex-col items-end gap-2">
      {toasts.map((t) => (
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
  );
}
