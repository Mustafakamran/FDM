/** Tic-tac-toe rules + a computer opponent for the Home widget. */
export type Mark = "X" | "O";
export type Cell = Mark | null;
export type Level = "easy" | "hard";
export type Result = { mark: Mark; line: [number, number, number] } | "draw" | null;

const LINES: [number, number, number][] = [
  [0, 1, 2], [3, 4, 5], [6, 7, 8],
  [0, 3, 6], [1, 4, 7], [2, 5, 8],
  [0, 4, 8], [2, 4, 6],
];

export function winner(board: Cell[]): Result {
  for (const line of LINES) {
    const [a, b, c] = line;
    if (board[a] && board[a] === board[b] && board[a] === board[c]) return { mark: board[a] as Mark, line };
  }
  return board.every(Boolean) ? "draw" : null;
}

const other = (m: Mark): Mark => (m === "X" ? "O" : "X");

/** Score for `me` with `turn` to move: +10 win (sooner is better), -10 loss, 0 draw. */
function minimax(board: Cell[], me: Mark, turn: Mark, depth: number): number {
  const w = winner(board);
  if (w === "draw") return 0;
  if (w) return w.mark === me ? 10 - depth : depth - 10;
  let best = turn === me ? -Infinity : Infinity;
  for (let i = 0; i < 9; i++) {
    if (board[i]) continue;
    board[i] = turn;
    const s = minimax(board, me, other(turn), depth + 1);
    board[i] = null;
    best = turn === me ? Math.max(best, s) : Math.min(best, s);
  }
  return best;
}

/** The square `me` plays. Easy: random half the time, otherwise perfect. Hard: perfect. */
export function aiMove(board: Cell[], me: Mark, level: Level, rand: () => number = Math.random): number {
  const empty = board.flatMap((c, i) => (c ? [] : [i]));
  if (level === "easy" && rand() < 0.5) return empty[Math.floor(rand() * empty.length)];
  const work = board.slice();
  let bestScore = -Infinity;
  let picks: number[] = [];
  for (const i of empty) {
    work[i] = me;
    const s = minimax(work, me, other(me), 1);
    work[i] = null;
    if (s > bestScore) [bestScore, picks] = [s, [i]];
    else if (s === bestScore) picks.push(i);
  }
  return picks[Math.floor(rand() * picks.length)];
}
