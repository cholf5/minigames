import { describe, expect, it } from 'vitest';
import {
  DEFAULT_DIFFICULTY,
  DIFFICULTIES,
  DIFFICULTY_IDS,
  KenKenEngine,
  cageSatisfied,
  countSolutions,
  createRng,
  evaluateBest,
  findConflicts,
  findSolution,
  formatCageLabel,
  formatTime,
  generatePuzzle,
  getDifficulty,
  hasUniqueSolution,
  isDifficultyId,
  isLatinComplete,
  isSolved,
  normalizeSeed,
  sanitizeBestTimes,
  sanitizeDifficulty,
  sanitizeProgress,
  sanitizeSettings,
  solvePuzzle,
  validatePuzzle,
  type Cage,
  type DifficultyId,
  type Puzzle,
} from './engine';

const CUSTOM_SOLUTION = [1, 2, 3, 2, 3, 1, 3, 1, 2];
const CUSTOM_CAGES: Cage[] = [
  { id: 0, cells: [0, 1], target: 3, op: '+' },
  { id: 1, cells: [2, 5], target: 2, op: '-' },
  { id: 2, cells: [3, 6], target: 6, op: '*' },
  { id: 3, cells: [4, 7, 8], target: 6, op: '+' },
];

function customPuzzle(overrides: Partial<Puzzle> = {}): Puzzle {
  return {
    difficulty: 'easy',
    seed: 7,
    size: 3,
    cages: CUSTOM_CAGES.map((cage) => ({ ...cage, cells: [...cage.cells] })),
    solution: [...CUSTOM_SOLUTION],
    ...overrides,
  };
}

/** An under-constrained 3×3 (only row sums) with several Latin solutions. */
function ambiguousPuzzle(): Puzzle {
  return {
    difficulty: 'easy',
    seed: 1,
    size: 3,
    cages: [
      { id: 0, cells: [0, 1, 2], target: 6, op: '+' },
      { id: 1, cells: [3, 4, 5], target: 6, op: '+' },
      { id: 2, cells: [6, 7, 8], target: 6, op: '+' },
    ],
    solution: [...CUSTOM_SOLUTION],
  };
}

function playSolution(engine: KenKenEngine, startNow = 1000, step = 10) {
  const solution = engine.puzzle.solution;
  let last = null as ReturnType<KenKenEngine['input']> | null;
  for (let cell = 0; cell < engine.total; cell += 1) {
    engine.select(cell);
    last = engine.input(solution[cell]!, startNow + cell * step);
  }
  return last!;
}

describe('difficulty metadata', () => {
  it('exposes three valid difficulty definitions', () => {
    expect(DIFFICULTIES).toHaveLength(3);
    expect(DIFFICULTIES.map((item) => item.id)).toEqual([...DIFFICULTY_IDS]);
    expect(DIFFICULTY_IDS).toEqual(['easy', 'standard', 'hard']);
    expect(DEFAULT_DIFFICULTY).toBe('easy');
    for (const def of DIFFICULTIES) {
      expect(def.label.length).toBeGreaterThan(0);
      expect(def.size === 4 || def.size === 6).toBe(true);
      expect(isDifficultyId(def.id)).toBe(true);
      expect(getDifficulty(def.id)).toBe(def);
    }
    expect(getDifficulty('easy').size).toBe(4);
    expect(getDifficulty('standard').size).toBe(6);
    expect(getDifficulty('hard').size).toBe(6);
    expect(() => getDifficulty('nope' as DifficultyId)).toThrow();
  });

  it('sanitizes stored difficulty values', () => {
    expect(isDifficultyId('hard')).toBe(true);
    expect(isDifficultyId('HARD')).toBe(false);
    expect(isDifficultyId(3)).toBe(false);
    expect(isDifficultyId(null)).toBe(false);
    expect(sanitizeDifficulty('standard')).toBe('standard');
    expect(sanitizeDifficulty('expert')).toBe(DEFAULT_DIFFICULTY);
    expect(sanitizeDifficulty(undefined)).toBe(DEFAULT_DIFFICULTY);
  });
});

describe('seeded PRNG', () => {
  it('is deterministic per seed and stays in [0, 1)', () => {
    const a = createRng(12345);
    const b = createRng(12345);
    const c = createRng(12346);
    const seqA = Array.from({ length: 24 }, () => a());
    const seqB = Array.from({ length: 24 }, () => b());
    const seqC = Array.from({ length: 24 }, () => c());
    expect(seqA).toEqual(seqB);
    expect(seqA).not.toEqual(seqC);
    for (const value of seqA) {
      expect(value).toBeGreaterThanOrEqual(0);
      expect(value).toBeLessThan(1);
    }
  });

  it('normalizes seeds to unsigned 32-bit integers', () => {
    expect(normalizeSeed(42)).toBe(42);
    expect(normalizeSeed(-1)).toBe(4294967295);
    expect(normalizeSeed(3.9)).toBe(3);
    expect(normalizeSeed(Number.NaN)).toBe(0x9e3779b9);
    expect(normalizeSeed(Number.POSITIVE_INFINITY)).toBe(0x9e3779b9);
    expect(createRng(-1)().valueOf()).toBe(createRng(4294967295)());
  });
});

describe('formatting helpers', () => {
  it('builds compact cage labels', () => {
    expect(formatCageLabel({ target: 5, op: '=' })).toBe('5');
    expect(formatCageLabel({ target: 12, op: '+' })).toBe('12+');
    expect(formatCageLabel({ target: 3, op: '-' })).toBe('3−');
    expect(formatCageLabel({ target: 8, op: '*' })).toBe('8×');
    expect(formatCageLabel({ target: 2, op: '/' })).toBe('2÷');
  });

  it('formats time as mm:ss', () => {
    expect(formatTime(0)).toBe('00:00');
    expect(formatTime(999)).toBe('00:00');
    expect(formatTime(65_000)).toBe('01:05');
    expect(formatTime(3_661_000)).toBe('61:01');
    expect(formatTime(-500)).toBe('00:00');
    expect(formatTime(Number.NaN)).toBe('00:00');
  });
});

