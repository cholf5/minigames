import { describe, expect, it } from 'vitest';
import { mulberry32 } from '../../test/helpers';
import {
  DOUBLE_JUMP_SPEED,
  FAST_FALL_SPEED,
  GROUND_Y,
  JUMP_SPEED,
  GRAVITY,
  MAX_FRAME_DT,
  MIN_PATTERN_ACTION_GAP,
  PATTERN_KINDS,
  PLAYER_X,
  SLIDE_HEIGHT,
  SPEED_MAX,
  SPEED_START,
  STAND_HEIGHT,
  EndlessRunnerEngine,
  circleRectOverlap,
  generatePattern,
  patternWeights,
  pickPattern,
  playerBox,
  rectsOverlap,
  spawnGapDistance,
  spawnIntervalSeconds,
  speedForDistance,
  stageForDistance,
  type ObstacleKind,
  type RunnerEvent,
  type RunnerState,
} from './engine';

function advance(engine: EndlessRunnerEngine, seconds: number, step = 1 / 120): RunnerEvent[] {
  const events: RunnerEvent[] = [];
  let remaining = seconds;
  while (remaining > 1e-6) {
    const dt = Math.min(step, remaining);
    events.push(...engine.update(dt));
    remaining -= dt;
  }
  return events;
}

function addObstacle(
  state: RunnerState,
  kind: ObstacleKind,
  box: { x: number; y: number; w: number; h: number },
): void {
  state.obstacles.push({ id: 900, kind, ...box, age: 0 });
}

function crateBox(): { x: number; y: number; w: number; h: number } {
  return { x: PLAYER_X - 33, y: GROUND_Y - 62, w: 66, h: 62 };
}

function beamBox(): { x: number; y: number; w: number; h: number } {
  return { x: PLAYER_X - 84, y: GROUND_Y - 160, w: 168, h: 104 };
}

function peakJumpHeight(doubleJump: boolean): number {
  const engine = new EndlessRunnerEngine({ rng: mulberry32(7) });
  engine.start();
  engine.pressJump();
  let peak = 0;
  let doubled = false;
  for (let elapsed = 0; elapsed < 1.6; elapsed += 1 / 120) {
    const player = engine.state.player;
    peak = Math.max(peak, GROUND_Y - player.footY);
    if (doubleJump && !doubled && !player.onGround && player.vy >= -5) {
      doubled = true;
      engine.pressJump();
    }
    engine.update(1 / 120);
  }
  return peak;
}

describe('endless runner state machine', () => {
  it('starts idle and transitions through playing / paused / finished', () => {
    const engine = new EndlessRunnerEngine({ rng: mulberry32(1) });
    expect(engine.status).toBe('idle');
    expect(engine.score).toBe(0);
    expect(engine.start()).toBe(true);
    expect(engine.status).toBe('playing');
    expect(engine.start()).toBe(false);

    advance(engine, 0.2);
    const distance = engine.state.distance;
    expect(distance).toBeGreaterThan(0);

    expect(engine.pause()).toBe(true);
    expect(engine.status).toBe('paused');
    expect(engine.update(MAX_FRAME_DT)).toEqual([]);
    expect(engine.state.distance).toBe(distance);

    expect(engine.resume()).toBe(true);
    expect(engine.status).toBe('playing');
    advance(engine, 0.1);
    expect(engine.state.distance).toBeGreaterThan(distance);

    engine.restart();
    expect(engine.status).toBe('playing');
    expect(engine.state.distance).toBe(0);
    expect(engine.state.coinCount).toBe(0);
    expect(engine.state.player.onGround).toBe(true);
    expect(engine.state.obstacles).toHaveLength(0);
  });

  it('ignores inputs while not playing', () => {
    const engine = new EndlessRunnerEngine({ rng: mulberry32(2) });
    engine.pressJump();
    engine.pressSlide();
    expect(engine.state.player.vy).toBe(0);
    expect(engine.state.player.sliding).toBe(false);
    expect(engine.state.status).toBe('idle');
  });
});

