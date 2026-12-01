import { create } from "zustand";

/**
 * FDM's own file browser (replaces the native OS dialogs). Promise-based like
 * the native API: `pickFolder` / `pickSave` / `pickOpen` open the in-app picker
 * and resolve with the choice, or null on cancel.
 */
export type PickerMode = "save" | "folder" | "open";

export interface PickRequest {
  mode: PickerMode;
  title?: string;
  subtitle?: string;
  /** Folder to open in (falls back to the last one used for `purpose`). */
  startDir?: string;
  /** save: suggested file name. */
  defaultName?: string;
  /** save: the name is decided elsewhere (e.g. yt-dlp names media) - folder only. */
  nameLocked?: boolean;
  /** open: allow picking several. */
  multiple?: boolean;
  /** open: pick folders instead of files. */
  directory?: boolean;
  /** open/save: only these extensions are pickable (lower-case, no dot). */
  extensions?: string[];
  /** Label for the confirm button. */
  confirmLabel?: string;
  /** Remembers the last folder per purpose ("download", "upload", …). */
  purpose?: string;
}

export type PickResult = { dir: string; name: string } | string | string[];

interface PickerState {
  current: (PickRequest & { resolve: (r: PickResult | null) => void }) | null;
  open: (req: PickRequest) => Promise<PickResult | null>;
  finish: (r: PickResult | null) => void;
}

export const useFilePicker = create<PickerState>((set, get) => ({
  current: null,
  open: (req) =>
    new Promise((resolve) => {
      get().current?.resolve(null);
      set({ current: { ...req, resolve } });
    }),
  finish: (r) => {
    const cur = get().current;
    if (!cur) return;
    set({ current: null });
    cur.resolve(r);
  },
}));

export async function pickFolder(opts: Omit<PickRequest, "mode"> = {}): Promise<string | null> {
  const r = await useFilePicker.getState().open({ ...opts, mode: "folder" });
  return typeof r === "string" ? r : null;
}

export async function pickSave(opts: Omit<PickRequest, "mode"> = {}): Promise<{ dir: string; name: string } | null> {
  const r = await useFilePicker.getState().open({ ...opts, mode: "save" });
  return r && typeof r === "object" && !Array.isArray(r) ? r : null;
}

export async function pickOpen(opts: Omit<PickRequest, "mode"> = {}): Promise<string[] | null> {
  const r = await useFilePicker.getState().open({ ...opts, mode: "open" });
  return Array.isArray(r) && r.length ? r : null;
}
