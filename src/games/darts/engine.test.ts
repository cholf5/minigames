import { describe, expect, it } from 'vitest';
import {
  AIM_LIMIT,
  BOARD_NUMBERS,
  DARTS_PER_ROUND,
  DOUBLE_INNER_RADIUS,
  FLIGHT_MS,
  GOOD_RUN_SCORE,
  OUTER_BULL_RADIUS,
  SECTOR_ANGLE,
  TRIPLE_INNER_RADIUS,
  TRIPLE_OUTER_RADIUS,
  DartsEngine,
  classifyHit,
  rateRun,
  sectorAt,
  sectorIndexAt,
  type DartHit,
  type DartsOptions,
} from './engine';
import { recordRun, sanitizeBest, sanitizeStats } from './stats';

const DEG = Math.PI / 180;

/** Position at a given angle (clockwise from 12 o'clock) and radius. */
function pointAt(angleFromTop: number, radius: number): { x: number; y: number } {
  const angle = -Math.PI / 2 + angleFromTop * DEG;
  return { x: Math.cos(angle) * radius, y: Math.sin(angle) * radius };
}

/** Advances the engine in realistic frame-sized steps. */
function advance(engine: DartsEngine, ms: number, step = 50): void {
  let remaining = ms;
  while (remaining > 0) {
    const delta = Math.min(step, remaining);
    engine.update(delta);
    remaining -= delta;
  }
}

/** A deterministic engine: random = 0.5 gives every wobble phase the value π. */
function deterministicEngine(options: DartsOptions = {}): DartsEngine {
  return new DartsEngine({ random: () => 0.5, ...options });
}

describe('board geometry', () => {
  it('places 20 at the top and numbers the sectors clockwise', () => {
    expect(sectorIndexAt(0, -0.5)).toBe(0);
    expect(sectorAt(0, -0.5)).toBe(20);

    const one = pointAt(18, 0.5);
    expect(sectorIndexAt(one.x, one.y)).toBe(1);
    expect(sectorAt(one.x, one.y)).toBe(1);

    expect(sectorIndexAt(0.5, 0)).toBe(5);
    expect(sectorAt(0.5, 0)).toBe(6);
    expect(sectorIndexAt(0, 0.5)).toBe(10);
    expect(sectorAt(0, 0.5)).toBe(3);
    expect(sectorIndexAt(-0.5, 0)).toBe(15);
    expect(sectorAt(-0.5, 0)).toBe(11);
  });

  it('keeps the standard 20-number clock order', () => {
    expect([...BOARD_NUMBERS]).toEqual([
      20, 1, 18, 4, 13, 6, 10, 15, 2, 17, 3, 19, 7, 16, 8, 11, 14, 9, 12, 5,
    ]);
  });

  it('rounds each sector to the nearest 18° slice', () => {
    const inside = pointAt(9 - 0.25, 0.5);
    expect(sectorIndexAt(inside.x, inside.y)).toBe(0);
    const outside = pointAt(9 + 0.25, 0.5);
    expect(sectorIndexAt(outside.x, outside.y)).toBe(1);
    expect(SECTOR_ANGLE).toBeCloseTo((Math.PI * 2) / 20, 10);
    expect(DEG).toBeGreaterThan(0);
  });
});

describe('classifyHit', () => {
  it('scores the two bull rings', () => {
    expect(classifyHit(0, 0)).toMatchObject({ ring: 'inner-bull', score: 50, label: 'BULL' });
    expect(classifyHit(0, OUTER_BULL_RADIUS / 2)).toMatchObject({
      ring: 'outer-bull',
      score: 25,
      label: '25',
    });
  });

  it('scores single, triple and double bands', () => {
    expect(classifyHit(0, -0.3)).toMatchObject({
      ring: 'single',
      sector: 20,
      score: 20,
      label: '20',
    });
    expect(classifyHit(0, -0.6)).toMatchObject({
      ring: 'triple',
      sector: 20,
      score: 60,
      label: 'T20',
    });
    expect(classifyHit(0, -0.98)).toMatchObject({
      ring: 'double',
      sector: 20,
      score: 40,
      label: 'D20',
    });
    expect(classifyHit(0.6, 0)).toMatchObject({
      ring: 'triple',
      sector: 6,
      score: 18,
      label: 'T6',
    });
    expect(classifyHit(0, 0.98)).toMatchObject({
      ring: 'double',
      sector: 3,
      score: 6,
      label: 'D3',
    });
  });

  it('honours the ring boundaries', () => {
    expect(classifyHit(0, -(TRIPLE_INNER_RADIUS - 0.001)).ring).toBe('single');
    expect(classifyHit(0, -TRIPLE_INNER_RADIUS).ring).toBe('triple');
    expect(classifyHit(0, -TRIPLE_OUTER_RADIUS).ring).toBe('triple');
    expect(classifyHit(0, -(TRIPLE_OUTER_RADIUS + 0.001)).ring).toBe('single');
    expect(classifyHit(0, -(DOUBLE_INNER_RADIUS - 0.001)).ring).toBe('single');
    expect(classifyHit(0, -DOUBLE_INNER_RADIUS).ring).toBe('double');
    expect(classifyHit(0, -0.999).ring).toBe('double');
  });

  it('scores misses outside the double ring as zero', () => {
    expect(classifyHit(0, -1.01)).toMatchObject({ ring: 'miss', score: 0, label: 'MISS' });
    expect(classifyHit(1.4, 0).score).toBe(0);
    expect(classifyHit(Number.NaN, Number.NaN).score).toBe(50);
  });
});

