import { describe, it, expect, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({ invoke: () => Promise.resolve() }));

import { useHistory } from "./history";

describe("clearing download history", () => {
  it("keeps finished uploads", () => {
    useHistory.setState({
      items: [{ jobId: 1, name: "a", accountId: "x", dest: "/d", size: 1, status: "success", at: 1 }],
      uploads: [{ jobId: 2, name: "u", accountId: "x", dest: "/d", size: 1, status: "success", at: 1 }],
    } as never);
    useHistory.getState().clearDownloads();
    expect(useHistory.getState().items).toEqual([]);
    expect(useHistory.getState().uploads).toHaveLength(1);
  });
});
