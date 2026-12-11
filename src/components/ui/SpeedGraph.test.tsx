import { describe, it, expect } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { SpeedGraph, easeScale } from "./SpeedGraph";

const MB = 1024 * 1024;

describe("SpeedGraph", () => {
  it("waits for at least two samples", () => {
    render(<SpeedGraph samples={[1]} />);
    expect(screen.getByText("Waiting for data…")).toBeTruthy();
  });

  it("draws a line and a soft fill under it, with a live dot at the end", () => {
    const { container } = render(<SpeedGraph samples={[1 * MB, 3 * MB, 2 * MB]} />);
    expect(container.querySelector("[data-part='line']")).toBeTruthy();
    expect(container.querySelector("[data-part='area']")).toBeTruthy();
    expect(container.querySelector("[data-part='head']")).toBeTruthy();
  });

  it("hovering shows the speed at that moment", () => {
    const { container } = render(<SpeedGraph samples={[1 * MB, 3 * MB, 2 * MB]} />);
    const el = container.firstElementChild as HTMLElement;
    el.getBoundingClientRect = () => ({ left: 0, top: 0, width: 320, height: 56, right: 320, bottom: 56, x: 0, y: 0, toJSON() {} }) as DOMRect;
    fireEvent.mouseMove(el, { clientX: 319, clientY: 20 });
    expect(screen.getByRole("tooltip").textContent).toMatch(/2.00 MB\/s/);
    fireEvent.mouseLeave(el);
    expect(screen.queryByRole("tooltip")).toBeNull();
  });
});

describe("easeScale", () => {
  it("speaks the caller's units and names the series instead of 'ago' (speed test: Mbps)", () => {
    const { container } = render(<SpeedGraph samples={[6.5, 8.2, 7.9]} format={(v) => `${v.toFixed(1)} Mbps`} seriesLabel="Download" />);
    const el = container.querySelector(".speed-graph") as HTMLElement;
    el.getBoundingClientRect = () => ({ left: 0, top: 0, width: 320, height: 56, right: 320, bottom: 56, x: 0, y: 0, toJSON() {} }) as DOMRect;
    fireEvent.mouseMove(el, { clientX: 319, clientY: 20 });
    const tip = screen.getByRole("tooltip").textContent ?? "";
    expect(tip).toMatch(/7.9 Mbps/);
    expect(tip).toMatch(/Download/);
    expect(tip).not.toMatch(/ago|B\/s/);
  });

  it("glides the vertical scale toward a new peak instead of jumping", () => {
    expect(easeScale(100, 200, 16)).toBeGreaterThan(100);
    expect(easeScale(100, 200, 16)).toBeLessThan(200);
    expect(easeScale(100, 200, 5000)).toBeCloseTo(200, 0);
  });

  it("puts the hover tooltip on the line - higher for a faster moment", () => {
    const { container } = render(<SpeedGraph samples={[1 * MB, 1 * MB, 1 * MB, 9 * MB]} height={160} />);
    const el = container.firstElementChild as HTMLElement;
    el.getBoundingClientRect = () => ({ left: 0, top: 0, width: 320, height: 160, right: 320, bottom: 160, x: 0, y: 0, toJSON() {} }) as DOMRect;
    const topAt = (x: number) => {
      fireEvent.mouseMove(el, { clientX: x, clientY: 20 });
      return parseFloat((screen.getByRole("tooltip") as HTMLElement).style.top);
    };
    const slow = topAt(1);
    const fast = topAt(319);
    expect(fast).toBeLessThan(slow);
    expect(container.querySelector("[data-part='hover-dot']")).toBeTruthy();
  });
});
