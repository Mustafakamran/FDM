import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";

vi.mock("@tauri-apps/api/core", () => ({ invoke: (cmd: string) => Promise.resolve(cmd === "get_secret" ? null : undefined) }));
vi.mock("@tauri-apps/plugin-updater", () => ({ check: async () => null }));
vi.mock("../store/file-picker", () => ({ pickFolder: vi.fn(), pickOpen: vi.fn(), pickSave: vi.fn() }));

import { SettingsDialog } from "./SettingsDialog";
import { SETTINGS, searchSettings } from "../lib/settings-search";
import { useUI } from "../store/ui";

const box = () => screen.getByRole("combobox", { name: "Search settings" }) as HTMLInputElement;
const type = (value: string) => fireEvent.change(box(), { target: { value } });
const lit = () => document.querySelector<HTMLElement>(".is-found")?.dataset.setting;

beforeEach(() => useUI.setState({ settingsOpen: true }));

describe("searchSettings", () => {
  it("finds by name first, then by what people call it, and needs every word", () => {
    expect(searchSettings("theme")[0].title).toBe("Theme");
    expect(searchSettings("sound")[0].title).toBe("Completion chime");
    expect(searchSettings("dark mode").map((e) => e.title)).toContain("Theme");
    expect(searchSettings("cache video")[0].title).toBe("Video previews");
    expect(searchSettings("theme bandwidth")).toEqual([]);
    expect(searchSettings("  ")).toEqual([]);
  });
});

describe("Settings search", () => {
  it("every setting it can find is really on its page, under that name", () => {
    render(<SettingsDialog />);
    const seen = new Set<string>();
    for (const e of SETTINGS) {
      expect(seen.has(`${e.tab}|${e.title}`), `${e.title} is listed twice`).toBe(false);
      seen.add(`${e.tab}|${e.title}`);
      type(e.title);
      const hit = screen.getAllByRole("option").find((o) => o.firstElementChild!.textContent === e.title);
      expect(hit, `${e.title} can't be found`).toBeTruthy();
      fireEvent.click(hit!);
      expect(document.querySelector(`[data-setting="${e.title}"]`), `${e.title} isn't on the ${e.tab} page`).toBeTruthy();
    }
  }, 30_000);

  it("Enter opens the best match and points at it; Esc clears the search before it closes Settings", async () => {
    render(<SettingsDialog />);
    type("bandwidth");
    fireEvent.keyDown(box(), { key: "Enter" });
    await waitFor(() => expect(lit()).toBe("Bandwidth limit"));
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Transfers");
    fireEvent.keyDown(box(), { key: "Escape" });
    expect(box().value).toBe("");
    expect(useUI.getState().settingsOpen).toBe(true);
    fireEvent.keyDown(box(), { key: "Escape" });
    expect(useUI.getState().settingsOpen).toBe(false);
  });

  it("says so when there's nothing by that name, and clearing brings the menu back", () => {
    render(<SettingsDialog />);
    type("zzz");
    expect(screen.getByText(/No setting called/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Clear search" }));
    expect(screen.getByRole("button", { name: "About" })).toBeTruthy();
  });
});

describe("General settings", () => {
  it("scrollbars are hidden until switched on, and the choice is kept", () => {
    render(<SettingsDialog />);
    const root = document.documentElement;
    expect(root.classList.contains("no-scrollbars")).toBe(true);
    fireEvent.click(screen.getByRole("switch", { name: "Show scrollbars" }));
    expect(root.classList.contains("no-scrollbars")).toBe(false);
    expect(JSON.parse(localStorage.getItem("app_settings_v1")!).showScrollbars).toBe(true);
    fireEvent.click(screen.getByRole("switch", { name: "Show scrollbars" }));
    expect(root.classList.contains("no-scrollbars")).toBe(true);
  });

  it("surfaces are solid until frosted is chosen, and the choice is kept", () => {
    render(<SettingsDialog />);
    expect(document.documentElement.dataset.surface).toBe("solid");
    fireEvent.click(screen.getByRole("button", { name: "Glass" }));
    expect(document.documentElement.dataset.surface).toBe("frosted");
    expect(JSON.parse(localStorage.getItem("app_settings_v1")!).surface).toBe("frosted");
    fireEvent.click(screen.getByRole("button", { name: "Solid" }));
    expect(document.documentElement.dataset.surface).toBe("solid");
  });

  it("smooth scrolling is on, can be tuned, and switched off", () => {
    render(<SettingsDialog />);
    fireEvent.change(screen.getByRole("slider", { name: "Smoothness" }), { target: { value: "75" } });
    expect(JSON.parse(localStorage.getItem("app_settings_v1")!)).toMatchObject({ smoothScroll: true, scrollSmoothness: 75 });
    fireEvent.click(screen.getByRole("switch", { name: "Smooth scrolling" }));
    expect(screen.queryByRole("slider", { name: "Smoothness" })).toBeNull();
    fireEvent.click(screen.getByRole("switch", { name: "Smooth scrolling" }));
  });

  it("the glass controls show only with glass surfaces: a material sets them all, and each can be adjusted", () => {
    render(<SettingsDialog />);
    expect(screen.queryByRole("slider", { name: "Blur" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Glass" }));
    fireEvent.click(screen.getByRole("button", { name: "Clear" }));
    expect(document.documentElement.style.getPropertyValue("--g-blur")).toBe("4px");
    fireEvent.click(screen.getByRole("button", { name: "Show controls" }));
    fireEvent.change(screen.getByRole("slider", { name: "Blur" }), { target: { value: "16" } });
    expect(document.documentElement.style.getPropertyValue("--g-blur")).toBe("16px");
    expect(JSON.parse(localStorage.getItem("app_settings_v1")!).glass).toMatchObject({ blur: 16, tint: 20 });
    expect(screen.getByRole("button", { name: "Clear" }).getAttribute("aria-pressed")).toBe("false");
    fireEvent.click(screen.getByRole("button", { name: "Reset" }));
    expect(screen.getByRole("button", { name: "Regular" }).getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(screen.getByRole("button", { name: "Solid" }));
    expect(screen.queryByRole("slider", { name: "Blur" })).toBeNull();
  });

  it("picks an accent colour from the tiles", () => {
    render(<SettingsDialog />);
    const teal = screen.getByRole("radio", { name: "Teal" });
    fireEvent.click(teal);
    expect(teal.getAttribute("aria-checked")).toBe("true");
    expect(document.documentElement.getAttribute("data-accent")).toBe("teal");
    fireEvent.click(screen.getByRole("radio", { name: "Mono" }));
  });
});
