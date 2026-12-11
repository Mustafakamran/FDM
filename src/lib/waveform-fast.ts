/**
 * A waveform without reading the whole file: for uncompressed audio (WAV / AIFF) read the header,
 * then a few hundred small evenly spaced pieces, and take each piece's loudest sample. A 1 GB WAV
 * costs a few MB. Pieces arrive coarse-to-fine so the shape shows up almost at once.
 */

export interface PcmHeader {
  channels: number;
  bits: number;
  float: boolean;
  littleEndian: boolean;
  blockAlign: number;
  dataOffset: number;
  dataSize: number;
}

/** WAV (RIFF, PCM / float / extensible) or AIFF (big-endian PCM); null for anything else. */
export function parsePcmHeader(buf: ArrayBuffer): PcmHeader | null {
  const v = new DataView(buf);
  const tag = (o: number) => (o + 4 <= buf.byteLength ? String.fromCharCode(v.getUint8(o), v.getUint8(o + 1), v.getUint8(o + 2), v.getUint8(o + 3)) : "");
  if (tag(0) === "RIFF" && tag(8) === "WAVE") {
    let o = 12;
    let fmt: Omit<PcmHeader, "dataOffset" | "dataSize"> | null = null;
    while (o + 8 <= buf.byteLength) {
      const id = tag(o);
      const size = v.getUint32(o + 4, true);
      if (id === "fmt " && o + 24 <= buf.byteLength) {
        let format = v.getUint16(o + 8, true);
        if (format === 0xfffe && o + 34 <= buf.byteLength) format = v.getUint16(o + 32, true); // extensible
        if (format !== 1 && format !== 3) return null;
        const channels = v.getUint16(o + 10, true);
        const blockAlign = v.getUint16(o + 20, true);
        const bits = v.getUint16(o + 22, true);
        fmt = { channels, bits, float: format === 3, littleEndian: true, blockAlign };
      } else if (id === "data") {
        if (!fmt || !fmt.channels || !fmt.blockAlign) return null;
        return { ...fmt, dataOffset: o + 8, dataSize: size };
      }
      o += 8 + size + (size % 2);
    }
    return null;
  }
  if (tag(0) === "FORM" && (tag(8) === "AIFF" || tag(8) === "AIFC")) {
    let o = 12;
    let channels = 0;
    let bits = 0;
    while (o + 8 <= buf.byteLength) {
      const id = tag(o);
      const size = v.getUint32(o + 4, false);
      if (id === "COMM" && o + 16 <= buf.byteLength) {
        channels = v.getUint16(o + 8, false);
        bits = v.getUint16(o + 14, false);
        if (tag(8) === "AIFC" && o + 30 <= buf.byteLength && !["NONE", "twos"].includes(tag(o + 26))) return null;
      } else if (id === "SSND") {
        if (!channels || !bits) return null;
        const offset = v.getUint32(o + 8, false);
        return { channels, bits, float: false, littleEndian: false, blockAlign: channels * Math.ceil(bits / 8), dataOffset: o + 16 + offset, dataSize: size - 8 - offset };
      }
      o += 8 + size + (size % 2);
    }
  }
  return null;
}

/** Loudest sample (0..1) in a run of interleaved PCM frames; a trailing partial frame is ignored. */
export function pcmPeak(bytes: Uint8Array, h: PcmHeader): number {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const bps = Math.ceil(h.bits / 8);
  const frames = Math.floor(bytes.byteLength / h.blockAlign);
  // ~2000 frames is plenty for a peak.
  const stride = Math.max(1, Math.floor(frames / 2000));
  let m = 0;
  for (let f = 0; f < frames; f += stride) {
    for (let c = 0; c < h.channels; c++) {
      const o = f * h.blockAlign + c * bps;
      let s = 0;
      if (h.float) s = h.bits === 64 ? v.getFloat64(o, h.littleEndian) : v.getFloat32(o, h.littleEndian);
      else if (bps === 1) s = (v.getUint8(o) - 128) / 128;
      else if (bps === 2) s = v.getInt16(o, h.littleEndian) / 32768;
      else if (bps === 3) {
        const b0 = v.getUint8(o), b1 = v.getUint8(o + 1), b2 = v.getUint8(o + 2);
        let x = h.littleEndian ? b0 | (b1 << 8) | (b2 << 16) : b2 | (b1 << 8) | (b0 << 16);
        if (x & 0x800000) x -= 0x1000000;
        s = x / 8388608;
      } else if (bps === 4) s = v.getInt32(o, h.littleEndian) / 2147483648;
      const a = Math.abs(s);
      if (a > m) m = a;
    }
  }
  return Math.min(1, m);
}

/** `n` byte ranges [start, end] (inclusive) of up to `chunk` bytes, spread over the data, frame-aligned. */
export function sampleRanges(dataOffset: number, dataSize: number, n: number, chunk: number, blockAlign: number): [number, number][] {
  const len = Math.max(blockAlign, Math.floor(Math.min(chunk, dataSize) / blockAlign) * blockAlign);
  const span = Math.max(0, dataSize - len);
  const out: [number, number][] = [];
  for (let i = 0; i < n; i++) {
    const rel = n > 1 ? Math.floor((span * i) / (n - 1) / blockAlign) * blockAlign : 0;
    out.push([dataOffset + rel, dataOffset + rel + len - 1]);
  }
  return out;
}

/** Every index 0..n-1 once, in an order that spreads early picks across the whole range. */
export function coarseToFine(n: number): number[] {
  const seen = new Set<number>();
  const out: number[] = [];
  for (let step = 1 << Math.ceil(Math.log2(Math.max(1, n))); step >= 1; step >>= 1) {
    for (let i = 0; i < n; i += step) {
      if (!seen.has(i)) {
        seen.add(i);
        out.push(i);
      }
    }
  }
  return out;
}

/** Fit samples to `bars` bars: the loudest sample in each bar's stretch (null where none has arrived). */
export function resample(values: (number | null)[], bars: number): (number | null)[] {
  const out: (number | null)[] = [];
  const n = values.length;
  for (let b = 0; b < bars; b++) {
    const from = Math.floor((b * n) / bars);
    const to = Math.max(from + 1, Math.floor(((b + 1) * n) / bars));
    let m: number | null = null;
    for (let i = from; i < to && i < n; i++) {
      const v = values[i];
      if (v !== null && (m === null || v > m)) m = v;
    }
    out.push(m);
  }
  return out;
}
