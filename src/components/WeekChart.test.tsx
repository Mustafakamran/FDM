import { describe, it, expect } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { WeekChart } from "./WeekChart";

const GB = 1024 ** 3;
const now = new Date(2026, 11, 10, 15, 0); // Thu 10 Dec
const day = (back: number, h = 12) => new Date(2026, 11, 10 - back, h).getTime();
const history = [
  { at: day(1), size: 5 * GB },
  { at: day(1, 13), size: 1 * GB },
  { at: day(0), size: 0.5 * GB },
];

describe("WeekChart", () => {
  it("shows the last seven days with the week's total", () => {
    render(<WeekChart history={history} now={now} />);
    expect(screen.getByText(/6.5\d* GB downloaded this week/)).toBeTruthy();
    expect(screen.getAllByTestId("week-day")).toHaveLength(7);
  });

  it("hovering a day shows its date, size and number of files", () => {
    render(<WeekChart history={history} now={now} />);
    fireEvent.mouseEnter(screen.getAllByTestId("week-day")[5]); // yesterday
    const tip = screen.getByRole("tooltip");
    expect(tip.textContent).toMatch(/Wednesday/);
    expect(tip.textContent).toMatch(/6.00 GB/);
    expect(tip.textContent).toMatch(/2 files/);
  });

  it("switches between bars and a line", () => {
    const { container } = render(<WeekChart history={history} now={now} />);
    expect(container.querySelector("[data-view='bars']")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Line" }));
    expect(container.querySelector("[data-view='line'] path")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Line" }).getAttribute("aria-pressed")).toBe("true");
  });
});

describe("longer ranges", () => {
  it("can show 30 days, titled to match", () => {
    render(<WeekChart history={history} now={now} days={30} />);
    expect(screen.getAllByTestId("week-day")).toHaveLength(30);
    expect(screen.getByText("Last 30 days")).toBeTruthy();
    expect(screen.getByText(/vs previous 30 days|downloaded in the last 30 days/)).toBeTruthy();
  });

  it("offers Details when there's somewhere to go", () => {
    let opened = false;
    render(<WeekChart history={history} now={now} onDetails={() => (opened = true)} />);
    fireEvent.click(screen.getByRole("button", { name: "Open download history" }));
    expect(opened).toBe(true);
  });
});

describe("week over week", () => {
  it("says how this week compares with the seven days before", () => {
    const withLastWeek = [...history, { at: day(9), size: 2 * GB }];
    render(<WeekChart history={withLastWeek} now={now} />);
    expect(screen.getByText(/225% vs previous 7 days/)).toBeTruthy();
  });

  it("says nothing to compare when the week before was empty", () => {
    render(<WeekChart history={history} now={now} />);
    expect(screen.queryByText(/vs previous 7 days/)).toBeNull();
  });
});

describe("monotonePath", () => {
  it("never bends past its neighbours (no dip below a zero day)", async () => {
    const { monotonePath } = await import("./WeekChart");
    const d = monotonePath([[0, 0], [10, 100], [20, 100], [30, 100]]);
    const ys = [...d.matchAll(/C ([\d.e-]+) ([\d.e-]+) ([\d.e-]+) ([\d.e-]+) ([\d.e-]+) ([\d.e-]+)/g)].flatMap((x) => [Number(x[2]), Number(x[4]), Number(x[6])]);
    expect(Math.max(...ys)).toBeLessThanOrEqual(100);
    expect(Math.min(...ys)).toBeGreaterThanOrEqual(0);
  });
});
