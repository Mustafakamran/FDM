import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { DownloadsDock } from "./DownloadsDock";
import { useSettings } from "../store/settings";

afterEach(() => act(() => useSettings.setState({ showTransferDrawer: true })));

describe("DownloadsDock", () => {
  it("survives being switched off and on in Settings while mounted", () => {
    act(() => useSettings.setState({ showTransferDrawer: false }));
    render(<DownloadsDock />);
    expect(screen.queryByLabelText("Open transfers")).toBeNull();
    act(() => useSettings.setState({ showTransferDrawer: true }));
    expect(screen.getByLabelText("Open transfers")).toBeTruthy();
    act(() => useSettings.setState({ showTransferDrawer: false }));
    expect(screen.queryByLabelText("Open transfers")).toBeNull();
  });

  it("a click opens it, and it comes back where it was docked", () => {
    localStorage.setItem("transfer_dock_v1", "middle-right");
    const { container } = render(<DownloadsDock />);
    expect(container.querySelector("[data-dock]")?.getAttribute("data-dock")).toBe("middle-right");
    const pill = screen.getByLabelText("Open transfers");
    fireEvent.pointerDown(pill, { button: 0 });
    fireEvent.pointerUp(pill);
    fireEvent.click(pill);
    expect(screen.getByLabelText("Close transfers")).toBeTruthy();
    localStorage.clear();
  });
});
