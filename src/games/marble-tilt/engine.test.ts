import { describe, expect, it } from 'vitest';
import {
  BALL_RADIUS,
  FIELD_HEIGHT,
  FIELD_WIDTH,
  LEVELS,
  MAX_FRAME_DT,
  MAX_SPEED,
  MarbleTiltEngine,
  bestTimeFor,
  clampTilt,
  defaultProgress,
  recordLevelClear,
  sanitizeProgress,
  validateLevel,
  type MarbleLevel,
  type MarbleProgress,
} from './engine';

function makeLevel(overrides: Partial<MarbleLevel> = {}): MarbleLevel {
  return {
    id: 'test-level',
    name: '测试关卡',
    start: { x: 100, y: 360 },
    goal: { x: 900, y: 650, r: 27 },
    walls: [],
    pegs: [],
    traps: [],
    ...overrides,
  };
}

function step(engine: MarbleTiltEngine, seconds: number): ReturnType<typeof engine.update> {
  const events: ReturnType<typeof engine.update> = [];
  const calls = Math.ceil(seconds / MAX_FRAME_DT);
  for (let index = 0; index < calls; index += 1) {
    events.push(...engine.update(MAX_FRAME_DT));
  }
  return events;
}

describe('marble tilt physics', () => {
  it('accelerates the marble in the tilt direction', () => {
    const engine = new MarbleTiltEngine({ levels: [makeLevel()] });
    engine.start(0);
    engine.setTilt(1, 0);
    step(engine, 0.2);
    expect(engine.state.ball.x).toBeGreaterThan(100);
    expect(engine.state.ball.vx).toBeGreaterThan(0);
    expect(engine.state.ball.y).toBeCloseTo(360, 1);
  });

  it('normalizes diagonal tilt input to unit length', () => {
    const engine = new MarbleTiltEngine({ levels: [makeLevel()] });
    engine.start(0);
    engine.setTilt(4, 4);
    expect(Math.hypot(engine.state.tilt.x, engine.state.tilt.y)).toBeCloseTo(1, 6);
    expect(clampTilt(Number.NaN, 0.5)).toEqual({ x: 0, y: 0.5 });
  });

  it('caps the marble speed', () => {
    const engine = new MarbleTiltEngine({ levels: [makeLevel()] });
    engine.start(0);
    engine.state.ball.vx = 4000;
    engine.state.ball.vy = 1200;
    engine.update(0.01);
    expect(Math.hypot(engine.state.ball.vx, engine.state.ball.vy)).toBeLessThanOrEqual(
      MAX_SPEED + 1e-6,
    );
  });

  it('slows the marble down through drag when the table is level', () => {
    const engine = new MarbleTiltEngine({ levels: [makeLevel()] });
    engine.start(0);
    engine.state.ball.vx = 300;
    step(engine, 1);
    expect(Math.hypot(engine.state.ball.vx, engine.state.ball.vy)).toBeLessThan(300);
  });

  it('bounces off the board edge and stays inside the field', () => {
    const engine = new MarbleTiltEngine({ levels: [makeLevel()] });
    engine.start(0);
    engine.state.ball.x = FIELD_WIDTH - BALL_RADIUS - 1;
    engine.state.ball.y = 360;
    engine.state.ball.vx = 400;
    const events = engine.update(0.016);
    expect(engine.state.ball.x).toBeLessThanOrEqual(FIELD_WIDTH - BALL_RADIUS);
    expect(engine.state.ball.vx).toBeLessThan(0);
    expect(events.some((event) => event.type === 'bounce' && event.surface === 'edge')).toBe(true);
  });

  it('bounces off walls', () => {
    const level = makeLevel({ walls: [{ x: 700, y: 300, w: 40, h: 120 }] });
    const engine = new MarbleTiltEngine({ levels: [level] });
    engine.start(0);
    engine.state.ball.x = 660;
    engine.state.ball.y = 360;
    engine.state.ball.vx = 320;
    step(engine, 0.2);
    expect(engine.state.ball.x).toBeLessThan(700);
    expect(engine.state.ball.vx).toBeLessThan(0);
  });

  it('bounces off round pegs', () => {
    const level = makeLevel({ pegs: [{ x: 600, y: 360, r: 30 }] });
    const engine = new MarbleTiltEngine({ levels: [level] });
    engine.start(0);
    engine.state.ball.x = 550;
    engine.state.ball.y = 360;
    engine.state.ball.vx = 320;
    step(engine, 0.2);
    expect(engine.state.ball.vx).toBeLessThan(0);
    expect(Math.hypot(engine.state.ball.x - 600, engine.state.ball.y - 360)).toBeGreaterThanOrEqual(
      30 + BALL_RADIUS - 0.5,
    );
  });

  it('ignores unknown deltas and does not advance while idle or paused', () => {
    const engine = new MarbleTiltEngine({ levels: [makeLevel()] });
    expect(engine.update(0.5)).toHaveLength(0);
    engine.start(0);
    step(engine, 0.1);
    const time = engine.state.levelTime;
    engine.pause();
    step(engine, 0.5);
    expect(engine.state.levelTime).toBeCloseTo(time, 6);
    expect(engine.update(Number.NaN)).toHaveLength(0);
    engine.resume();
    step(engine, 0.1);
    expect(engine.state.levelTime).toBeGreaterThan(time);
  });
});