describe('rateRun', () => {
  it('maps totals onto star ratings', () => {
    expect(rateRun(0)).toEqual({ label: '初出茅庐', stars: 1 });
    expect(rateRun(149).stars).toBe(1);
    expect(rateRun(150).stars).toBe(2);
    expect(rateRun(GOOD_RUN_SCORE).stars).toBe(3);
    expect(rateRun(450).stars).toBe(4);
    expect(rateRun(600).stars).toBe(5);
    expect(rateRun(900).label).toBe('神射手');
  });
});

describe('DartsEngine aiming', () => {
  it('clamps the aim centre inside the double ring', () => {
    const engine = deterministicEngine();
    engine.start();
    engine.setAim(3, 0);
    expect(Math.hypot(engine.aim.x, engine.aim.y)).toBeCloseTo(AIM_LIMIT, 10);
    engine.setAim(Number.NaN, 0);
    expect(engine.aim.x).toBeCloseTo(AIM_LIMIT, 10);
  });

  it('moves the aim with arrow input at a steady speed', () => {
    const engine = deterministicEngine();
    engine.start();
    engine.setAim(0, 0);
    engine.moveAim(1, 0, 1000);
    // `moveAim` clamps one call to a realistic frame budget (80 ms).
    expect(engine.aim.x).toBeCloseTo(0.072, 5);
    engine.moveAim(0, -1, 80);
    expect(engine.aim.y).toBeCloseTo(-0.072, 5);
  });

  it('steadies the reticle while the throw is charged', () => {
    const engine = deterministicEngine();
    engine.start();
    engine.setAim(0, -0.6);
    engine.elapsedMs = 1234;

    engine.chargeMs = 0;
    const loose = engine.getReticle();
    engine.chargeMs = 700;
    const steady = engine.getReticle();

    const looseOffset = Math.hypot(loose.x - engine.aim.x, loose.y - engine.aim.y);
    const steadyOffset = Math.hypot(steady.x - engine.aim.x, steady.y - engine.aim.y);
    expect(engine.steadiness).toBeCloseTo(1, 5);
    expect(looseOffset).toBeGreaterThan(0);
    expect(steadyOffset).toBeLessThan(looseOffset * 0.25);
  });

  it('wobbles further on harder difficulties', () => {
    const measure = (difficulty: 'easy' | 'hard'): number => {
      const engine = deterministicEngine({ difficulty });
      engine.start();
      engine.setAim(0, 0);
      engine.elapsedMs = 1234;
      const reticle = engine.getReticle();
      return Math.hypot(reticle.x, reticle.y);
    };
    expect(measure('hard')).toBeGreaterThan(measure('easy') * 1.6);
  });

  it('drains steadiness when the throw is held too long', () => {
    const engine = deterministicEngine();
    engine.start();
    engine.beginCharge();
    advance(engine, 1800);
    expect(engine.steadiness).toBeCloseTo(1, 5);
    advance(engine, 700);
    expect(engine.steadiness).toBeCloseTo(0.64, 2);
    advance(engine, 1400);
    expect(engine.steadiness).toBeCloseTo(0.28, 2);
  });
});

