import { describe, expect, it } from 'vitest';
import { Storage } from '../../core/Storage';
import { MemoryStorage, mulberry32 } from '../../test/helpers';
import {
  DEFAULT_DIFFICULTY,
  DIFFICULTIES,
  HINTS_PER_ROUND,
  JigsawEngine,
  countPlaced,
  createSolvedBoard,
  evaluateRun,
  formatTime,
  getDifficulty,
  isDifficultyId,
  isSolved,
  isValidBoard,
  sanitizeBestScores,
  shuffleBoard,
  type DifficultyId,
} from './engine';

function seeded(seed = 42): () => number {
  return mulberry32(seed);
}

/** 交换两个格子，返回新棋盘（测试用）。 */
function swapped(board: readonly number[], a: number, b: number): number[] {
  const next = [...board];
  const first = next[a]!;
  next[a] = next[b]!;
  next[b] = first;
  return next;
}

describe('jigsaw configuration', () => {
  it('defines 3×3 / 4×4 / 5×5 difficulties in order', () => {
    expect(DIFFICULTIES.map((item) => item.id)).toEqual(['easy', 'normal', 'hard']);
    expect(DIFFICULTIES.map((item) => item.size)).toEqual([3, 4, 5]);
    expect(DIFFICULTIES.map((item) => item.label)).toEqual(['简单', '普通', '困难']);
    expect(DEFAULT_DIFFICULTY).toBe('normal');
    expect(HINTS_PER_ROUND).toBe(3);
  });

  it('validates difficulty ids', () => {
    expect(isDifficultyId('easy')).toBe(true);
    expect(isDifficultyId('hard')).toBe(true);
    expect(isDifficultyId('extreme')).toBe(false);
    expect(isDifficultyId(null)).toBe(false);
    expect(isDifficultyId(4)).toBe(false);
    expect(getDifficulty('hard').size).toBe(5);
    expect(() => getDifficulty('extreme' as DifficultyId)).toThrow(/Unknown difficulty/);
  });
});

describe('jigsaw boards', () => {
  it('creates a solved board where every piece is on its own slot', () => {
    for (const size of [3, 4, 5]) {
      const board = createSolvedBoard(size);
      expect(board).toHaveLength(size * size);
      expect(board).toEqual(Array.from({ length: size * size }, (_, index) => index));
      expect(isSolved(board)).toBe(true);
      expect(isValidBoard(board, size)).toBe(true);
      expect(countPlaced(board)).toBe(size * size);
    }
    expect(createSolvedBoard(3)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8]);
  });

  it('rejects invalid sizes', () => {
    expect(() => createSolvedBoard(1)).toThrow();
    expect(() => createSolvedBoard(2.5)).toThrow();
    expect(() => shuffleBoard(0)).toThrow();
  });

  it('recognizes only the exact solved board', () => {
    expect(isSolved([0, 1, 2, 3])).toBe(true);
    expect(isSolved([1, 0, 2, 3])).toBe(false);
    expect(isSolved([0, 1, 2])).toBe(false);
    expect(isSolved([])).toBe(false);
  });

  it('validates board contents', () => {
    expect(isValidBoard([0, 1, 2, 3, 4, 5, 6, 7, 8], 3)).toBe(true);
    expect(isValidBoard([0, 1, 2, 3, 4, 5, 6, 7], 3)).toBe(false);
    expect(isValidBoard([0, 1, 2, 3, 4, 5, 6, 7, 9], 3)).toBe(false);
    expect(isValidBoard([0, 0, 2, 3, 4, 5, 6, 7, 8], 3)).toBe(false);
    expect(isValidBoard([0, 1, 2, 3, 4, 5, 6, 7, 8], 4)).toBe(false);
    expect(isValidBoard([0, 1, 2, 3, 4, 5, 6, 7, 8], 1)).toBe(false);
  });

  it('counts placed pieces', () => {
    expect(countPlaced([0, 1, 2, 3])).toBe(4);
    expect(countPlaced([3, 1, 2, 0])).toBe(2);
    expect(countPlaced([])).toBe(0);
  });
});