describe('marble tilt level outcomes', () => {
  it('falls into a trap, then retries the same level after a short delay', () => {
    const level = makeLevel({ traps: [{ x: 700, y: 360, r: 19 }] });
    const engine = new MarbleTiltEngine({ levels: [level] });
    engine.start(0);
    engine.state.ball.x = 700;
    engine.state.ball.y = 360;
    const events = engine.update(0.016);
    expect(events.some((event) => event.type === 'fallen')).toBe(true);
    expect(engine.state.phase).toBe('failed');
    expect(engine.state.fails).toBe(1);
    expect(engine.state.levelTime).toBeGreaterThan(0);

    let retried = false;
    for (let index = 0; index < 40 && !retried; index += 1) {
      retried = engine.update(MAX_FRAME_DT).some((event) => event.type === 'retry');
    }
    expect(retried).toBe(true);
    expect(engine.state.phase).toBe('rolling');
    expect(engine.state.ball.x).toBe(level.start.x);
    expect(engine.state.ball.y).toBe(level.start.y);
    expect(engine.state.levelTime).toBe(0);
  });

  it('clears the level when the marble reaches the goal', () => {
    const level = makeLevel({ goal: { x: 700, y: 360, r: 27 } });
    const engine = new MarbleTiltEngine({ levels: [level] });
    engine.start(0);
    engine.state.ball.x = 700;
    engine.state.ball.y = 360;
    const events = engine.update(0.016);
    const goal = events.find((event) => event.type === 'goal');
    const cleared = events.find((event) => event.type === 'cleared');
    expect(goal).toBeDefined();
    expect(cleared).toMatchObject({ levelIndex: 0, lastLevel: true, newRecord: true });
    expect(engine.state.phase).toBe('cleared');
    expect(engine.state.status).toBe('finished');
    expect(engine.state.progress.bestTimes['test-level']).toBeGreaterThan(0);
  });

  it('keeps the previous best time when a later clear is slower', () => {
    const level = makeLevel();
    const progress: MarbleProgress = {
      unlocked: 0,
      bestTimes: { 'test-level': 5 },
      clears: 1,
    };
    const engine = new MarbleTiltEngine({ levels: [level], progress });
    engine.start(0);
    engine.state.levelTime = 9;
    engine.state.ball.x = level.goal.x;
    engine.state.ball.y = level.goal.y;
    const events = engine.update(0.016);
    const cleared = events.find((event) => event.type === 'cleared');
    expect(cleared).toMatchObject({ best: 5, newRecord: false });
    expect(engine.state.progress.bestTimes['test-level']).toBe(5);
    expect(engine.state.progress.clears).toBe(2);
  });

  it('advances to the next level and resets the level timer', () => {
    const levels = [
      makeLevel({ id: 'one', goal: { x: 700, y: 360, r: 27 } }),
      makeLevel({ id: 'two', start: { x: 200, y: 200 } }),
    ];
    const engine = new MarbleTiltEngine({ levels });
    engine.start(0);
    engine.state.ball.x = 700;
    engine.state.ball.y = 360;
    engine.update(0.016);
    expect(engine.state.status).toBe('playing');
    expect(engine.nextLevel()).toBe(true);
    expect(engine.state.levelIndex).toBe(1);
    expect(engine.state.phase).toBe('rolling');
    expect(engine.state.ball.x).toBe(200);
    expect(engine.state.levelTime).toBe(0);
    expect(engine.nextLevel()).toBe(false);
  });

  it('restarts the current level from the toolbar', () => {
    const engine = new MarbleTiltEngine({ levels: [makeLevel()] });
    engine.start(0);
    engine.setTilt(1, 0);
    step(engine, 0.3);
    expect(engine.restartLevel()).toBe(true);
    expect(engine.state.ball.x).toBe(100);
    expect(engine.state.levelTime).toBe(0);
  });

  it('starts at the highest unlocked level and clamps the index', () => {
    const levels = [makeLevel({ id: 'one' }), makeLevel({ id: 'two' }), makeLevel({ id: 'three' })];
    const engine = new MarbleTiltEngine({
      levels,
      progress: { unlocked: 2, bestTimes: {}, clears: 2 },
    });
    engine.start();
    expect(engine.state.levelIndex).toBe(2);
    engine.state.status = 'idle';
    engine.start(99);
    expect(engine.state.levelIndex).toBe(2);
  });
});