describe('cage rules', () => {
  it('evaluates every operator and rejects malformed cages', () => {
    const values = [1, 2, 3, 2, 3, 1, 3, 1, 2];
    expect(cageSatisfied({ cells: [0], target: 1, op: '=' }, values)).toBe(true);
    expect(cageSatisfied({ cells: [0], target: 2, op: '=' }, values)).toBe(false);
    expect(cageSatisfied({ cells: [0, 1], target: 3, op: '+' }, values)).toBe(true);
    expect(cageSatisfied({ cells: [0, 1], target: 4, op: '+' }, values)).toBe(false);
    expect(cageSatisfied({ cells: [0, 1], target: 1, op: '-' }, values)).toBe(true);
    expect(cageSatisfied({ cells: [0, 1], target: 1, op: '-' }, [2, 1])).toBe(true);
    expect(cageSatisfied({ cells: [0, 1], target: 4, op: '-' }, [2, 1])).toBe(false);
    expect(cageSatisfied({ cells: [3, 6], target: 6, op: '*' }, values)).toBe(true);
    expect(cageSatisfied({ cells: [3, 6], target: 5, op: '*' }, values)).toBe(false);
    expect(cageSatisfied({ cells: [0, 1], target: 2, op: '/' }, [2, 1])).toBe(true);
    expect(cageSatisfied({ cells: [0, 1], target: 2, op: '/' }, [4, 2])).toBe(true);
    // Non-exact division never counts, even when the quotient would be close.
    expect(cageSatisfied({ cells: [0, 1], target: 2, op: '/' }, [5, 2])).toBe(false);
    expect(cageSatisfied({ cells: [0, 1], target: 3, op: '/' }, [6, 2])).toBe(true);
    // Multi-cell subtraction/division are not allowed.
    expect(cageSatisfied({ cells: [0, 1, 2], target: 1, op: '-' }, values)).toBe(false);
    expect(cageSatisfied({ cells: [0, 1, 2], target: 2, op: '/' }, [2, 2, 4])).toBe(false);
    // Incomplete / zero cells are never satisfied.
    expect(cageSatisfied({ cells: [0, 1], target: 3, op: '+' }, [1, 0])).toBe(false);
    expect(cageSatisfied({ cells: [0, 1], target: 0, op: '+' }, [0, 0])).toBe(false);
  });
});

describe('generator', () => {
  const SAMPLE_SEEDS = [1, 5000, 123456789, 987654321];

  it('generates valid puzzles with exactly one solution for every difficulty and seed', () => {
    for (const difficulty of DIFFICULTY_IDS) {
      const def = getDifficulty(difficulty);
      for (const seed of SAMPLE_SEEDS) {
        const puzzle = generatePuzzle(difficulty, seed);
        expect(puzzle.difficulty).toBe(difficulty);
        expect(puzzle.seed).toBe(normalizeSeed(seed));
        expect(puzzle.size).toBe(def.size);
        expect(validatePuzzle(puzzle)).toEqual([]);
        expect(hasUniqueSolution(puzzle)).toBe(true);
        expect(countSolutions(puzzle, 2)).toBe(1);
        const search = solvePuzzle(puzzle, 2);
        expect(search.count).toBe(1);
        expect(search.first).toEqual(puzzle.solution);
        expect(search.nodes).toBeGreaterThan(0);
        expect(isSolved(puzzle, puzzle.solution)).toBe(true);

        const total = puzzle.size * puzzle.size;
        const covered = new Set<number>();
        for (const cage of puzzle.cages) {
          expect(cage.cells.length).toBeGreaterThanOrEqual(1);
          expect(cage.cells.length).toBeLessThanOrEqual(def.maxCageSize);
          expect([...cage.cells].sort((a, b) => a - b)).toEqual(cage.cells);
          for (const cell of cage.cells) {
            expect(cell).toBeGreaterThanOrEqual(0);
            expect(cell).toBeLessThan(total);
            covered.add(cell);
          }
          expect(Number.isInteger(cage.target)).toBe(true);
          expect(cage.target).toBeGreaterThanOrEqual(1);
          if (cage.op === '=') {
            expect(cage.cells).toHaveLength(1);
            expect(cage.target).toBe(puzzle.solution[cage.cells[0]!]);
          } else if (cage.op === '-' || cage.op === '/') {
            expect(cage.cells).toHaveLength(2);
            if (cage.op === '/') expect(cage.target).toBeGreaterThanOrEqual(2);
          } else if (cage.op === '*') {
            expect(cage.target).toBeLessThanOrEqual(360);
            if (cage.cells.length > 1) expect(cage.target).toBeGreaterThanOrEqual(2);
          }
          expect(formatCageLabel(cage)).toMatch(/^\d+[+−×÷]?$/);
        }
        expect(covered.size).toBe(total);
      }
    }
  });

  it('is deterministic per seed and varies across seeds', () => {
    const first = generatePuzzle('standard', 424242);
    const second = generatePuzzle('standard', 424242);
    expect(second).toEqual(first);
    const different = generatePuzzle('standard', 424243);
    expect(different).not.toEqual(first);
    const negative = generatePuzzle('easy', -7);
    expect(generatePuzzle('easy', 4294967289)).toEqual(negative);
  });

  it('respects each difficulty configuration', () => {
    const easy = generatePuzzle('easy', 5000);
    expect(easy.size).toBe(4);
    expect(Math.max(...easy.cages.map((cage) => cage.cells.length))).toBeLessThanOrEqual(2);
    expect(easy.cages.some((cage) => cage.cells.length === 1)).toBe(true);

    const standard = generatePuzzle('standard', 5000);
    expect(standard.size).toBe(6);
    expect(Math.max(...standard.cages.map((cage) => cage.cells.length))).toBeLessThanOrEqual(2);
    expect(standard.cages.length).toBeGreaterThan(12);
    expect(standard.cages.filter((cage) => cage.op === '=').length).toBeLessThanOrEqual(8);

    const hard = generatePuzzle('hard', 5000);
    expect(hard.size).toBe(6);
    expect(Math.max(...hard.cages.map((cage) => cage.cells.length))).toBe(3);
    expect(hard.cages.some((cage) => cage.cells.length === 3)).toBe(true);
    expect(hard.cages.length).toBeLessThan(standard.cages.length);
    expect(hard.cages.filter((cage) => cage.op === '=').length).toBe(0);
  });
});