describe('DartsEngine throwing', () => {
  it('lands exactly on the reticle when the injected jitter is neutral', () => {
    const engine = deterministicEngine();
    engine.start();
    engine.setAim(0.2, -0.3);
    engine.beginCharge();
    advance(engine, 500);
    const reticle = engine.getReticle();
    const expected = classifyHit(reticle.x, reticle.y);
    const hit = engine.releaseThrow();
    expect(hit).toEqual(expected);
    expect(engine.flightMs).toBe(FLIGHT_MS);
    expect(engine.totalScore).toBe(expected.score);
  });

  it('ignores throws without a charge, during flight, and while paused', () => {
    const engine = deterministicEngine();
    engine.start();
    expect(engine.releaseThrow()).toBeNull();
    expect(engine.beginCharge()).toBe(true);
    expect(engine.releaseThrow()).not.toBeNull();
    expect(engine.beginCharge()).toBe(false);
    expect(engine.releaseThrow()).toBeNull();
    advance(engine, FLIGHT_MS);
    expect(engine.flightMs).toBe(0);
    expect(engine.beginCharge()).toBe(true);
    engine.pause();
    expect(engine.releaseThrow()).toBeNull();
    engine.resume();
    expect(engine.beginCharge()).toBe(true);
    expect(engine.releaseThrow()).not.toBeNull();
  });

  it('scores a bullseye, a triple, a double and a miss deterministically', () => {
    // With random = 0.5 every wobble phase is π, so at t = 0 the reticle sits exactly
    // 0.72 × sway above the aim centre.
    const swayY = 0.108 * 0.72;
    const cases: Array<{ aim: [number, number]; label: string; score: number }> = [
      { aim: [0, swayY], label: 'BULL', score: 50 },
      { aim: [0.6, swayY], label: 'T6', score: 18 },
      { aim: [0, -0.6 + swayY], label: 'T20', score: 60 },
      { aim: [0, -0.975 + swayY], label: 'D20', score: 40 },
      { aim: [0, -1.02 + swayY], label: 'MISS', score: 0 },
    ];
    for (const testCase of cases) {
      const engine = deterministicEngine();
      engine.start();
      engine.setAim(testCase.aim[0], testCase.aim[1]);
      engine.beginCharge();
      const hit = engine.releaseThrow();
      expect(hit?.label).toBe(testCase.label);
      expect(hit?.score).toBe(testCase.score);
    }
  });

  it('advances rounds only after the third dart lands', () => {
    const engine = deterministicEngine();
    engine.start();
    const throwDart = (): DartHit => {
      engine.beginCharge();
      const hit = engine.releaseThrow();
      expect(hit).not.toBeNull();
      return hit!;
    };

    throwDart();
    expect(engine.dartInRound).toBe(1);
    expect(engine.roundIndex).toBe(0);
    advance(engine, FLIGHT_MS);
    throwDart();
    advance(engine, FLIGHT_MS);
    throwDart();
    expect(engine.dartInRound).toBe(DARTS_PER_ROUND);
    // The round has not advanced yet: the last dart is still in flight.
    expect(engine.roundIndex).toBe(0);
    expect(engine.roundScores).toHaveLength(0);

    advance(engine, FLIGHT_MS);
    expect(engine.roundIndex).toBe(1);
    expect(engine.dartInRound).toBe(0);
    expect(engine.roundScores).toHaveLength(1);
    expect(engine.roundScores[0]).toBeGreaterThanOrEqual(0);
    // The finished round keeps its darts on the board, but the new round score is zero.
    expect(engine.currentRoundScore).toBe(0);
    expect(engine.roundNumber).toBe(2);
    expect(engine.dartsRemaining).toBe(DARTS_PER_ROUND);

    const events = engine.drainEvents();
    expect(events.filter((event) => event.type === 'throw')).toHaveLength(3);
    expect(events.filter((event) => event.type === 'land')).toHaveLength(3);
    expect(events[events.length - 1]?.type).toBe('round-complete');
  });

  it('finishes after the last round with a complete summary', () => {
    const engine = deterministicEngine({ rounds: 2, dartsPerRound: 2 });
    engine.start();
    const eventTypes: string[] = [];
    for (let dart = 0; dart < 4; dart += 1) {
      engine.beginCharge();
      engine.releaseThrow();
      advance(engine, FLIGHT_MS);
      for (const event of engine.drainEvents()) eventTypes.push(event.type);
      expect(engine.status).toBe(dart === 3 ? 'finished' : 'playing');
    }
    expect(engine.status).toBe('finished');
    expect(engine.roundScores).toHaveLength(2);
    expect(eventTypes.filter((type) => type === 'game-over')).toHaveLength(1);
    expect(eventTypes.filter((type) => type === 'round-complete')).toHaveLength(2);
    expect(eventTypes.filter((type) => type === 'land')).toHaveLength(4);

    const summary = engine.getSummary();
    expect(summary.totalScore).toBe(engine.totalScore);
    expect(summary.dartsThrown).toBe(4);
    expect(summary.roundScores).toEqual(engine.roundScores);
    expect(summary.bestDart).toBe(engine.bestHit?.score ?? 0);
    expect(summary.accuracy).toBeCloseTo(summary.hits / 4, 10);
  });

  it('clears the live round score when a new round starts, even while paused', () => {
    const engine = deterministicEngine({ rounds: 2, dartsPerRound: 1 });
    engine.start();
    engine.beginCharge();
    engine.releaseThrow();
    advance(engine, FLIGHT_MS);
    expect(engine.roundNumber).toBe(2);
    expect(engine.currentRoundScore).toBe(0);
    engine.pause();
    expect(engine.currentRoundScore).toBe(0);
  });

  it('freezes the clock while paused', () => {
    const engine = deterministicEngine();
    engine.start();
    engine.beginCharge();
    advance(engine, 200);
    const elapsed = engine.elapsedMs;
    engine.pause();
    advance(engine, 1000);
    expect(engine.elapsedMs).toBe(elapsed);
    expect(engine.chargeMs).toBe(0);
    expect(engine.getReticle()).toEqual(engine.aim);
    engine.resume();
    advance(engine, 100);
    expect(engine.elapsedMs).toBeCloseTo(elapsed + 100, 5);
    expect(engine.status).toBe('playing');
  });

  it('resets back to idle and clears the board', () => {
    const engine = deterministicEngine({ rounds: 1, dartsPerRound: 1 });
    engine.start();
    engine.beginCharge();
    engine.releaseThrow();
    advance(engine, FLIGHT_MS);
    expect(engine.status).toBe('finished');
    engine.reset();
    expect(engine.status).toBe('idle');
    expect(engine.totalScore).toBe(0);
    expect(engine.thrown).toHaveLength(0);
    expect(engine.roundThrows).toHaveLength(0);
    expect(engine.roundScores).toHaveLength(0);
    expect(engine.roundNumber).toBe(1);
    expect(engine.getSummary().accuracy).toBe(0);
  });

  it('clamps custom formats into supported bounds', () => {
    const engine = new DartsEngine({ rounds: 0, dartsPerRound: 99 });
    expect(engine.rounds).toBe(1);
    expect(engine.dartsPerRound).toBe(10);
    const bigger = new DartsEngine({ rounds: 99 });
    expect(bigger.rounds).toBe(20);
    expect(bigger.dartsPerRound).toBe(DARTS_PER_ROUND);
  });
});

