import { describe, expect, it } from 'vitest';
import {
  BIRD_RADIUS,
  BIRD_X,
  BRONZE_SCORE,
  FIELD_WIDTH,
  FIRST_PIPE_X,
  FLAP_VELOCITY,
  GAP_BOTTOM_MARGIN,
  GAP_TOP_MARGIN,
  GOLD_SCORE,
  GROUND_Y,
  MAX_FALL_SPEED,
  MAX_FRAME_DT,
  MAX_GAP_SHIFT,
  MAX_STAGE,
  MIN_GAP,
  MIN_SPACING,
  PIPE_WIDTH,
  SILVER_SCORE,
  SkyGliderEngine,
  BASE_GAP,
  BASE_SPEED,
  BASE_SPACING,
  MAX_SPEED,
  birdAngle,
  birdHitsPipe,
  circleHitsRect,
  gapCenterBounds,
  gapForStage,
  isNewBest,
  nextGap,
  rateRun,
  sanitizeBest,
  spacingForStage,
  speedForStage,
  stageForScore,
  type PipeState,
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

function makePipe(overrides: Partial<PipeState> = {}): PipeState {
  return {
    id: 1,
    x: 300,
    gapY: 200,
    gapHeight: 180,
    scored: false,
    ...overrides,
  };
}

describe('SkyGliderEngine lifecycle', () => {
  it('starts idle with the bird hovering and no pillars', () => {
    const engine = new SkyGliderEngine({ rng: () => 0.5 });
    expect(engine.status).toBe('idle');
    expect(engine.score).toBe(0);
    expect(engine.stage).toBe(1);
    expect(engine.bird).toMatchObject({ x: BIRD_X, y: 316, vy: 0, radius: BIRD_RADIUS });
    expect(engine.pipes).toHaveLength(0);
    expect(engine.summary()).toMatchObject({ score: 0, stage: 1, flaps: 0, reason: null });
  });

  it('start spawns the first pillar beyond the right edge and begins playing', () => {
    const engine = new SkyGliderEngine({ rng: () => 0.5 });
    expect(engine.start()).toBe(true);
    expect(engine.status).toBe('playing');
    expect(engine.pipes).toHaveLength(1);
    expect(engine.pipes[0]!.x).toBe(FIRST_PIPE_X);
    expect(engine.pipes[0]!.scored).toBe(false);
    const bounds = gapCenterBounds(engine.pipes[0]!.gapHeight);
    const center = engine.pipes[0]!.gapY + engine.pipes[0]!.gapHeight / 2;
    expect(center).toBeGreaterThanOrEqual(bounds.min);
    expect(center).toBeLessThanOrEqual(bounds.max);
  });

  it('refuses to start while playing or paused', () => {
    const engine = new SkyGliderEngine({ rng: () => 0.5 });
    engine.start();
    expect(engine.start()).toBe(false);
    expect(engine.pause()).toBe(true);
    expect(engine.start()).toBe(false);
    expect(engine.pause()).toBe(false);
    expect(engine.resume()).toBe(true);
    expect(engine.resume()).toBe(false);
  });

  it('freezes every value while paused', () => {
    const engine = new SkyGliderEngine({ rng: () => 0.5 });
    engine.start();
    engine.update(0.02);
    engine.flap();
    engine.pause();
    const snapshot = JSON.parse(JSON.stringify(engine.state)) as unknown;
    const events = engine.update(0.05);
    expect(events).toHaveLength(0);
    expect(engine.state).toEqual(snapshot);
    engine.resume();
    expect(engine.status).toBe('playing');
    const before = engine.state.time;
    engine.update(0.05);
    expect(engine.state.time).toBeGreaterThan(before);
  });

  it('resets to idle and restart begins a clean run', () => {
    const engine = new SkyGliderEngine({ rng: () => 0.5 });
    engine.start();
    engine.state.score = 7;
    engine.flap();
    engine.reset();
    expect(engine.status).toBe('idle');
    expect(engine.score).toBe(0);
    expect(engine.pipes).toHaveLength(0);
    expect(engine.state.stats.flaps).toBe(0);

    expect(engine.restart()).toBe(true);
    expect(engine.status).toBe('playing');
    expect(engine.pipes).toHaveLength(1);
  });
});

describe('SkyGliderEngine flight physics', () => {
  it('flap only works while playing and applies an upward impulse', () => {
    const engine = new SkyGliderEngine({ rng: () => 0.5 });
    expect(engine.flap()).toBe(false);
    engine.start();
    expect(engine.flap()).toBe(true);
    expect(engine.bird.vy).toBe(FLAP_VELOCITY);
    expect(engine.state.stats.flaps).toBe(1);
    engine.pause();
    expect(engine.flap()).toBe(false);
  });

  it('gravity accelerates the bird and clamps at terminal velocity', () => {
    const engine = new SkyGliderEngine({ rng: () => 0.5 });
    engine.start();
    engine.state.pipes = [];
    engine.update(0.02);
    expect(engine.bird.vy).toBeGreaterThan(0);
    const first = engine.bird.vy;
    engine.update(0.02);
    expect(engine.bird.vy).toBeGreaterThan(first);

    // Keep the bird away from the ground while the velocity settles.
    for (let index = 0; index < 80; index += 1) {
      engine.state.bird.y = 300;
      engine.update(0.05);
      if (engine.status !== 'playing') break;
    }
    expect(engine.bird.vy).toBeLessThanOrEqual(MAX_FALL_SPEED);
    expect(engine.bird.vy).toBeCloseTo(MAX_FALL_SPEED, 0);
  });

  it('clamps a large frame delta so the run cannot jump ahead', () => {
    const engine = new SkyGliderEngine({ rng: () => 0.5 });
    engine.start();
    engine.update(5);
    expect(engine.state.time).toBeLessThanOrEqual(MAX_FRAME_DT + 1e-9);
    expect(engine.status).toBe('playing');
  });

  it('ends the run when the ground is reached', () => {
    const engine = new SkyGliderEngine({ rng: () => 0.5 });
    engine.start();
    let crashed = false;
    let gameOver = 0;
    for (let index = 0; index < 40 && engine.status === 'playing'; index += 1) {
      const events = engine.update(0.05);
      for (const event of events) {
        if (event.type === 'crash') crashed = event.reason === 'ground';
        if (event.type === 'game-over') gameOver += 1;
      }
    }
    expect(engine.status).toBe('finished');
    expect(crashed).toBe(true);
    expect(gameOver).toBe(1);
    expect(engine.bird.y + engine.bird.radius).toBeLessThanOrEqual(GROUND_Y);
    expect(engine.summary().reason).toBe('ground');
    expect(engine.update(0.05)).toHaveLength(0);
  });

  it('ends the run when the ceiling is reached', () => {
    const engine = new SkyGliderEngine({ rng: () => 0.5 });
    engine.start();
    let reason: string | null = null;
    for (let index = 0; index < 120 && engine.status === 'playing'; index += 1) {
      engine.flap();
      const events = engine.update(0.05);
      for (const event of events) {
        if (event.type === 'crash') reason = event.reason;
      }
    }
    expect(engine.status).toBe('finished');
    expect(reason).toBe('ceiling');
    expect(engine.summary().reason).toBe('ceiling');
  });

  it('ends the run when a pillar is touched', () => {
    const engine = new SkyGliderEngine({ rng: () => 0.5 });
    engine.start();
    const pipe = engine.pipes[0]!;
    pipe.x = BIRD_X - 20;
    engine.state.bird.y = pipe.gapY - 10;
    engine.state.bird.vy = 0;
    const events = engine.update(1 / 240);
    const crash = events.find((event) => event.type === 'crash');
    expect(engine.status).toBe('finished');
    expect(crash).toMatchObject({ type: 'crash', reason: 'pipe' });
    expect(engine.summary().reason).toBe('pipe');
  });
});

describe('SkyGliderEngine scoring and difficulty', () => {
  /** Puts the bird safely inside the gap of the next pillar that is about to pass. */
  function holdInGap(engine: SkyGliderEngine): void {
    const bird = engine.state.bird;
    let closest: PipeState | null = null;
    let closestDistance = Number.POSITIVE_INFINITY;
    for (const pipe of engine.state.pipes) {
      const distance = Math.abs(pipe.x + PIPE_WIDTH / 2 - bird.x);
      if (distance < closestDistance) {
        closest = pipe;
        closestDistance = distance;
      }
    }
    if (closest) {
      bird.y = closest.gapY + closest.gapHeight / 2;
      bird.vy = 0;
    }
  }

  it('scores a pillar exactly once when it passes the bird', () => {
    const engine = new SkyGliderEngine({ rng: () => 0.5 });
    engine.start();
    const pipe = engine.pipes[0]!;
    pipe.x = 30;
    engine.state.bird.y = pipe.gapY + pipe.gapHeight / 2;
    engine.state.bird.vy = 0;

    const events = engine.update(1 / 240);
    expect(engine.score).toBe(1);
    expect(pipe.scored).toBe(true);
    const scoreEvents = events.filter((event) => event.type === 'score');
    expect(scoreEvents).toHaveLength(1);
    expect(scoreEvents[0]).toMatchObject({ score: 1, stage: 1 });

    engine.update(1 / 240);
    expect(engine.score).toBe(1);
  });

  it('raises the stage every ten pillars and emits stage-up', () => {
    const engine = new SkyGliderEngine({ rng: () => 0.5 });
    engine.start();
    engine.state.score = 9;
    const pipe = engine.pipes[0]!;
    pipe.x = 30;
    engine.state.bird.y = pipe.gapY + pipe.gapHeight / 2;
    engine.state.bird.vy = 0;

    const events = engine.update(1 / 240);
    expect(engine.score).toBe(10);
    expect(engine.stage).toBe(2);
    expect(events.some((event) => event.type === 'score')).toBe(true);
    expect(events.some((event) => event.type === 'stage-up' && event.stage === 2)).toBe(true);
    expect(gapForStage(engine.stage)).toBeLessThan(BASE_GAP);
  });

  it('spawns pillars with reachable gaps that stay inside the field', () => {
    const engine = new SkyGliderEngine({ rng: seeded(7) });
    engine.start();
    const seen = new Set<number>();
    let maxOnScreen = 0;
    for (let frame = 0; frame < 400 && seen.size < 7; frame += 1) {
      holdInGap(engine);
      engine.update(0.05);
      const pipes = engine.pipes;
      maxOnScreen = Math.max(maxOnScreen, pipes.length);
      for (const pipe of pipes) seen.add(pipe.id);
      for (let index = 0; index < pipes.length; index += 1) {
        const pipe = pipes[index]!;
        const bounds = gapCenterBounds(pipe.gapHeight);
        const center = pipe.gapY + pipe.gapHeight / 2;
        expect(center).toBeGreaterThanOrEqual(bounds.min - 1e-9);
        expect(center).toBeLessThanOrEqual(bounds.max + 1e-9);
        expect(pipe.gapY).toBeGreaterThanOrEqual(GAP_TOP_MARGIN - 1e-9);
        expect(pipe.gapY + pipe.gapHeight).toBeLessThanOrEqual(GROUND_Y - GAP_BOTTOM_MARGIN + 1e-9);
        if (index === 0) continue;
        const previous = pipes[index - 1]!;
        const gapDelta = Math.abs(center - (previous.gapY + previous.gapHeight / 2));
        expect(gapDelta).toBeLessThanOrEqual(MAX_GAP_SHIFT + 1e-9);
        const spacing = pipe.x - previous.x;
        expect(spacing).toBeGreaterThanOrEqual(MIN_SPACING - 1e-9);
        // Sub-frame spawn timing can add up to one frame of scroll to the spacing.
        expect(spacing).toBeLessThanOrEqual(BASE_SPACING + MAX_FRAME_DT * MAX_SPEED + 1e-9);
      }
    }
    expect(seen.size).toBeGreaterThanOrEqual(6);
    expect(maxOnScreen).toBeGreaterThanOrEqual(2);
    // The bird was held inside gaps the whole time: no crash.
    expect(engine.status).toBe('playing');
  });

  it('is deterministic for the same injected RNG', () => {
    const runOnce = (): { gaps: number[]; score: number } => {
      const engine = new SkyGliderEngine({ rng: seeded(99) });
      engine.start();
      for (let index = 0; index < 240; index += 1) {
        holdInGap(engine);
        engine.update(0.05);
      }
      return {
        gaps: engine.pipes.map((pipe) => pipe.gapY),
        score: engine.score,
      };
    };
    expect(runOnce()).toEqual(runOnce());
  });

  it('removes pillars that have scrolled off the left edge', () => {
    const engine = new SkyGliderEngine({ rng: () => 0.5 });
    engine.start();
    engine.pipes[0]!.x = -PIPE_WIDTH - 120;
    engine.state.bird.y = 300;
    engine.state.bird.vy = 0;
    engine.update(1 / 240);
    expect(engine.pipes.some((pipe) => pipe.x < -PIPE_WIDTH)).toBe(false);
    expect(engine.pipes.every((pipe) => pipe.x >= FIRST_PIPE_X)).toBe(true);
  });

  it('produces a run summary with grade and flap count', () => {
    const engine = new SkyGliderEngine({ rng: () => 0.5 });
    engine.start();
    engine.state.score = 16;
    engine.state.stage = 2;
    engine.state.stats.flaps = 9;
    engine.state.crashReason = 'pipe';
    engine.state.status = 'finished';
    expect(engine.summary()).toEqual({
      score: 16,
      time: 0,
      stage: 2,
      flaps: 9,
      reason: 'pipe',
      grade: 'silver',
    });
  });
});

describe('Sky Glider pure helpers', () => {
  it('maps scores to difficulty stages with clamps', () => {
    expect(stageForScore(-5)).toBe(1);
    expect(stageForScore(Number.NaN)).toBe(1);
    expect(stageForScore(0)).toBe(1);
    expect(stageForScore(9)).toBe(1);
    expect(stageForScore(10)).toBe(2);
    expect(stageForScore(29)).toBe(3);
    expect(stageForScore(10_000)).toBe(MAX_STAGE);
  });

  it('makes the world faster and tighter as the stage rises', () => {
    expect(speedForStage(1)).toBe(BASE_SPEED);
    expect(gapForStage(1)).toBe(BASE_GAP);
    expect(spacingForStage(1)).toBe(BASE_SPACING);
    for (let stage = 2; stage <= MAX_STAGE; stage += 1) {
      expect(speedForStage(stage)).toBeGreaterThan(speedForStage(stage - 1));
      expect(gapForStage(stage)).toBeLessThan(gapForStage(stage - 1));
      expect(spacingForStage(stage)).toBeLessThan(spacingForStage(stage - 1));
    }
    expect(speedForStage(99)).toBe(MAX_SPEED);
    expect(gapForStage(99)).toBe(MIN_GAP);
    expect(spacingForStage(99)).toBe(MIN_SPACING);
  });

  it('keeps generated gaps inside playable bounds and close to the previous gap', () => {
    for (let stage = 1; stage <= MAX_STAGE; stage += 1) {
      const low = nextGap(stage, null, () => 0);
      const high = nextGap(stage, null, () => 1);
      const bounds = gapCenterBounds(gapForStage(stage));
      expect(low.gapY + low.gapHeight / 2).toBeCloseTo(bounds.min, 5);
      expect(high.gapY + high.gapHeight / 2).toBeCloseTo(bounds.max, 5);

      const previous = 360;
      for (const roll of [0, 0.25, 0.5, 0.75, 0.999999]) {
        const gap = nextGap(stage, previous, () => roll);
        const center = gap.gapY + gap.gapHeight / 2;
        expect(Math.abs(center - previous)).toBeLessThanOrEqual(MAX_GAP_SHIFT);
        expect(center).toBeGreaterThanOrEqual(bounds.min);
        expect(center).toBeLessThanOrEqual(bounds.max);
      }
    }
  });

  it('handles a broken RNG sample safely', () => {
    const gap = nextGap(1, null, () => Number.NaN);
    const bounds = gapCenterBounds(gap.gapHeight);
    const center = gap.gapY + gap.gapHeight / 2;
    expect(center).toBeCloseTo((bounds.min + bounds.max) / 2, 5);
  });

  it('detects circle-rectangle and bird-pillar contact', () => {
    expect(circleHitsRect(50, 50, 10, 40, 40, 20, 20)).toBe(true);
    expect(circleHitsRect(50, 10, 10, 40, 40, 20, 20)).toBe(false);
    expect(circleHitsRect(40, 40, 0.5, 40, 40, 20, 20)).toBe(true);
    expect(circleHitsRect(50, 50, 10, 0, 0, 0, 0)).toBe(false);

    const pipe = makePipe({ x: 100, gapY: 200, gapHeight: 180 });
    expect(birdHitsPipe({ x: 132, y: 290, vy: 0, radius: 15 }, pipe)).toBe(false);
    expect(birdHitsPipe({ x: 132, y: 190, vy: 0, radius: 15 }, pipe)).toBe(true);
    expect(birdHitsPipe({ x: 132, y: 470, vy: 0, radius: 15 }, pipe)).toBe(true);
    expect(birdHitsPipe({ x: 132, y: 300, vy: 0, radius: 15 }, pipe)).toBe(false);
  });

  it('tilts with vertical velocity between fixed bounds', () => {
    expect(birdAngle(0)).toBe(0);
    expect(birdAngle(FLAP_VELOCITY)).toBe(-0.5);
    expect(birdAngle(MAX_FALL_SPEED)).toBeGreaterThan(0.5);
    expect(birdAngle(MAX_FALL_SPEED)).toBeLessThanOrEqual(1);
    expect(birdAngle(Number.POSITIVE_INFINITY)).toBe(1);
  });

  it('sanitizes stored best scores', () => {
    expect(sanitizeBest(12.9)).toBe(12);
    expect(sanitizeBest(0)).toBe(0);
    expect(sanitizeBest(-3)).toBe(0);
    expect(sanitizeBest(Number.NaN)).toBe(0);
    expect(sanitizeBest(Number.POSITIVE_INFINITY)).toBe(0);
    expect(sanitizeBest('12')).toBe(0);
    expect(sanitizeBest(null)).toBe(0);
    expect(sanitizeBest(undefined)).toBe(0);
  });

  it('compares new records correctly', () => {
    expect(isNewBest(0, 0)).toBe(false);
    expect(isNewBest(1, 0)).toBe(true);
    expect(isNewBest(4, 5)).toBe(false);
    expect(isNewBest(5, 5)).toBe(false);
    expect(isNewBest(Number.NaN, 0)).toBe(false);
  });

  it('rates runs with feather medals', () => {
    expect(rateRun(0)).toBe('none');
    expect(rateRun(BRONZE_SCORE - 1)).toBe('none');
    expect(rateRun(BRONZE_SCORE)).toBe('bronze');
    expect(rateRun(SILVER_SCORE - 1)).toBe('bronze');
    expect(rateRun(SILVER_SCORE)).toBe('silver');
    expect(rateRun(GOLD_SCORE - 1)).toBe('silver');
    expect(rateRun(GOLD_SCORE)).toBe('gold');
    expect(rateRun(Number.NaN)).toBe('none');
  });

  it('keeps the field portrait and pillar width sane', () => {
    expect(FIELD_WIDTH).toBeLessThan(720);
    expect(PIPE_WIDTH).toBeLessThan(FIELD_WIDTH / 3);
    expect(GROUND_Y).toBeGreaterThan(400);
    expect(gapCenterBounds(BASE_GAP).min).toBeLessThan(gapCenterBounds(BASE_GAP).max);
  });
});
