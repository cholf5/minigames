import { describe, expect, it } from 'vitest';
import {
  DIRECTION_DELTAS,
  DIRECTIONS,
  FLOOR,
  MIN_LEVEL,
  MazeEngine,
  applyLevelResult,
  bfsDistances,
  computeVisible,
  createProgress,
  generateMaze,
  isFloor,
  levelConfig,
  makeRng,
  sanitizeProgress,
  type Direction,
  type MazeLevel,
  type Point,
} from './engine';

function indexOf(maze: MazeLevel, x: number, y: number): number {
  return y * maze.columns + x;
}

/** Shortest walkable path as directions, used to drive the engine to the exit. */
function pathToExit(maze: MazeLevel): Direction[] {
  const total = maze.cells.length;
  const previous = new Int32Array(total).fill(-2);
  const queue: number[] = [indexOf(maze, maze.entrance.x, maze.entrance.y)];
  previous[queue[0]] = -1;
  let head = 0;
  while (head < queue.length) {
    const current = queue[head];
    head += 1;
    const cx = current % maze.columns;
    const cy = (current - cx) / maze.columns;
    for (const direction of DIRECTIONS) {
      const delta = DIRECTION_DELTAS[direction];
      const nx = cx + delta.x;
      const ny = cy + delta.y;
      if (!isFloor(maze, nx, ny)) continue;
      const neighbour = indexOf(maze, nx, ny);
      if (previous[neighbour] !== -2) continue;
      previous[neighbour] = current;
      queue.push(neighbour);
    }
  }
  const exitIndex = indexOf(maze, maze.exit.x, maze.exit.y);
  expect(previous[exitIndex]).not.toBe(-2);
  const steps: Point[] = [];
  let cursor = exitIndex;
  while (cursor !== -1) {
    steps.push({ x: cursor % maze.columns, y: Math.floor(cursor / maze.columns) });
    cursor = previous[cursor];
  }
  steps.reverse();
  const directions: Direction[] = [];
  for (let index = 1; index < steps.length; index += 1) {
    const dx = steps[index].x - steps[index - 1].x;
    const dy = steps[index].y - steps[index - 1].y;
    const direction = DIRECTIONS.find((candidate) => {
      const delta = DIRECTION_DELTAS[candidate];
      return delta.x === dx && delta.y === dy;
    });
    expect(direction).toBeDefined();
    if (direction) directions.push(direction);
  }
  return directions;
}

function walkToExit(engine: MazeEngine): Direction[] {
  const directions = pathToExit(engine.maze);
  for (const direction of directions) engine.move(direction);
  return directions;
}

function floorCounts(maze: MazeLevel): { floors: number; edges: number } {
  let floors = 0;
  let edges = 0;
  for (let y = 0; y < maze.rows; y += 1) {
    for (let x = 0; x < maze.columns; x += 1) {
      if (!isFloor(maze, x, y)) continue;
      floors += 1;
      if (isFloor(maze, x + 1, y)) edges += 1;
      if (isFloor(maze, x, y + 1)) edges += 1;
    }
  }
  return { floors, edges };
}

describe('levelConfig', () => {
  it('grows the maze and tightens the lantern across levels', () => {
    const first = levelConfig(1);
    expect(first.columns).toBe(11);
    expect(first.rows).toBe(11);
    expect(first.columns % 2).toBe(1);
    expect(first.visionRadius).toBeGreaterThan(levelConfig(3).visionRadius);
    expect(levelConfig(2).columns).toBeGreaterThan(first.columns);
    expect(levelConfig(6).columns).toBe(21);
    expect(levelConfig(20).columns).toBe(21);
    expect(levelConfig(20).visionRadius).toBeGreaterThan(2);
    expect(levelConfig(1).starLimit).toBeLessThanOrEqual(5);
  });

  it('clamps invalid levels to the playable range', () => {
    expect(levelConfig(0).level).toBe(MIN_LEVEL);
    expect(levelConfig(Number.NaN).level).toBe(MIN_LEVEL);
    expect(levelConfig(3.9).level).toBe(3);
  });
});

