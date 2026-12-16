import { describe, expect, it } from 'vitest';
import {
  COMBO_WINDOW_SECONDS,
  DEFAULT_LIVES,
  DEFAULT_ROUND_SECONDS,
  FRUIT_POINTS,
  FruitSliceEngine,
  MAX_BEST,
  isNewRecord,
  sanitizeBest,
  segmentIntersectsCircle,
  slicePoints,
  type FruitSliceEvent,
  type FruitSliceOptions,
} from './engine';

/** Deterministic PRNG so spawn parameters vary but repeat across runs. */
function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function makeEngine(options: FruitSliceOptions = {}): FruitSliceEngine {
  const engine = new FruitSliceEngine({
    random: options.random ?? mulberry32(7),
    ...options,
  });
  engine.setField(800, 600);
  return engine;
}

function advance(engine: FruitSliceEngine, seconds: number, dt = 1 / 120): FruitSliceEvent[] {
  const events: FruitSliceEvent[] = [];
  const steps = Math.ceil(seconds / dt);
  for (let index = 0; index < steps; index += 1) events.push(...engine.update(dt));
  return events;
}

function ofType<T extends FruitSliceEvent['type']>(
  events: FruitSliceEvent[],
  type: T,
): Array<Extract<FruitSliceEvent, { type: T }>> {
  return events.filter(
    (event): event is Extract<FruitSliceEvent, { type: T }> => event.type === type,
  );
}

describe('segmentIntersectsCircle', () => {
  it('detects a segment crossing the centre', () => {
    expect(segmentIntersectsCircle(0, 0, 100, 0, 50, 0, 10)).toBe(true);
  });

  it('detects a near tangent as a hit (touching counts)', () => {
    expect(segmentIntersectsCircle(0, 0, 100, 0, 50, 10, 10)).toBe(true);
  });

  it('misses when the distance exceeds the radius', () => {
    expect(segmentIntersectsCircle(0, 0, 100, 0, 50, 10.01, 10)).toBe(false);
    expect(segmentIntersectsCircle(0, 0, 100, 0, 50, 60, 10)).toBe(false);
  });

  it('detects a circle behind the segment start only when the endpoint is inside', () => {
    expect(segmentIntersectsCircle(0, 0, 100, 0, -20, 0, 10)).toBe(false);
    expect(segmentIntersectsCircle(0, 0, 100, 0, -5, 0, 10)).toBe(true);
  });

  it('handles a zero-length segment (tap)', () => {
    expect(segmentIntersectsCircle(10, 10, 10, 10, 12, 12, 4)).toBe(true);
    expect(segmentIntersectsCircle(10, 10, 10, 10, 30, 30, 4)).toBe(false);
  });

  it('handles diagonal sweeps', () => {
    expect(segmentIntersectsCircle(0, 0, 100, 100, 50, 60, 20)).toBe(true);
    expect(segmentIntersectsCircle(0, 0, 100, 100, 90, 10, 20)).toBe(false);
  });
});

describe('slicePoints', () => {
  it('scores the base value for a single clean cut', () => {
    expect(slicePoints(10, 1, 1)).toBe(10);
  });

  it('adds 50% per extra fruit cut in the same sweep', () => {
    expect(slicePoints(10, 2, 1)).toBe(15);
    expect(slicePoints(10, 3, 1)).toBe(20);
    expect(slicePoints(10, 4, 1)).toBe(25);
  });

  it('adds 10% per combo step and caps the bonus at x3', () => {
    expect(slicePoints(10, 1, 2)).toBe(11);
    expect(slicePoints(10, 1, 6)).toBe(15);
    expect(slicePoints(10, 1, 21)).toBe(30);
    expect(slicePoints(10, 1, 99)).toBe(30);
  });

  it('combines stroke and combo bonuses', () => {
    expect(slicePoints(12, 2, 2)).toBe(20);
    expect(slicePoints(16, 3, 3)).toBe(38);
  });

  it('treats missing or invalid combo values as the first fruit', () => {
    expect(slicePoints(10, 1, 0)).toBe(10);
    expect(slicePoints(10, 1, -4)).toBe(10);
    expect(slicePoints(10, 0, Number.NaN)).toBe(10);
    expect(slicePoints(Number.NaN, 1, 1)).toBe(0);
  });
});