describe('puzzle validation', () => {
  it('accepts the hand-crafted puzzle and rejects every kind of corruption', () => {
    expect(validatePuzzle(customPuzzle())).toEqual([]);

    const wrongTarget = customPuzzle();
    wrongTarget.cages[0] = { ...wrongTarget.cages[0]!, target: 5 };
    expect(validatePuzzle(wrongTarget).some((error) => error.includes('target'))).toBe(true);

    const disconnected = customPuzzle();
    disconnected.cages[1] = { id: 1, cells: [2, 8], target: 1, op: '-' };
    disconnected.cages[3] = { id: 3, cells: [4, 5, 7], target: 5, op: '+' };
    expect(validatePuzzle(disconnected).some((error) => error.includes('connected'))).toBe(true);

    const overlapping = customPuzzle();
    overlapping.cages[0] = { id: 0, cells: [0, 1, 3], target: 6, op: '+' };
    const overlapErrors = validatePuzzle(overlapping);
    expect(overlapErrors.some((error) => error.includes('more than one cage'))).toBe(true);

    const uncovered = customPuzzle();
    uncovered.cages = uncovered.cages.slice(0, 3);
    expect(validatePuzzle(uncovered).some((error) => error.includes('not covered'))).toBe(true);

    const badSubtract = customPuzzle();
    badSubtract.cages[0] = { id: 0, cells: [0, 1, 3], target: 2, op: '-' };
    expect(validatePuzzle(badSubtract).some((error) => error.includes('two cells'))).toBe(true);

    const badSingle = customPuzzle();
    badSingle.cages[0] = { id: 0, cells: [0, 1], target: 1, op: '=' };
    expect(validatePuzzle(badSingle).some((error) => error.includes('one cell'))).toBe(true);

    const badDivision = customPuzzle();
    badDivision.cages[1] = { id: 1, cells: [2, 5], target: 1, op: '/' };
    badDivision.cages[2] = { id: 2, cells: [1, 3, 6], target: 2, op: '+' };
    badDivision.cages[3] = { id: 3, cells: [4, 7, 8], target: 6, op: '+' };
    expect(validatePuzzle(badDivision).some((error) => error.includes('division'))).toBe(true);

    const badSolution = customPuzzle();
    badSolution.solution = [1, 1, 3, 2, 3, 1, 3, 1, 2];
    expect(validatePuzzle(badSolution).some((error) => error.includes('solution'))).toBe(true);

    const badSize = customPuzzle({ size: 1 });
    expect(validatePuzzle(badSize)).toHaveLength(1);

    expect(() => new KenKenEngine({ puzzle: wrongTarget })).toThrow(/Invalid KenKen puzzle/);
  });
});

describe('solver', () => {
  it('solves the hand-crafted puzzle uniquely', () => {
    const puzzle = customPuzzle();
    const search = solvePuzzle(puzzle, 2);
    expect(search.count).toBe(1);
    expect(search.first).toEqual(puzzle.solution);
    expect(search.nodes).toBeGreaterThan(0);
    expect(countSolutions(puzzle, 5)).toBe(1);
    expect(hasUniqueSolution(puzzle)).toBe(true);
    expect(findSolution(puzzle)).toEqual(puzzle.solution);
    expect(isSolved(puzzle, puzzle.solution)).toBe(true);
  });

  it('respects the solution limit on under-constrained puzzles', () => {
    const puzzle = ambiguousPuzzle();
    expect(countSolutions(puzzle, 2)).toBe(2);
    expect(countSolutions(puzzle, 50)).toBe(12);
    expect(hasUniqueSolution(puzzle)).toBe(false);
    const first = findSolution(puzzle);
    expect(first).not.toBeNull();
    expect(isSolved(puzzle, first!)).toBe(true);
    expect(isLatinComplete(first!, 3)).toBe(true);
  });

  it('reports unsolvable puzzles and rejects bad arguments', () => {
    const impossible = customPuzzle();
    impossible.cages[0] = { id: 0, cells: [0, 1], target: 99, op: '+' };
    expect(countSolutions(impossible, 2)).toBe(0);
    expect(findSolution(impossible)).toBeNull();
    expect(hasUniqueSolution(impossible)).toBe(false);

    expect(() => countSolutions(customPuzzle(), 0)).toThrow();
    expect(() => countSolutions(customPuzzle(), 1.5)).toThrow();
    const malformed = customPuzzle();
    malformed.cages = malformed.cages.slice(0, 2);
    expect(() => countSolutions(malformed)).toThrow(/cover every cell/);
  });
});

