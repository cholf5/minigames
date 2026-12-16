import { describe, expect, it } from 'vitest';
import {
  BUILT_IN_LEVELS,
  DIR_DOWN,
  DIR_LEFT,
  DIR_RIGHT,
  DIR_UP,
  HINT_LIMIT,
  PIPE_OPENINGS,
  PipeConnectEngine,
  cellIndex,
  computeConnections,
  createLevel,
  emptyProgress,
  evaluateBest,
  formatTime,
  getLevel,
  isLevelId,
  normalizeRotation,
  openingsOf,
  oppositeDirection,
  rememberLevel,
  resolveStartIndex,
  rotateDirection,
  sameOpenings,
  sanitizeProgress,
  type Direction,
  type PipeType,
  type Tile,
} from './engine';
import type { LevelSource } from './levels';

function tile(type: PipeType, fixedOpenings: readonly Direction[] = []): Tile {
  return {
    row: 0,
    col: 0,
    type,
    solutionRotation: 0,
    locked: type === 'source' || type === 'sink' || type === 'empty' || type === 'cross',
    fixedOpenings: type === 'cross' ? PIPE_OPENINGS.cross : fixedOpenings,
  };
}

function levelById(id: string) {
  const level = getLevel(id);
  if (!level) throw new Error(`Missing level ${id}`);
  return level;
}

function expectPath(level: ReturnType<typeof levelById>, path: readonly number[]): void {
  expect(path.length).toBeGreaterThan(0);
  expect(path[0]).toBe(level.sourceIndex);
  expect(path[path.length - 1]).toBe(level.sinkIndex);
  for (let index = 1; index < path.length; index += 1) {
    const previous = path[index - 1]!;
    const current = path[index]!;
    const rowDelta = Math.abs(Math.floor(previous / level.cols) - Math.floor(current / level.cols));
    const colDelta = Math.abs((previous % level.cols) - (current % level.cols));
    expect(rowDelta + colDelta).toBe(1);
  }
}

const LINE_LEVEL: LevelSource = {
  id: 'test-line',
  name: '测试直线',
  rows: ['S-T'],
  source: { row: 0, col: 0, dir: 1 },
  sink: { row: 0, col: 2, dir: 3 },
};

describe('direction helpers', () => {
  it('flips and rotates directions', () => {
    expect(oppositeDirection(DIR_UP)).toBe(DIR_DOWN);
    expect(oppositeDirection(DIR_RIGHT)).toBe(DIR_LEFT);
    expect(oppositeDirection(DIR_DOWN)).toBe(DIR_UP);
    expect(oppositeDirection(DIR_LEFT)).toBe(DIR_RIGHT);
    expect(rotateDirection(DIR_UP, 1)).toBe(DIR_RIGHT);
    expect(rotateDirection(DIR_UP, 3)).toBe(DIR_LEFT);
    expect(rotateDirection(DIR_LEFT, 2)).toBe(DIR_RIGHT);
    expect(rotateDirection(DIR_UP, -1)).toBe(DIR_LEFT);
  });

  it('normalizes rotations', () => {
    expect(normalizeRotation(0)).toBe(0);
    expect(normalizeRotation(4)).toBe(0);
    expect(normalizeRotation(5)).toBe(1);
    expect(normalizeRotation(-1)).toBe(3);
    expect(normalizeRotation(2.7)).toBe(2);
    expect(normalizeRotation(Number.NaN)).toBe(0);
  });
});

