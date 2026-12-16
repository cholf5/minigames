import { describe, expect, it } from 'vitest';
import {
  BasketballEngine,
  DEFAULT_ROUND_SECONDS,
  MAX_COMBO_BONUS,
  createCourt,
  predictTrajectory,
  scoreForMake,
  type BasketballEvent,
  type Court,
  type CourtSpot,
} from './engine';

const START = { x: 400, y: 480 };

/** A flat, minimal court with a 100px rim and the ball at (400, 480). */
function makeCourt(overrides: Partial<Court> = {}): Court {
  const base: Court = {
    width: 800,
    height: 600,
    floorY: 560,
    ballRadius: 12,
    gravity: 1000,
    minSpeed: 100,
    maxSpeed: 2000,
    threePointDistance: 200,
    unit: 1,
    hoop: {
      x: 500,
      y: 300,
      rimWidth: 100,
      edgeRadius: 4,
      boardX: 550,
      boardTop: 150,
      boardBottom: 320,
      boardThickness: 10,
      netLength: 60,
    },
    spots: [
      { index: 0, x: START.x, y: START.y, three: true },
      { index: 1, x: START.x, y: START.y, three: false },
      { index: 2, x: START.x, y: START.y, three: false },
    ],
  };
  return {
    ...base,
    ...overrides,
    spots: overrides.spots ?? base.spots,
    hoop: { ...base.hoop, ...(overrides.hoop ?? {}) },
  };
}

function deterministicEngine(overrides: Partial<Court> = {}, roundSeconds = 60): BasketballEngine {
  return new BasketballEngine(makeCourt(overrides), {
    random: () => 0.5,
    roundSeconds,
  });
}

/** Advances the engine in realistic frame steps and returns every event seen. */
function advance(engine: BasketballEngine, ms: number, step = 16): BasketballEvent[] {
  const events: BasketballEvent[] = [];
  let remaining = ms;
  while (remaining > 0) {
    const delta = Math.min(step, remaining);
    engine.update(delta);
    events.push(...engine.drainEvents());
    remaining -= delta;
  }
  return events;
}

function firstOf<T extends BasketballEvent['type']>(
  events: readonly BasketballEvent[],
  type: T,
): Extract<BasketballEvent, { type: T }> | null {
  for (const event of events) {
    if (event.type === type) return event as Extract<BasketballEvent, { type: T }>;
  }
  return null;
}

function countOf(events: readonly BasketballEvent[], type: BasketballEvent['type']): number {
  return events.filter((event) => event.type === type).length;
}

/** Crosses the rim downward at x=500 after 1.25s, without touching rim or board. */
const SWISH_VELOCITY = { x: 80, y: -769 };
/** Rises clear of the rim, banks off the board, then drops through the hoop. */
const BANK_VELOCITY = { x: 100, y: -864 };
/** Falls onto the front rim from above. */
const RIM_VELOCITY = { x: 50, y: -680 };
/** Weak shot that lands well before the hoop. */
const WEAK_VELOCITY = { x: 60, y: -300 };

function seededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

