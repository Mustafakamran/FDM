import { describe, it, expect, vi, afterEach } from "vitest";
import { installAutoHideScrollbars } from "./scrollbars";

describe("auto-hiding scrollbars", () => {
  afterEach(() => vi.useRealTimers());

  it("shows an element's scrollbar only while it scrolls, then hides it again", () => {
    vi.useFakeTimers();
    const off = installAutoHideScrollbars(800);
    const el = document.createElement("div");
    document.body.appendChild(el);
    expect(el.classList.contains("is-scrolling")).toBe(false);

    el.dispatchEvent(new Event("scroll")); // scroll doesn't bubble: caught in the capture phase
    expect(el.classList.contains("is-scrolling")).toBe(true);
    vi.advanceTimersByTime(500);
    el.dispatchEvent(new Event("scroll")); // still scrolling: the timer restarts
    vi.advanceTimersByTime(500);
    expect(el.classList.contains("is-scrolling")).toBe(true);
    vi.advanceTimersByTime(400);
    expect(el.classList.contains("is-scrolling")).toBe(false);

    off();
    el.dispatchEvent(new Event("scroll"));
    expect(el.classList.contains("is-scrolling")).toBe(false);
    el.remove();
  });
});