describe('endless runner speed and stages', () => {
  it('scales speed with distance and caps at SPEED_MAX', () => {
    expect(speedForDistance(0)).toBe(SPEED_START);
    expect(speedForDistance(-100)).toBe(SPEED_START);
    expect(speedForDistance(1000)).toBeGreaterThan(SPEED_START);
    expect(speedForDistance(4000)).toBeGreaterThan(speedForDistance(1000));
    expect(speedForDistance(1_000_000)).toBe(SPEED_MAX);
  });

  it('derives stages from distance thresholds', () => {
    expect(stageForDistance(0)).toBe(1);
    expect(stageForDistance(1499)).toBe(1);
    expect(stageForDistance(1500)).toBe(2);
    expect(stageForDistance(3400)).toBe(3);
    expect(stageForDistance(5800)).toBe(4);
    expect(stageForDistance(8800)).toBe(5);
    expect(stageForDistance(12_500)).toBe(6);
    expect(stageForDistance(999_999)).toBe(6);
  });

  it('shrinks the time between patterns as the stage rises but never floods', () => {
    expect(spawnIntervalSeconds(1)).toBeGreaterThan(spawnIntervalSeconds(6));
    expect(spawnIntervalSeconds(6)).toBeGreaterThanOrEqual(0.95);
    const slow = spawnGapDistance(SPEED_START, 1, () => 0.5);
    const fast = spawnGapDistance(SPEED_MAX, 6, () => 0.5);
    expect(fast / SPEED_MAX).toBeLessThan(slow / SPEED_START);
    expect(slow).toBeGreaterThan(300);
    expect(fast).toBeGreaterThan(300);
  });

  it('unlocks harder patterns only in later stages', () => {
    const stage1 = patternWeights(1);
    expect(stage1.crate).toBeGreaterThan(0);
    expect(stage1.beam).toBe(0);
    expect(stage1.drone).toBe(0);
    expect(stage1.wall).toBe(0);
    const stage6 = patternWeights(6);
    for (const kind of PATTERN_KINDS) {
      const total = patternWeights(3)[kind];
      expect(total).toBeGreaterThanOrEqual(0);
    }
    expect(stage6['wall-beam']).toBeGreaterThan(0);
    expect(Object.values(stage6).reduce((sum, value) => sum + value, 0)).toBe(100);
    for (let stage = 1; stage <= 6; stage += 1) {
      const weights = patternWeights(stage);
      expect(Object.values(weights).reduce((sum, value) => sum + value, 0)).toBe(100);
    }
  });

  it('picks patterns deterministically from the injected RNG', () => {
    expect(pickPattern(1, () => 0)).toBe('crate');
    expect(pickPattern(6, () => 0.999999)).toBe('wall-beam');
    expect(pickPattern(3, mulberry32(5))).toBe(pickPattern(3, mulberry32(5)));
  });
});

describe('endless runner pattern generation', () => {
  it('builds every pattern with reachable coins and fair hazard spacing', () => {
    for (const kind of PATTERN_KINDS) {
      const spawn = generatePattern(kind, {
        stage: 6,
        speed: SPEED_MAX,
        rng: mulberry32(9),
      });
      expect(spawn.obstacles.length).toBeGreaterThan(0);
      expect(spawn.length).toBeGreaterThan(0);
      expect(spawn.coins.length).toBeGreaterThan(0);
      expect(spawn.obstacles[0]!.x).toBe(0);

      for (const coin of spawn.coins) {
        expect(coin.y).toBeLessThan(GROUND_Y);
        expect(coin.y).toBeGreaterThan(GROUND_Y - 320);
        expect(Number.isFinite(coin.x)).toBe(true);
      }

      const starts = spawn.obstacles.map((obstacle) => obstacle.x).sort((a, b) => a - b);
      for (let index = 1; index < starts.length; index += 1) {
        const gapSeconds = (starts[index]! - starts[index - 1]!) / SPEED_MAX;
        expect(gapSeconds).toBeGreaterThanOrEqual(MIN_PATTERN_ACTION_GAP - 1e-6);
      }
    }
  });

  it('places an arc of coins over low obstacles but low coins under overhead ones', () => {
    const crate = generatePattern('crate', { stage: 1, speed: SPEED_START, rng: () => 0.5 });
    const coinHeights = crate.coins.map((coin) => GROUND_Y - coin.y);
    expect(Math.max(...coinHeights)).toBeGreaterThan(110);

    const beam = generatePattern('beam', { stage: 2, speed: SPEED_START, rng: () => 0.5 });
    for (const coin of beam.coins) {
      expect(GROUND_Y - coin.y).toBeLessThanOrEqual(SLIDE_HEIGHT);
    }
  });

  it('spawns the first pattern only after the initial grace period', () => {
    const engine = new EndlessRunnerEngine({ rng: mulberry32(3) });
    engine.start();
    advance(engine, 1.5);
    expect(engine.state.obstacles).toHaveLength(0);
    advance(engine, 1);
    expect(engine.state.obstacles.length).toBeGreaterThan(0);
    expect(engine.status).toBe('playing');
    expect(engine.state.obstacles.every((obstacle) => obstacle.x > PLAYER_X + 200)).toBe(true);
  });
});

