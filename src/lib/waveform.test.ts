import { describe, it, expect } from "vitest";
import { peaks, fmtTime, nextSpeed } from "./waveform";

describe("peaks", () => {
  it("takes the loudest sample per bar across channels, scaled so the loudest bar is 1", () => {
    const left = new Float32Array([0, 0.1, -0.5, 0.2, 0, 0.05, 0.1, -0.1]);
    const right = new Float32Array([0, 0.2, 0.1, 0.1, 0, 0.0, 0.25, 0.0]);
    const p = peaks([left, right], 4);
    expect(p).toHaveLength(4);
    expect(Math.max(...p)).toBeCloseTo(1);
    expect(p[1]).toBeGreaterThan(p[2]); // the -0.5 bar beats the quiet one
  });
  it("gives a flat line for silence instead of dividing by zero", () => {
    expect(peaks([new Float32Array(100)], 5)).toEqual([0, 0, 0, 0, 0]);
  });
  it("copes with more bars than samples", () => {
    expect(peaks([new Float32Array([0.5, -1])], 6)).toHaveLength(6);
  });
});

describe("fmtTime", () => {
  it("formats m:ss and h:mm:ss", () => {
    expect(fmtTime(25)).toBe("0:25");
    expect(fmtTime(120)).toBe("2:00");
    expect(fmtTime(3725)).toBe("1:02:05");
    expect(fmtTime(NaN)).toBe("0:00");
  });
});

describe("nextSpeed", () => {
  it("cycles through the playback speeds", () => {
    expect(nextSpeed(1)).toBe(1.25);
    expect(nextSpeed(2)).toBe(0.75);
  });
});
