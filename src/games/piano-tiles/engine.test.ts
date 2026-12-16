import { describe, expect, it } from 'vitest';
import {
  DOUBLE_TILE_START,
  DOUBLE_TILE_MAX,
  EMPTY_BEST,
  FIRST_TILE_DELAY_MS,
  GOOD_WINDOW_MS,
  LANE_COUNT,
  MAX_ADVANCE_MS,
  MAX_LIVES,
  MAX_MULTIPLIER,
  MULTIPLIER_STEP,
  PERFECT_WINDOW_MS,
  PianoTilesEngine,
  comboMultiplier,
  mergeBestRecord,
  sanitizeBestRecord,
  tileDoubleChance,
  tileIntervalMs,
  tileProgress,
  tileTravelMs,
  type AdvanceResult,
  type Tile,
} from './engine';

function createEngine(rngValue = 0.31): PianoTilesEngine {
  return new PianoTilesEngine({ rng: () => rngValue });
}

function firstPending(engine: PianoTilesEngine): Tile {
  const tile = engine.tiles.find((item) => item.state === 'pending');
  if (!tile) throw new Error('expected a pending tile');
  return tile;
}

/** Advances in bounded steps so MAX_ADVANCE_MS clamping never applies. */
function advanceBy(engine: PianoTilesEngine, totalMs: number, stepMs = 50): AdvanceResult {
  let remaining = totalMs;
  let last: AdvanceResult = { spawned: 0, missed: [], finished: false };
  while (remaining > 0) {
    const step = Math.min(stepMs, remaining);
    last = engine.advance(step);
    remaining -= step;
    if (engine.phase !== 'playing') break;
  }
  return last;
}

function advanceTo(engine: PianoTilesEngine, targetMs: number, stepMs = 50): AdvanceResult {
  let last: AdvanceResult = { spawned: 0, missed: [], finished: false };
  let guard = 0;
  while (engine.nowMs < targetMs && engine.phase === 'playing' && guard < 20000) {
    const step = Math.min(stepMs, targetMs - engine.nowMs);
    last = engine.advance(step);
    guard += 1;
  }
  return last;
}

describe('piano tiles generation', () => {
  it('starts playing with full lives and a pre-generated first tile', () => {
    const engine = createEngine();
    engine.startRun();

    expect(engine.phase).toBe('playing');
    expect(engine.lives).toBe(MAX_LIVES);
    expect(engine.score).toBe(0);
    expect(engine.combo).toBe(0);
    expect(engine.tiles).toHaveLength(1);

    const tile = firstPending(engine);
    expect(tile.lane).toBeGreaterThanOrEqual(0);
    expect(tile.lane).toBeLessThan(LANE_COUNT);
    expect(tile.hitAt).toBe(FIRST_TILE_DELAY_MS);
    expect(tile.spawnAt).toBe(FIRST_TILE_DELAY_MS - tileTravelMs(0));
    expect(tile.spawnAt).toBeGreaterThan(0);
    expect(tile.state).toBe('pending');
  });

  it('generates lanes only within 0–3 and never repeats a lane back to back', () => {
    const engine = createEngine(0.31);
    engine.startRun();
    advanceTo(engine, 1900, 100);

    expect(engine.tiles.length).toBeGreaterThanOrEqual(3);
    for (const tile of engine.tiles) {
      expect(tile.lane).toBeGreaterThanOrEqual(0);
      expect(tile.lane).toBeLessThan(LANE_COUNT);
    }
    for (let index = 1; index < engine.tiles.length; index += 1) {
      expect(engine.tiles[index]!.lane).not.toBe(engine.tiles[index - 1]!.lane);
    }

    const zero = createEngine(0);
    zero.startRun();
    advanceTo(zero, 1900, 100);
    expect(zero.tiles.map((tile) => tile.lane)).toEqual([0, 1, 0]);
  });

  it('speeds up intervals and travel times as more tiles spawn', () => {
    expect(tileIntervalMs(0)).toBeGreaterThan(tileIntervalMs(10));
    expect(tileIntervalMs(10)).toBeGreaterThan(tileIntervalMs(40));
    expect(tileIntervalMs(500)).toBe(tileIntervalMs(5000));
    expect(tileTravelMs(0)).toBeGreaterThan(tileTravelMs(40));
    expect(tileTravelMs(5000)).toBe(tileTravelMs(20000));
    expect(tileTravelMs(0)).toBeGreaterThan(tileIntervalMs(0));
  });

  it('ramps the chance of a simultaneous second tile with difficulty', () => {
    expect(tileDoubleChance(0)).toBe(0);
    expect(tileDoubleChance(DOUBLE_TILE_START - 1)).toBe(0);
    expect(tileDoubleChance(DOUBLE_TILE_START)).toBeGreaterThan(0);
    expect(tileDoubleChance(DOUBLE_TILE_START + 10)).toBeGreaterThan(
      tileDoubleChance(DOUBLE_TILE_START),
    );
    expect(tileDoubleChance(10_000)).toBe(DOUBLE_TILE_MAX);
  });

  it('spawns simultaneous double-lane tiles at higher difficulty', () => {
    const engine = createEngine(0.05);
    engine.startRun();
    engine.lives = 99;
    advanceBy(engine, 30_000, 100);

    expect(engine.doubleTiles).toBeGreaterThan(0);
    const perHitTime = new Map<number, number>();
    for (const tile of engine.tiles) {
      perHitTime.set(tile.hitAt, (perHitTime.get(tile.hitAt) ?? 0) + 1);
    }
    expect(Math.max(...perHitTime.values())).toBe(2);
  });

  it('increases the displayed speed level every 12 spawned tiles', () => {
    const engine = createEngine();
    engine.startRun();
    expect(engine.speedLevel).toBe(1);
    engine.lives = 99;
    advanceBy(engine, 12_000, 100);
    expect(engine.tilesSpawned).toBeGreaterThanOrEqual(12);
    expect(engine.speedLevel).toBeGreaterThanOrEqual(2);
  });
});

