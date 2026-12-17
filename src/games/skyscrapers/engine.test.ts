import { describe, expect, it } from 'vitest';
import {
  CLUE_SIDES,
  DEFAULT_DIFFICULTY,
  DIFFICULTIES,
  DIFFICULTY_IDS,
  SkyscrapersEngine,
  clueLineCells,
  cluesForSolution,
  cluesMatch,
  columnOf,
  countSolutions,
  createRng,
  emptyCursor,
  evaluateBest,
  findConflicts,
  findSolution,
  formatTime,
  generatePuzzle,
  getDifficulty,
  hasUniqueSolution,
  isDifficultyId,
  isLatinComplete,
  isSolved,
  normalizeSeed,
  randomLatinSquare,
  rowOf,
  sanitizeBestTimes,
  sanitizeCursor,
  sanitizeDifficulty,
  sanitizeProgress,
  sanitizeSettings,
  solvePuzzle,
  validatePuzzle,
  visibleCount,
  type CluePuzzle,
  type Clues,
  type DifficultyId,
  type Puzzle,
  type SavedProgress,
} from './engine';
import { PUZZLES } from './puzzles';

/** Cyclic 4×4 Latin square: every row/column holds 1..4. */
const LATIN_A = [1, 2, 3, 4, 2, 3, 4, 1, 3, 4, 1, 2, 4, 1, 2, 3];
/** Another 4×4 Latin square whose first row starts with 4 (differs from LATIN_A's clues). */
const LATIN_B = [4, 1, 2, 3, 1, 2, 3, 4, 2, 3, 4, 1, 3, 4, 1, 2];

function emptyClues(size = 4): Clues {
  return {
    top: new Array<number>(size).fill(0),
    bottom: new Array<number>(size).fill(0),
    left: new Array<number>(size).fill(0),
    right: new Array<number>(size).fill(0),
  };
}

function puzzleFor(solution: number[], difficulty: DifficultyId = 'easy', id = 'test'): Puzzle {
  const size = getDifficulty(difficulty).size;
  return { id, difficulty, size, clues: cluesForSolution(solution, size), solution };
}

function clueCount(clues: Clues): number {
  let count = 0;
  for (const side of CLUE_SIDES) {
    for (const clue of clues[side]) if (clue > 0) count += 1;
  }
  return count;
}

function fillSolution(engine: SkyscrapersEngine, puzzle: Puzzle, now = 1000) {
  let last: ReturnType<SkyscrapersEngine['input']> = { kind: 'ignored' };
  for (let cell = 0; cell < puzzle.size * puzzle.size; cell += 1) {
    engine.select(cell);
    last = engine.input(puzzle.solution[cell]!, now + cell);
  }
  return last;
}

describe('visibleCount', () => {
  it('counts strictly taller buildings from the front', () => {
    expect(visibleCount([1, 2, 3, 4])).toBe(4);
    expect(visibleCount([4, 3, 2, 1])).toBe(1);
    expect(visibleCount([2, 1, 4, 3])).toBe(2);
    expect(visibleCount([3, 1, 2])).toBe(1);
    expect(visibleCount([1, 3, 2, 4])).toBe(3);
  });

  it('counts from the opposite edge when fromEnd is true', () => {
    expect(visibleCount([1, 2, 3, 4], true)).toBe(1);
    expect(visibleCount([4, 3, 2, 1], true)).toBe(4);
    expect(visibleCount([2, 1, 4, 3], true)).toBe(2);
    expect(visibleCount([3, 1, 2], true)).toBe(2);
  });

  it('skips empty (zero) cells and handles empty input', () => {
    expect(visibleCount([0, 2, 0, 4])).toBe(2);
    expect(visibleCount([0, 2, 0, 4], true)).toBe(1);
    expect(visibleCount([0, 0, 0, 0])).toBe(0);
    expect(visibleCount([])).toBe(0);
  });

  it('accepts typed arrays', () => {
    expect(visibleCount(Uint8Array.from([1, 3, 2, 4]))).toBe(3);
  });
});

describe('grid helpers and cluesForSolution', () => {
  it('extracts rows and columns row-major', () => {
    expect(rowOf(LATIN_A, 4, 0)).toEqual([1, 2, 3, 4]);
    expect(rowOf(LATIN_A, 4, 2)).toEqual([3, 4, 1, 2]);
    expect(columnOf(LATIN_A, 4, 1)).toEqual([2, 3, 4, 1]);
    expect(columnOf(LATIN_A, 4, 3)).toEqual([4, 1, 2, 3]);
  });

  it('lists clue line cells in viewing order', () => {
    expect(clueLineCells('left', 1, 4)).toEqual([4, 5, 6, 7]);
    expect(clueLineCells('right', 1, 4)).toEqual([7, 6, 5, 4]);
    expect(clueLineCells('top', 2, 4)).toEqual([2, 6, 10, 14]);
    expect(clueLineCells('bottom', 2, 4)).toEqual([14, 10, 6, 2]);
    for (const side of CLUE_SIDES) {
      for (let index = 0; index < 4; index += 1) {
        const cells = clueLineCells(side, index, 4);
        expect(cells).toHaveLength(4);
        expect(new Set(cells).size).toBe(4);
        const line = cells.map((cell) => LATIN_A[cell]!);
        const clues = cluesForSolution(LATIN_A, 4);
        expect(visibleCount(line)).toBe(clues[side][index]);
      }
    }
  });

  it('computes every edge clue for a Latin square', () => {
    expect(cluesForSolution(LATIN_A, 4)).toEqual({
      top: [4, 3, 2, 1],
      bottom: [1, 2, 2, 2],
      left: [4, 3, 2, 1],
      right: [1, 2, 2, 2],
    });
    expect(cluesForSolution(LATIN_B, 4)).toEqual({
      top: [1, 4, 3, 2],
      bottom: [2, 1, 2, 2],
      left: [1, 4, 3, 2],
      right: [2, 1, 2, 2],
    });
  });
});

