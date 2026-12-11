import { afterEach, describe, expect, it, vi } from "vitest";
import { fetchAll, pcmWave } from "./waveform-load";

/** A 16-bit mono WAV: first half silent, second half full-scale. */
function wav(frames: number): Uint8Array {
  const data = frames * 2;
  const b = new Uint8Array(44 + data);
  const v = new DataView(b.buffer);
  const s = (o: number, t: string) => [...t].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
  s(0, "RIFF");
  v.setUint32(4, 36 + data, true);
  s(8, "WAVE");
  s(12, "fmt ");
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);
  v.setUint16(22, 1, true);
  v.setUint32(24, 48000, true);
  v.setUint32(28, 96000, true);
  v.setUint16(32, 2, true);
  v.setUint16(34, 16, true);
  s(36, "data");
  v.setUint32(40, data, true);
  for (let f = frames / 2; f < frames; f++) v.setInt16(44 + f * 2, -32768, true);
  return b;
}

/** Serve `file` like the app's media server: 206 + Content-Range, at most `cap` bytes per reply. */
function serve(file: Uint8Array, cap = 1 << 30) {
  const calls: string[] = [];
  vi.stubGlobal("fetch", async (_url: string, init?: RequestInit) => {
    const r = (init?.headers as Record<string, string> | undefined)?.Range ?? "bytes=0-";
    calls.push(r);
    const [, a, b] = /bytes=(\d+)-(\d*)/.exec(r)!;
    const start = Number(a);
    const end = Math.min(file.length - 1, b ? Number(b) : file.length - 1, start + cap - 1);
    return new Response(file.slice(start, end + 1), {
      status: 206,
      headers: { "Content-Range": `bytes ${start}-${end}/${file.length}` },
    });
  });
  return calls;
}

afterEach(() => vi.unstubAllGlobals());

describe("fetchAll", () => {
  it("joins capped range replies into the whole file", async () => {
    const file = new Uint8Array(2500).map((_, i) => i % 251);
    const calls = serve(file, 1000);
    const got = await fetchAll("u", new AbortController().signal, 10_000);
    expect(got && Array.from(got)).toEqual(Array.from(file));
    expect(calls.length).toBe(3);
  });

  it("gives up past the byte limit", async () => {
    serve(new Uint8Array(5000), 1000);
    expect(await fetchAll("u", new AbortController().signal, 4000)).toBeNull();
  });
});

describe("pcmWave", () => {
  it("reads a WAV's shape from small pieces, not the whole file", async () => {
    const file = wav(200_000); // ~400 KB
    const calls = serve(file);
    const updates: (number | null)[][] = [];
    const ok = await pcmWave("u", new AbortController().signal, 20, 1024, (s) => updates.push(s));
    expect(ok).toBe(true);
    const last = updates[updates.length - 1];
    expect(last.every((x) => x !== null)).toBe(true);
    expect(last[0]).toBe(0);
    expect(last[19]).toBeCloseTo(1, 2);
    // header + 20 pieces of 1 KB, never the whole file
    expect(calls.length).toBe(21);
  });

  it("returns false for audio that isn't uncompressed PCM", async () => {
    serve(new TextEncoder().encode("ID3 not a wav at all, an mp3 header"));
    expect(await pcmWave("u", new AbortController().signal, 20, 1024, () => {})).toBe(false);
  });
});
