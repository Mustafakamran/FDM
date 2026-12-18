import { describe, expect, it } from "vitest";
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