describe('persistence helpers', () => {
  it('sanitizes stored best scores', () => {
    expect(sanitizeBest(42)).toBe(42);
    expect(sanitizeBest(42.9)).toBe(42);
    expect(sanitizeBest('120')).toBe(120);
    expect(sanitizeBest('  ')).toBe(0);
    expect(sanitizeBest('abc')).toBe(0);
    expect(sanitizeBest(-10)).toBe(0);
    expect(sanitizeBest(Number.NaN)).toBe(0);
    expect(sanitizeBest(Number.POSITIVE_INFINITY)).toBe(0);
    expect(sanitizeBest(null)).toBe(0);
    expect(sanitizeBest(undefined)).toBe(0);
    expect(sanitizeBest({ score: 99 })).toBe(0);
    expect(sanitizeBest(MAX_BEST + 1000)).toBe(MAX_BEST);
  });

  it('only reports a new record for a positive score above the best', () => {
    expect(isNewRecord(10, 5)).toBe(true);
    expect(isNewRecord(5, 5)).toBe(false);
    expect(isNewRecord(4, 5)).toBe(false);
    expect(isNewRecord(0, 0)).toBe(false);
    expect(isNewRecord(Number.NaN, 0)).toBe(false);
  });
});

describe('FruitSliceEngine start state', () => {
  it('starts a fresh run with defaults', () => {
    const engine = makeEngine();
    expect(engine.status).toBe('idle');
    expect(engine.roundSeconds).toBe(DEFAULT_ROUND_SECONDS);
    expect(engine.maxLives).toBe(DEFAULT_LIVES);
    expect(engine.lives).toBe(DEFAULT_LIVES);
    expect(engine.timeLeft).toBe(DEFAULT_ROUND_SECONDS);
    expect(engine.entities).toEqual([]);

    engine.start();
    expect(engine.status).toBe('playing');
    expect(engine.score).toBe(0);
    expect(engine.combo).toBe(0);
    expect(engine.timeLeft).toBe(DEFAULT_ROUND_SECONDS);
  });

  it('clamps option values to safe ranges', () => {
    const engine = new FruitSliceEngine({ roundSeconds: 0, lives: 99, bombChance: 5 });
    expect(engine.roundSeconds).toBe(1);
    expect(engine.maxLives).toBe(9);
    expect(engine.lives).toBe(9);
  });
});

describe('launching and gravity', () => {
  it('launches fruits from below the board with an upward velocity', () => {
    const engine = makeEngine();
    engine.start();
    engine.update(1 / 60);
    expect(engine.entities.length).toBeGreaterThan(0);
    for (const entity of engine.entities) {
      expect(entity.vy).toBeLessThan(0);
      expect(entity.y).toBeGreaterThan(600);
      expect(entity.x).toBeGreaterThanOrEqual(0);
      expect(entity.x).toBeLessThanOrEqual(800);
      expect(entity.radius).toBeGreaterThan(0);
    }
  });

  it('spreads a wave across the board instead of stacking fruits', () => {
    const engine = makeEngine({ random: () => 0.5 });
    engine.start();
    engine.update(1 / 60);
    expect(engine.entities.length).toBe(2);
    const [first, second] = engine.entities;
    expect(Math.abs(first.x - second.x)).toBeGreaterThan(100);
  });

  it('applies gravity over time and arcs the fruit back down', () => {
    const engine = makeEngine();
    engine.start();
    engine.update(1 / 60);
    const fruit = engine.entities[0];
    const startY = fruit.y;
    const startVy = fruit.vy;
    advance(engine, 0.4);
    expect(fruit.vy).toBeGreaterThan(startVy);
    expect(fruit.y).toBeLessThan(startY);
    advance(engine, 0.6);
    expect(fruit.y).toBeLessThan(startY);
    advance(engine, 1.4);
    expect(engine.entities.some((entity) => entity.id === fruit.id)).toBe(false);
  });

  it('clamps a single oversized frame so tab switches cannot teleport fruit', () => {
    const engine = makeEngine();
    engine.start();
    engine.update(1 / 60);
    const fruit = engine.entities[0];
    const before = fruit.vy;
    engine.update(10);
    expect(fruit.vy - before).toBeGreaterThan(0);
    expect(fruit.vy - before).toBeLessThan(80);
  });
});

