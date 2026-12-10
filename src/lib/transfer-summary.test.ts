import { describe, it, expect, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({ invoke: () => Promise.resolve() }));

import { buildSummary } from "./transfer-summary";

const empty = { jobs: [], uploads: [], queue: [] } as never;

describe("summary for the browser extension", () => {
  it("includes where FDM saves - the default folder and recent ones - for the in-browser dialog", () => {
    const s = buildSummary(empty, { default: "/Users/me/Downloads", recent: ["/Volumes/Footage", "/Users/me/Downloads"] });
    expect(s.folders).toEqual({ default: "/Users/me/Downloads", recent: ["/Volumes/Footage", "/Users/me/Downloads"] });
  });

  it("without folders it still reports transfers", () => {
    const s = buildSummary(empty);
    expect(s.active).toEqual([]);
    expect(s.folders).toEqual({ default: "", recent: [] });
  });
});