describe('Latin square & solved checks', () => {
  it('recognises complete Latin squares', () => {
    expect(isLatinComplete(LATIN_A, 4)).toBe(true);
    expect(isLatinComplete(LATIN_B, 4)).toBe(true);

    const duplicateRow = LATIN_A.slice();
    duplicateRow[0] = 2;
    expect(isLatinComplete(duplicateRow, 4)).toBe(false);

    // Swapping the first two cells keeps every row a permutation but breaks column 0/1.
    const duplicateColumn = LATIN_A.slice();
    duplicateColumn[0] = 2;
    duplicateColumn[1] = 1;
    expect(isLatinComplete(duplicateColumn, 4)).toBe(false);

    const outOfRange = LATIN_A.slice();
    outOfRange[0] = 5;
    expect(isLatinComplete(outOfRange, 4)).toBe(false);

    const withEmpty = LATIN_A.slice();
    withEmpty[0] = 0;
    expect(isLatinComplete(withEmpty, 4)).toBe(false);
    expect(isLatinComplete(LATIN_A, 4.5)).toBe(false);
    expect(isLatinComplete([1, 2, 3], 4)).toBe(false);
  });

  it('marks duplicate values in rows and columns, ignoring empty cells', () => {
    const values = new Array<number>(16).fill(0);
    expect(findConflicts(values, 4).some(Boolean)).toBe(false);

    values[0] = 1;
    values[1] = 1; // same row
    values[4] = 1; // same column as cell 0
    values[5] = 2;
    values[6] = 2; // same row as cell 5
    const conflicts = findConflicts(values, 4);
    expect(conflicts[0]).toBe(true);
    expect(conflicts[1]).toBe(true);
    expect(conflicts[4]).toBe(true);
    expect(conflicts[5]).toBe(true);
    expect(conflicts[6]).toBe(true);
    expect(conflicts[2]).toBe(false);
    expect(conflicts[3]).toBe(false);
    expect(conflicts[7]).toBe(false);

    const zeros = new Array<number>(16).fill(0);
    expect(findConflicts(zeros, 4).some(Boolean)).toBe(false);
    expect(findConflicts([1, 1], 4).some(Boolean)).toBe(false);
  });

  it('checks clues against visible counts', () => {
    const cluesA = cluesForSolution(LATIN_A, 4);
    expect(cluesMatch(cluesA, LATIN_A, 4)).toBe(true);
    expect(cluesMatch(cluesA, LATIN_B, 4)).toBe(false);
    expect(cluesMatch(emptyClues(4), LATIN_B, 4)).toBe(true);
    expect(cluesMatch({ ...cluesA, left: [4, 3, 2] }, LATIN_A, 4)).toBe(false);
  });

  it('isSolved requires a complete Latin square that satisfies every clue', () => {
    const puzzleA = puzzleFor(LATIN_A);
    expect(isSolved(puzzleA, LATIN_A)).toBe(true);
    expect(isSolved(puzzleA, LATIN_B)).toBe(false);
    expect(isSolved(puzzleA, new Array<number>(16).fill(0))).toBe(false);
    expect(isSolved(puzzleA, LATIN_A.slice(0, 15))).toBe(false);

    const partial = LATIN_A.slice();
    partial[15] = 0;
    expect(isSolved(puzzleA, partial)).toBe(false);

    const wrongCluePuzzle: CluePuzzle = {
      size: 4,
      clues: { ...emptyClues(4), left: [4, 0, 0, 0] },
    };
    expect(isSolved(wrongCluePuzzle, LATIN_A)).toBe(true);
    expect(isSolved(wrongCluePuzzle, LATIN_B)).toBe(false);
    expect(isLatinComplete(LATIN_B, 4)).toBe(true);
  });
});

describe('validatePuzzle', () => {
  it('accepts a consistent, solvable puzzle', () => {
    expect(validatePuzzle(puzzleFor(LATIN_A))).toEqual([]);
    for (const difficulty of DIFFICULTY_IDS) {
      for (const puzzle of PUZZLES[difficulty]) {
        expect(validatePuzzle(puzzle)).toEqual([]);
      }
    }
  });

  it('rejects malformed puzzles', () => {
    expect(validatePuzzle(null as unknown as Puzzle).length).toBeGreaterThan(0);
    const base = puzzleFor(LATIN_A);
    expect(validatePuzzle({ ...base, id: '  ' }).length).toBeGreaterThan(0);
    expect(
      validatePuzzle({ ...base, difficulty: 'insane' as DifficultyId }).length,
    ).toBeGreaterThan(0);
    expect(validatePuzzle({ ...base, size: 7 }).length).toBeGreaterThan(0);
    expect(validatePuzzle({ ...base, size: 1 }).length).toBeGreaterThan(0);
    expect(validatePuzzle({ ...base, size: 5 }).length).toBeGreaterThan(0);
    expect(validatePuzzle({ ...base, solution: [1, 2, 3, 4] }).length).toBeGreaterThan(0);

    const badSolution = [1, 2, 3, 4, 1, 2, 3, 4, 3, 4, 1, 2, 4, 1, 2, 3];
    expect(validatePuzzle({ ...base, solution: badSolution }).length).toBeGreaterThan(0);
    const outOfRangeSolution = LATIN_A.slice();
    outOfRangeSolution[0] = 9;
    expect(validatePuzzle({ ...base, solution: outOfRangeSolution }).length).toBeGreaterThan(0);

    expect(
      validatePuzzle({ ...base, clues: { ...base.clues, left: [4, 3, 2] } }).length,
    ).toBeGreaterThan(0);
    expect(
      validatePuzzle({ ...base, clues: { ...base.clues, left: [9, 3, 2, 1] } }).length,
    ).toBeGreaterThan(0);
    expect(
      validatePuzzle({ ...base, clues: { ...base.clues, left: [1, 3, 2, 1] } }).length,
    ).toBeGreaterThan(0);
    expect(
      validatePuzzle({ ...base, clues: { ...base.clues, right: [1, 2, 2, 3] } }).length,
    ).toBeGreaterThan(0);
  });
});

