import { describe, expect, it } from 'vitest';
import {
  AIM_MAX_ANGLE,
  BAGS_PER_ROUND,
  BEST_KEY,
  BOARD_FAR_Y,
  BOARD_HALF_WIDTH,
  BOARD_NEAR_Y,
  CornholeEngine,
  DIFFICULTY_CONFIG,
  DIFFICULTY_IDS,
  HOLE_RADIUS,
  HOLE_X,
  HOLE_Y,
  MAX_COMBO_BONUS,
  MAX_TOTAL_SCORE,
  RESULT_HOLD_MS,
  SETTINGS_KEY,
  STATS_KEY,
  THROW_ORIGIN_X,
  THROW_ORIGIN_Y,
  applyRoundToBest,
  applyRoundToStats,
  classifyRest,
  comboBonusFor,
  defaultSettings,
  difficultyConfig,
  emptyBestScores,
  emptyStats,
  isDifficulty,
  isNewBest,
  maxTotalScore,
  pointsForOutcome,
  predictThrow,
  rollWind,
  sanitizeBestScores,
  sanitizeScore,
  sanitizeSettings,
  sanitizeStats,
  type CornholeEvent,
  type RoundSummary,
} from './engine';

/** Deterministic LCG so wind sequences are reproducible across runs. */
function seededRng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 0x1_0000_0000;
  };
}

function constantRng(value: number): () => number {
  return () => value;
}

/** Advances an engine until the current bag settles or the round ends. */
function advanceUntilSettled(engine: CornholeEngine): CornholeEvent[] {
  const events: CornholeEvent[] = [];
  for (let step = 0; step < 2000; step += 1) {
    events.push(...engine.advance(1 / 60));
    if (engine.status !== 'flying') break;
  }
  return events;
}

/** Advances an engine from 'result' until it reaches 'aiming' or 'finished'. */
function advanceThroughResult(engine: CornholeEngine): CornholeEvent[] {
  const events: CornholeEvent[] = [];
  for (let step = 0; step < 200 && engine.status === 'result'; step += 1) {
    events.push(...engine.advance(1 / 60));
  }
  return events;
}

/** Throws one bag and runs the full flight + result hold. */
function playBag(engine: CornholeEngine, aim: number, power: number): CornholeEvent[] {
  const events: CornholeEvent[] = [];
  if (!engine.throwBag({ aim, power })) return events;
  events.push(...advanceUntilSettled(engine));
  events.push(...advanceThroughResult(engine));
  return events;
}

function playFullRound(
  engine: CornholeEngine,
  throws: readonly (readonly [number, number])[],
): CornholeEvent[] {
  engine.start();
  const events: CornholeEvent[] = [];
  for (const [aim, power] of throws) events.push(...playBag(engine, aim, power));
  return events;
}

const ALL_EASY_HOLES: readonly (readonly [number, number])[] = Array.from(
  { length: BAGS_PER_ROUND },
  () => [0, 0.65] as const,
);

