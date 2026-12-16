import { describe, expect, it } from 'vitest';
import {
  CheckersEngine,
  RED,
  RED_KING,
  RED_MAN,
  WHITE,
  WHITE_KING,
  WHITE_MAN,
  createEmptyBoard,
  createInitialBoard,
  generateMoves,
  isPlayableSquare,
  moveKey,
  moveTo,
  squareIndex,
  type Cell,
  type Player,
} from './engine';
import { DIFFICULTIES, chooseMove, isDifficulty, legalMovesFor } from './ai';

function boardWith(pieces: Record<string, Cell>): Cell[] {
  const board = createEmptyBoard();
  for (const [key, cell] of Object.entries(pieces)) {
    const [row, col] = key.split(',').map(Number);
    board[squareIndex(row!, col!)] = cell;
  }
  return board;
}

function sameMove(left: { from: number; path: number[]; captured: number[] }, right: unknown) {
  return moveKey(left) === moveKey(right as { from: number; path: number[]; captured: number[] });
}

const LEVELS = ['easy', 'normal', 'hard'] as const;

describe('difficulty catalogue', () => {
  it('lists the three levels with labels and hints', () => {
    expect(DIFFICULTIES.map((item) => item.id)).toEqual([...LEVELS]);
    for (const item of DIFFICULTIES) {
      expect(item.label.length).toBeGreaterThan(0);
      expect(item.hint.length).toBeGreaterThan(0);
    }
    expect(isDifficulty('hard')).toBe(true);
    expect(isDifficulty('expert')).toBe(false);
    expect(isDifficulty(2)).toBe(false);
  });
});

describe('legality', () => {
  it('returns null when the side has no legal move', () => {
    const empty = createEmptyBoard();
    for (const level of LEVELS) {
      expect(chooseMove(empty, RED, level)).toBeNull();
      expect(chooseMove(empty, WHITE, level)).toBeNull();
    }
    const blocked = boardWith({
      '0,1': WHITE_MAN,
      '1,0': RED_MAN,
      '1,2': RED_MAN,
      '2,3': RED_MAN,
    });
    for (const level of LEVELS) expect(chooseMove(blocked, WHITE, level)).toBeNull();
  });

  it('always returns a legal move and never mutates the board', () => {
    const positions: Cell[][] = [
      createInitialBoard(),
      boardWith({ '4,3': RED_MAN, '3,2': WHITE_MAN }),
      boardWith({ '3,0': RED_MAN, '6,7': WHITE_MAN }),
    ];
    for (const board of positions) {
      const snapshot = [...board];
      for (const level of LEVELS) {
        for (const player of [RED, WHITE] as const) {
          const legal = generateMoves(board, player);
          if (legal.length === 0) continue;
          const move = chooseMove(board, player, level, { random: () => 0.42 });
          expect(move).not.toBeNull();
          expect(legal.some((candidate) => sameMove(move!, candidate))).toBe(true);
          expect(isPlayableSquare(move!.from)).toBe(true);
          expect(isPlayableSquare(moveTo(move!))).toBe(true);
          for (const captured of move!.captured) expect(isPlayableSquare(captured)).toBe(true);
        }
      }
      expect(board).toEqual(snapshot);
    }
  });

  it('only considers mandatory captures', () => {
    const board = boardWith({ '4,3': RED_MAN, '3,2': WHITE_MAN, '5,4': RED_MAN });
    for (const level of LEVELS) {
      const move = chooseMove(board, RED, level)!;
      expect(move.captured).toEqual([26]);
    }
  });
});

describe('easy level', () => {
  it('picks uniformly among legal moves using the injected random source', () => {
    const board = createInitialBoard();
    const legal = generateMoves(board, RED);
    expect(legal).toHaveLength(7);
    expect(sameMove(chooseMove(board, RED, 'easy', { random: () => 0 })!, legal[0]!)).toBe(true);
    expect(sameMove(chooseMove(board, RED, 'easy', { random: () => 0.999 })!, legal[6]!)).toBe(
      true,
    );
    const middle = chooseMove(board, RED, 'easy', { random: () => 0.5 })!;
    expect(sameMove(middle, legal[3]!)).toBe(true);
  });

  it('can be beaten by a searching opponent in a full game', () => {
    // Deterministic seeded self-play: the hard level (red) must sweep the random level
    // (white). This also proves the random level is not accidentally strong.
    const result = playGame('hard', 'easy', 777);
    expect(result.status).toBe('won');
    expect(result.winner).toBe(RED);
    expect(result.white).toBe(0);
  });
});

interface PlayResult {
  plies: number;
  status: string;
  winner: Player | null;
  red: number;
  white: number;
}

/** Deterministic self-play through the real engine. */
function playGame(
  redLevel: 'easy' | 'normal' | 'hard',
  whiteLevel: 'easy' | 'normal' | 'hard',
  seedValue: number,
): PlayResult {
  const engine = new CheckersEngine();
  let seed = seedValue;
  const random = () => {
    seed = (seed * 1664525 + 1013904223) % 4294967296;
    return seed / 4294967296;
  };
  for (let ply = 0; ply < 300 && engine.status === 'playing'; ply += 1) {
    const level = engine.current === RED ? redLevel : whiteLevel;
    const move = chooseMove(engine.board, engine.current, level, { random });
    if (!move) break;
    engine.applyMove(move);
  }
  return {
    plies: engine.history.length,
    status: engine.status,
    winner: engine.winner,
    red: engine.board.filter((cell) => cell === RED_MAN || cell === RED_KING).length,
    white: engine.board.filter((cell) => cell === WHITE_MAN || cell === WHITE_KING).length,
  };
}

describe('searching levels', () => {
  it('avoid a move that loses a piece to an immediate jump', () => {
    // Red at (4,3) can step to 26 or 28. Stepping to 26 lets the white man at (2,1)
    // jump it immediately; stepping to 28 is safe. Easy with random 0 takes 26.
    const board = boardWith({ '4,3': RED_MAN, '2,1': WHITE_MAN });
    const easy = chooseMove(board, RED, 'easy', { random: () => 0 })!;
    expect(easy).toEqual({ from: 35, path: [26], captured: [] });

    for (const level of ['normal', 'hard'] as const) {
      const move = chooseMove(board, RED, level)!;
      expect(move).toEqual({ from: 35, path: [28], captured: [] });
    }
  });

  it('takes a longer jump chain that leads to promotion', () => {
    const board = boardWith({
      '6,1': RED_MAN,
      '5,2': WHITE_MAN,
      '3,4': WHITE_MAN,
      '1,6': WHITE_MAN,
      '0,1': WHITE_KING,
    });
    // The forced chain is 49 -> 35 -> 21 -> 7, where the man is crowned and stops.
    for (const level of LEVELS) {
      const move = chooseMove(board, RED, level)!;
      expect(move.path).toEqual([35, 21, 7]);
      expect(move.captured).toEqual([42, 28, 14]);
    }
  });

  it('uses the same legal moves as the engine', () => {
    const board = createInitialBoard();
    expect(legalMovesFor(board, RED).map(moveKey).sort()).toEqual(
      generateMoves(board, RED).map(moveKey).sort(),
    );
  });
});
