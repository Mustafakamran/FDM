import { describe, it, expect } from "vitest";
import { winner, aiMove, type Cell } from "./tictactoe";

const b = (s: string): Cell[] => s.split("").map((c) => (c === "." ? null : (c as Cell)));

describe("winner", () => {
  it("finds a row, column and diagonal", () => {
    expect(winner(b("XXX......"))).toEqual({ mark: "X", line: [0, 1, 2] });
    expect(winner(b("O..O..O.."))).toEqual({ mark: "O", line: [0, 3, 6] });
    expect(winner(b("X...X...X"))).toEqual({ mark: "X", line: [0, 4, 8] });
  });
  it("reports a draw on a full board with no line", () => {
    expect(winner(b("XOXXOOOXX"))).toBe("draw");
  });
  it("is null while the game is still going", () => {
    expect(winner(b("XO......."))).toBeNull();
  });
});

describe("aiMove (hard)", () => {
  it("takes a winning square", () => {
    expect(aiMove(b("OO.XX...."), "O", "hard", () => 0)).toBe(2);
  });
  it("blocks the player's win", () => {
    expect(aiMove(b("XX..O...."), "O", "hard", () => 0)).toBe(2);
  });
  it("never loses to any line of play", () => {
    // Player X tries every move at every turn; O (hard) must never lose.
    const play = (board: Cell[]): boolean => {
      const w = winner(board);
      if (w) return w === "draw" || w.mark === "O";
      for (let i = 0; i < 9; i++) {
        if (board[i]) continue;
        const nb = board.slice();
        nb[i] = "X";
        const w2 = winner(nb);
        if (w2) {
          if (w2 !== "draw" && w2.mark === "X") return false;
          continue;
        }
        nb[aiMove(nb, "O", "hard", () => 0)] = "O";
        if (!play(nb)) return false;
      }
      return true;
    };
    expect(play(b("........."))).toBe(true);
  });
});

describe("aiMove (easy)", () => {
  it("still plays an empty square", () => {
    const board = b("XOXOXO...");
    expect([6, 7, 8]).toContain(aiMove(board, "O", "easy", () => 0.99));
  });
});