describe('scoring classification', () => {
  it('classifies hole, board and miss at every boundary (inclusive edges, hole first)', () => {
    expect(classifyRest(HOLE_X, HOLE_Y)).toBe('hole');
    expect(classifyRest(HOLE_X + HOLE_RADIUS, HOLE_Y)).toBe('hole');
    expect(classifyRest(HOLE_X - HOLE_RADIUS, HOLE_Y)).toBe('hole');
    expect(classifyRest(HOLE_X, HOLE_Y + HOLE_RADIUS)).toBe('hole');
    expect(classifyRest(HOLE_X, HOLE_Y - HOLE_RADIUS)).toBe('hole');
    expect(classifyRest(HOLE_X + HOLE_RADIUS + 0.01, HOLE_Y)).toBe('board');
    expect(classifyRest(HOLE_X, HOLE_Y + HOLE_RADIUS + 0.01)).toBe('board');

    expect(classifyRest(-BOARD_HALF_WIDTH, BOARD_NEAR_Y)).toBe('board');
    expect(classifyRest(BOARD_HALF_WIDTH, BOARD_NEAR_Y)).toBe('board');
    expect(classifyRest(-BOARD_HALF_WIDTH, BOARD_FAR_Y)).toBe('board');
    expect(classifyRest(BOARD_HALF_WIDTH, BOARD_FAR_Y)).toBe('board');
    expect(classifyRest(-BOARD_HALF_WIDTH - 0.01, 700)).toBe('miss');
    expect(classifyRest(BOARD_HALF_WIDTH + 0.01, 700)).toBe('miss');
    expect(classifyRest(0, BOARD_NEAR_Y - 0.01)).toBe('miss');
    expect(classifyRest(0, BOARD_FAR_Y + 0.01)).toBe('miss');
    expect(classifyRest(0, 0)).toBe('miss');
  });

  it('honours the difficulty hole radius', () => {
    const point = { x: HOLE_X, y: HOLE_Y + 45 };
    expect(classifyRest(point.x, point.y, DIFFICULTY_CONFIG.easy.holeRadius)).toBe('hole');
    expect(classifyRest(point.x, point.y, DIFFICULTY_CONFIG.normal.holeRadius)).toBe('hole');
    expect(classifyRest(point.x, point.y, DIFFICULTY_CONFIG.hard.holeRadius)).toBe('board');

    const wide = { x: HOLE_X + 60, y: HOLE_Y };
    expect(classifyRest(wide.x, wide.y, 68)).toBe('hole');
    expect(classifyRest(wide.x, wide.y, 54)).toBe('board');
    expect(classifyRest(wide.x, wide.y, 42)).toBe('board');
  });

  it('treats non-finite coordinates as a miss and falls back for bad radii', () => {
    expect(classifyRest(Number.NaN, HOLE_Y)).toBe('miss');
    expect(classifyRest(HOLE_X, Number.POSITIVE_INFINITY)).toBe('miss');
    expect(classifyRest(Number.NaN, Number.NaN, 68)).toBe('miss');
    expect(classifyRest(HOLE_X, HOLE_Y, Number.NaN)).toBe('hole');
    expect(classifyRest(HOLE_X, HOLE_Y, -5)).toBe('hole');
  });

  it('maps outcomes to base points', () => {
    expect(pointsForOutcome('hole')).toBe(3);
    expect(pointsForOutcome('board')).toBe(1);
    expect(pointsForOutcome('miss')).toBe(0);
  });

  it('orders difficulty configs from forgiving to precise', () => {
    expect(DIFFICULTY_IDS).toEqual(['easy', 'normal', 'hard']);
    const { easy, normal, hard } = DIFFICULTY_CONFIG;
    expect(easy.holeRadius).toBeGreaterThan(normal.holeRadius);
    expect(normal.holeRadius).toBeGreaterThan(hard.holeRadius);
    expect(easy.maxWind).toBe(0);
    expect(normal.maxWind).toBeGreaterThan(0);
    expect(hard.maxWind).toBeGreaterThan(normal.maxWind);
    expect(easy.guide).toBe(true);
    expect(normal.guide).toBe(false);
    expect(hard.guide).toBe(false);
    expect(isDifficulty('easy')).toBe(true);
    expect(isDifficulty('hard')).toBe(true);
    expect(isDifficulty('insane')).toBe(false);
    expect(isDifficulty(null)).toBe(false);
    expect(difficultyConfig('unknown' as never).id).toBe('normal');
  });
});

describe('combo & maximum score', () => {
  it('awards escalating combo bonuses capped at +3', () => {
    expect(comboBonusFor(0)).toBe(0);
    expect(comboBonusFor(1)).toBe(0);
    expect(comboBonusFor(2)).toBe(1);
    expect(comboBonusFor(3)).toBe(2);
    expect(comboBonusFor(4)).toBe(3);
    expect(comboBonusFor(5)).toBe(3);
    expect(comboBonusFor(20)).toBe(MAX_COMBO_BONUS);
    expect(comboBonusFor(Number.NaN)).toBe(0);
    expect(comboBonusFor(-3)).toBe(0);
  });

  it('computes the theoretical maximum for any number of bags', () => {
    expect(maxTotalScore(0)).toBe(0);
    expect(maxTotalScore(1)).toBe(3);
    expect(maxTotalScore(2)).toBe(7);
    expect(maxTotalScore(3)).toBe(12);
    expect(maxTotalScore(4)).toBe(18);
    expect(maxTotalScore(BAGS_PER_ROUND)).toBe(3 + 4 + 5 + 5 * 6);
    expect(MAX_TOTAL_SCORE).toBe(42);
    expect(maxTotalScore(Number.NaN)).toBe(MAX_TOTAL_SCORE);
  });
});