describe('court geometry', () => {
  it('places three spots, with only the deep spot behind the line', () => {
    const court = createCourt(1000, 660);
    expect(court.spots).toHaveLength(3);
    expect(court.spots.map((spot) => spot.index)).toEqual([0, 1, 2]);
    expect(court.spots.map((spot) => spot.three)).toEqual([false, false, true]);
    expect(court.spots[2]!.x).toBeLessThan(court.spots[1]!.x);
    expect(court.spots[1]!.x).toBeLessThan(court.spots[0]!.x);
    expect(new Set(court.spots.map((spot) => spot.y)).size).toBe(1);
    expect(court.threePointDistance).toBeGreaterThan(0);
  });

  it('builds a consistent side-view hoop and floor', () => {
    const court = createCourt(1000, 660);
    expect(court.hoop.x).toBeCloseTo(790, 5);
    expect(court.hoop.y).toBeCloseTo(237.6, 5);
    expect(court.floorY).toBeCloseTo(620.4, 5);
    expect(court.hoop.rimWidth).toBeGreaterThan(court.ballRadius * 2);
    expect(court.hoop.boardX).toBeCloseTo(court.hoop.x + court.hoop.rimWidth / 2, 5);
    expect(court.hoop.boardTop).toBeLessThan(court.hoop.y);
    expect(court.hoop.boardBottom).toBeGreaterThan(court.hoop.y);
    expect(court.hoop.netLength).toBeGreaterThan(0);
    expect(court.gravity).toBeGreaterThan(0);
    expect(court.minSpeed).toBeGreaterThan(0);
    expect(court.maxSpeed).toBeGreaterThan(court.minSpeed);
    expect(court.spots.every((spot) => spot.y > court.hoop.y && spot.y < court.floorY)).toBe(true);
    expect(court.spots.every((spot) => spot.x > court.ballRadius)).toBe(true);
  });

  it('scales the court for phones and desktops', () => {
    const phone = createCourt(320, 540);
    const desktop = createCourt(1280, 780);
    expect(phone.unit).toBeGreaterThanOrEqual(0.55);
    expect(desktop.unit).toBeGreaterThan(phone.unit);
    expect(desktop.hoop.rimWidth).toBeGreaterThan(phone.hoop.rimWidth);
    expect(phone.floorY).toBeLessThan(phone.height);
    expect(desktop.width).toBe(1280);
  });

  it('keeps the ball and hoop inside extreme canvas sizes', () => {
    const tiny = createCourt(1, 1);
    const wide = createCourt(4000, 500);
    expect(tiny.width).toBeGreaterThanOrEqual(280);
    expect(tiny.height).toBeGreaterThanOrEqual(300);
    expect(wide.spots.every((spot) => spot.x > 0 && spot.x < wide.width)).toBe(true);
    expect(wide.hoop.boardX).toBeLessThan(wide.width);
  });
});

describe('trajectory preview', () => {
  it('samples a gravity arc and stops at the floor', () => {
    const court = createCourt(1000, 660);
    const start = { x: 200, y: 500 };
    const points = predictTrajectory(court, start, { x: 300, y: -600 });
    expect(points.length).toBeGreaterThan(5);
    expect(points[0]).toEqual(start);
    const minY = Math.min(...points.map((point) => point.y));
    expect(minY).toBeLessThan(start.y);
    const last = points[points.length - 1]!;
    expect(last.y).toBeGreaterThanOrEqual(court.floorY - court.ballRadius - 40);
  });

  it('is deterministic and rejects non-finite input', () => {
    const court = createCourt(800, 560);
    const a = predictTrajectory(court, START, { x: 120, y: -500 });
    const b = predictTrajectory(court, START, { x: 120, y: -500 });
    expect(a).toEqual(b);
    expect(predictTrajectory(court, START, { x: Number.NaN, y: -500 })).toEqual([]);
    expect(
      predictTrajectory(court, { x: Number.POSITIVE_INFINITY, y: 0 }, { x: 1, y: -1 }),
    ).toEqual([]);
  });
});

describe('scoring math', () => {
  it('adds a swish bonus and a capped combo bonus', () => {
    expect(scoreForMake(2, false, 1)).toBe(2);
    expect(scoreForMake(2, true, 1)).toBe(3);
    expect(scoreForMake(3, false, 1)).toBe(3);
    expect(scoreForMake(3, true, 1)).toBe(4);
    expect(scoreForMake(2, true, 2)).toBe(4);
    expect(scoreForMake(2, false, 3)).toBe(4);
    expect(scoreForMake(2, false, 10)).toBe(2 + MAX_COMBO_BONUS);
  });
});

