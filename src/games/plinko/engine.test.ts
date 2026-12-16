import { describe, expect, it } from 'vitest';
import { mulberry32 } from '../../test/helpers';
import {
  AIM_CENTER,
  AIM_MAX,
  AIM_MIN,
  BALLS_PER_ROUND,
  BALL_RADIUS,
  BOARD_WIDTH,
  BUCKET_COUNT,
  BUCKET_TOP,
  BUCKET_VALUES,
  BUCKET_WIDTH,
  COMBO_MAX,
  MAX_BALL_AGE,
  PEG_COUNT,
  PEG_RADIUS,
  PEG_ROWS,
  PEG_ROW_GAP,
  PEG_TOP_Y,
  PlinkoEngine,
  SPAWN_Y,
  bucketIndexAt,
  bucketValue,
  buildPegs,
  collideWithPeg,
  isHighBucket,
  isNewBest,
  mergeRecords,
  resolveCombo,
  sanitizeRecords,
  type Ball,
  type Peg,
  type PlinkoEvent,
  type RoundSummary,
} from './engine';

function makeBall(overrides: Partial<Ball> = {}): Ball {
  return {
    id: 900,
    x: BOARD_WIDTH / 2,
    y: BUCKET_TOP - 0.5,
    vx: 0,
    vy: 260,
    age: 0,
    stuck: 0,
    ...overrides,
  };
}

type LandEvent = Extract<PlinkoEvent, { type: 'land' }>;

function isLand(event: PlinkoEvent): event is LandEvent {
  return event.type === 'land';
}

/** Drops a ball straight into the bucket mouth and returns this frame's landings. */
function landAt(engine: PlinkoEngine, x: number): LandEvent[] {
  engine.state.balls.push(makeBall({ x, id: 1000 + engine.state.balls.length }));
  engine.state.status = 'dropping';
  return engine.update(1 / 60).filter(isLand);
}

/** Drops every ball of the round, then runs the simulation to completion. */
function playRound(seed: number): {
  engine: PlinkoEngine;
  events: PlinkoEvent[];
  frames: number;
} {
  const engine = new PlinkoEngine({ rng: mulberry32(seed) });
  engine.start();
  for (let index = 0; index < BALLS_PER_ROUND; index += 1) {
    engine.drop();
  }
  const events: PlinkoEvent[] = [];
  let frames = 0;
  while (engine.status !== 'finished' && frames < 6000) {
    events.push(...engine.update(1 / 60));
    for (const ball of engine.state.balls) {
      expect(Number.isFinite(ball.x)).toBe(true);
      expect(Number.isFinite(ball.y)).toBe(true);
      expect(ball.x).toBeGreaterThanOrEqual(BALL_RADIUS - 0.001);
      expect(ball.x).toBeLessThanOrEqual(BOARD_WIDTH - BALL_RADIUS + 0.001);
    }
    frames += 1;
  }
  return { engine, events, frames };
}

