import { create } from "zustand";
import { loadRaw, saveRaw } from "../lib/persisted";

const TOOLS_KEY = "review_draw_tools";

/** Review player choices that last between videos. The audio meter's live in store/audio-meter. */
interface PlayerPrefs {
  /** The drawing toolbar (pin, shapes, colours) over the video. Off until switched on. */
  drawTools: boolean;
  setDrawTools: (on: boolean) => void;
}

export const usePlayerPrefs = create<PlayerPrefs>((set) => ({
  drawTools: loadRaw(TOOLS_KEY, "0") === "1",
  setDrawTools: (on) => {
    saveRaw(TOOLS_KEY, on ? "1" : "0");
    set({ drawTools: on });
  },
}));