describe('tile openings', () => {
  it('rotates straight pipes between vertical and horizontal', () => {
    const straight = tile('straight');
    expect(openingsOf(straight, 0)).toEqual([DIR_UP, DIR_DOWN]);
    expect(openingsOf(straight, 1)).toEqual([DIR_RIGHT, DIR_LEFT]);
    expect(openingsOf(straight, 2)).toEqual([DIR_DOWN, DIR_UP]);
    expect(openingsOf(straight, 3)).toEqual([DIR_LEFT, DIR_RIGHT]);
    expect(sameOpenings(openingsOf(straight, 0), openingsOf(straight, 2))).toBe(true);
    expect(sameOpenings(openingsOf(straight, 0), openingsOf(straight, 1))).toBe(false);
  });

  it('rotates elbows through all four corners', () => {
    const elbow = tile('elbow');
    expect(openingsOf(elbow, 0)).toEqual([DIR_UP, DIR_RIGHT]);
    expect(openingsOf(elbow, 1)).toEqual([DIR_RIGHT, DIR_DOWN]);
    expect(openingsOf(elbow, 2)).toEqual([DIR_DOWN, DIR_LEFT]);
    expect(openingsOf(elbow, 3)).toEqual([DIR_LEFT, DIR_UP]);
  });

  it('rotates tees and keeps crosses fully open', () => {
    const tee = tile('tee');
    expect(openingsOf(tee, 0)).toEqual([DIR_UP, DIR_RIGHT, DIR_DOWN]);
    expect(openingsOf(tee, 1)).toEqual([DIR_RIGHT, DIR_DOWN, DIR_LEFT]);
    expect(openingsOf(tee, 2)).toEqual([DIR_DOWN, DIR_LEFT, DIR_UP]);
    expect(openingsOf(tee, 3)).toEqual([DIR_LEFT, DIR_UP, DIR_RIGHT]);

    const cross = tile('cross');
    expect(openingsOf(cross, 0)).toEqual(PIPE_OPENINGS.cross);
    expect(openingsOf(cross, 2)).toEqual(PIPE_OPENINGS.cross);
  });

  it('keeps fixed endpoints locked to their declared direction', () => {
    const source = tile('source', [DIR_DOWN]);
    expect(source.locked).toBe(true);
    expect(openingsOf(source, 0)).toEqual([DIR_DOWN]);
    expect(openingsOf(source, 3)).toEqual([DIR_DOWN]);
    expect(openingsOf(tile('empty'), 0)).toEqual([]);
  });
});

describe('built-in levels', () => {
  it('ships ten unique, well-formed levels', () => {
    expect(BUILT_IN_LEVELS).toHaveLength(10);
    expect(new Set(BUILT_IN_LEVELS.map((level) => level.id)).size).toBe(10);
    expect(new Set(BUILT_IN_LEVELS.map((level) => level.name)).size).toBe(10);
    for (const level of BUILT_IN_LEVELS) {
      expect(level.id).toMatch(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);
      expect(level.rows).toBeGreaterThanOrEqual(4);
      expect(level.cols).toBeGreaterThanOrEqual(4);
      expect(level.tiles).toHaveLength(level.rows * level.cols);
      expect(isLevelId(level.id)).toBe(true);
    }
  });

  it('solves every level with its authored solution and not with its scramble', () => {
    for (const level of BUILT_IN_LEVELS) {
      const solved = computeConnections(level, level.solution);
      expect(solved.sinkReached, level.id).toBe(true);
      expectPath(level, solved.path);

      const scrambled = computeConnections(level, level.initial);
      expect(scrambled.sinkReached, level.id).toBe(false);
      expect(scrambled.path).toEqual([]);
    }
  });

  it('starts every movable pipe functionally misaligned', () => {
    for (const level of BUILT_IN_LEVELS) {
      let movable = 0;
      for (let cell = 0; cell < level.tiles.length; cell += 1) {
        const current = level.tiles[cell]!;
        if (current.locked) continue;
        movable += 1;
        expect(
          sameOpenings(
            openingsOf(current, level.initial[cell]!),
            openingsOf(current, level.solution[cell]!),
          ),
          `${level.id} cell ${cell}`,
        ).toBe(false);
      }
      expect(movable).toBeGreaterThan(3);
    }
  });

  it('is deterministic for the same seed and reproducible across builds', () => {
    const first = createLevel(LINE_LEVEL, 5);
    const second = createLevel(LINE_LEVEL, 5);
    expect(first.initial).toEqual(second.initial);
    expect(createLevel(LINE_LEVEL).initial).toEqual(second.initial);
  });
});

