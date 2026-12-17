import { useEffect, useRef, useState } from "react";
import { create } from "zustand";
import { Check, Copy } from "lucide-react";
import { copyText } from "../../lib/clipboard";
import type { CopyChoice } from "../../lib/copy-text";
import { useToasts } from "../../store/toast";
import { ContextMenu } from "./ContextMenu";

interface CopyMenuState {
  menu: { x: number; y: number; choices: CopyChoice[] } | null;
  open: (x: number, y: number, choices: CopyChoice[]) => void;
  close: () => void;
}
/** FDM's right-click copy menu (opened by the context menu guard in main.tsx). */
export const useCopyMenu = create<CopyMenuState>((set) => ({
  menu: null,
  open: (x, y, choices) => set({ menu: { x, y, choices } }),
  close: () => set({ menu: null }),
}));

const failed = () => useToasts.getState().push("Couldn't copy that", "error");

/** Copy from a menu: the menu is gone by then, so say it worked. */
export function copyAndTell(text: string) {
  void copyText(text).then(() => useToasts.getState().push("Copied", "success"), failed);
}

export function CopyMenuHost() {
  const menu = useCopyMenu((s) => s.menu);
  const close = useCopyMenu((s) => s.close);
  if (!menu) return null;
  return <ContextMenu x={menu.x} y={menu.y} onClose={close} items={menu.choices.map((c) => ({ label: c.label, icon: Copy, onClick: () => copyAndTell(c.text) }))} />;
}

/** A small copy button beside a name; turns into a tick for a moment. */
export function CopyButton({ text, label = "Copy name", className = "" }: { text: string; label?: string; className?: string }) {
  const [done, setDone] = useState(false);
  const timer = useRef(0);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  return (
    <button
      type="button"
      aria-label={done ? "Copied" : label}
      data-tip={done ? "Copied" : label}
      className={`copy-btn ${done ? "is-done" : ""} ${className}`}
      onClick={(e) => {
        e.stopPropagation();
        void copyText(text).then(() => {
          setDone(true);
          window.clearTimeout(timer.current);
          timer.current = window.setTimeout(() => setDone(false), 1400);
        }, failed);
      }}
      onKeyDown={(e) => e.stopPropagation()}
    >
      {done ? <Check size={13} strokeWidth={2.5} /> : <Copy size={13} />}
    </button>
  );
}
