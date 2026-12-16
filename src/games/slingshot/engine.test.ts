import { describe, expect, it } from 'vitest';
import {
  BALL_RADIUS,
  CLEAR_BONUS_PER_BALL,
  MAX_LEVEL_BALLS,
  MAX_PULL,
  MAX_SPEED,
  MAX_WIND,
  MIN_PULL,
  SLING_ANCHOR_X,
  SLING_ANCHOR_Y,
  SlingshotEngine,
  TARGET_POINTS,
  WORLD_HEIGHT,
  WORLD_WIDTH,
  applyLevelClear,
  clampPull,
  defaultProgress,
  isLevelCleared,
  jitterWind,
  launchFromPull,
  pullPower,
  sanitizeProgress,
  simulatePull,
  speedForPull,
  type LevelSpec,
  type SlingshotEvent,
} from './engine';
import { LEVELS } from './levels';

function advance(engine: SlingshotEngine, ms: number, step = 16): void {
  let remaining = ms;
  let guard = 0;
  while (remaining > 0 && guard < 2000) {
    const delta = Math.min(step, remaining);
    engine.update(delta);
    remaining -= delta;
    guard += 1;
  }
}

/** Advances until the current shot resolves (or the guard trips). */
function settleShot(engine: SlingshotEngine, maxMs = 9000): SlingshotEvent[] {
  let elapsed = 0;
  while (engine.status === 'shooting' && elapsed < maxMs) {
    engine.update(16);
    elapsed += 16;
  }
  return engine.drainEvents();
}

function makeLevel(targets: LevelSpec['targets'], balls = 3, wind = 0, name = 'Test'): LevelSpec {
  return { name, balls, wind, targets };
}

function makeEngine(
  levels: LevelSpec[],
  options: Partial<{ windJitter: number; random: () => number }> = {},
): SlingshotEngine {
  return new SlingshotEngine({
    levels,
    windJitter: options.windJitter ?? 0,
    random: options.random ?? (() => 0.5),
  });
}

function shoot(engine: SlingshotEngine, pullX: number, pullY = 0): void {
  engine.setPull(pullX, pullY);
  engine.release();
}

describe('pull mapping', () => {
  it('clamps the pull length, direction and bad input', () => {
    expect(clampPull(0, 0)).toEqual({ x: 0, y: 0 });
    expect(clampPull(Number.NaN, Number.NaN)).toEqual({ x: 0, y: 0 });

    const long = clampPull(-6, -6);
    expect(Math.hypot(long.x, long.y)).toBeCloseTo(MAX_PULL, 10);
    expect(long.x).toBeLessThan(0);
    expect(long.y).toBeLessThan(0);

    const upward = clampPull(-1, 2);
    expect(upward.y).toBe(0);
    expect(upward.x).toBe(-1);
  });

  it('maps pull distance onto speed, power and velocity', () => {
    expect(speedForPull(0)).toBe(0);
    expect(speedForPull(MAX_PULL)).toBeCloseTo(MAX_SPEED, 10);
    expect(speedForPull(MAX_PULL / 2)).toBeLessThan(MAX_SPEED / 2);
    expect(speedForPull(MAX_PULL * 4)).toBeCloseTo(MAX_SPEED, 10);
    expect(speedForPull(Number.NaN)).toBe(0);

    expect(pullPower(0, 0)).toBe(0);
    expect(pullPower(-MAX_PULL, 0)).toBe(1);
    expect(pullPower(-100, 0)).toBe(1);

    const shot = launchFromPull(-1.5, -1.5);
    expect(shot.power).toBeCloseTo(Math.hypot(1.5, 1.5) / MAX_PULL, 10);
    expect(shot.speed).toBeCloseTo(speedForPull(Math.hypot(1.5, 1.5)), 10);
    expect(shot.vx).toBeGreaterThan(0);
    expect(shot.vy).toBeGreaterThan(0);
    expect(Math.hypot(shot.vx, shot.vy)).toBeCloseTo(shot.speed, 10);

    const zero = launchFromPull(0, 0);
    expect(zero.speed).toBe(0);
    expect(zero.vx).toBe(0);
  });

  it('ignores a release with too little pull', () => {
    const engine = makeEngine([makeLevel([{ x: 15, y: 3, r: 1, kind: 'wood' }])]);
    engine.startRun(0);
    engine.setPull(-MIN_PULL / 2, 0);
    expect(engine.release()).toBeNull();
    expect(engine.status).toBe('aiming');
    expect(engine.ballsUsed).toBe(0);
    expect(engine.pullX).toBe(0);
  });
});

