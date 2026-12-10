import { describe, it, expect, vi, beforeEach } from "vitest";

const invokeMock = vi.fn();
vi.mock("@tauri-apps/api/core", () => ({ invoke: (...a: unknown[]) => invokeMock(...a) }));

import { useBrowse, browseKey } from "./browse";
import type { Account } from "../lib/tauri/commands";

const account: Account = { id: "drive_x", provider: "drive", label: "x" };

beforeEach(() => {
  invokeMock.mockReset();
  useBrowse.setState({ listings: {}, loading: {}, errors: {}, sizes: {} });
});

describe("browse store", () => {
  it("caches the listing and computes folder sizes", async () => {
    invokeMock.mockImplementation((_cmd: string, args?: { endpoint?: string }) => {
      if (args?.endpoint === "operations/list")
        return Promise.resolve({
          list: [{ Name: "Sub", Path: "Sub", Size: -1, IsDir: true, ModTime: "", MimeType: "" }],
        });
      if (args?.endpoint === "operations/size") return Promise.resolve({ bytes: 5000, count: 3 });
      return Promise.resolve({});
    });

    await useBrowse.getState().ensure(account, "");
    // Sizes are computed on demand now, not eagerly during ensure.
    await useBrowse.getState().computeSize(account, "Sub");

    const st = useBrowse.getState();
    expect(st.errors[browseKey("drive_x", "")]).toBeUndefined();
    expect(st.listings[browseKey("drive_x", "")]).toHaveLength(1);
    expect(st.sizes[browseKey("drive_x", "Sub")]).toBe(5000);
  });

  it("records an error when listing fails", async () => {
    invokeMock.mockRejectedValue(new Error("boom"));
    await useBrowse.getState().ensure(account, "bad");
    expect(useBrowse.getState().errors[browseKey("drive_x", "bad")]).toMatch(/boom/);
  });
});

describe("pending removals (instant delete)", () => {
  const it1 = { Name: "a.png", Path: "F/a.png", Size: 1, IsDir: false, ModTime: "", MimeType: "" };
  const it2 = { Name: "b.png", Path: "F/b.png", Size: 1, IsDir: false, ModTime: "", MimeType: "" };

  it("hides items right away and brings them back if the delete fails", () => {
    useBrowse.getState().hidePaths("drive_x", ["F/a.png"]);
    expect(useBrowse.getState().isHidden("drive_x", "F/a.png")).toBe(true);
    expect(useBrowse.getState().isHidden("drive_x", "F/b.png")).toBe(false);
    useBrowse.getState().unhidePaths("drive_x", ["F/a.png"]);
    expect(useBrowse.getState().isHidden("drive_x", "F/a.png")).toBe(false);
  });

  it("hides what's inside a hidden folder too", () => {
    useBrowse.getState().hidePaths("drive_x", ["F"]);
    expect(useBrowse.getState().isHidden("drive_x", "F/a.png")).toBe(true);
    expect(useBrowse.getState().isHidden("drive_x", "Fx")).toBe(false);
    useBrowse.getState().unhidePaths("drive_x", ["F"]);
  });

  it("drops deleted items from the cached listing once the delete is done", () => {
    useBrowse.setState({ listings: { [browseKey("drive_x", "F")]: [it1, it2] } });
    useBrowse.getState().hidePaths("drive_x", ["F/a.png"]);
    useBrowse.getState().forgetPaths("drive_x", "F", ["F/a.png"]);
    expect(useBrowse.getState().listings[browseKey("drive_x", "F")]).toEqual([it2]);
    expect(useBrowse.getState().isHidden("drive_x", "F/a.png")).toBe(false);
  });
});