describe('grid helpers', () => {
  it('detects row and column duplicates', () => {
    expect(findConflicts(CUSTOM_SOLUTION, 3).every((flag) => flag === false)).toBe(true);
    const rowConflict = findConflicts([2, 2, 0, 0, 0, 0, 0, 0, 0], 3);
    expect(rowConflict[0]).toBe(true);
    expect(rowConflict[1]).toBe(true);
    expect(rowConflict.filter(Boolean)).toHaveLength(2);
    const colConflict = findConflicts([2, 0, 0, 0, 0, 0, 2, 0, 0], 3);
    expect(colConflict[0]).toBe(true);
    expect(colConflict[6]).toBe(true);
    expect(colConflict.filter(Boolean)).toHaveLength(2);
    const triple = findConflicts([1, 1, 1, 0, 0, 0, 0, 0, 0], 3);
    expect([triple[0], triple[1], triple[2]]).toEqual([true, true, true]);
    const cross = findConflicts([1, 0, 0, 1, 0, 0, 0, 0, 0], 3);
    expect([cross[0], cross[3]]).toEqual([true, true]);
  });

  it('checks Latin completeness and full puzzle solving', () => {
    expect(isLatinComplete(CUSTOM_SOLUTION, 3)).toBe(true);
    expect(isLatinComplete([1, 2, 3, 2, 3, 1, 3, 1, 0], 3)).toBe(false);
    expect(isLatinComplete([1, 1, 3, 2, 3, 1, 3, 1, 2], 3)).toBe(false);
    expect(isLatinComplete([1, 2], 3)).toBe(false);
    const puzzle = customPuzzle();
    expect(isSolved(puzzle, CUSTOM_SOLUTION)).toBe(true);
    const wrongLatin = [2, 3, 1, 3, 1, 2, 1, 2, 3];
    expect(isLatinComplete(wrongLatin, 3)).toBe(true);
    expect(isSolved(puzzle, wrongLatin)).toBe(false);
    expect(
      isSolved(
        puzzle,
        CUSTOM_SOLUTION.map((value, cell) => (cell === 8 ? 0 : value)),
      ),
    ).toBe(false);
  });
});