describe('generateMaze', () => {
  it('is deterministic for a seeded random source', () => {
    const first = generateMaze(2, makeRng(42));
    const second = generateMaze(2, makeRng(42));
    expect(Array.from(first.cells)).toEqual(Array.from(second.cells));
    expect(first.exit).toEqual(second.exit);
    expect(first.stars).toEqual(second.stars);
  });

  it('builds a connected, acyclic perfect maze', () => {
    for (const level of [1, 3, 6]) {
      const maze = generateMaze(level, makeRng(100 + level));
      const distances = bfsDistances(maze, maze.entrance);
      for (let index = 0; index < maze.cells.length; index += 1) {
        if (maze.cells[index] === FLOOR) expect(distances[index]).toBeGreaterThanOrEqual(0);
      }
      const { floors, edges } = floorCounts(maze);
      const cells = ((maze.columns - 1) / 2) * ((maze.rows - 1) / 2);
      expect(floors).toBe(cells * 2 - 1);
      expect(edges).toBe(floors - 1);
      expect(isFloor(maze, maze.entrance.x, maze.entrance.y)).toBe(true);
      expect(isFloor(maze, maze.exit.x, maze.exit.y)).toBe(true);
    }
  });

  it('places the exit at the farthest cell from the entrance', () => {
    const maze = generateMaze(4, makeRng(9));
    const distances = bfsDistances(maze, maze.entrance);
    const exitDistance = distances[indexOf(maze, maze.exit.x, maze.exit.y)];
    let farthest = 0;
    for (let y = 1; y < maze.rows; y += 2) {
      for (let x = 1; x < maze.columns; x += 2) {
        farthest = Math.max(farthest, distances[indexOf(maze, x, y)]);
      }
    }
    expect(exitDistance).toBe(farthest);
    expect(exitDistance).toBeGreaterThan(0);
  });

  it('keeps stars on walkable, unique, non-terminal cells', () => {
    for (const seed of [1, 2, 3, 4, 5, 6]) {
      const maze = generateMaze(2, makeRng(seed));
      const config = levelConfig(2);
      expect(maze.stars.length).toBeGreaterThan(0);
      expect(maze.stars.length).toBeLessThanOrEqual(config.starLimit);
      const seen = new Set<string>();
      for (const star of maze.stars) {
        expect(isFloor(maze, star.x, star.y)).toBe(true);
        expect(star).not.toEqual(maze.entrance);
        expect(star).not.toEqual(maze.exit);
        const key = `${star.x},${star.y}`;
        expect(seen.has(key)).toBe(false);
        seen.add(key);
      }
    }
  });
});

describe('fog of war', () => {
  it('only reveals cells within the lantern radius', () => {
    const maze = generateMaze(1, makeRng(11));
    const visible = computeVisible(maze, maze.entrance, 0);
    expect(visible[indexOf(maze, maze.entrance.x, maze.entrance.y)]).toBe(1);
    const far = indexOf(maze, maze.columns - 2, maze.rows - 2);
    expect(visible[far]).toBe(0);

    const wide = computeVisible(maze, maze.entrance, maze.visionRadius);
    expect(wide[far]).toBe(0);
    const openNeighbour = DIRECTIONS.map((direction) => {
      const delta = DIRECTION_DELTAS[direction];
      return { x: maze.entrance.x + delta.x, y: maze.entrance.y + delta.y };
    }).find((point) => isFloor(maze, point.x, point.y));
    expect(openNeighbour).toBeDefined();
    if (openNeighbour) {
      expect(wide[indexOf(maze, openNeighbour.x, openNeighbour.y)]).toBe(1);
    }
  });

  it('keeps explored cells after the player moves away', () => {
    const engine = new MazeEngine({ rng: makeRng(21) });
    engine.begin();
    const startIndex = indexOf(engine.maze, engine.player.x, engine.player.y);
    expect(engine.explored[startIndex]).toBe(1);

    const openDirection = DIRECTIONS.find((direction) => {
      const delta = DIRECTION_DELTAS[direction];
      return isFloor(engine.maze, engine.player.x + delta.x, engine.player.y + delta.y);
    });
    expect(openDirection).toBeDefined();
    if (!openDirection) return;
    const before = Array.from(engine.explored);
    engine.move(openDirection);
    const movedIndex = indexOf(engine.maze, engine.player.x, engine.player.y);
    expect(engine.visible[movedIndex]).toBe(1);
    expect(engine.explored[movedIndex]).toBe(1);
    for (let index = 0; index < before.length; index += 1) {
      if (before[index] === 1) expect(engine.explored[index]).toBe(1);
    }
    const exploredCount = Array.from(engine.explored).filter((value) => value === 1).length;
    expect(exploredCount).toBeGreaterThanOrEqual(
      Array.from(engine.visible).filter((value) => value === 1).length,
    );
  });

  it('never reveals the far corner on a large early board', () => {
    const engine = new MazeEngine({ rng: makeRng(5) });
    engine.begin();
    const far = indexOf(engine.maze, engine.maze.columns - 2, engine.maze.rows - 2);
    expect(engine.maze.columns).toBe(11);
    expect(engine.visible[far]).toBe(0);
    expect(engine.explored[far]).toBe(0);
  });
});

