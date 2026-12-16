import { describe, expect, it } from 'vitest';
import {
  LEVEL_COUNT,
  TUBE_CAPACITY,
  WaterSortEngine,
  advanceProgress,
  canPour,
  clampLevel,
  createRng,
  findHint,
  generateLevel,
  getLevelDefinition,
  isCompleteTube,
  isLevelUnlocked,
  isSolvedTubes,
  newlyCompleteTubes,
  pourTubes,
  sanitizeProgress,
  solveTubes,
  topRunLength,
  type Move,
  type Tube,
} from './engine';

function clone(tubes: readonly (readonly number[])[]): Tube[] {
  return tubes.map((tube) => tube.slice());
}

function applySolution(tubes: Tube[], solution: Move[], capacity = TUBE_CAPACITY): Tube[] {
  let state = clone(tubes);
  for (const move of solution) {
    const check = canPour(state, capacity, move.from, move.to);
    expect(check.ok, `solution move ${move.from}->${move.to} should be legal`).toBe(true);
    if (!check.ok) throw new Error('illegal solution move');
    state = pourTubes(state, check.plan);
  }
  return state;
}

function colorCounts(tubes: Tube[]): Map<number, number> {
  const counts = new Map<number, number>();
  for (const tube of tubes) {
    for (const color of tube) counts.set(color, (counts.get(color) ?? 0) + 1);
  }
  return counts;
}

describe('topRunLength', () => {
  it('counts the consecutive run at the top', () => {
    expect(topRunLength([])).toBe(0);
    expect(topRunLength([3])).toBe(1);
    expect(topRunLength([1, 2, 2, 2])).toBe(3);
    expect(topRunLength([2, 1, 2])).toBe(1);
    expect(topRunLength([0, 0, 0, 0])).toBe(4);
  });
});

describe('canPour', () => {
  it('rejects invalid sources and targets', () => {
    expect(canPour([[], []], 4, 0, 1)).toEqual({ ok: false, reason: 'empty-source' });
    expect(canPour([[1], [1]], 4, 0, 0)).toEqual({ ok: false, reason: 'same-tube' });
    expect(canPour([[1], [2]], 1, 0, 1)).toEqual({ ok: false, reason: 'full-target' });
    expect(canPour([[1], [2]], 4, 0, 1)).toEqual({ ok: false, reason: 'color-mismatch' });
    expect(canPour([[1]], 4, 0, 5)).toEqual({ ok: false, reason: 'invalid-tube' });
  });

  it('pours onto empty tubes and same-color tops', () => {
    expect(canPour([[0, 1, 1], []], 4, 0, 1)).toEqual({
      ok: true,
      plan: { from: 0, to: 1, color: 1, amount: 2 },
    });
    expect(canPour([[0, 1, 1], [1]], 4, 0, 1)).toEqual({
      ok: true,
      plan: { from: 0, to: 1, color: 1, amount: 2 },
    });
  });

  it('limits the amount by the free space of the target', () => {
    expect(
      canPour(
        [
          [0, 1, 1, 1],
          [1, 1, 1],
        ],
        4,
        0,
        1,
      ),
    ).toEqual({
      ok: true,
      plan: { from: 0, to: 1, color: 1, amount: 1 },
    });
    expect(
      canPour(
        [
          [0, 0, 2, 2],
          [2, 2, 2],
        ],
        4,
        0,
        1,
      ),
    ).toEqual({
      ok: true,
      plan: { from: 0, to: 1, color: 2, amount: 1 },
    });
  });
});

describe('pourTubes', () => {
  it('moves a top segment without mutating the input', () => {
    const tubes: Tube[] = [[0, 1, 1], [1], [2]];
    const snapshot = clone(tubes);
    const check = canPour(tubes, 4, 0, 1);
    if (!check.ok) throw new Error('expected a legal pour');
    const next = pourTubes(tubes, check.plan);
    expect(next[0]).toEqual([0]);
    expect(next[1]).toEqual([1, 1, 1]);
    expect(next[2]).toEqual([2]);
    expect(tubes).toEqual(snapshot);
  });
});

