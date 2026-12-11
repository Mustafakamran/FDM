import { describe, it, expect } from "vitest";
import { resolutionLabel } from "./file-facts";

describe("resolutionLabel", () => {
  it("names the common video sizes", () => {
    expect(resolutionLabel(3840, 2160)).toBe("3840 × 2160 · 4K");
    expect(resolutionLabel(1920, 1080)).toBe("1920 × 1080 · 1080p");
    expect(resolutionLabel(1280, 720)).toBe("1280 × 720 · 720p");
    expect(resolutionLabel(1080, 1920)).toBe("1080 × 1920 · 1080p vertical");
    expect(resolutionLabel(6000, 4000)).toBe("6000 × 4000 · 24 MP");
  });
});