describe('board layout', () => {
  it('builds a symmetric triangular lattice of 21 pegs', () => {
    expect(PEG_COUNT).toBe(21);
    expect(buildPegs()).toHaveLength(PEG_COUNT);
    for (let row = 0; row < PEG_ROWS; row += 1) {
      const pegs = buildPegs().filter((peg) => peg.row === row);
      expect(pegs).toHaveLength(row + 1);
      expect(pegs.reduce((sum, peg) => sum + peg.x, 0)).toBeCloseTo(
        (row + 1) * (BOARD_WIDTH / 2),
        6,
      );
      for (const peg of pegs) {
        expect(peg.y).toBe(PEG_TOP_Y + row * PEG_ROW_GAP);
        expect(peg.x).toBeGreaterThanOrEqual(PEG_RADIUS);
        expect(peg.x).toBeLessThanOrEqual(BOARD_WIDTH - PEG_RADIUS);
      }
    }
    expect(buildPegs()[0]?.x).toBe(BOARD_WIDTH / 2);
    expect(new Set(buildPegs().map((peg) => peg.id)).size).toBe(PEG_COUNT);
  });

  it('maps horizontal positions onto seven symmetric buckets', () => {
    expect(BUCKET_COUNT).toBe(7);
    expect(BUCKET_VALUES).toHaveLength(BUCKET_COUNT);
    expect(BUCKET_VALUES[0]).toBe(500);
    expect(BUCKET_VALUES[3]).toBe(10);
    expect(BUCKET_VALUES[0]).toBe(BUCKET_VALUES[6]);
    expect(BUCKET_VALUES[1]).toBe(BUCKET_VALUES[5]);
    expect(BUCKET_VALUES[2]).toBe(BUCKET_VALUES[4]);

    expect(bucketIndexAt(-100)).toBe(0);
    expect(bucketIndexAt(0)).toBe(0);
    expect(bucketIndexAt(BUCKET_WIDTH - 0.001)).toBe(0);
    expect(bucketIndexAt(BUCKET_WIDTH)).toBe(1);
    expect(bucketIndexAt(BUCKET_WIDTH * 3.5)).toBe(3);
    expect(bucketIndexAt(BOARD_WIDTH)).toBe(BUCKET_COUNT - 1);
    expect(bucketIndexAt(Number.NaN)).toBe(3);

    for (let bucket = 0; bucket < BUCKET_COUNT; bucket += 1) {
      expect(bucketValue(bucket)).toBe(BUCKET_VALUES[bucket]);
      expect(bucketIndexAt((bucket + 0.5) * BUCKET_WIDTH)).toBe(bucket);
    }
    expect(bucketValue(-3)).toBe(500);
    expect(bucketValue(99)).toBe(500);
    expect(bucketValue(Number.NaN)).toBe(500);
    expect(isHighBucket(0)).toBe(true);
    expect(isHighBucket(1)).toBe(true);
    expect(isHighBucket(2)).toBe(false);
    expect(isHighBucket(3)).toBe(false);
  });
});

describe('combo and records', () => {
  it('builds same-bucket streaks capped at ×3', () => {
    expect(resolveCombo(null, 0, 3)).toEqual({ streak: 1, combo: 1 });
    expect(resolveCombo(3, 1, 3)).toEqual({ streak: 2, combo: 2 });
    expect(resolveCombo(3, 2, 3)).toEqual({ streak: 3, combo: 3 });
    expect(resolveCombo(3, 3, 3)).toEqual({ streak: 4, combo: COMBO_MAX });
    expect(resolveCombo(3, 5, 2)).toEqual({ streak: 1, combo: 1 });
  });

  it('sanitises untrusted records', () => {
    expect(sanitizeRecords(null)).toEqual({ bestRound: 0, bestBall: 0, rounds: 0 });
    expect(sanitizeRecords('nope')).toEqual({ bestRound: 0, bestBall: 0, rounds: 0 });
    expect(sanitizeRecords({ bestRound: 1234.9, bestBall: 500.2, rounds: 3.8 })).toEqual({
      bestRound: 1234,
      bestBall: 500,
      rounds: 3,
    });
    expect(sanitizeRecords({ bestRound: -20, bestBall: -1, rounds: -9 })).toEqual({
      bestRound: 0,
      bestBall: 0,
      rounds: 0,
    });
    expect(sanitizeRecords({ bestRound: '1200', bestBall: '9000', rounds: '12' })).toEqual({
      bestRound: 1200,
      bestBall: 1200,
      rounds: 12,
    });
    expect(sanitizeRecords({ bestRound: Number.POSITIVE_INFINITY, bestBall: Number.NaN })).toEqual({
      bestRound: 0,
      bestBall: 0,
      rounds: 0,
    });
    expect(sanitizeRecords({ bestRound: '1234', bestBall: 'oops', rounds: 'many' })).toEqual({
      bestRound: 1234,
      bestBall: 0,
      rounds: 0,
    });
  });

  it('detects new records and merges a summary', () => {
    const records = { bestRound: 1200, bestBall: 500, rounds: 4 };
    expect(isNewBest(0, records)).toBe(false);
    expect(isNewBest(1200, records)).toBe(false);
    expect(isNewBest(1201, records)).toBe(true);
    expect(isNewBest(Number.NaN, records)).toBe(false);

    const summary: RoundSummary = {
      score: 1500,
      bestBall: 1000,
      drops: 10,
      highHits: 3,
      maxStreak: 2,
      bestBucket: 500,
    };
    expect(mergeRecords(records, summary)).toEqual({
      bestRound: 1500,
      bestBall: 1000,
      rounds: 5,
    });
    const modest: RoundSummary = {
      score: 200,
      bestBall: 100,
      drops: 10,
      highHits: 1,
      maxStreak: 1,
      bestBucket: 100,
    };
    expect(mergeRecords(records, modest)).toEqual({
      bestRound: 1200,
      bestBall: 500,
      rounds: 5,
    });
  });
});

