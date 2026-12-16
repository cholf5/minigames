import { describe, expect, it } from 'vitest';
import { Storage } from '../../core/Storage';
import { MemoryStorage, mulberry32 } from '../../test/helpers';
import {
  BLANK,
  DEFAULT_DIFFICULTY,
  DIFFICULTIES,
  SlidingPuzzleEngine,
  countInversions,
  createSolvedBoard,
  evaluateRun,
  formatTime,
  getDifficulty,
  isDifficultyId,
  isSolvable,
  isSolved,
  isValidBoard,
  sanitizeBestScores,
  shuffleBoard,
  type DifficultyId,
} from './engine';

function seeded(seed = 42): () => number {
  return mulberry32(seed);
}

describe('sliding-puzzle configuration', () => {
  it('defines 3×3 / 4×4 / 5×5 difficulties in order', () => {
    expect(DIFFICULTIES.map((item) => item.id)).toEqual(['easy', 'normal', 'hard']);
    expect(DIFFICULTIES.map((item) => item.size)).toEqual([3, 4, 5]);
    expect(DIFFICULTIES.map((item) => item.label)).toEqual(['简单', '普通', '困难']);
    expect(DEFAULT_DIFFICULTY).toBe('normal');
  });

  it('validates difficulty ids', () => {
    expect(isDifficultyId('easy')).toBe(true);
    expect(isDifficultyId('hard')).toBe(true);
    expect(isDifficultyId('extreme')).toBe(false);
    expect(isDifficultyId(null)).toBe(false);
    expect(isDifficultyId(3)).toBe(false);
    expect(getDifficulty('hard').size).toBe(5);
    expect(() => getDifficulty('extreme' as DifficultyId)).toThrow(/Unknown difficulty/);
  });
});

describe('sliding-puzzle boards', () => {
  it('creates a solved board with the blank at the end', () => {
    for (const size of [3, 4, 5]) {
      const board = createSolvedBoard(size);
      expect(board).toHaveLength(size * size);
      expect(board[board.length - 1]).toBe(BLANK);
      expect(isSolved(board)).toBe(true);
      expect(isValidBoard(board, size)).toBe(true);
    }
    expect(createSolvedBoard(3)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 0]);
  });

  it('rejects invalid sizes', () => {
    expect(() => createSolvedBoard(1)).toThrow();
    expect(() => createSolvedBoard(2.5)).toThrow();
  });

  it('recognizes only the exact solved board', () => {
    expect(isSolved([1, 2, 3, 4, 5, 6, 7, 8, 0])).toBe(true);
    expect(isSolved([1, 2, 3, 4, 5, 6, 7, 0, 8])).toBe(false);
    expect(isSolved([1, 2, 3, 4, 5, 6, 8, 7, 0])).toBe(false);
    expect(isSolved([])).toBe(false);
  });

  it('validates board contents', () => {
    expect(isValidBoard([1, 2, 3, 4, 5, 6, 7, 8, 0], 3)).toBe(true);
    expect(isValidBoard([1, 2, 3, 4, 5, 6, 7, 8], 3)).toBe(false);
    expect(isValidBoard([1, 2, 3, 4, 5, 6, 7, 8, 9], 3)).toBe(false);
    expect(isValidBoard([1, 1, 3, 4, 5, 6, 7, 8, 0], 3)).toBe(false);
    expect(isValidBoard([1, 2, 3, 4, 5, 6, 7, 8, 0], 4)).toBe(false);
    expect(isValidBoard([1, 2, 3, 4, 5, 6, 7, 8, 0], 1)).toBe(false);
  });

  it('counts inversions while ignoring the blank', () => {
    expect(countInversions([1, 2, 3, 4, 5, 6, 7, 8, 0])).toBe(0);
    expect(countInversions([2, 1, 3, 4, 5, 6, 7, 8, 0])).toBe(1);
    expect(countInversions([3, 2, 1, 4, 5, 6, 7, 8, 0])).toBe(3);
    expect(countInversions([0, 8, 7, 6, 5, 4, 3, 2, 1])).toBe(28);
  });

  it('accepts the solved board and rejects a single transposition on every size', () => {
    for (const { size } of DIFFICULTIES) {
      const solved = createSolvedBoard(size);
      expect(isSolvable(solved, size)).toBe(true);
      // 交换两个滑块翻转奇偶性：空格在右下角时必然不可解。
      const swapped = [...solved];
      const first = swapped[0]!;
      swapped[0] = swapped[1]!;
      swapped[1] = first;
      expect(isSolvable(swapped, size)).toBe(false);
    }
  });

  it('rejects malformed boards in isSolvable', () => {
    expect(isSolvable([1, 2, 3], 3)).toBe(false);
    expect(isSolvable([1, 2, 3, 4, 5, 6, 7, 8, 0], 4)).toBe(false);
  });

  it('accounts for the blank row on even-width boards', () => {
    // blank moved up one row from the solved position: still solvable.
    expect(isSolvable([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 0, 15], 4)).toBe(true);
    // one transposition on top of that is not.
    expect(isSolvable([2, 1, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 0, 15], 4)).toBe(false);
    // odd widths ignore the blank row entirely.
    expect(isSolvable([1, 2, 3, 4, 5, 6, 7, 0, 8], 3)).toBe(true);
    expect(isSolvable([2, 1, 3, 4, 5, 6, 7, 0, 8], 3)).toBe(false);
  });
});

