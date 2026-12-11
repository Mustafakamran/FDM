import { coarseToFine, parsePcmHeader, pcmPeak, sampleRanges } from "./waveform-fast";

/**
 * Reading audio for the waveform through the app's media server. That server answers every request
 * with 206 and at most a few MB, so a plain fetch gets only the start of a big file: whole-file
 * reads go range by range, and the quick paths ask only for the pieces they need.
 */

/**
 * One byte range [start, end] (inclusive), plus the file's total size. The total comes from
 * Content-Range when the page can read it - the media server is another origin, so it often can't -
 * otherwise from `size` (the size in the folder listing).
 */
export async function fetchRange(
  url: string,
  start: number,
  end: number | null,
  signal: AbortSignal,
  size?: number,
): Promise<{ bytes: Uint8Array; total: number }> {
  const r = await fetch(url, { signal, headers: { Range: `bytes=${start}-${end ?? ""}` } });
  if (r.status !== 206 && r.status !== 200) throw new Error(`The file couldn't be read (${r.status}).`);
  const bytes = new Uint8Array(await r.arrayBuffer());
  const m = /\/(\d+)\s*$/.exec(r.headers.get("Content-Range") ?? "");
  const total = m ? Number(m[1]) : r.status === 200 ? bytes.length : size && size > 0 ? size : start + bytes.length;
  return { bytes, total };
}

/** The whole file, joined from as many range replies as it takes; null once it passes `maxBytes`. */
export async function fetchAll(url: string, signal: AbortSignal, maxBytes: number, size?: number): Promise<Uint8Array | null> {
  const parts: Uint8Array[] = [];
  let got = 0;
  let total = Infinity;
  while (got < total) {
    const r = await fetchRange(url, got, null, signal, size);
    if (!r.bytes.length) break;
    total = r.total;
    if (total > maxBytes) return null;
    parts.push(r.bytes);
    got += r.bytes.length;
  }
  const out = new Uint8Array(got);
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

/** Run `jobs` with at most `limit` in flight. */
async function pool(jobs: (() => Promise<void>)[], limit: number, signal: AbortSignal) {
  let next = 0;
  const worker = async () => {
    while (next < jobs.length && !signal.aborted) await jobs[next++]();
  };
  await Promise.all(Array.from({ length: Math.min(limit, jobs.length) }, worker));
}

/**
 * Uncompressed audio (WAV / AIFF): read the header, then `n` small pieces of `chunk` bytes spread
 * across the file, coarse-to-fine, calling `onUpdate` with the loudness so far (0..1, square-root
 * compressed, null where a piece hasn't arrived). False when the file isn't PCM, so the caller can
 * fall back to a full decode.
 */
export async function pcmWave(
  url: string,
  signal: AbortSignal,
  n: number,
  chunk: number,
  onUpdate: (samples: (number | null)[]) => void,
  size?: number,
): Promise<boolean> {
  const head = await fetchRange(url, 0, 65535, signal, size);
  const h = parsePcmHeader(head.bytes.buffer.slice(head.bytes.byteOffset, head.bytes.byteOffset + head.bytes.byteLength) as ArrayBuffer);
  if (!h) return false;
  const dataSize = Math.min(h.dataSize, Math.max(0, head.total - h.dataOffset));
  if (dataSize < h.blockAlign) return false;
  const ranges = sampleRanges(h.dataOffset, dataSize, n, chunk, h.blockAlign);
  const samples: (number | null)[] = new Array(n).fill(null);
  const jobs = coarseToFine(n).map((i) => async () => {
    try {
      const { bytes } = await fetchRange(url, ranges[i][0], ranges[i][1], signal);
      samples[i] = Math.sqrt(pcmPeak(bytes, h));
    } catch {
      if (signal.aborted) return;
      samples[i] = 0;
    }
    onUpdate(samples.slice());
  });
  await pool(jobs, 6, signal);
  return !signal.aborted;
}

/**
 * Compressed audio that decodes from any point (MP3, ADTS AAC): decode `n` slices of `chunk` bytes
 * spread across the file and take each one's loudest sample. False when most slices won't decode.
 */
export async function slicedWave(
  url: string,
  total: number,
  signal: AbortSignal,
  n: number,
  chunk: number,
  decode: (bytes: ArrayBuffer) => Promise<Float32Array[]>,
  onUpdate: (samples: (number | null)[]) => void,
): Promise<boolean> {
  const ranges = sampleRanges(0, total, n, chunk, 1);
  const samples: (number | null)[] = new Array(n).fill(null);
  let failed = 0;
  const jobs = coarseToFine(n).map((i) => async () => {
    try {
      const { bytes } = await fetchRange(url, ranges[i][0], ranges[i][1], signal);
      const chans = await decode(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer);
      let m = 0;
      for (const ch of chans) for (let k = 0; k < ch.length; k += 4) m = Math.max(m, Math.abs(ch[k]));
      samples[i] = Math.sqrt(Math.min(1, m));
    } catch {
      if (signal.aborted) return;
      failed++;
      samples[i] = 0;
    }
    onUpdate(samples.slice());
  });
  await pool(jobs, 6, signal);
  return !signal.aborted && failed < n / 2;
}