describe('slicing', () => {
  it('scores a fruit the blade crosses and removes it', () => {
    const engine = makeEngine({ bombChance: 0, random: () => 0.5 });
    engine.start();
    advance(engine, 0.3);
    const fruits = engine.entities.filter((entity) => entity.kind !== 'bomb');
    expect(fruits.length).toBe(2);
    const target = fruits[0];

    const events = engine.slice(
      target.x - target.radius - 30,
      target.y,
      target.x - target.radius + 2,
      target.y,
    );
    const slices = ofType(events, 'slice');
    expect(slices).toHaveLength(1);
    expect(slices[0].kind).toBe(target.kind);
    expect(slices[0].strokeCount).toBe(1);
    expect(slices[0].combo).toBe(1);
    expect(engine.score).toBe(FRUIT_POINTS[slices[0].kind]);
    expect(engine.sliced).toBe(1);
    expect(engine.entities.some((entity) => entity.id === target.id)).toBe(false);
  });

  it('ignores a second sweep over the same spot', () => {
    const engine = makeEngine({ bombChance: 0 });
    engine.start();
    advance(engine, 0.3);
    const target = engine.entities[0];
    const first = engine.slice(target.x - 80, target.y, target.x + 80, target.y);
    expect(ofType(first, 'slice').length).toBeGreaterThan(0);
    const again = engine.slice(target.x - 80, target.y, target.x + 80, target.y);
    expect(again).toEqual([]);
  });

  it('raises the multi-cut bonus for each fruit in the same sweep', () => {
    const engine = makeEngine({ bombChance: 0, random: () => 0.5 });
    engine.start();
    advance(engine, 0.3);
    const [a, b] = engine.entities;
    const events = engine.slice(a.x, a.y, b.x, b.y);
    const slices = ofType(events, 'slice');
    expect(slices).toHaveLength(2);
    expect(slices[0].strokeCount).toBe(1);
    expect(slices[1].strokeCount).toBe(2);
    expect(slices[0].combo).toBe(1);
    expect(slices[1].combo).toBe(2);
    const expected =
      slicePoints(FRUIT_POINTS[slices[0].kind], 1, 1) +
      slicePoints(FRUIT_POINTS[slices[1].kind], 2, 2);
    expect(engine.score).toBe(expected);
    expect(engine.bestCombo).toBe(2);
  });

  it('keeps the multi-cut bonus across frames of one continuous stroke', () => {
    const engine = makeEngine({ bombChance: 0, random: () => 0.5, spawnIntervalSeconds: 0.6 });
    engine.start();
    advance(engine, 0.3);
    const [first, second] = engine.entities;
    engine.beginStroke();
    const firstEvents = engine.slice(
      first.x - first.radius - 24,
      first.y,
      first.x - first.radius + 2,
      first.y,
    );
    const firstSlice = ofType(firstEvents, 'slice')[0];
    expect(firstSlice.strokeCount).toBe(1);
    expect(firstSlice.combo).toBe(1);

    const secondEvents = engine.slice(
      second.x - second.radius - 24,
      second.y,
      second.x - second.radius + 2,
      second.y,
    );
    const secondSlice = ofType(secondEvents, 'slice')[0];
    expect(secondSlice.strokeCount).toBe(2);
    expect(secondSlice.combo).toBe(2);
    expect(secondSlice.points).toBe(slicePoints(FRUIT_POINTS[secondSlice.kind], 2, 2));
    engine.endStroke();

    advance(engine, 0.6);
    const next = engine.entities.find((entity) => entity.kind !== 'bomb');
    expect(next).toBeDefined();
    if (!next) return;
    engine.beginStroke();
    const nextEvents = engine.slice(next.x - 40, next.y, next.x + 40, next.y);
    const nextSlice = ofType(nextEvents, 'slice')[0];
    expect(nextSlice.strokeCount).toBe(1);
    expect(nextSlice.points).toBe(slicePoints(FRUIT_POINTS[nextSlice.kind], 1, nextSlice.combo));
  });

  it('restarts the multi-cut count when a stroke pauses too long', () => {
    const engine = makeEngine({ bombChance: 0, random: () => 0.5, spawnIntervalSeconds: 0.5 });
    engine.start();
    advance(engine, 0.3);
    const first = engine.entities[0];
    engine.beginStroke();
    const firstEvents = engine.slice(first.x - 40, first.y, first.x + 40, first.y);
    expect(ofType(firstEvents, 'slice')[0].strokeCount).toBe(1);

    advance(engine, 0.7);
    const next = engine.entities.find((entity) => entity.kind !== 'bomb');
    expect(next).toBeDefined();
    if (!next) return;
    const nextEvents = engine.slice(next.x - 40, next.y, next.x + 40, next.y);
    const nextSlice = ofType(nextEvents, 'slice')[0];
    expect(nextSlice.strokeCount).toBe(1);
  });

  it('treats separate slices without a stroke as independent cuts', () => {
    const engine = makeEngine({ bombChance: 0, random: () => 0.5 });
    engine.start();
    advance(engine, 0.3);
    const [a, b] = engine.entities;
    const firstEvents = engine.slice(a.x - a.radius - 20, a.y, a.x - a.radius + 2, a.y);
    expect(ofType(firstEvents, 'slice')[0].strokeCount).toBe(1);
    const secondEvents = engine.slice(b.x - b.radius - 20, b.y, b.x - b.radius + 2, b.y);
    const secondSlice = ofType(secondEvents, 'slice')[0];
    expect(secondSlice.strokeCount).toBe(1);
  });

  it('does not slice while idle, paused or finished', () => {
    const engine = makeEngine();
    expect(engine.slice(400, 300, 400, 300)).toEqual([]);

    engine.start();
    advance(engine, 0.3);
    const target = engine.entities[0];
    engine.pause();
    expect(engine.slice(target.x - 50, target.y, target.x + 50, target.y)).toEqual([]);
  });

  it('ignores non-finite blade coordinates', () => {
    const engine = makeEngine();
    engine.start();
    advance(engine, 0.3);
    expect(engine.slice(Number.NaN, 0, 100, 100)).toEqual([]);
  });
});

