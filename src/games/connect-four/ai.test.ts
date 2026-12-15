import { describe, expect, it } from 'vitest';
import { mulberry32 } from '../../test/helpers';
import { COLS, ConnectFourEngine, EMPTY, RED, ROWS, YELLOW, type Board } from './engine';
import { DIFFICULTIES, chooseColumn, isDifficulty, type Difficulty } from './ai';

const LEVELS: Difficulty[] = ['easy', 'normal', 'hard'];

function boardWith(stones: Array<[number, number, 1 | 2]>): Board {
  const board = Array.from({ length: ROWS }, () => Array(COLS).fill(EMPTY)) as Board;
  for (const [row, col, player] of stones) board[row]![col] = player;
  return board;
}

function drawBoard(): Board {
  const board = Array.from({ length: ROWS }, () => Array(COLS).fill(EMPTY)) as Board;
  for (let row = 0; row < ROWS; row += 1) {
    for (let col = 0; col < COLS; col += 1) {
      board[row]![col] = (row + 2 * col) % 4 < 2 ? RED : YELLOW;
    }
  }
  return board;
}

describe('connect four AI basics', () => {
  it('exposes three difficulties with unique ids', () => {
    expect(DIFFICULTIES.map((item) => item.id)).toEqual(['easy', 'normal', 'hard']);
    expect(isDifficulty('normal')).toBe(true);
    expect(isDifficulty('nightmare')).toBe(false);
    expect(isDifficulty(3)).toBe(false);
  });

  it('returns a legal column on an empty board at every level', () => {
    for (const difficulty of LEVELS) {
      const board = boardWith([]);
      const snapshot = JSON.stringify(board);
      const column = chooseColumn(board, RED, difficulty);
      expect(column).not.toBeNull();
      expect(column!).toBeGreaterThanOrEqual(0);
      expect(column!).toBeLessThan(COLS);
      expect(board[ROWS - 1]![column!]).toBe(EMPTY);
      expect(JSON.stringify(board)).toBe(snapshot);
    }
  });

  it('returns null when the board is full', () => {
    const board = drawBoard();
    for (const difficulty of LEVELS) {
      expect(chooseColumn(board, RED, difficulty)).toBeNull();
    }
  });

  it('takes an immediate win at every difficulty', () => {
    const board = boardWith([
      [5, 0, RED],
      [5, 1, RED],
      [5, 2, RED],
      [4, 0, YELLOW],
      [5, 6, YELLOW],
      [4, 6, YELLOW],
    ]);
    for (const difficulty of LEVELS) {
      expect(chooseColumn(board, RED, difficulty, { random: () => 0 })).toBe(3);
    }
  });

  it('normal and hard block an immediate opponent win', () => {
    const board = boardWith([
      [5, 0, RED],
      [5, 1, RED],
      [5, 2, RED],
      [4, 0, YELLOW],
      [5, 6, YELLOW],
    ]);
    expect(chooseColumn(board, YELLOW, 'normal')).toBe(3);
    expect(chooseColumn(board, YELLOW, 'hard')).toBe(3);
    // Easy defence is unreliable, but a zero random source makes it block.
    expect(chooseColumn(board, YELLOW, 'easy', { random: () => 0 })).toBe(3);
  });

  it('prefers its own immediate win over blocking', () => {
    const board = boardWith([
      [5, 0, RED],
      [5, 1, RED],
      [5, 2, RED],
      [5, 6, YELLOW],
      [4, 6, YELLOW],
      [3, 6, YELLOW],
    ]);
    for (const difficulty of LEVELS) {
      expect(chooseColumn(board, YELLOW, difficulty, { random: () => 0 })).toBe(6);
    }
  });

  it('easy level is seeded, legal and leaves the board untouched', () => {
    const board = boardWith([
      [5, 3, RED],
      [5, 2, YELLOW],
      [4, 3, YELLOW],
      [5, 4, RED],
      [5, 5, YELLOW],
    ]);
    const snapshot = JSON.stringify(board);
    for (const seed of [1, 7, 99]) {
      const rng = mulberry32(seed);
      const column = chooseColumn(board, RED, 'easy', { random: rng });
      expect(column).not.toBeNull();
      expect(board[0]![column!]).toBe(EMPTY);
    }
    expect(JSON.stringify(board)).toBe(snapshot);
    expect(chooseColumn(board, RED, 'easy', { random: () => 0.4 })).toBe(
      chooseColumn(board, RED, 'easy', { random: () => 0.4 }),
    );
  });

  it('always returns an empty in-bounds column in self-play', () => {
    for (const difficulty of LEVELS) {
      const rng = mulberry32(42);
      const engine = new ConnectFourEngine();
      let turns = 0;
      while (engine.status === 'playing' && turns < ROWS * COLS) {
        const column = chooseColumn(engine.board, engine.current, difficulty, { random: rng });
        expect(column).not.toBeNull();
        expect(column!).toBeGreaterThanOrEqual(0);
        expect(column!).toBeLessThan(COLS);
        expect(engine.board[0]![column!]).toBe(EMPTY);
        const outcome = engine.drop(column!);
        expect(outcome).not.toBeNull();
        turns += 1;
      }
      expect(turns).toBeGreaterThan(6);
    }
  });

  it('normal and hard answer quickly in a developed position', () => {
    const engine = new ConnectFourEngine();
    for (const column of [3, 3, 2, 4, 3, 2, 4, 5, 2, 4, 5, 1]) {
      const outcome = engine.drop(column);
      expect(outcome).not.toBeNull();
      if (outcome?.status !== 'playing') break;
    }
    const startNormal = performance.now();
    const normalColumn = chooseColumn(engine.board, engine.current, 'normal');
    const normalMs = performance.now() - startNormal;
    expect(normalColumn).not.toBeNull();
    expect(normalMs).toBeLessThan(500);

    const startHard = performance.now();
    const hardColumn = chooseColumn(engine.board, engine.current, 'hard');
    const hardMs = performance.now() - startHard;
    expect(hardColumn).not.toBeNull();
    expect(engine.board[0]![hardColumn!]).toBe(EMPTY);
    expect(hardMs).toBeLessThan(2500);
  });

  it('hard beats normal in a deterministic game', () => {
    const engine = new ConnectFourEngine();
    let guard = 0;
    while (engine.status === 'playing' && guard < ROWS * COLS) {
      const difficulty: Difficulty = engine.current === RED ? 'hard' : 'normal';
      const column = chooseColumn(engine.board, engine.current, difficulty);
      expect(column).not.toBeNull();
      const outcome = engine.drop(column!);
      expect(outcome).not.toBeNull();
      guard += 1;
    }
    expect(engine.status).toBe('won');
    expect(engine.winner).toBe(RED);
  });

  it('hard beats easy in a deterministic game', () => {
    const engine = new ConnectFourEngine();
    let seed = 7;
    const random = () => {
      seed = (seed * 16807) % 2147483647;
      return (seed - 1) / 2147483646;
    };
    let guard = 0;
    while (engine.status === 'playing' && guard < ROWS * COLS) {
      const column =
        engine.current === RED
          ? chooseColumn(engine.board, engine.current, 'hard')
          : chooseColumn(engine.board, engine.current, 'easy', { random });
      expect(column).not.toBeNull();
      const outcome = engine.drop(column!);
      expect(outcome).not.toBeNull();
      guard += 1;
    }
    expect(engine.status).toBe('won');
    expect(engine.winner).toBe(RED);
  });
});
