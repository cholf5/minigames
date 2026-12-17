import { describe, expect, it } from 'vitest';
import {
  DEFAULT_DIFFICULTY,
  DIFFICULTIES,
  DIFFICULTY_IDS,
  FULL_DIGIT_MASK,
  KakuroEngine,
  analyzeSpec,
  buildCellSegments,
  cluesForSolution,
  countSolutions,
  createRng,
  emptyCursor,
  evaluateBest,
  extractSegments,
  findConflicts,
  findSolution,
  formatTime,
  generatePuzzle,
  getDifficulty,
  hasUniqueSolution,
  isClueFeasible,
  isDifficultyId,
  isSolved,
  isWhiteCell,
  maxSegmentSum,
  minSegmentSum,
  normalizeSeed,
  sanitizeBestTimes,
  sanitizeCursor,
  sanitizeDifficulty,
  sanitizeProgress,
  sanitizeSettings,
  segmentCandidates,
  segmentStatuses,
  solvePuzzle,
  validatePuzzle,
  whiteCellsOf,
  type Puzzle,
  type PuzzleSpec,
  type SavedProgress,
} from './engine';
import { PUZZLES, getPuzzleAt } from './puzzles';

/**
 * A valid, uniquely solvable 5×5 fixture (same grid as pool puzzle easy-1):
 *
 *   #####          across segments: [6,7,8]=19, [11,12,13]=17, [16,17,18,19]=27, [23,24]=6
 *   #...#          down segments:   [6,11,16]=23, [7,12,17]=7, [8,13,18,23]=28, [19,24]=11
 *   #...#
 *   #....
 *   ###..
 */
