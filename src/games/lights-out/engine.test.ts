import { describe, expect, it } from 'vitest';
import {
  DEFAULT_DIFFICULTY,
  DEFAULT_SETTINGS,
  DIFFICULTIES,
  GRID_SIZES,
  LEVEL_COUNT,
  LEVEL_SPECS,
  LightsOutEngine,
  MAX_BEST_ENTRIES,
  MAX_UNDO,
  RANDOM_SPECS,
  applyPress,
  applyPresses,
  boardsEqual,
  cellIndex,
  cloneBoard,
  colOf,
  countLights,
  createEmptyBoard,
  createPuzzle,
  createRng,
  evaluateRecord,
  formatTime,
  generateBoard,
  generatePuzzleFromRng,
  generatePuzzleFromSeed,
  generateRandomPuzzle,
  getDifficulty,
  getLevel,
  isCleared,
  isDifficultyId,
  isSolvable,
  isValidBoard,
  isValidSize,
  neighborsOf,
  parseBoard,
  pickRandomIndices,
  puzzleFromProgress,
  randomPuzzleId,
  rateRun,
  rowOf,
  sanitizeBestRecords,
  sanitizeDifficulty,
  sanitizeProgress,
  sanitizeSettings,
  sanitizeSize,
  solutionPresses,
  solveBoard,
  type BestRecords,
  type Cell,
  type DifficultyId,
  type GridSize,
  type Puzzle,
  type SavedProgress,
} from './engine';

const DIFFICULTY_IDS: DifficultyId[] = ['starter', 'standard', 'challenge'];

/** 独立暴力求解器：仅用于 4×4（2^16 个子集），交叉验证 GF(2) 求解器的最少步数。 */
function bruteForceMinimal(board: readonly number[], size: GridSize): number | null {
  const total = size * size;
  const pressMasks: number[] = [];
  for (let index = 0; index < total; index += 1) {
    let mask = 0;
    for (const cell of neighborsOf(size, index)) mask |= 1 << cell;
    pressMasks.push(mask);
  }
  let target = 0;
  for (let index = 0; index < total; index += 1) {
    if (board[index]) target |= 1 << index;
  }
  let best: number | null = null;
  for (let subset = 0; subset < 1 << total; subset += 1) {
    let state = target;
    let count = 0;
    for (let index = 0; index < total; index += 1) {
      if ((subset & (1 << index)) !== 0) {
        state ^= pressMasks[index]!;
        count += 1;
      }
    }
    if (state === 0 && (best === null || count < best)) best = count;
  }
  return best;
}

function solvedProgress(engine: LightsOutEngine, meta: Partial<SavedProgress> = {}): SavedProgress {
  return {
    version: 1,
    difficulty: 'starter',
    mode: 'level',
    levelIndex: 0,
    ...engine.progress(1000),
    ...meta,
  } as SavedProgress;
}

