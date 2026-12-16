import { describe, expect, it } from 'vitest';
import { mulberry32 } from '../../test/helpers';
import {
  BALL_RADIUS,
  BALLS_PER_GAME,
  BEST_MAX,
  BUMPER_KICK,
  BUMPER_POINTS,
  CHARGE_TIME,
  DRAIN_Y,
  LAUNCH_MAX_SPEED,
  LAUNCH_MIN_SPEED,
  LAUNCH_X,
  LAUNCH_Y,
  LANE_RETURN_Y,
  LANE_WALL_X,
  LIT_TARGET_POINTS,
  MAX_FRAME_DT,
  PAD_POINTS,
  PinballEngine,
  TABLE_HEIGHT,
  TABLE_WALLS,
  TARGET_BONUS,
  TARGET_POINTS,
  TARGETS,
  WALL_RIGHT,
  collideCircle,
  collideFlipper,
  collideSegment,
  flipperActiveAngle,
  flipperRestAngle,
  flipperTip,
  isNewBest,
  launchSpeed,
  mergeBest,
  sanitizeBest,
  type Ball,
  type PinballEvent,
  type PinballStatus,
} from './engine';

function makeBall(overrides: Partial<Ball> = {}): Ball {
  return { x: 230, y: 400, vx: 0, vy: 0, ...overrides };
}

function placeBall(engine: PinballEngine, ball: Ball): void {
  engine.state.status = 'playing';
  engine.state.ball = ball;
}

/** Runs the engine in fixed frames and collects every event. */
function run(engine: PinballEngine, seconds: number, frame = 1 / 120): PinballEvent[] {
  const events: PinballEvent[] = [];
  const frames = Math.max(1, Math.round(seconds / frame));
  for (let index = 0; index < frames; index += 1) {
    events.push(...engine.update(frame));
  }
  return events;
}

function hasEvent<T extends PinballEvent['type']>(
  events: PinballEvent[],
  type: T,
): Extract<PinballEvent, { type: T }> | null {
  return (
    (events.find((event) => event.type === type) as
      Extract<PinballEvent, { type: T }> | undefined) ?? null
  );
}

function withRng(seed: number): PinballEngine {
  return new PinballEngine({ rng: mulberry32(seed) });
}

describe('table geometry', () => {
  it('builds a closed wall set with a launch lane', () => {
    expect(TABLE_WALLS.length).toBeGreaterThan(20);
    for (const wall of TABLE_WALLS) {
      expect(Number.isFinite(wall.x1)).toBe(true);
      expect(Number.isFinite(wall.y2)).toBe(true);
    }
    const laneWall = TABLE_WALLS.find((wall) => wall.x1 === LANE_WALL_X && wall.x2 === LANE_WALL_X);
    expect(laneWall).toBeDefined();
    expect(laneWall?.y2).toBeGreaterThan(laneWall?.y1 ?? Number.NaN);
  });

  it('leaves a drain gap between the resting flipper tips', () => {
    const engine = new PinballEngine();
    const left = flipperTip(engine.state.flippers.left);
    const right = flipperTip(engine.state.flippers.right);
    expect(right.x - left.x).toBeGreaterThan(BALL_RADIUS * 2);
    expect(left.y).toBeGreaterThan(TABLE_HEIGHT / 2);
  });

  it('mirrors the flipper angles', () => {
    expect(flipperRestAngle('left')).toBeCloseTo(0.55, 5);
    expect(flipperRestAngle('right')).toBeCloseTo(Math.PI - 0.55, 5);
    expect(flipperActiveAngle('left')).toBeCloseTo(-0.55, 5);
    expect(flipperActiveAngle('right')).toBeCloseTo(Math.PI + 0.55, 5);
    expect(flipperActiveAngle('left')).toBeLessThan(flipperRestAngle('left'));
    expect(flipperActiveAngle('right')).toBeGreaterThan(flipperRestAngle('right'));
  });
});

