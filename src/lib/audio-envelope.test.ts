import { describe, expect, it } from "vitest";
import { FLOOR_DB } from "./audio-meter";
import { Envelope } from "./audio-envelope";

/** A decoded piece of audio, like AudioBuffer: `rate` samples a second, given per channel. */
function piece(rate: number, ...channels: number[][]) {
  return {
    sampleRate: rate,
    numberOfChannels: channels.length,
    length: channels[0].length,
    getChannelData: (c: number) => Float32Array.from(channels[c]),
  };
}

/** One second at 100 samples a second: quiet (0.1) except for a loud (0.8) stretch at 0.5-0.6 s. */
const second = () => Array.from({ length: 100 }, (_, i) => (i >= 50 && i < 60 ? 0.8 : 0.1));

describe("Envelope", () => {
  it("knows nothing about times it hasn't been given", () => {
    const e = new Envelope();
    expect(e.at(3)).toBeNull();
  });

  it("reads each side's loudest level just before the playhead", () => {
    const e = new Envelope();
    e.add(10, piece(100, second(), second().map((s) => s / 2)));
    const [l, r] = e.at(10.58)!;
    expect(l).toBeCloseTo(20 * Math.log10(0.8), 1);
    expect(r).toBeCloseTo(20 * Math.log10(0.4), 1);
    expect(e.at(10.3)![0]).toBeCloseTo(20 * Math.log10(0.1), 1);
  });

  it("shows mono on both sides", () => {
    const e = new Envelope();
    e.add(0, piece(100, second()));
    const [l, r] = e.at(0.55)!;
    expect(l).toBe(r);
  });

  it("finds the right piece among several, in any order, and replaces one loaded again", () => {
    const e = new Envelope();
    e.add(2, piece(100, Array(100).fill(0.5)));
    e.add(0, piece(100, Array(200).fill(0.25)));
    expect(e.at(1)![0]).toBeCloseTo(20 * Math.log10(0.25), 1);
    expect(e.at(2.5)![0]).toBeCloseTo(20 * Math.log10(0.5), 1);
    e.add(2, piece(100, Array(100).fill(1)));
    expect(e.at(2.5)![0]).toBeCloseTo(0, 1);
  });

  it("reads silence as the bottom of the meter", () => {
    const e = new Envelope();
    e.add(0, piece(100, Array(100).fill(0)));
    expect(e.at(0.5)).toEqual([FLOOR_DB, FLOOR_DB]);
  });

  it("forgets everything when the video changes", () => {
    const e = new Envelope();
    e.add(0, piece(100, second()));
    e.clear();
    expect(e.at(0.5)).toBeNull();
  });
});
