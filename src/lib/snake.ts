/** The Home snake game's rules (the widget draws it and runs the clock). */

export type Dir = "up" | "down" | "left" | "right";
export interface Cell {
  x: number;
  y: number;
}
export interface Game {
  cols: number;
  rows: number;
  snake: Cell[];
  dir: Dir;
  /** Direction for the next step (turns apply once per step, so a quick double-press can't reverse). */
  next: Dir;
  food: Cell;
  score: number;
  over: boolean;
  /** Walls off: leaving one side comes back in on the other. */
  wrap?: boolean;
}

const MOVE: Record<Dir, Cell> = { up: { x: 0, y: -1 }, down: { x: 0, y: 1 }, left: { x: -1, y: 0 }, right: { x: 1, y: 0 } };
const OPPOSITE: Record<Dir, Dir> = { up: "down", down: "up", left: "right", right: "left" };

function placeFood(cols: number, rows: number, snake: Cell[], rand: () => number): Cell {
  const free: Cell[] = [];
  for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) if (!snake.some((c) => c.x === x && c.y === y)) free.push({ x, y });
  return free[Math.min(free.length - 1, Math.floor(rand() * free.length))] ?? { x: 0, y: 0 };
}

export function newGame(cols: number, rows: number, rand: () => number = Math.random, wrap = false): Game {
  const mx = Math.floor(cols / 2);
  const my = Math.floor(rows / 2);
  const snake = [
    { x: mx, y: my },
    { x: mx - 1, y: my },
    { x: mx - 2, y: my },
  ];
  return { cols, rows, snake, dir: "right", next: "right", food: placeFood(cols, rows, snake, rand), score: 0, over: false, wrap };
}

export function turn(g: Game, d: Dir): Game {
  return d === OPPOSITE[g.dir] ? g : { ...g, next: d };
}

export function step(g: Game, rand: () => number = Math.random): Game {
  if (g.over) return g;
  const dir = g.next ?? g.dir;
  let head = { x: g.snake[0].x + MOVE[dir].x, y: g.snake[0].y + MOVE[dir].y };
  const out = head.x < 0 || head.y < 0 || head.x >= g.cols || head.y >= g.rows;
  if (out && !g.wrap) return { ...g, dir, over: true };
  if (out) head = { x: (head.x + g.cols) % g.cols, y: (head.y + g.rows) % g.rows };
  const eats = head.x === g.food.x && head.y === g.food.y;
  const body = eats ? g.snake : g.snake.slice(0, -1);
  if (body.some((c) => c.x === head.x && c.y === head.y)) return { ...g, dir, over: true };
  const snake = [head, ...body];
  return { ...g, dir, next: dir, snake, food: eats ? placeFood(g.cols, g.rows, snake, rand) : g.food, score: g.score + (eats ? 1 : 0) };
}