describe('projectile preview', () => {
  it('follows gravity and lands on the ground', () => {
    const flight = simulatePull(-3, 0, 0, 40, 6000);
    expect(flight.points.length).toBeGreaterThan(4);
    expect(flight.landed).toBe(true);
    const first = flight.points[0];
    expect(first.x).toBeCloseTo(SLING_ANCHOR_X - 3, 10);
    expect(first.y).toBeCloseTo(SLING_ANCHOR_Y, 10);
    const last = flight.points[flight.points.length - 1];
    expect(last.y).toBeCloseTo(BALL_RADIUS, 6);
    expect(last.x).toBeGreaterThan(first.x);
    expect(flight.timeMs).toBeGreaterThan(0);
  });

  it('bends the path with the wind', () => {
    const calm = simulatePull(-1.4, -0.9, 0, 40, 6000);
    const tailwind = simulatePull(-1.4, -0.9, 1.2, 40, 6000);
    const headwind = simulatePull(-1.4, -0.9, -1.2, 40, 6000);
    const calmX = calm.points[calm.points.length - 1].x;
    expect(calm.landed).toBe(true);
    expect(tailwind.points[tailwind.points.length - 1].x).toBeGreaterThan(calmX);
    expect(headwind.points[headwind.points.length - 1].x).toBeLessThan(calmX);
  });

  it('returns nothing for an unloaded sling', () => {
    const flight = simulatePull(0, 0);
    expect(flight.points).toHaveLength(0);
    expect(flight.landed).toBe(false);
  });
});

describe('target collision and destruction', () => {
  it('breaks a wooden target in one hit and clears the level', () => {
    const engine = makeEngine([makeLevel([{ x: 6, y: 3, r: 0.9, kind: 'wood' }], 3)]);
    engine.startRun(0);
    expect(engine.status).toBe('aiming');
    expect(engine.targetsTotal).toBe(1);

    shoot(engine, -1.5, 0);
    expect(engine.status).toBe('shooting');
    const events = settleShot(engine);

    const hit = events.find((event) => event.type === 'hit');
    expect(hit).toMatchObject({ type: 'hit', destroyed: true, kind: 'wood', points: 100 });
    const clear = events.find((event) => event.type === 'clear');
    expect(clear).toBeDefined();
    expect(engine.status).toBe('finished');
    expect(engine.targetsLeft).toBe(0);
    expect(engine.ballsUsed).toBe(1);
    expect(engine.result?.cleared).toBe(true);

    const bonus = 2 * CLEAR_BONUS_PER_BALL;
    expect(engine.result?.bonus).toBe(bonus);
    expect(engine.result?.targetPoints).toBe(TARGET_POINTS.wood);
    expect(engine.result?.score).toBe(TARGET_POINTS.wood + bonus);
    expect(engine.score).toBe(TARGET_POINTS.wood + bonus);
  });

  it('needs two hits to break iron', () => {
    const engine = makeEngine([makeLevel([{ x: 6, y: 3, r: 0.9, kind: 'iron' }], 2)]);
    engine.startRun(0);

    shoot(engine, -1.5, 0);
    const firstEvents = settleShot(engine);
    const firstHit = firstEvents.find((event) => event.type === 'hit');
    expect(firstHit).toMatchObject({ type: 'hit', destroyed: false, kind: 'iron', points: 0 });
    expect(engine.status).toBe('aiming');
    expect(engine.targetsLeft).toBe(1);
    expect(engine.ballsRemaining).toBe(1);

    shoot(engine, -1.5, 0);
    const secondEvents = settleShot(engine);
    const secondHit = secondEvents.find((event) => event.type === 'hit');
    expect(secondHit).toMatchObject({ type: 'hit', destroyed: true, points: TARGET_POINTS.iron });
    expect(engine.status).toBe('finished');
    expect(engine.result?.cleared).toBe(true);
    expect(engine.result?.ballsUsed).toBe(2);
    expect(engine.result?.targetPoints).toBe(TARGET_POINTS.iron);
    expect(engine.result?.bonus).toBe(0);
  });

  it('fails when every ball is spent before the targets break', () => {
    const engine = makeEngine([makeLevel([{ x: 25, y: 8, r: 0.6, kind: 'wood' }], 2)]);
    engine.startRun(0);

    shoot(engine, 0, -1);
    let events = settleShot(engine);
    expect(events.some((event) => event.type === 'shot-end')).toBe(true);
    expect(engine.status).toBe('aiming');
    expect(engine.ballsRemaining).toBe(1);

    shoot(engine, 0, -1);
    events = settleShot(engine);
    expect(events.some((event) => event.type === 'fail')).toBe(true);
    expect(engine.status).toBe('finished');
    expect(engine.result?.cleared).toBe(false);
    expect(engine.result?.ballsUsed).toBe(2);
    expect(engine.result?.bonus).toBe(0);
    expect(engine.targetsLeft).toBe(1);
  });

  it('bounces off the ground at least once before resting', () => {
    const engine = makeEngine([makeLevel([{ x: 25, y: 10, r: 0.5, kind: 'wood' }], 2)]);
    engine.startRun(0);
    shoot(engine, 0, -1.5);
    const events = settleShot(engine);
    expect(events.filter((event) => event.type === 'bounce').length).toBeGreaterThan(0);
  });
});

