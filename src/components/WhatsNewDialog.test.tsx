import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, act } from "@testing-library/react";

vi.mock("@tauri-apps/api/core", () => ({ invoke: () => Promise.resolve(undefined) }));

import { WhatsNewDialog, WhatsNewHistory, SHOW_WHATS_NEW_EVENT } from "./WhatsNewDialog";
import { recordAppUpdate } from "../lib/changelog";

beforeEach(() => {
  localStorage.clear();
  vi.useFakeTimers();
});
afterEach(() => vi.useRealTimers());

const settle = () => act(() => void vi.advanceTimersByTime(1000));

describe("What's new", () => {
  it("stays closed when nothing new arrived", () => {
    render(<WhatsNewDialog />);
    settle();
    expect(screen.queryByRole("dialog", { name: "What's new" })).toBeNull();
  });

  it("opens once after an update, showing that update's changes", () => {
    recordAppUpdate("3.3.0", "Faster lists: folders open instantly;Dark mode tweaks", Date.now() + 1e12);
    const { unmount } = render(<WhatsNewDialog />);
    settle();
    const dlg = screen.getByRole("dialog", { name: "What's new" });
    expect(dlg.textContent).toContain("What's new in FDM 3.3.0");
    expect(dlg.textContent).toContain("Faster lists");
    expect(dlg.textContent).toContain("Folders open instantly");
    fireEvent.click(screen.getByRole("button", { name: "Got it" }));
    act(() => void vi.advanceTimersByTime(300));
    expect(screen.queryByRole("dialog")).toBeNull();
    unmount();
    render(<WhatsNewDialog />);
    settle();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("opens on demand and switches between past updates", () => {
    render(<WhatsNewDialog />);
    act(() => void window.dispatchEvent(new Event(SHOW_WHATS_NEW_EVENT)));
    const dlg = screen.getByRole("dialog", { name: "What's new" });
    fireEvent.click(screen.getByRole("button", { name: /FDM 3\.2/ }));
    expect(dlg.textContent).toContain("What's new in FDM 3.2");
  });

  it("lists the latest five updates in Settings, newest open, and links to the rest", () => {
    localStorage.setItem("changelog_v1", JSON.stringify(Array.from({ length: 12 }, (_, i) => ({ id: `ui-${i}`, kind: "interface", at: Date.now() - i * 1000, items: [`Change ${i}`] }))));
    render(<WhatsNewHistory />);
    const rows = screen.getAllByRole("button", { expanded: false }).concat(screen.getAllByRole("button", { expanded: true }));
    expect(rows).toHaveLength(5);
    expect(screen.getByRole("button", { name: /All updates on GitHub/ })).toBeTruthy();
    expect(screen.getByRole("button", { expanded: true }).textContent).toContain("Interface update");
  });
});
