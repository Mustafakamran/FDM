import { describe, it, expect, vi } from "vitest";

// The backend call and the event listeners never settle here - the UI must not wait on them.
vi.mock("@tauri-apps/api/event", () => ({ listen: () => new Promise(() => {}) }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: () => new Promise(() => {}) }));

import { useIndex } from "./index-store";

describe("indexing one folder", () => {
  it("shows as indexing - with which folder - the moment you ask", () => {
    void useIndex.getState().indexFolder({ id: "drive_a" } as never, "Clients/Wedding raw");
    const e = useIndex.getState().byAccount["drive_a"];
    expect(e.status).toBe("crawling");
    expect(e.target).toBe("Wedding raw");
    expect(e.targetPath).toBe("Clients/Wedding raw");
  });
});