describe('throw prediction (pure physics)', () => {
  it('starts at the throw origin and lands straight throws in the hole at default power', () => {
    const prediction = predictThrow(
      { aim: 0, power: 0.65 },
      { difficulty: 'normal', wind: 0, sampleEvery: 1 },
    );
    expect(prediction.outcome).toBe('hole');
    expect(prediction.inHole).toBe(true);
    expect(prediction.basePoints).toBe(3);
    expect(prediction.rest).toEqual({ x: HOLE_X, y: HOLE_Y });
    expect(prediction.landing.x).toBeCloseTo(0, 6);
    expect(prediction.landing.y).toBeGreaterThan(BOARD_NEAR_Y);
    expect(prediction.landing.y).toBeLessThan(HOLE_Y);
    expect(prediction.trajectory[0]).toEqual({ x: THROW_ORIGIN_X, y: THROW_ORIGIN_Y, z: 0 });
    expect(prediction.trajectory.length).toBeGreaterThan(20);
    expect(prediction.flightTime).toBeGreaterThan(0.6);
    expect(prediction.flightTime).toBeLessThan(1.5);
  });

  it('lands short with weak power and overshoots with full power', () => {
    const short = predictThrow({ aim: 0, power: 0 }, { difficulty: 'easy', wind: 0 });
    expect(short.outcome).toBe('miss');
    expect(short.rest.y).toBeLessThan(BOARD_NEAR_Y);

    const long = predictThrow({ aim: 0, power: 1 }, { difficulty: 'easy', wind: 0 });
    expect(long.outcome).toBe('miss');
    expect(long.rest.y).toBeGreaterThan(BOARD_FAR_Y);
    expect(long.landing.y).toBeGreaterThan(BOARD_FAR_Y);
  });

  it('rests on the board with a medium power throw', () => {
    const prediction = predictThrow({ aim: 0, power: 0.45 }, { difficulty: 'normal', wind: 0 });
    expect(prediction.outcome).toBe('board');
    expect(prediction.inHole).toBe(false);
    expect(prediction.basePoints).toBe(1);
    expect(prediction.landing.y).toBeGreaterThan(BOARD_NEAR_Y);
    expect(prediction.rest.y).toBeGreaterThan(prediction.landing.y);
    expect(prediction.rest.y).toBeLessThan(BOARD_FAR_Y);
  });

  it('bounces after the first ground contact before sliding to rest', () => {
    const prediction = predictThrow(
      { aim: 0, power: 0.45 },
      { difficulty: 'normal', wind: 0, sampleEvery: 1 },
    );
    const firstGround = prediction.trajectory.findIndex(
      (point, index) => index > 0 && point.z <= 0,
    );
    expect(firstGround).toBeGreaterThan(0);
    const rebound = prediction.trajectory
      .slice(firstGround + 1, firstGround + 60)
      .some((point) => point.z > 0);
    expect(rebound).toBe(true);
  });

  it('mirrors lateral aim and keeps it finite at the extremes', () => {
    const left = predictThrow({ aim: -0.6, power: 0.65 }, { difficulty: 'normal', wind: 0 });
    const right = predictThrow({ aim: 0.6, power: 0.65 }, { difficulty: 'normal', wind: 0 });
    expect(left.rest.x).toBeLessThan(-20);
    expect(right.rest.x).toBeGreaterThan(20);
    expect(right.rest.x).toBeCloseTo(-left.rest.x, 6);
    expect(right.rest.y).toBeCloseTo(left.rest.y, 6);

    const clamped = predictThrow({ aim: 50, power: 0.65 }, { difficulty: 'normal', wind: 0 });
    const full = predictThrow({ aim: 1, power: 0.65 }, { difficulty: 'normal', wind: 0 });
    expect(clamped.rest).toEqual(full.rest);
    expect(Math.abs(full.rest.x)).toBeGreaterThan(40);
    expect(full.rest.x).toBeLessThanOrEqual(BOARD_HALF_WIDTH + 1);
  });

  it('uses a smaller hole on higher difficulties', () => {
    const params = { aim: 0, power: 0.75 };
    const easy = predictThrow(params, { difficulty: 'easy', wind: 0 });
    const normal = predictThrow(params, { difficulty: 'normal', wind: 0 });
    const hard = predictThrow(params, { difficulty: 'hard', wind: 0 });
    expect(easy.outcome).toBe('hole');
    expect(normal.outcome).toBe('hole');
    expect(hard.outcome).toBe('board');
    expect(hard.basePoints).toBe(1);
  });

  it('deflects laterally with wind, reproducibly and symmetrically', () => {
    const params = { aim: 0, power: 0.65 };
    const calm = predictThrow(params, { difficulty: 'hard', wind: 0 });
    const right = predictThrow(params, { difficulty: 'hard', wind: 0.85 });
    const left = predictThrow(params, { difficulty: 'hard', wind: -0.85 });
    const rightAgain = predictThrow(params, { difficulty: 'hard', wind: 0.85 });

    expect(rightAgain).toEqual(right);
    expect(right.landing.x).toBeGreaterThan(calm.landing.x + 40);
    expect(left.landing.x).toBeLessThan(calm.landing.x - 40);
    expect(right.rest.x).toBeCloseTo(-left.rest.x, 6);
    expect(right.landing.x).toBeCloseTo(-left.landing.x, 6);
    expect(right.landing.y).toBeCloseTo(calm.landing.y, 6);
    // A tailwind does not change longitudinal travel in this model.
    expect(calm.landing.y).toBeGreaterThan(0);
  });

  it('scales the wind drift with each difficulty maximum', () => {
    const params = { aim: 0, power: 0.65 };
    const normalCalm = predictThrow(params, { difficulty: 'normal', wind: 0 });
    const normalWind = predictThrow(params, {
      difficulty: 'normal',
      wind: DIFFICULTY_CONFIG.normal.maxWind,
    });
    const hardCalm = predictThrow(params, { difficulty: 'hard', wind: 0 });
    const hardWind = predictThrow(params, {
      difficulty: 'hard',
      wind: DIFFICULTY_CONFIG.hard.maxWind,
    });
    const normalDrift = Math.abs(normalWind.landing.x - normalCalm.landing.x);
    const hardDrift = Math.abs(hardWind.landing.x - hardCalm.landing.x);
    expect(normalDrift).toBeGreaterThan(35);
    expect(normalDrift).toBeLessThan(normalCalm.landing.y * 0.12);
    expect(hardDrift).toBeGreaterThan(normalDrift * 1.8);
    expect(normalWind.outcome).toBe('board');
    // Same seed & wind value always yields the same landing point (reproducible).
    const replay = predictThrow(params, {
      difficulty: 'normal',
      wind: DIFFICULTY_CONFIG.normal.maxWind,
    });
    expect(replay).toEqual(normalWind);
  });

  it('clamps wind, power and aim input and tolerates missing options', () => {
    const zero = predictThrow({ aim: 0, power: 0.65 });
    expect(zero).toEqual(predictThrow({ aim: 0, power: 0.65 }, { wind: 0 }));
    expect(predictThrow({ aim: 0, power: 0.65 }, { wind: 99 })).toEqual(
      predictThrow({ aim: 0, power: 0.65 }, { wind: 1 }),
    );
    const dirty = predictThrow({ aim: Number.NaN, power: Number.POSITIVE_INFINITY }, { wind: 0 });
    expect(Number.isFinite(dirty.rest.x)).toBe(true);
    expect(Number.isFinite(dirty.rest.y)).toBe(true);
    // Non-finite values fall back to zero (straight, zero power) → lands short.
    expect(dirty.rest.x).toBe(0);
    expect(dirty.landing.y).toBeLessThan(BOARD_NEAR_Y);
  });
});

