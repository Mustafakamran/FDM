/**
 * Connects a review video's sound to the audio meter.
 *
 * Once a <video> is connected to Web Audio, its own volume and mute act before anything Web Audio
 * sees, so the meter would follow the volume slider. Instead the video is left at full level and the
 * player's volume becomes a gain after the meter: the meter shows the file's real level, and what
 * you hear is unchanged. A video can be connected only once, so the connection lives as long as it.
 */

export interface MeterGraph {
  ctx: AudioContext;
  gain: GainNode;
  /** Left and right. Mono is shown on both; anything wider is folded into two. */
  analysers: [AnalyserNode, AnalyserNode];
}

const graphs = new WeakMap<HTMLMediaElement, MeterGraph>();
const pending = new WeakMap<HTMLMediaElement, Promise<MeterGraph | null>>();

export function meterGraphOf(el: HTMLMediaElement | null | undefined): MeterGraph | undefined {
  return el ? graphs.get(el) : undefined;
}

/**
 * The meter's connection for this video, made on first use. Null when the audio engine isn't allowed
 * to start yet (no click on the page so far): the video then plays as before, untouched, and the
 * next click tries again. Must not be used on a video loaded without CORS, which would go silent.
 */
export function meterGraph(el: HTMLMediaElement): Promise<MeterGraph | null> {
  const made = graphs.get(el);
  if (made) {
    if (made.ctx.state === "suspended") void made.ctx.resume();
    return Promise.resolve(made);
  }
  const inFlight = pending.get(el);
  if (inFlight) return inFlight;
  const p = connect(el).finally(() => pending.delete(el));
  pending.set(el, p);
  return p;
}

async function connect(el: HTMLMediaElement): Promise<MeterGraph | null> {
  const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctx) return null;
  const ctx = new Ctx();
  // Routing the video through a context that isn't running would silence it.
  await Promise.race([ctx.resume().catch(() => {}), new Promise((r) => setTimeout(r, 400))]);
  if (ctx.state !== "running") {
    void ctx.close().catch(() => {});
    return null;
  }
  const source = ctx.createMediaElementSource(el);
  const gain = ctx.createGain();
  gain.gain.value = el.muted ? 0 : el.volume;
  source.connect(gain);
  gain.connect(ctx.destination);
  const split = ctx.createChannelSplitter(2);
  source.connect(split);
  const side = (channel: number) => {
    const a = ctx.createAnalyser();
    // About 43 ms at 48 kHz: longer than a frame, so no peak falls between two readings.
    a.fftSize = 2048;
    split.connect(a, channel);
    return a;
  };
  const graph: MeterGraph = { ctx, gain, analysers: [side(0), side(1)] };
  el.volume = 1;
  el.muted = false;
  graphs.set(el, graph);
  return graph;
}

/** The player's volume and mute, wherever they currently live. */
export function setPlayerLevel(el: HTMLMediaElement, volume: number, muted: boolean) {
  const g = graphs.get(el);
  if (g) {
    g.gain.gain.value = muted ? 0 : volume;
    return;
  }
  el.volume = volume;
  el.muted = muted;
}

/** The video is going away: let its audio engine go too. */
export function disposeMeterGraph(el: HTMLMediaElement | null | undefined) {
  const g = meterGraphOf(el);
  if (!g || !el) return;
  graphs.delete(el);
  void g.ctx.close().catch(() => {});
}