describe('collision helpers', () => {
  it('reflects a ball off a wall and loses energy', () => {
    const ball = makeBall({ x: WALL_RIGHT - BALL_RADIUS + 1, y: 400, vx: 600, vy: 0 });
    const before = Math.abs(ball.vx);
    const hit = collideSegment(ball, WALL_RIGHT, 100, WALL_RIGHT, 500);
    expect(hit.hit).toBe(true);
    expect(hit.impact).toBeGreaterThan(0);
    expect(ball.vx).toBeLessThan(0);
    expect(Math.abs(ball.vx)).toBeLessThan(before);
    expect(ball.x).toBeLessThanOrEqual(WALL_RIGHT - BALL_RADIUS);
  });

  it('pushes a ball away from a circular bumper and applies the kick', () => {
    const ball = makeBall({ x: 150, y: 252 - 30, vx: 0, vy: 120 });
    const hit = collideCircle(ball, 150, 252, 24, 0.7, BUMPER_KICK);
    expect(hit.hit).toBe(true);
    expect(ball.vy).toBeLessThan(0);
    expect(Math.abs(ball.vy)).toBeGreaterThanOrEqual(BUMPER_KICK - 1);
  });

  it('returns no hit for a ball outside a bumper', () => {
    const ball = makeBall({ x: 150, y: 200, vx: 0, vy: 0 });
    expect(collideCircle(ball, 150, 252, 24, 0.7, BUMPER_KICK).hit).toBe(false);
  });

  it('lets a moving flipper launch a resting ball upward', () => {
    const engine = new PinballEngine();
    const flipper = engine.state.flippers.left;
    const tip = flipperTip(flipper);
    const ball = makeBall({
      x: (flipper.pivotX + tip.x) / 2,
      y: (flipper.pivotY + tip.y) / 2 - (BALL_RADIUS + 11) + 1,
      vx: 0,
      vy: 0,
    });
    flipper.pressed = true;
    let launched = false;
    for (let index = 0; index < 40; index += 1) {
      engine.state.flippers.left.angle -= 0.06;
      engine.state.flippers.left.angularVelocity = -15;
      const hit = collideFlipper(ball, engine.state.flippers.left);
      if (hit.hit && ball.vy < 0) launched = true;
    }
    expect(launched).toBe(true);
    expect(ball.vy).toBeLessThan(0);
  });
});

describe('launching', () => {
  it('starts a three-ball game and serves the first ball', () => {
    const engine = new PinballEngine();
    expect(engine.status).toBe('ready');
    engine.start();
    expect(engine.status).toBe('launch');
    expect(engine.state.ballsLeft).toBe(BALLS_PER_GAME);
    expect(engine.state.ballNumber).toBe(1);
    expect(engine.state.ball?.x).toBeCloseTo(LAUNCH_X, 5);
    expect(engine.state.ball?.y).toBeCloseTo(LAUNCH_Y, 5);
    expect(hasEvent(engine.drainEvents(), 'serve')).not.toBeNull();
  });

  it('charges while held and launches with the accumulated power', () => {
    const engine = new PinballEngine();
    engine.start();
    engine.beginCharge();
    const frames = Math.round(CHARGE_TIME / 2 / 0.05);
    for (let index = 0; index < frames; index += 1) engine.update(0.05);
    expect(engine.state.launchPower).toBeCloseTo(0.5, 1);
    engine.launch();
    expect(engine.status).toBe('playing');
    expect(engine.state.ball?.vy).toBeCloseTo(-launchSpeed(0.5), 3);
    expect(hasEvent(engine.drainEvents(), 'launch')?.power).toBeCloseTo(0.5, 1);
  });

  it('clamps the charge at full power', () => {
    const engine = new PinballEngine();
    engine.start();
    engine.beginCharge();
    for (let index = 0; index < 40; index += 1) engine.update(0.05);
    expect(engine.state.launchPower).toBe(1);
    engine.launch();
    expect(engine.state.ball?.vy).toBeCloseTo(-LAUNCH_MAX_SPEED, 3);
  });

  it('uses minimum speed for a tap launch', () => {
    const engine = new PinballEngine();
    engine.start();
    expect(engine.launch()).toBe(true);
    expect(engine.state.ball?.vy).toBeCloseTo(-LAUNCH_MIN_SPEED, 3);
  });

  it('rejects launching outside the plunger state', () => {
    const engine = new PinballEngine();
    expect(engine.launch()).toBe(false);
    engine.start();
    engine.launch();
    expect(engine.launch()).toBe(false);
  });

  it('uses the injected RNG for the launch spread deterministically', () => {
    const first = withRng(7);
    const second = withRng(7);
    first.start();
    second.start();
    first.launch(0.4);
    second.launch(0.4);
    expect(first.state.ball?.vx).toBe(second.state.ball?.vx);
    expect(first.state.ball?.vx).toBeGreaterThanOrEqual(-26);
    expect(first.state.ball?.vx).toBeLessThanOrEqual(26);
    expect(launchSpeed(0)).toBe(LAUNCH_MIN_SPEED);
    expect(launchSpeed(1)).toBe(LAUNCH_MAX_SPEED);
  });

  it('keeps the ball waiting while charging', () => {
    const engine = new PinballEngine();
    engine.start();
    engine.beginCharge();
    const before = { ...engine.state.ball };
    run(engine, 0.4);
    expect(engine.state.ball?.x).toBeCloseTo(before.x ?? 0, 5);
    expect(engine.state.ball?.y).toBeCloseTo(before.y ?? 0, 5);
    expect(engine.state.ball?.vx).toBe(0);
    expect(engine.state.ball?.vy).toBe(0);
  });
});

