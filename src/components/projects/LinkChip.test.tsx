import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";

const invokeMock = vi.fn(() => Promise.resolve());
vi.mock("@tauri-apps/api/core", () => ({ invoke: (...a: unknown[]) => invokeMock(...(a as [])) }));

import { LinkChip, platformOf } from "./LinkChip";

beforeEach(() => invokeMock.mockClear());

describe("LinkChip", () => {
  it("names the platform, shows its logo, explains itself on hover, and opens in the browser", () => {
    const url = "https://vimeo.com/123456";
    const outer = vi.fn();
    render(<div onClick={outer}><LinkChip url={url} /></div>);
    const chip = screen.getByRole("button", { name: "Open Vimeo link" });
    expect(chip.textContent).toContain("Vimeo");
    expect(chip.querySelector("svg")).toBeTruthy();
    expect(chip.getAttribute("data-tip")).toMatch(/Open in browser/);
    expect(chip.getAttribute("data-tip")).toContain("vimeo.com/123456");
    fireEvent.click(chip);
    expect(invokeMock).toHaveBeenCalledWith("open_in_file_manager", { path: url });
    expect(outer).not.toHaveBeenCalled(); // doesn't also select the project row
  });

  it("knows the platforms by host", () => {
    expect(platformOf("https://drive.google.com/drive/folders/x").label).toBe("Google Drive");
    expect(platformOf("https://www.dropbox.com/scl/fo/x").label).toBe("Dropbox");
    expect(platformOf("https://we.tl/t-abc").label).toBe("WeTransfer");
    expect(platformOf("https://youtu.be/abc").label).toBe("YouTube");
    expect(platformOf("https://mega.nz/folder/x").label).toBe("MEGA");
    expect(platformOf("https://mab.to/t/x").label).toBe("MyAirBridge");
    expect(platformOf("https://www.instagram.com/reel/x").label).toBe("Instagram");
    expect(platformOf("https://example.org/x").label).toBe("example.org");
  });

  it("says who posted a link that came from a comment", () => {
    render(<LinkChip url="https://wetransfer.com/downloads/a" postedBy="Shayan Ismail" />);
    expect(screen.getByRole("button", { name: "Open WeTransfer link" }).getAttribute("data-tip")).toMatch(/Posted by Shayan Ismail/);
  });
});

describe("opening links from Notion", () => {
  it("never hands a non-web link to the system", () => {
    invokeMock.mockClear();
    render(<LinkChip url="file:///Applications/Calculator.app" />);
    fireEvent.click(screen.getByRole("button"));
    expect(invokeMock).not.toHaveBeenCalled();
  });
});