describe('completion rules', () => {
  it('treats empty and full uniform tubes as complete', () => {
    expect(isCompleteTube([], 4)).toBe(true);
    expect(isCompleteTube([0, 0, 0, 0], 4)).toBe(true);
    expect(isCompleteTube([0, 0], 4)).toBe(false);
    expect(isCompleteTube([0, 0, 0, 1], 4)).toBe(false);
  });

  it('detects a solved board only when every tube is complete', () => {
    expect(isSolvedTubes([[0, 0, 0, 0], [1, 1, 1, 1], []], 4)).toBe(true);
    expect(isSolvedTubes([[0, 0], [0, 0], []], 4)).toBe(false);
    expect(
      isSolvedTubes(
        [
          [0, 0, 0, 1],
          [1, 1, 1, 0],
        ],
        4,
      ),
    ).toBe(false);
  });

  it('reports newly completed tubes after a pour', () => {
    const before: Tube[] = [[0, 0, 0], [0], [1, 1, 1, 1], []];
    const check = canPour(before, 4, 0, 1);
    if (!check.ok) throw new Error('expected a legal pour');
    const after = pourTubes(before, check.plan);
    expect(after[0]).toEqual([]);
    expect(after[1]).toEqual([0, 0, 0, 0]);
    expect(newlyCompleteTubes(before, after, 4)).toEqual([1]);
  });
});

describe('WaterSortEngine', () => {
  it('builds a playable level from the catalogue', () => {
    const engine = new WaterSortEngine(1);
    const snapshot = engine.getSnapshot();
    const definition = getLevelDefinition(1);
    expect(snapshot.level).toBe(1);
    expect(snapshot.colors).toBe(definition.colors);
    expect(snapshot.capacity).toBe(TUBE_CAPACITY);
    expect(snapshot.tubes.length).toBe(definition.colors + definition.emptyTubes);
    expect(snapshot.tubes.filter((tube) => tube.length === 0)).toHaveLength(definition.emptyTubes);
    expect(snapshot.moves).toBe(0);
    expect(snapshot.won).toBe(false);
    expect(snapshot.canUndo).toBe(false);
  });

  it('applies legal pours, rejects illegal ones and detects the win', () => {
    const engine = new WaterSortEngine(1, {
      tubes: [[0, 0, 0], [0], [1, 1, 1, 1], []],
    });
    const illegal = engine.pour(0, 2);
    expect(illegal).toEqual({ kind: 'invalid', reason: 'full-target' });
    expect(engine.moves).toBe(0);

    const result = engine.pour(0, 1);
    expect(result.kind).toBe('poured');
    if (result.kind !== 'poured') return;
    expect(result.amount).toBe(3);
    expect(result.completed).toEqual([1]);
    expect(result.won).toBe(true);
    expect(engine.moves).toBe(1);
    expect(engine.won).toBe(true);
    expect(engine.getSnapshot().complete[0]).toBe(true);
    expect(engine.canPour(1, 2)).toEqual({ ok: false, reason: 'finished' });
  });

  it('undoes several steps and refuses to undo past the start', () => {
    const engine = new WaterSortEngine(1, {
      tubes: [[0, 1, 0], [1, 2], [0, 1, 2], [2, 2], [], []],
    });
    const initial = clone(engine.tubes);
    const first = engine.pour(1, 4);
    expect(first.kind).toBe('poured');
    const second = engine.pour(0, 5);
    expect(second.kind).toBe('poured');
    expect(engine.moves).toBe(2);
    expect(engine.undo()).toBe(true);
    expect(engine.moves).toBe(1);
    expect(engine.undo()).toBe(true);
    expect(engine.moves).toBe(0);
    expect(engine.tubes).toEqual(initial);
    expect(engine.undo()).toBe(false);
  });

  it('restarts back to the initial board and clears the undo stack', () => {
    const engine = new WaterSortEngine(2);
    const initial = clone(engine.tubes);
    const hint = engine.hint();
    expect(hint).not.toBeNull();
    if (!hint) return;
    const result = engine.pour(hint.from, hint.to);
    expect(result.kind).toBe('poured');
    expect(engine.getSnapshot().canUndo).toBe(true);
    engine.restart();
    expect(engine.tubes).toEqual(initial);
    expect(engine.moves).toBe(0);
    expect(engine.won).toBe(false);
    expect(engine.getSnapshot().canUndo).toBe(false);
  });
});