describe('level flow and state machine', () => {
  it('pauses and resumes a shot mid-flight', () => {
    const engine = makeEngine([makeLevel([{ x: 25, y: 10, r: 0.5, kind: 'wood' }], 3)]);
    engine.startRun(0);
    shoot(engine, -2.4, -1.4);
    advance(engine, 120);
    const ball = engine.ball;
    expect(ball).not.toBeNull();
    const frozen = { x: ball?.x ?? 0, y: ball?.y ?? 0 };

    engine.pause();
    expect(engine.status).toBe('paused');
    advance(engine, 500);
    expect(engine.ball?.x).toBe(frozen.x);
    expect(engine.ball?.y).toBe(frozen.y);

    engine.resume();
    expect(engine.status).toBe('shooting');
    advance(engine, 100);
    expect(engine.ball?.x).not.toBe(frozen.x);
  });

  it('cancels the pull when paused and restores aiming', () => {
    const engine = makeEngine([makeLevel([{ x: 15, y: 3, r: 1, kind: 'wood' }])]);
    engine.startRun(0);
    engine.setPull(-1, -0.5);
    engine.pause();
    expect(engine.status).toBe('paused');
    expect(engine.pullX).toBe(0);
    engine.resume();
    expect(engine.status).toBe('aiming');
    expect(engine.setPull(-1, -0.5)).toBeUndefined();
    expect(engine.pullX).toBe(-1);
  });

  it('carries the score into the next level and refunds it on retry', () => {
    const levels = [
      makeLevel([{ x: 6, y: 3, r: 0.9, kind: 'wood' }], 2, 0, 'First'),
      makeLevel([{ x: 26, y: 9, r: 0.5, kind: 'wood' }], 1, 0, 'Second'),
    ];
    const engine = makeEngine(levels);
    engine.startRun(0);
    shoot(engine, -1.5, 0);
    settleShot(engine);
    expect(engine.result?.cleared).toBe(true);
    const firstScore = engine.score;
    expect(firstScore).toBe(TARGET_POINTS.wood + CLEAR_BONUS_PER_BALL);

    expect(engine.nextLevel()).toBe(true);
    expect(engine.levelIndex).toBe(1);
    expect(engine.status).toBe('aiming');
    expect(engine.score).toBe(firstScore);
    expect(engine.result).toBeNull();
    expect(engine.ballsUsed).toBe(0);

    shoot(engine, 0, -1);
    settleShot(engine);
    expect(engine.status).toBe('finished');
    expect(engine.result?.cleared).toBe(false);
    expect(engine.result?.score).toBe(firstScore);

    expect(engine.retryLevel()).toBe(true);
    expect(engine.status).toBe('aiming');
    expect(engine.score).toBe(firstScore);
    expect(engine.levelIndex).toBe(1);
    expect(engine.ballsUsed).toBe(0);
  });

  it('refuses to advance after a failed or final level and returns to the menu', () => {
    const levels = [makeLevel([{ x: 26, y: 10, r: 0.4, kind: 'wood' }], 1, 0, 'Only')];
    const engine = makeEngine(levels);
    engine.startRun(0);
    shoot(engine, 0, -1);
    settleShot(engine);
    expect(engine.status).toBe('finished');
    expect(engine.result?.cleared).toBe(false);
    expect(engine.nextLevel()).toBe(false);

    engine.toMenu();
    expect(engine.status).toBe('idle');
    expect(engine.score).toBe(0);
    expect(engine.ball).toBeNull();
    expect(engine.levelCount).toBe(1);
  });

  it('rejects updates while idle and tolerates bad frame deltas', () => {
    const engine = makeEngine([makeLevel([{ x: 15, y: 3, r: 1, kind: 'wood' }])]);
    engine.update(16);
    expect(engine.status).toBe('idle');
    engine.startRun(0);
    engine.update(Number.NaN);
    engine.update(-5);
    engine.setPull(-1, -1);
    expect(engine.release()).not.toBeNull();
    engine.update(100000);
    // A huge frame delta is clamped, so the ball is still in the playfield.
    expect(engine.ball).not.toBeNull();
    expect(engine.ball?.x).toBeLessThan(WORLD_WIDTH + 3);
  });
});

