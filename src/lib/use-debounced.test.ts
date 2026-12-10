import { describe, it, expect, vi, afterEach } from "vitest";
import { renderHook, act } from "@testing-library/react";
import { useDebounced } from "./use-debounced";

afterEach(() => vi.useRealTimers());

describe("useDebounced", () => {
  it("only takes the new value once it stops changing", () => {
    vi.useFakeTimers();
    const { result, rerender } = renderHook(({ v }) => useDebounced(v, 400), { initialProps: { v: "w" } });
    expect(result.current).toBe("w");
    rerender({ v: "we" });
    act(() => vi.advanceTimersByTime(200));
    rerender({ v: "wed" });
    act(() => vi.advanceTimersByTime(300));
    expect(result.current).toBe("w"); // still typing
    act(() => vi.advanceTimersByTime(150));
    expect(result.current).toBe("wed");
  });

  it("clearing is immediate", () => {
    vi.useFakeTimers();
    const { result, rerender } = renderHook(({ v }) => useDebounced(v, 400), { initialProps: { v: "wed" } });
    rerender({ v: "" });
    expect(result.current).toBe("");
  });
});

describe("useDebounced after clearing", () => {
  it("a new search doesn't bring back the old one", () => {
    vi.useFakeTimers();
    const { result, rerender } = renderHook(({ v }) => useDebounced(v, 400), { initialProps: { v: "wed" } });
    rerender({ v: "" });
    rerender({ v: "x" });
    expect(result.current).not.toBe("wed");
  });
});
