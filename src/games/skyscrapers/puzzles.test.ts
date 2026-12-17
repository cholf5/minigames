import { describe, expect, it } from 'vitest';
import {
  SkyscrapersEngine,
  clueLineCells,
  cluesForSolution,
  hasUniqueSolution,
  isSolved,
  solvePuzzle,
  validatePuzzle,
  visibleCount,
  type ClueSide,
  type DifficultyId,
} from './engine';
import { PUZZLES, PUZZLE_COUNTS, findPuzzle, getPuzzleAt, getPuzzlePool } from './puzzles';

const DIFFICULTY_IDS: DifficultyId[] = ['easy', 'standard', 'hard'];
const SIDES: ClueSide[] = ['top', 'bottom', 'left', 'right'];
const SIZES: Record<DifficultyId, number> = { easy: 4, standard: 5, hard: 6 };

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

  it('every built-in puzzle is valid, uniquely solvable and clued on every edge', () => {
    for (const difficulty of DIFFICULTY_IDS) {
      for (const puzzle of getPuzzlePool(difficulty)) {
        expect(validatePuzzle(puzzle)).toEqual([]);
        expect(puzzle.size).toBe(SIZES[difficulty]);
        expect(puzzle.solution).toHaveLength(puzzle.size * puzzle.size);
        const computed = cluesForSolution(puzzle.solution, puzzle.size);
        for (const side of SIDES) {
          expect(puzzle.clues[side]).toHaveLength(puzzle.size);
          expect(puzzle.clues[side].filter((value) => value > 0).length).toBeGreaterThanOrEqual(1);
          for (let index = 0; index < puzzle.size; index += 1) {
            const clue = puzzle.clues[side][index]!;
            expect(Number.isInteger(clue)).toBe(true);
            expect(clue).toBeGreaterThanOrEqual(0);
            expect(clue).toBeLessThanOrEqual(puzzle.size);
            if (clue > 0) expect(clue).toBe(computed[side][index]);
          }
        }
        expect(hasUniqueSolution(puzzle)).toBe(true);
        const solved = solvePuzzle(puzzle, 2);
        expect(solved.count).toBe(1);
        expect(solved.solution).toEqual(puzzle.solution);
        expect(isSolved(puzzle, puzzle.solution)).toBe(true);
        for (const side of SIDES) {
          for (let index = 0; index < puzzle.size; index += 1) {
            const line = clueLineCells(side, index, puzzle.size).map(
              (cell) => puzzle.solution[cell]!,
            );
            expect(visibleCount(line)).toBe(computed[side][index]);
          }
        }
      }
    }
  });

  it('every built-in puzzle is won through the engine by entering its solution', () => {
    for (const difficulty of DIFFICULTY_IDS) {
      for (const puzzle of getPuzzlePool(difficulty)) {
        const engine = new SkyscrapersEngine({ puzzle });
        const total = puzzle.size * puzzle.size;
        let last: ReturnType<SkyscrapersEngine['input']> = { kind: 'ignored' };
        for (let cell = 0; cell < total; cell += 1) {
          engine.select(cell);
          last = engine.input(puzzle.solution[cell]!, 1000 + cell);
        }
        expect(last).toMatchObject({ kind: 'value', cell: total - 1, won: true });
        expect(engine.status).toBe('won');
        expect(engine.values).toEqual(puzzle.solution);
        expect(engine.conflicts().some(Boolean)).toBe(false);
        const status = engine.clueStatus();
        for (const side of SIDES) {
          for (let index = 0; index < puzzle.size; index += 1) {
            const slot = status[side][index]!;
            expect(slot.complete).toBe(true);
            if (slot.clue > 0) {
              expect(slot.satisfied).toBe(true);
              expect(slot.violated).toBe(false);
            }
          }
        }
      }
    }
  });

  it('pools contain distinct clue sets', () => {
    for (const difficulty of DIFFICULTY_IDS) {
      const keys = getPuzzlePool(difficulty).map((puzzle) => JSON.stringify(puzzle.clues));
      expect(new Set(keys).size).toBe(keys.length);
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