describe('wind rolling', () => {
  it('consumes exactly one rng sample per roll and maps it to [-max, +max]', () => {
    const samples = [0, 0.5, 1, 0.25, 0.75];
    let calls = 0;
    const rng = () => {
      const value = samples[calls] ?? 0.5;
      calls += 1;
      return value;
    };
    expect(rollWind(rng, 'normal')).toBeCloseTo(-0.38, 5);
    expect(rollWind(rng, 'normal')).toBe(0);
    expect(rollWind(rng, 'normal')).toBeCloseTo(0.38, 5);
    expect(calls).toBe(3);

    expect(rollWind(rng, 'hard')).toBeCloseTo(-0.425, 5);
    expect(rollWind(rng, 'easy')).toBe(0);
    expect(calls).toBe(5);
  });

  it('clamps out-of-range rng samples and survives a throwing rng', () => {
    expect(rollWind(constantRng(-3), 'hard')).toBe(-0.85);
    expect(rollWind(constantRng(4), 'hard')).toBe(0.85);
    expect(rollWind(constantRng(Number.NaN), 'normal')).toBe(0);
    expect(
      rollWind(() => {
        throw new Error('boom');
      }, 'normal'),
    ).toBe(0);
  });
});

describe('engine state machine', () => {
  it('stays idle until started and rejects throws before the round begins', () => {
    const engine = new CornholeEngine({ difficulty: 'normal', rng: constantRng(0.5) });
    expect(engine.status).toBe('idle');
    expect(engine.throwBag({ aim: 0, power: 0.65 })).toBe(false);
    expect(engine.advance(1)).toEqual([]);
    expect(engine.remainingBags).toBe(BAGS_PER_ROUND);
    expect(engine.total).toBe(0);
    expect(engine.wind).toBe(0);
  });

  it('runs idle → aiming → flying → result → aiming and rolls wind per bag', () => {
    const engine = new CornholeEngine({
      difficulty: 'normal',
      rng: seededRng(2024),
    });
    const expectedFirstWind = rollWind(seededRng(2024), 'normal');
    engine.start();
    expect(engine.status).toBe('aiming');
    expect(engine.wind).toBe(expectedFirstWind);
    expect(engine.canThrow).toBe(true);
    expect(engine.remainingBags).toBe(BAGS_PER_ROUND);

    expect(engine.throwBag({ aim: 0, power: 0.65 })).toBe(true);
    expect(engine.status).toBe('flying');
    expect(engine.bagsThrown).toBe(1);
    expect(engine.activeBag?.phase).toBe('flight');
    expect(engine.throwBag({ aim: 0, power: 0.65 })).toBe(false);

    const flightEvents = advanceUntilSettled(engine);
    expect(engine.status).toBe('result');
    expect(engine.activeBag).toBeNull();
    expect(engine.bags).toHaveLength(1);
    expect(engine.bagsThrown).toBe(1);
    expect(engine.remainingBags).toBe(BAGS_PER_ROUND - 1);
    expect(flightEvents.some((event) => event.type === 'impact')).toBe(true);
    const rest = flightEvents.find((event) => event.type === 'rest');
    expect(rest).toBeDefined();
    expect(engine.lastResult).not.toBeNull();
    expect(engine.resultTimerMs).toBeGreaterThan(0);
    expect(engine.resultTimerMs).toBeLessThanOrEqual(RESULT_HOLD_MS);

    // Still in result: no new bag can be thrown yet.
    expect(engine.throwBag({ aim: 0, power: 0.65 })).toBe(false);
    const resultEvents = advanceThroughResult(engine);
    expect(engine.status).toBe('aiming');
    const ready = resultEvents.find((event) => event.type === 'ready');
    expect(ready).toBeDefined();
    if (ready && ready.type === 'ready') {
      expect(ready.bagsThrown).toBe(1);
      expect(ready.wind).toBe(engine.wind);
    }
  });

  it('holds the result phase for the configured time before moving on', () => {
    const engine = new CornholeEngine({ difficulty: 'easy', rng: constantRng(0.5) });
    engine.start();
    engine.throwBag({ aim: 0, power: 0.65 });
    advanceUntilSettled(engine);
    expect(engine.status).toBe('result');
    engine.advance(0.2);
    engine.advance(0.2);
    engine.advance(0.2);
    expect(engine.status).toBe('result');
    engine.advance(0.06);
    expect(engine.status).toBe('aiming');
    expect(engine.bagsThrown).toBe(1);
  });

  it('clamps untrusted throw parameters', () => {
    const engine = new CornholeEngine({ difficulty: 'easy', rng: constantRng(0.5) });
    engine.start();
    expect(engine.throwBag({ aim: 9, power: 5 })).toBe(true);
    const bag = engine.activeBag;
    expect(bag).not.toBeNull();
    expect(bag?.x).toBe(THROW_ORIGIN_X);
    expect(bag?.y).toBe(THROW_ORIGIN_Y);
    expect(bag?.vx).toBeCloseTo(Math.sin(AIM_MAX_ANGLE) * 1150, 6);
    expect(bag?.vz).toBe(660);

    engine.reset();
    engine.start();
    expect(engine.throwBag({ aim: Number.NaN, power: Number.NEGATIVE_INFINITY })).toBe(true);
    expect(engine.activeBag?.vx).toBe(0);
    expect(engine.activeBag?.vz).toBe(380);
  });

  it('ignores non-positive or non-finite time steps and caps huge frames', () => {
    const engine = new CornholeEngine({ difficulty: 'easy', rng: constantRng(0.5) });
    engine.start();
    engine.throwBag({ aim: 0, power: 0.65 });
    expect(engine.advance(0)).toEqual([]);
    expect(engine.advance(-1)).toEqual([]);
    expect(engine.advance(Number.NaN)).toEqual([]);
    expect(engine.activeBag?.y).toBe(THROW_ORIGIN_Y);
    engine.advance(50);
    // A single advance is clamped to MAX_ADVANCE_SECONDS, so the bag is still airborne.
    expect(engine.status).toBe('flying');
  });

  it('resets cleanly on start and on setDifficulty', () => {
    const engine = new CornholeEngine({ difficulty: 'normal', rng: constantRng(0.5) });
    playFullRound(engine, ALL_EASY_HOLES);
    expect(engine.status).toBe('finished');
    engine.setDifficulty('hard');
    expect(engine.status).toBe('idle');
    expect(engine.total).toBe(0);
    expect(engine.bags).toHaveLength(0);
    expect(engine.bagsThrown).toBe(0);
    expect(engine.wind).toBe(0);
    expect(engine.config.holeRadius).toBe(DIFFICULTY_CONFIG.hard.holeRadius);

    engine.setDifficulty('nonsense' as never);
    expect(engine.difficulty).toBe('normal');
    engine.start();
    playBag(engine, 0, 0.65);
    expect(engine.bagsThrown).toBe(1);
    engine.start();
    expect(engine.bagsThrown).toBe(0);
    expect(engine.total).toBe(0);
    expect(engine.combo).toBe(0);
    expect(engine.status).toBe('aiming');
  });
});