describe('scoring', () => {
  it('scores bumper hits once per cooldown', () => {
    const engine = new PinballEngine();
    engine.start();
    engine.drainEvents();
    placeBall(engine, makeBall({ x: 150, y: 252 - 34, vx: 0, vy: 60 }));
    const events = engine.update(1 / 240);
    expect(engine.state.score).toBe(BUMPER_POINTS);
    expect(hasEvent(events, 'bumper-hit')?.points).toBe(BUMPER_POINTS);

    placeBall(engine, makeBall({ x: 150, y: 252 - 34, vx: 0, vy: 60 }));
    engine.update(1 / 240);
    expect(engine.state.score).toBe(BUMPER_POINTS);
  });

  it('lights targets and pays the all-targets bonus', () => {
    const engine = new PinballEngine();
    engine.start();
    engine.drainEvents();
    placeBall(engine, makeBall({ x: TARGETS[0]!.x, y: TARGETS[0]!.y - 23, vy: 30 }));
    const events = engine.update(1 / 240);
    expect(engine.state.litTargets[0]).toBe(true);
    expect(engine.state.score).toBe(TARGET_POINTS);
    const first = hasEvent(events, 'target-hit');
    expect(first?.points).toBe(TARGET_POINTS);
    expect(first?.bonus).toBe(0);
  });

  it('pays less for an already lit target', () => {
    const engine = new PinballEngine();
    engine.start();
    engine.state.litTargets[0] = true;
    engine.drainEvents();
    placeBall(engine, makeBall({ x: TARGETS[0]!.x, y: TARGETS[0]!.y - 23, vy: 30 }));
    engine.update(1 / 240);
    expect(engine.state.score).toBe(LIT_TARGET_POINTS);
  });

  it('awards 2000 bonus and resets all lit targets', () => {
    const engine = new PinballEngine();
    engine.start();
    engine.state.litTargets[0] = true;
    engine.state.litTargets[1] = true;
    engine.drainEvents();
    placeBall(engine, makeBall({ x: TARGETS[2]!.x, y: TARGETS[2]!.y - 23, vy: 30 }));
    const events = engine.update(1 / 240);
    expect(engine.state.score).toBe(TARGET_POINTS + TARGET_BONUS);
    expect(engine.state.litTargets).toEqual([false, false, false]);
    const hit = hasEvent(events, 'target-hit');
    expect(hit?.bonus).toBe(TARGET_BONUS);
  });

  it('scores kick pad hits', () => {
    const engine = new PinballEngine();
    engine.start();
    engine.drainEvents();
    placeBall(engine, makeBall({ x: 92, y: 598 - 33, vy: 40 }));
    const events = engine.update(1 / 240);
    expect(engine.state.score).toBe(PAD_POINTS);
    expect(hasEvent(events, 'pad-hit')).not.toBeNull();
  });
});

