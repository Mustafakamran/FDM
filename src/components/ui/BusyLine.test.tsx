import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, act } from "@testing-library/react";
import { BusyLine } from "./BusyLine";
import { BUSY_PHRASES } from "../../lib/busy-phrases";

afterEach(() => vi.useRealTimers());

describe("BusyLine", () => {
  it("says what's happening with a line that fits, as a live status", () => {
    render(<BusyLine kind="new-folder" />);
    const status = screen.getByRole("status");
    expect(BUSY_PHRASES["new-folder"]).toContain(status.textContent?.replace(/^\W+/, "").trim());
  });

  it("rolls on to another line after a bit", () => {
    vi.useFakeTimers();
    render(<BusyLine kind="search" />);
    const first = screen.getByRole("status").textContent;
    act(() => vi.advanceTimersByTime(2600));
    expect(screen.getByRole("status").textContent).not.toBe(first);
  });
});
