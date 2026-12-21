import { beforeEach, expect, it } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { GlassSettings } from "./GlassSettings";

beforeEach(() => localStorage.clear());

it("the sliders are tucked away until asked for, and that's remembered", () => {
  const { unmount } = render(<GlassSettings />);
  expect(screen.getByRole("button", { name: "Frosted" })).toBeTruthy();
  expect(screen.queryByRole("slider", { name: "Blur" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Show controls" }));
  expect(screen.getByRole("slider", { name: "Blur" })).toBeTruthy();
  unmount();
  render(<GlassSettings />);
  fireEvent.click(screen.getByRole("button", { name: "Hide controls" }));
  expect(screen.queryByRole("slider", { name: "Blur" })).toBeNull();
});
