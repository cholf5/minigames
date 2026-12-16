import { describe, expect, it } from 'vitest';
import { mulberry32 } from '../../test/helpers';
import {
  DIFFICULTIES,
  GenerationAbortedError,
  HashiwokakeroEngine,
  buildBoard,
  countBoardSolutions,
  countSolutions,
  degreesMatch,
  edgeBetween,
  evaluateBest,
  findBoardSolution,
  formatTime,
  generatePuzzle,
  generatePuzzleAsync,
  getDifficulty,
  hasCrossing,
  hasUniqueSolution,
  isConnected,
  isDifficultyId,
  isSolved,
  islandDegrees,
  sanitizeBestTimes,
  sanitizeDifficulty,
  type HashiwokakeroPuzzle,
  type IslandPosition,
} from './engine';

function island(row: number, col: number, value: number): IslandPosition {
  return { row, col, value };
}

function puzzleFrom(
  islands: readonly IslandPosition[],
  solution: number[],
  width = 5,
  height = 5,
): HashiwokakeroPuzzle {
  return {
    difficulty: 'easy',
    width,
    height,
    islands,
    solution,
    unique: true,
  };
}

/** Three islands in a row: [1]—[2]—[1], a uniquely solvable single bridge chain. */
function linePuzzle(): HashiwokakeroPuzzle {
  return puzzleFrom([island(0, 0, 1), island(0, 2, 2), island(0, 4, 1)], [1, 1], 5, 1);
}

/**
 * A crossing pair plus a detour:
 *   E—C
 *   | |
 *   A—B   (A—B crosses C—D)
 *   | |
 *   F—D
 * The stored solution uses A—B and skips C—D.
 */
function crossingPuzzle(): HashiwokakeroPuzzle {
  return puzzleFrom(
    [
      island(2, 0, 3), // A
      island(2, 4, 1), // B
      island(0, 2, 1), // C
      island(4, 2, 1), // D
      island(0, 0, 2), // E
      island(4, 0, 2), // F
    ],
    // edges: 0 A-B, 1 A-F, 2 C-D, 3 F-D, 4 E-C, 5 E-A
    [1, 1, 0, 1, 1, 1],
  );
}

describe('board geometry', () => {
  it('links only orthogonally adjacent islands with a clear line', () => {
    const board = buildBoard(
      [island(0, 0, 1), island(0, 2, 2), island(0, 4, 1), island(2, 0, 1)],
      5,
      5,
    );
    expect(board.edges).toEqual([
      { a: 0, b: 1, orientation: 'h' },
      { a: 0, b: 3, orientation: 'v' },
      { a: 1, b: 2, orientation: 'h' },
    ]);
    expect(edgeBetween(board, 0, 1)).toBe(0);
    expect(edgeBetween(board, 1, 0)).toBe(0);
    expect(edgeBetween(board, 0, 2)).toBeNull();
    expect(edgeBetween(board, 1, 3)).toBeNull();
    expect(board.incident[0]).toEqual([0, 1]);
  });

  it('detects crossing edge pairs', () => {
    const board = buildBoard(
      [island(2, 0, 2), island(2, 4, 2), island(0, 2, 2), island(4, 2, 2)],
      5,
      5,
    );
    expect(board.edges.map((edge) => edge.orientation)).toEqual(['h', 'v']);
    expect(board.crossings).toEqual([[0, 1]]);
    expect(board.crossingsByEdge[0]).toEqual([1]);
    expect(board.crossingsByEdge[1]).toEqual([0]);
  });

  it('rejects malformed islands', () => {
    expect(() => buildBoard([island(0, 0, 1), island(0, 0, 2)], 5, 5)).toThrow(/share a cell/);
    expect(() => buildBoard([island(5, 0, 1)], 5, 5)).toThrow(/outside/);
    expect(() => buildBoard([island(0, 0, 9)], 5, 5)).toThrow(/between 0 and 8/);
    expect(() => buildBoard([island(0, 0, 0)], 5, 5)).not.toThrow();
  });
});

