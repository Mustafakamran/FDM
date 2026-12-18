import { afterEach, describe, expect, it, vi } from "vitest";
import { disposeMeterGraph, meterGraph, meterGraphOf, setPlayerLevel } from "./audio-graph";

/** Just enough of Web Audio to see what's wired to what. */
class FakeNode {
  out: unknown[] = [];
  connect(n: unknown) {
    this.out.push(n);
    return n;
  }
}
class FakeCtx {
  static runs = true;
  static made: FakeCtx[] = [];
  state = "suspended";
  destination = new FakeNode();
  closed = false;
  sources: unknown[] = [];
  constructor() {
    FakeCtx.made.push(this);
  }
  resume() {
    if (FakeCtx.runs) this.state = "running";
    return Promise.resolve();
  }
  close() {
    this.closed = true;
    return Promise.resolve();
  }
  createMediaElementSource(el: unknown) {
    this.sources.push(el);
    return new FakeNode();
  }
  createGain() {
    return Object.assign(new FakeNode(), { gain: { value: 1 } });
  }
  createChannelSplitter() {
    return new FakeNode();
  }
  createAnalyser() {
    return Object.assign(new FakeNode(), { fftSize: 0 });
  }
}

function video(volume = 0.4, muted = false) {
  return { volume, muted } as HTMLMediaElement;
}

afterEach(() => {
  FakeCtx.runs = true;
  FakeCtx.made = [];
});
vi.stubGlobal("AudioContext", FakeCtx);

describe("meterGraph", () => {
  it("moves the player's volume after the meter, so the meter reads the file's own level", async () => {
    const el = video(0.4);
    const g = await meterGraph(el);
    expect(g).not.toBeNull();
    expect(g!.gain.gain.value).toBe(0.4);
    expect(el.volume).toBe(1);
    expect(el.muted).toBe(false);
    expect(g!.analysers).toHaveLength(2);
  });

  it("keeps a muted player silent", async () => {
    const el = video(0.8, true);
    const g = await meterGraph(el);
    expect(g!.gain.gain.value).toBe(0);
  });

  it("leaves the sound alone when the audio engine isn't allowed to start yet", async () => {
    FakeCtx.runs = false;
    const el = video(0.5);
    expect(await meterGraph(el)).toBeNull();
    expect(FakeCtx.made[0].sources).toHaveLength(0);
    expect(FakeCtx.made[0].closed).toBe(true);
    expect(el.volume).toBe(0.5);
  });

  it("connects a video only once", async () => {
    const el = video();
    const a = await meterGraph(el);
    const b = await meterGraph(el);
    expect(a).toBe(b);
    expect(FakeCtx.made).toHaveLength(1);
  });

  it("closes the audio engine when the video goes away", async () => {
    const el = video();
    await meterGraph(el);
    disposeMeterGraph(el);
    expect(FakeCtx.made[0].closed).toBe(true);
    expect(meterGraphOf(el)).toBeUndefined();
  });
});

describe("setPlayerLevel", () => {
  it("sets the video itself before the meter is connected", () => {
    const el = video(1);
    setPlayerLevel(el, 0.3, false);
    expect(el.volume).toBe(0.3);
    setPlayerLevel(el, 0.3, true);
    expect(el.muted).toBe(true);
  });

  it("sets the gain after it, leaving the video at full level", async () => {
    const el = video(1);
    const g = await meterGraph(el);
    setPlayerLevel(el, 0.25, false);
    expect(g!.gain.gain.value).toBe(0.25);
    setPlayerLevel(el, 0.25, true);
    expect(g!.gain.gain.value).toBe(0);
    expect(el.volume).toBe(1);
    expect(el.muted).toBe(false);
  });
});