describe('falling clocks', () => {
  it('maps spawn time to 0 and the judgment line to 1', () => {
    const engine = createEngine();
    engine.startRun();
    const tile = firstPending(engine);

    expect(tileProgress(tile, tile.spawnAt - 100)).toBe(0);
    expect(tileProgress(tile, tile.spawnAt)).toBe(0);
    expect(tileProgress(tile, (tile.spawnAt + tile.hitAt) / 2)).toBeCloseTo(0.5, 5);
    expect(tileProgress(tile, tile.hitAt)).toBe(1);
    expect(tileProgress(tile, tile.hitAt + 500)).toBe(1);
  });

  it('clamps a single advance to MAX_ADVANCE_MS and ignores idle time', () => {
    const engine = createEngine();
    engine.advance(5000);
    expect(engine.nowMs).toBe(0);

    engine.startRun();
    engine.advance(5000);
    expect(engine.nowMs).toBe(MAX_ADVANCE_MS);
  });

  it('ignores non-finite or negative deltas', () => {
    const engine = createEngine();
    engine.startRun();
    engine.advance(Number.NaN);
    engine.advance(-100);
    engine.advance(Number.POSITIVE_INFINITY);
    expect(engine.nowMs).toBe(0);
  });
});

describe('judgment windows and scoring', () => {
  it('scores a perfect hit at the exact line contact', () => {
    const engine = createEngine();
    engine.startRun();
    const tile = firstPending(engine);
    advanceTo(engine, tile.hitAt);

    const result = engine.tap(tile.lane);
    expect(result).toMatchObject({
      kind: 'hit',
      judgment: 'perfect',
      gained: 120,
      multiplier: 1,
      combo: 1,
      score: 120,
    });
    expect(engine.tiles.some((item) => item.id === tile.id)).toBe(false);
    expect(engine.hits).toBe(1);
    expect(engine.perfects).toBe(1);
  });

  it('keeps the perfect window boundary exact and grades just outside it as good', () => {
    const engine = createEngine();
    engine.startRun();
    const first = firstPending(engine);
    advanceTo(engine, first.hitAt - PERFECT_WINDOW_MS);
    expect(engine.tap(first.lane)).toMatchObject({ kind: 'hit', judgment: 'perfect' });

    const engine2 = createEngine();
    engine2.startRun();
    const second = firstPending(engine2);
    advanceTo(engine2, second.hitAt - PERFECT_WINDOW_MS - 0.5);
    expect(engine2.tap(second.lane)).toMatchObject({
      kind: 'hit',
      judgment: 'good',
      gained: 80,
    });
  });

  it('accepts taps inside the good window on both sides', () => {
    const early = createEngine();
    early.startRun();
    const earlyTile = firstPending(early);
    advanceTo(early, earlyTile.hitAt - GOOD_WINDOW_MS);
    expect(early.tap(earlyTile.lane)).toMatchObject({ kind: 'hit', judgment: 'good' });

    const late = createEngine();
    late.startRun();
    const lateTile = firstPending(late);
    advanceTo(late, lateTile.hitAt + GOOD_WINDOW_MS);
    expect(late.tap(lateTile.lane)).toMatchObject({ kind: 'hit', judgment: 'good' });
  });

  it('counts a tap before the window as a wrong tap and keeps the tile pending', () => {
    const engine = createEngine();
    engine.startRun();
    const tile = firstPending(engine);
    advanceTo(engine, tile.hitAt - GOOD_WINDOW_MS - 100);

    const result = engine.tap(tile.lane);
    expect(result).toMatchObject({ kind: 'wrong', reason: 'early', lives: MAX_LIVES - 1 });
    expect(engine.tiles.some((item) => item.id === tile.id)).toBe(true);
    expect(engine.wrongTaps).toBe(1);
  });

  it('counts a tap on an empty lane as a wrong tap', () => {
    const engine = createEngine(0.31);
    engine.startRun();
    const tile = firstPending(engine);
    const emptyLane = (tile.lane + 1) % LANE_COUNT;

    expect(engine.tap(emptyLane)).toMatchObject({
      kind: 'wrong',
      reason: 'empty',
      lives: MAX_LIVES - 1,
    });
  });

  it('treats a tap on an overdue tile as a miss instead of a second penalty', () => {
    const engine = createEngine();
    engine.startRun();
    const now = engine.nowMs;
    engine.tiles.push({
      id: 999,
      lane: 2,
      hitAt: now - GOOD_WINDOW_MS - 10,
      spawnAt: now - 3000,
      travelMs: 2000,
      state: 'pending',
      judgment: null,
    });

    const result = engine.tap(2);
    expect(result).toMatchObject({ kind: 'miss', reason: 'late', lives: MAX_LIVES - 1 });
    expect(engine.misses).toBe(1);
    expect(engine.wrongTaps).toBe(0);
    expect(engine.tiles.some((item) => item.id === 999)).toBe(false);
  });

  it('ignores invalid lanes, idle taps and taps after the run finished', () => {
    const engine = createEngine();
    expect(engine.tap(0)).toMatchObject({ kind: 'ignored', reason: 'not-playing' });

    engine.startRun();
    expect(engine.tap(-1)).toMatchObject({ kind: 'ignored', reason: 'invalid-lane' });
    expect(engine.tap(LANE_COUNT)).toMatchObject({ kind: 'ignored', reason: 'invalid-lane' });

    engine.lives = 1;
    engine.tap((firstPending(engine).lane + 1) % LANE_COUNT);
    expect(engine.phase).toBe('finished');
    expect(engine.tap(0)).toMatchObject({ kind: 'ignored', reason: 'not-playing' });
  });
});

