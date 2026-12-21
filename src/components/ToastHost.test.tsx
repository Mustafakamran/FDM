import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { act, render, screen, fireEvent, within } from "@testing-library/react";
import { ToastHost } from "./ToastHost";
import { useToasts } from "../store/toast";

beforeEach(() => useToasts.setState({ toasts: [] }));

const top = (id: number, title: string, message: string) => ({ id, title, message, type: "success" as const, placement: "top" as const });

describe("ToastHost", () => {
  it("stacks finished-transfer notifications at the top, newest in front, and fans them out on hover", () => {
    useToasts.setState({ toasts: [top(1, "Download complete", "a.mov"), top(2, "Download complete", "b.mov"), { id: 3, message: "Queued x", type: "info" }] });
    render(<ToastHost />);
    const stack = screen.getByRole("region", { name: "Notifications" });
    const items = within(stack).getAllByRole("status");
    // Every message uses the same stack, newest in front.
    expect(items.map((i) => i.textContent)).toEqual([expect.stringContaining("Queued x"), expect.stringContaining("b.mov"), expect.stringContaining("a.mov")]);
    expect(stack.getAttribute("data-expanded")).toBe("false");
    fireEvent.mouseMove(document.body, { clientX: 10, clientY: 10 });
    fireEvent.mouseMove(items[0], { clientX: 300, clientY: 80 });
    expect(stack.getAttribute("data-expanded")).toBe("true");
  });

  it("each one can be dismissed", () => {
    useToasts.setState({ toasts: [top(1, "Download complete", "a.mov")] });
    render(<ToastHost />);
    fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    expect(useToasts.getState().toasts[0].leaving).toBe(true);
  });

  describe("the mouse", () => {
    beforeEach(() => { vi.useFakeTimers(); });
    afterEach(() => { useToasts.getState().resume(); vi.useRealTimers(); });
    const show = () => {
      render(<ToastHost />);
      fireEvent.mouseMove(document.body, { clientX: 300, clientY: 200 });
      act(() => { useToasts.getState().push("Indexed File requests", "success", 3000); useToasts.getState().push("Indexed Deliveries", "success", 3000); });
      return screen.getByRole("region", { name: "Notifications" });
    };

    it("a stack that lands under a resting mouse stays stacked, and times out", () => {
      const stack = show();
      // What the browser reports when something moves under the pointer: the same place again.
      fireEvent.mouseEnter(stack);
      fireEvent.mouseMove(stack, { clientX: 300, clientY: 200 });
      expect(stack.getAttribute("data-expanded")).toBe("false");
      act(() => { vi.advanceTimersByTime(3000 + 400); });
      expect(useToasts.getState().toasts).toHaveLength(0);
    });

    it("pointing at it keeps it open, but not for ever once the mouse rests", () => {
      const stack = show();
      fireEvent.mouseMove(stack, { clientX: 304, clientY: 203 });
      expect(stack.getAttribute("data-expanded")).toBe("true");
      act(() => { vi.advanceTimersByTime(5000); });
      expect(useToasts.getState().toasts).toHaveLength(2);
      act(() => { vi.advanceTimersByTime(1500); });
      expect(stack.getAttribute("data-expanded")).toBe("false");
      act(() => { vi.advanceTimersByTime(4000); });
      expect(useToasts.getState().toasts).toHaveLength(0);
    });

    it("closing the last one doesn't leave the next ones held open", () => {
      const stack = show();
      fireEvent.mouseMove(stack, { clientX: 304, clientY: 203 });
      act(() => { useToasts.getState().toasts.forEach((t) => useToasts.getState().dismiss(t.id)); vi.advanceTimersByTime(400); });
      act(() => { useToasts.getState().push("Indexed Reels", "success", 3000); });
      expect(screen.getByRole("region", { name: "Notifications" }).getAttribute("data-expanded")).toBe("false");
      act(() => { vi.advanceTimersByTime(3400); });
      expect(useToasts.getState().toasts).toHaveLength(0);
    });
  });
});