describe('movement', () => {
  it('starts idle and begins on demand', () => {
    const engine = new MazeEngine({ rng: makeRng(3) });
    expect(engine.status).toBe('idle');
    expect(engine.move('down')).toEqual([]);
    expect(engine.begin()).toBe(true);
    expect(engine.status).toBe('playing');
    expect(engine.begin()).toBe(false);
  });

  it('rejects walls without spending a step', () => {
    const engine = new MazeEngine({ rng: makeRng(3) });
    engine.begin();
    expect(engine.player).toEqual(engine.maze.entrance);
    const blocked = engine.move('up');
    expect(blocked).toHaveLength(1);
    expect(blocked[0].type).toBe('blocked');
    expect(engine.steps).toBe(0);
    expect(engine.player).toEqual(engine.maze.entrance);
    // (1,1) always has walls above and to the left.
    expect(engine.move('left')[0].type).toBe('blocked');
  });

  it('moves through open corridors and tracks steps', () => {
    const engine = new MazeEngine({ rng: makeRng(3) });
    engine.begin();
    const openDirection = DIRECTIONS.find((direction) => {
      const delta = DIRECTION_DELTAS[direction];
      return isFloor(engine.maze, engine.player.x + delta.x, engine.player.y + delta.y);
    });
    if (!openDirection) throw new Error('entrance has no exit');
    const events = engine.move(openDirection);
    expect(events[0].type).toBe('move');
    expect(engine.steps).toBe(1);
    const delta = DIRECTION_DELTAS[openDirection];
    expect(engine.player).toEqual({
      x: engine.maze.entrance.x + delta.x,
      y: engine.maze.entrance.y + delta.y,
    });
  });

  it('collects a star once and announces it', () => {
    const engine = new MazeEngine({ rng: makeRng(8) });
    engine.begin();
    const star = engine.stars[0];
    expect(star).toBeDefined();
    if (!star) return;
    const directions = directionsFrom(engine.maze, engine.player, star);
    expect(directions.length).toBeGreaterThan(0);
    let starEvents = 0;
    for (const direction of directions) {
      const events = engine.move(direction);
      starEvents += events.filter((event) => event.type === 'star').length;
    }
    expect(starEvents).toBe(1);
    expect(engine.collectedStars).toBe(1);

    // Walking back over the same tile never collects it twice.
    const back = directionsFrom(engine.maze, engine.player, engine.maze.entrance);
    for (const direction of back) engine.move(direction);
    for (const direction of directionsFrom(engine.maze, engine.player, star)) {
      const events = engine.move(direction);
      expect(events.some((event) => event.type === 'star')).toBe(false);
    }
    expect(engine.collectedStars).toBe(1);
  });
});