describe('KenKenEngine input, notes and undo', () => {
  it('starts empty and tracks selection', () => {
    const engine = new KenKenEngine({ puzzle: customPuzzle() });
    expect(engine.status).toBe('playing');
    expect(engine.selected).toBeNull();
    expect(engine.values).toEqual([0, 0, 0, 0, 0, 0, 0, 0, 0]);
    expect(engine.notes).toEqual([0, 0, 0, 0, 0, 0, 0, 0, 0]);
    expect(engine.hintsUsed).toBe(0);
    expect(engine.canUndo).toBe(false);
    expect(engine.elapsed(5000)).toBe(0);
    expect(engine.select(0)).toBe(true);
    expect(engine.select(0)).toBe(false);
    expect(engine.select(-1)).toBe(false);
    expect(engine.select(9)).toBe(false);
    expect(engine.select(null)).toBe(true);
    expect(engine.select(null)).toBe(false);
    expect(engine.selected).toBeNull();
  });

  it('moves the selection with bounds clamping', () => {
    const engine = new KenKenEngine({ puzzle: customPuzzle() });
    expect(engine.moveSelection(1, 0)).toBe(true);
    expect(engine.selected).toBe(0);
    expect(engine.moveSelection(-1, 0)).toBe(false);
    expect(engine.selected).toBe(0);
    expect(engine.moveSelection(0, 1)).toBe(true);
    expect(engine.selected).toBe(1);
    expect(engine.moveSelection(1, 0)).toBe(true);
    expect(engine.selected).toBe(4);
    expect(engine.moveSelection(1, 1)).toBe(true);
    expect(engine.selected).toBe(8);
    expect(engine.moveSelection(1, 1)).toBe(false);
    expect(engine.selected).toBe(8);
  });

  it('ignores input when nothing is selected or the value is out of range', () => {
    const engine = new KenKenEngine({ puzzle: customPuzzle() });
    expect(engine.input(1, 1000)).toEqual({ kind: 'ignored' });
    expect(engine.elapsed(2000)).toBe(0);
    engine.select(0);
    expect(engine.input(0, 1000)).toEqual({ kind: 'ignored' });
    expect(engine.input(4, 1000)).toEqual({ kind: 'ignored' });
    expect(engine.input(1.5, 1000)).toEqual({ kind: 'ignored' });
    expect(engine.values[0]).toBe(0);
    expect(engine.canUndo).toBe(false);
  });

  it('places values, toggles the same digit off, and detects conflicts', () => {
    const engine = new KenKenEngine({ puzzle: customPuzzle() });
    engine.select(0);
    const first = engine.input(3, 1000);
    expect(first).toMatchObject({
      kind: 'value',
      cell: 0,
      value: 3,
      previous: 0,
      conflict: false,
      won: false,
      cageCompleted: false,
      notesCleaned: 0,
    });
    expect(engine.values[0]).toBe(3);
    expect(engine.elapsed(1000)).toBe(0);
    expect(engine.elapsed(3000)).toBe(2000);
    expect(engine.conflicts().every((flag) => flag === false)).toBe(true);

    // Same digit again clears the cell.
    const toggled = engine.input(3, 3000);
    expect(toggled).toMatchObject({
      kind: 'value',
      cell: 0,
      value: 0,
      previous: 3,
      conflict: false,
    });
    expect(engine.values[0]).toBe(0);

    engine.input(2, 3100);
    engine.select(1);
    const conflict = engine.input(2, 3200);
    expect(conflict).toMatchObject({ kind: 'value', value: 2, conflict: true, won: false });
    const flags = engine.conflicts();
    expect(flags[0]).toBe(true);
    expect(flags[1]).toBe(true);
    expect(flags.filter(Boolean)).toHaveLength(2);

    // Erasing the duplicate clears the conflict.
    const erased = engine.erase(3300);
    expect(erased).toEqual({ kind: 'erased', cell: 1, hadValue: true, hadNotes: false });
    expect(engine.values[1]).toBe(0);
    expect(engine.conflicts().every((flag) => flag === false)).toBe(true);
    expect(engine.erase(3400)).toEqual({ kind: 'ignored' });
  });

  it('tracks cage completion and arithmetic satisfaction', () => {
    let puzzle = customPuzzle();
    // Give cage 0 a subtraction operation so we can also test an unsatisfied completion.
    const engine = new KenKenEngine({ puzzle });
    engine.select(0);
    let result = engine.input(1, 1000);
    expect(result).toMatchObject({ kind: 'value', cageCompleted: false });
    expect(engine.cageStates()[0]).toMatchObject({
      filled: 1,
      total: 2,
      complete: false,
      satisfied: false,
    });
    engine.select(1);
    result = engine.input(2, 1100);
    expect(result).toMatchObject({ kind: 'value', cageCompleted: true, conflict: false });
    expect(engine.cageStates()[0]).toEqual({
      filled: 2,
      total: 2,
      complete: true,
      satisfied: true,
    });

    // Overwrite cell 0 with a duplicate: cage becomes complete but unsatisfied (2+2 ≠ 3) and conflicts.
    engine.select(0);
    result = engine.input(2, 1200);
    expect(result).toMatchObject({ kind: 'value', previous: 1, value: 2, conflict: true });
    expect(engine.cageStates()[0]).toEqual({
      filled: 2,
      total: 2,
      complete: true,
      satisfied: false,
    });
    expect(engine.filledCount()).toBe(2);

    // A subtraction cage (cells 2 and 5, target 2) completes only when |a − b| = 2.
    puzzle = customPuzzle();
    const other = new KenKenEngine({ puzzle });
    other.select(2);
    other.input(3, 1000);
    other.select(5);
    expect(other.input(2, 1100)).toMatchObject({ cageCompleted: false, conflict: false });
    expect(other.cageStates()[1]).toMatchObject({ complete: true, satisfied: false });
  });

  it('supports notes, auto-cleans peer notes and erases them', () => {
    const engine = new KenKenEngine({ puzzle: customPuzzle() });
    expect(engine.notesMode).toBe(false);
    engine.setNotesMode(true);
    expect(engine.notesMode).toBe(true);

    engine.select(1);
    expect(engine.input(2, 1000)).toEqual({ kind: 'note', cell: 1, value: 2, added: true });
    expect(engine.input(3, 1010)).toEqual({ kind: 'note', cell: 1, value: 3, added: true });
    expect(engine.notes[1]).toBe((1 << 1) | (1 << 2));
    expect(engine.input(2, 1020)).toEqual({ kind: 'note', cell: 1, value: 2, added: false });
    expect(engine.notes[1]).toBe(1 << 2);
    expect(engine.values[1]).toBe(0);

    engine.select(3);
    engine.input(2, 1030);
    engine.select(4);
    engine.input(2, 1040);
    expect(engine.notes[3]).toBe(1 << 1);
    expect(engine.notes[4]).toBe(1 << 1);

    // Entering a real value clears the cell's notes and the digit's notes on row/column peers.
    engine.setNotesMode(false);
    engine.select(0);
    const placed = engine.input(2, 1050);
    expect(placed).toMatchObject({ kind: 'value', value: 2, notesCleaned: 1 });
    expect(engine.notes[1]).toBe(1 << 2); // only the note for digit 3 remains on cell 1
    expect(engine.notes[3]).toBe(0);
    expect(engine.notes[4]).toBe(1 << 1); // diagonal cell is not a peer

    // Notes mode ignores digits on filled cells.
    engine.setNotesMode(true);
    engine.select(0);
    expect(engine.input(1, 1060)).toEqual({ kind: 'ignored' });
    expect(engine.values[0]).toBe(2);

    // Erase removes notes from an empty cell.
    engine.select(4);
    expect(engine.erase(1070)).toEqual({
      kind: 'erased',
      cell: 4,
      hadValue: false,
      hadNotes: true,
    });
    expect(engine.notes[4]).toBe(0);
    expect(engine.erase(1080)).toEqual({ kind: 'ignored' });
  });

  it('undoes values, notes, erases and hints step by step', () => {
    const engine = new KenKenEngine({ puzzle: customPuzzle() });
    expect(engine.undo()).toBe(false);
    engine.setNotesMode(true);
    engine.select(0);
    engine.input(1, 1000);
    engine.setNotesMode(false);
    engine.select(0);
    engine.input(2, 1100);
    engine.select(1);
    engine.input(1, 1200); // conflict with cell 0
    expect(engine.canUndo).toBe(true);

    expect(engine.undo()).toBe(true);
    expect(engine.values).toEqual([2, 0, 0, 0, 0, 0, 0, 0, 0]);
    expect(engine.selected).toBe(1);
    expect(engine.undo()).toBe(true);
    expect(engine.values).toEqual([0, 0, 0, 0, 0, 0, 0, 0, 0]);
    expect(engine.notes[0]).toBe(1 << 0);
    expect(engine.undo()).toBe(true);
    expect(engine.notes[0]).toBe(0);
    expect(engine.canUndo).toBe(false);
    expect(engine.undo()).toBe(false);
  });

  it('hints fill the selected cell first, else the first mismatch, and are counted', () => {
    const engine = new KenKenEngine({ puzzle: customPuzzle() });
    engine.select(4);
    const first = engine.hint(1000);
    expect(first).toEqual({ cell: 4, value: 3, won: false });
    expect(engine.values[4]).toBe(3);
    expect(engine.hintsUsed).toBe(1);
    expect(engine.selected).toBe(4);

    // Undo also rewinds the hint counter.
    expect(engine.undo()).toBe(true);
    expect(engine.hintsUsed).toBe(0);
    expect(engine.values[4]).toBe(0);

    // Without a (mismatched) selection the first empty cell is filled.
    engine.select(null);
    expect(engine.hint(1100)).toEqual({ cell: 0, value: 1, won: false });
    expect(engine.values[0]).toBe(1);
    expect(engine.hintsUsed).toBe(1);

    // A selected wrong entry is corrected.
    engine.select(1);
    engine.input(1, 1200);
    expect(engine.values[1]).toBe(1);
    expect(engine.hint(1300)).toEqual({ cell: 1, value: 2, won: false });
    expect(engine.values[1]).toBe(2);
    expect(engine.hintsUsed).toBe(2);

    // Hinting until completion wins the puzzle.
    let last = null;
    for (let step = 0; step < 20 && engine.status === 'playing'; step += 1) {
      engine.select(null);
      last = engine.hint(1400 + step);
    }
    expect(last?.won).toBe(true);
    expect(engine.status).toBe('won');
    expect(engine.hintsUsed).toBe(9);
    expect(engine.hint(2000)).toBeNull();
  });
});

