import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { SyncPill, SyncRing, syncFraction } from "./SyncStatus";
import { useProjects } from "../../store/projects";

describe("full sync status", () => {
  it("knows how far it is once it's looking up clients", () => {
    expect(syncFraction(null)).toBeNull();
    expect(syncFraction({ pages: 40, clientsDone: 0, clientsTotal: 0 })).toBeNull();
    expect(syncFraction({ pages: 252, clientsDone: 60, clientsTotal: 240 })).toBe(0.25);
  });
  it("shows a pill with what's being read, and a ring in the sidebar, only during a full sync", () => {
    useProjects.setState({ syncing: "full", listProgress: { pages: 252, clientsDone: 60, clientsTotal: 252 } } as never);
    const { unmount } = render(<><SyncPill /><SyncRing /></>);
    expect(screen.getByRole("status").textContent).toMatch(/Syncing Notion.*Looking up clients 60 of 252/);
    expect(screen.getByRole("img", { name: "Syncing Notion" })).toBeTruthy();
    unmount();
    useProjects.setState({ syncing: "quick" } as never);
    render(<><SyncPill /><SyncRing /></>);
    expect(screen.queryByRole("status")).toBeNull();
    expect(screen.queryByRole("img", { name: "Syncing Notion" })).toBeNull();
    useProjects.setState({ syncing: null, listProgress: null } as never);
  });
});

describe("after a full sync", () => {
  it("the done pill goes away even if a quick sync starts right after", async () => {
    const { act } = await import("@testing-library/react");
    vi.useFakeTimers();
    useProjects.setState({ syncing: "full", listProgress: null, error: null, lastSync: null } as never);
    render(<SyncPill />);
    act(() => useProjects.setState({ syncing: null, lastSync: { at: "x", changed: 2, full: true } } as never));
    expect(screen.getByRole("status").textContent).toMatch(/Notion synced/);
    act(() => { vi.advanceTimersByTime(500); });
    act(() => useProjects.setState({ syncing: "quick" } as never));
    act(() => useProjects.setState({ syncing: null } as never));
    act(() => { vi.advanceTimersByTime(3000); });
    expect(screen.queryByRole("status")).toBeNull();
    vi.useRealTimers();
  });
});

describe("the sync pill, opened", () => {
  it("opens into a list of the sync's steps and closes again", async () => {
    const { fireEvent } = await import("@testing-library/react");
    useProjects.setState({
      syncing: "full",
      listProgress: { pages: 128, clientsDone: 59, clientsTotal: 128 },
      syncLog: [
        { text: "Read 128 active projects", at: 1, done: true },
        { text: "Reading finished projects", at: 2, done: false },
      ],
    } as never);
    render(<SyncPill />);
    const pill = screen.getByRole("button", { name: /Syncing Notion/ });
    expect(screen.queryByRole("list", { name: "Sync steps" })).toBeNull();
    fireEvent.click(pill);
    const list = screen.getByRole("list", { name: "Sync steps" });
    expect(list.textContent).toMatch(/Read 128 active projects.*Reading finished projects.*Looking up clients 59 of 128/);
    fireEvent.click(pill);
    expect(screen.queryByRole("list", { name: "Sync steps" })).toBeNull();
    useProjects.setState({ syncing: null, listProgress: null, syncLog: [] } as never);
  });
});
