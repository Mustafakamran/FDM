import { describe, it, expect, beforeEach } from "vitest";
import { render, screen, fireEvent, within } from "@testing-library/react";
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
    expect(items.map((i) => i.textContent)).toEqual([expect.stringContaining("b.mov"), expect.stringContaining("a.mov")]);
    expect(within(stack).queryByText("Queued x")).toBeNull(); // other messages stay bottom-right
    expect(stack.getAttribute("data-expanded")).toBe("false");
    fireEvent.mouseEnter(stack);
    expect(stack.getAttribute("data-expanded")).toBe("true");
  });

  it("each one can be dismissed", () => {
    useToasts.setState({ toasts: [top(1, "Download complete", "a.mov")] });
    render(<ToastHost />);
    fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    expect(useToasts.getState().toasts[0].leaving).toBe(true);
  });
});
