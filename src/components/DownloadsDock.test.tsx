import { act, render, screen } from "@testing-library/react";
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
});
