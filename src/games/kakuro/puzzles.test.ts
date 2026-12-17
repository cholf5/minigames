import { describe, expect, it } from 'vitest';
import {
  KakuroEngine,
  analyzeSpec,
  extractSegments,
  hasUniqueSolution,
  isSolved,
  solvePuzzle,
  validatePuzzle,
  type DifficultyId,
} from './engine';
import { PUZZLES, PUZZLE_COUNTS, findPuzzle, getPuzzleAt, getPuzzlePool } from './puzzles';

const DIFFICULTY_IDS: DifficultyId[] = ['easy', 'standard', 'hard'];
const SIZES: Record<DifficultyId, number> = { easy: 5, standard: 6, hard: 7 };

describe('built-in puzzle pool', () => {
  it('ships eight fixed puzzles per difficulty', () => {
    expect(PUZZLE_COUNTS).toEqual({ easy: 8, standard: 8, hard: 8 });
    for (const difficulty of DIFFICULTY_IDS) {
      const pool = getPuzzlePool(difficulty);
      expect(pool).toHaveLength(8);
      expect(PUZZLE_COUNTS[difficulty]).toBe(pool.length);
      expect(new Set(pool.map((puzzle) => puzzle.id)).size).toBe(pool.length);
    }
  });

  it('keeps ids unique across the whole catalogue and prefixed by difficulty', () => {
    const ids: string[] = [];
    for (const difficulty of DIFFICULTY_IDS) {
      getPuzzlePool(difficulty).forEach((puzzle, index) => {
        expect(puzzle.id).toBe(`${difficulty}-${index + 1}`);
        expect(puzzle.difficulty).toBe(difficulty);
        ids.push(puzzle.id);
      });
    }
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('every built-in puzzle is structurally valid with segments of at least two cells', () => {
    for (const difficulty of DIFFICULTY_IDS) {
      for (const puzzle of getPuzzlePool(difficulty)) {
        expect(validatePuzzle(puzzle)).toEqual([]);
        expect(puzzle.size).toBe(SIZES[difficulty]);
        expect(puzzle.layout).toHaveLength(puzzle.size);
        for (const row of puzzle.layout) expect(row).toMatch(/^[#.]+$/);
        // Border row/column are clue cells, and every white cell sits in two segments.
        expect(puzzle.layout[0]).toBe('#'.repeat(puzzle.size));
        for (const row of puzzle.layout) expect(row[0]).toBe('#');
        const analysis = analyzeSpec(puzzle);
        expect(analysis.errors).toEqual([]);
        for (const segment of analysis.segments) {
          expect(segment.cells.length).toBeGreaterThanOrEqual(2);
          expect(segment.cells.length).toBeLessThanOrEqual(9);
          expect(segment.clue).toBeGreaterThan(0);
          expect(
            puzzle.layout[Math.floor(segment.clueCell / puzzle.size)]![
              segment.clueCell % puzzle.size
            ],
          ).toBe('#');
        }
        for (const cell of analysis.whiteCells) {
          const touching = analysis.segments.filter((segment) => segment.cells.includes(cell));
          expect(touching.some((segment) => segment.direction === 'across')).toBe(true);
          expect(touching.some((segment) => segment.direction === 'down')).toBe(true);
        }
      }
    }
  });

  it('every built-in puzzle has a unique solution matching the stored solution', () => {
    for (const difficulty of DIFFICULTY_IDS) {
      for (const puzzle of getPuzzlePool(difficulty)) {
        expect(hasUniqueSolution(puzzle)).toBe(true);
        const solved = solvePuzzle(puzzle, 2);
        expect(solved.count).toBe(1);
        expect(solved.solution).toEqual(puzzle.solution);
        expect(isSolved(puzzle, puzzle.solution)).toBe(true);
        // Every clue equals the sum of its segment in the stored solution.
        for (const segment of extractSegments(puzzle)) {
          let sum = 0;
          let mask = 0;
          for (const cell of segment.cells) {
            const value = puzzle.solution[cell]!;
            expect(value).toBeGreaterThanOrEqual(1);
            expect(value).toBeLessThanOrEqual(9);
            const bit = 1 << (value - 1);
            expect(mask & bit).toBe(0);
            mask |= bit;
            sum += value;
          }
          expect(sum).toBe(segment.clue);
        }
        for (let index = 0; index < puzzle.size * puzzle.size; index += 1) {
          const white =
            puzzle.layout[Math.floor(index / puzzle.size)]![index % puzzle.size] === '.';
          if (white) expect(puzzle.solution[index]).toBeGreaterThanOrEqual(1);
          else expect(puzzle.solution[index]).toBe(0);
        }
      }
    }
  });

  it('every built-in puzzle is won through the engine by entering its solution', () => {
    for (const difficulty of DIFFICULTY_IDS) {
      for (const puzzle of getPuzzlePool(difficulty)) {
        const engine = new KakuroEngine({ puzzle });
        const total = puzzle.size * puzzle.size;
        let last: ReturnType<KakuroEngine['input']> = { kind: 'ignored' };
        let cellsEntered = 0;
        for (let cell = 0; cell < total; cell += 1) {
          if (puzzle.layout[Math.floor(cell / puzzle.size)]![cell % puzzle.size] !== '.') continue;
          expect(engine.select(cell)).toBe(true);
          last = engine.input(puzzle.solution[cell]!, 1000 + cellsEntered);
          cellsEntered += 1;
          if (cellsEntered < engine.whiteTotal) {
            expect(last.kind === 'value' && last.won).toBe(false);
          }
        }
        expect(last).toMatchObject({ kind: 'value', won: true });
        expect(engine.status).toBe('won');
        expect(engine.values).toEqual(puzzle.solution);
        expect(engine.conflicts().some(Boolean)).toBe(false);
        expect(engine.filledCount()).toBe(engine.whiteTotal);
        for (const status of engine.segmentStatus()) {
          expect(status.complete).toBe(true);
          expect(status.satisfied).toBe(true);
          expect(status.violated).toBe(false);
        }
      }
    }
  });

  it('pools contain distinct layouts and clue sets', () => {
    for (const difficulty of DIFFICULTY_IDS) {
      const pool = getPuzzlePool(difficulty);
      const layouts = pool.map((puzzle) => puzzle.layout.join('|'));
      const clues = pool.map((puzzle) => JSON.stringify([puzzle.across, puzzle.down]));
      expect(new Set(layouts).size).toBe(pool.length);
      expect(new Set(clues).size).toBe(pool.length);
    }
  });

  it('difficulty pools grow in board size and white cell count', () => {
    const whites = (difficulty: DifficultyId): number =>
      Math.min(...PUZZLES[difficulty].map((puzzle) => analyzeSpec(puzzle).whiteCells.length));
    expect(SIZES.easy).toBeLessThan(SIZES.standard);
    expect(SIZES.standard).toBeLessThan(SIZES.hard);
    expect(whites('easy')).toBeLessThan(whites('standard'));
    expect(whites('standard')).toBeLessThan(whites('hard'));
    for (const difficulty of DIFFICULTY_IDS) {
      for (const puzzle of PUZZLES[difficulty]) {
        const count = analyzeSpec(puzzle).whiteCells.length;
        if (difficulty === 'easy') expect(count).toBeGreaterThanOrEqual(8);
        if (difficulty === 'standard') expect(count).toBeGreaterThanOrEqual(11);
        if (difficulty === 'hard') expect(count).toBeGreaterThanOrEqual(16);
      }
    }
  });

  it('getPuzzleAt wraps bad indices to the first puzzle', () => {
    const pool = getPuzzlePool('standard');
    expect(getPuzzleAt('standard', 0)).toBe(pool[0]);
    expect(getPuzzleAt('standard', 7)).toBe(pool[7]);
    expect(getPuzzleAt('standard', -1)).toBe(pool[0]);
    expect(getPuzzleAt('standard', 8)).toBe(pool[0]);
    expect(getPuzzleAt('standard', 2.5)).toBe(pool[0]);
    expect(getPuzzleAt('standard', Number.NaN)).toBe(pool[0]);
  });

  it('findPuzzle looks up puzzles by difficulty and id', () => {
    expect(findPuzzle('hard', 'hard-3')).toEqual({ puzzle: PUZZLES.hard[2], index: 2 });
    expect(findPuzzle('easy', 'hard-3')).toBeNull();
    expect(findPuzzle('easy', 'nope')).toBeNull();
    expect(findPuzzle('easy', '')).toBeNull();
  });
});