describe('KenKenEngine win, timer, pause and reset', () => {
  it('wins only when every cell is filled, Latin and cage-satisfied', () => {
    const engine = new KenKenEngine({ puzzle: customPuzzle() });
    const result = playSolution(engine, 1000, 100);
    expect(result.kind).toBe('value');
    if (result.kind === 'value') expect(result.won).toBe(true);
    expect(engine.status).toBe('won');
    expect(engine.conflicts().every((flag) => flag === false)).toBe(true);
    expect(engine.cageStates().every((state) => state.complete && state.satisfied)).toBe(true);
    expect(engine.values).toEqual(CUSTOM_SOLUTION);
    const finishedAt = engine.elapsed(5000);
    expect(finishedAt).toBe(engine.elapsed(999999));
    // Input is locked after winning.
    expect(engine.select(0)).toBe(false);
    expect(engine.input(1, 6000)).toEqual({ kind: 'ignored' });
    expect(engine.erase(6000)).toEqual({ kind: 'ignored' });
    expect(engine.undo()).toBe(false);
    expect(engine.hint(6000)).toBeNull();
    expect(engine.moveSelection(1, 0)).toBe(false);
    expect(engine.pause(6000)).toBe(false);
  });

  it('does not win on a full Latin square whose cages are unsatisfied', () => {
    const wrongLatin = [2, 3, 1, 3, 1, 2, 1, 2, 3];
    const engine = new KenKenEngine({ puzzle: customPuzzle() });
    let last = null as ReturnType<KenKenEngine['input']> | null;
    for (let cell = 0; cell < 9; cell += 1) {
      engine.select(cell);
      last = engine.input(wrongLatin[cell]!, 1000 + cell * 10);
      expect(last.kind === 'value' && last.conflict).toBe(false);
    }
    expect(last?.kind === 'value' && last.won).toBe(false);
    expect(engine.status).toBe('playing');
    expect(engine.filledCount()).toBe(9);
    expect(isLatinComplete(engine.values, 3)).toBe(true);
    expect(engine.cageStates().some((state) => state.complete && !state.satisfied)).toBe(true);
    expect(engine.hint(2000)?.won).toBe(false);
    // Eventually completing via hints wins.
    for (let step = 0; step < 20 && engine.status === 'playing'; step += 1) {
      engine.select(null);
      engine.hint(2100 + step);
    }
    expect(engine.status).toBe('won');
  });

  it('freezes the clock and locks input while paused', () => {
    const engine = new KenKenEngine({ puzzle: customPuzzle() });
    expect(engine.pause(500)).toBe(true);
    expect(engine.pause(600)).toBe(false);
    expect(engine.input(1, 700)).toEqual({ kind: 'ignored' });
    expect(engine.select(0)).toBe(false);
    expect(engine.erase(700)).toEqual({ kind: 'ignored' });
    expect(engine.hint(700)).toBeNull();
    expect(engine.moveSelection(1, 0)).toBe(false);
    expect(engine.undo()).toBe(false);
    expect(engine.elapsed(5000)).toBe(0);
    expect(engine.resume(5000)).toBe(true);
    expect(engine.resume(5100)).toBe(false);

    // Clock starts on the first action after resuming.
    expect(engine.select(0)).toBe(true);
    engine.input(1, 6000);
    expect(engine.elapsed(6000)).toBe(0);
    expect(engine.elapsed(8000)).toBe(2000);

    expect(engine.pause(8000)).toBe(true);
    expect(engine.selected).not.toBeNull();
    expect(engine.elapsed(20_000)).toBe(2000);
    expect(engine.input(2, 10_000)).toEqual({ kind: 'ignored' });
    expect(engine.select(1)).toBe(false);
    expect(engine.hint(10_000)).toBeNull();

    expect(engine.resume(20_000)).toBe(true);
    expect(engine.elapsed(23_000)).toBe(5000);
    engine.select(1);
    engine.input(2, 23_000);
    expect(engine.values[1]).toBe(2);
    expect(engine.elapsed(24_000)).toBe(6000);
  });

  it('resets entries, notes, hints, undo history and the clock', () => {
    const engine = new KenKenEngine({ puzzle: customPuzzle() });
    engine.setNotesMode(false);
    engine.select(0);
    engine.input(1, 1000);
    engine.select(1);
    engine.hint(2000);
    expect(engine.hintsUsed).toBe(1);
    expect(engine.canUndo).toBe(true);

    engine.reset();
    expect(engine.values).toEqual([0, 0, 0, 0, 0, 0, 0, 0, 0]);
    expect(engine.notes).toEqual([0, 0, 0, 0, 0, 0, 0, 0, 0]);
    expect(engine.hintsUsed).toBe(0);
    expect(engine.selected).toBeNull();
    expect(engine.status).toBe('playing');
    expect(engine.canUndo).toBe(false);
    expect(engine.elapsed(3000)).toBe(0);
    expect(engine.undo()).toBe(false);

    // Clock restarts cleanly on the next action after reset.
    engine.select(0);
    engine.input(1, 5000);
    expect(engine.elapsed(6000)).toBe(1000);

    // Resetting a won game makes it playable again.
    const solved = new KenKenEngine({ puzzle: customPuzzle() });
    playSolution(solved, 1000);
    expect(solved.status).toBe('won');
    solved.reset();
    expect(solved.status).toBe('playing');
    expect(solved.filledCount()).toBe(0);
    expect(solved.select(0)).toBe(true);
  });
});