/** BFS directions from any walkable point to another walkable point. */
function directionsFrom(maze: MazeLevel, start: Point, target: Point): Direction[] {
  const total = maze.cells.length;
  const previous = new Int32Array(total).fill(-2);
  const startIndex = indexOf(maze, start.x, start.y);
  previous[startIndex] = -1;
  const queue: number[] = [startIndex];
  let head = 0;
  while (head < queue.length) {
    const current = queue[head];
    head += 1;
    const cx = current % maze.columns;
    const cy = (current - cx) / maze.columns;
    for (const direction of DIRECTIONS) {
      const delta = DIRECTION_DELTAS[direction];
      const nx = cx + delta.x;
      const ny = cy + delta.y;
      if (!isFloor(maze, nx, ny)) continue;
      const neighbour = indexOf(maze, nx, ny);
      if (previous[neighbour] !== -2) continue;
      previous[neighbour] = current;
      queue.push(neighbour);
    }
  }
  const targetIndex = indexOf(maze, target.x, target.y);
  if (previous[targetIndex] === -2) return [];
  const points: Point[] = [];
  let cursor = targetIndex;
  while (cursor !== -1) {
    points.push({ x: cursor % maze.columns, y: Math.floor(cursor / maze.columns) });
    cursor = previous[cursor];
  }
  points.reverse();
  const directions: Direction[] = [];
  for (let index = 1; index < points.length; index += 1) {
    const dx = points[index].x - points[index - 1].x;
    const dy = points[index].y - points[index - 1].y;
    const direction = DIRECTIONS.find((candidate) => {
      const delta = DIRECTION_DELTAS[candidate];
      return delta.x === dx && delta.y === dy;
    });
    if (direction) directions.push(direction);
  }
  return directions;
}

describe('timer', () => {
  it('accrues only while playing and pauses cleanly', () => {
    const engine = new MazeEngine({ rng: makeRng(12) });
    engine.begin();
    engine.update(500);
    expect(engine.elapsedMs).toBe(500);
    engine.pause();
    expect(engine.status).toBe('paused');
    engine.update(500);
    expect(engine.elapsedMs).toBe(500);
    engine.resume();
    engine.update(250);
    expect(engine.elapsedMs).toBe(750);
    engine.update(5000);
    expect(engine.elapsedMs).toBe(1750);
  });
});

describe('level completion and progress', () => {
  it('finishes when the exit is reached and records a best time', () => {
    const engine = new MazeEngine({ rng: makeRng(77) });
    engine.begin();
    engine.update(420);
    const directions = walkToExit(engine);
    expect(engine.status).toBe('finished');
    expect(engine.steps).toBe(directions.length);
    const result = engine.lastResult;
    expect(result).not.toBeNull();
    expect(result?.level).toBe(1);
    expect(result?.isBest).toBe(true);
    expect(result?.timeMs).toBe(420);
    expect(result?.bestTimeMs).toBe(420);
    expect(result?.steps).toBe(directions.length);
    expect(engine.progress.level).toBe(1);
    expect(engine.progress.best['1']).toEqual({ timeMs: 420, steps: directions.length });
    expect(engine.move('up')).toEqual([]);
  });

  it('advances to a larger level and resets the run state', () => {
    const engine = new MazeEngine({ rng: makeRng(77) });
    engine.begin();
    walkToExit(engine);
    expect(engine.nextLevel()).toBe(true);
    expect(engine.status).toBe('playing');
    expect(engine.level).toBe(2);
    expect(engine.steps).toBe(0);
    expect(engine.elapsedMs).toBe(0);
    expect(engine.collectedStars).toBe(0);
    expect(engine.maze.columns).toBe(13);
    expect(engine.progress.level).toBe(2);
  });

  it('keeps the fastest time and ignores slower replays', () => {
    const engine = new MazeEngine({ rng: makeRng(31) });
    engine.begin();
    engine.update(300);
    walkToExit(engine);
    expect(engine.lastResult?.isBest).toBe(true);

    engine.restartLevel();
    engine.update(900);
    walkToExit(engine);
    expect(engine.lastResult?.isBest).toBe(false);
    expect(engine.progress.best['1']?.timeMs).toBe(300);

    engine.restartLevel();
    walkToExit(engine);
    expect(engine.lastResult?.isBest).toBe(true);
    expect(engine.lastResult?.timeMs).toBe(1);
  });

  it('restarts the current level without changing progress', () => {
    const engine = new MazeEngine({ rng: makeRng(13) });
    engine.begin();
    const columns = engine.maze.columns;
    const walls = Array.from(engine.maze.cells);
    const exit = engine.maze.exit;
    engine.move(pathToExit(engine.maze)[0] ?? 'up');
    engine.restartLevel();
    expect(Array.from(engine.maze.cells)).toEqual(walls);
    expect(engine.maze.exit).toEqual(exit);
    expect(engine.status).toBe('playing');
    expect(engine.level).toBe(1);
    expect(engine.steps).toBe(0);
    expect(engine.elapsedMs).toBe(0);
    expect(engine.maze.columns).toBe(columns);
    expect(engine.player).toEqual(engine.maze.entrance);
  });

  it('resumes from saved progress', () => {
    const progress = {
      level: 3,
      best: { '2': { timeMs: 5100, steps: 77 } },
    };
    const engine = new MazeEngine({ rng: makeRng(4), progress });
    expect(engine.status).toBe('idle');
    expect(engine.level).toBe(3);
    expect(engine.bestForCurrentLevel).toBeNull();
    expect(engine.progress.best['2']).toEqual({ timeMs: 5100, steps: 77 });
    engine.begin();
    expect(engine.status).toBe('playing');
  });
});