describe('jigsaw shuffle', () => {
  it('always returns a valid, unfinished board with at least three pieces misplaced', () => {
    for (const { size } of DIFFICULTIES) {
      for (let seed = 1; seed <= 80; seed += 1) {
        const board = shuffleBoard(size, seeded(seed));
        expect(board).toHaveLength(size * size);
        expect(isValidBoard(board, size)).toBe(true);
        expect(isSolved(board)).toBe(false);
        expect(countPlaced(board)).toBeLessThanOrEqual(size * size - 3);
      }
    }
  });

  it('is reproducible for a given seed and varied across seeds', () => {
    const first = shuffleBoard(4, seeded(7));
    const second = shuffleBoard(4, seeded(7));
    expect(first).toEqual(second);

    const unique = new Set<string>();
    for (let seed = 1; seed <= 80; seed += 1) {
      unique.add(shuffleBoard(4, seeded(seed)).join(','));
    }
    expect(unique.size).toBeGreaterThan(40);
  });

  it('falls back to a fully rotated board when the random source degenerates', () => {
    // rng ≈ 1 makes Fisher–Yates keep the solved board on every attempt.
    for (const size of [3, 4, 5]) {
      const board = shuffleBoard(size, () => 0.9999999);
      expect(isValidBoard(board, size)).toBe(true);
      expect(isSolved(board)).toBe(false);
      expect(countPlaced(board)).toBe(0);
    }
    // rng = 0 also must never produce the solved board.
    expect(isSolved(shuffleBoard(4, () => 0))).toBe(false);
    expect(
      isValidBoard(
        shuffleBoard(4, () => 0),
        4,
      ),
    ).toBe(true);
  });
});

describe('jigsaw selection and swapping', () => {
  it('selects, deselects and swaps with its own move bookkeeping', () => {
    const engine = new JigsawEngine({
      difficulty: 'easy',
      initialBoard: [2, 0, 1, 3, 4, 5, 6, 7, 8],
    });

    expect(engine.select(0, 1000)).toEqual({ kind: 'selected', slot: 0 });
    expect(engine.selected).toBe(0);
    expect(engine.moves).toBe(0);
    expect(engine.startedAt).toBeNull();

    expect(engine.select(0, 1100)).toEqual({ kind: 'deselected', slot: 0 });
    expect(engine.selected).toBeNull();
    expect(engine.moves).toBe(0);

    expect(engine.select(0, 1200)).toEqual({ kind: 'selected', slot: 0 });
    const outcome = engine.select(1, 1300);
    expect(outcome).toEqual({
      kind: 'swapped',
      a: 0,
      b: 1,
      placedDelta: 1,
      moves: 1,
      won: false,
      elapsedMs: 0,
    });
    expect(engine.board).toEqual([0, 2, 1, 3, 4, 5, 6, 7, 8]);
    expect(engine.selected).toBeNull();
    expect(engine.moves).toBe(1);
    expect(engine.startedAt).toBe(1300);
  });

  it('reports how many pieces the swap placed and detects a win', () => {
    const board = swapped(createSolvedBoard(3), 4, 5);
    const engine = new JigsawEngine({ difficulty: 'easy', initialBoard: board });
    expect(engine.placedCount).toBe(7);

    engine.select(4, 1000);
    const outcome = engine.select(5, 2000);
    expect(outcome).toMatchObject({
      kind: 'swapped',
      a: 4,
      b: 5,
      placedDelta: 2,
      moves: 1,
      won: true,
      elapsedMs: 0,
    });
    expect(engine.board).toEqual(createSolvedBoard(3));
    expect(engine.status).toBe('won');
    expect(engine.endedAt).toBe(2000);
    expect(engine.solved).toBe(true);

    expect(engine.select(0, 3000)).toEqual({ kind: 'noop', reason: 'won' });
    expect(engine.pause(3000)).toBe(false);
  });

  it('ignores invalid input and further input while paused', () => {
    const engine = new JigsawEngine({
      difficulty: 'easy',
      initialBoard: [0, 1, 2, 3, 5, 4, 6, 7, 8],
    });

    expect(engine.select(-1, 10)).toEqual({ kind: 'noop', reason: 'invalid' });
    expect(engine.select(9, 10)).toEqual({ kind: 'noop', reason: 'invalid' });
    expect(engine.select(1.5, 10)).toEqual({ kind: 'noop', reason: 'invalid' });
    expect(engine.moves).toBe(0);

    engine.select(0, 20);
    expect(engine.pause(30)).toBe(true);
    expect(engine.selected).toBeNull();
    expect(engine.paused).toBe(true);
    expect(engine.select(4, 40)).toEqual({ kind: 'noop', reason: 'paused' });
    expect(engine.hint(40)).toBeNull();
    expect(engine.pause(50)).toBe(false);
    expect(engine.resume(60)).toBe(true);
    expect(engine.resume(70)).toBe(false);
  });

  it('starts the clock on the first swap, not on selection', () => {
    const engine = new JigsawEngine({
      difficulty: 'easy',
      initialBoard: [0, 1, 2, 3, 5, 4, 6, 7, 8],
    });
    engine.select(0, 1000);
    expect(engine.elapsed(4000)).toBe(0);
    engine.select(4, 5000);
    expect(engine.startedAt).toBe(5000);
    expect(engine.elapsed(8000)).toBe(3000);
  });

  it('freezes the clock while paused and stops it on a win', () => {
    const engine = new JigsawEngine({
      difficulty: 'easy',
      initialBoard: [2, 0, 1, 3, 4, 5, 6, 7, 8],
    });
    engine.select(0, 1000);
    engine.select(1, 2000);
    expect(engine.pause(4000)).toBe(true);
    expect(engine.elapsed(10000)).toBe(2000);
    expect(engine.resume(10000)).toBe(true);
    expect(engine.elapsed(12000)).toBe(4000);

    const win = new JigsawEngine({
      difficulty: 'easy',
      initialBoard: swapped(createSolvedBoard(3), 0, 1),
    });
    win.select(0, 1000);
    win.select(1, 3000);
    expect(win.status).toBe('won');
    expect(win.endedAt).toBe(3000);
    expect(win.elapsed(9000)).toBe(0);
  });
});