describe('state validation', () => {
  // edges: 0 A-B, 1 A-C, 2 B-D, 3 C-D
  const board = buildBoard(
    [island(0, 0, 1), island(0, 2, 1), island(2, 0, 1), island(2, 2, 1)],
    3,
    3,
  );
  const cycleBoard = buildBoard(
    [island(0, 0, 2), island(0, 2, 2), island(2, 0, 2), island(2, 2, 2)],
    3,
    3,
  );

  it('sums bridge counts into island degrees', () => {
    expect(islandDegrees(board, [1, 1, 0, 1])).toEqual([2, 1, 2, 1]);
  });

  it('requires every island to be connected', () => {
    expect(isConnected(board, [1, 0, 0, 1])).toBe(false);
    expect(isConnected(board, [1, 1, 0, 1])).toBe(true);
    expect(degreesMatch(board, [1, 0, 0, 1])).toBe(true);
    expect(isSolved(board, [1, 0, 0, 1])).toBe(false);
    expect(degreesMatch(cycleBoard, [1, 1, 1, 1])).toBe(true);
    expect(isSolved(cycleBoard, [1, 1, 1, 1])).toBe(true);
  });

  it('flags crossing bridges as unsolved', () => {
    const crossingBoard = buildBoard(
      [island(2, 0, 2), island(2, 4, 2), island(0, 2, 2), island(4, 2, 2)],
      5,
      5,
    );
    const bridges = [2, 2];
    expect(hasCrossing(crossingBoard, bridges)).toBe(true);
    expect(degreesMatch(crossingBoard, bridges)).toBe(true);
    expect(isSolved(crossingBoard, bridges)).toBe(false);
  });

  it('rejects malformed bridge arrays', () => {
    expect(degreesMatch(board, [1])).toBe(false);
    expect(degreesMatch(board, [3, 0, 0, 0])).toBe(false);
  });
});

describe('solver', () => {
  it('counts the unique solution of a bridge chain', () => {
    const puzzle = linePuzzle();
    expect(countSolutions(puzzle, 2)).toBe(1);
    expect(hasUniqueSolution(puzzle)).toBe(true);
    const board = buildBoard(puzzle.islands, puzzle.width, puzzle.height);
    expect(findBoardSolution(board)).toEqual([1, 1]);
  });

  it('returns zero when degrees cannot be met', () => {
    const puzzle = puzzleFrom([island(0, 0, 1), island(0, 2, 1), island(0, 4, 1)], [1, 1], 5, 1);
    expect(countSolutions(puzzle, 2)).toBe(0);
  });

  it('never lets bridges cross when solving', () => {
    const board = buildBoard(
      [island(2, 0, 2), island(2, 4, 2), island(0, 2, 2), island(4, 2, 2)],
      5,
      5,
    );
    expect(countBoardSolutions(board, 1)).toBe(0);
  });
});

describe('generator', () => {
  it('produces solvable, self-consistent puzzles for every difficulty and seed', () => {
    for (const difficulty of DIFFICULTIES) {
      for (let seed = 1; seed <= 10; seed += 1) {
        const puzzle = generatePuzzle(difficulty.id, mulberry32(seed * 7919));
        const def = getDifficulty(difficulty.id);
        const board = buildBoard(puzzle.islands, puzzle.width, puzzle.height);

        expect(puzzle.width).toBe(def.size);
        expect(puzzle.height).toBe(def.size);
        expect(puzzle.islands.length).toBeGreaterThanOrEqual(def.minIslands);
        expect(puzzle.islands.length).toBeLessThanOrEqual(def.maxIslands);
        expect(puzzle.solution).toHaveLength(board.edges.length);
        expect(isSolved(board, puzzle.solution)).toBe(true);
        expect(countSolutions(puzzle, 2)).toBeGreaterThanOrEqual(1);
        if (puzzle.unique) expect(countSolutions(puzzle, 2)).toBe(1);

        for (const item of puzzle.islands) {
          expect(item.value).toBeGreaterThanOrEqual(1);
          expect(item.value).toBeLessThanOrEqual(8);
        }
        for (let first = 0; first < puzzle.islands.length; first += 1) {
          for (let second = first + 1; second < puzzle.islands.length; second += 1) {
            const a = puzzle.islands[first]!;
            const b = puzzle.islands[second]!;
            expect(Math.abs(a.row - b.row) + Math.abs(a.col - b.col)).toBeGreaterThanOrEqual(2);
          }
        }
      }
    }
  });

  it('usually proves uniqueness and never claims a false unique flag', () => {
    let unique = 0;
    const total = 12;
    for (let seed = 1; seed <= total; seed += 1) {
      const puzzle = generatePuzzle('normal', mulberry32(seed * 104729));
      if (puzzle.unique) {
        unique += 1;
        expect(countSolutions(puzzle, 2)).toBe(1);
      }
    }
    expect(unique).toBeGreaterThanOrEqual(total - 2);
  });

  it('rejects an already-aborted async generation', async () => {
    const abort = new AbortController();
    abort.abort();
    await expect(
      generatePuzzleAsync('easy', { signal: abort.signal, rng: mulberry32(3) }),
    ).rejects.toBeInstanceOf(GenerationAbortedError);
  });

  it('generates asynchronously through the yield hook', async () => {
    let yields = 0;
    const puzzle = await generatePuzzleAsync('easy', {
      rng: mulberry32(11),
      sliceMs: 0,
      yieldToMain: async () => {
        yields += 1;
      },
    });
    expect(puzzle.islands.length).toBeGreaterThan(0);
    expect(yields).toBeGreaterThan(0);
  });

  it('validates the difficulty helpers', () => {
    expect(isDifficultyId('hard')).toBe(true);
    expect(isDifficultyId('expert')).toBe(false);
    expect(sanitizeDifficulty('weird')).toBe('normal');
    expect(sanitizeDifficulty('easy')).toBe('easy');
  });
});