describe('water connectivity', () => {
  const line = createLevel(LINE_LEVEL);

  it('connects a straight line and reports the path', () => {
    const horizontal = computeConnections(line, [0, 1, 0]);
    expect(horizontal.sinkReached).toBe(true);
    expect(horizontal.path).toEqual([0, 1, 2]);
    expect(horizontal.wetCells).toBe(3);
    expect(horizontal.wetArms[0 * 4 + DIR_RIGHT]).toBe(true);
    expect(horizontal.wetArms[1 * 4 + DIR_LEFT]).toBe(true);
    expect(horizontal.wetArms[1 * 4 + DIR_RIGHT]).toBe(true);
    expect(horizontal.wetArms[2 * 4 + DIR_LEFT]).toBe(true);
  });

  it('reports a broken link when a pipe is misaligned', () => {
    const vertical = computeConnections(line, [0, 0, 0]);
    expect(vertical.sinkReached).toBe(false);
    expect(vertical.reachable).toEqual([true, false, false]);
    expect(vertical.wetCells).toBe(1);
    expect(vertical.path).toEqual([]);
    expect(vertical.wetArms[0 * 4 + DIR_RIGHT]).toBe(false);
  });

  it('floods tee dead ends without needing them for the win', () => {
    const level = levelById('forked-well');
    const state = computeConnections(level, level.solution);
    const tee = cellIndex(level.cols, 0, 2);
    const deadEnd = cellIndex(level.cols, 1, 2);
    expect(state.sinkReached).toBe(true);
    expect(state.reachable[deadEnd]).toBe(true);
    expect(state.wetArms[tee * 4 + DIR_DOWN]).toBe(true);
    expect(state.path).not.toContain(deadEnd);
  });

  it('leaves disconnected loops dry while flooding reachable branches', () => {
    const level = levelById('ring-gear');
    const state = computeConnections(level, level.solution);
    expect(state.sinkReached).toBe(true);
    const loopCells = [
      cellIndex(level.cols, 2, 0),
      cellIndex(level.cols, 2, 1),
      cellIndex(level.cols, 3, 0),
      cellIndex(level.cols, 3, 1),
    ];
    for (const cell of loopCells) {
      expect(state.reachable[cell], `loop cell ${cell}`).toBe(false);
      expect(state.wetArms[cell * 4]).toBe(false);
    }
  });

  it('lets water spread across a cross junction in both directions', () => {
    const level = levelById('crossroads');
    const state = computeConnections(level, level.solution);
    const cross = cellIndex(level.cols, 2, 2);
    expect(state.sinkReached).toBe(true);
    expect(state.wetArms[cross * 4 + DIR_LEFT]).toBe(true);
    expect(state.wetArms[cross * 4 + DIR_RIGHT]).toBe(true);
    expect(state.wetArms[cross * 4 + DIR_UP]).toBe(true);
    expect(state.wetArms[cross * 4 + DIR_DOWN]).toBe(true);
    expect(state.path).toEqual([
      cellIndex(level.cols, 0, 2),
      cellIndex(level.cols, 1, 2),
      cross,
      cellIndex(level.cols, 3, 2),
      cellIndex(level.cols, 4, 2),
    ]);
  });
});

describe('level parsing', () => {
  it('rejects malformed levels', () => {
    const base: LevelSource = {
      id: 'bad',
      name: '坏关卡',
      rows: ['S-T'],
      source: { row: 0, col: 0, dir: 1 },
      sink: { row: 0, col: 2, dir: 3 },
    };
    expect(() => createLevel({ ...base, id: '' })).toThrow();
    expect(() => createLevel({ ...base, name: '' })).toThrow();
    expect(() => createLevel({ ...base, rows: [] })).toThrow();
    expect(() => createLevel({ ...base, rows: ['S-T', 'S-T'] })).toThrow();
    expect(() => createLevel({ ...base, rows: ['S-TT'] })).toThrow();
    expect(() => createLevel({ ...base, rows: ['SXT'] })).toThrow();
    expect(() => createLevel({ ...base, rows: ['S.T'] })).toThrow();
    expect(() => createLevel({ ...base, rows: ['S-T', '--'] })).toThrow();
    expect(() =>
      createLevel({
        ...base,
        source: { row: 0, col: 0, dir: 1 },
        sink: { row: 0, col: 0, dir: 1 },
      }),
    ).toThrow();
    expect(() => createLevel({ ...base, sink: { row: 0, col: 9, dir: 3 } })).toThrow();
    expect(() => createLevel({ ...base, sink: { row: 0, col: 2, dir: 9 as 0 } })).toThrow();
  });

  it('requires the source and sink characters to sit on their declared cells', () => {
    const source = { row: 0, col: 0, dir: 1 as const };
    expect(() =>
      createLevel({ id: 'a', name: 'A', rows: ['.T'], source, sink: { row: 0, col: 1, dir: 3 } }),
    ).toThrow();
    expect(() =>
      createLevel({ id: 'b', name: 'B', rows: ['S.'], source, sink: { row: 0, col: 1, dir: 3 } }),
    ).toThrow();
  });

  it('rejects a level with no rotatable pipe', () => {
    expect(() =>
      createLevel({
        id: 'locked',
        name: '锁定',
        rows: ['S+T'],
        source: { row: 0, col: 0, dir: 1 },
        sink: { row: 0, col: 2, dir: 3 },
      }),
    ).toThrow(/rotatable/);
  });
});

