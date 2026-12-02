import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, act } from "@testing-library/react";

vi.mock("@tauri-apps/api/core", () => ({ invoke: () => Promise.resolve(undefined) }));

import { WhatsNewDialog, RELEASE } from "./WhatsNewDialog";
import { useSettings } from "../store/settings";
import { useUI } from "../store/ui";

beforeEach(() => {
  localStorage.clear();
  vi.useFakeTimers();
});
afterEach(() => vi.useRealTimers());

const settle = () => act(() => void vi.advanceTimersByTime(1000));

describe("What's new on startup", () => {
  it("shows this release's notes once after updating, then not again", () => {
    localStorage.setItem("whats_new_seen_v3", "1"); // saw the 3.0 welcome
    const { unmount } = render(<WhatsNewDialog />);
    settle();
    const dlg = screen.getByRole("dialog", { name: `What's new in FDM ${RELEASE}` });
    expect(dlg.textContent).toMatch(/Projects/);
    expect(dlg.textContent).toMatch(/Drives/);
    fireEvent.click(screen.getByRole("button", { name: "Got it" }));
    settle();
    expect(screen.queryByRole("dialog")).toBeNull();
    unmount();

    render(<WhatsNewDialog />);
    settle();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("offers to connect Notion when it isn't set up, opening Settings", () => {
    useSettings.setState({ notionDbId: "", notionTokenSet: false });
    useUI.setState({ settingsOpen: false });
    render(<WhatsNewDialog />);
    settle();
    fireEvent.click(screen.getByRole("button", { name: "Connect Notion" }));
    settle();
    expect(useUI.getState().settingsOpen).toBe(true);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("no Connect Notion button once Notion is connected", () => {
    useSettings.setState({ notionDbId: "db", notionTokenSet: true });
    render(<WhatsNewDialog />);
    settle();
    expect(screen.queryByRole("button", { name: "Connect Notion" })).toBeNull();
  });
});
