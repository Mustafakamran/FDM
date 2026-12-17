import { afterEach, describe, expect, it, vi } from "vitest";
import { loadProject } from "./load";

afterEach(() => vi.unstubAllGlobals());

const xml = `<?xml version="1.0"?><xmeml version="5"><sequence><name>Cut</name><duration>48</duration><rate><timebase>24</timebase><ntsc>FALSE</ntsc></rate><media><video><track><clipitem id="a"><name>A.mov</name><start>0</start><end>48</end><in>0</in><out>48</out></clipitem></track></video></media></sequence></xmeml>`;

describe("loadProject", () => {
  it("parses on the main thread when the worker's file can't be loaded", async () => {
    class DeadWorker {
      onmessage: unknown = null;
      onerror: ((e: { message: string }) => void) | null = null;
      constructor() {
        setTimeout(() => this.onerror?.({ message: "" }), 0);
      }
      postMessage() {
        throw new Error("nothing should be handed to a worker that never loaded");
      }
      terminate() {}
    }
    vi.stubGlobal("Worker", DeadWorker);
    const bytes = new TextEncoder().encode(xml);
    const p = await loadProject("cut.xml", bytes.buffer as ArrayBuffer);
    expect(p.timelines[0].name).toBe("Cut");
  });
});
