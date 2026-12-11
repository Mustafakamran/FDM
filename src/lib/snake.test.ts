import { describe, it, expect } from "vitest";
import { newGame, step, turn } from "./snake";

const base = (over: object) => ({ ...newGame(10, 8, () => 0.99), ...over });

describe("snake", () => {
  it("starts in the middle of a board of any shape", () => {
    const g = newGame(20, 9);
    expect(g.cols).toBe(20);
    expect(g.rows).toBe(9);
    expect(g.snake[0]).toEqual({ x: 10, y: 4 });
  });
  it("moves one cell per step in its direction", () => {
    const n = step(base({ snake: [{ x: 5, y: 5 }, { x: 4, y: 5 }], dir: "right", next: "right", food: { x: 0, y: 0 } }), () => 0.5);
    expect(n.snake[0]).toEqual({ x: 6, y: 5 });
    expect(n.snake).toHaveLength(2);
  });
  it("grows and scores when it eats, and new food lands on a free cell", () => {
    const n = step(base({ snake: [{ x: 5, y: 5 }, { x: 4, y: 5 }], dir: "right", next: "right", food: { x: 6, y: 5 } }), () => 0);
    expect(n.snake).toHaveLength(3);
    expect(n.score).toBe(1);
    expect(n.snake.some((c) => c.x === n.food.x && c.y === n.food.y)).toBe(false);
  });
  it("ends on a wall, or wraps to the other side when walls are off", () => {
    const g = base({ snake: [{ x: 9, y: 5 }], dir: "right", next: "right", food: { x: 0, y: 0 } });
    expect(step(g, () => 0).over).toBe(true);
    const w = step({ ...g, wrap: true }, () => 0);
    expect(w.over).toBe(false);
    expect(w.snake[0]).toEqual({ x: 0, y: 5 });
    const up = step(base({ wrap: true, snake: [{ x: 3, y: 0 }], dir: "up", next: "up", food: { x: 9, y: 7 } }), () => 0);
    expect(up.snake[0]).toEqual({ x: 3, y: 7 });
  });
  it("ends when it runs into itself", () => {
    const body = base({ snake: [{ x: 5, y: 5 }, { x: 5, y: 4 }, { x: 6, y: 4 }, { x: 6, y: 5 }, { x: 6, y: 6 }], dir: "right", next: "right", food: { x: 0, y: 0 } });
    expect(step(body, () => 0).over).toBe(true);
  });
  it("can't reverse straight into itself", () => {
    const g = base({ dir: "right", next: "right" });
    expect(turn(g, "left").next).toBe("right");
    expect(turn(g, "up").next).toBe("up");
  });
});
