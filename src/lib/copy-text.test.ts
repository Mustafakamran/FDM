import { afterEach, describe, expect, it } from "vitest";
import { copyChoices } from "./copy-text";

afterEach(() => { document.body.innerHTML = ""; });
const at = (html: string, pick: string) => {
  document.body.innerHTML = html;
  return document.querySelector(pick)!;
};

describe("what right-click can copy", () => {
  it("offers the name of the row you right-clicked, wherever on it you click", () => {
    const el = at('<div role="button" data-copy="Khora &amp; Mauricio"><span id="n">Khora &amp; Mauricio</span><i id="i"></i></div>', "#i");
    expect(copyChoices(el, "")).toEqual([{ label: "Copy name", text: "Khora & Mauricio" }]);
    expect(copyChoices(document.querySelector("#n")!, "")).toHaveLength(1);
  });

  it("also offers the text under the pointer when it isn't the name", () => {
    const el = at('<div data-copy="Khora"><span id="c">Sharp Films</span></div>', "#c");
    expect(copyChoices(el, "").map((c) => c.text)).toEqual(["Khora", "Sharp Films"]);
  });

  it("puts the selected text first", () => {
    const el = at('<div data-copy="Khora &amp; Mauricio"><span id="n">Khora &amp; Mauricio</span></div>', "#n");
    expect(copyChoices(el, " Mauricio ")).toEqual([
      { label: "Copy selected text", text: "Mauricio" },
      { label: "Copy name", text: "Khora & Mauricio" },
    ]);
  });

  it("offers any plain text, but not button labels or empty space", () => {
    expect(copyChoices(at('<h1 id="h">Day 1</h1>', "#h"), "")).toEqual([{ label: "Copy “Day 1”", text: "Day 1" }]);
    expect(copyChoices(at('<button><span id="b">Run test</span></button>', "#b"), "")).toEqual([]);
    expect(copyChoices(at('<div id="w"><p>a</p></div>', "#w"), "")).toEqual([]);
  });
});