describe('marble tilt level catalogue', () => {
  it('provides nine original levels with unique ids and names', () => {
    expect(LEVELS).toHaveLength(9);
    expect(new Set(LEVELS.map((level) => level.id)).size).toBe(LEVELS.length);
    expect(new Set(LEVELS.map((level) => level.name)).size).toBe(LEVELS.length);
    for (const level of LEVELS) {
      expect(level.id).toMatch(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);
      expect(level.name.length).toBeGreaterThan(0);
    }
  });

  it('keeps every level structurally valid', () => {
    for (const level of LEVELS) {
      expect(validateLevel(level), level.id).toEqual([]);
    }
  });

  it('has a reachable goal that avoids walls, pegs and trap holes', () => {
    for (const level of LEVELS) {
      expect(canReachGoal(level), level.id).toBe(true);
    }
  });

  it('rejects broken level definitions', () => {
    const broken = makeLevel({
      start: { x: 20, y: 20 },
      walls: [{ x: 0, y: 0, w: 200, h: 200 }],
      traps: [{ x: 30, y: 30, r: 19 }],
    });
    const issues = validateLevel(broken);
    expect(issues.length).toBeGreaterThan(0);
    expect(issues.join(' ')).toContain('起点');
  });

  it('keeps every level inside the logical field', () => {
    for (const level of LEVELS) {
      for (const wall of level.walls) {
        expect(wall.x).toBeGreaterThanOrEqual(0);
        expect(wall.y).toBeGreaterThanOrEqual(0);
        expect(wall.x + wall.w).toBeLessThanOrEqual(FIELD_WIDTH);
        expect(wall.y + wall.h).toBeLessThanOrEqual(FIELD_HEIGHT);
      }
      expect(level.goal.x).toBeGreaterThan(0);
      expect(level.goal.x).toBeLessThan(FIELD_WIDTH);
      expect(level.goal.y).toBeGreaterThan(0);
      expect(level.goal.y).toBeLessThan(FIELD_HEIGHT);
    }
  });
});