describe('wind jitter', () => {
  it('keeps zero wind and stays within the requested band', () => {
    expect(jitterWind(0, 0.3, () => 0)).toBe(0);
    expect(jitterWind(0.5, 0, () => 0)).toBe(0.5);
    expect(jitterWind(0.5, 0.2, () => 0.5)).toBeCloseTo(0.5, 10);
    expect(jitterWind(0.5, 0.2, () => 0)).toBeCloseTo(0.4, 10);
    expect(jitterWind(0.5, 0.2, () => 0.999999)).toBeCloseTo(0.6, 5);
  });

  it('applies the injected random source when a level starts', () => {
    const engine = makeEngine([makeLevel([{ x: 15, y: 3, r: 1, kind: 'wood' }], 3, 0.5)], {
      windJitter: 0.1,
      random: () => 0,
    });
    engine.startRun(0);
    expect(engine.wind).toBeCloseTo(0.45, 10);
  });
});

describe('built-in level catalogue', () => {
  it('has 10 levels with legal balls, wind and targets', () => {
    expect(LEVELS).toHaveLength(10);
    const names = new Set<string>();
    for (const level of LEVELS) {
      expect(level.name.length).toBeGreaterThan(0);
      names.add(level.name);
      expect(level.balls).toBeGreaterThanOrEqual(3);
      expect(level.balls).toBeLessThanOrEqual(5);
      expect(level.balls).toBeLessThanOrEqual(MAX_LEVEL_BALLS);
      expect(Math.abs(level.wind)).toBeLessThanOrEqual(MAX_WIND);
      expect(level.targets.length).toBeGreaterThanOrEqual(3);
      expect(level.targets.length).toBeLessThanOrEqual(8);

      for (const target of level.targets) {
        expect(['wood', 'iron', 'bubble']).toContain(target.kind);
        expect(target.r).toBeGreaterThanOrEqual(0.5);
        expect(target.r).toBeLessThanOrEqual(1.1);
        expect(target.x).toBeGreaterThan(SLING_ANCHOR_X + 5);
        expect(target.x + target.r).toBeLessThan(WORLD_WIDTH);
        expect(target.y).toBeGreaterThan(target.r);
        expect(target.y + target.r).toBeLessThan(WORLD_HEIGHT);
      }

      for (let a = 0; a < level.targets.length; a += 1) {
        for (let b = a + 1; b < level.targets.length; b += 1) {
          const left = level.targets[a];
          const right = level.targets[b];
          const distance = Math.hypot(left.x - right.x, left.y - right.y);
          expect(distance).toBeGreaterThanOrEqual(left.r + right.r - 0.05);
        }
      }
    }
    expect(names.size).toBe(LEVELS.length);
  });

  it('ramps difficulty with later levels using fewer balls or more hit points', () => {
    const first = LEVELS[0];
    const last = LEVELS[LEVELS.length - 1];
    expect(first.balls).toBeGreaterThanOrEqual(last.balls);
    const totalHp = (level: LevelSpec): number =>
      level.targets.reduce((sum, target) => sum + (target.hp ?? 1), 0);
    expect(totalHp(last)).toBeGreaterThan(totalHp(first));
    expect(Math.abs(last.wind)).toBeGreaterThan(Math.abs(first.wind));
  });
});

