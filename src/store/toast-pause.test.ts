import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { useToasts } from "./toast";

beforeEach(() => {
  vi.useFakeTimers();
  useToasts.setState({ toasts: [] });
});
afterEach(() => vi.useRealTimers());

describe("toast timers", () => {
  it("don't expire while the stack is hovered, then finish after a grace", () => {
    const { push, pause, resume } = useToasts.getState();
    push("Indexed File requests", "success", 3000);
    vi.advanceTimersByTime(2000);
    pause();
    vi.advanceTimersByTime(10_000);
    expect(useToasts.getState().toasts).toHaveLength(1);
    resume();
    vi.advanceTimersByTime(900);
    expect(useToasts.getState().toasts[0].leaving).toBeFalsy();
    vi.advanceTimersByTime(200 + 350); // the rest of the grace, then the way out
    expect(useToasts.getState().toasts).toHaveLength(0);
  });
});