describe('balls and drain', () => {
  it('loses a ball and serves the next one', () => {
    const engine = new PinballEngine();
    engine.start();
    engine.state.score = 1234;
    engine.drainEvents();
    placeBall(engine, makeBall({ x: 230, y: DRAIN_Y + 1, vy: 200 }));
    const events = engine.update(1 / 60);
    expect(engine.state.ballsLeft).toBe(BALLS_PER_GAME - 1);
    expect(engine.state.ballNumber).toBe(2);
    expect(engine.status).toBe('launch');
    expect(engine.state.ball?.x).toBeCloseTo(LAUNCH_X, 5);
    expect(engine.state.score).toBe(1234);
    expect(hasEvent(events, 'drain')?.ballsLeft).toBe(BALLS_PER_GAME - 1);
    expect(hasEvent(events, 'serve')?.ballNumber).toBe(2);
  });

  it('ends the game after three balls and reports the score', () => {
    const engine = new PinballEngine();
    engine.start();
    engine.state.score = 5000;
    const events: PinballEvent[] = [];
    for (let ball = 0; ball < BALLS_PER_GAME; ball += 1) {
      placeBall(engine, makeBall({ x: 230, y: DRAIN_Y + 1, vy: 200 }));
      events.push(...engine.update(1 / 60));
    }
    expect(engine.state.ballsLeft).toBe(0);
    expect(engine.status).toBe('gameover');
    const over = hasEvent(events, 'game-over');
    expect(over?.score).toBe(5000);
    expect(over?.ballsPlayed).toBe(BALLS_PER_GAME);
    expect(events.filter((event) => event.type === 'drain')).toHaveLength(BALLS_PER_GAME);
  });

  it('returns a ball falling back into the launch lane without losing it', () => {
    const engine = new PinballEngine();
    engine.start();
    engine.drainEvents();
    placeBall(engine, makeBall({ x: LAUNCH_X, y: LANE_RETURN_Y + 2, vy: 120 }));
    const events = engine.update(1 / 60);
    expect(hasEvent(events, 'lane-return')).not.toBeNull();
    expect(engine.state.ballsLeft).toBe(BALLS_PER_GAME);
    expect(engine.status).toBe('launch');
    expect(engine.state.ball?.y).toBeCloseTo(LAUNCH_Y, 5);
  });

  it('freezes physics outside the playing and launch states', () => {
    const engine = new PinballEngine();
    expect(engine.status).toBe('ready');
    engine.setFlipper('left', true);
    run(engine, 0.5);
    expect(engine.state.ball).toBeNull();
    expect(engine.state.score).toBe(0);
    expect(engine.state.flippers.left.angle).toBe(flipperRestAngle('left'));
  });
});

describe('high scores', () => {
  it('sanitizes stored values', () => {
    expect(sanitizeBest(undefined)).toBe(0);
    expect(sanitizeBest(null)).toBe(0);
    expect(sanitizeBest(-50)).toBe(0);
    expect(sanitizeBest(Number.NaN)).toBe(0);
    expect(sanitizeBest(Number.POSITIVE_INFINITY)).toBe(0);
    expect(sanitizeBest('1234')).toBe(1234);
    expect(sanitizeBest('not-a-number')).toBe(0);
    expect(sanitizeBest(12.9)).toBe(12);
    expect(sanitizeBest(BEST_MAX + 1)).toBe(BEST_MAX);
  });

  it('detects and merges new records', () => {
    expect(isNewBest(1200, 1000)).toBe(true);
    expect(isNewBest(1000, 1000)).toBe(false);
    expect(isNewBest(0, 0)).toBe(false);
    expect(isNewBest(Number.NaN, 10)).toBe(false);
    expect(mergeBest(1000, 800)).toBe(1000);
    expect(mergeBest(1000, 1500)).toBe(1500);
  });
});

describe('update guards', () => {
  it('accepts a large delta and clamps it', () => {
    const engine = new PinballEngine();
    engine.start();
    engine.launch(1);
    const ball = engine.state.ball;
    engine.update(1);
    expect(ball).not.toBeNull();
    expect(Number.isFinite(engine.state.ball?.x)).toBe(true);
    expect(engine.state.time).toBeLessThanOrEqual(MAX_FRAME_DT + 1e-9);
  });

  it('ignores non-finite deltas', () => {
    const engine = new PinballEngine();
    engine.start();
    engine.launch(0.5);
    const before = { ...engine.state.ball };
    engine.update(Number.NaN);
    expect(engine.state.ball?.x).toBe(before.x);
    expect(engine.state.ball?.y).toBe(before.y);
  });

  it('animates both flippers toward their pressed angle', () => {
    const engine = new PinballEngine();
    engine.start();
    engine.setFlipper('left', true);
    engine.setFlipper('right', true);
    run(engine, 0.2);
    expect(engine.state.flippers.left.angle).toBeCloseTo(flipperActiveAngle('left'), 3);
    expect(engine.state.flippers.right.angle).toBeCloseTo(flipperActiveAngle('right'), 3);
    engine.setFlipper('left', false);
    engine.setFlipper('right', false);
    run(engine, 0.2);
    expect(engine.state.flippers.left.angle).toBeCloseTo(flipperRestAngle('left'), 3);
    expect(engine.state.flippers.right.angle).toBeCloseTo(flipperRestAngle('right'), 3);
  });

  it('reports its status through the getter', () => {
    const engine = new PinballEngine();
    const statuses: PinballStatus[] = [engine.status];
    engine.start();
    statuses.push(engine.status);
    engine.launch();
    statuses.push(engine.status);
    expect(statuses).toEqual(['ready', 'launch', 'playing']);
  });
});