describe('solvePuzzle', () => {
  it('counts all 576 Latin squares of order 4 when no clues are given', () => {
    const result = solvePuzzle({ size: 4, clues: emptyClues(4) }, 1000);
    expect(result.count).toBe(576);
    expect(result.solution).not.toBeNull();
    expect(isLatinComplete(result.solution!, 4)).toBe(true);
    expect(result.nodes).toBeGreaterThan(0);
  });

  it('finds the unique solution of a fully clued square', () => {
    const puzzle = puzzleFor(LATIN_A);
    const result = solvePuzzle(puzzle, 2);
    expect(result.count).toBe(1);
    expect(result.solution).toEqual(LATIN_A);
    expect(hasUniqueSolution(puzzle)).toBe(true);
    expect(countSolutions(puzzle, 5)).toBe(1);
    expect(findSolution(puzzle)).toEqual(LATIN_A);
    expect(solvePuzzle(puzzle, 1).count).toBe(1);
  });

  it('detects ambiguous puzzles and caps at the requested limit', () => {
    const open: CluePuzzle = { size: 4, clues: emptyClues(4) };
    expect(hasUniqueSolution(open)).toBe(false);
    expect(solvePuzzle(open, 2).count).toBe(2);
    expect(solvePuzzle(open, 3).count).toBe(3);
    expect(countSolutions(open, 7)).toBe(7);

    const loose: CluePuzzle = {
      size: 4,
      clues: { ...emptyClues(4), left: [1, 0, 0, 0] },
    };
    const result = solvePuzzle(loose, 2);
    expect(result.count).toBe(2);
    expect(hasUniqueSolution(loose)).toBe(false);
    const first = findSolution(loose);
    expect(first).not.toBeNull();
    expect(isSolved(loose, first!)).toBe(true);
    expect(isLatinComplete(first!, 4)).toBe(true);
  });

  it('handles unsolvable and malformed puzzles', () => {
    const contradictory: CluePuzzle = {
      size: 4,
      clues: { ...emptyClues(4), left: [4, 0, 0, 0], right: [4, 0, 0, 0] },
    };
    const result = solvePuzzle(contradictory, 2);
    expect(result.count).toBe(0);
    expect(result.solution).toBeNull();
    expect(hasUniqueSolution(contradictory)).toBe(false);
    expect(findSolution(contradictory)).toBeNull();

    expect(solvePuzzle({ size: 4, clues: { ...emptyClues(4), left: [5, 0, 0, 0] } }).count).toBe(0);
    expect(solvePuzzle({ size: 4, clues: { ...emptyClues(4), left: [-1, 0, 0, 0] } }).count).toBe(
      0,
    );
    expect(solvePuzzle({ size: 99, clues: emptyClues(4) }).count).toBe(0);
    expect(solvePuzzle({ size: 4 } as unknown as CluePuzzle).count).toBe(0);
    expect(solvePuzzle({ size: 4, clues: { ...emptyClues(4), top: [0, 0, 0] } }).count).toBe(0);
    expect(
      solvePuzzle({
        size: 4,
        clues: { ...emptyClues(4), top: [1.5, 0, 0, 0] },
      }).count,
    ).toBe(0);
    expect(solvePuzzle(null as unknown as CluePuzzle).count).toBe(0);
  });

  it('solves every built-in puzzle with a unique solution', () => {
    for (const difficulty of DIFFICULTY_IDS) {
      for (const puzzle of PUZZLES[difficulty]) {
        const result = solvePuzzle(puzzle, 2);
        expect(result.count).toBe(1);
        expect(result.solution).toEqual(puzzle.solution);
        expect(hasUniqueSolution(puzzle)).toBe(true);
      }
    }
  });
});

describe('seeded generator', () => {
  it('createRng is deterministic and normalises seeds', () => {
    const first = createRng(123);
    const second = createRng(123);
    const other = createRng(124);
    const seqA = Array.from({ length: 6 }, () => first());
    const seqB = Array.from({ length: 6 }, () => second());
    const seqC = Array.from({ length: 6 }, () => other());
    expect(seqA).toEqual(seqB);
    expect(seqA).not.toEqual(seqC);
    for (const value of seqA) {
      expect(value).toBeGreaterThanOrEqual(0);
      expect(value).toBeLessThan(1);
    }
    expect(normalizeSeed(Number.NaN)).toBe(0x9e3779b9);
    expect(normalizeSeed(5.9)).toBe(5);
    expect(normalizeSeed(-1)).toBe(0xffffffff);
  });

  it('randomLatinSquare is deterministic per seed and yields a Latin square', () => {
    for (const size of [4, 5, 6]) {
      const first = randomLatinSquare(size, createRng(77));
      const second = randomLatinSquare(size, createRng(77));
      expect(first).toEqual(second);
      expect(isLatinComplete(first, size)).toBe(true);
    }
    expect(randomLatinSquare(4, createRng(1))).not.toEqual(randomLatinSquare(5, createRng(1)));
  });

  it('generatePuzzle is deterministic for a given difficulty and seed', () => {
    const first = generatePuzzle('standard', 2024);
    const second = generatePuzzle('standard', 2024);
    expect(second).toEqual(first);
    expect(first.id).toBe('standard-2024');
    expect(first.difficulty).toBe('standard');
    expect(first.size).toBe(5);
    expect(generatePuzzle('easy', 1).clues).not.toEqual(generatePuzzle('easy', 2).clues);
  });

  it('generates valid, uniquely solvable puzzles for every difficulty', () => {
    for (const difficulty of DIFFICULTY_IDS) {
      const size = getDifficulty(difficulty).size;
      for (const seed of [1, 17, 99]) {
        const puzzle = generatePuzzle(difficulty, seed);
        expect(validatePuzzle(puzzle)).toEqual([]);
        expect(puzzle.difficulty).toBe(difficulty);
        expect(puzzle.size).toBe(size);
        expect(isLatinComplete(puzzle.solution, size)).toBe(true);
        expect(hasUniqueSolution(puzzle)).toBe(true);
        const solved = solvePuzzle(puzzle, 2);
        expect(solved.count).toBe(1);
        expect(solved.solution).toEqual(puzzle.solution);
        const clues = clueCount(puzzle.clues);
        expect(clues).toBeGreaterThanOrEqual(7);
        expect(clues).toBeLessThanOrEqual(size * 4);
      }
    }
  });
});

describe('difficulty metadata', () => {
  it('exposes three ordered tiers matching the grid sizes', () => {
    expect(DIFFICULTIES.map((item) => item.id)).toEqual(['easy', 'standard', 'hard']);
    expect(DIFFICULTIES.map((item) => item.label)).toEqual(['入门', '标准', '挑战']);
    expect(DIFFICULTIES.map((item) => item.size)).toEqual([4, 5, 6]);
    expect(DEFAULT_DIFFICULTY).toBe('easy');
  });

  it('validates and sanitises difficulty ids', () => {
    for (const id of DIFFICULTY_IDS) {
      expect(isDifficultyId(id)).toBe(true);
      expect(getDifficulty(id).id).toBe(id);
      expect(sanitizeDifficulty(id)).toBe(id);
    }
    expect(isDifficultyId('expert')).toBe(false);
    expect(isDifficultyId(4)).toBe(false);
    expect(sanitizeDifficulty('expert')).toBe('easy');
    expect(sanitizeDifficulty(null)).toBe('easy');
    expect(sanitizeDifficulty(5)).toBe('easy');
    expect(() => getDifficulty('expert' as DifficultyId)).toThrow();
  });

  it('formats elapsed time as mm:ss', () => {
    expect(formatTime(0)).toBe('00:00');
    expect(formatTime(999)).toBe('00:00');
    expect(formatTime(59_999)).toBe('00:59');
    expect(formatTime(60_000)).toBe('01:00');
    expect(formatTime(61_001)).toBe('01:01');
    expect(formatTime(3_600_000)).toBe('60:00');
    expect(formatTime(-500)).toBe('00:00');
    expect(formatTime(Number.NaN)).toBe('00:00');
  });
});