describe('progress persistence helpers', () => {
  it('sanitizes corrupted progress', () => {
    expect(sanitizeProgress(null, 4)).toEqual({
      unlocked: 0,
      bestScore: 0,
      levelBests: [0, 0, 0, 0],
    });
    expect(
      sanitizeProgress({ unlocked: 99, bestScore: -10, levelBests: [3, 'x', 2.9, -1] }, 4),
    ).toEqual({
      unlocked: 3,
      bestScore: 0,
      levelBests: [3, 0, 2, 0],
    });
    expect(sanitizeProgress({ levelBests: [1] }, 4)).toEqual({
      unlocked: 1,
      bestScore: 0,
      levelBests: [1, 0, 0, 0],
    });
    expect(sanitizeProgress({ unlocked: 2 }, 0)).toEqual({
      unlocked: 0,
      bestScore: 0,
      levelBests: [],
    });
    expect(sanitizeProgress({ levelBests: [0, 0, 1] }, 3).unlocked).toBe(2);
    expect(defaultProgress(3)).toEqual({ unlocked: 0, bestScore: 0, levelBests: [0, 0, 0] });
  });

  it('records clears, unlocks levels and keeps personal bests', () => {
    const start = sanitizeProgress({ bestScore: 100, levelBests: [0, 0, 0] }, 3);
    const first = applyLevelClear(start, 0, 3, 300);
    expect(first.newBestScore).toBe(true);
    expect(first.newLevelBest).toBe(true);
    expect(first.progress.unlocked).toBe(1);
    expect(first.progress.bestScore).toBe(300);
    expect(first.progress.levelBests).toEqual([3, 0, 0]);
    expect(isLevelCleared(first.progress, 0)).toBe(true);

    const second = applyLevelClear(first.progress, 0, 4, 250);
    expect(second.newBestScore).toBe(false);
    expect(second.newLevelBest).toBe(false);
    expect(second.progress.bestScore).toBe(300);
    expect(second.progress.levelBests).toEqual([3, 0, 0]);

    const last = applyLevelClear(second.progress, 2, 2, 500);
    expect(last.progress.unlocked).toBe(2);
    expect(last.progress.bestScore).toBe(500);
    expect(last.progress.levelBests).toEqual([3, 0, 2]);
    expect(isLevelCleared(last.progress, 1)).toBe(false);
  });

  it('ignores nonsense level indexes without throwing', () => {
    const start = sanitizeProgress({ levelBests: [1] }, 1);
    const update = applyLevelClear(start, 99, Number.NaN, Number.NaN);
    expect(update.progress.unlocked).toBe(0);
    expect(update.progress.levelBests).toEqual([1]);
    expect(update.progress.bestScore).toBe(0);
  });
});
