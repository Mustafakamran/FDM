import { describe, it, expect, beforeAll } from "vitest";

// extension/settings.js is a plain script (content scripts and the service worker can't use ES
// modules) that publishes itself on globalThis.FDMSettings.
type Api = {
  DEFAULTS: Record<string, unknown>;
  normalize: (raw: unknown) => Settings;
  categoryOf: (filename: string, mime?: string) => string;
  shouldIntercept: (d: { url: string; filename?: string; mime?: string; size?: number; pageHost?: string }, s: Settings) => boolean;
  buttonAllowed: (kind: "link" | "image" | "video", t: { host: string; width?: number; height?: number }, s: Settings) => boolean;
};
type Settings = {
  intercept: boolean;
  showDialog: boolean;
  minSizeMB: number;
  types: Record<string, boolean>;
  neverSites: string[];
  buttons: { enabled: boolean; link: boolean; image: boolean; video: boolean; minMediaWidth: number; minMediaHeight: number; hiddenOn: string[] };
};
let api: Api;
beforeAll(async () => {
  // @ts-expect-error - plain browser script, no type declarations
  await import("../../extension/settings.js");
  api = (globalThis as unknown as { FDMSettings: Api }).FDMSettings;
});

const MB = 1024 * 1024;

describe("extension settings", () => {
  it("fills in defaults and keeps what the user set", () => {
    const s = api.normalize({ minSizeMB: 5, buttons: { image: true } });
    expect(s.minSizeMB).toBe(5);
    expect(s.buttons.image).toBe(true);
    expect(s.buttons.video).toBe(true);
    expect(s.intercept).toBe(true);
    expect(s.showDialog).toBe(true);
    expect(api.normalize(null).types.video).toBe(true);
  });

  it("sorts files into types by extension, then by mime", () => {
    expect(api.categoryOf("clip.MOV")).toBe("video");
    expect(api.categoryOf("song.flac")).toBe("audio");
    expect(api.categoryOf("pack.zip")).toBe("archive");
    expect(api.categoryOf("brief.pdf")).toBe("document");
    expect(api.categoryOf("shot.jpg")).toBe("image");
    expect(api.categoryOf("setup.dmg")).toBe("program");
    expect(api.categoryOf("download", "video/mp4")).toBe("video");
    expect(api.categoryOf("blob.xyz")).toBe("other");
  });

  describe("which browser downloads FDM takes over", () => {
    const s = () => api.normalize({});
    it("big files of an enabled type", () => {
      expect(api.shouldIntercept({ url: "https://x.com/a.zip", filename: "a.zip", size: 50 * MB }, s())).toBe(true);
    });
    it("not files under the minimum size", () => {
      expect(api.shouldIntercept({ url: "https://x.com/a.zip", filename: "a.zip", size: 200 * 1024 }, s())).toBe(false);
    });
    it("unknown size still goes to FDM", () => {
      expect(api.shouldIntercept({ url: "https://x.com/a.zip", filename: "a.zip", size: -1 }, s())).toBe(true);
    });
    it("not types you switched off (images are off by default)", () => {
      expect(api.shouldIntercept({ url: "https://x.com/p.png", filename: "p.png", size: 9 * MB }, s())).toBe(false);
    });
    it("not on sites you excluded, by page or file host (subdomains too)", () => {
      const ex = api.normalize({ neverSites: ["example.com"] });
      expect(api.shouldIntercept({ url: "https://cdn.example.com/a.zip", filename: "a.zip", size: 50 * MB }, ex)).toBe(false);
      expect(api.shouldIntercept({ url: "https://other.net/a.zip", filename: "a.zip", size: 50 * MB, pageHost: "www.example.com" }, ex)).toBe(false);
    });
    it("nothing when interception is off", () => {
      expect(api.shouldIntercept({ url: "https://x.com/a.zip", filename: "a.zip", size: 50 * MB }, api.normalize({ intercept: false }))).toBe(false);
    });
  });

  describe("on-page FDM buttons", () => {
    const s = () => api.normalize({});
    it("video buttons only on videos big enough (no thumbnails)", () => {
      expect(api.buttonAllowed("video", { host: "www.instagram.com", width: 640, height: 360 }, s())).toBe(true);
      expect(api.buttonAllowed("video", { host: "www.instagram.com", width: 240, height: 320 }, s())).toBe(false);
    });
    it("image buttons are off by default", () => {
      expect(api.buttonAllowed("image", { host: "pinterest.com", width: 800, height: 800 }, s())).toBe(false);
    });
    it("hidden on sites you list, and everywhere with the master switch off", () => {
      const hidden = api.normalize({ buttons: { hiddenOn: ["pinterest.com"] } });
      expect(api.buttonAllowed("video", { host: "in.pinterest.com", width: 800, height: 600 }, hidden)).toBe(false);
      expect(api.buttonAllowed("link", { host: "x.com" }, api.normalize({ buttons: { enabled: false } }))).toBe(false);
      expect(api.buttonAllowed("link", { host: "x.com" }, s())).toBe(true);
    });
  });
});
