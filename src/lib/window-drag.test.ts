import { describe, it, expect, vi, beforeEach } from "vitest";

const startDragging = vi.fn(() => Promise.resolve());
const toggleMaximize = vi.fn(() => Promise.resolve());
vi.mock("@tauri-apps/api/window", () => ({ getCurrentWindow: () => ({ startDragging, toggleMaximize }) }));

import { dragWindow } from "./window-drag";

function ev(target: Element, opts: { button?: number; detail?: number } = {}) {
  return { button: opts.button ?? 0, detail: opts.detail ?? 1, target, preventDefault: vi.fn() } as unknown as React.MouseEvent;
}

beforeEach(() => {
  startDragging.mockClear();
  toggleMaximize.mockClear();
});

describe("dragging the window by a title bar", () => {
  it("drags from the bar or any plain text in it", () => {
    const bar = document.createElement("div");
    const title = document.createElement("span");
    bar.appendChild(title);
    dragWindow(ev(title));
    expect(startDragging).toHaveBeenCalledTimes(1);
  });
  it("leaves buttons and fields alone", () => {
    const bar = document.createElement("div");
    const btn = document.createElement("button");
    const icon = document.createElement("svg");
    btn.appendChild(icon);
    bar.appendChild(btn);
    dragWindow(ev(icon));
    const input = document.createElement("input");
    dragWindow(ev(input));
    expect(startDragging).not.toHaveBeenCalled();
  });
  it("double-click maximizes; other mouse buttons do nothing", () => {
    const bar = document.createElement("div");
    dragWindow(ev(bar, { detail: 2 }));
    expect(toggleMaximize).toHaveBeenCalledTimes(1);
    dragWindow(ev(bar, { button: 2 }));
    expect(startDragging).not.toHaveBeenCalled();
  });
});
