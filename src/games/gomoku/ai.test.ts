import { describe, expect, it } from 'vitest';
import { mulberry32 } from '../../test/helpers';
import {
  BLACK,
  BOARD_SIZE,
  EMPTY,
  GomokuEngine,
  WHITE,
  createEmptyBoard,
  type Board,
  type Player,
  type Position,
} from './engine';
import { DIFFICULTIES, chooseMove, isDifficulty, type Difficulty } from './ai';

function boardWith(stones: Array<[number, number, Player]>): Board {
  const board = createEmptyBoard();
  for (const [row, col, player] of stones) board[row]![col] = player;
  return board;
}

function countStones(board: Board, player: Player): number {
  return board.flat().filter((cell) => cell === player).length;
}

function emptyCells(board: Board): Position[] {
  const cells: Position[] = [];
  for (let row = 0; row < BOARD_SIZE; row += 1) {
    for (let col = 0; col < BOARD_SIZE; col += 1) {
      if (board[row]![col] === EMPTY) cells.push({ row, col });
    }
  }
  return cells;
}

function boardFromMoves(moves: Array<[number, number]>): Board {
  const board = createEmptyBoard();
  moves.forEach(([row, col], index) => {
    board[row]![col] = index % 2 === 0 ? BLACK : WHITE;
  });
  return board;
}

