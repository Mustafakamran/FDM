import { startSmoothScroll } from "../lib/smooth-scroll";
import { cleanGlass, glassVars, MATERIALS, savedGlass, type Glass } from "../lib/glass";
import { create } from "zustand";
import { loadJson, saveJson, loadRaw } from "../lib/persisted";
import type { SaveLocation } from "../lib/projects/location";

const KEY = "app_settings_v1";

export type Surface = "solid" | "frosted";

export interface AppSettings {
  /**
   * Auto-build the background folder index for each drive on open, so every
   * folder's total size AND file count show by default. The crawl runs on
   * background threads (progress shown, cancellable) and is persisted, so a
   * drive is only crawled once. When OFF, fall back to the per-folder "Index"
   * / "Calculate size" on-demand actions.
   *
   * Defaults OFF: a Drive account's crawl root includes "Shared with me"
   * (see account_fs), which for this app's core use case is a multi-TB corpus
   * of client footage - auto-walking it on first open would burn Drive API
   * quota and hammer the same daemon that serves live browsing. Opt-in.
   */
  autoIndex: boolean;
  /** Keep a list of everything on every drive, for instant search and current folder sizes (Rust: catalog.rs). */
  liveIndex: boolean;
  /** Show the floating Transfers drawer (collapses to a circular button). */
  showTransferDrawer: boolean;
  /** Desktop notification when a transfer completes. */
  notifyOnComplete: boolean;
  /** Play a short chime when a transfer completes. */
  completionSound: boolean;
  /** File browser: one click opens a folder / shows a file (off = one click
   *  selects, double-click opens - the Finder/Explorer default). */
  singleClickOpen: boolean;
  /** Scrollbars appear while you scroll. Off: never, everything still scrolls. */
  showScrollbars: boolean;
  /** Lists glide to where the wheel sends them (lib/smooth-scroll). */
  smoothScroll: boolean;
  /** How long they glide, 0-100. */
  scrollSmoothness: number;
  /** Menus, tooltips, notifications and the Settings sidebar: plain, or glass. */
  surface: Surface;
  /** How that glass looks. */
  glass: Glass;
  /** Projects: Notion database id (parsed from the URL the user pastes). */
  notionDbId: string;
  /** Projects: local staging folder that project downloads land in. */
  projectStaging: string;
  /** Projects: copy a finished project to its hard drives automatically. */
  autoCopy: boolean;
  /** Projects: write Downloaded / Copied progress back to Notion. */
  notionWriteBack: boolean;
  /** A Notion token has been saved to the keychain (the token itself never lives here). */
  notionTokenSet: boolean;
  /** Sidebar items in the user's order (dragged into place); see lib/sidebar-order. */
  sidebarOrder: string[];
  /** A notification at the top of the window when a download finishes or fails. */
  completionPopups: boolean;
  /** Projects: where projects can be downloaded (PC name + folder), picked per project. */
  saveLocations: SaveLocation[];
  /** Projects: the location picked last time, pre-selected next time. */
  lastLocationId: string;
  /** Projects: post "Downloading to PC > folder" on the Notion card when a download starts. */
  postLocationNote: boolean;
  /** Reviews: who else to tag when revisions go to Notion (remembered from last time). */
  reviewAlsoTag: { id: string; name: string }[];
}

const DEFAULTS: AppSettings = {
  autoIndex: false,
  liveIndex: true,
  showTransferDrawer: true,
  notifyOnComplete: true,
  completionSound: true,
  singleClickOpen: false,
  showScrollbars: false,
  smoothScroll: true,
  scrollSmoothness: 40,
  surface: "solid",
  glass: MATERIALS.regular,
  notionDbId: "",
  projectStaging: "",
  autoCopy: false,
  notionWriteBack: true,
  notionTokenSet: false,
  completionPopups: true,
  sidebarOrder: [],
  saveLocations: [],
  lastLocationId: "",
  postLocationNote: true,
  reviewAlsoTag: [],
};

function load(): AppSettings {
  const saved = loadJson<Partial<AppSettings>>(KEY, {});
  return { ...DEFAULTS, ...saved, glass: savedGlass(saved.glass) };
}

interface SettingsState extends AppSettings {
  setAutoIndex: (v: boolean) => void;
  setLiveIndex: (v: boolean) => void;
  setShowTransferDrawer: (v: boolean) => void;
  setNotifyOnComplete: (v: boolean) => void;
  setCompletionSound: (v: boolean) => void;
  setSingleClickOpen: (v: boolean) => void;
  setShowScrollbars: (v: boolean) => void;
  setSmoothScroll: (v: boolean) => void;
  setScrollSmoothness: (v: number) => void;
  setSurface: (v: Surface) => void;
  setGlass: (v: Glass) => void;
  setNotionDbId: (v: string) => void;
  setProjectStaging: (v: string) => void;
  setAutoCopy: (v: boolean) => void;
  setNotionWriteBack: (v: boolean) => void;
  setNotionTokenSet: (v: boolean) => void;
  /** Add a location (or reuse the same PC + folder); returns it. */
  addSaveLocation: (pc: string, path: string) => SaveLocation;
  removeSaveLocation: (id: string) => void;
  setLastLocationId: (id: string) => void;
  setPostLocationNote: (v: boolean) => void;
  setReviewAlsoTag: (v: { id: string; name: string }[]) => void;
  setCompletionPopups: (v: boolean) => void;
  setSidebarOrder: (v: string[]) => void;
}

