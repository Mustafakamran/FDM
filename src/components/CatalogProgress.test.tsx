import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { IndexBanner } from "./IndexBanner";
import { CatalogSection } from "./CatalogProgress";
import { useCatalog, type CatalogState } from "../store/catalog";
import { useSettings } from "../store/settings";

const drive = (accountId: string, more: Partial<CatalogState> = {}): CatalogState => ({ accountId, state: "live", items: 100, at: Date.now() / 1000, error: "", ...more });
const set = (...all: CatalogState[]) => useCatalog.setState({ byAccount: Object.fromEntries(all.map((s) => [s.accountId, s])) });
const pill = () => screen.queryByRole("button", { name: /^Reading your drives/ });

describe("FDM reading the drives", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    useSettings.setState({ liveIndex: true });
    useCatalog.setState({ hidden: false });
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    useCatalog.setState({ byAccount: {}, hidden: false });
  });

  it("is a notification with how far it is, unless it's done in a moment", () => {
    set(drive("dropbox_a"), drive("drive_b", { state: "reading", items: 50, of: 200 }));
    render(<IndexBanner />);
    expect(pill()).toBeNull();
    act(() => void vi.advanceTimersByTime(3000));
    expect(pill()!.getAttribute("aria-label")).toBe("Reading your drives: 1 of 2 drives, 150 items");
    expect(screen.getByText("63%")).toBeTruthy();
    act(() => set(drive("dropbox_a"), drive("drive_b")));
    expect(pill()).toBeNull();
  });

  it("goes on in Settings after it's minimised", () => {
    set(drive("dropbox_a"), drive("drive_b", { state: "reading", items: 50, of: 200 }));
    render(<><IndexBanner /><CatalogSection /></>);
    act(() => void vi.advanceTimersByTime(3000));
    fireEvent.click(screen.getByRole("button", { name: "Minimise" }));
    expect(pill()).toBeNull();
    expect(screen.getByText("1 of 2 drives, 150 items")).toBeTruthy();
    expect(screen.getByText("50 items")).toBeTruthy();
    act(() => set(drive("dropbox_a"), drive("drive_b", { state: "reading", items: 120, of: 200 })));
    expect(screen.getByText("120 items")).toBeTruthy();
    expect(screen.getByText("80%")).toBeTruthy();
  });

  it("offers to read everything again once it's all read", () => {
    const look = vi.fn();
    useCatalog.setState({ look });
    set(drive("dropbox_a"));
    render(<CatalogSection />);
    expect(screen.getByText("100 items on 1 drive, up to date")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Read all again" }));
    expect(look).toHaveBeenCalled();
  });
});
