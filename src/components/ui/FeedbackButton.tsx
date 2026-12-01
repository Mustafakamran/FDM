import { useEffect, useRef, useState, type ButtonHTMLAttributes, type ReactNode } from "react";

export type FeedbackState = "idle" | "loading" | "done" | "error";

/**
 * Button that answers back. Hover: an icon cell slides in on the right (arrow).
 * Click: the cell stays, the arrow shrinks away and a spinner takes over while
 * `onAction` runs; on success a check draws itself in, on failure the button
 * shakes - then it settles back to idle.
 *
 * `onAction` resolving to `false` means "nothing happened" (e.g. a picker
 * was cancelled): straight back to idle, no check.
 *
 * Pass `state` to drive it from outside (e.g. an update download that outlives
 * the click); otherwise it tracks the promise `onAction` returns.
 */
export function FeedbackButton({
  onAction,
  state: forced,
  variant = "primary",
  doneMs = 1400,
  className = "",
  children,
  disabled,
  ...rest
}: {
  onAction?: () => unknown | Promise<unknown>;
  state?: FeedbackState;
  variant?: "primary" | "secondary";
  doneMs?: number;
  children: ReactNode;
} & Omit<ButtonHTMLAttributes<HTMLButtonElement>, "onClick">) {
  const [own, setOwn] = useState<FeedbackState>("idle");
  const state = forced ?? own;
  const timer = useRef(0);
  useEffect(() => () => window.clearTimeout(timer.current), []);

  const run = async () => {
    if (state === "loading" || !onAction) return;
    window.clearTimeout(timer.current);
    setOwn("loading");
    try {
      if ((await onAction()) === false) {
        setOwn("idle");
        return;
      }
      setOwn("done");
      timer.current = window.setTimeout(() => setOwn("idle"), doneMs);
    } catch {
      setOwn("error");
      timer.current = window.setTimeout(() => setOwn("idle"), 700);
    }
  };

  return (
    <button
      {...rest}
      data-fb={state}
      disabled={disabled || state === "loading"}
      onClick={() => void run()}
      className={`fb-btn btn ${variant === "primary" ? "primary" : ""} ${className}`}
    >
      <span className="fb-label">{children}</span>
      <span className="fb-cell" aria-hidden>
        <svg className="fb-arrow" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
          <path d="M3 8h9.5M8.5 4l4 4-4 4" />
        </svg>
        <span className="fb-spin" />
        <svg className="fb-check" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M3.2 8.4l3 3 6.6-7" pathLength={1} />
        </svg>
      </span>
    </button>
  );
}
