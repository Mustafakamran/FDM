import { describe, expect, it } from "vitest";
import { LAZY_CHUNKS } from "./lazy-chunks";

const sources = import.meta.glob<string>("../**/*.{ts,tsx}", { query: "?raw", import: "default", eager: true });

/** "../components/ReviewPanel.tsx" + "../lib/review-pdf" -> "lib/review-pdf" (packages stay as they are). */
function resolve(file: string, spec: string): string {
  if (!spec.startsWith(".")) return spec;
  return new URL(spec, new URL(file, "http://src/lib/")).pathname.slice(1);
}

describe("lazy chunks", () => {
  it("lists everything loaded on demand, so a background update can't strand it", () => {
    const needed = new Set<string>();
    for (const [file, text] of Object.entries(sources)) {
      if (/\.test\.tsx?$|\/dev\/|lazy-chunks\.ts$/.test(file)) continue;
      for (const m of text.matchAll(/(?<!typeof )\bimport\("([^"]+)"\)/g)) needed.add(resolve(file, m[1]));
    }
    // App loads at startup, Tauri's packages are in the main bundle, dev/ never ships.
    const onDemand = [...needed].filter((s) => s !== "App" && !s.startsWith("@tauri-apps/") && !s.startsWith("dev/"));
    expect(onDemand.sort()).toEqual(Object.keys(LAZY_CHUNKS).sort());
  });
});
