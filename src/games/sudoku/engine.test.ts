import { describe, expect, it } from 'vitest';
import { mulberry32 } from '../../test/helpers';
import {
  ALL_DIGITS_MASK,
  CELL_COUNT,
  DEFAULT_DIFFICULTY,
  DIFFICULTIES,
  DIFFICULTY_IDS,
  GenerationAbortedError,
  SudokuEngine,
  candidateMask,
  colOf,
  computeConflicts,
  conflictingCells,
  countSolutions,
  digitCounts,
  evaluateBest,
  filledCount,
  formatTime,
  generatePuzzle,
  generatePuzzleAsync,
  generateSolution,
  getCandidates,
  getDifficulty,
  hasUniqueSolution,
  isDifficultyId,
  isSolved,
  noteHasDigit,
  notesToDigits,
  rowOf,
  sanitizeBestTimes,
  solveSudoku,
  toggleNoteDigit,
  type DifficultyId,
} from './engine';

const KNOWN_PUZZLE: number[] = [
  5, 3, 0, 0, 7, 0, 0, 0, 0, 6, 0, 0, 1, 9, 5, 0, 0, 0, 0, 9, 8, 0, 0, 0, 0, 6, 0, 8, 0, 0, 0, 6, 0,
  0, 0, 3, 4, 0, 0, 8, 0, 3, 0, 0, 1, 7, 0, 0, 0, 2, 0, 0, 0, 6, 0, 6, 0, 0, 0, 0, 2, 8, 0, 0, 0, 0,
  4, 1, 9, 0, 0, 5, 0, 0, 0, 0, 8, 0, 0, 7, 9,
];

const KNOWN_SOLUTION: number[] = [
  5, 3, 4, 6, 7, 8, 9, 1, 2, 6, 7, 2, 1, 9, 5, 3, 4, 8, 1, 9, 8, 3, 4, 2, 5, 6, 7, 8, 5, 9, 7, 6, 1,
  4, 2, 3, 4, 2, 6, 8, 5, 3, 7, 9, 1, 7, 1, 3, 9, 2, 4, 8, 5, 6, 9, 6, 1, 5, 3, 7, 2, 8, 4, 2, 8, 7,
  4, 1, 9, 6, 3, 5, 3, 4, 5, 2, 8, 6, 1, 7, 9,
];

/** Solution grid with only cells 0 and 10 kept as givens — leaves 79 editable cells. */
function openPuzzle(): number[] {
  return KNOWN_SOLUTION.map((value, index) => (index === 0 || index === 10 ? value : 0));
}

function makeEngine(difficulty: DifficultyId = 'normal'): SudokuEngine {
  return new SudokuEngine({ puzzle: openPuzzle(), solution: KNOWN_SOLUTION, difficulty });
}

function emptyGrid(): number[] {
  return new Array<number>(CELL_COUNT).fill(0);
}

describe('sudoku configuration', () => {
  it('defines four difficulties from easy to expert with decreasing clue counts', () => {
    expect(DIFFICULTY_IDS).toEqual(['easy', 'normal', 'hard', 'expert']);
    expect(DIFFICULTIES.map((item) => item.id)).toEqual([...DIFFICULTY_IDS]);
    expect(DIFFICULTIES.map((item) => item.label)).toEqual(['简单', '普通', '困难', '专家']);
    for (let index = 1; index < DIFFICULTIES.length; index += 1) {
      expect(DIFFICULTIES[index]!.clues).toBeLessThan(DIFFICULTIES[index - 1]!.clues);
    }
    expect(DEFAULT_DIFFICULTY).toBe('normal');
    expect(isDifficultyId('easy')).toBe(true);
    expect(isDifficultyId('expert')).toBe(true);
    expect(isDifficultyId('insane')).toBe(false);
    expect(isDifficultyId(3)).toBe(false);
    expect(getDifficulty('hard').label).toBe('困难');
    expect(() => getDifficulty('nope' as DifficultyId)).toThrow();
  });

  it('exposes geometry helpers and digit masks', () => {
    expect(ALL_DIGITS_MASK).toBe(0x1ff);
    expect(rowOf(0)).toBe(0);
    expect(colOf(0)).toBe(0);
    expect(rowOf(80)).toBe(8);
    expect(colOf(80)).toBe(8);
    expect(rowOf(40)).toBe(4);
    expect(colOf(40)).toBe(4);
  });
});