const FIXTURE: Puzzle = {
  id: 'fixture-1',
  difficulty: 'easy',
  size: 5,
  layout: ['#####', '#...#', '#...#', '#....', '###..'],
  across: [0, 0, 0, 0, 0, 19, 0, 0, 0, 0, 17, 0, 0, 0, 0, 27, 0, 0, 0, 0, 0, 0, 6, 0, 0],
  down: [0, 23, 7, 28, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 11, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  solution: [0, 0, 0, 0, 0, 0, 8, 2, 9, 0, 0, 9, 1, 7, 0, 0, 6, 4, 8, 9, 0, 0, 0, 4, 2],
};

/** A valid 4×4 layout with a 3×3 white block; with these clues it has several solutions. */
const MULTI_SPEC: PuzzleSpec = {
  size: 4,
  layout: ['####', '#...', '#...', '#...'],
  across: [0, 0, 0, 0, 6, 0, 0, 0, 15, 0, 0, 0, 24, 0, 0, 0],
  down: [0, 12, 15, 18, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
};

function emptySpec(size: number, layout: string[]): PuzzleSpec {
  const total = size * size;
  return {
    size,
    layout,
    across: new Array<number>(total).fill(0),
    down: new Array<number>(total).fill(0),
  };
}

function makeEngine(): KakuroEngine {
  return new KakuroEngine({ puzzle: FIXTURE });
}

function fillSolution(engine: KakuroEngine, startNow = 1000): number {
  let now = startNow;
  for (const cell of engine.whiteCells) {
    engine.select(cell);
    engine.input(engine.puzzle.solution[cell]!, now);
    now += 100;
  }
  return now;
}

describe('difficulty catalogue', () => {
  it('defines three difficulties with growing board sizes', () => {
    expect(DIFFICULTY_IDS).toEqual(['easy', 'standard', 'hard']);
    expect(DIFFICULTIES.map((item) => item.id)).toEqual([...DIFFICULTY_IDS]);
    expect(DIFFICULTIES.map((item) => item.size)).toEqual([5, 6, 7]);
    expect(DIFFICULTY_IDS.map((id) => getDifficulty(id).label)).toEqual(['入门', '标准', '挑战']);
    expect(DEFAULT_DIFFICULTY).toBe('easy');
  });

  it('guards stored difficulty values', () => {
    expect(isDifficultyId('standard')).toBe(true);
    expect(isDifficultyId('expert')).toBe(false);
    expect(isDifficultyId(2)).toBe(false);
    expect(sanitizeDifficulty('hard')).toBe('hard');
    expect(sanitizeDifficulty('nope')).toBe('easy');
    expect(sanitizeDifficulty(null)).toBe('easy');
  });

  it('formats elapsed time as mm:ss', () => {
    expect(formatTime(0)).toBe('00:00');
    expect(formatTime(999)).toBe('00:00');
    expect(formatTime(1000)).toBe('00:01');
    expect(formatTime(59999)).toBe('00:59');
    expect(formatTime(60000)).toBe('01:00');
    expect(formatTime(3599000)).toBe('59:59');
    expect(formatTime(3600000)).toBe('60:00');
    expect(formatTime(-50)).toBe('00:00');
    expect(formatTime(Number.NaN)).toBe('00:00');
    expect(formatTime(Number.POSITIVE_INFINITY)).toBe('00:00');
  });
});

describe('seeded PRNG', () => {
  it('is deterministic per seed and stays in [0, 1)', () => {
    const a = createRng(42);
    const b = createRng(42);
    const sequenceA = Array.from({ length: 8 }, () => a());
    const sequenceB = Array.from({ length: 8 }, () => b());
    expect(sequenceA).toEqual(sequenceB);
    for (const value of sequenceA) {
      expect(value).toBeGreaterThanOrEqual(0);
      expect(value).toBeLessThan(1);
    }
    const c = createRng(43);
    expect(Array.from({ length: 8 }, () => c())).not.toEqual(sequenceA);
  });

  it('normalizes awkward seeds deterministically', () => {
    expect(normalizeSeed(7)).toBe(7);
    expect(normalizeSeed(7.9)).toBe(7);
    expect(normalizeSeed(Number.NaN)).toBe(0x9e3779b9);
    expect(normalizeSeed(Number.POSITIVE_INFINITY)).toBe(0x9e3779b9);
    expect(normalizeSeed(-1)).toBe(0xffffffff);
    const a = createRng(Number.NaN);
    const b = createRng(Number.NaN);
    expect(a()).toBe(b());
  });
});

describe('segments & grid helpers', () => {
  it('extracts across segments first, then down, with clue cells and sums', () => {
    const segments = extractSegments(FIXTURE);
    expect(segments).toHaveLength(8);
    expect(
      segments.map((segment) => [
        segment.id,
        segment.direction,
        segment.cells,
        segment.clueCell,
        segment.clue,
      ]),
    ).toEqual([
      [0, 'across', [6, 7, 8], 5, 19],
      [1, 'across', [11, 12, 13], 10, 17],
      [2, 'across', [16, 17, 18, 19], 15, 27],
      [3, 'across', [23, 24], 22, 6],
      [4, 'down', [6, 11, 16], 1, 23],
      [5, 'down', [7, 12, 17], 2, 7],
      [6, 'down', [8, 13, 18, 23], 3, 28],
      [7, 'down', [19, 24], 14, 11],
    ]);
  });

  it('tolerates malformed specs when extracting segments', () => {
    expect(extractSegments({ size: 0, layout: [], across: [], down: [] })).toEqual([]);
    expect(extractSegments({ size: 3, layout: ['###'], across: [], down: [] })).toEqual([]);
    const odd = emptySpec(3, ['#.#', '#..', '###']);
    const segments = extractSegments(odd);
    // Row 0 runs touch the border, row 2 has a single-cell down run.
    expect(segments.some((segment) => segment.clueCell === -1)).toBe(true);
    expect(segments.some((segment) => segment.cells.length === 1)).toBe(true);
  });

  it('maps cells to the segments they belong to', () => {
    const segments = extractSegments(FIXTURE);
    const map = buildCellSegments(segments, FIXTURE.size * FIXTURE.size);
    expect(map[6]).toEqual([0, 4]);
    expect(map[12]).toEqual([1, 5]);
    expect(map[19]).toEqual([2, 7]);
    expect(map[24]).toEqual([3, 7]);
    expect(map[0]).toEqual([]);
    expect(map[5]).toEqual([]);
  });

  it('recognizes white cells and lists them row-major', () => {
    expect(isWhiteCell(FIXTURE, 6)).toBe(true);
    expect(isWhiteCell(FIXTURE, 5)).toBe(false);
    expect(isWhiteCell(FIXTURE, 0)).toBe(false);
    expect(isWhiteCell(FIXTURE, -1)).toBe(false);
    expect(isWhiteCell(FIXTURE, 25)).toBe(false);
    expect(isWhiteCell(FIXTURE, 2.5)).toBe(false);
    expect(whiteCellsOf(FIXTURE)).toEqual([6, 7, 8, 11, 12, 13, 16, 17, 18, 19, 23, 24]);
  });

  it('computes segment sum bounds and feasibility', () => {
    expect(minSegmentSum(2)).toBe(3);
    expect(maxSegmentSum(2)).toBe(17);
    expect(minSegmentSum(6)).toBe(21);
    expect(maxSegmentSum(6)).toBe(39);
    expect(minSegmentSum(0)).toBe(0);
    expect(maxSegmentSum(10)).toBe(0);
    expect(isClueFeasible(2, 3)).toBe(true);
    expect(isClueFeasible(2, 17)).toBe(true);
    expect(isClueFeasible(2, 2)).toBe(false);
    expect(isClueFeasible(2, 18)).toBe(false);
    expect(isClueFeasible(1, 1)).toBe(false);
    expect(isClueFeasible(2, 3.5)).toBe(false);
  });

  it('derives clues from a complete solution', () => {
    const clues = cluesForSolution(FIXTURE.layout, FIXTURE.solution);
    expect(clues.across).toEqual(FIXTURE.across);
    expect(clues.down).toEqual(FIXTURE.down);
  });
});

describe('validatePuzzle', () => {
  it('accepts a well-formed puzzle', () => {
    expect(validatePuzzle(FIXTURE)).toEqual([]);
    expect(validatePuzzle(PUZZLES.hard[0]!)).toEqual([]);
  });

  it('rejects missing identity, unknown difficulty and size mismatch', () => {
    expect(validatePuzzle(null as unknown as Puzzle)).toEqual(['puzzle is not an object']);
    expect(validatePuzzle({ ...FIXTURE, id: '  ' })).toContain('missing puzzle id');
    expect(validatePuzzle({ ...FIXTURE, difficulty: 'insane' as never })).toEqual([
      'unknown difficulty',
    ]);
    expect(validatePuzzle({ ...FIXTURE, size: 6 })).toContain('size does not match difficulty');
  });

  it('rejects malformed layouts and clue arrays', () => {
    const badLayout = { ...FIXTURE, layout: ['#####', '#..x#', '#...#', '#....', '###..'] };
    expect(validatePuzzle(badLayout).length).toBeGreaterThan(0);
    const shortLayout = { ...FIXTURE, layout: ['#####', '#...#'] };
    expect(
      validatePuzzle(shortLayout).some((error) => error.includes('layout must have 5 rows')),
    ).toBe(true);
    const badAcross = { ...FIXTURE, across: FIXTURE.across.slice(0, 10) };
    expect(
      validatePuzzle(badAcross).some((error) => error.includes('across must have 25 entries')),
    ).toBe(true);
    const badClueValue = {
      ...FIXTURE,
      across: FIXTURE.across.map((value, index) => (index === 5 ? 99 : value)),
    };
    expect(validatePuzzle(badClueValue).some((error) => error.includes('between 0 and 45'))).toBe(
      true,
    );
  });

  it('rejects missing, infeasible and stray clues', () => {
    const missing = {
      ...FIXTURE,
      across: FIXTURE.across.map((value, index) => (index === 5 ? 0 : value)),
    };
    expect(validatePuzzle(missing).some((error) => error.includes('missing its clue'))).toBe(true);

    const infeasible = {
      ...FIXTURE,
      across: FIXTURE.across.map((value, index) => (index === 5 ? 2 : value)),
    };
    expect(validatePuzzle(infeasible).some((error) => error.includes('infeasible clue'))).toBe(
      true,
    );

    const stray = {
      ...FIXTURE,
      across: FIXTURE.across.map((value, index) => (index === 0 ? 5 : value)),
    };
    expect(validatePuzzle(stray).some((error) => error.includes('starts no segment'))).toBe(true);

    const strayDown = {
      ...FIXTURE,
      down: FIXTURE.down.map((value, index) => (index === 4 ? 5 : value)),
    };
    expect(validatePuzzle(strayDown).some((error) => error.includes('starts no segment'))).toBe(
      true,
    );
  });

  it('rejects single-cell segments, including isolated white cells', () => {
    const isolated = emptySpec(4, ['####', '#..#', '####', '####']);
    const errors = validatePuzzle({
      ...isolated,
      id: 'x',
      difficulty: 'easy',
      solution: new Array(16).fill(0),
    });
    // Size 4 is not a difficulty size either, so validate structure via analyzeSpec.
    expect(errors.length).toBeGreaterThan(0);
    const analysis = analyzeSpec({
      size: 4,
      layout: ['####', '#..#', '####', '####'],
      across: new Array(16).fill(0),
      down: new Array(16).fill(0),
    });
    expect(analysis.errors.some((error) => error.includes('shorter than 2 cells'))).toBe(true);
    expect(analysis.errors.some((error) => error.includes('missing its clue'))).toBe(true);
  });

  it('flags a puzzle with no white cells', () => {
    const blank = emptySpec(5, ['#####', '#####', '#####', '#####', '#####']);
    expect(analyzeSpec(blank).errors).toContain('puzzle has no white cells');
  });

  it('rejects malformed stored solutions', () => {
    const wrongLength = { ...FIXTURE, solution: FIXTURE.solution.slice(0, 12) };
    expect(
      validatePuzzle(wrongLength).some((error) => error.includes('solution must have 25 entries')),
    ).toBe(true);

    const wrongSum = {
      ...FIXTURE,
      solution: FIXTURE.solution.map((value, index) => (index === 6 ? 7 : value)),
    };
    expect(
      validatePuzzle(wrongSum).some((error) => error.includes('sums to 18, expected 19')),
    ).toBe(true);

    const duplicate = {
      ...FIXTURE,
      solution: FIXTURE.solution.map((value, index) => (index === 7 ? 8 : index === 8 ? 3 : value)),
    };
    expect(validatePuzzle(duplicate).some((error) => error.includes('repeats a digit'))).toBe(true);

    const zeroDigit = {
      ...FIXTURE,
      solution: FIXTURE.solution.map((value, index) => (index === 6 ? 0 : value)),
    };
    expect(validatePuzzle(zeroDigit).some((error) => error.includes('out of range'))).toBe(true);

    const blackFilled = {
      ...FIXTURE,
      solution: FIXTURE.solution.map((value, index) => (index === 0 ? 1 : value)),
    };
    expect(validatePuzzle(blackFilled).some((error) => error.includes('must be 0'))).toBe(true);

    const fractional = {
      ...FIXTURE,
      solution: FIXTURE.solution.map((value, index) => (index === 6 ? 8.5 : value)),
    };
    expect(validatePuzzle(fractional).some((error) => error.includes('non-integer'))).toBe(true);
  });
});

describe('solver', () => {
  it('enumerates ordered distinct-digit candidates for a clue', () => {
    expect(segmentCandidates(2, 3).map((candidate) => Array.from(candidate))).toEqual([
      [1, 2],
      [2, 1],
    ]);
    const sum10 = segmentCandidates(2, 10).map((candidate) => Array.from(candidate));
    expect(sum10).toHaveLength(8);
    expect(sum10).toContainEqual([1, 9]);
    expect(sum10).toContainEqual([9, 1]);
    expect(sum10).toContainEqual([4, 6]);
    for (const candidate of sum10) expect(candidate[0]! + candidate[1]!).toBe(10);
    expect(segmentCandidates(2, 10)).toBe(segmentCandidates(2, 10));
    expect(segmentCandidates(2, 2)).toEqual([]);
    expect(segmentCandidates(2, 18)).toEqual([]);
    expect(segmentCandidates(0, 0)).toEqual([]);
    expect(segmentCandidates(8, 40)).toEqual([]);
    expect(segmentCandidates(2, 10.5)).toEqual([]);
  });

  it('finds the unique solution of a valid puzzle', () => {
    const result = solvePuzzle(FIXTURE, 2);
    expect(result.count).toBe(1);
    expect(result.solution).toEqual(FIXTURE.solution);
    expect(result.nodes).toBeGreaterThanOrEqual(1);
    expect(countSolutions(FIXTURE, 2)).toBe(1);
    expect(hasUniqueSolution(FIXTURE)).toBe(true);
    expect(findSolution(FIXTURE)).toEqual(FIXTURE.solution);
    expect(countSolutions(FIXTURE, 1)).toBe(1);
  });

  it('counts multiple solutions up to the limit', () => {
    expect(hasUniqueSolution(MULTI_SPEC)).toBe(false);
    expect(countSolutions(MULTI_SPEC, 2)).toBe(2);
    expect(countSolutions(MULTI_SPEC, 5)).toBeGreaterThanOrEqual(3);
    const first = solvePuzzle(MULTI_SPEC, 1);
    expect(first.count).toBe(1);
    expect(isSolved(MULTI_SPEC, first.solution!)).toBe(true);
    // Every reported solution satisfies the clues.
    const all = solvePuzzle(MULTI_SPEC, 50);
    expect(all.count).toBeGreaterThan(1);
    expect(Array.isArray(all.solution)).toBe(true);
  });

  it('returns an empty result for unsolvable or malformed specs', () => {
    expect(solvePuzzle(null as unknown as PuzzleSpec)).toEqual({
      count: 0,
      solution: null,
      nodes: 0,
    });
    expect(solvePuzzle({ ...MULTI_SPEC, size: 2 })).toEqual({ count: 0, solution: null, nodes: 0 });
    expect(solvePuzzle({ ...MULTI_SPEC, layout: ['####'] })).toEqual({
      count: 0,
      solution: null,
      nodes: 0,
    });
    expect(solvePuzzle({ ...MULTI_SPEC, across: [] })).toEqual({
      count: 0,
      solution: null,
      nodes: 0,
    });
    expect(solvePuzzle({ ...MULTI_SPEC, layout: ['####', '#..x', '#...', '#...'] })).toEqual({
      count: 0,
      solution: null,
      nodes: 0,
    });
    const infeasible = {
      ...MULTI_SPEC,
      across: MULTI_SPEC.across.map((value, index) => (index === 4 ? 2 : value)),
    };
    expect(solvePuzzle(infeasible)).toEqual({ count: 0, solution: null, nodes: 0 });
    const noClues = emptySpec(4, ['####', '#...', '#...', '#...']);
    expect(noClues.across.every((value) => value === 0)).toBe(true);
    expect(solvePuzzle(noClues)).toEqual({ count: 0, solution: null, nodes: 0 });
    const allBlack = emptySpec(3, ['###', '###', '###']);
    expect(solvePuzzle(allBlack)).toEqual({ count: 0, solution: null, nodes: 0 });
  });

  it('reports unsolvable puzzles with valid-looking clues', () => {
    // Every clue is individually feasible, but across totals 7+16+24=47 while down totals 12+15+18=45.
    const contradictory: PuzzleSpec = {
      size: 4,
      layout: ['####', '#...', '#...', '#...'],
      across: [0, 0, 0, 0, 7, 0, 0, 0, 16, 0, 0, 0, 24, 0, 0, 0],
      down: [0, 12, 15, 18, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
    };
    expect(analyzeSpec(contradictory).errors).toEqual([]);
    expect(countSolutions(contradictory, 2)).toBe(0);
    expect(findSolution(contradictory)).toBeNull();
  });
});

describe('solved / conflict / status helpers', () => {
  it('detects a solved grid only when every white cell and segment checks out', () => {
    expect(isSolved(FIXTURE, FIXTURE.solution)).toBe(true);
    const missing = FIXTURE.solution.map((value, index) => (index === 24 ? 0 : value));
    expect(isSolved(FIXTURE, missing)).toBe(false);
    const wrong = FIXTURE.solution.map((value, index) => (index === 24 ? 3 : value));
    expect(isSolved(FIXTURE, wrong)).toBe(false);
    const duplicate = FIXTURE.solution.map((value, index) =>
      index === 7 ? 8 : index === 8 ? 2 : value,
    );
    expect(isSolved(FIXTURE, duplicate)).toBe(false);
    expect(isSolved(FIXTURE, FIXTURE.solution.slice(0, 20))).toBe(false);
    expect(isSolved(emptySpec(4, ['####', '#..#', '####', '####']), new Array(16).fill(1))).toBe(
      false,
    );
  });

  it('marks cells that repeat inside a segment', () => {
    const values = new Array<number>(25).fill(0);
    values[6] = 8;
    values[11] = 8; // same down segment as cell 6
    const conflicts = findConflicts(FIXTURE, values);
    expect(conflicts[6]).toBe(true);
    expect(conflicts[11]).toBe(true);
    expect(conflicts.filter(Boolean)).toHaveLength(2);

    values[7] = 2;
    values[8] = 2; // same across segment as cell 7 (and not related to 6)
    const more = findConflicts(FIXTURE, values);
    expect(more[7]).toBe(true);
    expect(more[8]).toBe(true);
    expect(more[6]).toBe(true);
    expect(findConflicts(FIXTURE, new Array<number>(25).fill(0)).some(Boolean)).toBe(false);
  });

  it('tracks running sums and flags exceeded, unreachable, duplicate and satisfied segments', () => {
    const values = new Array<number>(25).fill(0);
    let statuses = segmentStatuses(FIXTURE, values);
    expect(statuses).toHaveLength(8);
    const first = statuses[0]!;
    expect(first).toMatchObject({
      id: 0,
      direction: 'across',
      clue: 19,
      sum: 0,
      filled: 0,
      length: 3,
      complete: false,
      duplicate: false,
      exceeded: false,
      unreachable: false,
      satisfied: false,
      violated: false,
    });

    // Full and correct: satisfied.
    values[6] = 8;
    values[7] = 2;
    values[8] = 9;
    statuses = segmentStatuses(FIXTURE, values);
    expect(statuses[0]).toMatchObject({
      sum: 19,
      filled: 3,
      complete: true,
      satisfied: true,
      violated: false,
    });
    expect(statuses[4]).toMatchObject({
      id: 4,
      direction: 'down',
      clue: 23,
      sum: 8,
      filled: 1,
      satisfied: false,
      violated: false,
    });

    // Duplicate with the right sum is still violated.
    values[7] = 8;
    values[8] = 3;
    statuses = segmentStatuses(FIXTURE, values);
    expect(statuses[0]).toMatchObject({
      sum: 19,
      complete: true,
      duplicate: true,
      satisfied: false,
      violated: true,
    });

    // Sum above the clue: exceeded + violated.
    values[6] = 9;
    values[7] = 9;
    values[8] = 9;
    statuses = segmentStatuses(FIXTURE, values);
    expect(statuses[0]).toMatchObject({
      sum: 27,
      complete: true,
      duplicate: true,
      exceeded: true,
      violated: true,
    });
    expect(statuses[4]).toMatchObject({ sum: 9, exceeded: false });

    // A single low digit can make the max achievable sum fall short of the clue.
    const low = new Array<number>(25).fill(0);
    low[6] = 1; // across clue 19 over three cells: max 1 + 9 + 8 = 18 < 19
    statuses = segmentStatuses(FIXTURE, low);
    expect(statuses[0]).toMatchObject({
      sum: 1,
      filled: 1,
      complete: false,
      exceeded: false,
      unreachable: true,
      violated: true,
      satisfied: false,
    });

    // Running sum already equal to the clue with empty cells left counts as exceeded.
    const equal = new Array<number>(25).fill(0);
    equal[23] = 6; // across clue 6 over two cells leaves one digit ≥ 1
    statuses = segmentStatuses(FIXTURE, equal);
    expect(statuses[3]).toMatchObject({
      sum: 6,
      filled: 1,
      complete: false,
      exceeded: true,
      violated: true,
      satisfied: false,
    });
  });
});

describe('KakuroEngine selection & input', () => {
  it('rejects invalid puzzles at construction', () => {
    expect(() => new KakuroEngine({ puzzle: { ...FIXTURE, id: '' } })).toThrow(
      /Invalid Kakuro puzzle/,
    );
  });

  it('only selects white cells and moves across black cells with arrows', () => {
    const engine = makeEngine();
    expect(engine.select(0)).toBe(false);
    expect(engine.select(5)).toBe(false);
    expect(engine.select(-1)).toBe(false);
    expect(engine.select(25)).toBe(false);
    expect(engine.select(6)).toBe(true);
    expect(engine.select(6)).toBe(false);
    expect(engine.select(null)).toBe(true);
    expect(engine.select(null)).toBe(false);

    expect(engine.moveSelection(0, 1)).toBe(true);
    expect(engine.selected).toBe(6);
    expect(engine.moveSelection(1, 0)).toBe(true);
    expect(engine.selected).toBe(11);
    expect(engine.moveSelection(0, 1)).toBe(true);
    expect(engine.selected).toBe(12);
    expect(engine.moveSelection(0, 0)).toBe(false);
    // Black cells are skipped: from cell 19 pointing up leaves the board.
    engine.select(19);
    expect(engine.moveSelection(-1, 0)).toBe(false);
    expect(engine.selected).toBe(19);
    // Down from 16 hits the border (row 4 col 1 is black).
    engine.select(16);
    expect(engine.moveSelection(1, 0)).toBe(false);
    // Right from 8 leaves the board (col 4 is black in rows 1-2).
    engine.select(8);
    expect(engine.moveSelection(0, 1)).toBe(false);
    // Left from 24 lands on 23.
    engine.select(24);
    expect(engine.moveSelection(0, -1)).toBe(true);
    expect(engine.selected).toBe(23);
    // Deselect, then arrow up selects the first white cell.
    engine.select(null);
    expect(engine.moveSelection(-1, 0)).toBe(true);
    expect(engine.selected).toBe(6);
  });

  it('ignores input without a selection, out-of-range digits and off-notes states', () => {
    const engine = makeEngine();
    expect(engine.input(5, 100)).toEqual({ kind: 'ignored' });
    engine.select(6);
    expect(engine.input(0, 100)).toEqual({ kind: 'ignored' });
    expect(engine.input(10, 100)).toEqual({ kind: 'ignored' });
    expect(engine.input(2.5, 100)).toEqual({ kind: 'ignored' });
    expect(engine.values[6]).toBe(0);
    expect(engine.elapsed(500)).toBe(0);
  });

  it('writes a digit, toggles it off and flags duplicates as conflicts', () => {
    const engine = makeEngine();
    engine.select(6);
    const first = engine.input(8, 1000);
    expect(first).toEqual({
      kind: 'value',
      cell: 6,
      value: 8,
      previous: 0,
      conflict: false,
      won: false,
      notesCleaned: 0,
    });
    expect(engine.values[6]).toBe(8);
    expect(engine.elapsed(1500)).toBe(500);

    const toggled = engine.input(8, 1600);
    expect(toggled).toMatchObject({
      kind: 'value',
      cell: 6,
      value: 0,
      previous: 8,
      conflict: false,
      won: false,
    });
    expect(engine.values[6]).toBe(0);

    engine.input(8, 1700);
    engine.select(7);
    engine.input(2, 1800);
    engine.select(6);
    const conflict = engine.input(2, 1900);
    expect(conflict).toMatchObject({
      kind: 'value',
      cell: 6,
      value: 2,
      previous: 8,
      conflict: true,
      won: false,
    });
    expect(engine.conflicts()[6]).toBe(true);
    expect(engine.conflicts()[7]).toBe(true);

    // Down-segment duplicates are flagged as well, even when the across segments differ.
    const down = makeEngine();
    down.select(6);
    expect(down.input(8, 1000)).toMatchObject({
      kind: 'value',
      cell: 6,
      value: 8,
      conflict: false,
    });
    down.select(11);
    expect(down.input(8, 1100)).toMatchObject({
      kind: 'value',
      cell: 11,
      value: 8,
      conflict: true,
    });
    expect(down.conflicts()[6]).toBe(true);
    expect(down.conflicts()[11]).toBe(true);
    expect(down.conflicts().filter(Boolean)).toHaveLength(2);
  });

  it('records candidates in notes mode and only on empty cells', () => {
    const engine = makeEngine();
    engine.toggleNotesMode();
    expect(engine.notesMode).toBe(true);
    engine.select(24);
    expect(engine.input(5, 1000)).toEqual({ kind: 'note', cell: 24, value: 5, added: true });
    expect(engine.notes[24]).toBe(1 << 4);
    expect(engine.values[24]).toBe(0);
    expect(engine.input(6, 1100)).toEqual({ kind: 'note', cell: 24, value: 6, added: true });
    expect(engine.notes[24]).toBe((1 << 4) | (1 << 5));
    expect(engine.input(5, 1200)).toEqual({ kind: 'note', cell: 24, value: 5, added: false });
    expect(engine.notes[24]).toBe(1 << 5);

    engine.setNotesMode(false);
    engine.select(7);
    engine.input(2, 1300);
    engine.setNotesMode(true);
    expect(engine.input(3, 1400)).toEqual({ kind: 'ignored' });
    expect(engine.notes[7]).toBe(0);
    expect(engine.toggleNotesMode()).toBe(false);
  });

  it('clears a cell’s notes on entry and strips matching notes from peers only', () => {
    const engine = makeEngine();
    engine.setNotesMode(true);
    for (const [cell, digit] of [
      [24, 4],
      [8, 4],
      [11, 4],
      [19, 4],
      [13, 3],
    ] as const) {
      engine.select(cell);
      engine.input(digit, 1000);
    }
    engine.setNotesMode(false);
    engine.select(13);
    const result = engine.input(4, 2000);
    // Cell 13 shares an across segment with 11 and a down segment with 8, 18, 23 — not with 24 or 19.
    expect(result).toMatchObject({ kind: 'value', cell: 13, value: 4, notesCleaned: 2 });
    expect(engine.values[13]).toBe(4);
    expect(engine.notes[13]).toBe(0);
    expect(engine.notes[11]).toBe(0);
    expect(engine.notes[8]).toBe(0);
    expect(engine.notes[24]).toBe(1 << 3);
    expect(engine.notes[19]).toBe(1 << 3);
  });

  it('erases both values and notes, ignoring empty cells', () => {
    const engine = makeEngine();
    engine.select(24);
    expect(engine.erase(1000)).toEqual({ kind: 'ignored' });
    engine.setNotesMode(true);
    engine.input(7, 1000);
    engine.setNotesMode(false);
    expect(engine.erase(1100)).toEqual({
      kind: 'erased',
      cell: 24,
      hadValue: false,
      hadNotes: true,
    });
    expect(engine.notes[24]).toBe(0);
    engine.input(2, 1200);
    expect(engine.erase(1300)).toEqual({
      kind: 'erased',
      cell: 24,
      hadValue: true,
      hadNotes: false,
    });
    expect(engine.values[24]).toBe(0);
    expect(engine.erase(1400)).toEqual({ kind: 'ignored' });
  });
});

describe('KakuroEngine hints, undo, reset & win', () => {
  it('fills the selected mismatch first, otherwise the first wrong cell, and counts hints', () => {
    const engine = makeEngine();
    engine.select(24);
    engine.input(1, 1000); // wrong value at the selected cell
    engine.select(6); // selection on an empty cell
    const hint = engine.hint(2000);
    expect(hint).toEqual({ cell: 6, value: 8, won: false });
    expect(engine.values[6]).toBe(8);
    expect(engine.hintsUsed).toBe(1);
    expect(engine.selected).toBe(6);
    // Selected cell is now correct → next hint targets the first mismatch (cell 24 keeps its wrong digit).
    const next = engine.hint(2100);
    expect(next).toEqual({ cell: 7, value: 2, won: false });
    expect(engine.hintsUsed).toBe(2);
  });

  it('cleans peer notes when a hint fills a digit', () => {
    const engine = makeEngine();
    engine.setNotesMode(true);
    engine.select(7);
    engine.input(8, 1000);
    engine.select(11);
    engine.input(8, 1100);
    engine.select(24);
    engine.input(8, 1200);
    engine.setNotesMode(false);
    engine.select(6);
    engine.hint(2000);
    expect(engine.values[6]).toBe(8);
    expect(engine.notes[7]).toBe(0);
    expect(engine.notes[11]).toBe(0);
    expect(engine.notes[24]).toBe(1 << 7);
  });

  it('hints the last cell to win, then reports no more hints', () => {
    const engine = makeEngine();
    let now = 1000;
    const whites = engine.whiteCells;
    for (let index = 0; index < whites.length - 1; index += 1) {
      const cell = whites[index]!;
      engine.select(cell);
      const result = engine.input(FIXTURE.solution[cell]!, now);
      expect(result.kind).toBe('value');
      expect(result.kind === 'value' && result.won).toBe(false);
      now += 100;
    }
    engine.select(null);
    const finalHint = engine.hint(now);
    expect(finalHint).toEqual({ cell: 24, value: 2, won: true });
    expect(engine.status).toBe('won');
    expect(engine.hintsUsed).toBe(1);
    expect(engine.hint(now + 100)).toBeNull();
  });

  it('wins only with the complete correct grid', () => {
    const engine = makeEngine();
    const now = fillSolution(engine);
    expect(engine.status).toBe('won');
    expect(engine.elapsed(now + 10_000)).toBe(1100);
    expect(engine.canUndo).toBe(false);
    expect(engine.select(6)).toBe(false);
    expect(engine.input(1, now + 100)).toEqual({ kind: 'ignored' });
    expect(engine.erase(now + 100)).toEqual({ kind: 'ignored' });
    expect(engine.undo()).toBe(false);

    const almost = makeEngine();
    for (const cell of almost.whiteCells) {
      almost.select(cell);
      const value = cell === 24 ? 3 : FIXTURE.solution[cell]!;
      almost.input(value, 1000);
    }
    expect(almost.status).toBe('playing');
    expect(almost.values[23]).toBe(4);
    expect(almost.values[24]).toBe(3);
    const across = almost.segmentStatus()[3]!;
    expect(across).toMatchObject({
      complete: true,
      sum: 7,
      clue: 6,
      exceeded: true,
      violated: true,
      satisfied: false,
    });
  });

  it('undoes values, notes and hints, restoring selection and hint count', () => {
    const engine = makeEngine();
    expect(engine.canUndo).toBe(false);
    expect(engine.undo()).toBe(false);
    engine.select(6);
    engine.input(8, 1000);
    engine.select(7);
    engine.input(2, 1100);
    engine.setNotesMode(true);
    engine.select(8);
    engine.input(5, 1200);
    engine.setNotesMode(false);
    expect(engine.canUndo).toBe(true);

    expect(engine.undo()).toBe(true);
    expect(engine.notes[8]).toBe(0);
    expect(engine.selected).toBe(8);
    expect(engine.undo()).toBe(true);
    expect(engine.values[7]).toBe(0);
    expect(engine.selected).toBe(7);
    expect(engine.undo()).toBe(true);
    expect(engine.values[6]).toBe(0);
    expect(engine.selected).toBe(6);
    expect(engine.canUndo).toBe(false);
    expect(engine.undo()).toBe(false);

    engine.select(6);
    engine.hint(2000);
    expect(engine.hintsUsed).toBe(1);
    expect(engine.values[6]).toBe(8);
    expect(engine.undo()).toBe(true);
    expect(engine.values[6]).toBe(0);
    expect(engine.hintsUsed).toBe(0);
  });

  it('resets entries, notes, hints, selection and the clock', () => {
    const engine = makeEngine();
    engine.select(6);
    engine.input(8, 1000);
    engine.setNotesMode(true);
    engine.select(7);
    engine.input(3, 1100);
    engine.setNotesMode(false);
    engine.hint(1200);
    engine.pause(1300);
    expect(engine.paused).toBe(true);
    engine.reset();
    expect(engine.values.every((value) => value === 0)).toBe(true);
    expect(engine.notes.every((mask) => mask === 0)).toBe(true);
    expect(engine.hintsUsed).toBe(0);
    expect(engine.selected).toBeNull();
    expect(engine.status).toBe('playing');
    expect(engine.paused).toBe(false);
    expect(engine.canUndo).toBe(false);
    expect(engine.elapsed(5000)).toBe(0);
    expect(engine.input(5, 5000)).toEqual({ kind: 'ignored' });
  });
});

describe('KakuroEngine clock & pause', () => {
  it('freezes the clock and locks every action while paused', () => {
    const engine = makeEngine();
    engine.select(6);
    engine.input(8, 1000);
    expect(engine.elapsed(1500)).toBe(500);
    expect(engine.pause(1500)).toBe(true);
    expect(engine.pause(1600)).toBe(false);
    expect(engine.elapsed(9000)).toBe(500);
    expect(engine.select(7)).toBe(false);
    expect(engine.moveSelection(1, 0)).toBe(false);
    expect(engine.input(9, 9000)).toEqual({ kind: 'ignored' });
    expect(engine.erase(9000)).toEqual({ kind: 'ignored' });
    expect(engine.hint(9000)).toBeNull();
    expect(engine.undo()).toBe(false);
    expect(engine.canUndo).toBe(false);
    expect(engine.resume(9000)).toBe(true);
    expect(engine.resume(9100)).toBe(false);
    expect(engine.elapsed(9500)).toBe(1000);
    expect(engine.select(7)).toBe(true);
  });

  it('can pause before the clock starts without losing time', () => {
    const engine = makeEngine();
    expect(engine.pause(500)).toBe(true);
    expect(engine.select(6)).toBe(false);
    expect(engine.resume(1000)).toBe(true);
    expect(engine.elapsed(2000)).toBe(0);
    engine.select(6);
    engine.input(2, 2000);
    expect(engine.elapsed(2600)).toBe(600);
  });

  it('stops the clock on win and ignores pause/resume afterwards', () => {
    const engine = makeEngine();
    const now = fillSolution(engine, 1000);
    expect(engine.status).toBe('won');
    expect(engine.elapsed(now)).toBe(1100);
    expect(engine.elapsed(now + 60000)).toBe(1100);
    expect(engine.pause(now + 100)).toBe(false);
    expect(engine.resume(now + 200)).toBe(false);
  });
});

describe('progress snapshots & restore', () => {
  it('round-trips values, notes, hints, elapsed time and status through JSON', () => {
    const engine = makeEngine();
    engine.select(6);
    engine.input(8, 1000);
    engine.setNotesMode(true);
    engine.select(24);
    engine.input(5, 1100);
    engine.input(9, 1200);
    engine.setNotesMode(false);
    engine.select(6); // already correct, so the hint moves on to the first mismatch (cell 7)
    engine.hint(1300);
    const snapshot = engine.progress(2000);
    expect(snapshot).toMatchObject({
      difficulty: 'easy',
      puzzleId: 'fixture-1',
      hintsUsed: 1,
      status: 'playing',
      elapsedMs: 1000,
    });
    expect(snapshot.values[6]).toBe(8);
    expect(snapshot.notes[24]).toBe((1 << 4) | (1 << 8));

    const stored = JSON.parse(JSON.stringify(snapshot)) as SavedProgress;
    const restored = new KakuroEngine({ puzzle: FIXTURE, restore: stored, now: 5000 });
    expect(restored.values).toEqual(snapshot.values);
    expect(restored.notes).toEqual(snapshot.notes);
    expect(restored.hintsUsed).toBe(1);
    expect(restored.status).toBe('playing');
    expect(restored.selected).toBeNull();
    expect(restored.canUndo).toBe(false);
    expect(restored.paused).toBe(false);
    // Time keeps counting from the restored value.
    expect(restored.elapsed(5000)).toBe(1000);
    expect(restored.elapsed(5500)).toBe(1500);
    restored.pause(5500);
    expect(restored.elapsed(10000)).toBe(1500);
  });

  it('restores a solved snapshot only when the grid really is solved', () => {
    const solved: SavedProgress = {
      difficulty: 'easy',
      puzzleId: 'fixture-1',
      values: FIXTURE.solution.slice(),
      notes: new Array<number>(25).fill(0),
      elapsedMs: 4200,
      hintsUsed: 2,
      status: 'won',
    };
    const engine = new KakuroEngine({ puzzle: FIXTURE, restore: solved, now: 1000 });
    expect(engine.status).toBe('won');
    expect(engine.elapsed(50_000)).toBe(4200);

    const fakeWon: SavedProgress = {
      ...solved,
      values: solved.values.map((value, index) => (index === 6 ? 0 : value)),
    };
    const notWon = new KakuroEngine({ puzzle: FIXTURE, restore: fakeWon, now: 1000 });
    expect(notWon.status).toBe('playing');
    expect(notWon.elapsed(1500)).toBe(4700);
  });

  it('drops garbage on restore: black cells, notes on filled cells, corrupt digits', () => {
    const dirty: SavedProgress = {
      difficulty: 'easy',
      puzzleId: 'fixture-1',
      values: new Array<number>(25).fill(0),
      notes: new Array<number>(25).fill(FULL_DIGIT_MASK),
      elapsedMs: 500,
      hintsUsed: 3,
      status: 'playing',
    };
    dirty.values[0] = 7; // black cell
    dirty.values[6] = 8; // white cell with value → notes cleared
    dirty.values[7] = 99; // invalid digit → ignored
    dirty.values[11] = -1; // invalid digit → ignored
    dirty.values[12] = 4.5; // invalid digit → ignored
    dirty.notes[24] = 0x7ff; // extra high bits masked off
    const engine = new KakuroEngine({ puzzle: FIXTURE, restore: dirty, now: 1000 });
    expect(engine.values[0]).toBe(0);
    expect(engine.values[6]).toBe(8);
    expect(engine.values[7]).toBe(0);
    expect(engine.values[11]).toBe(0);
    expect(engine.values[12]).toBe(0);
    expect(engine.notes[0]).toBe(0);
    expect(engine.notes[6]).toBe(0);
    expect(engine.notes[24]).toBe(FULL_DIGIT_MASK);
    expect(engine.notes[11]).toBe(FULL_DIGIT_MASK);
    expect(engine.notes[7]).toBe(FULL_DIGIT_MASK);
    expect(engine.elapsed(1000)).toBe(500);
    expect(engine.elapsed(1250)).toBe(750);

    // Restoring a snapshot whose length does not match is a safe no-op.
    const wrongSize = new KakuroEngine({
      puzzle: FIXTURE,
      restore: { ...dirty, values: [0, 0, 0] },
      now: 1000,
    });
    expect(wrongSize.values.every((value) => value === 0)).toBe(true);
    expect(wrongSize.elapsed(5000)).toBe(0);
  });

  it('starts the clock when restoring notes without elapsed time', () => {
    const notesOnly: SavedProgress = {
      difficulty: 'easy',
      puzzleId: 'fixture-1',
      values: new Array<number>(25).fill(0),
      notes: new Array<number>(25).fill(0),
      elapsedMs: 0,
      hintsUsed: 0,
      status: 'playing',
    };
    notesOnly.notes[24] = 1 | (1 << 1);
    const engine = new KakuroEngine({ puzzle: FIXTURE, restore: notesOnly, now: 1000 });
    expect(engine.elapsed(1000)).toBe(0);
    expect(engine.elapsed(1400)).toBe(400);
  });
});

describe('persistence sanitizers', () => {
  it('sanitizes settings', () => {
    expect(sanitizeSettings({ notesMode: true })).toEqual({ notesMode: true });
    expect(sanitizeSettings({ notesMode: false })).toEqual({ notesMode: false });
    expect(sanitizeSettings({ notesMode: 'yes' })).toEqual({ notesMode: false });
    expect(sanitizeSettings(null)).toEqual({ notesMode: false });
    expect(sanitizeSettings('nonsense')).toEqual({ notesMode: false });
  });

  it('sanitizes per-difficulty cursors against pool sizes', () => {
    expect(emptyCursor()).toEqual({ easy: 0, standard: 0, hard: 0 });
    expect(
      sanitizeCursor({ easy: 3, standard: 7, hard: 1 }, { easy: 8, standard: 8, hard: 8 }),
    ).toEqual({
      easy: 3,
      standard: 7,
      hard: 1,
    });
    expect(
      sanitizeCursor({ easy: 8, standard: -1, hard: 2.5 }, { easy: 8, standard: 8, hard: 8 }),
    ).toEqual({
      easy: 0,
      standard: 0,
      hard: 0,
    });
    expect(sanitizeCursor({ easy: 2, hard: 0 }, { easy: 8 })).toEqual({
      easy: 2,
      standard: 0,
      hard: 0,
    });
    expect(sanitizeCursor('garbage', { easy: 8, standard: 8, hard: 8 })).toEqual({
      easy: 0,
      standard: 0,
      hard: 0,
    });
    expect(sanitizeCursor(null, {})).toEqual({ easy: 0, standard: 0, hard: 0 });
  });

  it('sanitizes best-time records', () => {
    expect(sanitizeBestTimes(null)).toEqual({});
    expect(sanitizeBestTimes([])).toEqual({});
    expect(
      sanitizeBestTimes({
        easy: 61_500.9,
        standard: { timeMs: 90_000, hints: 2.9 },
        hard: { timeMs: Number.NaN, hints: 1 },
        bogus: { timeMs: 1000, hints: 0 },
      }),
    ).toEqual({
      easy: { timeMs: 61_500, hints: 0 },
      standard: { timeMs: 90_000, hints: 2 },
    });
    expect(sanitizeBestTimes({ easy: -5, standard: { timeMs: -1 }, hard: 'fast' })).toEqual({});
    expect(sanitizeBestTimes({ standard: { timeMs: 1000, hints: -3 } })).toEqual({
      standard: { timeMs: 1000, hints: 0 },
    });
  });

  it('evaluates strictly faster runs as new bests per difficulty', () => {
    const first = evaluateBest({}, 'standard', 120_000, 1);
    expect(first).toEqual({
      best: { standard: { timeMs: 120_000, hints: 1 } },
      newBest: true,
      previousMs: null,
      bestMs: 120_000,
    });
    const slower = evaluateBest(first.best, 'standard', 150_000, 0);
    expect(slower.newBest).toBe(false);
    expect(slower.previousMs).toBe(120_000);
    expect(slower.bestMs).toBe(120_000);
    expect(slower.best).toEqual(first.best);
    const equal = evaluateBest(first.best, 'standard', 120_000, 0);
    expect(equal.newBest).toBe(false);
    const faster = evaluateBest(first.best, 'standard', 99_999.9, 3);
    expect(faster.newBest).toBe(true);
    expect(faster.bestMs).toBe(99_999);
    expect(faster.best.standard).toEqual({ timeMs: 99_999, hints: 3 });
    // Other difficulties are untouched.
    expect(faster.best.easy).toBeUndefined();
    const sanitized = evaluateBest({}, 'easy', Number.NaN, -2);
    expect(sanitized.best.easy).toEqual({ timeMs: 0, hints: 0 });
  });

  it('sanitizes stored progress and rejects untrustworthy shapes', () => {
    expect(sanitizeProgress(null)).toBeNull();
    expect(sanitizeProgress('text')).toBeNull();
    expect(sanitizeProgress({})).toBeNull();
    expect(
      sanitizeProgress({ difficulty: 'easy', puzzleId: 'easy-1', values: [1, 2, 3] }),
    ).toBeNull();
    expect(sanitizeProgress({ difficulty: 'wild', puzzleId: 'easy-1', values: [] })).toBeNull();
    expect(
      sanitizeProgress({ difficulty: 'easy', puzzleId: '  ', values: new Array(25).fill(0) }),
    ).toBeNull();

    const cleaned = sanitizeProgress({
      difficulty: 'standard',
      puzzleId: '  standard-2  ',
      values: new Array(36)
        .fill(0)
        .map((_, index) => (index === 7 ? 4 : index === 8 ? 99 : index === 9 ? 'x' : 0)),
      notes: new Array(36)
        .fill(0)
        .map((_, index) => (index === 10 ? FULL_DIGIT_MASK | 0x200 : index === 11 ? -2 : 0)),
      elapsedMs: 4321.7,
      hintsUsed: 2.5,
      status: 'won',
    });
    expect(cleaned).toEqual({
      difficulty: 'standard',
      puzzleId: 'standard-2',
      values: new Array(36).fill(0).map((_, index) => (index === 7 ? 4 : 0)),
      notes: new Array(36).fill(0).map((_, index) => (index === 10 ? FULL_DIGIT_MASK : 0)),
      elapsedMs: 4321,
      hintsUsed: 0,
      status: 'won',
    });

    const legacy = sanitizeProgress({
      difficulty: 'hard',
      puzzleId: 'hard-1',
      values: new Array(49).fill(0),
      elapsedMs: -10,
      hintsUsed: 3,
      status: 'weird',
    });
    expect(legacy).toMatchObject({ elapsedMs: 0, hintsUsed: 3, status: 'playing' });
    expect(legacy?.notes).toEqual(new Array<number>(49).fill(0));
  });
});

describe('generatePuzzle', () => {
  it('reproduces the stored pool puzzle for a recorded seed', () => {
    const generated = generatePuzzle('easy', 14);
    const stored = getPuzzleAt('easy', 0);
    expect(generated.id).toBe('easy-14');
    expect(generated.difficulty).toBe('easy');
    expect(generated.size).toBe(stored.size);
    expect(generated.layout).toEqual(stored.layout);
    expect(generated.across).toEqual(stored.across);
    expect(generated.down).toEqual(stored.down);
    expect(generated.solution).toEqual(stored.solution);
  });

  it('is deterministic for a seed and injectable rng', () => {
    const first = generatePuzzle('easy', 14);
    const second = generatePuzzle('easy', 14);
    expect(second).toEqual(first);
    const viaRng = generatePuzzle('easy', 999, createRng(14));
    expect(viaRng.layout).toEqual(first.layout);
    expect(viaRng.across).toEqual(first.across);
    expect(viaRng.down).toEqual(first.down);
    expect(viaRng.solution).toEqual(first.solution);
    expect(viaRng.id).toBe('easy-999');
    const other = generatePuzzle('easy', 23);
    expect(other.layout.join('|')).not.toBe(first.layout.join('|'));
  });

  it.each([
    ['easy', 14],
    ['standard', 6],
    ['hard', 16],
  ] as const)('generates a valid uniquely solvable %s puzzle (seed %d)', (difficulty, seed) => {
    const puzzle = generatePuzzle(difficulty, seed);
    expect(validatePuzzle(puzzle)).toEqual([]);
    expect(puzzle.difficulty).toBe(difficulty);
    expect(puzzle.size).toBe(getDifficulty(difficulty).size);
    expect(hasUniqueSolution(puzzle)).toBe(true);
    const solved = solvePuzzle(puzzle, 2);
    expect(solved.count).toBe(1);
    expect(solved.solution).toEqual(puzzle.solution);
    for (const segment of extractSegments(puzzle)) {
      expect(segment.cells.length).toBeGreaterThanOrEqual(2);
      expect(segment.clue).toBeGreaterThan(0);
    }
  });
});
