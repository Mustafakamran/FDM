import { create } from "zustand";
import type { Provider } from "../lib/tauri/commands";

export interface FolderNotification {
  id: string;
  /** "folder" (a client dropped a new folder) or "transfer" (a download/upload
   *  finished). Defaults to folder for existing callers. */
  kind?: "folder" | "transfer";
  accountId: string;
  /** Cloud provider for the icon; absent for web/torrent transfers. */
  provider?: Provider;
  accountLabel: string;
  folderName: string;
  path: string;
  /** For a transfer: the local destination folder, opened on click. */
  dest?: string;
  modTime: string;
  size: number | null; // null = computing/unknown
  uploader: string | null; // null = unknown/unavailable
  at: number;
  read: boolean;
}

interface NotifyState {
  items: FolderNotification[];
  panelOpen: boolean;
  add: (n: FolderNotification) => void;
  update: (id: string, patch: Partial<FolderNotification>) => void;
  togglePanel: (open?: boolean) => void;
  markAllRead: () => void;
  clear: () => void;
  remove: (id: string) => void;
}

export const useNotifications = create<NotifyState>((set) => ({
  items: [],
  panelOpen: false,

  add: (n) =>
    set((s) => (s.items.some((i) => i.id === n.id) ? s : { items: [n, ...s.items].slice(0, 200) })),

  update: (id, patch) =>
    set((s) => ({ items: s.items.map((i) => (i.id === id ? { ...i, ...patch } : i)) })),

  togglePanel: (open) =>
    set((s) => {
      const panelOpen = open ?? !s.panelOpen;
      return panelOpen
        ? { panelOpen, items: s.items.map((i) => ({ ...i, read: true })) }
        : { panelOpen };
    }),

  markAllRead: () => set((s) => ({ items: s.items.map((i) => ({ ...i, read: true })) })),

  clear: () => set({ items: [] }),

  remove: (id) => set((s) => ({ items: s.items.filter((i) => i.id !== id) })),
}));

export const unreadCount = (items: FolderNotification[]) => items.filter((i) => !i.read).length;
