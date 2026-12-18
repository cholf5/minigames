import { describe, expect, it } from 'vitest';
import {
  COLLISION_FORGIVENESS,
  DIFFICULTIES,
  DIFFICULTY_KEY,
  DIFFICULTY_ORDER,
  FIELD_HEIGHT,
  FIELD_WIDTH,
  FIRST_OBSTACLE_X,
  GAP_BOTTOM_MARGIN,
  GAP_TOP_MARGIN,
  GROUND_Y,
  HIT_RADIUS,
  KITE_RADIUS,
  KITE_START_Y,
  KITE_X,
  MAX_FRAME_DT,
  MAX_STAGE,
  MAX_STORED_COUNT,
  MAX_STORED_SCORE,
  OBSTACLE_WIDTH,
  RECORDS_KEY,
  SCORE_PER_STAGE,
  WingsEngine,
  circleHitsRect,
  clampStage,
  difficultySpec,
  emptyBook,
  emptyRecord,
  gapCenterBounds,
  gapForStage,
  gradeRank,
  higherGrade,
  isDifficultyId,
  kiteAngle,
  kiteHitsObstacle,
  nextGap,
  rateRun,
  recordRun,
  sanitizeBest,
  sanitizeDifficulty,
  sanitizeDifficultyRecord,
  sanitizeGrade,
  sanitizeRecordBook,
  spacingForStage,
  speedForStage,
  stageForScore,
  type DifficultyId,
  type ObstacleState,
  type RunGrade,
} from './engine';