describe('peg collision', () => {
  const peg: Peg = { id: 0, row: 0, x: 360, y: 212 };

  it('reflects the ball and splits left/right from the random source', () => {
    const left = makeBall({ x: 360, y: 212 - (BALL_RADIUS + PEG_RADIUS - 2), vx: 0, vy: 220 });
    const leftImpact = collideWithPeg(left, peg, () => 0.1);
    expect(leftImpact).toBeGreaterThan(0);
    expect(left.vx).toBeLessThan(0);
    expect(left.vy).toBeGreaterThan(0);
    expect(Math.hypot(left.x - peg.x, left.y - peg.y)).toBeGreaterThanOrEqual(
      BALL_RADIUS + PEG_RADIUS,
    );

    const right = makeBall({ x: 360, y: 212 - (BALL_RADIUS + PEG_RADIUS - 2), vx: 0, vy: 220 });
    const rightImpact = collideWithPeg(right, peg, () => 0.9);
    expect(rightImpact).toBeCloseTo(leftImpact, 5);
    expect(right.vx).toBeGreaterThan(0);
    expect(right.vy).toBeGreaterThan(0);
  });

  it('ignores distant pegs and balls that are already separating', () => {
    const far = makeBall({ x: 0, y: 0, vx: 0, vy: 200 });
    expect(collideWithPeg(far, peg, () => 0.5)).toBe(0);
    expect(far.x).toBe(0);

    const separating = makeBall({
      x: 360,
      y: 212 - (BALL_RADIUS + PEG_RADIUS - 2),
      vx: 0,
      vy: -200,
    });
    expect(collideWithPeg(separating, peg, () => 0.5)).toBe(0);
    expect(separating.vx).toBe(0);
  });

  it('keeps the ball out of the peg and caps its speed', () => {
    const ball = makeBall({
      x: peg.x + 1,
      y: peg.y,
      vx: -4000,
      vy: 4000,
    });
    collideWithPeg(ball, peg, () => 0.75);
    expect(Math.hypot(ball.x - peg.x, ball.y - peg.y)).toBeGreaterThanOrEqual(
      BALL_RADIUS + PEG_RADIUS,
    );
    expect(Math.abs(ball.vx)).toBeLessThanOrEqual(520);
    expect(ball.vy).toBeLessThanOrEqual(1180);
  });
});