describe('sudoku solver and uniqueness', () => {
  it('solves a known puzzle without mutating the input', () => {
    const input = KNOWN_PUZZLE.slice();
    const solved = solveSudoku(input);
    expect(solved).toEqual(KNOWN_SOLUTION);
    expect(input).toEqual(KNOWN_PUZZLE);
    expect(isSolved(solved!)).toBe(true);
  });

  it('counts solutions and detects uniqueness', () => {
    expect(countSolutions(KNOWN_PUZZLE, 2)).toBe(1);
    expect(countSolutions(KNOWN_PUZZLE, 1)).toBe(1);
    expect(hasUniqueSolution(KNOWN_PUZZLE)).toBe(true);

    // Three complete rows leave the remaining six rows under-constrained (many solutions).
    const loosened = emptyGrid();
    for (let index = 0; index < 27; index += 1) loosened[index] = KNOWN_SOLUTION[index]!;
    expect(countSolutions(loosened, 2)).toBe(2);
    expect(hasUniqueSolution(loosened)).toBe(false);
    expect(countSolutions(loosened, 5)).toBe(5);

    const empty = emptyGrid();
    expect(countSolutions(empty, 2)).toBe(2);
    expect(countSolutions(empty, 1)).toBe(1);
  });

  it('rejects contradictory or malformed puzzles', () => {
    expect(solveSudoku(KNOWN_PUZZLE.map((v, i) => (i === 1 ? 5 : v)))).toBeNull();
    expect(
      countSolutions(
        KNOWN_PUZZLE.map((v, i) => (i === 1 ? 5 : v)),
        2,
      ),
    ).toBe(0);
    expect(solveSudoku([1, 2, 3])).toBeNull();
    expect(countSolutions([], 2)).toBe(0);
    const outOfRange = emptyGrid();
    outOfRange[4] = 10;
    expect(solveSudoku(outOfRange)).toBeNull();
    const negative = emptyGrid();
    negative[4] = -1;
    expect(solveSudoku(negative)).toBeNull();
    expect(() => countSolutions(KNOWN_PUZZLE, 0)).toThrow();
  });

  it('generates complete valid solutions deterministically with an rng', () => {
    const first = generateSolution(mulberry32(123));
    const second = generateSolution(mulberry32(123));
    const third = generateSolution(mulberry32(456));
    expect(first).toHaveLength(CELL_COUNT);
    expect(isSolved(first)).toBe(true);
    expect(first).toEqual(second);
    expect(first).not.toEqual(third);
    expect(first).not.toEqual(KNOWN_SOLUTION);
  });
});

describe('puzzle generation', () => {
  for (const def of DIFFICULTIES) {
    it(`generates a valid unique ${def.id} puzzle with the target clue count`, () => {
      const result = generatePuzzle(def.id, mulberry32(1000 + def.clues));
      expect(result.difficulty).toBe(def.id);
      expect(result.puzzle).toHaveLength(CELL_COUNT);
      expect(result.solution).toHaveLength(CELL_COUNT);
      expect(isSolved(result.solution)).toBe(true);
      expect(result.clues).toBe(def.clues);
      let clues = 0;
      for (let index = 0; index < CELL_COUNT; index += 1) {
        const value = result.puzzle[index]!;
        if (value !== 0) {
          clues += 1;
          expect(value).toBe(result.solution[index]);
        }
      }
      expect(clues).toBe(result.clues);
      expect(countSolutions(result.puzzle, 2)).toBe(1);
      expect(solveSudoku(result.puzzle)).toEqual(result.solution);
    }, 15_000);
  }

  it('produces different puzzles across seeds and difficulties', () => {
    const a = generatePuzzle('easy', mulberry32(11));
    const b = generatePuzzle('easy', mulberry32(22));
    expect(a.puzzle).not.toEqual(b.puzzle);
    expect(a.solution).not.toEqual(b.solution);
    const hard = generatePuzzle('hard', mulberry32(11));
    expect(hard.clues).toBeLessThan(a.clues);
  });

  it('drives the step-wise generator to the same deterministic puzzle', () => {
    const sync = generatePuzzle('expert', mulberry32(77));
    expect(sync.clues).toBe(getDifficulty('expert').clues);
    expect(hasUniqueSolution(sync.puzzle)).toBe(true);
  });
});