/** Deterministic RNG (mulberry32) so spawn tests never flake. */
function seeded(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state += 0x6d2b79f5;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

/** Cycles through a fixed list of RNG outputs. */
function sequence(values: readonly number[]): () => number {
  let index = 0;
  return () => {
    const value = values[index % values.length] ?? 0.5;
    index += 1;
    return value;
  };
}

function makeObstacle(overrides: Partial<ObstacleState> = {}): ObstacleState {
  return {
    id: 1,
    x: 300,
    gapTop: 200,
    gapHeight: 172,
    scored: false,
    variant: 0,
    ...overrides,
  };
}

/** Keeps the kite safely centred in the gap of whichever obstacle is nearest. */
function holdInGap(engine: WingsEngine): void {
  const state = engine.state;
  const kite = state.kite;
  let closest: ObstacleState | null = null;
  let closestDistance = Number.POSITIVE_INFINITY;
  for (const obstacle of state.obstacles) {
    const distance = Math.abs(obstacle.x + OBSTACLE_WIDTH / 2 - kite.x);
    if (distance < closestDistance) {
      closest = obstacle;
      closestDistance = distance;
    }
  }
  if (closest) {
    kite.y = closest.gapTop + closest.gapHeight / 2;
    kite.vy = 0;
  }
}

/**
 * Deterministic autopilot that plays the way a person does: it steers toward the centre
 * of the gap it is approaching and, while passing a pillar, already drifts toward the
 * edge of the safe band that leads to the following gap. It flaps whenever the kite sinks
 * about half an arc below the aim line. Used to prove the hardest layouts stay fair.
 */
function autopilotWantsFlap(engine: WingsEngine): boolean {
  const state = engine.state;
  const kite = state.kite;
  const obstacles = state.obstacles;
  const left = kite.x - HIT_RADIUS;
  const right = kite.x + HIT_RADIUS;
  let curIndex = -1;
  for (let index = 0; index < obstacles.length; index += 1) {
    const obstacle = obstacles[index]!;
    if (obstacle.x + OBSTACLE_WIDTH >= left) {
      curIndex = index;
      break;
    }
  }
  if (curIndex < 0) return kite.y > KITE_START_Y + 30;
  const cur = obstacles[curIndex]!;
  const nxt = obstacles[curIndex + 1] ?? null;
  const centerOf = (obstacle: ObstacleState): number => obstacle.gapTop + obstacle.gapHeight / 2;
  const overlapping = cur.x <= right;
  let target: number;
  if (overlapping) {
    const desired = nxt ? centerOf(nxt) : centerOf(cur);
    // Stay clear of both cap edges with room for the flap arc and a frame of fall.
    const safeMin = cur.gapTop + HIT_RADIUS + 50;
    const safeMax = cur.gapTop + cur.gapHeight - HIT_RADIUS - 48;
    const low = Math.min(safeMin, safeMax);
    const high = Math.max(safeMin, safeMax);
    target = Math.min(high, Math.max(low, desired));
  } else {
    target = centerOf(cur);
  }
  return kite.y > target + 30;
}

interface FlightResult {
  ok: boolean;
  score: number;
  frames: number;
  reason: string | null;
}

function autopilotFlight(engine: WingsEngine, targetScore: number): FlightResult {
  const dt = 1 / 60;
  engine.start();
  engine.flap();
  const maxFrames = 60 * 400;
  for (let frame = 0; frame < maxFrames; frame += 1) {
    if (engine.status !== 'playing') {
      return { ok: false, score: engine.score, frames: frame, reason: engine.state.crashReason };
    }
    if (engine.score >= targetScore) {
      return { ok: true, score: engine.score, frames: frame, reason: null };
    }
    if (autopilotWantsFlap(engine)) engine.flap();
    engine.update(dt);
  }
  return { ok: false, score: engine.score, frames: maxFrames, reason: 'timeout' };
}

describe('WingsEngine lifecycle', () => {
  it('starts idle at the standard difficulty with the kite hovering', () => {
    const engine = new WingsEngine({ rng: () => 0.5 });
    expect(engine.status).toBe('idle');
    expect(engine.difficulty).toBe('standard');
    expect(engine.score).toBe(0);
    expect(engine.stage).toBe(1);
    expect(engine.kite).toMatchObject({ x: KITE_X, y: KITE_START_Y, vy: 0 });
    expect(engine.obstacles).toHaveLength(0);
    expect(engine.state.flaps).toBe(0);
    expect(engine.state.distance).toBe(0);
    expect(engine.state.time).toBe(0);
    expect(engine.summary()).toEqual({
      score: 0,
      time: 0,
      stage: 1,
      flaps: 0,
      reason: null,
      grade: 'none',
      difficulty: 'standard',
    });
  });

  it('accepts a difficulty option and sanitizes invalid ones', () => {
    expect(new WingsEngine({ difficulty: 'challenge' }).difficulty).toBe('challenge');
    expect(new WingsEngine({ difficulty: 'relaxed' }).difficulty).toBe('relaxed');
    expect(new WingsEngine({ difficulty: 'nope' as DifficultyId }).difficulty).toBe('standard');
  });

  it('moves idle → ready on start, then ready → playing on the first flap', () => {
    const engine = new WingsEngine({ rng: () => 0.5 });
    expect(engine.flap()).toBe(false);
    expect(engine.start()).toBe(true);
    expect(engine.status).toBe('ready');
    expect(engine.kite.vy).toBe(0);
    expect(engine.obstacles).toHaveLength(0);
    expect(engine.start()).toBe(false);
    expect(engine.update(0.05)).toHaveLength(0);
    expect(engine.state.time).toBe(0);

    expect(engine.flap()).toBe(true);
    expect(engine.status).toBe('playing');
    expect(engine.state.flaps).toBe(1);
    expect(engine.kite.vy).toBe(DIFFICULTIES.standard.flapVelocity);
    expect(engine.obstacles).toHaveLength(1);
    expect(engine.obstacles[0]!.x).toBe(FIRST_OBSTACLE_X);
    expect(engine.obstacles[0]!.gapHeight).toBe(gapForStage('standard', 1));
    expect(engine.obstacles[0]!.scored).toBe(false);
  });

  it('refuses start while ready, playing or paused', () => {
    const engine = new WingsEngine({ rng: () => 0.5 });
    engine.start();
    expect(engine.start()).toBe(false);
    engine.flap();
    expect(engine.start()).toBe(false);
    engine.pause();
    expect(engine.start()).toBe(false);
  });

  it('pauses and resumes back into the same state', () => {
    const engine = new WingsEngine({ rng: () => 0.5 });
    expect(engine.pause()).toBe(false);
    expect(engine.resume()).toBe(false);

    engine.start();
    expect(engine.pause()).toBe(true);
    expect(engine.status).toBe('paused');
    expect(engine.state.pausedFrom).toBe('ready');
    expect(engine.pause()).toBe(false);
    expect(engine.flap()).toBe(false);
    expect(engine.resume()).toBe(true);
    expect(engine.status).toBe('ready');
    expect(engine.state.pausedFrom).toBeNull();

    engine.flap();
    engine.update(0.02);
    expect(engine.pause()).toBe(true);
    const snapshot = JSON.parse(JSON.stringify(engine.state)) as unknown;
    expect(engine.update(0.05)).toHaveLength(0);
    expect(engine.state).toEqual(snapshot);
    expect(engine.resume()).toBe(true);
    expect(engine.status).toBe('playing');
    const before = engine.state.time;
    engine.update(0.05);
    expect(engine.state.time).toBeGreaterThan(before);
  });

  it('pause is refused once the run is over', () => {
    const engine = new WingsEngine({ rng: () => 0.5 });
    engine.start();
    engine.flap();
    engine.state.obstacles = [];
    for (let index = 0; index < 80 && engine.status === 'playing'; index += 1) {
      engine.state.kite.y = 300;
      engine.update(0.05);
    }
    for (let index = 0; index < 200 && engine.status === 'playing'; index += 1) {
      engine.update(0.05);
    }
    expect(engine.status).toBe('over');
    expect(engine.pause()).toBe(false);
    expect(engine.resume()).toBe(false);
  });

  it('start from the end card resets the run into ready', () => {
    const engine = new WingsEngine({ rng: () => 0.5, difficulty: 'relaxed' });
    engine.start();
    engine.flap();
    engine.state.score = 8;
    engine.state.obstacles = [];
    for (let index = 0; index < 200 && engine.status === 'playing'; index += 1) {
      engine.update(0.05);
    }
    expect(engine.status).toBe('over');
    expect(engine.start()).toBe(true);
    expect(engine.status).toBe('ready');
    expect(engine.score).toBe(0);
    expect(engine.obstacles).toHaveLength(0);
    expect(engine.difficulty).toBe('relaxed');
    expect(engine.kite.y).toBe(KITE_START_Y);
  });

  it('restart returns to ready from any state and keeps the difficulty', () => {
    const engine = new WingsEngine({ rng: () => 0.5, difficulty: 'challenge' });
    engine.flap();
    engine.state.score = 5;
    expect(engine.restart()).toBe(true);
    expect(engine.status).toBe('ready');
    expect(engine.score).toBe(0);
    expect(engine.state.flaps).toBe(0);
    expect(engine.obstacles).toHaveLength(0);
    expect(engine.difficulty).toBe('challenge');
    engine.flap();
    engine.pause();
    expect(engine.restart()).toBe(true);
    expect(engine.status).toBe('ready');
    expect(engine.state.pausedFrom).toBeNull();
  });

  it('reset returns to idle and keeps the difficulty', () => {
    const engine = new WingsEngine({ rng: () => 0.5, difficulty: 'challenge' });
    engine.restart();
    engine.flap();
    engine.update(0.02);
    engine.reset();
    expect(engine.status).toBe('idle');
    expect(engine.difficulty).toBe('challenge');
    expect(engine.score).toBe(0);
    expect(engine.kite).toMatchObject({ x: KITE_X, y: KITE_START_Y, vy: 0 });
  });

  it('switches difficulty only outside a live run', () => {
    const engine = new WingsEngine({ rng: () => 0.5 });
    expect(engine.setDifficulty('relaxed')).toBe(true);
    expect(engine.difficulty).toBe('relaxed');
    expect(engine.status).toBe('idle');
    expect(engine.setDifficulty('relaxed')).toBe(true);
    expect(engine.setDifficulty('bogus' as DifficultyId)).toBe(false);
    expect(engine.difficulty).toBe('relaxed');

    engine.start();
    engine.flap();
    expect(engine.setDifficulty('challenge')).toBe(false);
    expect(engine.difficulty).toBe('relaxed');
    engine.pause();
    expect(engine.setDifficulty('challenge')).toBe(false);
    engine.resume();
    engine.restart();
    expect(engine.setDifficulty('challenge')).toBe(true);
    expect(engine.difficulty).toBe('challenge');
    expect(engine.status).toBe('idle');
  });

  it('picking the active difficulty again resets ready and over back to idle', () => {
    const engine = new WingsEngine({ rng: () => 0.5 });
    engine.restart();
    expect(engine.status).toBe('ready');
    expect(engine.setDifficulty('standard')).toBe(true);
    expect(engine.status).toBe('idle');
    expect(engine.difficulty).toBe('standard');

    engine.restart();
    engine.flap();
    engine.state.obstacles = [];
    for (let index = 0; index < 200 && engine.status === 'playing'; index += 1) {
      engine.update(0.05);
    }
    expect(engine.status).toBe('over');
    expect(engine.setDifficulty('standard')).toBe(true);
    expect(engine.status).toBe('idle');
    expect(engine.score).toBe(0);
    expect(engine.obstacles).toHaveLength(0);
  });
});

describe('WingsEngine flight physics', () => {
  it('applies gravity and clamps at terminal fall speed', () => {
    const engine = new WingsEngine({ rng: () => 0.5 });
    engine.start();
    engine.flap();
    engine.state.obstacles = [];
    engine.update(0.02);
    const first = engine.kite.vy;
    expect(first).toBeGreaterThan(DIFFICULTIES.standard.flapVelocity);
    engine.update(0.02);
    expect(engine.kite.vy).toBeGreaterThan(first);

    for (let index = 0; index < 80; index += 1) {
      engine.state.kite.y = 300;
      engine.update(0.05);
      if (engine.status !== 'playing') break;
    }
    expect(engine.kite.vy).toBeLessThanOrEqual(DIFFICULTIES.standard.maxFallSpeed);
    expect(engine.kite.vy).toBeCloseTo(DIFFICULTIES.standard.maxFallSpeed, 0);
  });

  it('each flap resets vertical speed to the upward impulse', () => {
    const engine = new WingsEngine({ rng: () => 0.5, difficulty: 'challenge' });
    engine.start();
    engine.flap();
    engine.state.obstacles = [];
    expect(engine.kite.vy).toBe(DIFFICULTIES.challenge.flapVelocity);
    engine.update(0.1);
    expect(engine.kite.vy).toBeGreaterThan(DIFFICULTIES.challenge.flapVelocity);
    engine.flap();
    expect(engine.kite.vy).toBe(DIFFICULTIES.challenge.flapVelocity);
    expect(engine.state.flaps).toBe(2);
  });

  it('clamps oversized, negative and invalid frame deltas', () => {
    const engine = new WingsEngine({ rng: () => 0.5 });
    engine.start();
    engine.flap();
    engine.state.obstacles = [];
    engine.update(5);
    expect(engine.state.time).toBeLessThanOrEqual(MAX_FRAME_DT + 1e-9);
    expect(engine.state.time).toBeCloseTo(MAX_FRAME_DT, 5);
    const before = engine.state.time;
    expect(engine.update(0)).toHaveLength(0);
    expect(engine.update(-1)).toHaveLength(0);
    expect(engine.update(Number.NaN)).toHaveLength(0);
    expect(engine.state.time).toBe(before);
  });

  it('ends the run on the ground and clamps the kite to the surface', () => {
    const engine = new WingsEngine({ rng: () => 0.5 });
    engine.start();
    engine.flap();
    engine.state.obstacles = [];
    engine.update(0.05);
    engine.state.obstacles = [];
    engine.state.kite.y = GROUND_Y - HIT_RADIUS - 2;
    engine.state.kite.vy = 200;
    engine.state.obstacles = [];
    const events = engine.update(0.05);
    expect(engine.status).toBe('over');
    expect(engine.state.crashReason).toBe('ground');
    expect(engine.state.kite.y).toBeCloseTo(GROUND_Y - HIT_RADIUS, 5);
    const crash = events.find((event) => event.type === 'crash');
    expect(crash).toMatchObject({ type: 'crash', reason: 'ground' });
    const overEvents = events.filter((event) => event.type === 'game-over');
    expect(overEvents).toHaveLength(1);
    expect(engine.summary().reason).toBe('ground');
    expect(engine.update(0.05)).toHaveLength(0);
  });

  it('ends the run when the kite flies out of the top', () => {
    const engine = new WingsEngine({ rng: () => 0.5 });
    engine.start();
    engine.flap();
    let reason: string | null = null;
    for (let index = 0; index < 120 && engine.status === 'playing'; index += 1) {
      engine.state.obstacles = [];
      engine.flap();
      for (const event of engine.update(0.05)) {
        if (event.type === 'crash') reason = event.reason;
      }
    }
    expect(engine.status).toBe('over');
    expect(reason).toBe('ceiling');
    expect(engine.summary().reason).toBe('ceiling');
    expect(engine.state.kite.y).toBeCloseTo(HIT_RADIUS, 5);
  });

  it('ends the run when a pillar is touched', () => {
    const engine = new WingsEngine({ rng: () => 0.5 });
    engine.start();
    engine.flap();
    const obstacle = engine.obstacles[0]!;
    obstacle.x = KITE_X - 20;
    obstacle.gapTop = 200;
    obstacle.gapHeight = 172;
    engine.state.kite.y = 190;
    engine.state.kite.vy = 0;
    const events = engine.update(1 / 240);
    expect(engine.status).toBe('over');
    expect(events.find((event) => event.type === 'crash')).toMatchObject({
      type: 'crash',
      reason: 'obstacle',
    });
    expect(engine.summary().reason).toBe('obstacle');
  });

  it('ends the run when the lower pillar is touched', () => {
    const engine = new WingsEngine({ rng: () => 0.5 });
    engine.start();
    engine.flap();
    const obstacle = engine.obstacles[0]!;
    obstacle.x = KITE_X - 30;
    obstacle.gapTop = 150;
    obstacle.gapHeight = 172;
    engine.state.kite.y = obstacle.gapTop + obstacle.gapHeight + 10;
    engine.state.kite.vy = 0;
    engine.update(1 / 240);
    expect(engine.status).toBe('over');
    expect(engine.state.crashReason).toBe('obstacle');
  });

  it('shows collision forgiveness: artwork overlap is tolerated until the hit circle touches', () => {
    expect(COLLISION_FORGIVENESS).toBeGreaterThan(0);
    const obstacle = makeObstacle({ x: KITE_X - 10, gapTop: 300, gapHeight: 172 });
    // Inside the gap, just below the upper pillar: artwork overlaps, hit circle does not.
    const kite = { x: KITE_X, y: 300 + HIT_RADIUS + 0.5, radius: KITE_RADIUS };
    expect(kite.y - KITE_RADIUS).toBeLessThan(obstacle.gapTop);
    expect(kiteHitsObstacle(kite, obstacle)).toBe(false);
    expect(kiteHitsObstacle({ ...kite, y: 300 + HIT_RADIUS - 0.5 }, obstacle)).toBe(true);
  });

  it('collision is only active while the kite overlaps the pillar horizontally', () => {
    const obstacle = makeObstacle({ x: 600, gapTop: 300, gapHeight: 172 });
    expect(kiteHitsObstacle({ x: KITE_X, y: 200, radius: KITE_RADIUS }, obstacle)).toBe(false);
    expect(
      kiteHitsObstacle({ x: 600 - HIT_RADIUS - 1, y: 200, radius: KITE_RADIUS }, obstacle),
    ).toBe(false);
    expect(
      kiteHitsObstacle({ x: 600 - HIT_RADIUS + 1, y: 200, radius: KITE_RADIUS }, obstacle),
    ).toBe(true);
  });
});

describe('WingsEngine scoring and difficulty', () => {
  it('scores each obstacle exactly once when it passes the kite', () => {
    const engine = new WingsEngine({ rng: () => 0.5 });
    engine.start();
    engine.flap();
    const obstacle = engine.obstacles[0]!;
    const step = 1 / 240;
    const movePerStep = speedForStage('standard', 1) * step;
    // After one step the right edge sits just ahead of the kite centre: not passed yet.
    obstacle.x = KITE_X - OBSTACLE_WIDTH + movePerStep + 0.05;
    engine.state.kite.y = obstacle.gapTop + obstacle.gapHeight / 2;
    engine.state.kite.vy = 0;
    engine.update(step);
    expect(engine.score).toBe(0);
    expect(obstacle.scored).toBe(false);

    obstacle.x = KITE_X - OBSTACLE_WIDTH - 2;
    engine.state.kite.y = obstacle.gapTop + obstacle.gapHeight / 2;
    engine.state.kite.vy = 0;
    const events = engine.update(1 / 240);
    expect(engine.score).toBe(1);
    expect(obstacle.scored).toBe(true);
    const scoreEvents = events.filter((event) => event.type === 'score');
    expect(scoreEvents).toHaveLength(1);
    expect(scoreEvents[0]).toMatchObject({ type: 'score', score: 1, stage: 1 });

    engine.state.kite.y = obstacle.gapTop + obstacle.gapHeight / 2;
    engine.state.kite.vy = 0;
    engine.update(1 / 240);
    expect(engine.score).toBe(1);
  });

  it('raises the stage every SCORE_PER_STAGE obstacles and emits stage-up', () => {
    const engine = new WingsEngine({ rng: () => 0.5 });
    engine.start();
    engine.flap();
    engine.state.score = SCORE_PER_STAGE - 1;
    const obstacle = engine.obstacles[0]!;
    obstacle.x = KITE_X - OBSTACLE_WIDTH - 2;
    engine.state.kite.y = obstacle.gapTop + obstacle.gapHeight / 2;
    engine.state.kite.vy = 0;

    const events = engine.update(1 / 240);
    expect(engine.score).toBe(SCORE_PER_STAGE);
    expect(engine.stage).toBe(2);
    expect(events.some((event) => event.type === 'stage-up' && event.stage === 2)).toBe(true);
    expect(events.find((event) => event.type === 'score')).toMatchObject({
      score: SCORE_PER_STAGE,
    });
  });

  it('never raises the stage beyond MAX_STAGE', () => {
    const engine = new WingsEngine({ rng: () => 0.5 });
    engine.start();
    engine.flap();
    engine.state.score = 100;
    engine.state.stage = MAX_STAGE;
    const obstacle = engine.obstacles[0]!;
    obstacle.x = KITE_X - OBSTACLE_WIDTH - 2;
    engine.state.kite.y = obstacle.gapTop + obstacle.gapHeight / 2;
    engine.state.kite.vy = 0;
    const events = engine.update(1 / 240);
    expect(engine.score).toBe(101);
    expect(engine.stage).toBe(MAX_STAGE);
    expect(events.some((event) => event.type === 'stage-up')).toBe(false);
  });

  it('spawns fair, reachable pillars for every difficulty across stage changes', () => {
    for (const difficulty of DIFFICULTY_ORDER) {
      const spec = DIFFICULTIES[difficulty];
      const engine = new WingsEngine({ difficulty, rng: seeded(7) });
      engine.start();
      engine.flap();
      const seen = new Map<number, ObstacleState>();
      const stepDt = 1 / 240;
      let firstBornX = -1;
      let maxAlive = 0;
      for (let step = 0; step < 20000 && seen.size < 16; step += 1) {
        holdInGap(engine);
        engine.update(stepDt);
        maxAlive = Math.max(maxAlive, engine.obstacles.length);
        engine.obstacles.forEach((obstacle, index) => {
          if (seen.has(obstacle.id)) return;
          if (index === 0 && firstBornX < 0) {
            // The first obstacle launched on the flap and scrolled one sub-step since.
            firstBornX = obstacle.x + speedForStage(difficulty, 1) * stepDt;
          }
          const spacingToPrevious = index > 0 ? obstacle.x - engine.obstacles[index - 1]!.x : null;
          seen.set(obstacle.id, {
            ...obstacle,
            x: spacingToPrevious ?? obstacle.x,
          });
        });
      }
      expect(engine.status).toBe('playing');
      expect(seen.size).toBeGreaterThanOrEqual(16);
      expect(maxAlive).toBeGreaterThanOrEqual(2);
      expect(firstBornX).toBe(FIRST_OBSTACLE_X);
      const obstacles = [...seen.values()].sort((a, b) => a.id - b.id);
      for (let index = 0; index < obstacles.length; index += 1) {
        const obstacle = obstacles[index]!;
        const bounds = gapCenterBounds(obstacle.gapHeight);
        const center = obstacle.gapTop + obstacle.gapHeight / 2;
        expect(obstacle.gapHeight).toBeGreaterThanOrEqual(spec.minGap - 1e-9);
        expect(obstacle.gapHeight).toBeLessThanOrEqual(spec.baseGap + 1e-9);
        expect(obstacle.gapTop).toBeGreaterThanOrEqual(GAP_TOP_MARGIN - 1e-9);
        expect(obstacle.gapTop + obstacle.gapHeight).toBeLessThanOrEqual(
          GROUND_Y - GAP_BOTTOM_MARGIN + 1e-9,
        );
        expect(center).toBeGreaterThanOrEqual(bounds.min - 1e-9);
        expect(center).toBeLessThanOrEqual(bounds.max + 1e-9);
        expect(obstacle.variant).toBe(index % 3);
        if (index === 0) continue;
        const previous = obstacles[index - 1]!;
        const previousCenter = previous.gapTop + previous.gapHeight / 2;
        expect(Math.abs(center - previousCenter)).toBeLessThanOrEqual(spec.maxGapShift + 1e-9);
        // `obstacle.x` now stores the spacing to the previous pillar measured at spawn.
        expect(obstacle.x).toBeGreaterThanOrEqual(spec.minSpacing - 1e-6);
        expect(obstacle.x).toBeLessThanOrEqual(spec.baseSpacing + 1e-6);
      }
      // Stages really did advance while the sample was collected.
      expect(engine.stage).toBeGreaterThan(1);
    }
  });

  it('is deterministic for the same injected RNG', () => {
    const runOnce = (): { gaps: number[]; score: number; time: number } => {
      const engine = new WingsEngine({ rng: seeded(99) });
      engine.start();
      engine.flap();
      for (let index = 0; index < 600; index += 1) {
        holdInGap(engine);
        engine.update(0.05);
      }
      return {
        gaps: engine.obstacles.map((obstacle) => obstacle.gapTop),
        score: engine.score,
        time: engine.state.time,
      };
    };
    const first = runOnce();
    const second = runOnce();
    expect(first).toEqual(second);
    expect(first.score).toBeGreaterThan(0);
  });

  it('removes obstacles that have scrolled well off the left edge', () => {
    const engine = new WingsEngine({ rng: () => 0.5 });
    engine.start();
    engine.flap();
    engine.state.obstacles[0]!.x = -OBSTACLE_WIDTH - 100;
    engine.state.kite.y = 300;
    engine.state.kite.vy = 0;
    engine.update(1 / 240);
    expect(engine.obstacles.some((obstacle) => obstacle.x + OBSTACLE_WIDTH <= -80)).toBe(false);
    expect(engine.obstacles.every((obstacle) => obstacle.x >= FIRST_OBSTACLE_X)).toBe(true);
  });

  it('produces a run summary with grade and difficulty', () => {
    const engine = new WingsEngine({ rng: () => 0.5, difficulty: 'challenge' });
    engine.start();
    engine.flap();
    engine.state.score = 9;
    engine.state.stage = 2;
    engine.state.flaps = 14;
    engine.state.time = 12.5;
    engine.state.crashReason = 'ceiling';
    engine.state.status = 'over';
    expect(engine.summary()).toEqual({
      score: 9,
      time: 12.5,
      stage: 2,
      flaps: 14,
      reason: 'ceiling',
      grade: 'silver',
      difficulty: 'challenge',
    });
  });
});

describe('Wings fairness autopilot', () => {
  const streams: ReadonlyArray<{ name: string; rng: () => number }> = [
    { name: 'seeded-1', rng: seeded(1) },
    { name: 'seeded-2', rng: seeded(2) },
    { name: 'seeded-3', rng: seeded(3) },
    { name: 'seeded-4', rng: seeded(4) },
    { name: 'low-extreme', rng: () => 0 },
    { name: 'high-extreme', rng: () => 1 },
    { name: 'alternating', rng: sequence([0, 1]) },
    { name: 'erratic', rng: sequence([0.05, 0.95, 0.5, 0.1, 0.9, 0.35, 0.65]) },
  ];

  for (const difficulty of DIFFICULTY_ORDER) {
    it(`a simple autopilot clears 40 obstacles on ${difficulty} with every RNG stream`, () => {
      for (const stream of streams) {
        const engine = new WingsEngine({ difficulty, rng: stream.rng });
        const result = autopilotFlight(engine, 40);
        expect(
          result.ok,
          `${difficulty}/${stream.name} crashed at score ${result.score} (${result.reason})`,
        ).toBe(true);
      }
    });
  }

  it('the hardest stage stays passable even with the tightest settings', () => {
    const spec = DIFFICULTIES.challenge;
    expect(gapForStage('challenge', MAX_STAGE)).toBe(spec.minGap);
    expect(spacingForStage('challenge', MAX_STAGE)).toBe(spec.minSpacing);
    expect(speedForStage('challenge', MAX_STAGE)).toBe(spec.maxSpeed);
    expect(spec.minGap).toBeGreaterThanOrEqual(KITE_RADIUS * 2 * 3.2);
    expect(spec.minGap).toBeLessThan(DIFFICULTIES.standard.minGap);
    expect(spec.baseGap).toBeLessThanOrEqual(FIELD_HEIGHT * 0.4);
    expect(FIELD_WIDTH).toBeGreaterThan(FIELD_HEIGHT);
  });
});

describe('Wings pure helpers', () => {
  it('recognizes and sanitizes difficulty ids', () => {
    expect(isDifficultyId('relaxed')).toBe(true);
    expect(isDifficultyId('standard')).toBe(true);
    expect(isDifficultyId('challenge')).toBe(true);
    expect(isDifficultyId('easy')).toBe(false);
    expect(isDifficultyId(null)).toBe(false);
    expect(isDifficultyId(3)).toBe(false);
    expect(sanitizeDifficulty('challenge')).toBe('challenge');
    expect(sanitizeDifficulty('nightmare')).toBe('standard');
    expect(sanitizeDifficulty(undefined)).toBe('standard');
    expect(difficultySpec('relaxed')).toBe(DIFFICULTIES.relaxed);
  });

  it('maps scores to difficulty stages with clamps', () => {
    expect(stageForScore(-5)).toBe(1);
    expect(stageForScore(Number.NaN)).toBe(1);
    expect(stageForScore(0)).toBe(1);
    expect(stageForScore(SCORE_PER_STAGE - 1)).toBe(1);
    expect(stageForScore(SCORE_PER_STAGE)).toBe(2);
    expect(stageForScore(SCORE_PER_STAGE * 2 - 1)).toBe(2);
    expect(stageForScore(SCORE_PER_STAGE * (MAX_STAGE - 1))).toBe(MAX_STAGE);
    expect(stageForScore(10_000)).toBe(MAX_STAGE);
    expect(clampStage(0)).toBe(1);
    expect(clampStage(Number.NaN)).toBe(1);
    expect(clampStage(99)).toBe(MAX_STAGE);
    expect(clampStage(3.9)).toBe(3);
  });

  it('tightens speed, gap and spacing with each stage but never below the floor', () => {
    for (const difficulty of DIFFICULTY_ORDER) {
      const spec = DIFFICULTIES[difficulty];
      expect(speedForStage(difficulty, 1)).toBe(spec.baseSpeed);
      expect(gapForStage(difficulty, 1)).toBe(spec.baseGap);
      expect(spacingForStage(difficulty, 1)).toBe(spec.baseSpacing);
      for (let stage = 2; stage <= MAX_STAGE; stage += 1) {
        expect(speedForStage(difficulty, stage)).toBeGreaterThanOrEqual(
          speedForStage(difficulty, stage - 1),
        );
        expect(gapForStage(difficulty, stage)).toBeLessThanOrEqual(
          gapForStage(difficulty, stage - 1),
        );
        expect(spacingForStage(difficulty, stage)).toBeLessThanOrEqual(
          spacingForStage(difficulty, stage - 1),
        );
        expect(gapForStage(difficulty, stage)).toBeGreaterThanOrEqual(spec.minGap);
        expect(spacingForStage(difficulty, stage)).toBeGreaterThanOrEqual(spec.minSpacing);
        expect(speedForStage(difficulty, stage)).toBeLessThanOrEqual(spec.maxSpeed);
      }
      expect(speedForStage(difficulty, MAX_STAGE)).toBe(spec.maxSpeed);
      expect(gapForStage(difficulty, MAX_STAGE)).toBe(spec.minGap);
      expect(spacingForStage(difficulty, MAX_STAGE)).toBe(spec.minSpacing);
      expect(speedForStage(difficulty, 99)).toBe(spec.maxSpeed);
      expect(gapForStage(difficulty, 0)).toBe(spec.baseGap);
      expect(spacingForStage(difficulty, Number.NaN)).toBe(spec.baseSpacing);
    }
  });

  it('orders difficulties from gentle to demanding', () => {
    const relaxed = DIFFICULTIES.relaxed;
    const standard = DIFFICULTIES.standard;
    const challenge = DIFFICULTIES.challenge;
    expect(relaxed.gravity).toBeLessThan(standard.gravity);
    expect(standard.gravity).toBeLessThan(challenge.gravity);
    expect(Math.abs(relaxed.flapVelocity)).toBeLessThan(Math.abs(standard.flapVelocity));
    expect(Math.abs(standard.flapVelocity)).toBeLessThan(Math.abs(challenge.flapVelocity));
    expect(relaxed.baseGap).toBeGreaterThan(standard.baseGap);
    expect(standard.baseGap).toBeGreaterThan(challenge.baseGap);
    expect(relaxed.minGap).toBeGreaterThan(standard.minGap);
    expect(standard.minGap).toBeGreaterThan(challenge.minGap);
    expect(relaxed.baseSpeed).toBeLessThan(standard.baseSpeed);
    expect(standard.baseSpeed).toBeLessThan(challenge.baseSpeed);
    expect(relaxed.medals.gold).toBeGreaterThan(standard.medals.gold);
    expect(standard.medals.gold).toBeGreaterThan(challenge.medals.gold);
    for (const difficulty of DIFFICULTY_ORDER) {
      const spec = DIFFICULTIES[difficulty];
      expect(spec.medals.bronze).toBeGreaterThan(0);
      expect(spec.medals.silver).toBeGreaterThan(spec.medals.bronze);
      expect(spec.medals.gold).toBeGreaterThan(spec.medals.silver);
      expect(spec.flapVelocity).toBeLessThan(0);
      expect(spec.maxRiseSpeed).toBeLessThanOrEqual(spec.flapVelocity);
      expect(spec.maxFallSpeed).toBeGreaterThan(0);
    }
  });

  it('computes gap centre bounds that respect the margins', () => {
    const gap = 172;
    const bounds = gapCenterBounds(gap);
    expect(bounds.min).toBe(GAP_TOP_MARGIN + gap / 2);
    expect(bounds.max).toBe(GROUND_Y - GAP_BOTTOM_MARGIN - gap / 2);
    expect(bounds.min).toBeLessThan(bounds.max);
    const tiny = gapCenterBounds(0);
    expect(tiny.min).toBe(GAP_TOP_MARGIN);
    expect(tiny.max).toBe(GROUND_Y - GAP_BOTTOM_MARGIN);
  });

  it('places gaps inside the margins and limits the jump between consecutive gaps', () => {
    const difficulty: DifficultyId = 'standard';
    const spec = DIFFICULTIES[difficulty];
    const gapHeight = gapForStage(difficulty, 1);
    const bounds = gapCenterBounds(gapHeight);
    for (const sample of [0, 0.25, 0.5, 0.75, 0.999]) {
      const gap = nextGap(difficulty, 1, null, () => sample);
      const center = gap.gapTop + gap.gapHeight / 2;
      expect(gap.gapHeight).toBe(gapHeight);
      expect(center).toBeGreaterThanOrEqual(bounds.min - 1e-9);
      expect(center).toBeLessThanOrEqual(bounds.max + 1e-9);
      expect(gap.gapTop).toBeGreaterThanOrEqual(GAP_TOP_MARGIN - 1e-9);
      expect(gap.gapTop + gap.gapHeight).toBeLessThanOrEqual(GROUND_Y - GAP_BOTTOM_MARGIN + 1e-9);
    }

    // Extreme rolls are pulled back to a reachable jump from the previous centre.
    const lowCenter = bounds.min + 10;
    const fromLow = nextGap(difficulty, 1, lowCenter, () => 1);
    const fromLowCenter = fromLow.gapTop + fromLow.gapHeight / 2;
    expect(fromLowCenter - lowCenter).toBeLessThanOrEqual(spec.maxGapShift + 1e-9);
    expect(fromLowCenter - lowCenter).toBeGreaterThan(spec.maxGapShift - 1e-6);

    const highCenter = bounds.max - 10;
    const fromHigh = nextGap(difficulty, 1, highCenter, () => 0);
    const fromHighCenter = fromHigh.gapTop + fromHigh.gapHeight / 2;
    expect(highCenter - fromHighCenter).toBeLessThanOrEqual(spec.maxGapShift + 1e-9);

    // Clamped again at the field margins when the jump would overshoot them.
    const nearLow = bounds.min + 5;
    const clamped = nextGap(difficulty, 1, nearLow, () => 0.8);
    const clampedCenter = clamped.gapTop + clamped.gapHeight / 2;
    expect(clampedCenter).toBeGreaterThanOrEqual(bounds.min - 1e-9);
    expect(clampedCenter).toBeLessThanOrEqual(bounds.max + 1e-9);
  });

  it('treats invalid RNG samples safely', () => {
    const difficulty: DifficultyId = 'relaxed';
    const fallback = nextGap(difficulty, 2, null, () => 0.5);
    expect(nextGap(difficulty, 2, null, () => Number.NaN)).toEqual(fallback);
    expect(nextGap(difficulty, 2, null, () => Number.POSITIVE_INFINITY)).toEqual(fallback);
    expect(nextGap(difficulty, 2, null, () => -3)).toEqual(nextGap(difficulty, 2, null, () => 0));
    expect(nextGap(difficulty, 2, null, () => 4)).toEqual(nextGap(difficulty, 2, null, () => 1));
  });

  it('detects circle-rectangle overlap at the boundary', () => {
    expect(circleHitsRect(0, 0, 5, 4.9, -5, 10, 10)).toBe(true);
    expect(circleHitsRect(0, 0, 5, 5.1, -5, 10, 10)).toBe(false);
    // Exact touching does not count as a hit.
    expect(circleHitsRect(0, 0, 5, 5, -5, 10, 10)).toBe(false);
    expect(circleHitsRect(0, 0, 5, 0, 0, 0, 10)).toBe(false);
    expect(circleHitsRect(0, 0, 0, -5, -5, 10, 10)).toBe(false);
    expect(circleHitsRect(0, 0, 5, -100, -100, 10, 10)).toBe(false);
  });

  it('tilts the kite nose-up when rising and nose-down when falling', () => {
    expect(kiteAngle(0)).toBe(0);
    expect(kiteAngle(-400)).toBeLessThan(0);
    expect(kiteAngle(400)).toBeGreaterThan(0);
    expect(kiteAngle(-99999)).toBe(-0.42);
    expect(kiteAngle(99999)).toBe(0.9);
    expect(kiteAngle(-200)).toBeGreaterThanOrEqual(kiteAngle(-400));
    expect(kiteAngle(200)).toBeLessThanOrEqual(kiteAngle(400));
  });

  it('rates medals against each difficulty threshold', () => {
    for (const difficulty of DIFFICULTY_ORDER) {
      const { medals } = DIFFICULTIES[difficulty];
      expect(rateRun(0, difficulty)).toBe('none');
      expect(rateRun(medals.bronze - 1, difficulty)).toBe('none');
      expect(rateRun(medals.bronze, difficulty)).toBe('bronze');
      expect(rateRun(medals.silver - 1, difficulty)).toBe('bronze');
      expect(rateRun(medals.silver, difficulty)).toBe('silver');
      expect(rateRun(medals.gold - 1, difficulty)).toBe('silver');
      expect(rateRun(medals.gold, difficulty)).toBe('gold');
      expect(rateRun(9999, difficulty)).toBe('gold');
      expect(rateRun(Number.NaN, difficulty)).toBe('none');
    }
    expect(rateRun(5, 'relaxed')).toBe('bronze');
    expect(rateRun(5, 'standard')).toBe('bronze');
    expect(rateRun(8, 'challenge')).toBe('silver');
  });

  it('ranks grades for medal comparisons', () => {
    expect(gradeRank('none')).toBeLessThan(gradeRank('bronze'));
    expect(gradeRank('bronze')).toBeLessThan(gradeRank('silver'));
    expect(gradeRank('silver')).toBeLessThan(gradeRank('gold'));
    expect(higherGrade('bronze', 'gold')).toBe('gold');
    expect(higherGrade('gold', 'bronze')).toBe('gold');
    expect(higherGrade('none', 'none')).toBe('none');
    const unknown = 'platinum' as RunGrade;
    expect(gradeRank(unknown)).toBe(0);
  });
});

describe('Wings records and sanitizing', () => {
  it('uses namespaced storage keys', () => {
    expect(DIFFICULTY_KEY).toBe('difficulty');
    expect(RECORDS_KEY).toBe('records');
  });

  it('sanitizes stored best scores and grades', () => {
    expect(sanitizeBest(12)).toBe(12);
    expect(sanitizeBest(12.9)).toBe(12);
    expect(sanitizeBest('300')).toBe(300);
    expect(sanitizeBest(' 42 ')).toBe(42);
    expect(sanitizeBest(-5)).toBe(0);
    expect(sanitizeBest(Number.NaN)).toBe(0);
    expect(sanitizeBest(Number.POSITIVE_INFINITY)).toBe(0);
    expect(sanitizeBest('')).toBe(0);
    expect(sanitizeBest('abc')).toBe(0);
    expect(sanitizeBest(null)).toBe(0);
    expect(sanitizeBest(undefined)).toBe(0);
    expect(sanitizeBest({})).toBe(0);
    expect(sanitizeBest(MAX_STORED_SCORE * 10)).toBe(MAX_STORED_SCORE);

    expect(sanitizeGrade('gold')).toBe('gold');
    expect(sanitizeGrade('silver')).toBe('silver');
    expect(sanitizeGrade('bronze')).toBe('bronze');
    expect(sanitizeGrade('none')).toBe('none');
    expect(sanitizeGrade('platinum')).toBe('none');
    expect(sanitizeGrade(undefined)).toBe('none');
  });

  it('sanitizes one difficulty record', () => {
    expect(
      sanitizeDifficultyRecord({
        best: 18,
        bestGrade: 'silver',
        runs: 4,
        totalScore: 41,
        totalFlaps: 63,
      }),
    ).toEqual({ best: 18, bestGrade: 'silver', runs: 4, totalScore: 41, totalFlaps: 63 });
    expect(
      sanitizeDifficultyRecord({
        best: '9',
        bestGrade: 'bogus',
        runs: -1,
        totalScore: 'x',
        totalFlaps: 2.8,
      }),
    ).toEqual({ best: 9, bestGrade: 'none', runs: 0, totalScore: 0, totalFlaps: 2 });
    expect(sanitizeDifficultyRecord(null)).toEqual(emptyRecord());
    expect(sanitizeDifficultyRecord('broken')).toEqual(emptyRecord());
    expect(sanitizeDifficultyRecord([1, 2, 3])).toEqual(emptyRecord());
    expect(
      sanitizeDifficultyRecord({ best: MAX_STORED_SCORE * 3, runs: MAX_STORED_COUNT * 3 }),
    ).toMatchObject({ best: MAX_STORED_SCORE, runs: MAX_STORED_COUNT });
  });

  it('sanitizes a whole record book and fills missing difficulties', () => {
    expect(sanitizeRecordBook(null)).toEqual(emptyBook());
    expect(sanitizeRecordBook('broken')).toEqual(emptyBook());
    expect(sanitizeRecordBook([1, 2])).toEqual(emptyBook());
    expect(sanitizeRecordBook({})).toEqual(emptyBook());

    const partial = sanitizeRecordBook({
      standard: { best: 12, bestGrade: 'none', runs: 3, totalScore: 20, totalFlaps: 30 },
      relaxed: 'nope',
    });
    expect(partial.challenge).toEqual(emptyRecord());
    expect(partial.relaxed).toEqual(emptyRecord());
    // A missing medal is repaired from the best score (12 on standard = silver).
    expect(partial.standard).toEqual({
      best: 12,
      bestGrade: 'silver',
      runs: 3,
      totalScore: 20,
      totalFlaps: 30,
    });
    expect(partial).not.toBe(sanitizeRecordBook({}));
    expect(sanitizeRecordBook({}).relaxed).not.toBe(sanitizeRecordBook({}).relaxed);

    const keepsBetter = sanitizeRecordBook({
      standard: { best: 2, bestGrade: 'gold', runs: 9 },
    });
    expect(keepsBetter.standard.bestGrade).toBe('gold');

    const repairsAll = sanitizeRecordBook({
      relaxed: { best: 25 },
      standard: { best: 10 },
      challenge: { best: 15 },
    });
    expect(repairsAll.relaxed.bestGrade).toBe('gold');
    expect(repairsAll.standard.bestGrade).toBe('silver');
    expect(repairsAll.challenge.bestGrade).toBe('gold');
  });

  it('records a run without mutating the previous book', () => {
    const book = emptyBook();
    const frozen = JSON.parse(JSON.stringify(book)) as typeof book;
    const first = recordRun(book, 'standard', { score: 6, grade: 'bronze', flaps: 11 });
    expect(book).toEqual(frozen);
    expect(first.newRecord).toBe(true);
    expect(first.previousBest).toBe(0);
    expect(first.improvedGrade).toBe(true);
    expect(first.book).not.toBe(book);
    expect(first.book.standard).toEqual({
      best: 6,
      bestGrade: 'bronze',
      runs: 1,
      totalScore: 6,
      totalFlaps: 11,
    });
    expect(first.book.relaxed).toEqual(emptyRecord());

    const worse = recordRun(first.book, 'standard', { score: 3, grade: 'none', flaps: 5 });
    expect(worse.newRecord).toBe(false);
    expect(worse.improvedGrade).toBe(false);
    expect(worse.previousBest).toBe(6);
    expect(worse.book.standard).toEqual({
      best: 6,
      bestGrade: 'bronze',
      runs: 2,
      totalScore: 9,
      totalFlaps: 16,
    });

    const better = recordRun(worse.book, 'standard', { score: 21, grade: 'gold', flaps: 30 });
    expect(better.newRecord).toBe(true);
    expect(better.improvedGrade).toBe(true);
    expect(better.book.standard).toEqual({
      best: 21,
      bestGrade: 'gold',
      runs: 3,
      totalScore: 30,
      totalFlaps: 46,
    });

    // Difficulty books are isolated from each other.
    const other = recordRun(better.book, 'challenge', { score: 4, grade: 'bronze', flaps: 8 });
    expect(other.newRecord).toBe(true);
    expect(other.book.standard).toEqual(better.book.standard);
    expect(other.book.challenge).toEqual({
      best: 4,
      bestGrade: 'bronze',
      runs: 1,
      totalScore: 4,
      totalFlaps: 8,
    });
  });

  it('does not call a zero-point first run a new record', () => {
    const result = recordRun(emptyBook(), 'relaxed', { score: 0, grade: 'none', flaps: 2 });
    expect(result.newRecord).toBe(false);
    expect(result.improvedGrade).toBe(false);
    expect(result.book.relaxed).toEqual({
      best: 0,
      bestGrade: 'none',
      runs: 1,
      totalScore: 0,
      totalFlaps: 2,
    });
  });

  it('keeps a higher medal when the score improves within the same grade', () => {
    const book = emptyBook();
    book.standard = { best: 5, bestGrade: 'gold', runs: 1, totalScore: 5, totalFlaps: 3 };
    const result = recordRun(book, 'standard', { score: 8, grade: 'bronze', flaps: 6 });
    expect(result.newRecord).toBe(true);
    expect(result.improvedGrade).toBe(false);
    expect(result.book.standard.best).toBe(8);
    expect(result.book.standard.bestGrade).toBe('gold');
  });

  it('sanitizes corrupt run values and caps counters', () => {
    const book = emptyBook();
    book.relaxed = {
      best: 10,
      bestGrade: 'silver',
      runs: MAX_STORED_COUNT,
      totalScore: 9_999_999_999,
      totalFlaps: MAX_STORED_COUNT,
    };
    const result = recordRun(book, 'relaxed', {
      score: Number.NaN,
      grade: 'bogus' as RunGrade,
      flaps: -4,
    });
    expect(result.newRecord).toBe(false);
    expect(result.book.relaxed.best).toBe(10);
    expect(result.book.relaxed.bestGrade).toBe('silver');
    expect(result.book.relaxed.runs).toBe(MAX_STORED_COUNT);
    expect(result.book.relaxed.totalFlaps).toBe(MAX_STORED_COUNT);
  });

  it('keeps the record book consistent with a full deterministic game', () => {
    const engine = new WingsEngine({ difficulty: 'relaxed', rng: seeded(5) });
    engine.start();
    engine.flap();
    for (let index = 0; index < 600; index += 1) {
      holdInGap(engine);
      engine.update(0.05);
    }
    expect(engine.status).toBe('playing');
    expect(engine.score).toBeGreaterThanOrEqual(DIFFICULTIES.relaxed.medals.bronze);
    const summary = engine.summary();
    expect(summary.grade).toBe(rateRun(summary.score, 'relaxed'));
    const saved = recordRun(emptyBook(), 'relaxed', {
      score: summary.score,
      grade: summary.grade,
      flaps: summary.flaps,
    });
    expect(saved.newRecord).toBe(true);
    expect(saved.book.relaxed.best).toBe(summary.score);
    expect(saved.book.relaxed.runs).toBe(1);

    const roundTrip = sanitizeRecordBook(JSON.parse(JSON.stringify(saved.book)) as unknown);
    expect(roundTrip).toEqual(saved.book);
  });
});
