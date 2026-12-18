/**
 * The maths behind the review player's audio meter (components/AudioMeter.tsx): sample peaks in
 * dBFS, where a level sits on Resolve's uneven scale, its colour, and the peak-hold line.
 */

/** The bottom of the meter. Anything quieter reads as silence. */
export const FLOOR_DB = -60;
/** A sample at or over full scale. */
export const CLIP_DB = 0;
/** The scale printed beside the bars, as on DaVinci Resolve's meter. */
export const METER_MARKS = [0, -5, -10, -15, -20, -30, -40, -50];
/** How long the peak line stays put, then how fast it falls. */
export const HOLD_MS = 1500;
const FALL_DB_PER_S = 20;

/** The loudest sample in a block, in dBFS (0 = full scale). */
export function peakDb(samples: Float32Array): number {
  let peak = 0;
  for (let i = 0; i < samples.length; i++) {
    const s = Math.abs(samples[i]);
    if (s > peak) peak = s;
  }
  if (peak === 0) return FLOOR_DB;
  return Math.max(FLOOR_DB, 20 * Math.log10(peak));
}

/** dB → height (0 to 1). The top 20 dB get half the meter, where mixing decisions happen. */
const ANCHORS: [number, number][] = [
  [0, 1],
  [-20, 0.5],
  [-50, 0.1],
  [FLOOR_DB, 0],
];

export function meterPosition(db: number): number {
  if (db >= 0) return 1;
  if (db <= FLOOR_DB) return 0;
  for (let i = 1; i < ANCHORS.length; i++) {
    const [hiDb, hiPos] = ANCHORS[i - 1];
    const [loDb, loPos] = ANCHORS[i];
    if (db >= loDb) return loPos + ((db - loDb) / (hiDb - loDb)) * (hiPos - loPos);
  }
  return 0;
}

export type Zone = "green" | "yellow" | "red";

export function zoneFor(db: number): Zone {
  if (db >= -6) return "red";
  if (db >= -18) return "yellow";
  return "green";
}

export interface Held {
  db: number;
  /** When it was set (ms). */
  at: number;
}

/** The peak line: jumps up at once, holds for HOLD_MS, then falls, never below the current level. */
export function holdPeak(held: Held, current: number, now: number): Held {
  if (current >= held.db) return { db: current, at: now };
  const late = now - held.at - HOLD_MS;
  if (late <= 0) return held;
  const fallen = held.db - (late / 1000) * FALL_DB_PER_S;
  return fallen <= current ? { db: current, at: now } : { db: fallen, at: held.at };
}
