import { describe, expect, it } from "vitest";
import { CLIP_DB, FLOOR_DB, METER_MARKS, holdPeak, meterPosition, peakDb, zoneFor } from "./audio-meter";

describe("peakDb", () => {
  it("reads the loudest sample, either side of zero, in decibels", () => {
    expect(peakDb(new Float32Array([0.1, -0.5, 0.25]))).toBeCloseTo(-6.02, 2);
    expect(peakDb(new Float32Array([1, 0]))).toBe(0);
  });
  it("treats silence as the bottom of the meter, not minus infinity", () => {
    expect(peakDb(new Float32Array(64))).toBe(FLOOR_DB);
    expect(peakDb(new Float32Array([0.00001]))).toBe(FLOOR_DB);
  });
  it("lets a sample over full scale read above 0 so it counts as a clip", () => {
    expect(peakDb(new Float32Array([1.5]))).toBeGreaterThan(CLIP_DB);
  });
});

describe("meterPosition", () => {
  it("runs from 0 at the floor to 1 at 0 dB, and never outside", () => {
    expect(meterPosition(FLOOR_DB)).toBe(0);
    expect(meterPosition(-200)).toBe(0);
    expect(meterPosition(0)).toBe(1);
    expect(meterPosition(6)).toBe(1);
  });
  it("gives the loud end more room, like Resolve's meter", () => {
    expect(meterPosition(-20)).toBeCloseTo(0.5);
    // 0 to -20 takes as much height as -20 to the floor.
    expect(meterPosition(-10)).toBeGreaterThan(0.7);
    expect(meterPosition(-50)).toBeLessThan(0.15);
  });
  it("always rises with level", () => {
    let last = -1;
    for (let db = FLOOR_DB; db <= 0; db += 0.5) {
      const p = meterPosition(db);
      expect(p).toBeGreaterThanOrEqual(last);
      last = p;
    }
  });
});

describe("zoneFor", () => {
  it("is green below -18, yellow to -6, red above", () => {
    expect(zoneFor(-30)).toBe("green");
    expect(zoneFor(-18.1)).toBe("green");
    expect(zoneFor(-18)).toBe("yellow");
    expect(zoneFor(-6.1)).toBe("yellow");
    expect(zoneFor(-6)).toBe("red");
  });
});

describe("holdPeak", () => {
  it("jumps straight up to a louder peak and holds it", () => {
    expect(holdPeak({ db: -20, at: 0 }, -8, 100)).toEqual({ db: -8, at: 100 });
    expect(holdPeak({ db: -8, at: 100 }, -15, 1500)).toEqual({ db: -8, at: 100 });
  });
  it("falls back once the hold is over, but never below what's playing", () => {
    const after = holdPeak({ db: -8, at: 0 }, -30, 3000);
    expect(after.db).toBeLessThan(-8);
    expect(after.db).toBeGreaterThanOrEqual(-30);
    expect(holdPeak({ db: -8, at: 0 }, -9, 60_000).db).toBe(-9);
  });
});

it("labels the same marks as Resolve", () => {
  expect(METER_MARKS).toEqual([0, -5, -10, -15, -20, -30, -40, -50]);
});