describe('scoring, combos and results', () => {
  it('scores hole 3 / board 1 / miss 0 with a full round of holes', () => {
    const engine = new CornholeEngine({ difficulty: 'easy', rng: constantRng(0.5) });
    const events = playFullRound(engine, ALL_EASY_HOLES);
    const rests = events.filter((event) => event.type === 'rest');
    expect(rests).toHaveLength(BAGS_PER_ROUND);
    const expectedPoints = [3, 4, 5, 6, 6, 6, 6, 6];
    rests.forEach((event, index) => {
      if (event.type !== 'rest') return;
      expect(event.outcome).toBe('hole');
      expect(event.base).toBe(3);
      expect(event.combo).toBe(index + 1);
      expect(event.comboBonus).toBe(expectedPoints[index]! - 3);
      expect(event.points).toBe(expectedPoints[index]);
    });
    expect(engine.status).toBe('finished');
    expect(engine.total).toBe(42);
    expect(engine.total).toBe(MAX_TOTAL_SCORE);
    expect(engine.holeCount).toBe(8);
    expect(engine.boardCount).toBe(0);
    expect(engine.missCount).toBe(0);
    expect(engine.combo).toBe(8);
    expect(engine.bestCombo).toBe(8);
    expect(engine.bags).toHaveLength(8);
    const finish = events.filter((event) => event.type === 'finish');
    expect(finish).toHaveLength(1);
    expect(events.filter((event) => event.type === 'ready')).toHaveLength(BAGS_PER_ROUND - 1);
    if (finish[0]?.type === 'finish') {
      expect(finish[0].summary).toEqual({
        total: 42,
        throws: 8,
        holeCount: 8,
        boardCount: 0,
        missCount: 0,
        bestCombo: 8,
      });
    }
    expect(engine.throwBag({ aim: 0, power: 0.65 })).toBe(false);
    expect(engine.summary()).toEqual({
      total: 42,
      throws: 8,
      holeCount: 8,
      boardCount: 0,
      missCount: 0,
      bestCombo: 8,
    });
  });

  it('accumulates combos across holes and boards and resets them on a miss', () => {
    const engine = new CornholeEngine({ difficulty: 'easy', rng: constantRng(0.5) });
    const throws: readonly (readonly [number, number])[] = [
      [0, 0.65], // hole → 3 (combo 1)
      [0, 0.65], // hole → 3 + 1 = 4 (combo 2), total 7
      [0, 0.45], // board → 1 + 2 = 3 (combo 3), total 10
      [0, 0.02], // miss → 0 (combo reset)
      [0, 0.45], // board → 1 (combo 1), total 11
      [0, 0.65], // hole → 3 + 1 = 4 (combo 2), total 15
      [0, 0.02], // miss → 0
      [0, 0.65], // hole → 3 (combo 1), total 18
    ];
    engine.start();
    const results = throws.map(([aim, power]) => {
      playBag(engine, aim, power);
      const result = engine.lastResult;
      expect(result).not.toBeNull();
      return result!;
    });
    expect(results.map((result) => result.outcome)).toEqual([
      'hole',
      'hole',
      'board',
      'miss',
      'board',
      'hole',
      'miss',
      'hole',
    ]);
    expect(results.map((result) => result.combo)).toEqual([1, 2, 3, 0, 1, 2, 0, 1]);
    expect(results.map((result) => result.comboBonus)).toEqual([0, 1, 2, 0, 0, 1, 0, 0]);
    expect(results.map((result) => result.points)).toEqual([3, 4, 3, 0, 1, 4, 0, 3]);
    expect(results.map((result) => result.total)).toEqual([3, 7, 10, 10, 11, 15, 15, 18]);
    expect(engine.total).toBe(18);
    expect(engine.combo).toBe(1);
    expect(engine.bestCombo).toBe(3);
    expect(engine.holeCount).toBe(4);
    expect(engine.boardCount).toBe(2);
    expect(engine.missCount).toBe(2);
    expect(engine.status).toBe('finished');
  });

  it('caps the combo bonus at +3 for long streaks', () => {
    const engine = new CornholeEngine({ difficulty: 'easy', rng: constantRng(0.5) });
    engine.start();
    const bonuses: number[] = [];
    for (let index = 0; index < 6; index += 1) {
      playBag(engine, 0, 0.65);
      bonuses.push(engine.lastResult?.comboBonus ?? -1);
    }
    expect(bonuses).toEqual([0, 1, 2, 3, 3, 3]);
  });

  it('finishes with zero points when every bag misses (and never records a zero best)', () => {
    const engine = new CornholeEngine({ difficulty: 'normal', rng: constantRng(0.5) });
    const throws: readonly (readonly [number, number])[] = Array.from(
      { length: BAGS_PER_ROUND },
      () => [0, 0.02] as const,
    );
    const events = playFullRound(engine, throws);
    expect(engine.status).toBe('finished');
    expect(engine.total).toBe(0);
    expect(engine.missCount).toBe(8);
    expect(engine.bestCombo).toBe(0);
    expect(events.filter((event) => event.type === 'finish')).toHaveLength(1);
    expect(isNewBest(0, 0)).toBe(false);
  });

  it('is deterministic for the same seed, throw sequence and time steps', () => {
    const run = (): { summary: RoundSummary; rests: number[][] } => {
      const engine = new CornholeEngine({ difficulty: 'hard', rng: seededRng(777) });
      engine.start();
      const rests: number[][] = [];
      const throws: readonly (readonly [number, number])[] = [
        [0.1, 0.62],
        [-0.3, 0.7],
        [0.2, 0.5],
        [0, 0.78],
      ];
      for (const [aim, power] of throws) {
        engine.throwBag({ aim, power });
        for (let step = 0; step < 400 && engine.status === 'flying'; step += 1) {
          // Vary frame sizes to prove the fixed-step accumulator is frame-rate independent.
          for (const event of engine.advance(step % 2 === 0 ? 1 / 60 : 1 / 75)) {
            if (event.type === 'rest') rests.push([event.id, event.x, event.y, event.points]);
          }
        }
        for (let step = 0; step < 200 && engine.status === 'result'; step += 1) {
          engine.advance(1 / 60);
        }
      }
      return { summary: engine.summary(), rests };
    };
    const first = run();
    const second = run();
    expect(second).toEqual(first);
    expect(first.summary.throws).toBe(4);
  });

  it('matches the pure prediction for the actual wind of the throw', () => {
    for (const sample of [0.5, 0, 1, 0.27]) {
      const engine = new CornholeEngine({ difficulty: 'normal', rng: constantRng(sample) });
      engine.start();
      const wind = engine.wind;
      expect(wind).toBeCloseTo((sample * 2 - 1) * 0.38, 3);
      const params = { aim: 0.2, power: 0.68 };
      const expected = predictThrow(params, { difficulty: 'normal', wind });
      engine.throwBag(params);
      advanceUntilSettled(engine);
      const result = engine.lastResult;
      expect(result).not.toBeNull();
      expect(result?.outcome).toBe(expected.outcome);
      expect(result?.inHole).toBe(expected.inHole);
      expect(result?.x).toBeCloseTo(expected.rest.x, 5);
      expect(result?.y).toBeCloseTo(expected.rest.y, 5);
    }
  });

  it('only awards the hole when the bag lands in the shrinking hole on hard', () => {
    const easy = new CornholeEngine({ difficulty: 'easy', rng: constantRng(0.5) });
    const hard = new CornholeEngine({ difficulty: 'hard', rng: constantRng(0.5) });
    easy.start();
    hard.start();
    easy.throwBag({ aim: 0, power: 0.75 });
    hard.throwBag({ aim: 0, power: 0.75 });
    advanceUntilSettled(easy);
    advanceUntilSettled(hard);
    expect(easy.lastResult?.outcome).toBe('hole');
    expect(easy.lastResult?.points).toBe(3);
    expect(hard.lastResult?.outcome).toBe('board');
    expect(hard.lastResult?.points).toBe(1);
    expect(hard.lastResult?.y).toBeGreaterThan(BOARD_NEAR_Y);
    expect(hard.lastResult?.y).toBeLessThan(BOARD_FAR_Y);
  });

  it('gives easy mode zero wind regardless of rng while hard reacts to it', () => {
    const easy = new CornholeEngine({ difficulty: 'easy', rng: constantRng(1) });
    const hard = new CornholeEngine({ difficulty: 'hard', rng: constantRng(1) });
    easy.start();
    hard.start();
    expect(easy.wind).toBe(0);
    expect(hard.wind).toBeCloseTo(0.85, 5);
    easy.throwBag({ aim: 0, power: 0.65 });
    hard.throwBag({ aim: 0, power: 0.65 });
    advanceUntilSettled(easy);
    advanceUntilSettled(hard);
    expect(easy.lastResult?.outcome).toBe('hole');
    expect(easy.lastResult?.x).toBe(HOLE_X);
    expect(hard.lastResult?.outcome).not.toBe('hole');
    expect(hard.lastResult?.x).toBeGreaterThan(60);
  });
});

