import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { glideMs, startSmoothScroll } from "./smooth-scroll";

let stop: () => void;
/** A list 200 tall with 1000 in it; the test page has no layout of its own. */
function list(parent: HTMLElement, full = 1000, css = "overflow-y:auto") {
  const el = document.createElement("div");
  el.style.cssText = css;
  Object.defineProperty(el, "clientHeight", { value: 200 });
  Object.defineProperty(el, "scrollHeight", { value: full });
  let top = 0;
  Object.defineProperty(el, "scrollTop", { get: () => top, set: (v: number) => { top = Math.round(Math.max(0, Math.min(v, full - 200))); } });
  el.scrollTo = ((o: ScrollToOptions) => { el.scrollTop = o.top!; }) as typeof el.scrollTo;
  parent.appendChild(el);
  return el;
}
const wheel = (el: HTMLElement, init: WheelEventInit) => {
  const e = new WheelEvent("wheel", { bubbles: true, cancelable: true, ...init });
  el.dispatchEvent(e);
  return e.defaultPrevented;
};

describe("smooth scrolling", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["requestAnimationFrame", "cancelAnimationFrame", "performance", "setTimeout"] });
    document.body.innerHTML = "";
    stop = startSmoothScroll(() => 50);
  });
  afterEach(() => { stop(); vi.useRealTimers(); });

  it("glides to where the wheel sent it, not in one jump", () => {
    const el = list(document.body);
    expect(wheel(el, { deltaY: 300 })).toBe(true);
    vi.advanceTimersByTime(40);
    expect(el.scrollTop).toBeGreaterThan(20);
    expect(el.scrollTop).toBeLessThan(280);
    vi.advanceTimersByTime(1500);
    expect(el.scrollTop).toBe(300);
  });

  it("adds up while it's still going, and stops at the end", () => {
    const el = list(document.body);
    for (let i = 0; i < 9; i++) wheel(el, { deltaY: 200 });
    vi.advanceTimersByTime(3000);
    expect(el.scrollTop).toBe(800);
  });

  it("an inner list at its end passes the wheel to the one around it", () => {
    const outer = list(document.body);
    const inner = list(outer);
    inner.scrollTop = 800;
    wheel(inner, { deltaY: 100 });
    vi.advanceTimersByTime(1500);
    expect([inner.scrollTop, outer.scrollTop]).toEqual([800, 100]);
  });

  it("leaves zooming, sideways scrolling and handled wheels alone", () => {
    const el = list(document.body);
    expect(wheel(el, { deltaY: 100, ctrlKey: true })).toBe(false);
    expect(wheel(el, { deltaY: 10, deltaX: 90 })).toBe(false);
    el.addEventListener("wheel", (e) => e.preventDefault());
    wheel(el, { deltaY: 100 });
    vi.advanceTimersByTime(1000);
    expect(el.scrollTop).toBe(0);
  });

  it("gives way when something else scrolls the list", () => {
    const el = list(document.body);
    wheel(el, { deltaY: 300 });
    vi.advanceTimersByTime(40);
    el.scrollTop = 700;
    vi.advanceTimersByTime(1500);
    expect(el.scrollTop).toBe(700);
  });

  it("switched off, the wheel is the browser's again", () => {
    stop();
    expect(wheel(list(document.body), { deltaY: 100 })).toBe(false);
  });

  it("more smoothness is a longer glide", () => {
    expect(glideMs(0)).toBeLessThan(glideMs(50));
    expect(glideMs(500)).toBe(glideMs(100));
  });
});