describe('gomoku AI basics', () => {
  it('exposes three difficulties with unique ids', () => {
    expect(DIFFICULTIES.map((item) => item.id)).toEqual(['easy', 'normal', 'hard']);
    expect(isDifficulty('normal')).toBe(true);
    expect(isDifficulty('nightmare')).toBe(false);
    expect(isDifficulty(3)).toBe(false);
  });

  it('opens in the centre on an empty board without mutating the board', () => {
    for (const difficulty of ['easy', 'normal', 'hard'] as Difficulty[]) {
      const board = createEmptyBoard();
      const snapshot = JSON.stringify(board);
      const move = chooseMove(board, BLACK, difficulty);
      expect(move).toEqual({ row: 7, col: 7 });
      expect(JSON.stringify(board)).toBe(snapshot);
    }
  });

  it('returns null when the board is full', () => {
    const board = createEmptyBoard();
    for (let row = 0; row < BOARD_SIZE; row += 1) {
      for (let col = 0; col < BOARD_SIZE; col += 1) {
        board[row]![col] = (col + 2 * row) % 4 < 2 ? BLACK : WHITE;
      }
    }
    for (const difficulty of ['easy', 'normal', 'hard'] as Difficulty[]) {
      expect(chooseMove(board, BLACK, difficulty)).toBeNull();
    }
  });

  it('takes an immediate win at every difficulty', () => {
    const board = boardWith([
      [7, 3, BLACK],
      [7, 4, BLACK],
      [7, 5, BLACK],
      [7, 6, BLACK],
      [0, 0, WHITE],
      [0, 1, WHITE],
      [0, 2, WHITE],
      [0, 4, WHITE],
      [14, 14, WHITE],
    ]);
    for (const difficulty of ['easy', 'normal', 'hard'] as Difficulty[]) {
      const snapshot = JSON.stringify(board);
      const move = chooseMove(board, BLACK, difficulty);
      expect(move).not.toBeNull();
      expect([`${move!.row},${move!.col}`]).toContainEqual(expect.stringMatching(/^7,(2|7)$/));
      expect(JSON.stringify(board)).toBe(snapshot);
    }
  });

  it('blocks an immediate opponent five at every difficulty', () => {
    const board = boardWith([
      [7, 2, BLACK],
      [7, 3, WHITE],
      [7, 4, WHITE],
      [7, 5, WHITE],
      [7, 6, WHITE],
      [0, 0, BLACK],
      [1, 1, BLACK],
      [2, 2, BLACK],
    ]);
    for (const difficulty of ['easy', 'normal', 'hard'] as Difficulty[]) {
      expect(chooseMove(board, BLACK, difficulty)).toEqual({ row: 7, col: 7 });
    }
    // White to move completes its own five instead of blocking.
    for (const difficulty of ['easy', 'normal', 'hard'] as Difficulty[]) {
      expect(chooseMove(board, WHITE, difficulty)).toEqual({ row: 7, col: 7 });
    }
  });

  it('prefers an immediate win over blocking', () => {
    const board = boardWith([
      [7, 3, WHITE],
      [7, 4, WHITE],
      [7, 5, WHITE],
      [7, 6, WHITE],
      [7, 2, BLACK],
      [9, 3, BLACK],
      [9, 4, BLACK],
      [9, 5, BLACK],
      [9, 6, BLACK],
    ]);
    for (const difficulty of ['easy', 'normal', 'hard'] as Difficulty[]) {
      const move = chooseMove(board, BLACK, difficulty);
      // Both (9,2) and (9,7) complete black's five; the AI must not settle for blocking.
      expect(move).not.toBeNull();
      expect(move!.row).toBe(9);
      expect([2, 7]).toContain(move!.col);
    }
  });

  it('normal and hard block an opponent open three', () => {
    const board = boardWith([
      [7, 6, WHITE],
      [7, 7, WHITE],
      [7, 8, WHITE],
      [0, 0, BLACK],
      [1, 1, BLACK],
      [2, 2, BLACK],
    ]);
    for (const difficulty of ['normal', 'hard'] as Difficulty[]) {
      const move = chooseMove(board, BLACK, difficulty);
      expect(move).not.toBeNull();
      expect(move!.row).toBe(7);
      expect([5, 9]).toContain(move!.col);
    }
  });

  it('easy level is seeded, legal and leaves the board untouched', () => {
    const board = boardFromMoves([
      [7, 7],
      [7, 8],
      [8, 8],
      [6, 6],
    ]);
    const snapshot = JSON.stringify(board);
    const first = chooseMove(board, WHITE, 'easy', { random: () => 0 });
    const last = chooseMove(board, WHITE, 'easy', { random: () => 0.999 });
    expect(first).not.toBeNull();
    expect(last).not.toBeNull();
    expect(board[first!.row]![first!.col]).toBe(EMPTY);
    expect(board[last!.row]![last!.col]).toBe(EMPTY);
    expect(JSON.stringify(board)).toBe(snapshot);
    expect(chooseMove(board, WHITE, 'easy', { random: () => 0 })).toEqual(first);
  });

  it('always returns an empty in-bounds cell in self-play', () => {
    for (const difficulty of ['easy', 'normal', 'hard'] as Difficulty[]) {
      const rng = mulberry32(42);
      const engine = new GomokuEngine();
      let turns = 0;
      // 20 plies are enough to prove legal self-play while keeping the hard search
      // well inside the default per-test timeout on loaded machines.
      while (engine.status === 'playing' && turns < 20) {
        const player = engine.current;
        const move = chooseMove(engine.board, player, difficulty, { random: rng });
        expect(move).not.toBeNull();
        expect(move!.row).toBeGreaterThanOrEqual(0);
        expect(move!.row).toBeLessThan(BOARD_SIZE);
        expect(move!.col).toBeGreaterThanOrEqual(0);
        expect(move!.col).toBeLessThan(BOARD_SIZE);
        expect(engine.board[move!.row]![move!.col]).toBe(EMPTY);
        const before = emptyCells(engine.board).length;
        const outcome = engine.place(move!.row, move!.col);
        expect(outcome).not.toBeNull();
        expect(emptyCells(engine.board).length).toBe(before - 1);
        turns += 1;
      }
      // With these levels games finish (or at least progress plenty of moves).
      expect(turns).toBeGreaterThan(5);
    }
  });

  it('normal and hard choose the same legal move on repeated calls', () => {
    const board = boardFromMoves([
      [7, 7],
      [7, 8],
      [8, 8],
      [6, 6],
      [8, 7],
      [6, 8],
      [9, 9],
      [5, 7],
      [7, 6],
      [8, 9],
      [6, 7],
      [9, 8],
    ]);
    const normalFirst = chooseMove(board, BLACK, 'normal');
    expect(normalFirst).not.toBeNull();
    expect(chooseMove(board, BLACK, 'normal')).toEqual(normalFirst);
    expect(board[normalFirst!.row]![normalFirst!.col]).toBe(EMPTY);

    const hardFirst = chooseMove(board, BLACK, 'hard');
    expect(hardFirst).not.toBeNull();
    expect(chooseMove(board, BLACK, 'hard')).toEqual(hardFirst);
    expect(board[hardFirst!.row]![hardFirst!.col]).toBe(EMPTY);
    expect(countStones(board, BLACK)).toBe(6);
    expect(countStones(board, WHITE)).toBe(6);
  });

  it('hard beats normal as black in a deterministic game', () => {
    const engine = new GomokuEngine();
    let hardMoves = 0;
    let guard = 0;
    while (engine.status === 'playing' && guard < 120) {
      const player = engine.current;
      const difficulty: Difficulty = player === BLACK ? 'hard' : 'normal';
      const move = chooseMove(engine.board, player, difficulty);
      expect(move).not.toBeNull();
      const outcome = engine.place(move!.row, move!.col);
      expect(outcome).not.toBeNull();
      if (player === BLACK) hardMoves += 1;
      guard += 1;
    }
    expect(engine.status).toBe('won');
    expect(engine.winner).toBe(BLACK);
    expect(hardMoves).toBeGreaterThanOrEqual(5);
  });
});