describe('level generation', () => {
  it('generates every catalogue level solvable with a verified solution', () => {
    for (let level = 1; level <= LEVEL_COUNT; level += 1) {
      const generated = generateLevel(level);
      const definition = getLevelDefinition(level);
      expect(generated.level).toBe(level);
      expect(generated.capacity).toBe(TUBE_CAPACITY);
      expect(generated.solution.length).toBeGreaterThan(0);
      expect(generated.tubes).toHaveLength(definition.colors + definition.emptyTubes);

      const counts = colorCounts(generated.tubes);
      expect(counts.size).toBe(definition.colors);
      for (const count of counts.values()) expect(count).toBe(TUBE_CAPACITY);

      const finished = applySolution(generated.tubes, generated.solution);
      expect(isSolvedTubes(finished, generated.capacity)).toBe(true);
      expect(
        generated.tubes.every((tube) => tube.length < generated.capacity || new Set(tube).size > 1),
      ).toBe(true);
    }
  });

  it('is deterministic for the same seed and varies across seeds', () => {
    const first = generateLevel(13);
    const second = generateLevel(13);
    expect(second.tubes).toEqual(first.tubes);
    expect(second.solution).toEqual(first.solution);

    const other = generateLevel(13, { seed: 7 });
    expect(other.tubes).not.toEqual(first.tubes);
  });

  it('stays solvable across many seeds', () => {
    for (const level of [1, 5, 10, 17, 26, 30]) {
      for (let seed = 1; seed <= 5; seed += 1) {
        const generated = generateLevel(level, { seed });
        const finished = applySolution(generated.tubes, generated.solution);
        expect(isSolvedTubes(finished, generated.capacity)).toBe(true);
      }
    }
  });

  it('ramps difficulty with more colors and keeps a valid table', () => {
    let previousColors = 0;
    for (let level = 1; level <= LEVEL_COUNT; level += 1) {
      const definition = getLevelDefinition(level);
      expect(definition.colors).toBeGreaterThanOrEqual(previousColors);
      expect(definition.colors).toBeGreaterThanOrEqual(3);
      expect(definition.colors).toBeLessThanOrEqual(10);
      expect(definition.emptyTubes).toBeGreaterThanOrEqual(2);
      expect(definition.emptyTubes).toBeLessThanOrEqual(3);
      expect(definition.capacity).toBe(TUBE_CAPACITY);
      previousColors = definition.colors;
    }
    expect(getLevelDefinition(1).colors).toBe(3);
    expect(getLevelDefinition(LEVEL_COUNT).colors).toBe(10);
    expect(getLevelDefinition(999).level).toBe(LEVEL_COUNT);
    expect(getLevelDefinition(-5).level).toBe(1);
    expect(clampLevel(Number.NaN)).toBe(1);
  });
});