describe('jigsaw hints', () => {
  it('places at least one piece, counts a move and consumes a hint', () => {
    const engine = new JigsawEngine({
      difficulty: 'normal',
      initialBoard: [3, 1, 2, 0, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15],
    });
    const before = engine.placedCount;
    const outcome = engine.hint(1000);

    expect(outcome).not.toBeNull();
    expect(outcome!.placedDelta).toBeGreaterThanOrEqual(1);
    expect(outcome!.a).not.toBe(outcome!.b);
    expect(outcome!.moves).toBe(1);
    expect(engine.placedCount).toBe(before + outcome!.placedDelta);
    expect(engine.moves).toBe(1);
    expect(engine.startedAt).toBe(1000);
    expect(engine.hintsLeft).toBe(HINTS_PER_ROUND - 1);
    expect(outcome!.hintsLeft).toBe(HINTS_PER_ROUND - 1);
    expect(engine.selected).toBeNull();
  });

  it('can finish a two-piece swap and stops working afterwards', () => {
    const engine = new JigsawEngine({
      difficulty: 'easy',
      initialBoard: swapped(createSolvedBoard(3), 0, 8),
    });
    const outcome = engine.hint(2000);
    expect(outcome).toMatchObject({ placedDelta: 2, moves: 1, won: true, hintsLeft: 2 });
    expect(engine.solved).toBe(true);
    expect(engine.hint(3000)).toBeNull();
  });

  it('never disturbs already placed pieces', () => {
    const engine = new JigsawEngine({
      difficulty: 'hard',
      initialBoard: [
        4, 0, 1, 2, 3, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24,
      ],
    });
    for (let used = 0; used < HINTS_PER_ROUND; used += 1) {
      const before = engine.board.map((piece, slot) => piece === slot);
      const outcome = engine.hint(1000 + used * 100);
      expect(outcome).not.toBeNull();
      for (let slot = 0; slot < before.length; slot += 1) {
        if (before[slot]) expect(engine.board[slot]).toBe(slot);
      }
    }
    expect(engine.board.some((piece, slot) => piece !== slot)).toBe(true);
    expect(engine.hint(4000)).toBeNull();
    expect(engine.hintsLeft).toBe(0);
  });

  it('resets hint uses between rounds', () => {
    const engine = new JigsawEngine({ difficulty: 'normal', rng: seeded(3) });
    engine.hint(1000);
    expect(engine.hintsLeft).toBe(HINTS_PER_ROUND - 1);
    engine.reset();
    expect(engine.hintsLeft).toBe(HINTS_PER_ROUND);
    expect(engine.hint(2000)).not.toBeNull();
  });
});

