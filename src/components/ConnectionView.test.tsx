import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, within } from "@testing-library/react";

vi.mock("@tauri-apps/api/core", () => ({ invoke: () => Promise.resolve([]) }));
vi.mock("@tauri-apps/api/event", () => ({ listen: () => Promise.resolve(() => {}) }));

import { ConnectionView } from "./ConnectionView";
import { useSpeedTest } from "../store/speedtest";
import { useApp } from "../store/app";

const AMS = { name: "Amsterdam, Netherlands (Clouvider)", server: "https://a", dlURL: "g", ulURL: "e", pingURL: "e" };
const NYC = { name: "New York, United States (Example)", server: "https://n", dlURL: "g", ulURL: "e", pingURL: "e" };

beforeEach(() => {
  useSpeedTest.setState({
    status: "idle", server: null, servers: [AMS, NYC], serversError: null,
    history: [{ at: Date.now() - 60_000, server: "Auto (Cloudflare)", down: 412.4, up: 95.2, ping: 18, peakDown: 450, peakUp: 99 }],
  });
  useApp.setState({ view: { kind: "connection" } } as never);
});

describe("Connection screen", () => {
  it("picks a test server by region, with Auto (nearest) first", () => {
    render(<ConnectionView />);
    const list = screen.getByRole("listbox", { name: "Test server" });
    const opts = within(list).getAllByRole("option");
    expect(opts[0].textContent).toMatch(/Auto/);
    fireEvent.change(screen.getByRole("searchbox", { name: "Search servers" }), { target: { value: "york" } });
    expect(within(list).queryByText(/Amsterdam/)).toBeNull();
    fireEvent.click(within(list).getByRole("option", { name: /New York/ }));
    expect(useSpeedTest.getState().server?.name).toBe(NYC.name);
  });

  it("shows past tests and can clear them after confirming", () => {
    render(<ConnectionView />);
    const hist = screen.getByRole("table", { name: "Past tests" });
    expect(hist.textContent).toMatch(/412.4/);
    fireEvent.click(screen.getByRole("button", { name: "Clear history" }));
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Clear" }));
    expect(useSpeedTest.getState().history).toEqual([]);
  });

  it("has a way back to Home", () => {
    render(<ConnectionView />);
    fireEvent.click(screen.getByRole("button", { name: "Back to Home" }));
    expect(useApp.getState().view).toMatchObject({ kind: "home" });
  });
});