describe('round lifecycle', () => {
  it('starts idle and only drops in an active round', () => {
    const engine = new PlinkoEngine({ rng: () => 0.5 });
    expect(engine.status).toBe('idle');
    expect(engine.update(1 / 60)).toEqual([]);
    expect(engine.drop()).toBeNull();

    engine.setAim(-9999);
    expect(engine.state.aimX).toBe(AIM_MIN);
    engine.setAim(9999);
    expect(engine.state.aimX).toBe(AIM_MAX);
    engine.nudgeAim(-10_000);
    expect(engine.state.aimX).toBe(AIM_MIN);

    expect(engine.start()).toBe(true);
    expect(engine.status).toBe('aiming');
    expect(engine.state.aimX).toBe(AIM_CENTER);
    expect(engine.state.ballsLeft).toBe(BALLS_PER_ROUND);

    engine.setAim(AIM_CENTER + 10);
    const ball = engine.drop();
    expect(ball).not.toBeNull();
    expect(ball?.x).toBe(AIM_CENTER + 10);
    expect(ball?.y).toBe(SPAWN_Y);
    expect(engine.status).toBe('dropping');
    expect(engine.state.ballsLeft).toBe(BALLS_PER_ROUND - 1);
    expect(engine.state.drops).toBe(1);
    expect(engine.canDrop).toBe(true);
  });

  it('allows only ten balls per round and restarts cleanly', () => {
    const engine = new PlinkoEngine({ rng: () => 0.5 });
    engine.start();
    for (let index = 0; index < BALLS_PER_ROUND; index += 1) {
      expect(engine.drop()).not.toBeNull();
    }
    expect(engine.state.ballsLeft).toBe(0);
    expect(engine.drop()).toBeNull();
    expect(engine.state.balls).toHaveLength(BALLS_PER_ROUND);

    engine.start();
    expect(engine.state.balls).toHaveLength(0);
    expect(engine.state.drops).toBe(0);
    expect(engine.state.roundScore).toBe(0);
    expect(engine.state.ballsLeft).toBe(BALLS_PER_ROUND);
    expect(engine.state.status).toBe('aiming');

    engine.reset();
    expect(engine.status).toBe('idle');
    expect(engine.state.ballsLeft).toBe(BALLS_PER_ROUND);
  });

  it('freezes every ball while paused and blocks input', () => {
    const engine = new PlinkoEngine({ rng: mulberry32(3) });
    engine.start();
    engine.drop();
    engine.update(1 / 60);
    const y = engine.state.balls[0]?.y ?? 0;

    expect(engine.pause()).toBe(true);
    expect(engine.status).toBe('paused');
    expect(engine.pause()).toBe(false);
    expect(engine.drop()).toBeNull();
    const aim = engine.state.aimX;
    engine.setAim(AIM_MIN);
    expect(engine.state.aimX).toBe(aim);
    expect(engine.update(2)).toEqual([]);
    expect(engine.state.balls[0]?.y).toBe(y);

    expect(engine.resume()).toBe(true);
    expect(engine.status).toBe('dropping');
    expect(engine.resume()).toBe(false);
    const before = engine.state.balls[0]?.y ?? 0;
    engine.update(1 / 60);
    expect(engine.state.balls[0]?.y ?? 0).toBeGreaterThan(before);
  });

  it('pauses an aiming round as well', () => {
    const engine = new PlinkoEngine();
    engine.start();
    expect(engine.pause()).toBe(true);
    expect(engine.start()).toBe(false);
    expect(engine.resume()).toBe(true);
    expect(engine.status).toBe('aiming');
  });

  it('scores buckets, high buckets and same-bucket combos', () => {
    const engine = new PlinkoEngine({ rng: () => 0.5 });
    engine.start();

    const first = landAt(engine, 8);
    expect(first).toHaveLength(1);
    expect(first[0]).toMatchObject({ bucket: 0, base: 500, combo: 1, points: 500 });
    expect(engine.state.roundScore).toBe(500);
    expect(engine.state.bestBall).toBe(500);
    expect(engine.state.highHits).toBe(1);

    const second = landAt(engine, 8);
    expect(second[0]).toMatchObject({ bucket: 0, base: 500, combo: 2, points: 1000, score: 1500 });
    const third = landAt(engine, 8);
    expect(third[0]).toMatchObject({ bucket: 0, combo: 3, points: 1500, score: 3000 });
    const fourth = landAt(engine, 8);
    expect(fourth[0]).toMatchObject({ bucket: 0, combo: 3, points: 1500, score: 4500 });
    expect(engine.state.maxStreak).toBe(4);

    const centre = landAt(engine, BOARD_WIDTH / 2);
    expect(centre[0]).toMatchObject({ bucket: 3, base: 10, combo: 1, points: 10 });
    expect(engine.state.streak).toBe(1);
    expect(engine.state.bestBucket).toBe(500);
    expect(engine.state.bestBall).toBe(1500);

    const high = landAt(engine, BUCKET_WIDTH * 1.5);
    expect(high[0]).toMatchObject({ bucket: 1, base: 100, combo: 1, points: 100 });
    expect(engine.state.highHits).toBe(5);

    const summary = engine.summary();
    expect(summary.score).toBe(4610);
    expect(summary.drops).toBe(0);
    expect(summary.bestBall).toBe(1500);
    expect(summary.highHits).toBe(5);
    expect(summary.bestBucket).toBe(500);
  });

  it('forces an ancient stuck ball to land so a round can finish', () => {
    const engine = new PlinkoEngine({ rng: () => 0.5 });
    engine.start();
    engine.state.balls.push(
      makeBall({ x: BOARD_WIDTH / 2, y: 300, vx: 0, vy: 0, age: MAX_BALL_AGE + 1 }),
    );
    engine.state.status = 'dropping';
    const events = engine.update(1 / 60);
    expect(events.filter(isLand)).toHaveLength(1);
    expect(engine.state.balls).toHaveLength(0);
  });

  it('finishes exactly once after ten balls settle', () => {
    const engine = new PlinkoEngine({ rng: mulberry32(11) });
    engine.start();
    for (let index = 0; index < BALLS_PER_ROUND; index += 1) {
      engine.drop();
    }
    const events: PlinkoEvent[] = [];
    let frames = 0;
    while (engine.status !== 'finished' && frames < 6000) {
      events.push(...engine.update(1 / 60));
      frames += 1;
    }
    expect(engine.status).toBe('finished');
    expect(events.filter((event) => event.type === 'round-over')).toHaveLength(1);
    expect(events.filter(isLand)).toHaveLength(BALLS_PER_ROUND);
    expect(engine.state.balls).toHaveLength(0);
    expect(engine.state.ballsLeft).toBe(0);
    expect(engine.drop()).toBeNull();
    expect(engine.update(1 / 60)).toEqual([]);
    expect(engine.summary().drops).toBe(BALLS_PER_ROUND);
  });
});

