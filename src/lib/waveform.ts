/**
 * Waveform data for the audio viewer: one bar per `buckets`, each the loudest sample in its stretch
 * (across channels), gently compressed so quiet passages still show, scaled so the loudest bar is 1.
 */
export function peaks(channels: Float32Array[], buckets: number): number[] {
  const n = channels[0]?.length ?? 0;
  const out = new Array<number>(buckets).fill(0);
  if (!n || buckets <= 0) return out;
  const step = n / buckets;
  for (let b = 0; b < buckets; b++) {
    const from = Math.floor(b * step);
    const to = Math.max(from + 1, Math.floor((b + 1) * step));
    let m = 0;
    for (const ch of channels) {
      // Sample at most ~400 points per bar: plenty for the peak, quick on long files.
      const stride = Math.max(1, Math.floor((to - from) / 400));
      for (let i = from; i < to && i < n; i += stride) {
        const v = Math.abs(ch[i]);
        if (v > m) m = v;
      }
    }
    out[b] = Math.sqrt(m);
  }
  const top = Math.max(...out);
  return top > 0 ? out.map((v) => v / top) : out;
}

export function fmtTime(sec: number): string {
  const s = Number.isFinite(sec) && sec > 0 ? Math.floor(sec) : 0;
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = String(s % 60).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${ss}` : `${m}:${ss}`;
}

const SPEEDS = [0.75, 1, 1.25, 1.5, 2];
export function nextSpeed(cur: number): number {
  const i = SPEEDS.indexOf(cur);
  return SPEEDS[(i + 1) % SPEEDS.length];
}
