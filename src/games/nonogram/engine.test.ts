import { describe, expect, it } from 'vitest';
import {
  NonogramEngine,
  computeLineClues,
  countMistakes,
  countSolutions,
  createPuzzle,
  evaluateBest,
  formatTime,
  isColumnComplete,
  isRowComplete,
  isSolved,
  pickHint,
  rememberLevel,
  recordCompletion,
  sanitizeBestTimes,
  sanitizeProgress,
  sanitizeSettings,
  type CellMark,
  type Puzzle,
  type PuzzleSource,
} from './engine';
import { NONOGRAM_PUZZLES, NONOGRAM_SOURCES, puzzleIndexById } from './puzzles';

function markAll(puzzle: Puzzle): CellMark[] {
  return puzzle.solution.map((filled) => (filled ? 'filled' : 'marked'));
}

function fillSolution(puzzle: Puzzle): CellMark[] {
  return puzzle.solution.map((filled) => (filled ? 'filled' : 'empty'));
}

describe('nonogram clues', () => {
  it('counts runs and represents blank lines as [0]', () => {
    expect(computeLineClues([true, true, false, true, false, false, true])).toEqual([2, 1, 1]);
    expect(computeLineClues([false, false, false])).toEqual([0]);
    expect(computeLineClues([true, true, true])).toEqual([3]);
  });

  it('derives row and column clues from the source art', () => {
    const puzzle = createPuzzle({
      id: 'tiny',
      name: '小图',
      tier: 'starter',
      palette: { X: '#ffffff' },
      rows: ['X.X', '.X.', 'X.X'],
    });
    expect(puzzle.rowClues).toEqual([[1, 1], [1], [1, 1]]);
    expect(puzzle.colClues).toEqual([[1, 1], [1], [1, 1]]);
    expect(puzzle.filledCount).toBe(5);
    expect(puzzle.colors.filter(Boolean)).toHaveLength(5);
  });

  it('rejects malformed definitions', () => {
    const base: PuzzleSource = {
      id: 'bad',
      name: '坏图',
      tier: 'starter',
      palette: { X: '#ffffff' },
      rows: ['X.', '.'],
    };
    expect(() => createPuzzle(base)).toThrow(/宽度不一致/);
    expect(() => createPuzzle({ ...base, rows: ['XZ'], palette: { X: '#fff' } })).toThrow(
      /未定义的颜色/,
    );
    expect(() => createPuzzle({ ...base, rows: ['..'] })).toThrow(/没有填充像素/);
  });

  it('completes a row when its filled runs match the clue', () => {
    const puzzle = NONOGRAM_PUZZLES[0]!;
    const states = fillSolution(puzzle);
    expect(isRowComplete(puzzle, states, 0)).toBe(true);
    const partial = states.slice();
    partial[1] = 'empty';
    expect(isRowComplete(puzzle, partial, 0)).toBe(false);
    const wrong = states.slice();
    wrong[1] = 'marked';
    expect(isRowComplete(puzzle, wrong, 0)).toBe(false); // source row is ".##.." → [2]
  });

  it('marks columns complete with X marks on blanks', () => {
    const puzzle = NONOGRAM_PUZZLES[0]!;
    const states = markAll(puzzle);
    for (let col = 0; col < puzzle.width; col += 1) {
      expect(isColumnComplete(puzzle, states, col)).toBe(true);
    }
  });
});

