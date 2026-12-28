import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useChartLook } from "./chart-look";
import { stylesReady } from "./styles-ready";

const root = document.documentElement;
beforeEach(() => { vi.useFakeTimers(); root.style.removeProperty("--acc"); });
afterEach(() => { vi.useRealTimers(); root.style.removeProperty("--acc"); });

it("waits for the stylesheet, but not for ever", async () => {
  const done = vi.fn();
  void stylesReady(1000).then(done);
  await vi.advanceTimersByTimeAsync(500);
  expect(done).not.toHaveBeenCalled();
  root.style.setProperty("--acc", "#2563eb");
  await vi.advanceTimersByTimeAsync(20);
  expect(done).toHaveBeenCalledTimes(1);

  root.style.removeProperty("--acc");
  void stylesReady(1000).then(done);
  await vi.advanceTimersByTimeAsync(1100);
  expect(done).toHaveBeenCalledTimes(2);
});

it("a chart drawn before the styles takes the accent when they come", async () => {
  const { result } = renderHook(() => useChartLook());
  expect(result.current.main).not.toBe("#2563eb");
  root.style.setProperty("--acc", "#2563eb");
  await act(() => vi.advanceTimersByTimeAsync(20));
  expect(result.current.main).toBe("#2563eb");
});
