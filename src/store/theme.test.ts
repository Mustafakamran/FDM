import { describe, it, expect, beforeEach } from "vitest";
import { useTheme } from "./theme";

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
