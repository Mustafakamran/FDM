import { create } from "zustand";
import { loadJson, saveJson } from "../lib/persisted";

/**
 * In-app "Save download" prompt (replaces the native OS save panel for browser
 * captures when "Ask where to save" is on). Promise-based: `ask()` opens the
 * dialog and resolves with the user's choice, or null on cancel.
 */
export interface SaveRequest {
  /** Suggested file name (editable unless `nameLocked`). */
  name: string;
  /** Folder to preselect. */
  folder: string;
  /** Media captures are named by the downloader (yt-dlp) - only the folder matters. */
  nameLocked?: boolean;
  /** Where it came from, shown as context (e.g. the page host). */
  source?: string;
}
export interface SaveChoice {
  dir: string;
  name: string;
}

const RECENT_KEY = "recent_download_dests_v1";
const MAX_RECENT = 5;

interface SavePromptState {
  current: (SaveRequest & { resolve: (c: SaveChoice | null) => void }) | null;
  recent: string[];
  ask: (req: SaveRequest) => Promise<SaveChoice | null>;
  /** Close the open prompt with a result (null = cancelled). */
  finish: (choice: SaveChoice | null) => void;
  /** Put a folder at the top of the recent list. */
  remember: (dir: string) => void;
}

export const useSavePrompt = create<SavePromptState>((set, get) => ({
  current: null,
  recent: loadJson<string[]>(RECENT_KEY, []),

  ask: (req) =>
    new Promise<SaveChoice | null>((resolve) => {
      // A second capture while one is open: cancel the first rather than drop the new one.
      get().current?.resolve(null);
      set({ current: { ...req, resolve } });
    }),

  remember: (dir) => {
    const recent = [dir, ...get().recent.filter((d) => d !== dir)].slice(0, MAX_RECENT);
    saveJson(RECENT_KEY, recent);
    set({ recent });
  },

  finish: (choice) => {
    const cur = get().current;
    if (!cur) return;
    if (choice) get().remember(choice.dir);
    set({ current: null });
    cur.resolve(choice);
  },
}));
