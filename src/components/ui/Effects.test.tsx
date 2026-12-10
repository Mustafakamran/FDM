import { describe, it, expect } from "vitest";
import { sparkTarget } from "./Effects";

const make = (html: string) => {
  const d = document.createElement("div");
  d.innerHTML = html;
  document.body.append(d);
  return d;
};

describe("click sparks", () => {
  it("fire on primary buttons (and anything marked data-spark), from any child", () => {
    const d = make(`<button class="btn primary"><svg><path id="p"/></svg>Go</button><button class="s-upd4-btn" id="u">Restart</button><span data-spark id="s">x</span>`);
    expect(sparkTarget(d.querySelector("#p"))).toBeTruthy();
    expect(sparkTarget(d.querySelector("#u"))).toBeTruthy();
    expect(sparkTarget(d.querySelector("#s"))).toBeTruthy();
  });
  it("not on ordinary buttons, rows, or disabled buttons", () => {
    const d = make(`<button class="btn" id="b">Cancel</button><div id="r">row</div><button class="btn primary" disabled id="x">Save</button>`);
    expect(sparkTarget(d.querySelector("#b"))).toBeNull();
    expect(sparkTarget(d.querySelector("#r"))).toBeNull();
    expect(sparkTarget(d.querySelector("#x"))).toBeNull();
  });
});