describe('persistence sanitizers and records', () => {
  it('uses the documented storage keys', () => {
    expect(BEST_KEY).toBe('best');
    expect(STATS_KEY).toBe('stats');
    expect(SETTINGS_KEY).toBe('settings');
  });

  it('cleans individual scores', () => {
    expect(sanitizeScore(0)).toBe(0);
    expect(sanitizeScore(17)).toBe(17);
    expect(sanitizeScore(17.9)).toBe(17);
    expect(sanitizeScore(-4)).toBe(0);
    expect(sanitizeScore(999)).toBe(MAX_TOTAL_SCORE);
    expect(sanitizeScore(Number.NaN)).toBe(0);
    expect(sanitizeScore(Number.POSITIVE_INFINITY)).toBe(0);
    expect(sanitizeScore('12')).toBe(0);
    expect(sanitizeScore(null)).toBe(0);
    expect(sanitizeScore(undefined)).toBe(0);
    expect(sanitizeScore({})).toBe(0);
  });

  it('cleans the per-difficulty best table', () => {
    expect(sanitizeBestScores(null)).toEqual(emptyBestScores());
    expect(sanitizeBestScores('broken')).toEqual({ easy: 0, normal: 0, hard: 0 });
    expect(sanitizeBestScores([])).toEqual({ easy: 0, normal: 0, hard: 0 });
    expect(sanitizeBestScores({ easy: 12.8, normal: -3, hard: 999 })).toEqual({
      easy: 12,
      normal: 0,
      hard: MAX_TOTAL_SCORE,
    });
    expect(sanitizeBestScores({ easy: 'x', normal: 21 })).toEqual({
      easy: 0,
      normal: 21,
      hard: 0,
    });
    expect(sanitizeBestScores({ easy: 5, normal: 6, hard: 7, extra: 9 })).toEqual({
      easy: 5,
      normal: 6,
      hard: 7,
    });
  });

  it('updates the best table only for improvements and never records zero', () => {
    expect(isNewBest(0, 9)).toBe(true);
    expect(isNewBest(9, 10)).toBe(true);
    expect(isNewBest(10, 10)).toBe(false);
    expect(isNewBest(10, 9)).toBe(false);
    expect(isNewBest(0, 0)).toBe(false);
    expect(isNewBest('bad', 5)).toBe(true);

    expect(applyRoundToBest({ easy: 10, normal: 8, hard: 6 }, 'normal', 12)).toEqual({
      best: { easy: 10, normal: 12, hard: 6 },
      previousBest: 8,
      newRecord: true,
    });
    expect(applyRoundToBest({ easy: 10, normal: 8, hard: 6 }, 'normal', 8)).toEqual({
      best: { easy: 10, normal: 8, hard: 6 },
      previousBest: 8,
      newRecord: false,
    });
    expect(applyRoundToBest(null, 'hard', 5)).toEqual({
      best: { easy: 0, normal: 0, hard: 5 },
      previousBest: 0,
      newRecord: true,
    });
    expect(applyRoundToBest({ easy: 10 }, 'easy', 0)).toEqual({
      best: { easy: 10, normal: 0, hard: 0 },
      previousBest: 10,
      newRecord: false,
    });
    expect(applyRoundToBest('corrupt', 'easy', 99).best.easy).toBe(MAX_TOTAL_SCORE);
    const untouched = { easy: 10, normal: 8, hard: 6 };
    applyRoundToBest(untouched, 'normal', 99);
    expect(untouched).toEqual({ easy: 10, normal: 8, hard: 6 });
  });

  it('cleans play stats and merges round summaries', () => {
    const summary: RoundSummary = {
      total: 18,
      throws: 8,
      holeCount: 4,
      boardCount: 2,
      missCount: 2,
      bestCombo: 3,
    };
    expect(sanitizeStats(null)).toEqual(emptyStats());
    expect(sanitizeStats(42)).toEqual(emptyStats());
    expect(
      sanitizeStats({
        plays: 2.9,
        throws: -1,
        holes: 'many',
        boards: 5,
        misses: Number.NaN,
        bestCombo: 99,
        bestTotal: 500,
      }),
    ).toEqual({
      plays: 2,
      throws: 0,
      holes: 0,
      boards: 5,
      misses: 0,
      bestCombo: BAGS_PER_ROUND,
      bestTotal: MAX_TOTAL_SCORE,
    });

    const once = applyRoundToStats(null, summary);
    expect(once).toEqual({
      plays: 1,
      throws: 8,
      holes: 4,
      boards: 2,
      misses: 2,
      bestCombo: 3,
      bestTotal: 18,
    });
    const twice = applyRoundToStats(once, {
      total: 7,
      throws: 8,
      holeCount: 1,
      boardCount: 3,
      missCount: 4,
      bestCombo: 2,
    });
    expect(twice).toEqual({
      plays: 2,
      throws: 16,
      holes: 5,
      boards: 5,
      misses: 6,
      bestCombo: 3,
      bestTotal: 18,
    });
    expect(applyRoundToStats('corrupt', summary).plays).toBe(1);
  });

  it('cleans settings and defaults to normal difficulty', () => {
    expect(defaultSettings()).toEqual({ difficulty: 'normal' });
    expect(sanitizeSettings(null)).toEqual({ difficulty: 'normal' });
    expect(sanitizeSettings({ difficulty: 'hard' })).toEqual({ difficulty: 'hard' });
    expect(sanitizeSettings({ difficulty: 'extreme' })).toEqual({ difficulty: 'normal' });
    expect(sanitizeSettings({ difficulty: 3 })).toEqual({ difficulty: 'normal' });
  });
});