describe('SkyscrapersEngine', () => {
  const basePuzzle = PUZZLES.easy[0]!;
  const size = basePuzzle.size;
  const total = size * size;
  const solution = basePuzzle.solution;

  it('rejects invalid puzzles at construction', () => {
    expect(
      () =>
        new SkyscrapersEngine({
          puzzle: { ...basePuzzle, clues: { ...basePuzzle.clues, left: [9, 2, 0, 0] } },
        }),
    ).toThrow();
    expect(
      () => new SkyscrapersEngine({ puzzle: { ...basePuzzle, solution: [1, 2, 3] } }),
    ).toThrow();
  });

  it('starts empty, playing and not started', () => {
    const engine = new SkyscrapersEngine({ puzzle: basePuzzle });
    expect(engine.size).toBe(4);
    expect(engine.total).toBe(16);
    expect(engine.values).toEqual(new Array<number>(16).fill(0));
    expect(engine.notes).toEqual(new Array<number>(16).fill(0));
    expect(engine.selected).toBeNull();
    expect(engine.status).toBe('playing');
    expect(engine.hintsUsed).toBe(0);
    expect(engine.notesMode).toBe(false);
    expect(engine.canUndo).toBe(false);
    expect(engine.filledCount()).toBe(0);
    expect(engine.elapsed(999_999)).toBe(0);
    expect(engine.conflicts().some(Boolean)).toBe(false);
  });

  it('manages selection and arrow movement', () => {
    const engine = new SkyscrapersEngine({ puzzle: basePuzzle });
    expect(engine.select(0)).toBe(true);
    expect(engine.select(0)).toBe(false);
    expect(engine.select(16)).toBe(false);
    expect(engine.select(-1)).toBe(false);
    expect(engine.select(1.5)).toBe(false);
    expect(engine.select(null)).toBe(true);
    expect(engine.selected).toBeNull();
    expect(engine.select(null)).toBe(false);

    expect(engine.moveSelection(0, 1)).toBe(true);
    expect(engine.selected).toBe(0);
    expect(engine.moveSelection(0, -1)).toBe(false);
    expect(engine.moveSelection(1, 0)).toBe(true);
    expect(engine.selected).toBe(4);
    expect(engine.moveSelection(0, 1)).toBe(true);
    expect(engine.selected).toBe(5);
    expect(engine.moveSelection(-1, 0)).toBe(true);
    expect(engine.selected).toBe(1);
    expect(engine.moveSelection(10, 10)).toBe(true);
    expect(engine.selected).toBe(15);
    expect(engine.moveSelection(0, 0)).toBe(false);
  });

  it('ignores input without a selection, out-of-range values and empty erases', () => {
    const engine = new SkyscrapersEngine({ puzzle: basePuzzle });
    expect(engine.input(1, 1000)).toEqual({ kind: 'ignored' });
    expect(engine.erase(1000)).toEqual({ kind: 'ignored' });
    engine.select(0);
    expect(engine.input(0, 1000)).toEqual({ kind: 'ignored' });
    expect(engine.input(5, 1000)).toEqual({ kind: 'ignored' });
    expect(engine.input(1.5, 1000)).toEqual({ kind: 'ignored' });
    expect(engine.input(Number.NaN, 1000)).toEqual({ kind: 'ignored' });
    expect(engine.erase(1000)).toEqual({ kind: 'ignored' });
    expect(engine.values[0]).toBe(0);
    expect(engine.canUndo).toBe(false);
    expect(engine.elapsed(5000)).toBe(0);
  });

  it('fills, overwrites and toggles off values while starting the clock', () => {
    const engine = new SkyscrapersEngine({ puzzle: basePuzzle });
    engine.select(0);
    const first = engine.input(4, 1000);
    expect(first).toMatchObject({
      kind: 'value',
      cell: 0,
      value: 4,
      previous: 0,
      conflict: false,
      won: false,
      notesCleaned: 0,
    });
    expect(engine.elapsed(3000)).toBe(2000);
    expect(engine.filledCount()).toBe(1);

    const second = engine.input(3, 3000);
    expect(second).toMatchObject({ kind: 'value', cell: 0, value: 3, previous: 4, won: false });
    expect(engine.values[0]).toBe(3);

    const third = engine.input(3, 4000);
    expect(third).toMatchObject({ kind: 'value', cell: 0, value: 0, previous: 3, won: false });
    expect(engine.values[0]).toBe(0);
    expect(engine.filledCount()).toBe(0);
  });

  it('flags row and column conflicts on both cells', () => {
    const engine = new SkyscrapersEngine({ puzzle: basePuzzle });
    engine.select(0);
    expect(engine.input(1, 1000)).toMatchObject({ conflict: false });

    engine.select(1);
    expect(engine.input(1, 1000)).toMatchObject({ conflict: true });
    let conflicts = engine.conflicts();
    expect(conflicts[0]).toBe(true);
    expect(conflicts[1]).toBe(true);
    expect(conflicts.filter(Boolean)).toHaveLength(2);

    engine.select(4);
    expect(engine.input(1, 1000)).toMatchObject({ conflict: true });
    conflicts = engine.conflicts();
    expect(conflicts[0]).toBe(true);
    expect(conflicts[1]).toBe(true);
    expect(conflicts[4]).toBe(true);

    engine.select(1);
    expect(engine.input(2, 1000)).toMatchObject({ conflict: false });
    engine.select(4);
    expect(engine.input(3, 1000)).toMatchObject({ conflict: false });
    expect(engine.conflicts().some(Boolean)).toBe(false);
  });

  it('records candidate notes, toggles them and ignores filled cells', () => {
    const engine = new SkyscrapersEngine({ puzzle: basePuzzle });
    expect(engine.toggleNotesMode()).toBe(true);
    expect(engine.notesMode).toBe(true);
    engine.select(2);
    expect(engine.input(3, 1000)).toEqual({ kind: 'note', cell: 2, value: 3, added: true });
    expect(engine.notes[2]).toBe(1 << 2);
    expect(engine.values[2]).toBe(0);
    expect(engine.elapsed(2000)).toBe(1000);

    expect(engine.input(1, 2000)).toEqual({ kind: 'note', cell: 2, value: 1, added: true });
    expect(engine.notes[2]).toBe((1 << 2) | 1);
    expect(engine.input(3, 2000)).toEqual({ kind: 'note', cell: 2, value: 3, added: false });
    expect(engine.notes[2]).toBe(1);

    engine.setNotesMode(false);
    expect(engine.input(2, 3000)).toMatchObject({ kind: 'value', cell: 2, value: 2 });
    expect(engine.notes[2]).toBe(0);

    engine.select(2);
    engine.setNotesMode(true);
    expect(engine.input(3, 4000)).toEqual({ kind: 'ignored' });
    expect(engine.notes[2]).toBe(0);
    expect(engine.values[2]).toBe(2);
  });

  it('clears a cell note when a value is entered and cleans peer notes', () => {
    const engine = new SkyscrapersEngine({ puzzle: basePuzzle });
    engine.setNotesMode(true);
    engine.select(1);
    engine.input(2, 1000); // row peer of cell 0
    engine.select(4);
    engine.input(2, 1000); // column peer of cell 0
    engine.select(0);
    engine.input(2, 1000); // own note is cleaned too when the value is placed
    engine.select(0);
    expect(engine.input(4, 1000)).toEqual({ kind: 'note', cell: 0, value: 4, added: true });

    engine.setNotesMode(false);
    engine.select(0);
    const result = engine.input(2, 2000);
    expect(result).toMatchObject({ kind: 'value', cell: 0, value: 2, notesCleaned: 2 });
    expect(engine.notes[0]).toBe(0);
    expect(engine.notes[1]).toBe(0);
    expect(engine.notes[4]).toBe(0);

    // A note matching the selected value stays untouched on non-peer cells.
    engine.setNotesMode(true);
    engine.select(10);
    engine.input(2, 3000);
    engine.setNotesMode(false);
    engine.select(5);
    expect(engine.input(2, 4000)).toMatchObject({ kind: 'value', notesCleaned: 0 });
    expect(engine.notes[10]).toBe(1 << 1);
  });

  it('erases values and notes', () => {
    const engine = new SkyscrapersEngine({ puzzle: basePuzzle });
    engine.select(3);
    engine.input(4, 1000);
    expect(engine.erase(2000)).toEqual({
      kind: 'erased',
      cell: 3,
      hadValue: true,
      hadNotes: false,
    });
    expect(engine.values[3]).toBe(0);

    engine.setNotesMode(true);
    engine.select(3);
    engine.input(1, 3000);
    engine.setNotesMode(false);
    expect(engine.erase(4000)).toEqual({
      kind: 'erased',
      cell: 3,
      hadValue: false,
      hadNotes: true,
    });
    expect(engine.notes[3]).toBe(0);
    expect(engine.erase(5000)).toEqual({ kind: 'ignored' });
  });

  it('undoes values, notes, hints and selection', () => {
    const engine = new SkyscrapersEngine({ puzzle: basePuzzle });
    expect(engine.undo()).toBe(false);
    engine.select(0);
    engine.input(4, 1000);
    engine.select(1);
    engine.input(3, 2000);
    expect(engine.canUndo).toBe(true);

    expect(engine.undo()).toBe(true);
    expect(engine.values[1]).toBe(0);
    expect(engine.values[0]).toBe(4);
    expect(engine.selected).toBe(1);
    expect(engine.undo()).toBe(true);
    expect(engine.values[0]).toBe(0);
    expect(engine.selected).toBe(0);
    expect(engine.undo()).toBe(false);
    expect(engine.canUndo).toBe(false);

    engine.setNotesMode(true);
    engine.select(5);
    engine.input(2, 3000);
    expect(engine.notes[5]).toBe(1 << 1);
    expect(engine.undo()).toBe(true);
    expect(engine.notes[5]).toBe(0);

    engine.setNotesMode(false);
    engine.hint(4000);
    expect(engine.hintsUsed).toBe(1);
    expect(engine.undo()).toBe(true);
    expect(engine.hintsUsed).toBe(0);
    expect(engine.values.every((value) => value === 0)).toBe(true);
  });

  it('hint fills the selected wrong cell first, otherwise the first mismatch', () => {
    const engine = new SkyscrapersEngine({ puzzle: basePuzzle });
    engine.select(1);
    engine.input(1, 1000);
    const first = engine.hint(2000);
    expect(first).toEqual({ cell: 1, value: solution[1], won: false });
    expect(engine.values[1]).toBe(solution[1]);
    expect(engine.hintsUsed).toBe(1);
    expect(engine.selected).toBe(1);

    engine.select(0);
    engine.input(solution[0], 3000);
    // Selected cell is already correct, so the first mismatch (cell 2) is filled.
    const second = engine.hint(4000);
    expect(second).toEqual({ cell: 2, value: solution[2], won: false });
    expect(engine.hintsUsed).toBe(2);
    expect(engine.filledCount()).toBe(3);

    const fresh = new SkyscrapersEngine({ puzzle: basePuzzle });
    const third = fresh.hint(1000);
    expect(third).toEqual({ cell: 0, value: solution[0], won: false });
    expect(fresh.hintsUsed).toBe(1);
    expect(fresh.selected).toBe(0);
  });

  it('hint completes the puzzle, wins, freezes the clock and locks input', () => {
    const engine = new SkyscrapersEngine({ puzzle: basePuzzle });
    let last: ReturnType<SkyscrapersEngine['hint']> = null;
    for (let step = 0; step < total; step += 1) {
      last = engine.hint(1000 + step * 100);
      expect(last).not.toBeNull();
      if (step < total - 1) expect(last!.won).toBe(false);
    }
    expect(last).toEqual({ cell: total - 1, value: solution[total - 1], won: true });
    expect(engine.status).toBe('won');
    expect(engine.hintsUsed).toBe(total);
    expect(engine.values).toEqual(solution);
    expect(engine.filledCount()).toBe(total);
    const finishedAt = engine.elapsed(1000 + (total - 1) * 100);
    expect(finishedAt).toBe((total - 1) * 100);
    expect(engine.elapsed(999_999)).toBe(finishedAt);
    expect(engine.canUndo).toBe(false);
    expect(engine.undo()).toBe(false);
    expect(engine.select(0)).toBe(false);
    expect(engine.moveSelection(1, 0)).toBe(false);
    expect(engine.input(1, 999_999)).toEqual({ kind: 'ignored' });
    expect(engine.erase(999_999)).toEqual({ kind: 'ignored' });
    expect(engine.hint(999_999)).toBeNull();
    expect(engine.pause(999_999)).toBe(false);
    expect(engine.progress(999_999).status).toBe('won');
  });

  it('wins when the final correct digit is entered', () => {
    const engine = new SkyscrapersEngine({ puzzle: basePuzzle });
    const last = fillSolution(engine, basePuzzle, 1000);
    expect(last).toMatchObject({ kind: 'value', value: solution[total - 1], won: true });
    expect(engine.status).toBe('won');
    expect(engine.values).toEqual(solution);
    const finishedAt = engine.elapsed(1000 + total - 1);
    expect(finishedAt).toBe(total - 1);
    expect(engine.elapsed(1000 + total + 50_000)).toBe(finishedAt);
  });

  it('does not declare a win for a complete Latin square that breaks a clue', () => {
    const puzzle: Puzzle = {
      id: 'clue-check',
      difficulty: 'easy',
      size: 4,
      clues: { ...emptyClues(4), left: [4, 0, 0, 0] },
      solution: LATIN_A,
    };
    expect(validatePuzzle(puzzle)).toEqual([]);
    const engine = new SkyscrapersEngine({ puzzle });
    let last: ReturnType<SkyscrapersEngine['input']> = { kind: 'ignored' };
    for (let cell = 0; cell < 16; cell += 1) {
      engine.select(cell);
      last = engine.input(LATIN_B[cell]!, 1000 + cell);
    }
    expect(isLatinComplete(engine.values, 4)).toBe(true);
    expect(last).toMatchObject({ kind: 'value', cell: 15, won: false });
    expect(engine.status).toBe('playing');
    expect(isSolved(puzzle, engine.values)).toBe(false);
    expect(engine.clueStatus().left[0]).toMatchObject({
      clue: 4,
      complete: true,
      visible: 1,
      satisfied: false,
      violated: true,
    });
  });

  it('pauses and resumes the clock and locks every action while paused', () => {
    const engine = new SkyscrapersEngine({ puzzle: basePuzzle });
    expect(engine.resume(500)).toBe(false);
    engine.select(0);
    engine.input(4, 1000);
    expect(engine.elapsed(3000)).toBe(2000);
    expect(engine.pause(3000)).toBe(true);
    expect(engine.pause(4000)).toBe(false);
    expect(engine.paused).toBe(true);
    expect(engine.elapsed(10_000)).toBe(2000);

    expect(engine.select(1)).toBe(false);
    expect(engine.moveSelection(1, 0)).toBe(false);
    expect(engine.select(null)).toBe(false);
    expect(engine.input(3, 5000)).toEqual({ kind: 'ignored' });
    expect(engine.erase(5000)).toEqual({ kind: 'ignored' });
    expect(engine.hint(5000)).toBeNull();
    expect(engine.undo()).toBe(false);
    expect(engine.canUndo).toBe(false);
    expect(engine.values[0]).toBe(4);

    expect(engine.resume(10_000)).toBe(true);
    expect(engine.resume(11_000)).toBe(false);
    expect(engine.paused).toBe(false);
    expect(engine.elapsed(12_000)).toBe(4000);
    expect(engine.input(3, 12_000)).toMatchObject({ kind: 'value', value: 3 });
    expect(engine.elapsed(13_000)).toBe(5000);
  });

  it('reset clears values, notes, hints, undo and returns the clock to zero', () => {
    const engine = new SkyscrapersEngine({ puzzle: basePuzzle });
    engine.setNotesMode(true);
    engine.select(3);
    engine.input(2, 1000);
    engine.setNotesMode(false);
    engine.select(0);
    engine.input(4, 2000);
    engine.hint(3000);
    expect(engine.elapsed(4000)).toBeGreaterThan(0);

    engine.reset();
    expect(engine.values).toEqual(new Array<number>(total).fill(0));
    expect(engine.notes).toEqual(new Array<number>(total).fill(0));
    expect(engine.hintsUsed).toBe(0);
    expect(engine.selected).toBeNull();
    expect(engine.status).toBe('playing');
    expect(engine.canUndo).toBe(false);
    expect(engine.elapsed(5000)).toBe(0);
    expect(engine.elapsed(900_000)).toBe(0);
    expect(engine.undo()).toBe(false);
    engine.select(0);
    engine.input(2, 1_000_000);
    expect(engine.elapsed(1_001_000)).toBe(1000);
  });

  it('tracks per-direction clue satisfaction in real time', () => {
    const engine = new SkyscrapersEngine({ puzzle: basePuzzle });
    const initial = engine.clueStatus();
    for (const side of CLUE_SIDES) {
      expect(initial[side]).toHaveLength(size);
      for (let index = 0; index < size; index += 1) {
        expect(initial[side][index]).toEqual({
          clue: basePuzzle.clues[side][index],
          visible: 0,
          complete: false,
          satisfied: false,
          violated: false,
        });
      }
    }

    // Partial row: clue stays open, visible counts the filled entries in viewing order.
    engine.select(0);
    engine.input(4, 1000);
    expect(engine.clueStatus().right[0]).toEqual({
      clue: 3,
      visible: 1,
      complete: false,
      satisfied: false,
      violated: false,
    });

    // Complete row 0 as [1,2,3,4]: visible from the right is 1, so right clue 3 is violated.
    engine.select(0);
    engine.input(1, 1000);
    engine.select(1);
    engine.input(2, 1000);
    engine.select(2);
    engine.input(3, 1000);
    engine.select(3);
    engine.input(4, 1000);
    let status = engine.clueStatus();
    expect(status.right[0]).toEqual({
      clue: 3,
      visible: 1,
      complete: true,
      satisfied: false,
      violated: true,
    });
    // A direction without a clue is never marked satisfied or violated.
    expect(status.left[0]).toEqual({
      clue: 0,
      visible: 4,
      complete: true,
      satisfied: false,
      violated: false,
    });

    // Complete row 1 as [2,3,4,1]: left clue 2 is violated (3 visible), right clue 2 is met.
    engine.select(4);
    engine.input(2, 2000);
    engine.select(5);
    engine.input(3, 2000);
    engine.select(6);
    engine.input(4, 2000);
    engine.select(7);
    engine.input(1, 2000);
    status = engine.clueStatus();
    expect(status.left[1]).toEqual({
      clue: 2,
      visible: 3,
      complete: true,
      satisfied: false,
      violated: true,
    });
    expect(status.right[1]).toEqual({
      clue: 2,
      visible: 2,
      complete: true,
      satisfied: true,
      violated: false,
    });
    expect(status.right[0]?.violated).toBe(true);

    // Top/bottom column clues update as columns fill.
    const fresh = new SkyscrapersEngine({ puzzle: basePuzzle });
    for (let cell = 0; cell < total; cell += 1) {
      fresh.select(cell);
      fresh.input(solution[cell]!, 1000 + cell);
    }
    const done = fresh.clueStatus();
    let satisfied = 0;
    let openClues = 0;
    for (const side of CLUE_SIDES) {
      for (let index = 0; index < size; index += 1) {
        const slot = done[side][index]!;
        expect(slot.complete).toBe(true);
        if (slot.clue > 0) {
          satisfied += 1;
          expect(slot.satisfied).toBe(true);
          expect(slot.violated).toBe(false);
          expect(slot.visible).toBe(slot.clue);
        } else {
          openClues += 1;
          expect(slot.satisfied).toBe(false);
          expect(slot.violated).toBe(false);
        }
      }
    }
    expect(satisfied).toBe(clueCount(basePuzzle.clues));
    expect(satisfied + openClues).toBe(size * 4);
  });

  it('returns progress snapshots and restores them into a fresh engine', () => {
    const engine = new SkyscrapersEngine({ puzzle: basePuzzle });
    engine.select(0);
    engine.input(solution[0], 1000);
    engine.setNotesMode(true);
    engine.select(5);
    engine.input(2, 2000);
    engine.select(10);
    engine.input(solution[10], 2000);
    engine.setNotesMode(false);
    engine.select(5);
    engine.hint(3000);

    const progress = engine.progress(5000);
    expect(progress.difficulty).toBe(basePuzzle.difficulty);
    expect(progress.puzzleId).toBe(basePuzzle.id);
    expect(progress.values).toEqual(engine.values);
    expect(progress.values).not.toBe(engine.values);
    expect(progress.notes).toEqual(engine.notes);
    expect(progress.notes[10]).toBe(1 << (solution[10]! - 1));
    expect(progress.elapsedMs).toBe(4000);
    expect(progress.hintsUsed).toBe(1);
    expect(progress.status).toBe('playing');

    const restored = new SkyscrapersEngine({ puzzle: basePuzzle, restore: progress, now: 10_000 });
    expect(restored.values).toEqual(engine.values);
    expect(restored.notes).toEqual(engine.notes);
    expect(restored.hintsUsed).toBe(1);
    expect(restored.status).toBe('playing');
    expect(restored.selected).toBeNull();
    expect(restored.canUndo).toBe(false);
    expect(restored.elapsed(12_000)).toBe(6000);

    restored.select(1);
    restored.input(solution[1], 12_000);
    expect(restored.notes[10]).toBe(1 << (solution[10]! - 1));

    // Restore through restore() directly behaves the same.
    const second = new SkyscrapersEngine({ puzzle: basePuzzle });
    second.restore(progress, 10_000);
    expect(second.values).toEqual(progress.values);
    expect(second.elapsed(12_000)).toBe(6000);
  });

  it('keeps a restored zero-progress puzzle unstarted until the first move', () => {
    const fresh = new SkyscrapersEngine({ puzzle: basePuzzle });
    const restored = new SkyscrapersEngine({
      puzzle: basePuzzle,
      restore: fresh.progress(5000),
      now: 10_000,
    });
    expect(restored.elapsed(50_000)).toBe(0);
    restored.select(0);
    restored.input(1, 50_000);
    expect(restored.elapsed(52_000)).toBe(2000);
  });

  it('restores a solved snapshot as won with a frozen clock', () => {
    const solved: SavedProgress = {
      difficulty: basePuzzle.difficulty,
      puzzleId: basePuzzle.id,
      values: solution.slice(),
      notes: new Array<number>(total).fill(0),
      elapsedMs: 12_345,
      hintsUsed: 3,
      status: 'won',
    };
    const engine = new SkyscrapersEngine({ puzzle: basePuzzle, restore: solved, now: 1000 });
    expect(engine.status).toBe('won');
    expect(engine.elapsed(999_999)).toBe(12_345);
    expect(engine.hint(5_000)).toBeNull();
    expect(engine.progress(999_999).status).toBe('won');

    // A "won" snapshot whose values are not actually solved degrades to playing.
    const fake: SavedProgress = { ...solved, values: new Array<number>(total).fill(0) };
    const notWon = new SkyscrapersEngine({ puzzle: basePuzzle, restore: fake, now: 1000 });
    expect(notWon.status).toBe('playing');
    expect(notWon.elapsed(1000)).toBe(12_345);
    expect(notWon.elapsed(2000)).toBe(13_345);
  });

  it('restoring sanitises invalid entries and ignores mismatched snapshots', () => {
    const raw = {
      difficulty: 'easy',
      puzzleId: basePuzzle.id,
      values: [99, -1, 2.5, 'x', null, 4, ...new Array<number>(10).fill(0)],
      notes: [255, -3, 2.5, 'x', 1, ...new Array<number>(11).fill(0)],
      elapsedMs: -100,
      hintsUsed: 2.5,
      status: 'weird',
    } as unknown as SavedProgress;
    const engine = new SkyscrapersEngine({ puzzle: basePuzzle, restore: raw, now: 1000 });
    expect(engine.values[0]).toBe(0);
    expect(engine.values[1]).toBe(0);
    expect(engine.values[2]).toBe(0);
    expect(engine.values[3]).toBe(0);
    expect(engine.values[4]).toBe(0);
    expect(engine.values[5]).toBe(4);
    expect(engine.notes[0]).toBe(15);
    expect(engine.notes[1]).toBe(0);
    expect(engine.notes[2]).toBe(0);
    expect(engine.notes[3]).toBe(0);
    expect(engine.notes[4]).toBe(1);
    expect(engine.hintsUsed).toBe(0);
    expect(engine.status).toBe('playing');
    expect(engine.elapsed(2000)).toBe(1000);

    const short = {
      difficulty: 'easy',
      puzzleId: basePuzzle.id,
      values: [1, 2, 3],
      notes: [],
      elapsedMs: 500,
      hintsUsed: 1,
      status: 'playing',
    } as SavedProgress;
    const ignored = new SkyscrapersEngine({ puzzle: basePuzzle, restore: short, now: 1000 });
    expect(ignored.values).toEqual(new Array<number>(total).fill(0));
    expect(ignored.hintsUsed).toBe(0);
    expect(ignored.elapsed(2000)).toBe(0);
  });
});

