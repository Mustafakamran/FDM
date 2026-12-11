import { create } from "zustand";
import { verticalCompactor } from "react-grid-layout/core";
import { loadJson, saveJson } from "../lib/persisted";

/** Every Home widget. The first group is today's Home; the rest are added from "Add widget". */
export type WidgetId =
  | "tile-active"
  | "tile-storage"
  | "tile-recent"
  | "tile-today"
  | "transfers"
  | "week"
  | "connection"
  | "storage"
  | "accounts"
  | "recent-downloads"
  | "pinned"
  | "review"
  | "streak"
  | "milestones"
  | "clock"
  | "dice"
  | "snake"
  | "tictactoe";

/** A widget's place on the 12-column grid (x/w in columns, y/h in rows). */
export interface HomeItem {
  i: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Usual (and smallest) size of each widget. */
export const WIDGET_SIZES: Record<WidgetId, { w: number; h: number; minW: number; minH: number }> = {
  "tile-active": { w: 3, h: 3, minW: 2, minH: 3 },
  "tile-storage": { w: 3, h: 3, minW: 2, minH: 3 },
  "tile-recent": { w: 3, h: 3, minW: 2, minH: 3 },
  "tile-today": { w: 3, h: 3, minW: 2, minH: 3 },
  transfers: { w: 8, h: 5, minW: 4, minH: 4 },
  week: { w: 8, h: 8, minW: 4, minH: 6 },
  connection: { w: 8, h: 6, minW: 4, minH: 6 },
  storage: { w: 4, h: 8, minW: 3, minH: 6 },
  accounts: { w: 4, h: 10, minW: 3, minH: 5 },
  "recent-downloads": { w: 4, h: 7, minW: 3, minH: 5 },
  pinned: { w: 4, h: 6, minW: 3, minH: 4 },
  review: { w: 4, h: 7, minW: 3, minH: 5 },
  streak: { w: 6, h: 6, minW: 4, minH: 5 },
  milestones: { w: 4, h: 5, minW: 3, minH: 4 },
  clock: { w: 4, h: 5, minW: 3, minH: 4 },
  dice: { w: 3, h: 5, minW: 2, minH: 4 },
  snake: { w: 4, h: 9, minW: 3, minH: 8 },
  tictactoe: { w: 4, h: 8, minW: 4, minH: 7 },
};

const KNOWN = new Set(Object.keys(WIDGET_SIZES));

/** Today's Home, as a grid layout. */
export const DEFAULT_LAYOUT: HomeItem[] = [
  { i: "tile-active", x: 0, y: 0, w: 3, h: 3 },
  { i: "tile-storage", x: 3, y: 0, w: 3, h: 3 },
  { i: "tile-recent", x: 6, y: 0, w: 3, h: 3 },
  { i: "tile-today", x: 9, y: 0, w: 3, h: 3 },
  { i: "transfers", x: 0, y: 3, w: 8, h: 5 },
  { i: "week", x: 0, y: 8, w: 8, h: 8 },
  { i: "connection", x: 0, y: 16, w: 8, h: 6 },
  { i: "storage", x: 8, y: 3, w: 4, h: 8 },
  { i: "accounts", x: 8, y: 11, w: 4, h: 10 },
];

/** Cities the clock widget shows (time-zone ids). */
export const DEFAULT_CLOCKS = ["America/New_York", "America/Los_Angeles", "Europe/London"];

interface Saved {
  userName: string;
  items: HomeItem[];
  clocks: string[];
}

interface HomeState extends Saved {
  setUserName: (name: string) => void;
  setLayout: (items: HomeItem[]) => void;
  add: (id: WidgetId) => void;
  remove: (id: string) => void;
  reset: () => void;
  /** Show exactly these widgets (keeping kept ones in place; `fromDefault` starts from today's Home). */
  applyWidgets: (ids: WidgetId[], fromDefault: boolean) => void;
  setClocks: (zones: string[]) => void;
}

const KEY = "home_v1";
const COLS = 12;

/** The first free spot (top to bottom, left to right) where a w×h widget fits. */
export function firstFit(items: HomeItem[], w: number, h: number): { x: number; y: number } {
  const hits = (x: number, y: number) => items.some((i) => x < i.x + i.w && x + w > i.x && y < i.y + i.h && y + h > i.y);
  const bottom = items.reduce((m, i) => Math.max(m, i.y + i.h), 0);
  for (let y = 0; y <= bottom; y++) for (let x = 0; x + w <= COLS; x++) if (!hits(x, y)) return { x, y };
  return { x: 0, y: bottom };
}
// Saved sizes never go below a widget's current minimum (minimums can grow between versions).
const clean = (items: HomeItem[]) =>
  items
    .filter((i) => KNOWN.has(i.i))
    .map(({ i, x, y, w, h }) => {
      const min = WIDGET_SIZES[i as WidgetId];
      return { i, x, y, w: Math.max(w, min?.minW ?? 1), h: Math.max(h, min?.minH ?? 1) };
    });

function load(): Saved {
  const s = loadJson<Partial<Saved>>(KEY, {});
  return {
    userName: typeof s.userName === "string" ? s.userName : "",
    items: Array.isArray(s.items) && s.items.length ? clean(s.items) : DEFAULT_LAYOUT,
    clocks: Array.isArray(s.clocks) && s.clocks.length ? s.clocks : DEFAULT_CLOCKS,
  };
}

/** Home customisation: your name for the greeting, which widgets show and where, clock cities. */
/**
 * Take a card off Home and close the hole: cards sharing its row (same top and height) spread
 * across the freed width, then everything below slides up.
 */
export function removeAndFill(items: HomeItem[], id: string): HomeItem[] {
  const gone = items.find((i) => i.i === id);
  let rest = items.filter((i) => i.i !== id).map((i) => ({ ...i }));
  if (!gone) return rest;
  const peers = rest.filter((i) => i.y === gone.y && i.h === gone.h).sort((a, b) => a.x - b.x);
  if (peers.length) {
    const group = [...peers, gone];
    const start = Math.min(...group.map((g) => g.x));
    const span = group.reduce((s, g) => s + g.w, 0);
    // Only when the row is one unbroken strip (no other card wedged in between).
    if (start + span === Math.max(...group.map((g) => g.x + g.w))) {
      const base = Math.floor(span / peers.length);
      let extra = span - base * peers.length;
      let x = start;
      for (const p of peers) {
        p.x = x;
        p.w = base + (extra-- > 0 ? 1 : 0);
        x += p.w;
      }
    }
  }
  rest = verticalCompactor.compact(rest, 12) as HomeItem[];
  return rest.map(({ i, x, y, w, h }) => ({ i, x, y, w, h }));
}

export const useHome = create<HomeState>((set, get) => {
  const save = (patch: Partial<Saved>) => {
    const next = { userName: get().userName, items: get().items, clocks: get().clocks, ...patch };
    saveJson(KEY, next);
    set(patch);
  };
  return {
    ...load(),
    setUserName: (name) => save({ userName: name.trim() }),
    setLayout: (items) => save({ items: clean(items) }),
    add: (id) => {
      if (get().items.some((i) => i.i === id)) return;
      const { w, h } = WIDGET_SIZES[id];
      const { x, y } = firstFit(get().items, w, h);
      save({ items: [...get().items, { i: id, x, y, w, h }] });
    },
    // Cards below slide up into the freed space (same compaction as the grid).
    remove: (id) => save({ items: removeAndFill(get().items, id) }),
    reset: () => save({ items: DEFAULT_LAYOUT }),
    applyWidgets: (ids, fromDefault) => {
      const want = new Set<string>(ids);
      let items = (fromDefault ? DEFAULT_LAYOUT : get().items).filter((i) => want.has(i.i));
      for (const id of ids) {
        if (items.some((i) => i.i === id)) continue;
        const { w, h } = WIDGET_SIZES[id];
        items = [...items, { i: id, ...firstFit(items, w, h), w, h }];
      }
      save({ items });
    },
    setClocks: (clocks) => save({ clocks }),
  };
});