describe('jigsaw rounds', () => {
  it('resets the round and switches difficulty', () => {
    const engine = new JigsawEngine({ difficulty: 'easy', rng: seeded(11) });
    const firstRound = engine.round;
    const firstBoard = engine.board.join(',');

    engine.select(0, 1000);
    engine.select(4, 2000);
    engine.pause(3000);

    engine.reset();
    expect(engine.round).toBe(firstRound + 1);
    expect(engine.moves).toBe(0);
    expect(engine.hintsLeft).toBe(HINTS_PER_ROUND);
    expect(engine.status).toBe('playing');
    expect(engine.selected).toBeNull();
    expect(engine.startedAt).toBeNull();
    expect(engine.endedAt).toBeNull();
    expect(engine.paused).toBe(false);
    expect(engine.board.join(',')).not.toBe(firstBoard);
    expect(isValidBoard(engine.board, 3)).toBe(true);

    engine.setDifficulty('hard');
    expect(engine.size).toBe(5);
    expect(engine.board).toHaveLength(25);
    expect(isValidBoard(engine.board, 5)).toBe(true);
    expect(engine.round).toBe(firstRound + 2);
  });

  it('rejects malformed seed boards', () => {
    expect(
      () =>
        new JigsawEngine({
          difficulty: 'easy',
          initialBoard: [0, 1, 2],
        }),
    ).toThrow(/not a valid board/);
    expect(
      () =>
        new JigsawEngine({
          difficulty: 'easy',
          initialBoard: [0, 0, 2, 3, 4, 5, 6, 7, 8],
        }),
    ).toThrow(/not a valid board/);
  });
});

describe('jigsaw records', () => {
  it('sanitizes stored best scores', () => {
    const clean = sanitizeBestScores({
      easy: { bestMoves: 12.8, bestTimeMs: 34000.9 },
      hard: { bestMoves: 0, bestTimeMs: -5 },
      normal: { bestMoves: 'x', bestTimeMs: Number.POSITIVE_INFINITY },
      extreme: { bestMoves: 3, bestTimeMs: 1000 },
    });
    expect(clean).toEqual({
      easy: { bestMoves: 12, bestTimeMs: 34000 },
    });
    expect(sanitizeBestScores(null)).toEqual({});
    expect(sanitizeBestScores('nope')).toEqual({});
    expect(sanitizeBestScores([1, 2, 3])).toEqual({});
    expect(sanitizeBestScores({ easy: 'bad' })).toEqual({});
    expect(sanitizeBestScores({ easy: { bestMoves: 5, bestTimeMs: null } })).toEqual({
      easy: { bestMoves: 5, bestTimeMs: null },
    });
  });

  it('evaluates records independently for moves and time', () => {
    const first = evaluateRun(undefined, { moves: 40, timeMs: 90000 });
    expect(first).toEqual({
      record: { bestMoves: 40, bestTimeMs: 90000 },
      newBestMoves: true,
      newBestTime: true,
    });

    const faster = evaluateRun(first.record, { moves: 55, timeMs: 72000 });
    expect(faster).toEqual({
      record: { bestMoves: 40, bestTimeMs: 72000 },
      newBestMoves: false,
      newBestTime: true,
    });

    const both = evaluateRun(faster.record, { moves: 38, timeMs: 70000 });
    expect(both).toEqual({
      record: { bestMoves: 38, bestTimeMs: 70000 },
      newBestMoves: true,
      newBestTime: true,
    });

    const equal = evaluateRun(both.record, { moves: 38, timeMs: 70000 });
    expect(equal).toEqual({
      record: { bestMoves: 38, bestTimeMs: 70000 },
      newBestMoves: false,
      newBestTime: false,
    });

    const worse = evaluateRun(both.record, { moves: 99, timeMs: 200000 });
    expect(worse.record).toEqual({ bestMoves: 38, bestTimeMs: 70000 });
    expect(worse.newBestMoves).toBe(false);
    expect(worse.newBestTime).toBe(false);
  });

  it('persists best scores under the game-scoped storage key', () => {
    const backend = new MemoryStorage();
    const scoped = new Storage(backend);
    const store = scoped.game('jigsaw');
    const record = evaluateRun(undefined, { moves: 30, timeMs: 45000 }).record;
    expect(store.set('best', { normal: record })).toBe(true);
    expect([...backend.map.keys()]).toEqual(['mini-games:jigsaw:best']);
    expect(sanitizeBestScores(store.get<unknown>('best', {}))).toEqual({
      normal: { bestMoves: 30, bestTimeMs: 45000 },
    });
    backend.setItem('mini-games:jigsaw:best', '{oops');
    expect(sanitizeBestScores(store.get<unknown>('best', {}))).toEqual({});
  });

  it('formats elapsed times as m:ss and h:mm:ss', () => {
    expect(formatTime(0)).toBe('0:00');
    expect(formatTime(999)).toBe('0:00');
    expect(formatTime(59000)).toBe('0:59');
    expect(formatTime(61000)).toBe('1:01');
    expect(formatTime(3661000)).toBe('1:01:01');
    expect(formatTime(Number.NaN)).toBe('0:00');
    expect(formatTime(-5000)).toBe('0:00');
  });
});