describe('nonogram puzzle catalogue', () => {
  it('contains ten original puzzles covering the size tiers', () => {
    expect(NONOGRAM_PUZZLES).toHaveLength(10);
    expect(NONOGRAM_SOURCES).toHaveLength(10);
    const sizes = new Set(NONOGRAM_PUZZLES.map((puzzle) => `${puzzle.width}x${puzzle.height}`));
    expect(sizes.has('5x5')).toBe(true);
    expect(sizes.has('10x10')).toBe(true);
    expect(sizes.has('15x15')).toBe(true);
    expect(new Set(NONOGRAM_PUZZLES.map((puzzle) => puzzle.id)).size).toBe(10);
    expect(NONOGRAM_PUZZLES.filter((puzzle) => puzzle.tier === 'starter')).toHaveLength(2);
    expect(NONOGRAM_PUZZLES.filter((puzzle) => puzzle.tier === 'challenge')).toHaveLength(3);
  });

  it.each(NONOGRAM_PUZZLES.map((puzzle) => [puzzle.id, puzzle] as const))(
    'gives %s exactly one solution',
    (_id, puzzle) => {
      expect(countSolutions(puzzle, 2)).toBe(1);
    },
  );

  it('keeps every row rectangular and every pixel coloured', () => {
    for (const puzzle of NONOGRAM_PUZZLES) {
      for (const row of puzzle.rows) expect(row).toHaveLength(puzzle.width);
      expect(puzzle.solution).toHaveLength(puzzle.width * puzzle.height);
      expect(puzzle.colors).toHaveLength(puzzle.solution.length);
      for (let index = 0; index < puzzle.solution.length; index += 1) {
        expect(puzzle.colors[index] === null).toBe(!puzzle.solution[index]);
      }
    }
  });

  it('resolves levels by id with a safe fallback', () => {
    expect(puzzleIndexById(NONOGRAM_PUZZLES[4]!.id)).toBe(4);
    expect(puzzleIndexById('missing')).toBe(0);
    expect(puzzleIndexById(null)).toBe(0);
  });
});