describe('round state machine', () => {
  it('starts idle and moves to aiming with a full clock', () => {
    const engine = deterministicEngine();
    expect(engine.phase).toBe('idle');
    expect(engine.roundSeconds).toBe(DEFAULT_ROUND_SECONDS);
    expect(engine.timeRemaining).toBe(DEFAULT_ROUND_SECONDS);
    expect(engine.currentSpot.index).toBe(1);

    engine.start();
    expect(engine.phase).toBe('aiming');
    expect(engine.score).toBe(0);
    expect(engine.combo).toBe(0);
    expect(engine.shotsTaken).toBe(0);
    expect(engine.timeRemaining).toBe(DEFAULT_ROUND_SECONDS);

    advance(engine, 1000);
    expect(engine.timeRemaining).toBeCloseTo(59, 1);
  });

  it('rejects invalid launches and only accepts one ball at a time', () => {
    const engine = deterministicEngine();
    engine.start();
    expect(engine.shoot({ x: 0, y: 0 })).toBe(false);
    expect(engine.shoot({ x: 100, y: 100 })).toBe(false);
    expect(engine.shoot({ x: Number.NaN, y: -100 })).toBe(false);
    expect(engine.shoot(WEAK_VELOCITY)).toBe(true);
    expect(engine.phase).toBe('shooting');
    expect(engine.shotsTaken).toBe(1);
    expect(engine.shoot(WEAK_VELOCITY)).toBe(false);
  });

  it('clamps launch speed to the court maximum', () => {
    const engine = deterministicEngine();
    engine.start();
    const events = engine.drainEvents();
    expect(events).toEqual([]);
    expect(engine.shoot({ x: 8000, y: -8000 })).toBe(true);
    const launch = firstOf(engine.drainEvents(), 'launch');
    expect(launch).not.toBeNull();
    expect(launch!.speed).toBeCloseTo(2000, 5);
    expect(Math.hypot(engine.ballVelocity.x, engine.ballVelocity.y)).toBeCloseTo(2000, 5);
  });

  it('freezes the clock and the ball while paused', () => {
    const engine = deterministicEngine();
    engine.start();
    engine.shoot(SWISH_VELOCITY);
    advance(engine, 400);
    const timeBefore = engine.timeRemaining;
    const ballBefore = engine.ballPosition;

    engine.pause();
    expect(engine.phase).toBe('paused');
    advance(engine, 3000);
    expect(engine.timeRemaining).toBeCloseTo(timeBefore, 6);
    expect(engine.ballPosition).toEqual(ballBefore);

    engine.resume();
    expect(engine.phase).toBe('shooting');
    advance(engine, 400);
    expect(engine.timeRemaining).toBeLessThan(timeBefore);
  });

  it('finishes when the clock runs out while aiming', () => {
    const engine = deterministicEngine({}, 1);
    engine.start();
    advance(engine, 600);
    expect(engine.phase).toBe('aiming');
    const events = advance(engine, 600);
    expect(engine.phase).toBe('finished');
    expect(engine.timeRemaining).toBe(0);
    const finish = firstOf(events, 'finish');
    expect(finish).not.toBeNull();
    expect(finish!.score).toBe(0);
    // The finish event is emitted exactly once.
    expect(advance(engine, 500).filter((event) => event.type === 'finish')).toHaveLength(0);
  });
});

