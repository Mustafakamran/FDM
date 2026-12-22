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

it("follows the computer when asked to, right away and when it changes, and stops when a look is picked", async () => {
  let changed = () => {};
  const mq = { matches: true, addEventListener: (_: string, f: () => void) => { changed = f; } };
  vi.stubGlobal("matchMedia", () => mq);
  localStorage.setItem("theme", "system");
  vi.resetModules();
  invokeMock.mockResolvedValue(undefined);
  const { useTheme: theme } = await import("./theme");
  const light = () => document.documentElement.classList.contains("light");
  expect(theme.getState()).toMatchObject({ mode: "system", theme: "light" });
  expect(light()).toBe(true);
  mq.matches = false;
  changed();
  expect(theme.getState().theme).toBe("dark");
  expect(light()).toBe(false);
  // The top bar's button picks a look of its own.
  theme.getState().setTheme("light");
  changed();
  expect(theme.getState()).toMatchObject({ mode: "light", theme: "light" });
  theme.getState().setMode("system");
  expect(theme.getState().theme).toBe("dark");
  expect(localStorage.getItem("theme")).toBe("system");
  vi.unstubAllGlobals();
});