describe('combo, multiplier and lives', () => {
  it('maps combos to the 1×–5× ladder', () => {
    expect(comboMultiplier(0)).toBe(1);
    expect(comboMultiplier(MULTIPLIER_STEP - 1)).toBe(1);
    expect(comboMultiplier(MULTIPLIER_STEP)).toBe(2);
    expect(comboMultiplier(MULTIPLIER_STEP * 2)).toBe(3);
    expect(comboMultiplier(MULTIPLIER_STEP * 3)).toBe(4);
    expect(comboMultiplier(MULTIPLIER_STEP * 4)).toBe(5);
    expect(comboMultiplier(999)).toBe(MAX_MULTIPLIER);
    expect(comboMultiplier(-5)).toBe(1);
  });

  it('applies the multiplier earned before a hit and tracks the best combo', () => {
    const engine = createEngine(0.31);
    engine.startRun();

    for (let index = 0; index < 11; index += 1) {
      const tile = firstPending(engine);
      advanceTo(engine, tile.hitAt);
      expect(engine.tap(tile.lane).kind).toBe('hit');
    }

    // Ten 1× perfects (1200) plus the first 2× perfect (240).
    expect(engine.score).toBe(10 * 120 + 240);
    expect(engine.combo).toBe(11);
    expect(engine.bestCombo).toBe(11);
    expect(engine.currentMultiplier).toBe(2);
  });

  it('resets the combo on a missed tile but remembers the best combo', () => {
    const engine = createEngine(0.31);
    engine.startRun();
    const first = firstPending(engine);
    advanceTo(engine, first.hitAt);
    engine.tap(first.lane);
    expect(engine.combo).toBe(1);

    const next = firstPending(engine);
    const outcome = advanceTo(engine, next.hitAt + GOOD_WINDOW_MS + 10);
    expect(outcome.missed).toHaveLength(1);
    expect(engine.combo).toBe(0);
    expect(engine.bestCombo).toBe(1);
    expect(engine.lives).toBe(MAX_LIVES - 1);
    expect(engine.misses).toBe(1);
  });

  it('resets the combo on a wrong tap', () => {
    const engine = createEngine(0.31);
    engine.startRun();
    const first = firstPending(engine);
    advanceTo(engine, first.hitAt);
    engine.tap(first.lane);

    const next = firstPending(engine);
    const result = engine.tap(next.lane);
    expect(result).toMatchObject({ kind: 'wrong', reason: 'early', lives: MAX_LIVES - 1 });
    expect(engine.combo).toBe(0);
  });

  it('retires missed tiles and reaches zero lives after three mistakes', () => {
    const engine = createEngine(0.31);
    engine.startRun();

    let outcome: AdvanceResult = { spawned: 0, missed: [], finished: false };
    let guard = 0;
    while (engine.phase === 'playing' && guard < 2000) {
      outcome = engine.advance(20);
      guard += 1;
    }

    expect(outcome.finished).toBe(true);
    expect(engine.phase).toBe('finished');
    expect(engine.lives).toBe(0);
    expect(engine.misses).toBeGreaterThanOrEqual(MAX_LIVES);
    expect(engine.tiles).toHaveLength(0);
    engine.advance(5000);
    expect(engine.nowMs).toBeLessThan(10_000);
  });

  it('freezes the clock and input while paused and resumes cleanly', () => {
    const engine = createEngine();
    engine.startRun();
    advanceTo(engine, 500);
    const frozenAt = engine.nowMs;
    const tile = firstPending(engine);

    expect(engine.pause()).toBe(true);
    expect(engine.tap(tile.lane)).toMatchObject({ kind: 'ignored', reason: 'not-playing' });
    expect(engine.advance(2000)).toEqual({ spawned: 0, missed: [], finished: false });
    expect(engine.nowMs).toBe(frozenAt);

    expect(engine.resume()).toBe(true);
    engine.advance(100);
    expect(engine.nowMs).toBe(frozenAt + 100);
    expect(engine.phase).toBe('playing');
  });

  it('resets every stat back to the start screen', () => {
    const engine = createEngine();
    engine.startRun();
    engine.lives = 1;
    engine.tap(0);
    expect(engine.phase).toBe('finished');

    engine.reset();
    expect(engine.phase).toBe('idle');
    expect(engine.lives).toBe(MAX_LIVES);
    expect(engine.score).toBe(0);
    expect(engine.combo).toBe(0);
    expect(engine.bestCombo).toBe(0);
    expect(engine.misses).toBe(0);
    expect(engine.tiles).toHaveLength(0);
    expect(engine.nowMs).toBe(0);
  });
});

