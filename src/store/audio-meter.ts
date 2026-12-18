import { create } from "zustand";
import { loadRaw, saveRaw } from "../lib/persisted";

const KEY = "review_audio_meter";
const LAYOUT_KEY = "review_audio_meter_layout";

/** Where the meter sits: across the bottom of the side panel, or floating over the video. */
export type MeterLayout = "panel" | "video";
const VIDEO_KEY = "review_audio_meter_box";

/** The floating meter's place and size, as fractions of the video area. */
export interface MeterBox {
  x: number;
  y: number;
  w: number;
  h: number;
}
export const DEFAULT_BOX: MeterBox = { x: 0.03, y: 0.06, w: 0.26, h: 0.09 };
const loadBox = (): MeterBox => {
  try {
    const b = JSON.parse(loadRaw(VIDEO_KEY, "")) as MeterBox;
    return [b.x, b.y, b.w, b.h].every((n) => typeof n === "number" && n >= 0 && n <= 1) ? b : DEFAULT_BOX;
  } catch {
    return DEFAULT_BOX;
  }
};

/**
 * waiting: on, but no sound read yet (a click starts it, or the stream is still loading).
 * live: levels coming in. unavailable: this video's sound can't be read.
 */
export type MeterStatus = "waiting" | "live" | "unavailable";

interface MeterState {
  on: boolean;
  layout: MeterLayout;
  box: MeterBox;
  status: MeterStatus;
  setLayout: (l: MeterLayout) => void;
  setBox: (b: MeterBox) => void;
  setOn: (on: boolean) => void;
  setStatus: (s: MeterStatus) => void;
}

export const useAudioMeter = create<MeterState>((set) => ({
  on: loadRaw(KEY, "1") === "1",
  // Earlier layouts (across the bottom, tall, slim rails) all become the panel meter.
  layout: loadRaw(LAYOUT_KEY, "panel") === "video" ? "video" : "panel",
  box: loadBox(),
  setBox: (box) => {
    saveRaw(VIDEO_KEY, JSON.stringify(box));
    set({ box });
  },
  status: "waiting",
  setLayout: (layout) => {
    saveRaw(LAYOUT_KEY, layout);
    set({ layout });
  },
  setOn: (on) => {
    saveRaw(KEY, on ? "1" : "0");
    set({ on });
  },
  setStatus: (status) => set({ status }),
}));

/** Left and right peak (dBFS) right now, or null when nothing is playing. Set by the review player. */
type Reader = () => [number, number] | null;
let reader: Reader | null = null;

export function setLevelReader(r: Reader | null) {
  reader = r;
}

export function readLevels(): [number, number] | null {
  return reader ? reader() : null;
}