describe('board representation and cross toggle rules', () => {
  it('creates empty boards for the three supported sizes', () => {
    expect(GRID_SIZES).toEqual([4, 5, 6]);
    expect(createEmptyBoard(4)).toEqual(new Array(16).fill(0));
    expect(createEmptyBoard(5)).toHaveLength(25);
    expect(createEmptyBoard(6)).toHaveLength(36);
    expect(createEmptyBoard(99 as unknown as GridSize)).toHaveLength(16);
    expect(isValidSize(4)).toBe(true);
    expect(isValidSize(6)).toBe(true);
    expect(isValidSize(3)).toBe(false);
    expect(isValidSize('5')).toBe(false);
    expect(sanitizeSize(5)).toBe(5);
    expect(sanitizeSize(7)).toBe(4);
    expect(countLights(createEmptyBoard(6))).toBe(0);
    expect(isCleared(createEmptyBoard(4))).toBe(true);
  });

  it('validates and parses boards strictly', () => {
    const valid: Cell[] = [1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
    expect(isValidBoard(valid, 4)).toBe(true);
    const parsed = parseBoard(valid, 4);
    expect(parsed).toEqual(valid);
    expect(parsed).not.toBe(valid);
    expect(parseBoard(valid, 5)).toBeNull();
    expect(parseBoard([1, 0, 2], 4)).toBeNull();
    expect(parseBoard([1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, true], 4)).toBeNull();
    expect(parseBoard([1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, '1'], 4)).toBeNull();
    expect(parseBoard('not a board', 4)).toBeNull();
    expect(parseBoard(null, 4)).toBeNull();
    expect(isValidBoard(new Array(16).fill(0), 4)).toBe(true);
  });

  it('clones boards deeply and compares cell by cell', () => {
    const source = createEmptyBoard(4);
    source[3] = 1;
    const copy = cloneBoard(source);
    expect(copy).toEqual(source);
    copy[3] = 0;
    expect(source[3]).toBe(1);
    expect(boardsEqual([1, 0], [1, 0])).toBe(true);
    expect(boardsEqual([1, 0], [1, 1])).toBe(false);
    expect(boardsEqual([1], [1, 0])).toBe(false);
    expect(cellIndex(5, 2, 3)).toBe(13);
    expect(rowOf(5, 13)).toBe(2);
    expect(colOf(5, 13)).toBe(3);
  });

  it('returns the in-bounds cross neighbours sorted by row-major index', () => {
    // 4×4 corner (0,0)
    expect(neighborsOf(4, 0)).toEqual([0, 1, 4]);
    // 4×4 corner (3,3) = 15
    expect(neighborsOf(4, 15)).toEqual([11, 14, 15]);
    // 4×4 top edge (0,1) = 1
    expect(neighborsOf(4, 1)).toEqual([0, 1, 2, 5]);
    // 4×4 interior (1,1) = 5
    expect(neighborsOf(4, 5)).toEqual([1, 4, 5, 6, 9]);
    // 5×5 centre = 12
    expect(neighborsOf(5, 12)).toEqual([7, 11, 12, 13, 17]);
    // 6×6 bottom-right corner = 35
    expect(neighborsOf(6, 35)).toEqual([29, 34, 35]);
    expect(neighborsOf(4, -1)).toEqual([]);
    expect(neighborsOf(4, 16)).toEqual([]);
    expect(neighborsOf(4, 1.5)).toEqual([]);
  });

  it('toggles only the cross when pressing a cell and never mutates the input', () => {
    const empty = createEmptyBoard(4);
    const afterCorner = applyPress(empty, 4, 0);
    expect(afterCorner).toEqual([1, 1, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
    expect(empty).toEqual(createEmptyBoard(4));
    expect(afterCorner).not.toBe(empty);

    const afterCentre = applyPress(empty, 4, 5);
    expect(countLights(afterCentre)).toBe(5);
    expect(afterCentre[1]).toBe(1);
    expect(afterCentre[4]).toBe(1);
    expect(afterCentre[5]).toBe(1);
    expect(afterCentre[6]).toBe(1);
    expect(afterCentre[9]).toBe(1);

    // Pressing the same cell twice restores the board (involution).
    expect(applyPress(afterCentre, 4, 5)).toEqual(empty);
    // Pressing two different cells commutes.
    const empty5 = createEmptyBoard(5);
    expect(applyPress(applyPress(empty5, 5, 2), 5, 12)).toEqual(
      applyPress(applyPress(empty5, 5, 12), 5, 2),
    );
    // Boundary cells only toggle in-bounds neighbours.
    expect(countLights(applyPress(empty5, 5, 0))).toBe(3);
    expect(countLights(applyPress(createEmptyBoard(6), 6, 35))).toBe(3);
  });

  it('rejects invalid boards and indices in applyPress', () => {
    expect(() => applyPress([1, 0], 4, 0)).toThrow(RangeError);
    expect(() => applyPress(createEmptyBoard(4), 4, -1)).toThrow(RangeError);
    expect(() => applyPress(createEmptyBoard(4), 4, 16)).toThrow(RangeError);
    expect(() => applyPress(createEmptyBoard(4), 4, 2.5)).toThrow(RangeError);
    expect(applyPresses(createEmptyBoard(4), 4, [0, 1, 0])).toEqual(
      applyPress(createEmptyBoard(4), 4, 1),
    );
    expect(applyPresses(createEmptyBoard(4), 4, [])).toEqual(createEmptyBoard(4));
  });

  it('counts lights and detects cleared boards', () => {
    const board = [1, 0, 1, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
    expect(countLights(board)).toBe(3);
    expect(isCleared(board)).toBe(false);
    expect(isCleared([0, 0, 0, 0])).toBe(true);
    expect(countLights([])).toBe(0);
  });
});

describe('GF(2) linear solver', () => {
  it('solves the all-off board with zero presses and reports the nullity of each size', () => {
    expect(solveBoard(createEmptyBoard(4), 4)).toEqual({
      solvable: true,
      solution: new Array(16).fill(0),
      steps: 0,
      nullity: 4,
      solutionCount: 16,
    });
    expect(solveBoard(createEmptyBoard(5), 5)).toMatchObject({
      solvable: true,
      steps: 0,
      nullity: 2,
      solutionCount: 4,
    });
    expect(solveBoard(createEmptyBoard(6), 6)).toMatchObject({
      solvable: true,
      steps: 0,
      nullity: 0,
      solutionCount: 1,
    });
  });

  it('returns an unsolvable verdict for unsolvable boards and never throws on bad input', () => {
    const cornerOnly = new Array<Cell>(16).fill(0);
    cornerOnly[0] = 1;
    expect(solveBoard(cornerOnly, 4)).toMatchObject({
      solvable: false,
      solution: null,
      steps: -1,
      nullity: 4,
      solutionCount: 0,
    });
    expect(isSolvable(cornerOnly, 4)).toBe(false);
    const cornerOnly5 = new Array<Cell>(25).fill(0);
    cornerOnly5[0] = 1;
    expect(isSolvable(cornerOnly5, 5)).toBe(false);
    expect(solveBoard([1, 0, 2], 4).solvable).toBe(false);
    expect(solveBoard('bad' as unknown as number[], 4).solvable).toBe(false);
  });

  it('every 6×6 board is solvable because the press matrix is invertible', () => {
    for (let index = 0; index < 36; index += 1) {
      const board = createEmptyBoard(6);
      board[index] = 1;
      const result = solveBoard(board, 6);
      expect(result.solvable).toBe(true);
      expect(result.steps).toBeGreaterThan(0);
      expect(isCleared(applyPresses(board, 6, solutionPresses(result.solution!)))).toBe(true);
    }
    const rng = createRng(2024);
    for (let sample = 0; sample < 30; sample += 1) {
      const board = generateBoard(6, rng, 10 + (sample % 14));
      expect(isSolvable(board, 6)).toBe(true);
    }
  });

  it('returned solutions are valid press sequences that clear the board', () => {
    const rng = createRng(777);
    for (const size of GRID_SIZES) {
      for (let sample = 0; sample < 12; sample += 1) {
        const board = generateBoard(size, rng, 3 + (sample % 9));
        const result = solveBoard(board, size);
        expect(result.solvable).toBe(true);
        expect(result.solution).not.toBeNull();
        expect(result.solution).toHaveLength(size * size);
        expect(result.solution!.every((value) => value === 0 || value === 1)).toBe(true);
        expect(result.solution!.reduce((sum: number, value) => sum + value, 0)).toBe(result.steps);
        expect(isCleared(applyPresses(board, size, solutionPresses(result.solution!)))).toBe(true);
        expect(result.steps).toBeLessThanOrEqual(size * size);
      }
    }
  });

  it('finds the true minimum number of presses for 4×4 boards (brute-force cross-check)', () => {
    const cases: Cell[][] = [];
    const rng = createRng(4242);
    for (let sample = 0; sample < 8; sample += 1) {
      cases.push(generateBoard(4, rng, 3 + sample));
    }
    // A board obtained by pressing a single cell from all-off is solvable as well.
    cases.push(applyPress(createEmptyBoard(4), 4, 5));
    for (const board of cases) {
      const result = solveBoard(board, 4);
      const brute = bruteForceMinimal(board, 4);
      expect(brute).not.toBeNull();
      expect(result.solvable).toBe(true);
      expect(result.steps).toBe(brute);
    }
    const cornerOnly = createEmptyBoard(4);
    cornerOnly[0] = 1;
    expect(bruteForceMinimal(cornerOnly, 4)).toBeNull();
    expect(solveBoard(cornerOnly, 4).solvable).toBe(false);
  });

  it('prefers the lexicographically smallest solution among equal-weight minima and is deterministic', () => {
    const board = generateBoard(5, createRng(99), 7);
    const first = solveBoard(board, 5);
    const second = solveBoard(board, 5);
    expect(second).toEqual(first);
    expect(first.nullity).toBe(2);
    expect(first.solutionCount).toBe(4);
    expect(isCleared(applyPresses(board, 5, solutionPresses(first.solution!)))).toBe(true);
    const indices = first.solution!.flatMap((value, index) => (value ? [index] : []));
    expect(indices).toEqual([...indices].sort((a, b) => a - b));
  });

  it('solutions for a mid-game board describe the exact remaining minimum', () => {
    const puzzle = getLevel('standard', 2);
    const engine = new LightsOutEngine(puzzle);
    const firstCell = solutionPresses(puzzle.optimalSolution)[0]!;
    engine.press(firstCell, 0);
    const solved = solveBoard(engine.board, engine.size);
    expect(solved.solvable).toBe(true);
    expect(solved.steps).toBe(puzzle.optimalSteps - 1);
    expect(
      isCleared(applyPresses(engine.board, engine.size, solutionPresses(solved.solution!))),
    ).toBe(true);
  });
});

describe('seeded random generation', () => {
  it('createRng is deterministic and yields values in [0, 1)', () => {
    const a = createRng(123);
    const b = createRng(123);
    const c = createRng(124);
    const sequenceA = Array.from({ length: 8 }, () => a());
    const sequenceB = Array.from({ length: 8 }, () => b());
    const sequenceC = Array.from({ length: 8 }, () => c());
    expect(sequenceA).toEqual(sequenceB);
    expect(sequenceA).not.toEqual(sequenceC);
    for (const value of sequenceA) {
      expect(value).toBeGreaterThanOrEqual(0);
      expect(value).toBeLessThan(1);
    }
    expect(createRng(Number.NaN)()).toBe(createRng(0)());
  });

  it('pickRandomIndices draws unique indices within range and clamps counts', () => {
    const rng = createRng(5);
    const picked = pickRandomIndices(16, 6, rng);
    expect(picked).toHaveLength(6);
    expect(new Set(picked).size).toBe(6);
    for (const index of picked) {
      expect(index).toBeGreaterThanOrEqual(0);
      expect(index).toBeLessThan(16);
    }
    expect(pickRandomIndices(9, 20, createRng(1)).sort((x, y) => x - y)).toEqual([
      0, 1, 2, 3, 4, 5, 6, 7, 8,
    ]);
    expect(pickRandomIndices(9, 0, createRng(1))).toEqual([]);
    expect(pickRandomIndices(0, 3, createRng(1))).toEqual([]);
    // An rng that always returns the top of the range still stays in bounds.
    const maxRng = () => 0.999999;
    const top = pickRandomIndices(5, 5, maxRng);
    expect(new Set(top).size).toBe(5);
    // Degenerate rng values are clamped safely.
    expect(pickRandomIndices(5, 3, () => Number.NaN)).toEqual([0, 1, 2]);
    const high = pickRandomIndices(5, 3, () => 5);
    expect(high).toHaveLength(3);
    expect(new Set(high).size).toBe(3);
    expect(high.sort((a, b) => a - b)).toEqual([0, 1, 4]);
  });

  it('generateBoard always produces a solvable board by reverse pressing', () => {
    const rng = createRng(31415);
    for (const size of GRID_SIZES) {
      for (let count = 1; count <= Math.min(size * size, 12); count += 1) {
        const board = generateBoard(size, rng, count);
        expect(isValidBoard(board, size)).toBe(true);
        const solved = solveBoard(board, size);
        expect(solved.solvable).toBe(true);
        expect(solved.steps).toBeLessThanOrEqual(count);
        expect(isCleared(applyPresses(board, size, solutionPresses(solved.solution!)))).toBe(true);
      }
    }
  });

  it('generatePuzzleFromRng honours the step window and injectable random source', () => {
    const spec = { size: 5 as GridSize, pressCount: 9, minSteps: 7, maxSteps: 9, maxAttempts: 200 };
    const first = generatePuzzleFromRng('custom-1', spec, createRng(8080));
    const second = generatePuzzleFromRng('custom-1', spec, createRng(8080));
    expect(first).not.toBeNull();
    expect(second).toEqual(first);
    expect(first!.id).toBe('custom-1');
    expect(first!.optimalSteps).toBeGreaterThanOrEqual(7);
    expect(first!.optimalSteps).toBeLessThanOrEqual(9);
    expect(
      isCleared(applyPresses(first!.initialBoard, 5, solutionPresses(first!.optimalSolution))),
    ).toBe(true);
    expect(countLights(first!.optimalSolution)).toBe(first!.optimalSteps);
    // A different seed yields a different board (with overwhelming likelihood).
    const other = generatePuzzleFromRng('custom-1', spec, createRng(8081));
    expect(other).not.toBeNull();
    expect(other!.initialBoard).not.toEqual(first!.initialBoard);
  });

  it('generatePuzzleFromSeed is deterministic and generatePuzzleFromRng never returns an unsolvable puzzle', () => {
    const spec = { size: 4 as GridSize, pressCount: 5, minSteps: 4, maxSteps: 6 };
    const a = generatePuzzleFromSeed('seed-test', spec, 4321);
    const b = generatePuzzleFromSeed('seed-test', spec, 4321);
    expect(a).toEqual(b);
    expect(isSolvable(a.initialBoard, 4)).toBe(true);
    expect(a.optimalSteps).toBeGreaterThanOrEqual(4);
    expect(a.optimalSteps).toBeLessThanOrEqual(6);

    // An impossible window falls back to a solvable puzzle instead of crashing.
    const impossible = generatePuzzleFromRng(
      'fallback',
      { size: 4, pressCount: 3, minSteps: 15, maxSteps: 16, maxAttempts: 20 },
      createRng(11),
    );
    expect(impossible).not.toBeNull();
    expect(impossible!.optimalSteps).toBe(3);
    expect(isSolvable(impossible!.initialBoard, 4)).toBe(true);
  });

  it('createPuzzle validates input and rejects cleared or unsolvable boards', () => {
    const board = createEmptyBoard(4);
    board[0] = 1;
    board[1] = 1;
    board[4] = 1;
    expect(isSolvable(board, 4)).toBe(true);
    const puzzle = createPuzzle('p-1', 4, board);
    expect(puzzle).not.toBeNull();
    expect(puzzle!.initialBoard).toEqual(board);
    expect(puzzle!.initialBoard).not.toBe(board);
    expect(isCleared(applyPresses(board, 4, solutionPresses(puzzle!.optimalSolution)))).toBe(true);

    expect(createPuzzle('', 4, board)).toBeNull();
    expect(createPuzzle('p', 4, createEmptyBoard(4))).toBeNull();
    expect(createPuzzle('p', 4, [1, 0])).toBeNull();
    const unsolvable = createEmptyBoard(4);
    unsolvable[0] = 1;
    expect(createPuzzle('p', 4, unsolvable)).toBeNull();
    expect(createPuzzle('p', 5 as GridSize, board)).toBeNull();
  });

  it('generateRandomPuzzle produces a solvable puzzle keyed by its board signature', () => {
    for (const id of DIFFICULTY_IDS) {
      const def = getDifficulty(id);
      const puzzle = generateRandomPuzzle(id, 555 + def.size);
      expect(puzzle.id).toBe(randomPuzzleId(def.size, puzzle.initialBoard));
      expect(puzzle.id.startsWith(`random-${def.size}-`)).toBe(true);
      expect(puzzle.size).toBe(def.size);
      expect(puzzle.optimalSteps).toBeGreaterThanOrEqual(RANDOM_SPECS[id].minSteps);
      expect(isSolvable(puzzle.initialBoard, def.size)).toBe(true);
      expect(
        isCleared(
          applyPresses(puzzle.initialBoard, def.size, solutionPresses(puzzle.optimalSolution)),
        ),
      ).toBe(true);
      expect(generateRandomPuzzle(id, 555 + def.size)).toEqual(puzzle);
    }
    expect(randomPuzzleId(4, [1, 0])).toBe('random-4-');
  });
});

describe('difficulties and fixed-seed level catalogue', () => {
  it('exposes three difficulties with 4×4, 5×5 and 6×6 boards and eight levels each', () => {
    expect(DIFFICULTIES.map((def) => def.id)).toEqual(DIFFICULTY_IDS);
    expect(DIFFICULTIES.map((def) => def.size)).toEqual([4, 5, 6]);
    expect(DIFFICULTIES.map((def) => def.label)).toEqual(['入门', '标准', '挑战']);
    expect(LEVEL_COUNT).toBe(8);
    for (const def of DIFFICULTIES) {
      expect(def.levelCount).toBe(LEVEL_COUNT);
      expect(LEVEL_SPECS[def.id]).toHaveLength(LEVEL_COUNT);
      expect(def.blurb.length).toBeGreaterThan(0);
    }
    expect(isDifficultyId('starter')).toBe(true);
    expect(isDifficultyId('easy')).toBe(false);
    expect(sanitizeDifficulty('standard')).toBe('standard');
    expect(sanitizeDifficulty('nope')).toBe(DEFAULT_DIFFICULTY);
    expect(getDifficulty('challenge').size).toBe(6);
    expect(getDifficulty('unknown').id).toBe('starter');
  });

  it('every level is solvable, satisfies its step window and its reference solution clears the board', () => {
    const signatures = new Set<string>();
    for (const def of DIFFICULTIES) {
      const specs = LEVEL_SPECS[def.id];
      for (let index = 0; index < LEVEL_COUNT; index += 1) {
        const puzzle = getLevel(def.id, index);
        const spec = specs[index]!;
        expect(puzzle.id).toBe(`${def.id}-${index + 1}`);
        expect(puzzle.size).toBe(def.size);
        expect(puzzle.initialBoard).toHaveLength(def.size * def.size);
        expect(isValidBoard(puzzle.initialBoard, def.size)).toBe(true);
        expect(isCleared(puzzle.initialBoard)).toBe(false);

        // Independent verification: the GF(2) solver reports the board solvable ...
        const solved = solveBoard(puzzle.initialBoard, def.size);
        expect(solved.solvable).toBe(true);
        expect(solved.solution).not.toBeNull();
        // ... and the reference solution is an explicit witness that clears the board.
        expect(puzzle.optimalSolution).toHaveLength(def.size * def.size);
        expect(countLights(puzzle.optimalSolution)).toBe(puzzle.optimalSteps);
        expect(solved.steps).toBe(puzzle.optimalSteps);
        expect(puzzle.optimalSteps).toBeGreaterThanOrEqual(spec.minSteps);
        expect(puzzle.optimalSteps).toBeLessThanOrEqual(spec.maxSteps);
        expect(
          isCleared(
            applyPresses(puzzle.initialBoard, def.size, solutionPresses(puzzle.optimalSolution)),
          ),
        ).toBe(true);
        const signature = `${def.size}:${puzzle.initialBoard.join('')}`;
        expect(signatures.has(signature)).toBe(false);
        signatures.add(signature);
      }
    }
    expect(signatures.size).toBe(DIFFICULTIES.length * LEVEL_COUNT);
  });

  it('level difficulty rises across each tier', () => {
    for (const def of DIFFICULTIES) {
      const steps = Array.from(
        { length: LEVEL_COUNT },
        (_, index) => getLevel(def.id, index).optimalSteps,
      );
      for (let index = 1; index < steps.length; index += 1) {
        expect(steps[index]!).toBeGreaterThanOrEqual(steps[index - 1]!);
      }
      expect(steps[steps.length - 1]!).toBeGreaterThan(steps[0]!);
      expect(steps[0]!).toBeGreaterThanOrEqual(3);
    }
    expect(getLevel('starter', 0).optimalSteps).toBe(3);
    expect(getLevel('starter', 7).optimalSteps).toBe(7);
    expect(getLevel('standard', 7).optimalSteps).toBe(12);
    expect(getLevel('challenge', 7).optimalSteps).toBe(21);
  });

  it('getLevel is deterministic and wraps indices in both directions', () => {
    const first = getLevel('standard', 3);
    const again = getLevel('standard', 3);
    expect(again).toBe(first);
    expect(getLevel('standard', 3 + LEVEL_COUNT)).toEqual(first);
    expect(getLevel('standard', -1)).toEqual(getLevel('standard', LEVEL_COUNT - 1));
    expect(getLevel('standard', -1 - LEVEL_COUNT)).toEqual(getLevel('standard', LEVEL_COUNT - 1));
    expect(getLevel('bogus', 0)).toEqual(getLevel('starter', 0));
    expect(getLevel('standard', Number.NaN)).toEqual(getLevel('standard', 0));
  });

  it('every level is won through the engine by playing its reference solution', () => {
    for (const def of DIFFICULTIES) {
      for (let index = 0; index < LEVEL_COUNT; index += 1) {
        const puzzle = getLevel(def.id, index);
        const engine = new LightsOutEngine(puzzle);
        let clock = 1000;
        let lastOutcomeWon = false;
        for (const cell of puzzle.optimalSolution.flatMap((value, at) => (value ? [at] : []))) {
          const outcome = engine.press(cell, clock);
          expect(outcome.kind).toBe('pressed');
          if (outcome.kind === 'pressed') lastOutcomeWon = outcome.won;
          clock += 50;
        }
        expect(lastOutcomeWon).toBe(true);
        expect(engine.status).toBe('won');
        expect(engine.lights).toBe(0);
        expect(engine.steps).toBe(puzzle.optimalSteps);
        expect(engine.hintsUsed).toBe(0);
        expect(engine.elapsed(clock + 5000)).toBe(clock - 50 - 1000);
      }
    }
  });
});

describe('rating and best records', () => {
  it('rateRun awards three stars only for an optimal run without hints', () => {
    expect(rateRun(8, 8, 0)).toBe(3);
    expect(rateRun(8, 8, 1)).toBe(2);
    expect(rateRun(9, 8, 0)).toBe(2);
    expect(rateRun(12, 8, 0)).toBe(2);
    expect(rateRun(13, 8, 0)).toBe(1);
    expect(rateRun(3, 3, 0)).toBe(3);
    expect(rateRun(5, 3, 0)).toBe(2);
    expect(rateRun(6, 3, 0)).toBe(1);
    expect(rateRun(7, 3, 4)).toBe(1);
    expect(rateRun(5, 5, 1)).toBe(2);
    expect(rateRun(5, 5, 0)).toBe(3);
    expect(rateRun(Number.POSITIVE_INFINITY, 8, 0)).toBe(1);
    expect(rateRun(8, 8, -2)).toBe(3);
  });

  it('sanitizeBestRecords drops corrupt entries and keeps valid ones', () => {
    expect(sanitizeBestRecords(null)).toEqual({});
    expect(sanitizeBestRecords([])).toEqual({});
    expect(sanitizeBestRecords('x')).toEqual({});
    const clean = sanitizeBestRecords({
      'starter-1': { bestSteps: 4, bestTimeMs: 1234.9 },
      'starter-2': { bestSteps: 0, bestTimeMs: 100 },
      'starter-3': { bestSteps: 5, bestTimeMs: -1 },
      'starter-4': { bestSteps: 5.5, bestTimeMs: 10 },
      'starter-5': { bestSteps: 5, bestTimeMs: Number.NaN },
      'starter-6': { bestSteps: 5, bestTimeMs: 10 },
      'starter-7': 'bad',
      'Bad Key': { bestSteps: 3, bestTimeMs: 10 },
      '': { bestSteps: 3, bestTimeMs: 10 },
      'random-5-0101': { bestSteps: 7, bestTimeMs: 0 },
    });
    expect(clean).toEqual({
      'starter-1': { bestSteps: 4, bestTimeMs: 1234 },
      'starter-6': { bestSteps: 5, bestTimeMs: 10 },
      'random-5-0101': { bestSteps: 7, bestTimeMs: 0 },
    });
  });

  it('sanitizeBestRecords caps stored entries to the most recent ones', () => {
    const raw: Record<string, { bestSteps: number; bestTimeMs: number }> = {};
    for (let index = 0; index < MAX_BEST_ENTRIES + 10; index += 1) {
      raw[`starter-${index}`] = { bestSteps: 3, bestTimeMs: index };
    }
    const clean = sanitizeBestRecords(raw);
    const keys = Object.keys(clean);
    expect(keys).toHaveLength(MAX_BEST_ENTRIES);
    expect(clean['starter-0']).toBeUndefined();
    expect(clean[`starter-${MAX_BEST_ENTRIES + 9}`]).toEqual({
      bestSteps: 3,
      bestTimeMs: MAX_BEST_ENTRIES + 9,
    });
  });

  it('evaluateRecord tracks new step and time records independently', () => {
    const first = evaluateRecord({}, 'starter-1', 5, 2000, 5);
    expect(first.newSteps).toBe(true);
    expect(first.newTime).toBe(true);
    expect(first.isNew).toBe(true);
    expect(first.previous).toBeNull();
    expect(first.record).toEqual({ bestSteps: 5, bestTimeMs: 2000 });
    expect(first.records['starter-1']).toEqual(first.record);

    // Same steps but faster time: only the time record is refreshed.
    const faster = evaluateRecord(first.records, 'starter-1', 5, 1500, 5);
    expect(faster.newSteps).toBe(false);
    expect(faster.newTime).toBe(true);
    expect(faster.isNew).toBe(true);
    expect(faster.previous).toEqual({ bestSteps: 5, bestTimeMs: 2000 });
    expect(faster.record).toEqual({ bestSteps: 5, bestTimeMs: 1500 });

    // Fewer steps but slower time: only the step record is refreshed.
    const shorter = evaluateRecord(faster.records, 'starter-1', 4, 1800, 4);
    expect(shorter.newSteps).toBe(true);
    expect(shorter.newTime).toBe(false);
    expect(shorter.record).toEqual({ bestSteps: 4, bestTimeMs: 1500 });

    // Worse on both counts: nothing changes.
    const worse = evaluateRecord(shorter.records, 'starter-1', 6, 3000, 4);
    expect(worse.newSteps).toBe(false);
    expect(worse.newTime).toBe(false);
    expect(worse.isNew).toBe(false);
    expect(worse.record).toEqual({ bestSteps: 4, bestTimeMs: 1500 });
  });

  it('evaluateRecord clamps impossible values and sanitizes corrupt input', () => {
    const result = evaluateRecord(
      { 'starter-1': { bestSteps: 'x', bestTimeMs: 1 }, broken: null },
      'starter-1',
      1,
      -50,
      6,
    );
    expect(result.newSteps).toBe(true);
    expect(result.newTime).toBe(true);
    expect(result.record).toEqual({ bestSteps: 6, bestTimeMs: 0 });
    expect(result.records.broken).toBeUndefined();

    const odd = evaluateRecord(null, 'weird key', Number.NaN, Number.POSITIVE_INFINITY, 3);
    expect(odd.record.bestSteps).toBe(3);
    expect(Number.isFinite(odd.record.bestTimeMs)).toBe(true);
    expect(odd.records.puzzle).toEqual(odd.record);
  });

  it('evaluateRecord keeps the most recently updated key and bounds the map size', () => {
    let records: BestRecords = {};
    for (let index = 0; index < MAX_BEST_ENTRIES + 5; index += 1) {
      records = evaluateRecord(records, `standard-${index}`, 5, 1000, 5).records;
    }
    expect(Object.keys(records)).toHaveLength(MAX_BEST_ENTRIES);
    expect(records['standard-0']).toBeUndefined();
    // Updating an existing key moves it to the end without growing the map.
    const updated = evaluateRecord(records, 'standard-5', 4, 900, 4);
    expect(Object.keys(updated.records)).toHaveLength(MAX_BEST_ENTRIES);
    const keys = Object.keys(updated.records);
    expect(keys[keys.length - 1]).toBe('standard-5');
  });
});

describe('settings and progress sanitisation', () => {
  it('sanitizeSettings backfills defaults and rejects wrong types', () => {
    expect(sanitizeSettings(null)).toEqual(DEFAULT_SETTINGS);
    expect(sanitizeSettings([])).toEqual(DEFAULT_SETTINGS);
    expect(sanitizeSettings({ autoHint: true })).toEqual({ autoHint: true });
    expect(sanitizeSettings({ autoHint: 'yes' })).toEqual({ autoHint: false });
    expect(DEFAULT_SETTINGS.autoHint).toBe(false);
  });

  it('accepts a well-formed saved progress and normalises it', () => {
    const puzzle = getLevel('starter', 0);
    const engine = new LightsOutEngine(puzzle);
    engine.press(puzzle.optimalSolution.indexOf(1), 1000);
    const saved = solvedProgress(engine, { started: false, elapsedMs: 999 });
    const clean = sanitizeProgress(saved);
    expect(clean).not.toBeNull();
    expect(clean).toEqual({
      version: 1,
      difficulty: 'starter',
      mode: 'level',
      levelIndex: 0,
      puzzleId: 'starter-1',
      size: 4,
      initialBoard: puzzle.initialBoard,
      board: engine.board,
      steps: 1,
      hintsUsed: 0,
      elapsedMs: 0,
      started: false,
      cursor: engine.cursor,
    });
  });

  it('accepts random-mode progress whose puzzle id matches its board signature', () => {
    const puzzle = generateRandomPuzzle('standard', 2025);
    const engine = new LightsOutEngine(puzzle);
    engine.press(engine.puzzle.optimalSolution.indexOf(1), 500);
    const saved = solvedProgress(engine, {
      difficulty: 'standard',
      mode: 'random',
      levelIndex: 3,
      puzzleId: puzzle.id,
    });
    const clean = sanitizeProgress(saved);
    expect(clean).not.toBeNull();
    expect(clean!.mode).toBe('random');
    expect(clean!.puzzleId).toBe(puzzle.id);
    const rebuilt = puzzleFromProgress(clean!);
    expect(rebuilt).not.toBeNull();
    expect(rebuilt!.id).toBe(puzzle.id);
    expect(rebuilt!.initialBoard).toEqual(puzzle.initialBoard);

    // A mismatched signature is rejected.
    expect(sanitizeProgress({ ...saved, puzzleId: 'random-5-0000' })).toBeNull();
  });

  it('rejects corrupt or inconsistent progress payloads', () => {
    const puzzle = getLevel('starter', 0);
    const engine = new LightsOutEngine(puzzle);
    engine.press(puzzle.optimalSolution.indexOf(1), 1000);
    const base = solvedProgress(engine);
    expect(sanitizeProgress(base)).not.toBeNull();

    const broken: unknown[] = [
      null,
      'progress',
      [],
      { ...base, version: 2 },
      { ...base, difficulty: 'easy' },
      { ...base, mode: 'daily' },
      { ...base, levelIndex: -1 },
      { ...base, levelIndex: LEVEL_COUNT },
      { ...base, levelIndex: 1.5 },
      { ...base, levelIndex: 1 }, // puzzleId still starter-1
      { ...base, size: 5 },
      { ...base, puzzleId: 'starter-2' },
      { ...base, puzzleId: 'Bad Key' },
      { ...base, puzzleId: 42 },
      { ...base, initialBoard: [1, 0] },
      { ...base, initialBoard: base.initialBoard.map(() => 0) },
      { ...base, board: base.board.map(() => 0) },
      { ...base, board: base.board.map(() => 2) },
      { ...base, board: null },
      { ...base, steps: -1 },
      { ...base, steps: 1.5 },
      { ...base, steps: '1' },
      { ...base, steps: 0 }, // board differs from initial board at zero steps
      { ...base, hintsUsed: -1 },
      { ...base, hintsUsed: 0.5 },
      { ...base, started: 'yes' },
      { ...base, elapsedMs: -1 },
      { ...base, elapsedMs: Number.NaN },
      { ...base, elapsedMs: '10' },
      { ...base, cursor: -1 },
      { ...base, cursor: 16 },
      { ...base, cursor: 1.2 },
    ];
    for (const value of broken) {
      expect(sanitizeProgress(value)).toBeNull();
    }
  });

  it('rejects unsolvable boards in saved progress', () => {
    const puzzle = getLevel('starter', 0);
    const engine = new LightsOutEngine(puzzle);
    engine.press(0, 1000);
    const base = solvedProgress(engine);
    const unsolvable = createEmptyBoard(4);
    unsolvable[0] = 1;
    expect(sanitizeProgress({ ...base, initialBoard: unsolvable })).toBeNull();
    expect(sanitizeProgress({ ...base, board: unsolvable })).toBeNull();
  });

  it('puzzleFromProgress rejects stale level payloads', () => {
    const saved = sanitizeProgress({
      ...solvedProgress(new LightsOutEngine(getLevel('starter', 0))),
    });
    expect(saved).not.toBeNull();
    expect(puzzleFromProgress(saved!)?.id).toBe('starter-1');
    const wrongBoard = { ...saved!, initialBoard: [...saved!.initialBoard] };
    wrongBoard.initialBoard[0] = wrongBoard.initialBoard[0] ? 0 : 1;
    expect(puzzleFromProgress(wrongBoard)).toBeNull();
    const wrongId = { ...saved!, puzzleId: 'starter-2' };
    expect(puzzleFromProgress(wrongId)).toBeNull();
  });
});

describe('LightsOutEngine state machine', () => {
  it('constructs from a puzzle and rejects invalid puzzles', () => {
    const puzzle = getLevel('starter', 0);
    const engine = new LightsOutEngine(puzzle);
    expect(engine.size).toBe(4);
    expect(engine.total).toBe(16);
    expect(engine.board).toEqual(puzzle.initialBoard);
    expect(engine.board).not.toBe(puzzle.initialBoard);
    expect(engine.optimalSteps).toBe(puzzle.optimalSteps);
    expect(engine.steps).toBe(0);
    expect(engine.hintsUsed).toBe(0);
    expect(engine.status).toBe('playing');
    expect(engine.cursor).toBe(0);
    expect(engine.hintIndex).toBeNull();
    expect(engine.lights).toBe(countLights(puzzle.initialBoard));
    expect(engine.elapsed(99999)).toBe(0);
    expect(engine.canUndo).toBe(false);
    expect(engine.started).toBe(false);

    expect(() => new LightsOutEngine({ ...puzzle, initialBoard: createEmptyBoard(4) })).toThrow();
    const unsolvable = createEmptyBoard(4);
    unsolvable[0] = 1;
    expect(() => new LightsOutEngine({ ...puzzle, initialBoard: unsolvable })).toThrow();
    expect(
      () => new LightsOutEngine({ ...puzzle, size: 3 as GridSize, initialBoard: [1, 0, 0] }),
    ).toThrow();
    expect(
      () => new LightsOutEngine({ ...puzzle, size: 5, initialBoard: puzzle.initialBoard }),
    ).toThrow();
  });

  it('recomputes optimal steps instead of trusting stale puzzle metadata', () => {
    const puzzle = getLevel('starter', 0);
    const stale: Puzzle = { ...puzzle, optimalSteps: 99, optimalSolution: [] };
    const engine = new LightsOutEngine(stale);
    expect(engine.optimalSteps).toBe(puzzle.optimalSteps);
    expect(engine.puzzle.optimalSolution).toEqual(puzzle.optimalSolution);
  });

  it('pressing toggles the cross, counts steps, moves the cursor and starts the clock', () => {
    const puzzle = getLevel('starter', 0);
    const engine = new LightsOutEngine(puzzle);
    const before = engine.board.slice();
    const outcome = engine.press(5, 1000);
    expect(outcome.kind).toBe('pressed');
    if (outcome.kind !== 'pressed') return;
    expect(outcome.index).toBe(5);
    expect(outcome.toggled).toEqual(neighborsOf(4, 5));
    expect(outcome.steps).toBe(1);
    expect(outcome.won).toBe(false);
    expect(outcome.lights).toBe(countLights(engine.board));
    expect(engine.board).toEqual(applyPress(before, 4, 5));
    expect(engine.steps).toBe(1);
    expect(engine.cursor).toBe(5);
    expect(engine.started).toBe(true);
    expect(engine.canUndo).toBe(true);
    expect(engine.elapsed(1500)).toBe(500);
    expect(engine.elapsed(4000)).toBe(3000);
  });

  it('ignores out-of-range, non-integer and malformed press targets', () => {
    const engine = new LightsOutEngine(getLevel('standard', 0));
    const before = engine.board.slice();
    for (const index of [-1, 25, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(engine.press(index, 1000)).toEqual({ kind: 'ignored' });
    }
    expect(engine.board).toEqual(before);
    expect(engine.steps).toBe(0);
    expect(engine.started).toBe(false);
  });

  it('undo restores the previous board, steps and hint count, and respects the undo cap', () => {
    const puzzle = getLevel('standard', 0);
    const engine = new LightsOutEngine(puzzle);
    const initial = engine.board.slice();
    engine.press(0, 1000);
    engine.hint();
    expect(engine.hintsUsed).toBe(1);
    const afterFirst = engine.board.slice();
    engine.press(12, 1100);
    expect(engine.steps).toBe(2);
    expect(engine.undo()).toBe(true);
    expect(engine.board).toEqual(afterFirst);
    expect(engine.steps).toBe(1);
    expect(engine.hintsUsed).toBe(1);
    expect(engine.undo()).toBe(true);
    expect(engine.board).toEqual(initial);
    expect(engine.steps).toBe(0);
    expect(engine.hintsUsed).toBe(0);
    expect(engine.hintIndex).toBeNull();
    expect(engine.undo()).toBe(false);
    expect(engine.canUndo).toBe(false);

    // The undo stack is capped at MAX_UNDO entries.
    const capped = new LightsOutEngine(puzzle);
    for (let count = 0; count < MAX_UNDO + 8; count += 1) capped.press(count % 25, 1000);
    expect(capped.steps).toBe(MAX_UNDO + 8);
    let undone = 0;
    while (capped.undo()) undone += 1;
    expect(undone).toBe(MAX_UNDO);
    expect(capped.steps).toBe(8);
  });

  it('reset returns to the initial board and clears the clock, hints and undo history', () => {
    const puzzle = getLevel('starter', 2);
    const engine = new LightsOutEngine(puzzle);
    engine.press(1, 1000);
    engine.hint();
    engine.press(3, 2000);
    expect(engine.steps).toBe(2);
    engine.reset();
    expect(engine.board).toEqual(puzzle.initialBoard);
    expect(engine.steps).toBe(0);
    expect(engine.hintsUsed).toBe(0);
    expect(engine.status).toBe('playing');
    expect(engine.cursor).toBe(0);
    expect(engine.hintIndex).toBeNull();
    expect(engine.canUndo).toBe(false);
    expect(engine.started).toBe(false);
    expect(engine.elapsed(9000)).toBe(0);
    // After reset the first press starts the timer from zero again.
    engine.press(0, 9000);
    expect(engine.elapsed(9500)).toBe(500);
  });

  it('hint highlights a cell from a minimal solution, counts hints and guides to a win', () => {
    const puzzle = getLevel('standard', 3);
    const engine = new LightsOutEngine(puzzle);
    const hint = engine.hint();
    expect(hint).not.toBeNull();
    expect(hint!.remaining).toBe(puzzle.optimalSteps);
    expect(hint!.solution).toHaveLength(25);
    expect(countLights(hint!.solution)).toBe(puzzle.optimalSteps);
    expect(hint!.solution[hint!.index]).toBe(1);
    expect(engine.hintIndex).toBe(hint!.index);
    expect(engine.cursor).toBe(hint!.index);
    expect(engine.hintsUsed).toBe(1);
    expect(engine.started).toBe(false);

    // Following the highlighted cell reduces the remaining optimum by exactly one.
    const outcome = engine.press(hint!.index, 1000);
    expect(outcome.kind).toBe('pressed');
    expect(engine.hintIndex).toBeNull();
    const nextHint = engine.hint();
    expect(nextHint).not.toBeNull();
    expect(nextHint!.remaining).toBe(puzzle.optimalSteps - 1);
    expect(engine.hintsUsed).toBe(2);
    expect(engine.status).toBe('playing');

    // Following hints to the end wins the game and stops accepting further hints.
    let current = nextHint;
    let clock = 2000;
    while (current) {
      engine.press(current.index, clock);
      clock += 100;
      current = engine.hint();
    }
    expect(engine.status).toBe('won');
    expect(engine.lights).toBe(0);
    expect(engine.hintIndex).toBeNull();
    expect(engine.hint()).toBeNull();
  });

  it('undo clears the active hint highlight', () => {
    const engine = new LightsOutEngine(getLevel('starter', 1));
    engine.press(0, 1000);
    engine.hint();
    expect(engine.hintIndex).not.toBeNull();
    expect(engine.undo()).toBe(true);
    expect(engine.hintIndex).toBeNull();
  });

  it('wins when the last light goes out, locks input and freezes the clock', () => {
    const puzzle = getLevel('starter', 0);
    const engine = new LightsOutEngine(puzzle);
    const cells = puzzle.optimalSolution.flatMap((value, index) => (value ? [index] : []));
    let clock = 1000;
    let wonOutcome = false;
    for (let step = 0; step < cells.length; step += 1) {
      const outcome = engine.press(cells[step]!, clock);
      expect(outcome.kind).toBe('pressed');
      if (outcome.kind === 'pressed') {
        expect(outcome.won).toBe(step === cells.length - 1);
        wonOutcome = outcome.won;
      }
      clock += 250;
    }
    expect(wonOutcome).toBe(true);
    expect(engine.status).toBe('won');
    expect(engine.lights).toBe(0);
    expect(engine.steps).toBe(puzzle.optimalSteps);
    const frozenAt = clock - 250;
    const elapsedAtWin = engine.elapsed(frozenAt);
    expect(elapsedAtWin).toBe(frozenAt - 1000);
    expect(engine.elapsed(frozenAt + 60_000)).toBe(elapsedAtWin);
    expect(engine.press(0, clock + 1000)).toEqual({ kind: 'ignored' });
    expect(engine.undo()).toBe(false);
    expect(engine.canUndo).toBe(false);
    expect(engine.hint()).toBeNull();
    expect(engine.moveCursor(1, 0)).toBe(false);
    expect(engine.setCursor(3)).toBe(false);
    expect(engine.board).toEqual(createEmptyBoard(4));
  });

  it('pause freezes the clock and locks input; resume continues from the frozen time', () => {
    const puzzle = getLevel('standard', 1);
    const engine = new LightsOutEngine(puzzle);
    engine.press(0, 1000);
    expect(engine.elapsed(3000)).toBe(2000);
    engine.pause(3000);
    expect(engine.paused).toBe(true);
    expect(engine.elapsed(10_000)).toBe(2000);
    expect(engine.press(1, 4000)).toEqual({ kind: 'ignored' });
    expect(engine.undo()).toBe(false);
    expect(engine.hint()).toBeNull();
    expect(engine.moveCursor(1, 0)).toBe(false);
    expect(engine.setCursor(5)).toBe(false);
    expect(engine.steps).toBe(1);
    // Pausing again is a no-op.
    engine.pause(12_000);
    engine.resume(12_000);
    expect(engine.paused).toBe(false);
    expect(engine.elapsed(13_000)).toBe(3000);
    // Resuming while already running is a no-op.
    engine.resume(20_000);
    expect(engine.elapsed(21_000)).toBe(11_000);
    engine.press(1, 21_000);
    expect(engine.steps).toBe(2);
  });

  it('pausing before the first press keeps the timer idle after resume', () => {
    const engine = new LightsOutEngine(getLevel('starter', 0));
    engine.pause(1000);
    engine.resume(5000);
    expect(engine.elapsed(9000)).toBe(0);
    expect(engine.started).toBe(false);
    engine.press(0, 9000);
    expect(engine.elapsed(9500)).toBe(500);
  });

  it('keyboard cursor moves with clamping and ignores non-finite deltas', () => {
    const engine = new LightsOutEngine(getLevel('starter', 0));
    expect(engine.cursor).toBe(0);
    expect(engine.moveCursor(0, -1)).toBe(false);
    expect(engine.moveCursor(-1, 0)).toBe(false);
    expect(engine.moveCursor(0, 1)).toBe(true);
    expect(engine.cursor).toBe(1);
    expect(engine.moveCursor(1, 0)).toBe(true);
    expect(engine.cursor).toBe(5);
    expect(engine.moveCursor(0, 1)).toBe(true);
    expect(engine.cursor).toBe(6);
    expect(engine.moveCursor(5, 5)).toBe(true);
    expect(engine.cursor).toBe(15);
    expect(engine.moveCursor(1, 0)).toBe(false);
    expect(engine.moveCursor(0, 1)).toBe(false);
    expect(engine.moveCursor(Number.NaN, 0)).toBe(false);
    expect(engine.moveCursor(0, Number.POSITIVE_INFINITY)).toBe(false);
    expect(engine.setCursor(9)).toBe(true);
    expect(engine.cursor).toBe(9);
    expect(engine.setCursor(9)).toBe(false);
    expect(engine.setCursor(-1)).toBe(false);
    expect(engine.setCursor(16)).toBe(false);
    expect(engine.setCursor(2.5)).toBe(false);
    expect(engine.cursor).toBe(9);
    // Pressing moves the cursor to the pressed cell.
    engine.press(4, 1000);
    expect(engine.cursor).toBe(4);
  });

  it('exports progress and restores it into a fresh engine, continuing the clock', () => {
    const puzzle = getLevel('standard', 4);
    const source = new LightsOutEngine(puzzle);
    source.press(0, 1000);
    source.press(7, 1600);
    source.hint();
    source.setCursor(9);
    const snapshot = source.progress(2600);
    expect(snapshot).toEqual({
      puzzleId: 'standard-5',
      size: 5,
      initialBoard: puzzle.initialBoard,
      board: source.board,
      steps: 2,
      hintsUsed: 1,
      elapsedMs: 1600,
      started: true,
      cursor: 9,
    });
    const saved: SavedProgress = {
      version: 1,
      difficulty: 'standard',
      mode: 'level',
      levelIndex: 4,
      ...snapshot,
    };
    expect(sanitizeProgress(saved)).not.toBeNull();
    expect(puzzleFromProgress(saved!)?.id).toBe('standard-5');

    const restored = new LightsOutEngine(puzzle);
    expect(restored.restore(saved, 10_000)).toBe(true);
    expect(restored.board).toEqual(source.board);
    expect(restored.steps).toBe(2);
    expect(restored.hintsUsed).toBe(1);
    expect(restored.cursor).toBe(9);
    expect(restored.status).toBe('playing');
    expect(restored.hintIndex).toBeNull();
    expect(restored.canUndo).toBe(false);
    expect(restored.started).toBe(true);
    expect(restored.elapsed(10_000)).toBe(1600);
    expect(restored.elapsed(12_000)).toBe(3600);
    // The restored engine keeps playing normally.
    const outcome = restored.press(12, 12_000);
    expect(outcome.kind).toBe('pressed');
    expect(restored.steps).toBe(3);
  });

  it('restoring unstarted progress keeps the timer idle until the first press', () => {
    const puzzle = getLevel('starter', 3);
    const saved: SavedProgress = {
      version: 1,
      difficulty: 'starter',
      mode: 'level',
      levelIndex: 3,
      puzzleId: 'starter-4',
      size: 4,
      initialBoard: puzzle.initialBoard,
      board: puzzle.initialBoard,
      steps: 0,
      hintsUsed: 0,
      elapsedMs: 0,
      started: false,
      cursor: 2,
    };
    const engine = new LightsOutEngine(puzzle);
    expect(engine.restore(saved, 5000)).toBe(true);
    expect(engine.elapsed(9000)).toBe(0);
    engine.press(0, 9000);
    expect(engine.elapsed(9400)).toBe(400);
  });

  it('restoring rejects corrupt or mismatched payloads without changing state', () => {
    const puzzle = getLevel('starter', 1);
    const engine = new LightsOutEngine(puzzle);
    engine.press(2, 1000);
    const boardBefore = engine.board.slice();
    const stepsBefore = engine.steps;
    const otherPuzzle = getLevel('starter', 2);
    const mismatch: SavedProgress = {
      version: 1,
      difficulty: 'starter',
      mode: 'level',
      levelIndex: 1,
      ...engine.progress(1500),
      puzzleId: otherPuzzle.id,
      initialBoard: otherPuzzle.initialBoard,
    };
    expect(engine.restore(mismatch, 2000)).toBe(false);
    expect(engine.restore({ version: 1, nonsense: true }, 2000)).toBe(false);
    expect(engine.restore(null, 2000)).toBe(false);
    const tampered = {
      version: 1,
      difficulty: 'starter',
      mode: 'level',
      levelIndex: 1,
      ...engine.progress(1500),
    };
    expect(
      engine.restore({ ...tampered, initialBoard: puzzle.initialBoard.map(() => 0) }, 2000),
    ).toBe(false);
    expect(engine.board).toEqual(boardBefore);
    expect(engine.steps).toBe(stepsBefore);
    expect(engine.status).toBe('playing');
  });

  it('restoring clears a previous pause flag and resets undo history', () => {
    const puzzle = getLevel('challenge', 0);
    const source = new LightsOutEngine(puzzle);
    source.press(0, 1000);
    source.press(7, 2000);
    const saved: SavedProgress = {
      version: 1,
      difficulty: 'challenge',
      mode: 'level',
      levelIndex: 0,
      ...source.progress(3000),
    };
    const engine = new LightsOutEngine(puzzle);
    engine.press(1, 500);
    engine.pause(600);
    expect(engine.restore(saved, 5000)).toBe(true);
    expect(engine.paused).toBe(false);
    expect(engine.canUndo).toBe(false);
    expect(engine.elapsed(5000)).toBe(2000);
    expect(engine.elapsed(6000)).toBe(3000);
  });

  it('formats elapsed time as mm:ss and clamps invalid values', () => {
    expect(formatTime(0)).toBe('00:00');
    expect(formatTime(59_999)).toBe('00:59');
    expect(formatTime(60_000)).toBe('01:00');
    expect(formatTime(3_725_000)).toBe('62:05');
    expect(formatTime(-500)).toBe('00:00');
    expect(formatTime(Number.NaN)).toBe('00:00');
  });
});