describe('game engine: bridges', () => {
  it('cycles a bridge 0 → 1 → 2 → 0 and applies undo', () => {
    const engine = new HashiwokakeroEngine({ puzzle: linePuzzle() });
    expect(engine.selected).toBeNull();
    engine.select(0);
    expect(engine.selected).toBe(0);
    engine.select(9);
    expect(engine.selected).toBe(0);

    const first = engine.toggleBridge(0, 1, 1000);
    expect(first).toMatchObject({ kind: 'changed', edge: 0, value: 1, overDegree: false });
    expect(engine.bridges).toEqual([1, 0]);
    expect(engine.startedAt).toBe(1000);

    const second = engine.toggleBridge(0, 1, 1500);
    expect(second).toMatchObject({ kind: 'changed', value: 2, overDegree: true });
    expect(engine.overDegreeIslands()).toEqual([0]);
    expect(engine.degreeOf(0)).toBe(2);

    const third = engine.toggleBridge(0, 1, 1600);
    expect(third).toMatchObject({ kind: 'changed', value: 0, overDegree: false });
    expect(engine.bridgeCount()).toBe(0);

    expect(engine.undo()).toBe(true);
    expect(engine.bridges).toEqual([2, 0]);
    expect(engine.undo()).toBe(true);
    expect(engine.bridges).toEqual([1, 0]);
    expect(engine.undo()).toBe(true);
    expect(engine.bridges).toEqual([0, 0]);
    expect(engine.canUndo).toBe(false);
  });

  it('rejects islands that have no direct line', () => {
    const engine = new HashiwokakeroEngine({ puzzle: linePuzzle() });
    expect(engine.toggleBridge(0, 2, 1000)).toEqual({ kind: 'error', reason: 'not-adjacent' });
    expect(engine.toggleBridge(1, 1, 1000)).toEqual({ kind: 'error', reason: 'not-adjacent' });
    expect(engine.bridges).toEqual([0, 0]);
  });

  it('rejects a bridge that would cross an existing one', () => {
    const engine = new HashiwokakeroEngine({ puzzle: crossingPuzzle() });
    // Edge 2 (C—D) crosses edge 0 (A—B).
    expect(engine.toggleBridge(0, 1, 1000)).toMatchObject({ kind: 'changed', value: 1 });
    expect(engine.toggleBridge(2, 3, 1100)).toEqual({ kind: 'error', reason: 'crossing' });
    expect(engine.bridges[2]).toBe(0);
    // Removing A—B frees the crossing again.
    engine.toggleBridge(0, 1, 1200);
    engine.toggleBridge(0, 1, 1300);
    expect(engine.toggleBridge(2, 3, 1400)).toMatchObject({ kind: 'changed', value: 1 });
  });

  it('resets every change and the clock', () => {
    const engine = new HashiwokakeroEngine({ puzzle: linePuzzle() });
    engine.select(1);
    engine.toggleBridge(0, 1, 1000);
    engine.hint(1100);
    expect(engine.hintsUsed).toBeGreaterThan(0);
    expect(engine.elapsed(1500)).toBeGreaterThan(0);
    engine.reset();
    expect(engine.bridges).toEqual([0, 0]);
    expect(engine.hinted).toEqual([false, false]);
    expect(engine.selected).toBeNull();
    expect(engine.hintsUsed).toBe(0);
    expect(engine.startedAt).toBeNull();
    expect(engine.elapsed(5000)).toBe(0);
    expect(engine.canUndo).toBe(false);
  });
});