describe('sliding-puzzle shuffle', () => {
  it('always returns a solvable, non-solved, complete board', () => {
    for (const { size, id } of DIFFICULTIES) {
      for (let seed = 1; seed <= 60; seed += 1) {
        const board = shuffleBoard(size, seeded(seed));
        expect(board).toHaveLength(size * size);
        expect(isValidBoard(board, size)).toBe(true);
        expect(board[board.length - 1]).toBe(BLANK);
        expect(isSolvable(board, size)).toBe(true);
        expect(isSolved(board)).toBe(false);
        expect(id).toBeTruthy();
      }
    }
  });

  it('produces varied boards from different seeds', () => {
    const unique = new Set<string>();
    for (let seed = 1; seed <= 80; seed += 1) {
      unique.add(shuffleBoard(4, seeded(seed)).join(','));
    }
    expect(unique.size).toBeGreaterThan(40);
  });

  it('repairs a shuffle that lands on the solved board', () => {
    // rng ≈ 1 makes Fisher–Yates pick every element's own index: the solved board.
    const board = shuffleBoard(3, () => 0.9999999);
    expect(isSolved(board)).toBe(false);
    expect(isSolvable(board, 3)).toBe(true);
    expect(isValidBoard(board, 3)).toBe(true);
  });

  it('repairs a shuffle with the wrong parity', () => {
    for (let seed = 1; seed <= 200; seed += 1) {
      const board = shuffleBoard(5, seeded(seed));
      expect(isSolvable(board, 5)).toBe(true);
    }
    // rng = 0 constantly swaps with index 0; whatever it yields must still be repaired.
    const board = shuffleBoard(4, () => 0);
    expect(isSolvable(board, 4)).toBe(true);
    expect(isSolved(board)).toBe(false);
  });
});