describe('best record storage helpers', () => {
  it('sanitizes corrupt and legacy payloads into a clean record', () => {
    expect(sanitizeBestRecord(null)).toEqual(EMPTY_BEST);
    expect(sanitizeBestRecord('nope')).toEqual(EMPTY_BEST);
    expect(sanitizeBestRecord([1, 2])).toEqual(EMPTY_BEST);
    expect(
      sanitizeBestRecord({
        bestScore: -10,
        bestCombo: 7.9,
        runs: '3',
        totalHits: 4,
        totalPerfects: 99,
        extra: true,
      }),
    ).toEqual({
      bestScore: 0,
      bestCombo: 7,
      runs: 0,
      totalHits: 4,
      totalPerfects: 4,
    });
  });

  it('merges a first run and flags both records', () => {
    const update = mergeBestRecord(null, { score: 500, combo: 12, hits: 8, perfects: 3 });
    expect(update.record).toEqual({
      bestScore: 500,
      bestCombo: 12,
      runs: 1,
      totalHits: 8,
      totalPerfects: 3,
    });
    expect(update.newBestScore).toBe(true);
    expect(update.newBestCombo).toBe(true);
  });

  it('keeps the highest values while accumulating run statistics', () => {
    const previous = { bestScore: 900, bestCombo: 20, runs: 3, totalHits: 30, totalPerfects: 12 };
    const update = mergeBestRecord(previous, { score: 400, combo: 8, hits: 6, perfects: 2 });

    expect(update.record).toEqual({
      bestScore: 900,
      bestCombo: 20,
      runs: 4,
      totalHits: 36,
      totalPerfects: 14,
    });
    expect(update.newBestScore).toBe(false);
    expect(update.newBestCombo).toBe(false);
  });

  it('detects a new combo record without a new score record', () => {
    const update = mergeBestRecord(
      { bestScore: 900, bestCombo: 10, runs: 1, totalHits: 5, totalPerfects: 5 },
      { score: 200, combo: 11, hits: 4, perfects: 4 },
    );
    expect(update.newBestScore).toBe(false);
    expect(update.newBestCombo).toBe(true);
    expect(update.record.bestScore).toBe(900);
    expect(update.record.bestCombo).toBe(11);
  });
});