describe('combo window', () => {
  it('keeps the combo inside the window', () => {
    const engine = makeEngine({ bombChance: 0, roundSeconds: 60, random: () => 0.5 });
    engine.start();
    advance(engine, 0.3);
    const target = engine.entities[0];
    engine.slice(target.x - 60, target.y, target.x + 60, target.y);
    expect(engine.combo).toBeGreaterThan(0);
    advance(engine, 1.0);
    expect(engine.combo).toBeGreaterThan(0);
  });

  it('resets the combo after the window passes without a cut', () => {
    const engine = makeEngine({ bombChance: 0, roundSeconds: 60, random: () => 0.5 });
    engine.start();
    advance(engine, 0.3);
    const target = engine.entities[0];
    engine.slice(target.x - 60, target.y, target.x + 60, target.y);
    expect(engine.combo).toBe(1);
    advance(engine, COMBO_WINDOW_SECONDS + 0.15);
    expect(engine.combo).toBe(0);
  });

  it('resets the combo when a fruit is missed', () => {
    const engine = makeEngine({ bombChance: 0, spawnIntervalSeconds: 5, random: () => 0.5 });
    engine.start();
    advance(engine, 0.3);
    const target = engine.entities[0];
    engine.slice(target.x - 60, target.y, target.x + 60, target.y);
    if (engine.entities.length > 0) expect(engine.combo).toBeGreaterThan(0);
    advance(engine, 2.2);
    expect(engine.missed).toBeGreaterThan(0);
    expect(engine.combo).toBe(0);
  });
});

describe('bombs', () => {
  it('costs a life and clears the combo', () => {
    const engine = makeEngine({ bombChance: 1, random: () => 0.5, spawnIntervalSeconds: 5 });
    engine.start();
    advance(engine, 0.3);
    expect(engine.entities.every((entity) => entity.kind === 'bomb')).toBe(true);
    const bomb = engine.entities[0];
    const events = engine.slice(bomb.x - 50, bomb.y, bomb.x + 50, bomb.y);
    const bombs = ofType(events, 'bomb');
    expect(bombs).toHaveLength(1);
    expect(bombs[0].lives).toBe(2);
    expect(engine.lives).toBe(2);
    expect(engine.score).toBe(0);
    expect(engine.combo).toBe(0);
    expect(engine.bombsHit).toBe(1);
  });

  it('ends the run when the last life is lost', () => {
    const engine = makeEngine({
      bombChance: 1,
      lives: 1,
      random: () => 0.5,
      spawnIntervalSeconds: 5,
    });
    engine.start();
    advance(engine, 0.3);
    const bomb = engine.entities[0];
    const events = engine.slice(bomb.x - 50, bomb.y, bomb.x + 50, bomb.y);
    expect(engine.status).toBe('finished');
    expect(engine.endReason).toBe('lives');
    const over = ofType(events, 'game-over');
    expect(over).toHaveLength(1);
    expect(over[0].summary.reason).toBe('lives');
    expect(over[0].summary.livesLeft).toBe(0);
    expect(engine.entities).toEqual([]);
  });

  it('does not punish a bomb that falls off the board', () => {
    const engine = makeEngine({ bombChance: 1, random: () => 0.5, spawnIntervalSeconds: 5 });
    engine.start();
    advance(engine, 3);
    expect(engine.lives).toBe(DEFAULT_LIVES);
    expect(engine.missed).toBe(0);
  });
});

