/** The Home snake game's rules (the widget draws it and runs the clock). */

export type Dir = "up" | "down" | "left" | "right";
export interface Cell {
  x: number;
  y: number;
}
export interface Game {
  size: number;
  snake: Cell[];
  dir: Dir;
  /** Direction for the next step (turns apply once per step, so a quick double-press can't reverse). */
  next: Dir;
  food: Cell;
  score: number;
  over: boolean;
}

const MOVE: Record<Dir, Cell> = { up: { x: 0, y: -1 }, down: { x: 0, y: 1 }, left: { x: -1, y: 0 }, right: { x: 1, y: 0 } };
const OPPOSITE: Record<Dir, Dir> = { up: "down", down: "up", left: "right", right: "left" };

function placeFood(size: number, snake: Cell[], rand: () => number): Cell {
  const free: Cell[] = [];
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) if (!snake.some((c) => c.x === x && c.y === y)) free.push({ x, y });
  return free[Math.min(free.length - 1, Math.floor(rand() * free.length))] ?? { x: 0, y: 0 };
}

export function newGame(size: number, rand: () => number = Math.random): Game {
  const mid = Math.floor(size / 2);
  const snake = [
    { x: mid, y: mid },
    { x: mid - 1, y: mid },
    { x: mid - 2, y: mid },
  ];
  return { size, snake, dir: "right", next: "right", food: placeFood(size, snake, rand), score: 0, over: false };
}

export function turn(g: Game, d: Dir): Game {
  return d === OPPOSITE[g.dir] ? g : { ...g, next: d };
}

export function step(g: Game, rand: () => number = Math.random): Game {
  if (g.over) return g;
  const dir = g.next ?? g.dir;
  const head = { x: g.snake[0].x + MOVE[dir].x, y: g.snake[0].y + MOVE[dir].y };
  const eats = head.x === g.food.x && head.y === g.food.y;
  const body = eats ? g.snake : g.snake.slice(0, -1);
  const out = head.x < 0 || head.y < 0 || head.x >= g.size || head.y >= g.size;
  if (out || body.some((c) => c.x === head.x && c.y === head.y)) return { ...g, dir, over: true };
  const snake = [head, ...body];
  return { ...g, dir, next: dir, snake, food: eats ? placeFood(g.size, snake, rand) : g.food, score: g.score + (eats ? 1 : 0) };
}