describe('nonogram board state', () => {
  const puzzle = NONOGRAM_PUZZLES[0]!;

  function fillAll(engine: NonogramEngine, now = 1000): void {
    for (let index = 0; index < puzzle.solution.length; index += 1) {
      if (puzzle.solution[index]) engine.apply(index, 'fill', now);
    }
  }

  it('cycles fill → clear and mark → unmark', () => {
    const engine = new NonogramEngine(puzzle);
    const first = engine.apply(0, 'fill', 1000);
    expect(first.kind).toBe('fill');
    expect(engine.states[0]).toBe('filled');
    expect(engine.apply(0, 'fill', 1100).kind).toBe('clear');
    expect(engine.states[0]).toBe('empty');
    expect(engine.apply(0, 'mark', 1200).kind).toBe('mark');
    expect(engine.states[0]).toBe('marked');
    expect(engine.apply(0, 'mark', 1300).kind).toBe('unmark');
    expect(engine.states[0]).toBe('empty');
    expect(engine.apply(0, 'fill', 1400).kind).toBe('fill');
    expect(engine.apply(0, 'mark', 1500).kind).toBe('mark');
    expect(engine.states[0]).toBe('marked');
  });

  it('tracks mistakes and wins only on the true art', () => {
    const engine = new NonogramEngine(puzzle);
    // Pixel 0 is blank in the heart (art starts at column 1).
    const wrong = engine.apply(0, 'fill', 1000);
    expect(wrong.mistake).toBe(true);
    expect(engine.mistakes).toBe(1);
    expect(countMistakes(puzzle, engine.states)).toBe(1);
    expect(engine.filledCount).toBe(1);
    expect(engine.correctFilledCount).toBe(0);
    expect(engine.status).toBe('playing');

    engine.apply(0, 'fill', 1100); // clear it again
    fillAll(engine, 1200);
    expect(engine.status).toBe('won');
    expect(engine.endedAt).toBe(1200);
    expect(engine.correctFilledCount).toBe(puzzle.filledCount);
    expect(isSolved(puzzle, engine.states)).toBe(true);
  });

  it('allows X marks to stay on blanks but ignores wrong fills', () => {
    const engine = new NonogramEngine(puzzle);
    fillAll(engine);
    const solved = engine.status;
    expect(solved).toBe('won');

    const markedEngine = new NonogramEngine(puzzle);
    for (let index = 0; index < puzzle.solution.length; index += 1) {
      markedEngine.apply(index, puzzle.solution[index] ? 'fill' : 'mark', 1000);
    }
    expect(markedEngine.status).toBe('won');
    // A wrong fill on a blank prevents victory.
    const wrongEngine = new NonogramEngine(puzzle);
    fillAll(wrongEngine);
    expect(wrongEngine.status).toBe('won');
    const fresh = new NonogramEngine(puzzle);
    const blank = puzzle.solution.findIndex((filled) => !filled);
    fresh.apply(blank, 'fill', 1000);
    fillAll(fresh, 1100);
    expect(fresh.status).toBe('playing');
    expect(isSolved(puzzle, fresh.states)).toBe(false);
  });

  it('reports newly completed rows and columns once', () => {
    const tiny = createPuzzle({
      id: 'tiny-line',
      name: '单行',
      tier: 'starter',
      palette: { X: '#fff' },
      rows: ['XXX'],
    });
    const engine = new NonogramEngine(tiny);
    const first = engine.apply(0, 'fill', 1000);
    expect(first.completedRows).toEqual([]);
    expect(first.completedCols).toEqual([0]);
    const second = engine.apply(1, 'fill', 1001);
    expect(second.completedRows).toEqual([]);
    const third = engine.apply(2, 'fill', 1002);
    expect(third.completedRows).toEqual([0]);
    expect(third.completedCols).toEqual([2]);
    expect(third.won).toBe(true);
  });

  it('clears completion state when a cell is erased', () => {
    const tiny = createPuzzle({
      id: 'tiny-two-rows',
      name: '两行',
      tier: 'starter',
      palette: { X: '#fff' },
      rows: ['XXX', 'X..'],
    });
    const engine = new NonogramEngine(tiny);
    engine.apply(0, 'fill', 1000);
    engine.apply(1, 'fill', 1001);
    engine.apply(2, 'fill', 1002);
    expect(engine.rowComplete(0)).toBe(true);
    expect(engine.status).toBe('playing');
    engine.apply(2, 'fill', 1003); // clear a completed row
    expect(engine.rowComplete(0)).toBe(false);
    expect(engine.apply(2, 'fill', 1004).kind).toBe('fill');
    expect(engine.rowComplete(0)).toBe(true);
  });

  it('ignores input while paused and freezes the clock', () => {
    const engine = new NonogramEngine(puzzle);
    expect(engine.apply(0, 'fill', 1000).kind).toBe('fill');
    expect(engine.elapsed(3000)).toBe(2000);
    expect(engine.pause(3000)).toBe(true);
    expect(engine.paused).toBe(true);
    expect(engine.apply(0, 'fill', 4000).kind).toBe('ignored');
    expect(engine.elapsed(9000)).toBe(2000);
    expect(engine.resume(9000)).toBe(true);
    expect(engine.elapsed(10_000)).toBe(3000);
  });

  it('resets the board and clock', () => {
    const engine = new NonogramEngine(puzzle);
    engine.apply(1, 'fill', 1000);
    engine.pause(1100);
    engine.reset();
    expect(engine.states.every((state) => state === 'empty')).toBe(true);
    expect(engine.startedAt).toBeNull();
    expect(engine.paused).toBe(false);
    expect(engine.status).toBe('playing');
    expect(engine.elapsed(5000)).toBe(0);
  });
});

