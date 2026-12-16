import { describe, expect, it } from 'vitest';
import { mulberry32 } from '../../test/helpers';
import {
  BLACK,
  BOARD_SIZE,
  EMPTY,
  ReversiEngine,
  WHITE,
  createEmptyBoard,
  createInitialBoard,
  isLegalMove,
  legalMoves,
  type Board,
  type Player,
  type Position,
} from './engine';
import { DIFFICULTIES, chooseMove, isDifficulty, type Difficulty } from './ai';

const LEVELS: readonly Difficulty[] = ['easy', 'normal', 'hard'];

function assertLegal(board: Board, player: Player, move: Position | null): void {
  expect(move).not.toBeNull();
  expect(move!.row).toBeGreaterThanOrEqual(0);
  expect(move!.row).toBeLessThan(BOARD_SIZE);
  expect(move!.col).toBeGreaterThanOrEqual(0);
  expect(move!.col).toBeLessThan(BOARD_SIZE);
  expect(isLegalMove(board, move!.row, move!.col, player)).toBe(true);
}

/** Position where black can only capture by taking the corner (0,0). */
function cornerPosition(): Board {
  const board = createEmptyBoard();
  for (let row = 0; row < BOARD_SIZE; row += 1) {
    for (let col = 0; col < BOARD_SIZE; col += 1) board[row]![col] = BLACK;
  }
  board[0]![1] = WHITE;
  board[0]![4] = WHITE;
  board[0]![0] = EMPTY;
  board[0]![3] = EMPTY;
  return board;
}

describe('Reversi AI', () => {
  it('exposes three difficulties with unique ids', () => {
    expect(DIFFICULTIES.map((item) => item.id)).toEqual(['easy', 'normal', 'hard']);
    for (const item of DIFFICULTIES) {
      expect(item.label.length).toBeGreaterThan(0);
      expect(item.hint.length).toBeGreaterThan(0);
    }
    expect(isDifficulty('hard')).toBe(true);
    expect(isDifficulty('nightmare')).toBe(false);
    expect(isDifficulty(2)).toBe(false);
  });

  it('returns legal moves at every level without mutating the board', () => {
    const engine = new ReversiEngine();
    const random = mulberry32(7);
    for (let step = 0; step < 12; step += 1) {
      const snapshot = JSON.stringify(engine.board);
      const player = engine.current;
      const move = chooseMove(engine.board, player, 'easy', { random });
      expect(JSON.stringify(engine.board)).toBe(snapshot);
      assertLegal(engine.board, player, move);
      engine.play(move!.row, move!.col);

      for (const level of ['normal', 'hard'] as Difficulty[]) {
        const levelSnapshot = JSON.stringify(engine.board);
        const candidate = chooseMove(engine.board, engine.current, level, {
          timeLimitMs: 25,
          nodeLimit: 2_500,
          maxDepth: 2,
        });
        expect(JSON.stringify(engine.board)).toBe(levelSnapshot);
        assertLegal(engine.board, engine.current, candidate);
      }
    }
  });

  it('uses the default deep search on the opening without mutating the board', () => {
    const board = createInitialBoard();
    const snapshot = JSON.stringify(board);
    const move = chooseMove(board, BLACK, 'hard');
    expect(JSON.stringify(board)).toBe(snapshot);
    assertLegal(board, BLACK, move);
  });

  it('returns null when the side to move has no legal move', () => {
    const board = createEmptyBoard();
    for (let row = 0; row < BOARD_SIZE; row += 1) {
      for (let col = 0; col < BOARD_SIZE; col += 1) {
        board[row]![col] = (row + col) % 2 === 0 ? BLACK : WHITE;
      }
    }
    expect(legalMoves(board, BLACK)).toHaveLength(0);
    for (const level of LEVELS) expect(chooseMove(board, BLACK, level)).toBeNull();
  });

  it('takes the corner instead of a low-value edge when both are legal', () => {
    const board = cornerPosition();
    expect(legalMoves(board, BLACK).map(({ row, col }) => [row, col])).toEqual([
      [0, 0],
      [0, 3],
    ]);
    for (const level of ['normal', 'hard'] as Difficulty[]) {
      const move = chooseMove(board, BLACK, level);
      expect(move).toEqual({ row: 0, col: 0 });
    }
  });

  it('keeps easy varied and always legal', () => {
    const board = createInitialBoard();
    const seen = new Set<string>();
    for (let seed = 1; seed <= 24; seed += 1) {
      const move = chooseMove(board, BLACK, 'easy', { random: mulberry32(seed) });
      assertLegal(board, BLACK, move);
      seen.add(`${move!.row},${move!.col}`);
    }
    expect(seen.size).toBeGreaterThan(1);
  });

  it('beats the easy level clearly in a full game', () => {
    const engine = new ReversiEngine();
    const easyRandom = mulberry32(2024);
    for (let ply = 0; ply < 60 && engine.status === 'playing'; ply += 1) {
      const level: Difficulty = engine.current === BLACK ? 'hard' : 'easy';
      const move = chooseMove(engine.board, engine.current, level, {
        random: easyRandom,
        timeLimitMs: 15,
        nodeLimit: 4_000,
        maxDepth: 2,
      });
      expect(move).not.toBeNull();
      expect(engine.play(move!.row, move!.col)).not.toBeNull();
    }
    expect(engine.status).toBe('finished');
    const scores = engine.scores;
    expect(scores.black).toBeGreaterThan(scores.white);
  });
});