describe('solver and hints', () => {
  it('solves a shuffled board and reports already solved boards', () => {
    const board: Tube[] = [[1, 0, 1, 0], [0, 1, 0, 1], [], []];
    const result = solveTubes(board, 4);
    expect(result.solved).toBe(true);
    expect(result.moves.length).toBeGreaterThan(0);
    expect(isSolvedTubes(applySolution(board, result.moves), 4)).toBe(true);

    const solved = solveTubes([[0, 0, 0, 0], [1, 1, 1, 1], []], 4);
    expect(solved).toEqual({ solved: true, moves: [], nodes: 0, limited: false });
  });

  it('reports dead ends and node limits honestly', () => {
    const deadEnd: Tube[] = [
      [0, 1, 0, 1],
      [1, 0, 1, 0],
    ];
    const blocked = solveTubes(deadEnd, 4);
    expect(blocked.solved).toBe(false);
    expect(blocked.moves).toEqual([]);

    const limited = solveTubes([[1, 0, 1, 0], [0, 1, 0, 1], [], []], 4, { maxNodes: 1 });
    expect(limited.limited).toBe(true);
  });

  it('suggests a legal, useful move and never suggests anything on a solved board', () => {
    const board: Tube[] = [[0, 0, 0], [0], [1, 1, 1, 1], []];
    const hint = findHint(board, 4);
    expect(hint).not.toBeNull();
    if (!hint) return;
    const check = canPour(board, 4, hint.from, hint.to);
    expect(check.ok).toBe(true);
    if (!check.ok) return;
    const next = pourTubes(board, check.plan);
    expect(newlyCompleteTubes(board, next, 4).length).toBeGreaterThan(0);

    expect(findHint([[0, 0, 0, 0], [1, 1, 1, 1], []], 4)).toBeNull();
    expect(findHint([[0, 0], [], []], 4)).toBeNull();
  });
});

describe('progress persistence helpers', () => {
  it('sanitizes stored progress', () => {
    expect(sanitizeProgress(null)).toEqual({ cleared: 0, currentLevel: 1 });
    expect(sanitizeProgress('nope')).toEqual({ cleared: 0, currentLevel: 1 });
    expect(sanitizeProgress({ cleared: 5, currentLevel: 3 })).toEqual({
      cleared: 5,
      currentLevel: 3,
    });
    expect(sanitizeProgress({ cleared: 5.9, currentLevel: 99 })).toEqual({
      cleared: 5,
      currentLevel: 6,
    });
    expect(sanitizeProgress({ cleared: -3, currentLevel: 0 })).toEqual({
      cleared: 0,
      currentLevel: 1,
    });
    expect(sanitizeProgress({ cleared: 99, currentLevel: 99 })).toEqual({
      cleared: LEVEL_COUNT,
      currentLevel: LEVEL_COUNT,
    });
    expect(sanitizeProgress({ cleared: 4 }, 10)).toEqual({ cleared: 4, currentLevel: 5 });
    expect(sanitizeProgress({ cleared: 4, currentLevel: 'x' })).toEqual({
      cleared: 4,
      currentLevel: 5,
    });
  });

  it('advances progress after a clear', () => {
    expect(advanceProgress({ cleared: 0, currentLevel: 1 }, 1)).toEqual({
      cleared: 1,
      currentLevel: 2,
    });
    expect(advanceProgress({ cleared: 5, currentLevel: 6 }, 2)).toEqual({
      cleared: 5,
      currentLevel: 6,
    });
    expect(advanceProgress({ cleared: 5, currentLevel: 6 }, 6)).toEqual({
      cleared: 6,
      currentLevel: 7,
    });
    expect(advanceProgress({ cleared: 29, currentLevel: 30 }, 30)).toEqual({
      cleared: 30,
      currentLevel: 30,
    });
  });

  it('unlocks the next level only', () => {
    const progress = { cleared: 4, currentLevel: 3 };
    expect(isLevelUnlocked(1, progress)).toBe(true);
    expect(isLevelUnlocked(5, progress)).toBe(true);
    expect(isLevelUnlocked(6, progress)).toBe(false);
    expect(isLevelUnlocked(LEVEL_COUNT, { cleared: LEVEL_COUNT, currentLevel: 30 })).toBe(true);
  });
});

describe('random source', () => {
  it('is deterministic per seed and stays within [0, 1)', () => {
    const first = createRng(42);
    const second = createRng(42);
    for (let index = 0; index < 20; index += 1) {
      const value = first();
      expect(value).toBe(second());
      expect(value).toBeGreaterThanOrEqual(0);
      expect(value).toBeLessThan(1);
    }
  });
});
