import { useEffect, useRef, useState, type ButtonHTMLAttributes, type ReactNode } from "react";
import { Loader2 } from "lucide-react";

/**
 * A plain button for an action that takes a moment: disabled with a small spinner while `onAction`
 * runs, then back to normal. No hover arrow or success check - that's FeedbackButton, kept for the
 * few places that need it (updates, settings checks).
 */
export function AsyncButton({
  onAction,
  variant = "primary",
  className = "",
  children,
  disabled,
  ...rest
}: {
  onAction: () => unknown | Promise<unknown>;
  variant?: "primary" | "secondary";
  children: ReactNode;
} & Omit<ButtonHTMLAttributes<HTMLButtonElement>, "onClick">) {
  const [busy, setBusy] = useState(false);
  const alive = useRef(true);
  useEffect(() => () => void (alive.current = false), []);

  const run = async () => {
    if (busy) return;
    setBusy(true);
    try {
      await onAction();
    } catch {
      // The action reports its own errors (on the project, in a toast).
    } finally {
      if (alive.current) setBusy(false);
    }
  };

  return (
    <button
      {...rest}
      aria-busy={busy}
      disabled={disabled || busy}
      onClick={() => void run()}
      className={`btn ${variant === "primary" ? "primary" : ""} ${className}`}
    >
      {busy && <Loader2 size={14} className="animate-spin" aria-hidden />}
      {children}
    </button>
  );
}
