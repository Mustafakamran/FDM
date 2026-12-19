import { describe, it, expect, beforeEach, vi } from "vitest";

const invokeMock = vi.fn();
vi.mock("@tauri-apps/api/core", () => ({ invoke: (...a: unknown[]) => invokeMock(...a) }));

import { shareLook, useTheme } from "./theme";

beforeEach(() => {
  localStorage.clear();
  document.documentElement.className = "";
});

describe("high contrast", () => {
  it("turns on a pitch-black dark mode via a class on <html>, and is remembered", () => {
    useTheme.getState().setHighContrast(true);
    expect(document.documentElement.classList.contains("hc")).toBe(true);
    expect(useTheme.getState().highContrast).toBe(true);
    expect(localStorage.getItem("high_contrast")).toBe("1");
    useTheme.getState().setHighContrast(false);
    expect(document.documentElement.classList.contains("hc")).toBe(false);
  });
});

it("tells the native side how FDM looks, for the Windows installer's window", () => {
  invokeMock.mockReset();
  invokeMock.mockResolvedValue(undefined);
  useTheme.getState().setTheme("light");
  useTheme.getState().setAccent("teal");
  expect(invokeMock).toHaveBeenLastCalledWith("save_look", { theme: "light", accent: "teal", contrast: false });
  // An FDM from before this doesn't know the command.
  invokeMock.mockRejectedValue("command save_look not found");
  expect(shareLook).not.toThrow();
});