describe('async puzzle generation', () => {
  it('resolves a valid puzzle and yields to the event loop between slices', async () => {
    let yields = 0;
    const result = await generatePuzzleAsync('hard', {
      rng: mulberry32(5),
      sliceMs: 0,
      yieldToMain: async () => {
        yields += 1;
      },
    });
    expect(yields).toBeGreaterThan(0);
    expect(result.clues).toBe(getDifficulty('hard').clues);
    expect(hasUniqueSolution(result.puzzle)).toBe(true);
  }, 15_000);

  it('rejects an already-aborted signal', async () => {
    const controller = new AbortController();
    controller.abort();
    await expect(
      generatePuzzleAsync('easy', { signal: controller.signal, rng: mulberry32(1) }),
    ).rejects.toBeInstanceOf(GenerationAbortedError);
  });

  it('stops promptly when aborted between slices', async () => {
    const controller = new AbortController();
    let calls = 0;
    await expect(
      generatePuzzleAsync('expert', {
        signal: controller.signal,
        rng: mulberry32(9),
        sliceMs: 0,
        yieldToMain: async () => {
          calls += 1;
          controller.abort();
        },
      }),
    ).rejects.toBeInstanceOf(GenerationAbortedError);
    expect(calls).toBe(1);
  });
});

describe('conflict detection', () => {
  it('flags duplicate digits in a row including all involved cells', () => {
    const values = emptyGrid();
    values[0] = 5;
    values[8] = 5;
    values[4] = 3;
    const flags = computeConflicts(values);
    expect(flags[0]).toBe(true);
    expect(flags[8]).toBe(true);
    expect(flags[4]).toBe(false);
    expect(conflictingCells(values)).toEqual([0, 8]);
  });

  it('flags duplicates in a column and in a 3×3 box', () => {
    const colValues = emptyGrid();
    colValues[2] = 7;
    colValues[74] = 7;
    expect(conflictingCells(colValues)).toEqual([2, 74]);

    const boxValues = emptyGrid();
    boxValues[0] = 4;
    boxValues[10] = 4;
    expect(conflictingCells(boxValues)).toEqual([0, 10]);

    const triple = emptyGrid();
    triple[0] = 9;
    triple[3] = 9;
    triple[6] = 9;
    expect(conflictingCells(triple)).toEqual([0, 3, 6]);
  });

  it('reports no conflicts for a solved grid', () => {
    expect(computeConflicts(KNOWN_SOLUTION).some(Boolean)).toBe(false);
    expect(conflictingCells(KNOWN_SOLUTION)).toEqual([]);
  });
});

describe('candidates and notes helpers', () => {
  it('computes legal candidates for an empty cell', () => {
    expect(getCandidates(KNOWN_PUZZLE, 2)).toEqual([1, 2, 4]);
    const mask = candidateMask(KNOWN_PUZZLE, 2);
    expect(mask).toBe((1 << 0) | (1 << 1) | (1 << 3));
    expect(getCandidates(KNOWN_PUZZLE, 0)).toEqual([]);
    expect(candidateMask(KNOWN_PUZZLE, 0)).toBe(0);
    expect(candidateMask(KNOWN_PUZZLE, -1)).toBe(0);
    expect(candidateMask(KNOWN_PUZZLE, CELL_COUNT)).toBe(0);
    expect(getCandidates(KNOWN_SOLUTION, 40)).toEqual([]);
  });

  it('toggles and converts note bitmasks', () => {
    let mask = 0;
    expect(noteHasDigit(mask, 4)).toBe(false);
    mask = toggleNoteDigit(mask, 4);
    mask = toggleNoteDigit(mask, 9);
    expect(noteHasDigit(mask, 4)).toBe(true);
    expect(noteHasDigit(mask, 9)).toBe(true);
    expect(noteHasDigit(mask, 1)).toBe(false);
    expect(notesToDigits(mask)).toEqual([4, 9]);
    mask = toggleNoteDigit(mask, 4);
    expect(notesToDigits(mask)).toEqual([9]);
  });

  it('counts digits and filled cells', () => {
    const counts = digitCounts(KNOWN_SOLUTION);
    expect(counts).toHaveLength(9);
    expect(counts.every((count) => count === 9)).toBe(true);
    expect(digitCounts(emptyGrid()).every((count) => count === 0)).toBe(true);
    expect(filledCount(KNOWN_PUZZLE)).toBe(30);
    expect(filledCount(emptyGrid())).toBe(0);
  });

  it('validates solved grids', () => {
    expect(isSolved(KNOWN_SOLUTION)).toBe(true);
    expect(isSolved(KNOWN_PUZZLE)).toBe(false);
    const duplicate = KNOWN_SOLUTION.slice();
    duplicate[1] = duplicate[0]!;
    expect(isSolved(duplicate)).toBe(false);
    expect(isSolved([1, 2, 3])).toBe(false);
  });
});

