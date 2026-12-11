import { describe, it, expect } from "vitest";
import { newGame, step, turn } from "./snake";

describe("snake", () => {
  it("moves one cell per step in its direction", () => {
    const g = { ...newGame(10, () => 0.99), snake: [{ x: 5, y: 5 }, { x: 4, y: 5 }], dir: "right" as const, food: { x: 0, y: 0 } };
    const n = step(g, () => 0.5);
    expect(n.snake[0]).toEqual({ x: 6, y: 5 });
    expect(n.snake).toHaveLength(2);
  });
  it("grows and scores when it eats, and new food lands on a free cell", () => {
    const g = { ...newGame(10, () => 0.99), snake: [{ x: 5, y: 5 }, { x: 4, y: 5 }], dir: "right" as const, food: { x: 6, y: 5 } };
    const n = step(g, () => 0);
    expect(n.snake).toHaveLength(3);
    expect(n.score).toBe(1);
    expect(n.snake.some((c) => c.x === n.food.x && c.y === n.food.y)).toBe(false);
  });
  it("ends on a wall or its own body", () => {
    const wall = { ...newGame(10, () => 0.99), snake: [{ x: 9, y: 5 }], dir: "right" as const, food: { x: 0, y: 0 } };
    expect(step(wall, () => 0).over).toBe(true);
    const body = { ...newGame(10, () => 0.99), snake: [{ x: 5, y: 5 }, { x: 5, y: 4 }, { x: 6, y: 4 }, { x: 6, y: 5 }, { x: 6, y: 6 }], dir: "right" as const, food: { x: 0, y: 0 } };
    expect(step(body, () => 0).over).toBe(true);
  });
  it("can't reverse straight into itself", () => {
    const g = { ...newGame(10, () => 0.99), dir: "right" as const };
    expect(turn(g, "left").next).toBe("right");
    expect(turn(g, "up").next).toBe("up");
  });
});
