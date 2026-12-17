import { beforeEach, describe, expect, it } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { KeyboardSection } from "./KeyboardSection";
import { keysFor, useShortcuts } from "../lib/shortcuts";

beforeEach(() => { localStorage.clear(); useShortcuts.setState({ custom: {} }); });
const row = (name: string) => screen.getByRole("group", { name });

describe("Settings: Keyboard", () => {
  it("records a new key for an action", () => {
    render(<KeyboardSection />);
    fireEvent.click(within(row("Mute")).getByRole("button", { name: "Change M" }));
    expect(within(row("Mute")).getByText("Press keys…")).toBeTruthy();
    fireEvent.keyDown(window, { key: "x" });
    expect(keysFor("video.mute")).toEqual(["X"]);
    fireEvent.click(within(row("Mute")).getByRole("button", { name: "Reset Mute" }));
    expect(keysFor("video.mute")).toEqual(["M"]);
  });

  it("Esc stops recording without changing anything", () => {
    render(<KeyboardSection />);
    fireEvent.click(within(row("Mute")).getByRole("button", { name: "Add a shortcut for Mute" }));
    fireEvent.keyDown(window, { key: "Escape" });
    expect(keysFor("video.mute")).toEqual(["M"]);
    expect(screen.queryByText("Press keys…")).toBeNull();
  });

  it("says which action lost its key", () => {
    render(<KeyboardSection />);
    fireEvent.click(within(row("Mute")).getByRole("button", { name: "Change M" }));
    fireEvent.keyDown(window, { key: "f" });
    expect(screen.getByRole("status").textContent).toMatch(/Full screen/);
  });
});
