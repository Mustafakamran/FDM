import { create } from "zustand";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { useSettings } from "./settings";
import { useIndex } from "./index-store";
import { useGlobalSearch } from "./global-search";
import { useToasts } from "./toast";
import { loadRaw, saveRaw } from "../lib/persisted";

/** How far the list of one drive is. */
export interface CatalogState {
  accountId: string;
  /** Being read (the first time, or because you asked), kept up to date, or waiting to try again. */
  state: "reading" | "live" | "waiting";
  items: number;
  /** About how many there will be, from last time (0: no idea). */
  of?: number;
  /** When it was last known to be current (seconds since 1970). */
  at: number;
  error: string;
}

const HIDDEN_KEY = "fdm_catalog_hidden";

/**
 * The list of everything on every connected drive, kept by the backend (catalog.rs): search answers
 * from it, and folder sizes and counts come from it. Here is only how far it is.
 */
export const useCatalog = create<{
  byAccount: Record<string, CatalogState>;
  /** The notification about it was minimised; it shows again the next time drives are read. */
  hidden: boolean;
  hide: () => void;
  look: () => void;
}>((set) => ({
  byAccount: {},
  hidden: loadRaw(HIDDEN_KEY, "") === "1",
  hide: () => {
    saveRaw(HIDDEN_KEY, "1");
    set({ hidden: true });
  },
  look: () => void invoke("catalog_look", { whole: true }).catch(() => {}),
}));

/** Follows the switch in Settings and what the backend says. Returns a stop function. */
export function startCatalog(): () => void {
  let stopped = false;
  const offs: Array<() => void> = [];
  const hear = <T,>(event: string, f: (p: T) => void) =>
    void listen<T>(event, (e) => f(e.payload))
      .then((off) => (stopped ? off() : offs.push(off)))
      .catch(() => {});
  hear<CatalogState>("catalog-state", (s) => {
    if (!useSettings.getState().liveIndex) return;
    const was = readingOf(useCatalog.getState().byAccount);
    useCatalog.setState((c) => ({ byAccount: { ...c.byAccount, [s.accountId]: s } }));
    const { byAccount, hidden } = useCatalog.getState();
    if (!was.length || readingOf(byAccount).length) return;
    // That was the last one.
    if (hidden) {
      saveRaw(HIDDEN_KEY, "");
      useCatalog.setState({ hidden: false });
    } else if (Object.values(byAccount).every((x) => x.state === "live")) {
      useToasts.getState().push("Search and folder sizes are instant now", "success", 4500, { title: `${itemsOf(byAccount).toLocaleString()} items read` });
    }
  });
  // Something was added, renamed or deleted: an open search shows it.
  hear("catalog-changed", () => useGlobalSearch.getState().refresh());
  void useIndex.getState().listen();

  const turn = (on: boolean) => {
    if (!on) useCatalog.setState({ byAccount: {} });
    void invoke("catalog_on", { on }).catch(() => {});
  };
  turn(useSettings.getState().liveIndex);
  void invoke<CatalogState[] | null>("catalog_state")
    .then((all) => {
      if (all?.length && useSettings.getState().liveIndex)
        useCatalog.setState((c) => ({ byAccount: { ...Object.fromEntries(all.map((s) => [s.accountId, s])), ...c.byAccount } }));
    })
    .catch(() => {});
  offs.push(useSettings.subscribe((s, was) => s.liveIndex !== was.liveIndex && turn(s.liveIndex)));
  return () => {
    stopped = true;
    offs.forEach((off) => off());
  };
}

export const readingOf = (byAccount: Record<string, CatalogState>) => Object.values(byAccount).filter((s) => s.state === "reading");
const itemsOf = (byAccount: Record<string, CatalogState>) => Object.values(byAccount).reduce((t, s) => t + s.items, 0);

/** How far one drive is, 0 to 1, or null while that can't be told. */
export function driveFraction(s: CatalogState): number | null {
  if (s.state === "live") return 1;
  return s.of ? Math.min(0.99, s.items / s.of) : null;
}

/** How far all of them are together: each drive counts the same. */
export function wholeFraction(byAccount: Record<string, CatalogState>): number {
  const all = Object.values(byAccount);
  return all.length ? all.reduce((t, s) => t + (driveFraction(s) ?? 0), 0) / all.length : 0;
}

/** One line on how it's going, for Settings. */
export function catalogLine(byAccount: Record<string, CatalogState>, now = Date.now()): string {
  const all = Object.values(byAccount);
  if (!all.length) return "Starting";
  const n = (v: number, one: string) => `${v.toLocaleString()} ${one}${v === 1 ? "" : "s"}`;
  const items = itemsOf(byAccount);
  const reading = readingOf(byAccount).length;
  if (reading) return `${all.length - reading} of ${n(all.length, "drive")}, ${n(items, "item")}`;
  const waiting = all.filter((s) => s.state === "waiting" || s.error).length;
  const bits = [`${n(items, "item")} on ${n(all.length, "drive")}`];
  if (waiting) bits.push(`${n(waiting, "drive")} can't be reached right now`);
  if (!waiting) {
    const min = Math.floor((now / 1000 - Math.min(...all.map((s) => s.at))) / 60);
    bits.push(min < 2 ? "up to date" : min < 60 ? `checked ${min} minutes ago` : `checked ${n(Math.floor(min / 60), "hour")} ago`);
  }
  return bits.join(", ");
}
