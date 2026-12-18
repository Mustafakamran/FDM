import { create } from "zustand";
import { loadRaw, saveRaw } from "../lib/persisted";

const KEY = "review_audio_meter";

/**
 * waiting: on, but no sound read yet (a click starts it, or the stream is still loading).
 * live: levels coming in. unavailable: this video's sound can't be read.
 */
export type MeterStatus = "waiting" | "live" | "unavailable";

interface MeterState {
  on: boolean;
  status: MeterStatus;
  setOn: (on: boolean) => void;
  setStatus: (s: MeterStatus) => void;
}

export const useAudioMeter = create<MeterState>((set) => ({
  on: loadRaw(KEY, "1") === "1",
  status: "waiting",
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
