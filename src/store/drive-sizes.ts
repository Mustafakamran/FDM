import { create } from "zustand";
import { loadJson, saveJson } from "../lib/persisted";
import { localFolderSize } from "../lib/tauri/projects";

const KEY = "drive_sizes_v1";
/** External disks are slow at many things at once. */
const AT_ONCE = 2;
/** Older than this it's shown and measured again. */
const FRESH_MS = 24 * 3600_000;

type Saved = Record<string, { bytes: number; at: number }>;

interface DriveSizes {
  /** Folder → bytes. Missing: not measured yet. */
  sizes: Record<string, number | "err">;
  /** Folders waiting or being measured. */
  pending: Record<string, true>;
  /** Measure these unless they're known; `first` ones go to the front (what's on screen). */
  measure: (paths: string[], opts?: { first?: boolean; again?: boolean }) => void;
  forget: (path: string) => void;
  /** A folder got another name: what's known about it, and everything in it, goes along. */
  rename: (from: string, to: string) => void;
}

/** Folders not seen for this long are dropped from what's remembered. */
const KEEP_MS = 60 * 24 * 3600_000;

let saved: Saved = Object.fromEntries(Object.entries(loadJson<Saved>(KEY, {})).filter(([, v]) => Date.now() - v.at < KEEP_MS));
let queue: string[] = [];
let running = 0;
let saveTimer: ReturnType<typeof setTimeout> | undefined;
const save = () => {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => saveJson(KEY, saved), 400);
};

/** How big the folders on the drives are. Measuring a full drive takes minutes, so it's remembered. */
export const useDriveSizes = create<DriveSizes>((set, get) => {
  const drop = (path: string) => set((s) => {
    const { [path]: _, ...pending } = s.pending;
    return { pending };
  });
  const next = () => {
    while (running < AT_ONCE && queue.length) {
      const path = queue.shift()!;
      running++;
      localFolderSize(path)
        .then(({ bytes }) => {
          saved[path] = { bytes, at: Date.now() };
          save();
          set((s) => ({ sizes: { ...s.sizes, [path]: bytes } }));
        })
        // A drive that was unplugged: keep what was known.
        .catch(() => set((s) => (typeof s.sizes[path] === "number" ? s : { sizes: { ...s.sizes, [path]: "err" } })))
        .finally(() => {
          running--;
          drop(path);
          next();
        });
    }
  };
  return {
    sizes: Object.fromEntries(Object.entries(saved).map(([p, v]) => [p, v.bytes])),
    pending: {},
    measure: (paths, opts = {}) => {
      const now = Date.now();
      const pending = get().pending;
      const wanted = paths.filter((p) => !pending[p] && (opts.again || !(p in get().sizes) || (saved[p] && now - saved[p].at > FRESH_MS)));
      if (opts.first) {
        const front = new Set(paths);
        queue = [...queue.filter((p) => front.has(p)), ...queue.filter((p) => !front.has(p))];
      }
      if (!wanted.length) return;
      queue = opts.first ? [...wanted, ...queue] : [...queue, ...wanted];
      set((s) => ({ pending: { ...s.pending, ...Object.fromEntries(wanted.map((p) => [p, true as const])) } }));
      next();
    },
    rename: (from, to) => {
      const moved = (p: string) => (p === from || p.startsWith(`${from}/`) || p.startsWith(`${from}\\`) ? to + p.slice(from.length) : p);
      saved = Object.fromEntries(Object.entries(saved).map(([p, v]) => [moved(p), v]));
      save();
      set((s) => ({ sizes: Object.fromEntries(Object.entries(s.sizes).map(([p, v]) => [moved(p), v])) }));
    },
    forget: (path) => {
      delete saved[path];
      save();
      set((s) => {
        const { [path]: _, ...sizes } = s.sizes;
        return { sizes };
      });
    },
  };
});

/** For tests: nothing measured, nothing waiting. */
export function resetDriveSizes() {
  saved = {};
  queue = [];
  running = 0;
  useDriveSizes.setState({ sizes: {}, pending: {} });
}
