import type { ReactNode } from "react";
import { create } from "zustand";
import { useSettings } from "./settings";

/** "loading": a spinner that stays until `update` turns it into the result. */
export type ToastType = "success" | "error" | "info" | "loading";
export interface Toast {
  id: number;
  message: ReactNode;
  type: ToastType;
  /** "top": the stacked notifications at the top centre (finished transfers). Default: bottom right. */
  placement?: "top";
  /** A bold first line (top toasts); `message` is the line under it. */
  title?: string;
  /** True during the exit animation, just before the toast is removed. */
  leaving?: boolean;
}

let seq = 0;

interface ToastState {
  toasts: Toast[];
  /** Returns the id so callers can dismiss a long-lived toast early. */
  push: (message: ReactNode, type?: ToastType, ttl?: number, opts?: { placement?: "top"; title?: string }) => number;
  dismiss: (id: number) => void;
  /** Turn a toast (usually a "loading" one) into its result; it then times out like any other. */
  update: (id: number, message: ReactNode, type: ToastType, ttl?: number) => void;
  /** Hovering the stack: nothing times out until `resume`. */
  pause: () => void;
  resume: () => void;
}

const DEFAULT_TTL = 3200;
const EXIT_MS = 200; // must match the .animate-toast-out duration

/** Auto-dismiss timers, so hovering the stack can pause and resume them. */
const timers = new Map<number, { handle: ReturnType<typeof setTimeout> | null; endsAt: number; left: number }>();
let paused = false;

export const useToasts = create<ToastState>((set, get) => {
  // Two-phase removal: flag `leaving` (drives the exit animation), then drop the
  // toast after the animation finishes. Idempotent - a double dismiss is harmless.
  const beginDismiss = (id: number) => {
    set((s) => ({ toasts: s.toasts.map((t) => (t.id === id ? { ...t, leaving: true } : t)) }));
    const tm = timers.get(id);
    if (tm?.handle) clearTimeout(tm.handle);
    timers.delete(id);
    setTimeout(() => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })), EXIT_MS);
  };
  const schedule = (id: number, ttl: number) => {
    const old = timers.get(id);
    if (old?.handle) clearTimeout(old.handle);
    if (ttl <= 0) return void timers.delete(id);
    timers.set(id, paused ? { handle: null, endsAt: 0, left: ttl } : { handle: setTimeout(() => beginDismiss(id), ttl), endsAt: Date.now() + ttl, left: ttl });
  };
  return {
    toasts: [],
    push: (message, type = "success", ttl = DEFAULT_TTL, opts) => {
      // Dedup identical string toasts still on screen (e.g. a background event
      // that fires more than once) - return the existing id instead of stacking.
      if (typeof message === "string") {
        const dup = get().toasts.find((t) => !t.leaving && t.type === type && t.message === message);
        if (dup) return dup.id;
      }
      const id = ++seq;
      set((s) => ({ toasts: [...s.toasts, { id, message, type, ...opts }] }));
      schedule(id, ttl);
      return id;
    },
    dismiss: (id) => beginDismiss(id),
    update: (id, message, type, ttl = DEFAULT_TTL) => {
      set((s) => ({ toasts: s.toasts.map((t) => (t.id === id ? { ...t, message, type } : t)) }));
      schedule(id, ttl);
    },
    pause: () => {
      if (paused) return;
      paused = true;
      const now = Date.now();
      for (const tm of timers.values()) {
        if (tm.handle) clearTimeout(tm.handle);
        tm.handle = null;
        tm.left = Math.max(0, tm.endsAt - now);
      }
    },
    resume: () => {
      if (!paused) return;
      paused = false;
      for (const [id, tm] of timers) {
        // A short grace after the mouse leaves, like Sonner.
        const left = Math.max(tm.left, 1000);
        tm.endsAt = Date.now() + left;
        tm.handle = setTimeout(() => beginDismiss(id), left);
      }
    },
  };
});

/** How long a finished-transfer notification stays at the top. */
const TOP_TTL = 4500;

/**
 * Tell the user a download finished or failed: a notification at the top centre of the window
 * (Settings → "Pop-up when a download finishes" turns these off).
 */
export function announceTransferEnd(outcome: "done" | "failed", name: string, error?: string) {
  if (!useSettings.getState().completionPopups) return;
  const toast = useToasts.getState().push;
  if (outcome === "done") toast(name, "success", TOP_TTL, { placement: "top", title: "Download complete" });
  else toast(`${name} · ${error || "unknown error"}`, "error", 7000, { placement: "top", title: "Download failed" });
}
