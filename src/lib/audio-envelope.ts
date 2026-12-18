import { FLOOR_DB } from "./audio-meter";

/** The parts of a decoded AudioBuffer the envelope needs. */
export interface Decoded {
  sampleRate: number;
  numberOfChannels: number;
  length: number;
  getChannelData(channel: number): Float32Array;
}

/** 20 ms steps: finer than a frame, so a short peak isn't missed. */
const STEP = 0.02;
/** How far back from the playhead a reading looks: about what a frame of the meter covers. */
const LOOK_BACK = 0.05;

interface Piece {
  start: number;
  end: number;
  /** Loudest sample per STEP, per side. */
  peaks: [Float32Array, Float32Array];
}

/**
 * Audio levels over time, built from the pieces of a stream as they load. The Mac's web engine
 * can't hand a streamed video's sound to Web Audio (it reads as silence, WebKit bug 180696), so
 * the review player decodes the audio pieces itself and the meter reads levels from here,
 * following the playhead.
 */
export class Envelope {
  private pieces: Piece[] = [];

  add(start: number, audio: Decoded) {
    const per = Math.max(1, Math.round(audio.sampleRate * STEP));
    const steps = Math.ceil(audio.length / per);
    const side = (c: number) => {
      const data = audio.getChannelData(Math.min(c, audio.numberOfChannels - 1));
      const out = new Float32Array(steps);
      for (let i = 0; i < data.length; i++) {
        const s = Math.abs(data[i]);
        const k = (i / per) | 0;
        if (s > out[k]) out[k] = s;
      }
      return out;
    };
    const left = side(0);
    const piece: Piece = { start, end: start + audio.length / audio.sampleRate, peaks: [left, audio.numberOfChannels > 1 ? side(1) : left] };
    // Loaded again (a seek back, a quality change): the new copy replaces the old.
    this.pieces = this.pieces.filter((p) => Math.abs(p.start - start) > STEP / 2);
    this.pieces.push(piece);
    this.pieces.sort((a, b) => a.start - b.start);
  }

  /** Left and right peak (dBFS) just before `t`, or null if that stretch hasn't loaded. */
  at(t: number): [number, number] | null {
    const piece = this.pieces.find((p) => t >= p.start && t < p.end);
    if (!piece) return null;
    const to = Math.min(piece.peaks[0].length - 1, Math.floor((t - piece.start) / STEP));
    const from = Math.max(0, Math.floor((t - LOOK_BACK - piece.start) / STEP));
    const db = (peaks: Float32Array) => {
      let m = 0;
      for (let i = from; i <= to; i++) if (peaks[i] > m) m = peaks[i];
      return m > 0 ? Math.max(FLOOR_DB, 20 * Math.log10(m)) : FLOOR_DB;
    };
    return [db(piece.peaks[0]), db(piece.peaks[1])];
  }

  clear() {
    this.pieces = [];
  }
}