describe('persistence sanitizers', () => {
  it('sanitizeProgress accepts a clean round-trip', () => {
    const engine = new SkyscrapersEngine({ puzzle: PUZZLES.easy[0]! });
    engine.select(0);
    engine.input(4, 1000);
    const progress = engine.progress(5000);
    expect(sanitizeProgress(JSON.parse(JSON.stringify(progress)))).toEqual(progress);
  });

  it('sanitizeProgress rejects untrusted shapes', () => {
    expect(sanitizeProgress(null)).toBeNull();
    expect(sanitizeProgress(undefined)).toBeNull();
    expect(sanitizeProgress('progress')).toBeNull();
    expect(sanitizeProgress(42)).toBeNull();
    expect(sanitizeProgress([])).toBeNull();
    expect(sanitizeProgress({})).toBeNull();
    expect(sanitizeProgress({ difficulty: 'insane', puzzleId: 'easy-1', values: [] })).toBeNull();
    expect(
      sanitizeProgress({
        difficulty: 'easy',
        puzzleId: '   ',
        values: new Array<number>(16).fill(0),
      }),
    ).toBeNull();
    expect(
      sanitizeProgress({
        difficulty: 'easy',
        puzzleId: 7,
        values: new Array<number>(16).fill(0),
      }),
    ).toBeNull();
    expect(sanitizeProgress({ difficulty: 'easy', puzzleId: 'easy-1' })).toBeNull();
    expect(
      sanitizeProgress({
        difficulty: 'easy',
        puzzleId: 'easy-1',
        values: new Array<number>(15).fill(0),
      }),
    ).toBeNull();
  });

  it('sanitizeProgress clamps and cleans individual fields', () => {
    const longId = `  ${'p'.repeat(100)}  `;
    const cleaned = sanitizeProgress({
      difficulty: 'easy',
      puzzleId: longId,
      values: [99, -1, 2.5, 'x', null, 4, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
      notes: [255, -2, 2.5, 'x', 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
      elapsedMs: 1234.9,
      hintsUsed: 1e9,
      status: 'won',
    });
    expect(cleaned).not.toBeNull();
    expect(cleaned!.puzzleId).toHaveLength(64);
    expect(cleaned!.puzzleId.startsWith('p')).toBe(true);
    expect(cleaned!.values.slice(0, 6)).toEqual([0, 0, 0, 0, 0, 4]);
    expect(cleaned!.notes.slice(0, 5)).toEqual([15, 0, 0, 0, 1]);
    expect(cleaned!.elapsedMs).toBe(1234);
    expect(cleaned!.hintsUsed).toBe(100000);
    expect(cleaned!.status).toBe('won');

    const degraded = sanitizeProgress({
      difficulty: 'hard',
      puzzleId: 'hard-1',
      values: new Array<number>(36).fill(0),
      notes: 'not-an-array',
      elapsedMs: Number.POSITIVE_INFINITY,
      hintsUsed: -4,
      status: 'anything',
    });
    expect(degraded).toEqual({
      difficulty: 'hard',
      puzzleId: 'hard-1',
      values: new Array<number>(36).fill(0),
      notes: new Array<number>(36).fill(0),
      elapsedMs: 0,
      hintsUsed: 0,
      status: 'playing',
    });
    expect(
      sanitizeProgress({
        difficulty: 'standard',
        puzzleId: 'standard-1',
        values: new Array<number>(25).fill(0),
        elapsedMs: '100',
        hintsUsed: 2.5,
        status: 'playing',
      }),
    ).toMatchObject({ elapsedMs: 0, hintsUsed: 0 });
  });

  it('sanitizeSettings falls back to defaults', () => {
    expect(sanitizeSettings(null)).toEqual({ notesMode: false });
    expect(sanitizeSettings({ notesMode: true })).toEqual({ notesMode: true });
    expect(sanitizeSettings({ notesMode: false })).toEqual({ notesMode: false });
    expect(sanitizeSettings({ notesMode: 'yes' })).toEqual({ notesMode: false });
    expect(sanitizeSettings({ other: 1 })).toEqual({ notesMode: false });
    expect(sanitizeSettings('x')).toEqual({ notesMode: false });
  });

  it('sanitizeBestTimes accepts numbers and records, ignores junk', () => {
    expect(sanitizeBestTimes(null)).toEqual({});
    expect(sanitizeBestTimes('best')).toEqual({});
    expect(sanitizeBestTimes([])).toEqual({});
    expect(
      sanitizeBestTimes({
        easy: { timeMs: 12345.9, hints: 2.7 },
        standard: 60000,
        hard: { timeMs: Number.NaN, hints: 1 },
        unknown: { timeMs: 10 },
      }),
    ).toEqual({
      easy: { timeMs: 12345, hints: 2 },
      standard: { timeMs: 60000, hints: 0 },
    });
    expect(sanitizeBestTimes({ easy: -5 })).toEqual({});
    expect(sanitizeBestTimes({ easy: { timeMs: -1 } })).toEqual({});
    expect(sanitizeBestTimes({ easy: { timeMs: 100, hints: -3 } })).toEqual({
      easy: { timeMs: 100, hints: 0 },
    });
    expect(sanitizeBestTimes({ easy: { timeMs: 100, hints: 1e9 } })).toEqual({
      easy: { timeMs: 100, hints: 100000 },
    });
  });

  it('evaluateBest records strictly faster runs per difficulty', () => {
    const first = evaluateBest({}, 'easy', 60_000, 1);
    expect(first).toEqual({
      best: { easy: { timeMs: 60_000, hints: 1 } },
      newBest: true,
      previousMs: null,
      bestMs: 60_000,
    });

    const faster = evaluateBest(first.best, 'easy', 50_000, 0);
    expect(faster.newBest).toBe(true);
    expect(faster.previousMs).toBe(60_000);
    expect(faster.bestMs).toBe(50_000);
    expect(faster.best.easy).toEqual({ timeMs: 50_000, hints: 0 });

    const equal = evaluateBest(faster.best, 'easy', 50_000, 4);
    expect(equal.newBest).toBe(false);
    expect(equal.bestMs).toBe(50_000);
    expect(equal.best.easy).toEqual({ timeMs: 50_000, hints: 0 });

    const slower = evaluateBest(faster.best, 'easy', 70_000, 0);
    expect(slower.newBest).toBe(false);
    expect(slower.bestMs).toBe(50_000);
    expect(slower.best).toEqual(faster.best);

    const otherTier = evaluateBest(slower.best, 'hard', 100_000, 2);
    expect(otherTier.newBest).toBe(true);
    expect(otherTier.best.easy).toEqual({ timeMs: 50_000, hints: 0 });
    expect(otherTier.best.hard).toEqual({ timeMs: 100_000, hints: 2 });

    const dirty = evaluateBest(otherTier.best, 'standard', -10, -3);
    expect(dirty.newBest).toBe(true);
    expect(dirty.best.standard).toEqual({ timeMs: 0, hints: 0 });
    const dirtyNaNs = evaluateBest({}, 'standard', Number.NaN, Number.NaN);
    expect(dirtyNaNs.bestMs).toBe(0);
    expect(dirtyNaNs.best.standard).toEqual({ timeMs: 0, hints: 0 });
  });

  it('sanitizeCursor validates per-difficulty pool indices', () => {
    expect(emptyCursor()).toEqual({ easy: 0, standard: 0, hard: 0 });
    const counts = { easy: 8, standard: 8, hard: 3 };
    expect(sanitizeCursor(null, counts)).toEqual({ easy: 0, standard: 0, hard: 0 });
    expect(sanitizeCursor({ easy: 2, standard: 7, hard: 3 }, counts)).toEqual({
      easy: 2,
      standard: 7,
      hard: 0,
    });
    expect(sanitizeCursor({ easy: 8, standard: -1, hard: 1.5 }, counts)).toEqual({
      easy: 0,
      standard: 0,
      hard: 0,
    });
    expect(sanitizeCursor({ easy: '2', standard: 4, hard: 2 }, counts)).toEqual({
      easy: 0,
      standard: 4,
      hard: 2,
    });
    expect(sanitizeCursor({ easy: 2, standard: 4, hard: 2 }, {})).toEqual({
      easy: 0,
      standard: 0,
      hard: 0,
    });
    expect(sanitizeCursor({ easy: 1 } as Record<string, number>, { easy: 8 }).hard).toBe(0);
  });
});