describe('physics simulation', () => {
  it('lands every ball inside the board without NaNs and finishes quickly', () => {
    for (const seed of [1, 2, 7, 42, 99]) {
      const { engine, events, frames } = playRound(seed);
      expect(frames).toBeLessThan(6000);
      expect(engine.status).toBe('finished');
      const lands = events.filter(isLand);
      expect(lands).toHaveLength(BALLS_PER_ROUND);
      const total = lands.reduce((sum, event) => sum + event.points, 0);
      const summary = engine.summary();
      expect(summary.score).toBe(total);
      expect(summary.bestBall).toBe(Math.max(...lands.map((event) => event.points)));
      expect(summary.bestBall).toBeLessThanOrEqual(summary.score);
      expect(summary.drops).toBe(BALLS_PER_ROUND);
      expect(summary.maxStreak).toBeGreaterThanOrEqual(1);
      expect(events.some((event) => event.type === 'peg-hit')).toBe(true);
      for (const event of lands) {
        expect(event.bucket).toBeGreaterThanOrEqual(0);
        expect(event.bucket).toBeLessThan(BUCKET_COUNT);
        expect(event.points).toBeGreaterThan(0);
      }
    }
  });

  it('spreads seeded rounds across several buckets', () => {
    const seen = new Set<number>();
    for (const seed of [3, 5, 8, 13, 21, 34]) {
      const { events } = playRound(seed);
      for (const event of events.filter(isLand)) seen.add(event.bucket);
    }
    expect(seen.size).toBeGreaterThanOrEqual(4);
  });

  it('ignores invalid frame deltas', () => {
    const engine = new PlinkoEngine();
    engine.start();
    engine.drop();
    expect(engine.update(0)).toEqual([]);
    expect(engine.update(-1)).toEqual([]);
    expect(engine.update(Number.NaN)).toEqual([]);
    expect(engine.state.balls[0]?.y).toBe(SPAWN_Y);
  });
});
