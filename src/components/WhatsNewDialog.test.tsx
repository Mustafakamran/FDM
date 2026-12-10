import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, act } from "@testing-library/react";

vi.mock("@tauri-apps/api/core", () => ({ invoke: () => Promise.resolve(undefined) }));

import { WhatsNewDialog, WhatsNewCard, RELEASE } from "./WhatsNewDialog";

beforeEach(() => {
  localStorage.clear();
  vi.useFakeTimers();
});
afterEach(() => vi.useRealTimers());

const settle = () => act(() => void vi.advanceTimersByTime(1000));

describe("What's new on startup", () => {
  it("shows this release's notes once after updating, then not again", () => {
    localStorage.setItem("whats_new_seen_v3.1", "1"); // saw the last release's notes
    const { unmount } = render(<WhatsNewDialog />);
    settle();
    const dlg = screen.getByRole("dialog", { name: `What's new in FDM ${RELEASE}` });
    expect(dlg.textContent).toMatch(/Download history/);
    expect(dlg.textContent).toMatch(/browser/i);
    fireEvent.click(screen.getByRole("button", { name: "Got it" }));
    settle();
    expect(screen.queryByRole("dialog")).toBeNull();
    unmount();

    render(<WhatsNewDialog />);
    settle();
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});

describe("What's new card in the sidebar", () => {
  it("is there after an update and opens the notes", () => {
    render(
      <>
        <WhatsNewCard collapsed={false} />
        <WhatsNewDialog />
      </>,
    );
    settle();
    fireEvent.click(screen.getByRole("button", { name: "Got it" })); // the auto-shown notes
    settle();
    const card = screen.getByRole("button", { name: `What's new in ${RELEASE}` });
    fireEvent.click(card);
    settle();
    expect(screen.getByRole("dialog", { name: `What's new in FDM ${RELEASE}` })).toBeTruthy();
    // Once opened from the card, the card's done.
    expect(screen.queryByRole("button", { name: `What's new in ${RELEASE}` })).toBeNull();
  });

  it("can be closed without opening, and stays closed", () => {
    const { unmount } = render(<WhatsNewCard collapsed={false} />);
    fireEvent.click(screen.getByRole("button", { name: "Hide what's new" }));
    expect(screen.queryByRole("button", { name: `What's new in ${RELEASE}` })).toBeNull();
    unmount();
    render(<WhatsNewCard collapsed={false} />);
    expect(screen.queryByRole("button", { name: `What's new in ${RELEASE}` })).toBeNull();
  });
});