describe('nonogram hints', () => {
  const puzzle = NONOGRAM_PUZZLES[0]!;

  it('fills a missing pixel and counts the hint', () => {
    const engine = new NonogramEngine(puzzle);
    const hint = engine.hint(1000, null);
    expect(hint).not.toBeNull();
    expect(hint!.action).toBe('fill');
    expect(puzzle.solution[hint!.index]).toBe(true);
    expect(engine.states[hint!.index]).toBe('filled');
    expect(engine.hintsUsed).toBe(1);
  });

  it('prefers clearing a wrong fill on the selected cell', () => {
    const engine = new NonogramEngine(puzzle);
    const blank = puzzle.solution.findIndex((filled) => !filled);
    engine.apply(blank, 'fill', 1000);
    const hint = engine.hint(1100, blank);
    expect(hint).toEqual(expect.objectContaining({ index: blank, action: 'clear' }));
    expect(engine.states[blank]).toBe('empty');
  });

  it('can clear leftover mistakes and otherwise returns null', () => {
    const engine = new NonogramEngine(puzzle);
    const firstPixel = puzzle.solution.findIndex((filled) => filled);
    const blank = puzzle.solution.findIndex((filled) => !filled);
    engine.apply(firstPixel, 'fill', 1000);
    engine.apply(blank, 'fill', 1100);
    for (let index = 0; index < puzzle.solution.length; index += 1) {
      if (puzzle.solution[index] && index !== firstPixel) engine.apply(index, 'fill', 1200);
    }
    expect(engine.status).toBe('playing');
    const hint = engine.hint(1300, null);
    expect(hint).toEqual(expect.objectContaining({ index: blank, action: 'clear' }));
    expect(engine.status).toBe('won');
    expect(engine.hint(1400, null)).toBeNull();
  });

  it('picks nothing when the board is already correct', () => {
    const states = fillSolution(puzzle);
    expect(pickHint(puzzle, states)).toBeNull();
  });
});

describe('nonogram persistence helpers', () => {
  it('sanitizes settings with defaults', () => {
    expect(sanitizeSettings(null)).toEqual({ mode: 'fill', errorCheck: true });
    expect(sanitizeSettings({ mode: 'mark', errorCheck: false })).toEqual({
      mode: 'mark',
      errorCheck: false,
    });
    expect(sanitizeSettings({ mode: 'bogus', errorCheck: 'yes' })).toEqual({
      mode: 'fill',
      errorCheck: true,
    });
  });

  it('sanitizes best times against known ids', () => {
    const best = sanitizeBestTimes(
      { heart: 65_000, smile: -3, ghost: 12.9, unknown: 100, castle: 'fast' },
      ['heart', 'smile', 'ghost', 'castle'],
    );
    expect(best).toEqual({ heart: 65_000, ghost: 12 });
    expect(sanitizeBestTimes('nope', ['heart'])).toEqual({});
  });

  it('evaluates and stores only faster times', () => {
    const first = evaluateBest({}, 'heart', 61_000);
    expect(first).toEqual(
      expect.objectContaining({ newBest: true, previousMs: null, bestMs: 61_000 }),
    );
    expect(first.best.heart).toBe(61_000);
    const slower = evaluateBest(first.best, 'heart', 90_000);
    expect(slower.newBest).toBe(false);
    expect(slower.bestMs).toBe(61_000);
    const faster = evaluateBest(first.best, 'heart', 42_000);
    expect(faster.newBest).toBe(true);
    expect(faster.best).toEqual({ heart: 42_000 });
  });

  it('sanitizes progress and records completion idempotently', () => {
    const ids = ['heart', 'smile'];
    expect(sanitizeProgress(null, ids)).toEqual({ completed: [], lastLevelId: null });
    const progress = sanitizeProgress(
      { completed: ['heart', 'heart', 'bogus', 3], lastLevelId: 'smile' },
      ids,
    );
    expect(progress).toEqual({ completed: ['heart'], lastLevelId: 'smile' });
    const completed = recordCompletion(progress, 'heart');
    expect(completed).toEqual({ completed: ['heart'], lastLevelId: 'heart' });
    expect(recordCompletion(completed, 'smile')).toEqual({
      completed: ['heart', 'smile'],
      lastLevelId: 'smile',
    });
    expect(rememberLevel(completed, 'smile')).toEqual({
      completed: ['heart'],
      lastLevelId: 'smile',
    });
  });

  it('formats durations', () => {
    expect(formatTime(0)).toBe('00:00');
    expect(formatTime(65_000)).toBe('01:05');
    expect(formatTime(3_600_000)).toBe('60:00');
  });
});