describe('game engine', () => {
  const line = createLevel(LINE_LEVEL);

  it('starts idle with the scrambled board', () => {
    const engine = new PipeConnectEngine(line);
    expect(engine.status).toBe('playing');
    expect(engine.startedAt).toBeNull();
    expect(engine.elapsed(1000)).toBe(0);
    expect(engine.moves).toBe(0);
    expect(engine.hintsUsed).toBe(0);
    expect(engine.rotations).toEqual([...line.initial]);
    expect(engine.connection().sinkReached).toBe(false);
  });

  it('rejects invalid or locked rotations without starting the clock', () => {
    const engine = new PipeConnectEngine(line);
    expect(engine.rotate(-1, 1000)).toBeNull();
    expect(engine.rotate(99, 1000)).toBeNull();
    expect(engine.rotate(0.5, 1000)).toBeNull();

    const locked = engine.rotate(0, 1000);
    expect(locked).not.toBeNull();
    expect(locked?.locked).toBe(true);
    expect(engine.startedAt).toBeNull();
    expect(engine.moves).toBe(0);
    expect(engine.rotationAt(0)).toBe(0);
  });

  it('rotates a pipe, starts the clock and wins when the line is level', () => {
    const engine = new PipeConnectEngine(line);
    const result = engine.rotate(1, 1000);
    expect(result).not.toBeNull();
    expect(result?.locked).toBe(false);
    expect(result?.won).toBe(true);
    expect(engine.startedAt).toBe(1000);
    expect(engine.moves).toBe(1);
    expect(engine.status).toBe('won');
    expect(engine.elapsed(2500)).toBe(0);
    expect(engine.rotate(1, 3000)).toBeNull();
  });

  it('keeps counting time until the level is actually solved', () => {
    const level = levelById('master-grid');
    const engine = new PipeConnectEngine(level);
    engine.rotate(level.solutionPath[1]!, 1000);
    expect(engine.status).toBe('playing');
    expect(engine.elapsed(2500)).toBe(1500);
  });

  it('freezes the clock and blocks rotations while paused', () => {
    const level = levelById('master-grid');
    const engine = new PipeConnectEngine(level);
    const first = engine.rotate(level.solutionPath[1]!, 1000);
    expect(first?.locked).toBe(false);
    expect(engine.pause(2000)).toBe(true);
    expect(engine.pause(2500)).toBe(false);
    expect(engine.rotate(level.solutionPath[2]!, 3000)).toBeNull();
    expect(engine.elapsed(9000)).toBe(1000);
    expect(engine.resume(9000)).toBe(true);
    expect(engine.elapsed(10_000)).toBe(2000);
    expect(engine.rotate(level.solutionPath[2]!, 10_000)).not.toBeNull();
  });

  it('resets the board, clock and counters', () => {
    const level = levelById('master-grid');
    const engine = new PipeConnectEngine(level);
    engine.rotate(level.solutionPath[1]!, 1000);
    engine.hint(2000);
    expect(engine.moves).toBe(1);
    expect(engine.hintsUsed).toBe(1);
    engine.reset();
    expect(engine.rotations).toEqual([...level.initial]);
    expect(engine.moves).toBe(0);
    expect(engine.hintsUsed).toBe(0);
    expect(engine.status).toBe('playing');
    expect(engine.startedAt).toBeNull();
    expect(engine.elapsed(9999)).toBe(0);
    expect(engine.hinted.every((value) => value === false)).toBe(true);
  });

  it('uses hints on wrong pipes, respects the budget and can win', () => {
    const lineEngine = new PipeConnectEngine(line);
    const hint = lineEngine.hint(1000);
    expect(hint).not.toBeNull();
    expect(hint?.cell).toBe(1);
    expect(hint?.won).toBe(true);
    expect(lineEngine.hintsUsed).toBe(1);
    expect(lineEngine.hinted[1]).toBe(true);
    expect(openingsOf(line.tiles[1]!, lineEngine.rotations[1]!)).toEqual(
      openingsOf(line.tiles[1]!, line.solution[1]!),
    );
    expect(lineEngine.hint(2000)).toBeNull();

    const engine = new PipeConnectEngine(levelById('master-grid'));
    const targets: number[] = [];
    for (let index = 0; index < HINT_LIMIT; index += 1) {
      const next = engine.hint(1000 + index);
      expect(next).not.toBeNull();
      targets.push(next!.cell);
      expect(engine.level.solutionPath).toContain(next!.cell);
    }
    expect(new Set(targets).size).toBe(HINT_LIMIT);
    expect(engine.hintsLeft).toBe(0);
    expect(engine.hint(5000)).toBeNull();
    expect(engine.status).toBe('playing');
  });

  it('reports locked cells and wins correctly on the authored solution', () => {
    const engine = new PipeConnectEngine(line);
    const source = engine.rotate(0, 1000);
    expect(source?.locked).toBe(true);
    expect(source?.won).toBe(false);
  });
});