describe('game engine: hints and win', () => {
  it('places the next correct bridge and reports a win', () => {
    const engine = new HashiwokakeroEngine({ puzzle: linePuzzle() });
    const first = engine.hint(1000);
    expect(first).toEqual({ edge: 0, a: 0, b: 1, value: 1, won: false });
    expect(engine.hinted[0]).toBe(true);
    expect(engine.hintsUsed).toBe(1);
    const second = engine.hint(2000);
    expect(second?.won).toBe(true);
    expect(engine.status).toBe('won');
    expect(engine.hintsUsed).toBe(2);
    expect(engine.hint(3000)).toBeNull();
    expect(engine.elapsed(5000)).toBe(1000);
  });

  it('removes a wrong over-built bridge when hinting', () => {
    const engine = new HashiwokakeroEngine({ puzzle: linePuzzle() });
    engine.toggleBridge(0, 1, 1000);
    engine.toggleBridge(0, 1, 1100);
    expect(engine.bridges).toEqual([2, 0]);
    const result = engine.hint(1200);
    expect(result).toMatchObject({ edge: 0, value: 1, won: false });
    expect(engine.bridges).toEqual([1, 0]);
  });

  it('wins only when degrees match and the islands are connected', () => {
    const engine = new HashiwokakeroEngine({ puzzle: linePuzzle() });
    expect(engine.toggleBridge(0, 1, 1000)).toMatchObject({ won: false });
    expect(engine.allDegreesMatch()).toBe(false);
    expect(engine.isConnected()).toBe(false);
    const last = engine.toggleBridge(1, 2, 2000);
    expect(last).toMatchObject({ kind: 'changed', won: true });
    expect(engine.status).toBe('won');
    expect(engine.allDegreesMatch()).toBe(true);
    expect(engine.isConnected()).toBe(true);
    expect(engine.toggleBridge(0, 1, 3000)).toEqual({ kind: 'ignored' });
    expect(engine.undo()).toBe(false);
    expect(engine.hint(4000)).toBeNull();
    expect(engine.elapsed(2000)).toBe(1000);
  });

  it('solves a generated puzzle by applying its solution', () => {
    const puzzle = generatePuzzle('easy', mulberry32(4242));
    const engine = new HashiwokakeroEngine({ puzzle });
    const board = engine.board;
    let won = false;
    for (let edge = 0; edge < board.edges.length; edge += 1) {
      const value = puzzle.solution[edge]!;
      const { a, b } = board.edges[edge]!;
      for (let count = 0; count < value; count += 1) {
        const result = engine.toggleBridge(a, b, 1000 + edge * 10 + count);
        expect(result.kind).toBe('changed');
        if (result.kind === 'changed' && result.won) won = true;
      }
    }
    expect(won).toBe(true);
    expect(engine.status).toBe('won');
    expect(countSolutions(puzzle, 2)).toBe(1);
  });

  it('rejects an invalid stored solution', () => {
    expect(
      () => new HashiwokakeroEngine({ puzzle: puzzleFrom(linePuzzle().islands, [1, 0]) }),
    ).toThrow(/not a valid bridge assignment/);
    expect(
      () => new HashiwokakeroEngine({ puzzle: puzzleFrom(linePuzzle().islands, [1]) }),
    ).toThrow(/does not match/);
  });
});

describe('game engine: pause and clock', () => {
  it('freezes the clock and ignores input while paused', () => {
    const engine = new HashiwokakeroEngine({ puzzle: linePuzzle() });
    engine.toggleBridge(0, 1, 1000);
    expect(engine.pause(2000)).toBe(true);
    expect(engine.paused).toBe(true);
    expect(engine.elapsed(9000)).toBe(1000);
    expect(engine.toggleBridge(0, 1, 3000)).toEqual({ kind: 'ignored' });
    expect(engine.hint(3000)).toBeNull();
    expect(engine.undo()).toBe(false);
    expect(engine.resume(9000)).toBe(true);
    expect(engine.elapsed(11000)).toBe(3000);
    expect(engine.resume(12000)).toBe(false);
  });

  it('cannot pause a finished game', () => {
    const engine = new HashiwokakeroEngine({ puzzle: linePuzzle() });
    engine.toggleBridge(0, 1, 1000);
    engine.toggleBridge(1, 2, 2000);
    expect(engine.status).toBe('won');
    expect(engine.pause(3000)).toBe(false);
  });
});

describe('best-time helpers', () => {
  it('sanitizes stored best times', () => {
    expect(sanitizeBestTimes(null)).toEqual({});
    expect(sanitizeBestTimes('nope')).toEqual({});
    expect(
      sanitizeBestTimes({ easy: 2400.9, normal: -5, hard: 'fast', other: 999, expert: 10 }),
    ).toEqual({ easy: 2400 });
    expect(sanitizeBestTimes({ easy: Number.POSITIVE_INFINITY })).toEqual({});
  });

  it('evaluates a new record and keeps the old one otherwise', () => {
    const first = evaluateBest({}, 'easy', 12_345);
    expect(first).toEqual({
      best: { easy: 12345 },
      newBest: true,
      previousMs: null,
      bestMs: 12345,
    });
    const faster = evaluateBest(first.best, 'easy', 9000);
    expect(faster.newBest).toBe(true);
    expect(faster.best.easy).toBe(9000);
    const slower = evaluateBest(faster.best, 'easy', 20000);
    expect(slower.newBest).toBe(false);
    expect(slower.bestMs).toBe(9000);
    expect(slower.best).toEqual({ easy: 9000 });
  });

  it('formats elapsed time as mm:ss', () => {
    expect(formatTime(0)).toBe('00:00');
    expect(formatTime(61_000)).toBe('01:01');
    expect(formatTime(-10)).toBe('00:00');
  });
});