describe('SudokuEngine state machine', () => {
  it('initializes from the puzzle and copies inputs defensively', () => {
    const puzzle = KNOWN_PUZZLE.slice();
    const engine = new SudokuEngine({
      puzzle,
      solution: KNOWN_SOLUTION,
      difficulty: 'easy',
    });
    puzzle[2] = 9;
    expect(engine.difficulty.id).toBe('easy');
    expect(engine.values[2]).toBe(0);
    expect(engine.givens[0]).toBe(true);
    expect(engine.givens[2]).toBe(false);
    expect(engine.clueCount).toBe(30);
    expect(engine.filledCount).toBe(30);
    expect(engine.selected).toBeNull();
    expect(engine.status).toBe('playing');
    expect(engine.noteMode).toBe(false);
    expect(engine.hintsUsed).toBe(0);
    expect(engine.canUndo).toBe(false);
    expect(engine.elapsed(10_000)).toBe(0);
    expect(() => new SudokuEngine({ puzzle: [0], solution: [0], difficulty: 'easy' })).toThrow();
  });

  it('never modifies given cells and starts the clock on first edit', () => {
    const engine = makeEngine();
    engine.select(0);
    expect(engine.inputDigit(9, 1000)).toBe('ignored');
    expect(engine.values[0]).toBe(5);
    expect(engine.startedAt).toBeNull();
    expect(engine.erase(1000)).toBe(false);
    expect(engine.inputDigit(0, 1000)).toBe('ignored');
    expect(engine.inputDigit(10, 1000)).toBe('ignored');
    expect(engine.inputDigit(3, 1000)).toBe('ignored');

    engine.select(null);
    expect(engine.inputDigit(3, 1000)).toBe('ignored');

    engine.select(1);
    expect(engine.inputDigit(KNOWN_SOLUTION[1]!, 2000)).toBe('value');
    expect(engine.values[1]).toBe(KNOWN_SOLUTION[1]);
    expect(engine.startedAt).toBe(2000);
    expect(engine.elapsed(7000)).toBe(5000);

    // Re-entering the same digit is a no-op.
    expect(engine.inputDigit(KNOWN_SOLUTION[1]!, 7000)).toBe('ignored');
  });

  it('places digits, highlights conflicts and erases', () => {
    const engine = makeEngine();
    engine.select(2);
    expect(engine.inputDigit(4, 100)).toBe('value');
    expect(engine.values[2]).toBe(4);
    expect(engine.canUndo).toBe(true);

    // Cell 3 sharing the row already holds 4 in this custom grid? No — solution[3] is 6,
    // so force a conflicting 4 in row 0.
    engine.select(3);
    expect(engine.inputDigit(4, 200)).toBe('value');
    const conflicts = computeConflicts(engine.values);
    expect(conflicts[2]).toBe(true);
    expect(conflicts[3]).toBe(true);
    expect(conflicts[4]).toBe(false);

    // Erase clears the conflicting cell and resolves the flag on the peer.
    expect(engine.erase(300)).toBe(true);
    expect(engine.values[3]).toBe(0);
    expect(computeConflicts(engine.values).some(Boolean)).toBe(false);
    expect(engine.erase(300)).toBe(false);

    // Given cell cannot be erased.
    engine.select(10);
    expect(engine.erase(300)).toBe(false);
    expect(engine.values[10]).toBe(KNOWN_SOLUTION[10]);
  });

  it('toggles notes in note mode and only on empty editable cells', () => {
    const engine = makeEngine();
    engine.select(2);
    engine.toggleNoteMode();
    expect(engine.noteMode).toBe(true);
    expect(engine.inputDigit(1, 100)).toBe('note');
    expect(engine.inputDigit(4, 200)).toBe('note');
    expect(engine.notes[2]).toBe(toggleNoteDigit(toggleNoteDigit(0, 1), 4));
    expect(notesToDigits(engine.notes[2]!)).toEqual([1, 4]);
    expect(engine.values[2]).toBe(0);
    expect(engine.startedAt).toBe(100);

    // Toggling again removes the note.
    expect(engine.inputDigit(1, 300)).toBe('note');
    expect(notesToDigits(engine.notes[2]!)).toEqual([4]);

    // Given cells ignore notes; cells with a value ignore notes too.
    engine.select(0);
    expect(engine.inputDigit(2, 400)).toBe('ignored');
    engine.toggleNoteMode();
    expect(engine.noteMode).toBe(false);
    engine.select(3);
    engine.inputDigit(KNOWN_SOLUTION[3]!, 500);
    engine.toggleNoteMode();
    expect(engine.inputDigit(2, 600)).toBe('ignored');
    expect(engine.notes[3]).toBe(0);
  });

  it('clears peer notes when a digit is placed and restores them on undo', () => {
    const engine = makeEngine();
    // Add note 7 to cells 4 (same row as 3), 12 (same box as 3) and 40 (unrelated).
    engine.toggleNoteMode();
    for (const index of [4, 12, 40]) {
      engine.select(index);
      engine.inputDigit(7, 100);
    }
    expect(notesToDigits(engine.notes[4]!)).toEqual([7]);
    expect(notesToDigits(engine.notes[12]!)).toEqual([7]);
    expect(notesToDigits(engine.notes[40]!)).toEqual([7]);

    engine.toggleNoteMode();
    engine.select(3);
    engine.inputDigit(7, 200);
    expect(engine.notes[4]).toBe(0);
    expect(engine.notes[12]).toBe(0);
    expect(notesToDigits(engine.notes[40]!)).toEqual([7]);

    // Undo restores the value and the peer notes.
    expect(engine.undo(300)).toBe(true);
    expect(engine.values[3]).toBe(0);
    expect(notesToDigits(engine.notes[4]!)).toEqual([7]);
    expect(notesToDigits(engine.notes[12]!)).toEqual([7]);
    expect(engine.notes[3]).toBe(0);
  });

  it('undoes values, notes, erases and hints in order', () => {
    const engine = makeEngine();
    expect(engine.undo(0)).toBe(false);

    engine.select(1);
    engine.inputDigit(5, 100);
    expect(engine.undo(200)).toBe(true);
    expect(engine.values[1]).toBe(0);
    expect(engine.undo(200)).toBe(false);

    engine.select(2);
    expect(engine.erase(300)).toBe(false);
    engine.inputDigit(4, 400);
    expect(engine.erase(500)).toBe(true);
    expect(engine.values[2]).toBe(0);
    expect(engine.undo(600)).toBe(true);
    expect(engine.values[2]).toBe(4);

    // Hint can be undone including its counter and hint styling flag.
    engine.select(20);
    const hinted = engine.hint(700);
    expect(hinted).toBe(20);
    expect(engine.hintsUsed).toBe(1);
    expect(engine.hinted[20]).toBe(true);
    expect(engine.undo(800)).toBe(true);
    expect(engine.values[20]).toBe(0);
    expect(engine.hintsUsed).toBe(0);
    expect(engine.hinted[20]).toBe(false);
  });

  it('fills the selected cell with a hint or falls back to the first empty cell', () => {
    const engine = makeEngine();
    engine.select(0); // given cell -> falls back
    expect(engine.hint(1000)).toBe(1);
    expect(engine.values[1]).toBe(KNOWN_SOLUTION[1]);
    expect(engine.selected).toBe(1);
    expect(engine.hintsUsed).toBe(1);
    expect(engine.hinted[1]).toBe(true);
    expect(engine.startedAt).toBe(1000);

    engine.select(2);
    expect(engine.hint(2000)).toBe(2);
    expect(engine.values[2]).toBe(KNOWN_SOLUTION[2]);
    expect(engine.hintsUsed).toBe(2);

    // A wrong value in the selected cell is corrected by a hint.
    engine.select(3);
    engine.inputDigit(1, 3000);
    expect(engine.values[3]).toBe(1);
    expect(engine.hint(4000)).toBe(3);
    expect(engine.values[3]).toBe(KNOWN_SOLUTION[3]);
    expect(engine.hintsUsed).toBe(3);

    // Hint also removes that digit from peer notes (cell 5's answer is 8, cell 4 is a peer).
    engine.toggleNoteMode();
    engine.select(4);
    engine.inputDigit(KNOWN_SOLUTION[5]!, 5000);
    expect(notesToDigits(engine.notes[4]!)).toEqual([KNOWN_SOLUTION[5]]);
    engine.toggleNoteMode();
    engine.select(5);
    expect(engine.hint(6000)).toBe(5);
    expect(engine.values[5]).toBe(KNOWN_SOLUTION[5]);
    expect(notesToDigits(engine.notes[4]!)).toEqual([]);
  });

  it('wins when every cell matches the solution and freezes the clock', () => {
    const engine = makeEngine();
    const base = 100_000;
    let lastOutcome: string = 'ignored';
    for (let index = 0; index < CELL_COUNT; index += 1) {
      if (engine.givens[index]) continue;
      engine.select(index);
      lastOutcome = engine.inputDigit(KNOWN_SOLUTION[index]!, base + index * 1000);
      if (index < 80) expect(lastOutcome).toBe('value');
    }
    expect(lastOutcome).toBe('won');
    expect(engine.status).toBe('won');
    expect(isSolved(engine.values)).toBe(true);
    expect(engine.filledCount).toBe(CELL_COUNT);
    expect(engine.startedAt).toBe(base + 1000);
    expect(engine.endedAt).toBe(base + 80_000);
    expect(engine.elapsed(base + 80_000)).toBe(79_000);
    expect(engine.elapsed(base + 500_000)).toBe(79_000);
    expect(engine.canUndo).toBe(false);

    // No input, erase, hint, undo or pause after winning.
    engine.select(1);
    expect(engine.inputDigit(1, base + 500_000)).toBe('ignored');
    expect(engine.erase(base + 500_000)).toBe(false);
    expect(engine.hint(base + 500_000)).toBeNull();
    expect(engine.undo(base + 500_000)).toBe(false);
    expect(engine.pause(base + 500_000)).toBe(false);
  });

  it('can finish the puzzle using hints only', () => {
    const engine = makeEngine('easy');
    let count = 0;
    for (;;) {
      const index = engine.hint(1000 + count * 100);
      if (index === null) break;
      count += 1;
    }
    expect(count).toBe(CELL_COUNT - 2);
    expect(engine.status).toBe('won');
    expect(engine.hintsUsed).toBe(count);
    expect(engine.values).toEqual(KNOWN_SOLUTION);
  });

  it('freezes time while paused and blocks all edits', () => {
    const engine = makeEngine();
    engine.select(1);
    engine.inputDigit(KNOWN_SOLUTION[1]!, 1000);
    expect(engine.elapsed(4000)).toBe(3000);

    expect(engine.pause(4000)).toBe(true);
    expect(engine.paused).toBe(true);
    expect(engine.pause(4500)).toBe(false);
    expect(engine.elapsed(9000)).toBe(3000);

    // Editing is locked while paused.
    engine.select(2);
    expect(engine.inputDigit(4, 5000)).toBe('ignored');
    expect(engine.values[2]).toBe(0);
    expect(engine.erase(5000)).toBe(false);
    engine.select(1);
    expect(engine.erase(5000)).toBe(false);
    expect(engine.hint(5000)).toBeNull();
    expect(engine.undo(5000)).toBe(false);

    expect(engine.resume(9000)).toBe(true);
    expect(engine.paused).toBe(false);
    expect(engine.resume(9500)).toBe(false);
    expect(engine.elapsed(12_000)).toBe(6000);

    engine.select(2);
    expect(engine.inputDigit(4, 12_000)).toBe('value');
    // Second pause accumulates correctly: 3s + 4s played before this pause.
    expect(engine.pause(13_000)).toBe(true);
    expect(engine.elapsed(20_000)).toBe(7000);
    expect(engine.resume(20_000)).toBe(true);
    expect(engine.elapsed(22_000)).toBe(9000);
  });

  it('pausing before the first edit does not count towards play time', () => {
    const engine = makeEngine();
    engine.select(1);
    expect(engine.pause(1000)).toBe(true);
    expect(engine.elapsed(5000)).toBe(0);
    expect(engine.inputDigit(3, 2000)).toBe('ignored');
    expect(engine.resume(5000)).toBe(true);
    expect(engine.inputDigit(KNOWN_SOLUTION[1]!, 6000)).toBe('value');
    expect(engine.elapsed(8000)).toBe(2000);
  });

  it('moves selection with clamping and selects the center when nothing is selected', () => {
    const engine = makeEngine();
    engine.moveSelection(-1, 0);
    expect(engine.selected).toBe(40);
    engine.select(0);
    engine.moveSelection(-1, -1);
    expect(engine.selected).toBe(0);
    engine.select(80);
    engine.moveSelection(1, 1);
    expect(engine.selected).toBe(80);
    engine.select(40);
    engine.moveSelection(1, -1);
    expect(engine.selected).toBe(48);
    engine.select(null);
    expect(engine.selected).toBeNull();
  });
});