describe('progress persistence', () => {
  it('sanitizes arbitrary stored data', () => {
    expect(sanitizeProgress(null)).toEqual(emptyProgress());
    expect(sanitizeProgress('nope')).toEqual(emptyProgress());
    expect(sanitizeProgress({ lastLevelId: 'not-a-level', best: 'nope' })).toEqual(emptyProgress());

    const cleaned = sanitizeProgress({
      lastLevelId: 'first-flow',
      best: {
        'first-flow': 12_345,
        'master-grid': 999.9,
        unknown: 500,
        'round-about': -2,
        'ring-gear': Number.NaN,
        crossroads: '9' as unknown as number,
      },
    });
    expect(cleaned.lastLevelId).toBe('first-flow');
    expect(cleaned.best).toEqual({ 'first-flow': 12345, 'master-grid': 999 });
  });

  it('tracks best times and remembers the open level', () => {
    const start = emptyProgress();
    const first = evaluateBest(start, 'first-flow', 41_500);
    expect(first.newBest).toBe(true);
    expect(first.bestMs).toBe(41_500);
    expect(first.progress.best['first-flow']).toBe(41_500);

    const slower = evaluateBest(first.progress, 'first-flow', 50_000);
    expect(slower.newBest).toBe(false);
    expect(slower.previousMs).toBe(41_500);
    expect(slower.bestMs).toBe(41_500);
    expect(slower.progress.best['first-flow']).toBe(41_500);
    expect(slower.progress.lastLevelId).toBe('first-flow');

    const faster = evaluateBest(slower.progress, 'first-flow', 30_010);
    expect(faster.newBest).toBe(true);
    expect(faster.bestMs).toBe(30_010);

    const remembered = rememberLevel(faster.progress, 'master-grid');
    expect(remembered.lastLevelId).toBe('master-grid');
    expect(remembered.best).toEqual(faster.progress.best);
    expect(rememberLevel(remembered, 'bogus')).toBe(remembered);
  });

  it('resolves the starting level and formats time', () => {
    expect(resolveStartIndex(emptyProgress())).toBe(0);
    expect(resolveStartIndex({ lastLevelId: 'labyrinth', best: {} })).toBe(
      BUILT_IN_LEVELS.findIndex((level) => level.id === 'labyrinth'),
    );
    expect(formatTime(0)).toBe('00:00');
    expect(formatTime(65_400)).toBe('01:05');
    expect(formatTime(-500)).toBe('00:00');
    expect(formatTime(Number.NaN)).toBe('00:00');
  });
});
