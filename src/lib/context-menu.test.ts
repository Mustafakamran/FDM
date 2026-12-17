import { describe, it, expect, afterEach, vi } from "vitest";
import { installContextMenuGuard } from "./context-menu";

let off: () => void = () => {};
afterEach(() => {
  off();
  document.body.innerHTML = "";
});

const rightClick = (el: Element, init: MouseEventInit = {}) => {
  const e = new MouseEvent("contextmenu", { bubbles: true, cancelable: true, ...init });
  el.dispatchEvent(e);
  return e;
};

describe("context menu guard", () => {
  it("hides the browser's Reload / Inspect Element menu on empty space", () => {
    off = installContextMenuGuard({ dev: false });
    const div = document.body.appendChild(document.createElement("div"));
    expect(rightClick(div).defaultPrevented).toBe(true);
  });

  it("keeps the native menu in text fields (copy / paste)", () => {
    off = installContextMenuGuard({ dev: false });
    const input = document.body.appendChild(document.createElement("input"));
    const area = document.body.appendChild(document.createElement("textarea"));
    const editable = document.body.appendChild(document.createElement("div"));
    editable.setAttribute("contenteditable", "true");
    expect(rightClick(input).defaultPrevented).toBe(false);
    expect(rightClick(area).defaultPrevented).toBe(false);
    expect(rightClick(editable).defaultPrevented).toBe(false);
  });

  it("in development, Option + right-click still opens Inspect Element", () => {
    off = installContextMenuGuard({ dev: true });
    const div = document.body.appendChild(document.createElement("div"));
    expect(rightClick(div, { altKey: true }).defaultPrevented).toBe(false);
    expect(rightClick(div).defaultPrevented).toBe(true);
  });

  it("opens FDM's own copy menu on text, never on top of another menu", () => {
    const onCopy = vi.fn();
    off = installContextMenuGuard({ dev: false, onCopy });
    const h = document.body.appendChild(document.createElement("h1"));
    h.textContent = "Day 1";
    expect(rightClick(h, { clientX: 5, clientY: 6 }).defaultPrevented).toBe(true);
    expect(onCopy).toHaveBeenCalledWith(5, 6, [{ label: "Copy “Day 1”", text: "Day 1" }]);
    h.addEventListener("contextmenu", (e) => e.preventDefault());
    rightClick(h);
    expect(onCopy).toHaveBeenCalledTimes(1);
  });
});
