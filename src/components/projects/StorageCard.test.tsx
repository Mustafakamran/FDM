import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { StorageCard } from "./StorageCard";

const GB = 1024 ** 3;

describe("StorageCard", () => {
  const segs = [
    { label: "Other files", bytes: 600 * GB, color: "gray" },
    { label: "Safe to delete", bytes: 200 * GB, color: "green" },
    { label: "Needs your check", bytes: 0, color: "orange" },
  ];

  it("shows a popover with size and share for any segment, including free space", () => {
    render(<StorageCard open onToggle={() => {}} label="Texas 2TB" total={1000 * GB} free={200 * GB} segments={segs} />);
    fireEvent.mouseEnter(screen.getByLabelText("Free: 200.00 GB"));
    const tip = screen.getByRole("tooltip");
    expect(tip.textContent).toContain("Free");
    expect(tip.textContent).toContain("200.00 GB");
    expect(tip.textContent).toContain("20%");
    fireEvent.mouseEnter(screen.getByLabelText("Safe to delete: 200.00 GB"));
    expect(screen.getByRole("tooltip").textContent).toContain("Safe to delete");
  });

  it("glides one popover between parts and fades it out on leave, instead of remounting", () => {
    render(<StorageCard open onToggle={() => {}} label="Texas 2TB" total={1000 * GB} free={200 * GB} segments={segs} />);
    fireEvent.mouseEnter(screen.getByLabelText("Other files: 600.00 GB"));
    const first = screen.getByRole("tooltip");
    const xBefore = first.style.getPropertyValue("--x");
    expect(xBefore).toBe("30%"); // middle of "Other files" (0–60%)
    fireEvent.mouseEnter(screen.getByLabelText("Free: 200.00 GB"));
    const second = screen.getByRole("tooltip");
    expect(second).toBe(first); // same node: it moves, it doesn't pop
    expect(second.style.getPropertyValue("--x")).toBe("90%");
    expect(second.style.transition).toMatch(/left/);
    fireEvent.mouseLeave(screen.getByRole("img"));
    const gone = screen.getByRole("tooltip", { hidden: true });
    expect(gone).toBe(first); // still mounted, fading out with its last content
    expect(gone.style.opacity).toBe("0");
    expect(gone.textContent).toContain("Free");
  });

  it("renders the popover outside the page so a scrolling or rounded parent can't clip it", () => {
    const { container } = render(<StorageCard open onToggle={() => {}} label="Texas 2TB" total={1000 * GB} free={200 * GB} segments={segs} />);
    fireEvent.mouseEnter(screen.getByLabelText("Other files: 600.00 GB"));
    const tip = screen.getByRole("tooltip");
    expect(container.contains(tip)).toBe(false);
    expect(tip.style.position).toBe("fixed");
  });

  it("leaves empty parts out of the bar and the legend", () => {
    render(<StorageCard open onToggle={() => {}} label="Texas 2TB" total={1000 * GB} free={200 * GB} segments={segs} />);
    expect(screen.queryByLabelText(/Needs your check/)).toBeNull();
    expect(screen.queryByText("Needs your check")).toBeNull();
    expect(screen.getByText("Other files")).toBeTruthy();
  });

  it("folded it keeps the bar and what's used, and unfolds on a click", () => {
    const onToggle = vi.fn();
    const { container } = render(<StorageCard open={false} onToggle={onToggle} label="Texas 2TB" total={1000 * GB} free={200 * GB} segments={segs} />);
    expect(screen.getByText("800.00 GB of 1000.00 GB used")).toBeTruthy();
    expect(container.querySelector(".storage-fold")!.hasAttribute("inert")).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Unfold storage" }));
    expect(onToggle).toHaveBeenCalledTimes(1);
  });
});