describe('marble tilt progress storage', () => {
  it('returns defaults for missing or corrupt data', () => {
    expect(sanitizeProgress(null)).toEqual(defaultProgress());
    expect(sanitizeProgress('nope')).toEqual(defaultProgress());
    expect(sanitizeProgress({ unlocked: Number.NaN, bestTimes: 'x', clears: -9 })).toEqual({
      unlocked: 0,
      bestTimes: {},
      clears: 0,
    });
  });

  it('drops unknown levels and clamps the unlocked index', () => {
    const progress = sanitizeProgress({
      unlocked: 99,
      bestTimes: { 'first-tilt': 12.345, 'not-a-level': 4, 'peg-garden': -2 },
      clears: 3.9,
    });
    expect(progress.unlocked).toBe(LEVELS.length - 1);
    expect(progress.bestTimes).toEqual({ 'first-tilt': 12.35 });
    expect(progress.clears).toBe(3);
  });

  it('records a clear without mutating the previous progress', () => {
    const previous: MarbleProgress = { unlocked: 0, bestTimes: {}, clears: 0 };
    const frozen = JSON.stringify(previous);
    const result = recordLevelClear(previous, LEVELS[0]!, 0, 8.456);
    expect(result.progress.unlocked).toBe(1);
    expect(result.progress.bestTimes[LEVELS[0]!.id]).toBe(8.46);
    expect(result.progress.clears).toBe(1);
    expect(result.newRecord).toBe(true);
    expect(JSON.stringify(previous)).toBe(frozen);
  });

  it('keeps the faster time and flags only real records', () => {
    const progress: MarbleProgress = {
      unlocked: 1,
      bestTimes: { [LEVELS[0]!.id]: 4 },
      clears: 1,
    };
    const slower = recordLevelClear(progress, LEVELS[0]!, 0, 6);
    expect(slower.best).toBe(4);
    expect(slower.newRecord).toBe(false);
    expect(slower.progress.unlocked).toBe(1);

    const faster = recordLevelClear(progress, LEVELS[0]!, 0, 3.2);
    expect(faster.best).toBe(3.2);
    expect(faster.newRecord).toBe(true);
    expect(bestTimeFor(faster.progress, LEVELS[0]!.id)).toBe(3.2);
    expect(bestTimeFor(faster.progress, 'missing')).toBeNull();
  });
});

/** Grid reachability check: proves each level has a path that avoids every trap hole. */
function canReachGoal(level: MarbleLevel): boolean {
  const stepSize = 8;
  const cols = Math.ceil(FIELD_WIDTH / stepSize);
  const rows = Math.ceil(FIELD_HEIGHT / stepSize);
  const margin = BALL_RADIUS + 1;

  const blocked = (x: number, y: number): boolean => {
    if (x < margin || x > FIELD_WIDTH - margin || y < margin || y > FIELD_HEIGHT - margin) {
      return true;
    }
    for (const wall of level.walls) {
      const dx = Math.max(wall.x - x, 0, x - (wall.x + wall.w));
      const dy = Math.max(wall.y - y, 0, y - (wall.y + wall.h));
      if (Math.hypot(dx, dy) < margin) return true;
    }
    for (const peg of level.pegs) {
      if (Math.hypot(peg.x - x, peg.y - y) < peg.r + margin) return true;
    }
    for (const trap of level.traps) {
      if (Math.hypot(trap.x - x, trap.y - y) < trap.r + margin) return true;
    }
    return false;
  };

  const toCell = (value: number, count: number): number =>
    Math.min(count - 1, Math.max(0, Math.floor(value / stepSize)));
  const startX = toCell(level.start.x, cols);
  const startY = toCell(level.start.y, rows);
  const goalX = toCell(level.goal.x, cols);
  const goalY = toCell(level.goal.y, rows);

  const visited = new Set<string>([`${startX},${startY}`]);
  const queue: [number, number][] = [[startX, startY]];
  while (queue.length > 0) {
    const [x, y] = queue.shift()!;
    if (x === goalX && y === goalY) return true;
    for (const [dx, dy] of [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
    ] as const) {
      const nx = x + dx;
      const ny = y + dy;
      if (nx < 0 || nx >= cols || ny < 0 || ny >= rows) continue;
      const key = `${nx},${ny}`;
      if (visited.has(key)) continue;
      if (!blocked(nx * stepSize + stepSize / 2, ny * stepSize + stepSize / 2)) {
        visited.add(key);
        queue.push([nx, ny]);
      }
    }
  }
  return false;
}