describe('darts stats', () => {
  it('sanitises untrusted stats and best scores', () => {
    expect(sanitizeStats(null)).toEqual({ gamesPlayed: 0, bestDart: 0, bullseyes: 0 });
    expect(sanitizeStats({ gamesPlayed: -3, bestDart: 999, bullseyes: 'x' })).toEqual({
      gamesPlayed: 0,
      bestDart: 180,
      bullseyes: 0,
    });
    expect(sanitizeBest('nope')).toBe(0);
    expect(sanitizeBest(412.9)).toBe(412);
    expect(sanitizeBest(-8)).toBe(0);
    expect(sanitizeBest(Number.POSITIVE_INFINITY)).toBe(0);
  });

  it('adds a finished run to the career record', () => {
    const engine = deterministicEngine({ rounds: 1, dartsPerRound: 1 });
    engine.start();
    engine.setAim(0, 0.07776);
    engine.beginCharge();
    engine.releaseThrow();
    advance(engine, FLIGHT_MS);
    const summary = engine.getSummary();
    expect(summary.bullseyes).toBe(1);
    const stats = recordRun(sanitizeStats(null), summary);
    expect(stats.gamesPlayed).toBe(1);
    expect(stats.bestDart).toBe(summary.bestDart);
    expect(stats.bullseyes).toBe(summary.bullseyes);
    const again = recordRun(stats, { ...summary, bestDart: 0, bullseyes: 0 });
    expect(again.gamesPlayed).toBe(2);
    expect(again.bestDart).toBe(stats.bestDart);
  });
});
