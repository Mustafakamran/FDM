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
  it("shows the last seven days with the week's total, and says each day's in words", () => {
    render(<WeekChart history={history} now={now} />);
    expect(screen.getByText(/6.5\d* GB downloaded this week/)).toBeTruthy();
    expect(screen.getByRole("img").getAttribute("aria-label")).toMatch(/Wednesday.*: 6.00 GB, Thursday.*: 512/);
  });

  it("switches between bars and a line, and remembers it", () => {
    const { container, unmount } = render(<WeekChart history={history} now={now} />);
    expect(container.querySelector("[data-view='bars']")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Line" }));
    expect(container.querySelector("[data-view='line']")).toBeTruthy();
    unmount();
    render(<WeekChart history={history} now={now} />);
    expect(screen.getByRole("button", { name: "Line" }).getAttribute("aria-pressed")).toBe("true");
  });
});

describe("longer ranges", () => {
  it("can show 30 days, titled to match", () => {
    render(<WeekChart history={history} now={now} days={30} />);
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