describe('shooting and collisions', () => {
  it('scores a clean swish with the swish bonus', () => {
    const engine = deterministicEngine();
    engine.start();
    engine.shoot(SWISH_VELOCITY);
    const events = advance(engine, 1400);

    const basket = firstOf(events, 'basket');
    expect(basket).not.toBeNull();
    expect(basket!.swish).toBe(true);
    expect(basket!.three).toBe(false);
    expect(basket!.base).toBe(2);
    expect(basket!.points).toBe(3);
    expect(basket!.combo).toBe(1);
    expect(engine.score).toBe(3);
    expect(engine.combo).toBe(1);
    expect(engine.bestCombo).toBe(1);
    expect(engine.shotsMade).toBe(1);
    expect(engine.shotsTaken).toBe(1);
    expect(engine.phase).toBe('shooting');
    expect(countOf(events, 'rim')).toBe(0);
    expect(countOf(events, 'board')).toBe(0);
  });

  it('scores a three-pointer from the deep spot and awards the extra point', () => {
    const court = makeCourt({
      spots: [
        { index: 0, x: START.x, y: START.y, three: true },
        { index: 1, x: START.x, y: START.y, three: true },
        { index: 2, x: START.x, y: START.y, three: true },
      ],
    });
    const engine = new BasketballEngine(court, { random: () => 0.5 });
    engine.start();
    engine.shoot(SWISH_VELOCITY);
    const events = advance(engine, 1400);
    const basket = firstOf(events, 'basket');
    expect(basket).not.toBeNull();
    expect(basket!.three).toBe(true);
    expect(basket!.base).toBe(3);
    expect(basket!.points).toBe(4);
    expect(engine.score).toBe(4);
  });

  it('banks in off the backboard: no swish bonus and a board event', () => {
    const engine = deterministicEngine();
    engine.start();
    engine.shoot(BANK_VELOCITY);
    const events = advance(engine, 1600);
    expect(countOf(events, 'board')).toBeGreaterThan(0);
    const basket = firstOf(events, 'basket');
    expect(basket).not.toBeNull();
    expect(basket!.swish).toBe(false);
    expect(basket!.points).toBe(2);
    expect(engine.score).toBe(2);
  });

  it('bounces off the front rim instead of scoring', () => {
    const engine = deterministicEngine();
    engine.start();
    engine.shoot(RIM_VELOCITY);
    const events = advance(engine, 1200);
    expect(countOf(events, 'rim')).toBeGreaterThan(0);
    expect(countOf(events, 'basket')).toBe(0);
    expect(engine.score).toBe(0);
    expect(engine.combo).toBe(0);
  });

  it('resets the combo when a shot lands short', () => {
    const engine = deterministicEngine();
    engine.start();
    engine.shoot(SWISH_VELOCITY);
    advance(engine, 2200);
    expect(engine.combo).toBe(1);
    expect(engine.phase).toBe('aiming');

    engine.shoot(WEAK_VELOCITY);
    const events = advance(engine, 1600);
    expect(firstOf(events, 'miss')).not.toBeNull();
    expect(engine.combo).toBe(0);
    expect(engine.score).toBe(3);
    expect(engine.phase).toBe('aiming');
  });

  it('keeps the combo alive across makes and adds the combo bonus', () => {
    const engine = deterministicEngine();
    engine.start();
    engine.shoot(SWISH_VELOCITY);
    advance(engine, 1400);
    expect(engine.score).toBe(3);
    advance(engine, 800);
    expect(engine.phase).toBe('aiming');

    engine.shoot(SWISH_VELOCITY);
    const events = advance(engine, 1400);
    const basket = firstOf(events, 'basket');
    expect(basket).not.toBeNull();
    expect(basket!.combo).toBe(2);
    expect(basket!.points).toBe(4);
    expect(engine.score).toBe(7);
    expect(engine.bestCombo).toBe(2);
  });

  it('lets a shot in the air finish after the clock expires', () => {
    const engine = deterministicEngine({}, 1.5);
    engine.start();
    engine.shoot(SWISH_VELOCITY);
    advance(engine, 1350);
    expect(engine.score).toBe(3);
    expect(engine.phase).toBe('shooting');

    const timeoutEvents = advance(engine, 300);
    expect(engine.timeRemaining).toBe(0);
    expect(engine.phase).toBe('shooting');
    expect(timeoutEvents.filter((event) => event.type === 'finish')).toHaveLength(0);

    const rest = advance(engine, 1000);
    const finish = firstOf(rest, 'finish');
    expect(finish).not.toBeNull();
    expect(engine.phase).toBe('finished');
    expect(finish!.score).toBe(3);
    expect(finish!.made).toBe(1);
    expect(finish!.taken).toBe(1);
    expect(finish!.bestCombo).toBe(1);
  });
});

describe('responsive court replacement', () => {
  it('moves a waiting ball to the new spot and keeps the score', () => {
    const engine = deterministicEngine();
    engine.start();
    engine.shoot(SWISH_VELOCITY);
    advance(engine, 1400);
    expect(engine.score).toBe(3);
    advance(engine, 800);
    expect(engine.phase).toBe('aiming');

    const newSpots: CourtSpot[] = [
      { index: 0, x: 320, y: 500, three: true },
      { index: 1, x: 410, y: 500, three: false },
      { index: 2, x: 360, y: 500, three: false },
    ];
    const resized = makeCourt({
      width: 700,
      height: 560,
      floorY: 520,
      spots: newSpots,
      hoop: { ...makeCourt().hoop, x: 520, y: 280, boardX: 570 },
    });
    engine.setCourt(resized);
    expect(engine.court.width).toBe(700);
    expect(engine.ballPosition).toEqual({ x: newSpots[engine.currentSpot.index]!.x, y: 500 });
    expect(engine.score).toBe(3);
    expect(engine.phase).toBe('aiming');
  });
});

describe('spot randomness', () => {
  it('is deterministic for a seeded source and never repeats immediately', () => {
    const run = (seed: number): number[] => {
      const engine = new BasketballEngine(makeCourt(), {
        random: seededRandom(seed),
        roundSeconds: 120,
      });
      engine.start();
      const spots: number[] = [engine.currentSpot.index];
      for (let shot = 0; shot < 8; shot += 1) {
        engine.shoot(WEAK_VELOCITY);
        advance(engine, 1600);
        spots.push(engine.currentSpot.index);
      }
      return spots;
    };

    const a = run(42);
    const b = run(42);
    const c = run(7);
    expect(a).toEqual(b);
    expect(a).not.toEqual(c);
    for (let index = 1; index < a.length; index += 1) {
      expect(a[index]).not.toBe(a[index - 1]);
    }
    expect(new Set(a).size).toBe(3);
  });
});
