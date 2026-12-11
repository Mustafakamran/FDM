import { describe, it, expect } from "vitest";
import { parsePcmHeader, pcmPeak, sampleRanges, coarseToFine, resample } from "./waveform-fast";

/** A minimal 16-bit stereo WAV with `frames` frames of the given sample values. */
function wav(samples: number[], channels = 2, extraChunk = false): ArrayBuffer {
  const data = new Int16Array(samples);
  const extra = extraChunk ? 12 : 0;
  const buf = new ArrayBuffer(44 + extra + data.byteLength);
  const v = new DataView(buf);
  const str = (o: number, s: string) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
  str(0, "RIFF");
  v.setUint32(4, buf.byteLength - 8, true);
  str(8, "WAVE");
  str(12, "fmt ");
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true); // PCM
  v.setUint16(22, channels, true);
  v.setUint32(24, 48000, true);
  v.setUint32(28, 48000 * channels * 2, true);
  v.setUint16(32, channels * 2, true);
  v.setUint16(34, 16, true);
  let o = 36;
  if (extraChunk) {
    str(o, "LIST");
    v.setUint32(o + 4, 4, true);
    o += 12;
  }
  str(o, "data");
  v.setUint32(o + 4, data.byteLength, true);
  new Int16Array(buf, o + 8).set(data);
  return buf;
}

describe("parsePcmHeader", () => {
  it("reads a WAV's format and where its samples are, skipping other chunks", () => {
    const h = parsePcmHeader(wav([0, 0, 100, -100], 2, true))!;
    expect(h).toMatchObject({ channels: 2, bits: 16, float: false, littleEndian: true, blockAlign: 4, dataOffset: 56, dataSize: 8 });
  });
  it("returns null for something that isn't PCM audio", () => {
    expect(parsePcmHeader(new TextEncoder().encode("ID3 not a wav at all").buffer)).toBeNull();
  });
});

describe("pcmPeak", () => {
  it("finds the loudest sample across channels, 0..1", () => {
    const buf = wav([0, 0, 16384, -32768, 100, 200]);
    const h = parsePcmHeader(buf)!;
    expect(pcmPeak(new Uint8Array(buf, h.dataOffset), h)).toBeCloseTo(1, 2);
  });
  it("is 0 for silence and ignores a partial frame at the end", () => {
    const buf = wav([0, 0, 0, 0]);
    const h = parsePcmHeader(buf)!;
    expect(pcmPeak(new Uint8Array(buf, h.dataOffset, 7), h)).toBe(0);
  });
});

describe("sampleRanges", () => {
  it("spreads small reads evenly over the audio data, aligned to whole frames", () => {
    const r = sampleRanges(44, 4_000_000, 4, 4096, 4);
    expect(r).toHaveLength(4);
    expect(r[0][0]).toBe(44);
    for (const [a, b] of r) {
      expect((a - 44) % 4).toBe(0);
      expect(b - a + 1).toBeLessThanOrEqual(4096);
      expect(b).toBeLessThan(44 + 4_000_000);
    }
    expect(r[3][0]).toBeGreaterThan(r[2][0]);
  });
});

describe("coarseToFine", () => {
  it("visits every index once, spread out first so the shape appears early", () => {
    const o = coarseToFine(8);
    expect([...o].sort((a, b) => a - b)).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
    expect(o.slice(0, 2)).toEqual([0, 4]);
  });
});

describe("resample", () => {
  it("maps samples onto any number of bars by the loudest in each, keeping gaps as null", () => {
    expect(resample([0.1, 0.9, 0.2, 0.4], 2)).toEqual([0.9, 0.4]);
    expect(resample([null, null, 0.5, null], 2)).toEqual([null, 0.5]);
    expect(resample([0.3], 3)).toEqual([0.3, 0.3, 0.3]);
  });
});