describe('endless runner movement', () => {
  it('gives a short slide a fixed duration and a held down key a sustained crouch', () => {
    const engine = new EndlessRunnerEngine({ rng: mulberry32(4) });
    engine.start();
    engine.pressSlide();
    engine.releaseSlide();
    advance(engine, 0.3);
    expect(engine.state.player.sliding).toBe(true);
    expect(engine.state.player.footY).toBe(GROUND_Y);
    advance(engine, 0.5);
    expect(engine.state.player.sliding).toBe(false);

    engine.pressSlide();
    advance(engine, 1.4);
    expect(engine.state.player.sliding).toBe(true);
    engine.releaseSlide();
    advance(engine, 0.8);
    expect(engine.state.player.sliding).toBe(false);
  });

  it('supports a single jump, one double jump and a reset on landing', () => {
    expect(peakJumpHeight(false)).toBeLessThan(182);
    expect(peakJumpHeight(true)).toBeGreaterThan(182);
    expect(peakJumpHeight(true)).toBeGreaterThan(peakJumpHeight(false));

    const engine = new EndlessRunnerEngine({ rng: mulberry32(5) });
    engine.start();
    engine.pressJump();
    advance(engine, 0.1);
    engine.pressJump();
    advance(engine, 0.05);
    expect(engine.state.player.jumpsUsed).toBe(2);
    engine.pressJump();
    advance(engine, 1.6);
    expect(engine.state.player.onGround).toBe(true);
    expect(engine.state.player.jumpsUsed).toBe(0);
    expect(engine.state.player.footY).toBe(GROUND_Y);
  });

  it('cuts jump height when the jump key is released early', () => {
    const full = new EndlessRunnerEngine({ rng: mulberry32(6) });
    full.start();
    full.pressJump();
    let fullPeak = 0;
    for (let index = 0; index < 70; index += 1) {
      fullPeak = Math.max(fullPeak, GROUND_Y - full.state.player.footY);
      full.update(1 / 120);
    }

    const short = new EndlessRunnerEngine({ rng: mulberry32(6) });
    short.start();
    short.pressJump();
    short.update(1 / 120);
    short.releaseJump();
    let shortPeak = 0;
    for (let index = 0; index < 70; index += 1) {
      shortPeak = Math.max(shortPeak, GROUND_Y - short.state.player.footY);
      short.update(1 / 120);
    }

    expect(shortPeak).toBeLessThan(fullPeak * 0.75);
  });

  it('fast-falls when down is pressed in the air and slides on landing', () => {
    const engine = new EndlessRunnerEngine({ rng: mulberry32(8) });
    engine.start();
    engine.pressJump();
    advance(engine, 0.12);
    engine.pressSlide();
    engine.update(1 / 120);
    expect(engine.state.player.vy).toBeGreaterThanOrEqual(FAST_FALL_SPEED - 1);
    for (let index = 0; index < 120; index += 1) {
      engine.update(1 / 120);
      if (engine.state.player.onGround) break;
    }
    expect(engine.state.player.onGround).toBe(true);
    expect(engine.state.player.sliding).toBe(true);
    engine.releaseSlide();
  });

  it('keeps the theoretical single jump below the tall wall', () => {
    const single = (JUMP_SPEED * JUMP_SPEED) / (2 * GRAVITY);
    const double = single + (DOUBLE_JUMP_SPEED * DOUBLE_JUMP_SPEED) / (2 * GRAVITY);
    expect(single).toBeLessThan(182);
    expect(double).toBeGreaterThan(182);
  });
});