describe('progress restore and persistence', () => {
  it('snapshots and restores a round in progress', () => {
    const puzzle = generatePuzzle('easy', 5000);
    const engine = new KenKenEngine({ puzzle });
    engine.setNotesMode(true);
    engine.select(0);
    engine.input(2, 1000);
    engine.setNotesMode(false);
    engine.select(1);
    engine.input(puzzle.solution[1]!, 2000);
    engine.select(2);
    engine.hint(3000);
    const snapshot = engine.progress(4000);
    expect(snapshot).toMatchObject({
      difficulty: 'easy',
      seed: puzzle.seed,
      hintsUsed: 1,
      elapsedMs: 3000,
      status: 'playing',
    });
    expect(snapshot.values.length).toBe(16);
    expect(snapshot.notes.length).toBe(16);

    const restored = new KenKenEngine({ puzzle, restore: snapshot, now: 10_000 });
    expect(restored.values).toEqual(engine.values);
    expect(restored.notes).toEqual(engine.notes);
    expect(restored.hintsUsed).toBe(1);
    expect(restored.selected).toBeNull();
    expect(restored.canUndo).toBe(false);
    expect(restored.elapsed(10_000)).toBe(3000);
    expect(restored.elapsed(12_000)).toBe(5000);
    // The restored engine keeps accepting input.
    restored.select(3);
    restored.input(1, 12_000);
    expect(restored.values[3]).toBe(1);

    // A snapshot taken while paused resumes with a frozen clock.
    const paused = new KenKenEngine({ puzzle });
    paused.select(0);
    paused.input(1, 1000);
    paused.pause(2000);
    const pausedSnapshot = paused.progress(50_000);
    expect(pausedSnapshot.elapsedMs).toBe(1000);
    const resumed = new KenKenEngine({ puzzle, restore: pausedSnapshot, now: 60_000 });
    expect(resumed.elapsed(61_000)).toBe(2000);
  });

  it('restores won snapshots only when the grid really is solved', () => {
    const puzzle = customPuzzle();
    const solved = new KenKenEngine({ puzzle });
    playSolution(solved, 1000);
    const wonSnapshot = solved.progress(5000);
    expect(wonSnapshot.status).toBe('won');
    const restored = new KenKenEngine({ puzzle, restore: wonSnapshot, now: 9000 });
    expect(restored.status).toBe('won');
    expect(restored.elapsed(99_999)).toBe(restored.elapsed(9000));

    const notSolved = new KenKenEngine({
      puzzle,
      restore: { ...wonSnapshot, values: [0, 0, 0, 0, 0, 0, 0, 0, 0] },
      now: 9000,
    });
    expect(notSolved.status).toBe('playing');
  });

  it('sanitizes garbage inside restored snapshots', () => {
    const puzzle = customPuzzle();
    const engine = new KenKenEngine({
      puzzle,
      restore: {
        difficulty: 'easy',
        seed: 7,
        values: [9, -1, 1.5, 2, 3, 1, 3, 1, 2],
        notes: [-1, 999, 0, 2, 0, 0, 0, 0, 0] as number[],
        elapsedMs: Number.NaN,
        hintsUsed: -3,
        status: 'won',
      },
      now: 1000,
    });
    expect(engine.values).toEqual([0, 0, 0, 2, 3, 1, 3, 1, 2]);
    expect(engine.notes[0]).toBe(0);
    expect(engine.notes[1]).toBe(999 & ((1 << 3) - 1));
    expect(engine.notes[3]).toBe(2);
    expect(engine.hintsUsed).toBe(0);
    // Elapsed time was invalid so it starts from zero; the restored entries restart the clock.
    expect(engine.elapsed(1000)).toBe(0);
    expect(engine.elapsed(2000)).toBe(1000);
    expect(engine.status).toBe('playing');

    // Mismatched lengths are ignored entirely.
    const untouched = new KenKenEngine({
      puzzle,
      restore: {
        difficulty: 'easy',
        seed: 7,
        values: [1, 2],
        notes: [],
        elapsedMs: 50,
        hintsUsed: 1,
        status: 'playing',
      },
    });
    expect(untouched.values.every((value) => value === 0)).toBe(true);
    expect(untouched.elapsed(1000)).toBe(0);
  });

  it('sanitizes stored progress objects', () => {
    expect(sanitizeProgress(null)).toBeNull();
    expect(sanitizeProgress('nope')).toBeNull();
    expect(sanitizeProgress({ difficulty: 'expert', seed: 1, values: [] })).toBeNull();
    expect(sanitizeProgress({ difficulty: 'easy', seed: 'x', values: [] })).toBeNull();
    expect(sanitizeProgress({ difficulty: 'easy', seed: 1, values: [1, 2, 3] })).toBeNull();
    expect(
      sanitizeProgress({ difficulty: 'hard', seed: 1, values: new Array(16).fill(0) }),
    ).toBeNull();

    const values = new Array<number>(16).fill(0);
    values[0] = 3;
    values[1] = 99;
    values[2] = -2;
    values[3] = 1.5;
    values[4] = 'x' as unknown as number;
    const raw = {
      difficulty: 'easy',
      seed: -12.7,
      values,
      notes: [1, 999, -4, 'bad', 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
      elapsedMs: 12_345.9,
      hintsUsed: 2.5,
      status: 'bogus',
    };
    const clean = sanitizeProgress(raw);
    expect(clean).not.toBeNull();
    expect(clean!.difficulty).toBe('easy');
    expect(clean!.seed).toBe(normalizeSeed(-12.7));
    expect(clean!.values.slice(0, 5)).toEqual([3, 0, 0, 0, 0]);
    expect(clean!.values).toHaveLength(16);
    expect(clean!.notes[0]).toBe(1);
    expect(clean!.notes[1]).toBe(999 & 0b1111);
    expect(clean!.notes[2]).toBe(0);
    expect(clean!.notes[3]).toBe(0);
    expect(clean!.elapsedMs).toBe(12_345);
    expect(clean!.hintsUsed).toBe(0);
    expect(clean!.status).toBe('playing');

    const won = sanitizeProgress({
      difficulty: 'standard',
      seed: 42,
      values: new Array(36).fill(1),
      notes: 'broken',
      elapsedMs: -50,
      hintsUsed: 4,
      status: 'won',
    });
    expect(won).not.toBeNull();
    expect(won!.notes).toEqual(new Array(36).fill(0));
    expect(won!.elapsedMs).toBe(0);
    expect(won!.hintsUsed).toBe(4);
    expect(won!.status).toBe('won');

    // Sanitized values can be stored again without losing shape.
    const again = sanitizeProgress(JSON.parse(JSON.stringify(clean)));
    expect(again).toEqual(clean);
  });

  it('sanitizes best times and settings, and evaluates new records', () => {
    expect(sanitizeBestTimes(null)).toEqual({});
    expect(sanitizeBestTimes([1, 2])).toEqual({});
    expect(
      sanitizeBestTimes({
        easy: { timeMs: 12_000.8, hints: 2.9 },
        standard: 30_000,
        hard: { timeMs: -5, hints: 0 },
        unknown: 99,
      }),
    ).toEqual({
      easy: { timeMs: 12_000, hints: 2 },
      standard: { timeMs: 30_000, hints: 0 },
    });
    expect(sanitizeBestTimes({ easy: { timeMs: Number.NaN }, standard: { hints: 2 } })).toEqual({});
    expect(sanitizeBestTimes({ easy: { timeMs: 1000, hints: -3 } })).toEqual({
      easy: { timeMs: 1000, hints: 0 },
    });

    const empty = {};
    const first = evaluateBest(empty, 'easy', 90_000, 1);
    expect(first).toEqual({
      best: { easy: { timeMs: 90_000, hints: 1 } },
      newBest: true,
      previousMs: null,
      bestMs: 90_000,
    });
    expect(empty).toEqual({}); // input is not mutated

    const slower = evaluateBest(first.best, 'easy', 120_000, 0);
    expect(slower.newBest).toBe(false);
    expect(slower.bestMs).toBe(90_000);
    expect(slower.previousMs).toBe(90_000);
    expect(slower.best).toEqual(first.best);

    const tie = evaluateBest(first.best, 'easy', 90_000, 0);
    expect(tie.newBest).toBe(false);

    const faster = evaluateBest(first.best, 'easy', 60_000.9, 0);
    expect(faster.newBest).toBe(true);
    expect(faster.bestMs).toBe(60_000);
    expect(faster.best.easy).toEqual({ timeMs: 60_000, hints: 0 });

    const otherDifficulty = evaluateBest(faster.best, 'hard', 5_000, 3);
    expect(otherDifficulty.newBest).toBe(true);
    expect(otherDifficulty.best.easy).toEqual({ timeMs: 60_000, hints: 0 });
    expect(otherDifficulty.best.hard).toEqual({ timeMs: 5_000, hints: 3 });

    const weird = evaluateBest(otherDifficulty.best, 'standard', Number.NaN, -2);
    expect(weird.newBest).toBe(true);
    expect(weird.bestMs).toBe(0);
    expect(weird.best.standard).toEqual({ timeMs: 0, hints: 0 });
  });

  it('sanitizes the notes-mode setting', () => {
    expect(sanitizeSettings(null)).toEqual({ notesMode: false });
    expect(sanitizeSettings('true')).toEqual({ notesMode: false });
    expect(sanitizeSettings({})).toEqual({ notesMode: false });
    expect(sanitizeSettings({ notesMode: 'yes' })).toEqual({ notesMode: false });
    expect(sanitizeSettings({ notesMode: true })).toEqual({ notesMode: true });
    expect(sanitizeSettings({ notesMode: false, extra: 1 })).toEqual({ notesMode: false });
  });
});

describe('generated puzzles with the engine', () => {
  it('can be completed through hints on every difficulty', () => {
    for (const difficulty of DIFFICULTY_IDS) {
      const puzzle = generatePuzzle(difficulty, 9001);
      const engine = new KenKenEngine({ puzzle });
      let guard = 0;
      while (engine.status === 'playing' && guard < 100) {
        engine.select(null);
        engine.hint(1000 + guard * 10);
        guard += 1;
      }
      expect(engine.status).toBe('won');
      expect(engine.values).toEqual(puzzle.solution);
      expect(engine.hintsUsed).toBe(puzzle.size * puzzle.size);
      expect(isSolved(puzzle, engine.values)).toBe(true);
    }
  });

  it('tracks finished time and best records through a full generated round', () => {
    const puzzle = generatePuzzle('easy', 2024);
    const engine = new KenKenEngine({ puzzle });
    let now = 1000;
    for (let cell = 0; cell < engine.total; cell += 1) {
      engine.select(cell);
      now += 2500;
      engine.input(puzzle.solution[cell]!, now);
    }
    expect(engine.status).toBe('won');
    const timeMs = engine.elapsed(now + 5000);
    expect(timeMs).toBe((engine.total - 1) * 2500);
    const evaluation = evaluateBest(sanitizeBestTimes({}), 'easy', timeMs, engine.hintsUsed);
    expect(evaluation.newBest).toBe(true);
    expect(evaluation.bestMs).toBe(timeMs);
  });
});
