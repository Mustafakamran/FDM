import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { elapsed, IndexBanner, inside } from "./IndexBanner";
import { useIndex } from "../store/index-store";

const crawling = (over = {}) => ({
  status: "crawling" as const, ready: false, rev: 0, target: "Vada & Corin", targetPath: "Weddings/Vada & Corin",
  progress: { done: 645, total: 1229, files: 2079, bytes: 5 * 1024 ** 3, dateMin: "2026-06-01T12:00:00Z", dateMax: "2026-06-03T12:00:00Z" }, ...over,
});

describe("IndexBanner", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    useIndex.setState({ byAccount: {} });
  });

  it("shows nothing while nothing is being indexed", () => {
    render(<IndexBanner />);
    expect(document.querySelector(".index-stack")).toBeNull();
  });

  it("opens to show what has been found so far", () => {
    useIndex.setState({ byAccount: { a1: crawling() } });
    render(<IndexBanner />);
    const head = screen.getByRole("button", { name: /Indexing Vada & Corin: 645 of 1,229 folders/ });
    expect(screen.getByText("52%")).toBeTruthy();
    expect(head.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(head);
    expect(head.getAttribute("aria-expanded")).toBe("true");
    expect(screen.getByText("Weddings/Vada & Corin")).toBeTruthy();
    expect(screen.getByText(/645 read, 584 left/)).toBeTruthy();
    expect(screen.getByText(/2,079 · 5/)).toBeTruthy();
    act(() => void vi.advanceTimersByTime(65_000));
    expect(screen.getByText(/1m 05s · 10 folders a second/)).toBeTruthy();
  });

  it("stops from the pill without opening it", () => {
    const cancel = vi.fn(async () => {});
    useIndex.setState({ byAccount: { a1: crawling() }, cancel });
    render(<IndexBanner />);
    fireEvent.click(screen.getByRole("button", { name: "Stop indexing" }));
    expect(cancel).toHaveBeenCalledWith("a1");
    expect(screen.getByRole("button", { name: /^Indexing/ }).getAttribute("aria-expanded")).toBe("false");
  });

  it("names the folder it just read, when FDM says which", () => {
    const { progress } = crawling();
    useIndex.setState({ byAccount: { a1: crawling() } });
    const { rerender } = render(<IndexBanner />);
    expect(screen.queryByText("Just read")).toBeNull();
    act(() => useIndex.setState({ byAccount: { a1: crawling({ progress: { ...progress, current: "Weddings/Vada & Corin/Day 2/Cam A" } }) } }));
    rerender(<IndexBanner />);
    expect(screen.getByText("645 of 1,229 folders · Day 2 / Cam A")).toBeTruthy();
    expect(screen.getByText("Just read")).toBeTruthy();
    expect(inside("Weddings/A/B/C/D", "Weddings/A")).toBe("C / D");
    expect(inside("Music", undefined)).toBe("Music");
  });

  it("writes how long it has run", () => {
    expect([elapsed(4000), elapsed(185_000), elapsed(3_720_000)]).toEqual(["4s", "3m 05s", "1h 02m"]);
  });
});