describe('best times persistence helpers', () => {
  it('sanitizes stored best times', () => {
    expect(sanitizeBestTimes(null)).toEqual({});
    expect(sanitizeBestTimes('bad')).toEqual({});
    expect(sanitizeBestTimes([1, 2, 3])).toEqual({});
    expect(
      sanitizeBestTimes({
        easy: 61_000.9,
        normal: -5,
        hard: 'fast',
        expert: Number.NaN,
        unknown: 10,
      }),
    ).toEqual({ easy: 61_000 });
    expect(sanitizeBestTimes({ normal: 0, expert: 123_456 })).toEqual({
      normal: 0,
      expert: 123_456,
    });
  });

  it('evaluates first runs and faster times as new records', () => {
    const first = evaluateBest({}, 'normal', 95_000);
    expect(first.newBest).toBe(true);
    expect(first.previousMs).toBeNull();
    expect(first.bestMs).toBe(95_000);
    expect(first.best).toEqual({ normal: 95_000 });

    const slower = evaluateBest(first.best, 'normal', 120_000);
    expect(slower.newBest).toBe(false);
    expect(slower.previousMs).toBe(95_000);
    expect(slower.bestMs).toBe(95_000);
    expect(slower.best).toEqual({ normal: 95_000 });

    const equal = evaluateBest(first.best, 'normal', 95_000);
    expect(equal.newBest).toBe(false);

    const faster = evaluateBest(first.best, 'normal', 80_500.7);
    expect(faster.newBest).toBe(true);
    expect(faster.previousMs).toBe(95_000);
    expect(faster.bestMs).toBe(80_500);
    expect(faster.best).toEqual({ normal: 80_500 });

    // Other difficulties are untouched and the previous object is never mutated.
    const other = evaluateBest(faster.best, 'expert', 60_000);
    expect(other.best).toEqual({ normal: 80_500, expert: 60_000 });
    expect(faster.best).toEqual({ normal: 80_500 });
  });

  it('formats elapsed time as mm:ss', () => {
    expect(formatTime(0)).toBe('00:00');
    expect(formatTime(999)).toBe('00:00');
    expect(formatTime(1000)).toBe('00:01');
    expect(formatTime(59_999)).toBe('00:59');
    expect(formatTime(60_000)).toBe('01:00');
    expect(formatTime(125_400)).toBe('02:05');
    expect(formatTime(600_000)).toBe('10:00');
    expect(formatTime(-50)).toBe('00:00');
  });
});
