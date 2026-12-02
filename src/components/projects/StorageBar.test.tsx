import { describe, it, expect } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { StorageBar } from "./StorageBar";

const GB = 1024 ** 3;

describe("StorageBar", () => {
  const segs = [
    { label: "Other files", bytes: 600 * GB, color: "gray" },
    { label: "Safe to delete", bytes: 200 * GB, color: "green" },
    { label: "Needs your check", bytes: 0, color: "orange" },
  ];

  it("shows a popover with size and share for any segment, including free space", () => {
    render(<StorageBar label="Texas 2TB" total={1000 * GB} free={200 * GB} segments={segs} />);
    fireEvent.mouseEnter(screen.getByLabelText("Free: 200.00 GB"));
    const tip = screen.getByRole("tooltip");
    expect(tip.textContent).toContain("Free");
    expect(tip.textContent).toContain("200.00 GB");
    expect(tip.textContent).toContain("20%");
    fireEvent.mouseEnter(screen.getByLabelText("Safe to delete: 200.00 GB"));
    expect(screen.getByRole("tooltip").textContent).toContain("Safe to delete");
  });

  it("leaves empty parts out of the bar and the legend", () => {
    render(<StorageBar label="Texas 2TB" total={1000 * GB} free={200 * GB} segments={segs} />);
    expect(screen.queryByLabelText(/Needs your check/)).toBeNull();
    expect(screen.queryByText("Needs your check")).toBeNull();
    expect(screen.getByText("Other files")).toBeTruthy();
  });
});