describe('missed fruit', () => {
  it('costs one life per missed fruit', () => {
    const engine = makeEngine({ bombChance: 0, spawnIntervalSeconds: 5, roundSeconds: 20 });
    engine.start();
    const events = advance(engine, 4);
    const misses = ofType(events, 'miss');
    expect(misses.length).toBeGreaterThan(0);
    expect(engine.missed).toBe(misses.length);
    expect(engine.lives).toBe(DEFAULT_LIVES - misses.length);
  });

  it('ends the run when misses exhaust the lives', () => {
    const engine = makeEngine({
      bombChance: 0,
      lives: 1,
      spawnIntervalSeconds: 5,
      roundSeconds: 20,
    });
    engine.start();
    const events = advance(engine, 3);
    const over = ofType(events, 'game-over');
    expect(over).toHaveLength(1);
    expect(over[0].summary.reason).toBe('lives');
    expect(engine.status).toBe('finished');
  });
});

describe('timer and control', () => {
  it('finishes a timed run with a summary', () => {
    const engine = makeEngine({ roundSeconds: 1, bombChance: 0 });
    engine.start();
    advance(engine, 0.6);
    expect(engine.status).toBe('playing');
    const events = advance(engine, 0.5);
    expect(engine.status).toBe('finished');
    expect(engine.endReason).toBe('time');
    expect(engine.timeLeft).toBe(0);
    const over = ofType(events, 'game-over');
    expect(over).toHaveLength(1);
    expect(over[0].summary.reason).toBe('time');
  });

  it('freezes time and physics while paused', () => {
    const engine = makeEngine();
    engine.start();
    advance(engine, 0.3);
    const time = engine.timeLeft;
    const fruit = engine.entities[0];
    const y = fruit.y;
    engine.pause();
    expect(engine.update(1)).toEqual([]);
    expect(engine.timeLeft).toBe(time);
    expect(fruit.y).toBe(y);
    engine.resume();
    advance(engine, 0.2);
    expect(engine.timeLeft).toBeLessThan(time);
    expect(fruit.y).toBeLessThan(y);
  });

  it('restart clears the previous run', () => {
    const engine = makeEngine({ bombChance: 0 });
    engine.start();
    advance(engine, 0.3);
    const target = engine.entities[0];
    engine.slice(target.x - 60, target.y, target.x + 60, target.y);
    expect(engine.score).toBeGreaterThan(0);
    engine.restart();
    expect(engine.status).toBe('playing');
    expect(engine.score).toBe(0);
    expect(engine.combo).toBe(0);
    expect(engine.entities).toEqual([]);
    expect(engine.timeLeft).toBe(engine.roundSeconds);
    expect(engine.lives).toBe(engine.maxLives);
  });
});

describe('field resizing', () => {
  it('scales in-flight entities with the board', () => {
    const engine = makeEngine();
    engine.start();
    advance(engine, 0.3);
    const entity = engine.entities[0];
    const { x, y, radius } = entity;
    engine.setField(1600, 1200);
    expect(entity.x).toBeCloseTo(x * 2, 5);
    expect(entity.y).toBeCloseTo(y * 2, 5);
    expect(entity.radius).toBeCloseTo(radius * 2, 5);
  });

  it('ignores invalid field sizes', () => {
    const engine = makeEngine();
    engine.setField(Number.NaN, Number.POSITIVE_INFINITY);
    expect(Number.isFinite(engine.field.width)).toBe(true);
    expect(Number.isFinite(engine.field.height)).toBe(true);
  });
});