describe('endless runner collisions and scoring', () => {
  it('ends the run on a crate contact', () => {
    const engine = new EndlessRunnerEngine({ rng: mulberry32(10) });
    engine.start();
    addObstacle(engine.state, 'crate', crateBox());
    const events = engine.update(1 / 120);
    expect(events.some((event) => event.type === 'hit')).toBe(true);
    expect(events.some((event) => event.type === 'game-over')).toBe(true);
    expect(engine.status).toBe('finished');
    const summary = engine.summary();
    expect(summary).toMatchObject({ coins: 0, stage: 1 });
    expect(summary.score).toBeGreaterThanOrEqual(0);
    expect(summary.time).toBeGreaterThan(0);
  });

  it('slides under overhead beams but not through low crates', () => {
    const engine = new EndlessRunnerEngine({ rng: mulberry32(11) });
    engine.start();
    const player = engine.state.player;
    player.sliding = true;
    player.slideTimer = 0.5;
    player.slideInvulnerable = 0;
    addObstacle(engine.state, 'beam', beamBox());
    engine.update(1 / 120);
    expect(engine.status).toBe('playing');

    addObstacle(engine.state, 'crate', crateBox());
    engine.update(1 / 120);
    expect(engine.status).toBe('finished');
  });

  it('uses a low box while sliding and a tall box while standing', () => {
    const engine = new EndlessRunnerEngine({ rng: mulberry32(12) });
    const player = engine.state.player;
    const standing = playerBox(player);
    expect(standing.y + standing.h).toBe(GROUND_Y);
    expect(standing.h).toBe(STAND_HEIGHT);
    player.sliding = true;
    const sliding = playerBox(player);
    expect(sliding.h).toBe(SLIDE_HEIGHT);
    expect(sliding.y).toBe(GROUND_Y - SLIDE_HEIGHT);
  });

  it('collects coins, scores them and reports the running total', () => {
    const engine = new EndlessRunnerEngine({ rng: mulberry32(13) });
    engine.start();
    engine.state.coins.push({ id: 700, x: PLAYER_X, y: GROUND_Y - 40, radius: 13, age: 0 });
    const events = engine.update(1 / 120);
    const coinEvent = events.find((event) => event.type === 'coin');
    expect(coinEvent).toBeDefined();
    expect(engine.state.coinCount).toBe(1);
    expect(engine.state.coins).toHaveLength(0);
    expect(engine.score).toBeGreaterThanOrEqual(10);
  });

  it('computes the score from metres plus coin points', () => {
    const engine = new EndlessRunnerEngine({ rng: mulberry32(14) });
    engine.start();
    engine.state.distance = 1234;
    engine.state.coinCount = 5;
    expect(engine.distanceMeters).toBe(123);
    expect(engine.score).toBe(123 + 50);
    expect(engine.score).toBe(engine.summary().score);
  });

  it('recognises rectangles and coin circles', () => {
    expect(rectsOverlap({ x: 0, y: 0, w: 10, h: 10 }, { x: 5, y: 5, w: 10, h: 10 })).toBe(true);
    expect(rectsOverlap({ x: 0, y: 0, w: 10, h: 10 }, { x: 20, y: 5, w: 10, h: 10 })).toBe(false);
    expect(circleRectOverlap(0, 0, 5, { x: -3, y: -3, w: 6, h: 6 })).toBe(true);
    expect(circleRectOverlap(20, 20, 5, { x: -3, y: -3, w: 6, h: 6 })).toBe(false);
  });
});

describe('endless runner progression and persistence helpers', () => {
  it('raises the stage while running and never drops it back down', () => {
    const engine = new EndlessRunnerEngine({ rng: mulberry32(15) });
    engine.start();
    engine.state.distance = 5799;
    const events = engine.update(1 / 120);
    expect(engine.state.stage).toBe(4);
    expect(events.some((event) => event.type === 'stage-up')).toBe(true);
  });
});