export const useSettings = create<SettingsState>((set, get) => {
  const pick = (s: AppSettings): AppSettings => ({
    autoIndex: s.autoIndex,
    liveIndex: s.liveIndex,
    showTransferDrawer: s.showTransferDrawer,
    notifyOnComplete: s.notifyOnComplete,
    completionSound: s.completionSound,
    singleClickOpen: s.singleClickOpen,
    showScrollbars: s.showScrollbars,
    smoothScroll: s.smoothScroll,
    scrollSmoothness: s.scrollSmoothness,
    surface: s.surface,
    glass: s.glass,
    notionDbId: s.notionDbId,
    projectStaging: s.projectStaging,
    autoCopy: s.autoCopy,
    notionWriteBack: s.notionWriteBack,
    notionTokenSet: s.notionTokenSet,
    completionPopups: s.completionPopups,
    sidebarOrder: s.sidebarOrder,
    saveLocations: s.saveLocations,
    lastLocationId: s.lastLocationId,
    postLocationNote: s.postLocationNote,
    reviewAlsoTag: s.reviewAlsoTag,
  });
  // Persist the WHOLE settings object on any change (so one setter never drops
  // the others' values).
  const persist = (patch: Partial<AppSettings>) => {
    saveJson(KEY, { ...pick(get()), ...patch });
    set(patch);
  };
  return {
    ...load(),
    setAutoIndex: (autoIndex) => persist({ autoIndex }),
    setLiveIndex: (liveIndex) => persist({ liveIndex }),
    setShowTransferDrawer: (showTransferDrawer) => persist({ showTransferDrawer }),
    setNotifyOnComplete: (notifyOnComplete) => persist({ notifyOnComplete }),
    setCompletionSound: (completionSound) => persist({ completionSound }),
    setSingleClickOpen: (singleClickOpen) => persist({ singleClickOpen }),
    setShowScrollbars: (showScrollbars) => persist({ showScrollbars }),
    setSmoothScroll: (smoothScroll) => persist({ smoothScroll }),
    setScrollSmoothness: (v) => persist({ scrollSmoothness: Math.max(0, Math.min(100, Math.round(v))) }),
    setSurface: (surface) => persist({ surface }),
    setGlass: (glass) => persist({ glass: cleanGlass(glass) }),
    setNotionDbId: (notionDbId) => persist({ notionDbId }),
    setProjectStaging: (projectStaging) => persist({ projectStaging }),
    setAutoCopy: (autoCopy) => persist({ autoCopy }),
    setNotionWriteBack: (notionWriteBack) => persist({ notionWriteBack }),
    setNotionTokenSet: (notionTokenSet) => persist({ notionTokenSet }),
    addSaveLocation: (pc, path) => {
      const same = get().saveLocations.find((l) => l.pc.trim().toLowerCase() === pc.trim().toLowerCase() && l.path === path);
      if (same) return same;
      const loc: SaveLocation = { id: `loc_${Date.now().toString(36)}`, pc: pc.trim(), path };
      persist({ saveLocations: [...get().saveLocations, loc] });
      return loc;
    },
    removeSaveLocation: (id) => persist({ saveLocations: get().saveLocations.filter((l) => l.id !== id) }),
    setLastLocationId: (lastLocationId) => persist({ lastLocationId }),
    setPostLocationNote: (postLocationNote) => persist({ postLocationNote }),
    setReviewAlsoTag: (reviewAlsoTag) => persist({ reviewAlsoTag }),
    setCompletionPopups: (completionPopups) => persist({ completionPopups }),
    setSidebarOrder: (sidebarOrder) => persist({ sidebarOrder }),
  };
});

/** These choices live on the page itself, so every part of FDM follows them (index.css). */
const applyLook = (s: Pick<AppSettings, "showScrollbars" | "surface" | "glass">) => {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  root.classList.toggle("no-scrollbars", !s.showScrollbars);
  root.dataset.surface = s.surface === "frosted" ? "frosted" : "solid";
  for (const [k, v] of Object.entries(glassVars(s.glass))) root.style.setProperty(k, v);
};
applyLook(useSettings.getState());
useSettings.subscribe((s, was) => {
  if (s.showScrollbars !== was.showScrollbars || s.surface !== was.surface || s.glass !== was.glass) applyLook(s);
});

/** Smooth scrolling runs while it's on; a computer set to reduce motion goes without. */
let stopScroll: (() => void) | null = null;
const applyScroll = (on: boolean) => {
  if (typeof window === "undefined") return;
  stopScroll?.();
  const still = window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches;
  stopScroll = on && !still ? startSmoothScroll(() => useSettings.getState().scrollSmoothness) : null;
};
applyScroll(useSettings.getState().smoothScroll);
useSettings.subscribe((s, was) => {
  if (s.smoothScroll !== was.smoothScroll) applyScroll(s.smoothScroll);
});

/** Notion is set up: a database id and a saved token. Projects and Drives only appear then. */
export const notionReady = (s: Pick<AppSettings, "notionDbId" | "notionTokenSet">) => !!s.notionDbId && s.notionTokenSet;

/** Same key as FOLDER_KEY in lib/ingest (not imported: ingest pulls in stores that import this one). */
const DEFAULT_FOLDER_KEY = "default_download_folder";

/** The folder project downloads stage into: the chosen staging folder, else the default download folder. */
export function effectiveStaging(): string {
  return useSettings.getState().projectStaging || loadRaw(DEFAULT_FOLDER_KEY, "");
}
