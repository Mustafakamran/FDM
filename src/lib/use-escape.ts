import { useEffect, useRef } from "react";

/**
 * Esc for a dialog, wherever the focus is: opening a folder removes the row that had it, and a key handler
 * on the dialog itself then hears nothing. Comes before what's behind the dialog, which doesn't hear it.
 */
export function useEscape(onEscape: () => void) {
  const latest = useRef(onEscape);
  latest.current = onEscape;
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      latest.current();
    };
    document.addEventListener("keydown", key, true);
    return () => document.removeEventListener("keydown", key, true);
  }, []);
}