describe('sliding-puzzle engine moves', () => {
  it('only accepts tiles orthogonally adjacent to the blank', () => {
    const engine = new SlidingPuzzleEngine({
      difficulty: 'easy',
      initialTiles: createSolvedBoard(3),
    });
    expect(engine.blankIndex).toBe(8);
    expect(engine.canMove(7)).toBe(true);
    expect(engine.canMove(5)).toBe(true);
    expect(engine.canMove(6)).toBe(false);
    expect(engine.canMove(0)).toBe(false);
    expect(engine.canMove(8)).toBe(false);
    expect(engine.canMove(-1)).toBe(false);
    expect(engine.canMove(9)).toBe(false);
    expect(engine.canMove(1.5)).toBe(false);
  });

  it('swaps a clicked tile with the blank and counts the move', () => {
    const engine = new SlidingPuzzleEngine({
      difficulty: 'easy',
      initialTiles: createSolvedBoard(3),
    });
    const outcome = engine.move(7, 1000);
    expect(outcome).toMatchObject({
      kind: 'moved',
      from: 7,
      to: 8,
      value: 8,
      moves: 1,
      correct: false,
      won: false,
      elapsedMs: 0,
    });
    expect(engine.tiles).toEqual([1, 2, 3, 4, 5, 6, 7, 0, 8]);
    expect(engine.blankIndex).toBe(7);
    expect(engine.moves).toBe(1);
  });

  it('ignores invalid, blocked, paused and finished input', () => {
    const engine = new SlidingPuzzleEngine({
      difficulty: 'easy',
      initialTiles: createSolvedBoard(3),
    });
    expect(engine.move(6, 10)).toEqual({ kind: 'noop', reason: 'blocked' });
    expect(engine.move(8, 10)).toEqual({ kind: 'noop', reason: 'blocked' });
    expect(engine.move(-1, 10)).toEqual({ kind: 'noop', reason: 'invalid' });
    expect(engine.move(9, 10)).toEqual({ kind: 'noop', reason: 'invalid' });
    expect(engine.move(1.2, 10)).toEqual({ kind: 'noop', reason: 'invalid' });
    expect(engine.moves).toBe(0);

    engine.pause(20);
    expect(engine.move(7, 30)).toEqual({ kind: 'noop', reason: 'paused' });
    engine.resume(30);
    engine.move(7, 40);

    const won = new SlidingPuzzleEngine({
      difficulty: 'easy',
      initialTiles: [1, 2, 3, 4, 5, 6, 7, 0, 8],
    });
    const outcome = won.move(8, 100);
    expect(outcome.kind).toBe('moved');
    expect(won.status).toBe('won');
    expect(won.move(7, 200)).toEqual({ kind: 'noop', reason: 'won' });
  });

  it('reports whether the tile landed on its target slot', () => {
    const engine = new SlidingPuzzleEngine({
      difficulty: 'easy',
      initialTiles: [1, 2, 3, 0, 4, 5, 6, 7, 8],
    });
    const outcome = engine.move(4, 10);
    expect(outcome).toMatchObject({ kind: 'moved', value: 4, correct: true });
    expect(engine.tiles).toEqual([1, 2, 3, 4, 0, 5, 6, 7, 8]);
    expect(engine.correctCount).toBe(4);

    const away = engine.move(3, 20);
    expect(away).toMatchObject({ kind: 'moved', value: 4, correct: false });
    expect(engine.tiles).toEqual([1, 2, 3, 0, 4, 5, 6, 7, 8]);
    expect(engine.isCorrect(3)).toBe(false);
    expect(engine.isCorrect(4)).toBe(false);
    expect(engine.correctCount).toBe(3);
  });

  it('maps arrow directions to the tile that slides in that direction', () => {
    const engine = new SlidingPuzzleEngine({
      difficulty: 'easy',
      initialTiles: createSolvedBoard(3),
    });
    // blank at bottom-right: the tile to its left slides right, the tile above slides down.
    expect(engine.moveByDirection('left', 10)).toEqual({ kind: 'noop', reason: 'blocked' });
    expect(engine.moveByDirection('up', 10)).toEqual({ kind: 'noop', reason: 'blocked' });
    expect(engine.moveByDirection('right', 20)).toMatchObject({
      kind: 'moved',
      from: 7,
      to: 8,
      value: 8,
    });
    expect(engine.tiles).toEqual([1, 2, 3, 4, 5, 6, 7, 0, 8]);

    // blank at bottom-middle: the tile above slides down into it.
    expect(engine.moveByDirection('down', 30)).toMatchObject({
      kind: 'moved',
      from: 4,
      to: 7,
      value: 5,
    });
    expect(engine.tiles).toEqual([1, 2, 3, 4, 0, 6, 7, 5, 8]);

    // blank in the middle: the tile below slides up again.
    expect(engine.moveByDirection('up', 40)).toMatchObject({ kind: 'moved', from: 7, value: 5 });

    const edges = new SlidingPuzzleEngine({
      difficulty: 'easy',
      initialTiles: createSolvedBoard(3),
    });
    edges.move(7, 10); // blank moves to the bottom-middle
    // blank on the bottom row: no tile below it can slide up.
    expect(edges.moveByDirection('up', 20)).toEqual({ kind: 'noop', reason: 'blocked' });
    // the tile to the right slides left and completes the puzzle.
    expect(edges.moveByDirection('left', 30)).toMatchObject({ kind: 'moved', from: 8, value: 8 });
    expect(edges.status).toBe('won');
    expect(edges.moveByDirection('left', 40)).toEqual({ kind: 'noop', reason: 'won' });
  });

  it('starts the clock on the first move', () => {
    const engine = new SlidingPuzzleEngine({
      difficulty: 'easy',
      initialTiles: createSolvedBoard(3),
    });
    expect(engine.startedAt).toBeNull();
    expect(engine.elapsed(5000)).toBe(0);
    engine.move(7, 1000);
    expect(engine.startedAt).toBe(1000);
    expect(engine.elapsed(3000)).toBe(2000);
  });

  it('freezes the clock while paused and stops it on a win', () => {
    const engine = new SlidingPuzzleEngine({
      difficulty: 'easy',
      initialTiles: createSolvedBoard(3),
    });
    engine.move(7, 1000);
    expect(engine.pause(3000)).toBe(true);
    expect(engine.pause(3100)).toBe(false);
    expect(engine.paused).toBe(true);
    expect(engine.elapsed(10000)).toBe(2000);
    expect(engine.resume(10000)).toBe(true);
    expect(engine.resume(10100)).toBe(false);
    expect(engine.elapsed(12000)).toBe(4000);

    const won = new SlidingPuzzleEngine({
      difficulty: 'easy',
      initialTiles: [1, 2, 3, 4, 5, 6, 7, 0, 8],
    });
    won.move(8, 1000);
    expect(won.endedAt).toBe(1000);
    expect(won.elapsed(9000)).toBe(0);
    expect(won.pause(9500)).toBe(false);
  });

  it('resets, switches difficulty and rejects unsolvable seed boards', () => {
    const engine = new SlidingPuzzleEngine({ difficulty: 'easy', rng: seeded(7) });
    const firstRound = engine.round;
    const firstBoard = engine.tiles.join(',');
    expect(isSolvable(engine.tiles, engine.size)).toBe(true);

    const movable = engine.tiles.findIndex((_, index) => engine.canMove(index));
    expect(movable).toBeGreaterThanOrEqual(0);
    engine.move(movable, 1000);
    expect(engine.moves).toBe(1);
    engine.pause(2000);

    engine.reset();
    expect(engine.round).toBe(firstRound + 1);
    expect(engine.moves).toBe(0);
    expect(engine.status).toBe('playing');
    expect(engine.startedAt).toBeNull();
    expect(engine.paused).toBe(false);
    expect(isSolvable(engine.tiles, engine.size)).toBe(true);
    expect(engine.tiles.join(',')).not.toBe(firstBoard);

    engine.setDifficulty('hard');
    expect(engine.size).toBe(5);
    expect(engine.tiles).toHaveLength(25);
    expect(isSolvable(engine.tiles, 5)).toBe(true);

    expect(
      () =>
        new SlidingPuzzleEngine({
          difficulty: 'easy',
          initialTiles: [2, 1, 3, 4, 5, 6, 7, 8, 0],
        }),
    ).toThrow(/not solvable/);
    expect(
      () =>
        new SlidingPuzzleEngine({
          difficulty: 'easy',
          initialTiles: [1, 2, 3],
        }),
    ).toThrow(/not a valid board/);
  });
});

describe('sliding-puzzle records', () => {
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
    const store = scoped.game('sliding-puzzle');
    const record = evaluateRun(undefined, { moves: 30, timeMs: 45000 }).record;
    expect(store.set('best', { normal: record })).toBe(true);
    expect([...backend.map.keys()]).toEqual(['mini-games:sliding-puzzle:best']);
    expect(sanitizeBestScores(store.get<unknown>('best', {}))).toEqual({
      normal: { bestMoves: 30, bestTimeMs: 45000 },
    });
    backend.setItem('mini-games:sliding-puzzle:best', '{oops');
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
