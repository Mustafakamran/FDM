import { beforeEach, describe, expect, it } from "vitest";
import { fileKey, useReview } from "./review";

beforeEach(() => { localStorage.clear(); useReview.setState({ byFile: {} }); });
const list = () => useReview.getState().byFile[fileKey("a", "v.mov")].comments;

describe("review comments", () => {
  it("can be reworded, keeping their time and marks", () => {
    const marks = { shapes: [{ kind: "rect" as const, color: "#f00", points: [[0, 0], [1, 1]] as [number, number][] }] };
    useReview.getState().addComment("a", "v.mov", 5, "Colr is off", marks);
    const id = list()[0].id;
    useReview.getState().editComment("a", "v.mov", id, "Color is off");
    expect(list()).toMatchObject([{ id, time: 5, text: "Color is off", ...marks }]);
    expect(localStorage.getItem("reviews_v1")).toContain("Color is off");
  });

  it("can carry a pin", () => {
    useReview.getState().addComment("a", "v.mov", 5, "Boom mic", { pin: [0.4, 0.2] });
    expect(list()[0].pin).toEqual([0.4, 0.2]);
  });
});