describe('progress helpers', () => {
  it('sanitizes corrupt storage payloads', () => {
    expect(sanitizeProgress(null)).toEqual(createProgress());
    expect(sanitizeProgress('nope')).toEqual(createProgress());
    expect(sanitizeProgress({ level: -5, best: 'bad' }).level).toBe(1);
    expect(sanitizeProgress({ level: 2.8 }).level).toBe(2);
    const sanitized = sanitizeProgress({
      level: 2,
      best: {
        '1': { timeMs: 1200.4, steps: 12.9 },
        '0': { timeMs: 100, steps: 1 },
        x: { timeMs: 100, steps: 1 },
        '2': { timeMs: -1, steps: 2 },
        '3': { timeMs: 900, steps: -2 },
        '4': { timeMs: 'fast', steps: 3 },
      },
    });
    expect(sanitized.level).toBe(2);
    expect(sanitized.best).toEqual({ '1': { timeMs: 1200, steps: 12 } });
  });

  it('applies best time with step tie-breaking', () => {
    const start = createProgress();
    const first = applyLevelResult(start, 1, 5000, 100);
    expect(first.isBest).toBe(true);
    expect(first.progress.best['1']).toEqual({ timeMs: 5000, steps: 100 });

    const slower = applyLevelResult(first.progress, 1, 6000, 90);
    expect(slower.isBest).toBe(false);
    expect(slower.progress).toBe(first.progress);

    const faster = applyLevelResult(first.progress, 1, 4000, 130);
    expect(faster.isBest).toBe(true);
    expect(faster.progress.best['1']).toEqual({ timeMs: 4000, steps: 130 });

    const tie = applyLevelResult(faster.progress, 1, 4000, 120);
    expect(tie.isBest).toBe(true);
    expect(tie.progress.best['1']).toEqual({ timeMs: 4000, steps: 120 });

    const tieWorseSteps = applyLevelResult(tie.progress, 1, 4000, 140);
    expect(tieWorseSteps.isBest).toBe(false);
  });

  it('never lowers the recorded progress level', () => {
    const progress = { level: 4, best: {} };
    const outcome = applyLevelResult(progress, 2, 1000, 10);
    expect(outcome.progress.level).toBe(4);
    expect(outcome.progress.best['2']).toEqual({ timeMs: 1000, steps: 10 });
  });
});
