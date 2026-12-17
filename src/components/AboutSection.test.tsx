import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const invoke = vi.fn((..._a: unknown[]) => Promise.resolve());
vi.mock("@tauri-apps/api/core", () => ({ invoke: (...a: unknown[]) => invoke(...a) }));
import { AppSection, CreatorSection } from "./AboutSection";

beforeEach(() => invoke.mockClear());

describe("About", () => {
  it("names the creator and opens their pages in the browser", () => {
    render(<><AppSection appVersion="3.2.7" /><CreatorSection /></>);
    expect(screen.getByText("Mustafa Kurd")).toBeTruthy();
    expect(screen.getByText("3.2.7")).toBeTruthy();
    for (const [name, url] of [
      ["GitHub", "https://github.com/Mustafakamran"],
      ["LinkedIn", "https://www.linkedin.com/in/mustafakurd/"],
      ["Instagram", "https://www.instagram.com/mustafak.kurd/"],
    ]) {
      fireEvent.click(screen.getByRole("button", { name: new RegExp(`^${name}`) }));
      expect(invoke).toHaveBeenLastCalledWith("open_in_file_manager", { path: url });
    }
  });
});
