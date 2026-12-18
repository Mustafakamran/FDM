import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const invoke = vi.fn((..._a: unknown[]) => Promise.resolve());
vi.mock("@tauri-apps/api/core", () => ({ invoke: (...a: unknown[]) => invoke(...a) }));
vi.mock("@tauri-apps/plugin-updater", () => ({ check: vi.fn() }));
vi.mock("@tauri-apps/plugin-process", () => ({ relaunch: vi.fn() }));
import { AppSection, CreatorSection } from "./AboutSection";
import { useUpdater } from "../store/updater";

const check = vi.fn(async () => {});
beforeEach(() => {
  invoke.mockClear();
  check.mockClear();
  useUpdater.setState({ phase: "uptodate", check } as never);
});

describe("About", () => {
  it("looks for an update when it's opened, and says which version this is", () => {
    render(<AppSection appVersion="3.2.7" />);
    expect(check).toHaveBeenCalledWith(true);
    expect(screen.getByText("FDM is up to date")).toBeTruthy();
    expect(screen.getByText(/Version 3\.2\.7/)).toBeTruthy();
  });

  it("opens What's new in FDM, and the rest in the browser", () => {
    const shown = vi.fn();
    window.addEventListener("fdm:show-whats-new", shown, { once: true });
    render(<><AppSection appVersion="3.2.7" /><CreatorSection /></>);
    fireEvent.click(screen.getByRole("button", { name: "What's new" }));
    expect(shown).toHaveBeenCalled();
    expect(invoke).not.toHaveBeenCalled();
    for (const [name, url] of [
      ["Report a problem", "https://github.com/Mustafakamran/FDM/issues/new"],
      ["Website", "https://fdm.mustafakurd.com"],
      ["Privacy Policy", "https://fdm.mustafakurd.com/privacy"],
      ["GitHub", "https://github.com/Mustafakamran"],
      ["LinkedIn", "https://www.linkedin.com/in/mustafakurd/"],
      ["Instagram", "https://www.instagram.com/mustafak.kurd/"],
    ]) {
      fireEvent.click(screen.getAllByRole("button", { name: new RegExp(`^${name}`) })[0]);
      expect(invoke).toHaveBeenLastCalledWith("open_web_link", { url });
    }
  });
});
