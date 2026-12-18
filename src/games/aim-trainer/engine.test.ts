import { describe, expect, it } from 'vitest';
import { mulberry32 } from '../../test/helpers';
import {
  AVOID_DISTANCE_FACTOR,
  BASE_HIT_POINTS,
  BURST_TARGET_COUNT,
  COMBO_STEP,
  COUNTDOWN_MS,
  COUNTDOWN_STEPS,
  COUNTDOWN_STEP_MS,
  DEFAULT_FIELD_HEIGHT,
  DEFAULT_FIELD_WIDTH,
  DEFAULT_MODE,
  DEFAULT_SIZE,
  LARGE_RADIUS,
  MAX_MULTIPLIER,
  MAX_STORED_SCORE,
  MEDIUM_RADIUS,
  MIN_FIELD_SIZE,
  MIN_SHRINK_RATIO,
  MODES,
  MODE_LABELS,
  MODE_ORDER,
  PRECISION_LIFETIME_MS,
  PRECISION_SHRINK_MS,
  RECORDS_KEY,
  ROUND_DURATION_MS,
  SAFE_MARGIN_BOTTOM,
  SAFE_MARGIN_TOP,
  SAFE_MARGIN_X,
  SETTINGS_KEY,
  SIZE_LABELS,
  SMALL_RADIUS,
  SWITCH_DECOY_LIFETIME_MS,
  SWITCH_HOT_LIFETIME_MS,
  TARGET_GAP,
  TARGET_SIZE_ORDER,
  WRONG_PENALTY,
  AimEngine,
  accuracyPercent,
  comboMultiplier,
  emptyRecordBook,
  isModeId,
  isTargetSizeId,
  radiusForTarget,
  recordRun,
  sanitizeModeRecord,
  sanitizeRecordBook,
  sanitizeSettings,
  targetRadiusFor,
  type AimEvent,
  type AimEngineOptions,
  type FieldSize,
  type FireOutcome,
  type ModeId,
  type Target,
  type TargetSizeId,
} from './engine';

const PORTRAIT: FieldSize = { width: 304, height: 504 };
const LANDSCAPE: FieldSize = { width: 828, height: 326 };
const DESKTOP: FieldSize = { width: 936, height: 720 };
const FIELDS: FieldSize[] = [PORTRAIT, LANDSCAPE, DESKTOP];

function createEngine(
  options: AimEngineOptions & { seed?: number; field?: FieldSize } = {},
): AimEngine {
  const { seed = 1, ...rest } = options;
  return new AimEngine({ rng: mulberry32(seed), ...rest });
}

/** Starts a run and skips the countdown so the engine is playing with initial targets. */
function startPlaying(engine: AimEngine): AimEvent[] {
  expect(engine.start()).toBe(true);
  return engine.update(COUNTDOWN_MS);
}

function expectInsideSafeArea(target: Target, field: FieldSize): void {
  expect(target.x).toBeGreaterThanOrEqual(SAFE_MARGIN_X + target.baseRadius - 1e-6);
  expect(target.x).toBeLessThanOrEqual(field.width - SAFE_MARGIN_X - target.baseRadius + 1e-6);
  expect(target.y).toBeGreaterThanOrEqual(SAFE_MARGIN_TOP + target.baseRadius - 1e-6);
  expect(target.y).toBeLessThanOrEqual(
    field.height - SAFE_MARGIN_BOTTOM - target.baseRadius + 1e-6,
  );
}

function expectNoOverlap(targets: readonly Target[]): void {
  for (let i = 0; i < targets.length; i += 1) {
    for (let j = i + 1; j < targets.length; j += 1) {
      const a = targets[i]!;
      const b = targets[j]!;
      const distance = Math.hypot(a.x - b.x, a.y - b.y);
      expect(distance).toBeGreaterThanOrEqual(a.baseRadius + b.baseRadius + TARGET_GAP - 1e-6);
    }
  }
}

function distanceBetween(a: { x: number; y: number }, b: { x: number; y: number }): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

function hitTarget(engine: AimEngine, target: Target): FireOutcome {
  return engine.fire(target.x, target.y);
}

function centerHit(engine: AimEngine): Extract<FireOutcome, { kind: 'hit' }> {
  const target = engine.targets.find((candidate) => candidate.kind === 'hot') ?? engine.targets[0]!;
  const outcome = hitTarget(engine, target);
  expect(outcome.kind).toBe('hit');
  return outcome as Extract<FireOutcome, { kind: 'hit' }>;
}

describe('aim-trainer helpers', () => {
  it('exposes valid storage keys, modes and sizes', () => {
    expect(SETTINGS_KEY).toBe('settings');
    expect(RECORDS_KEY).toBe('records');
    expect(MODE_ORDER).toEqual(['burst', 'precision', 'switch']);
    expect(TARGET_SIZE_ORDER).toEqual(['small', 'medium', 'large']);
    expect(isModeId('burst')).toBe(true);
    expect(isModeId('nope')).toBe(false);
    expect(isModeId(null)).toBe(false);
    expect(isTargetSizeId('large')).toBe(true);
    expect(isTargetSizeId(42)).toBe(false);
    for (const mode of MODE_ORDER) {
      expect(MODES[mode].targetCount).toBeGreaterThan(0);
      expect(MODES[mode].rules.length).toBeGreaterThanOrEqual(2);
      expect(MODE_LABELS[mode].length).toBeGreaterThan(0);
    }
    for (const size of TARGET_SIZE_ORDER) expect(SIZE_LABELS[size].length).toBeGreaterThan(0);
  });

  it('computes combo multipliers with a ×4 cap', () => {
    expect(comboMultiplier(0)).toBe(1);
    expect(comboMultiplier(-3)).toBe(1);
    expect(comboMultiplier(Number.NaN)).toBe(1);
    expect(comboMultiplier(1)).toBe(1);
    expect(comboMultiplier(COMBO_STEP)).toBe(1);
    expect(comboMultiplier(COMBO_STEP + 1)).toBe(2);
    expect(comboMultiplier(8)).toBe(2);
    expect(comboMultiplier(9)).toBe(3);
    expect(comboMultiplier(12)).toBe(3);
    expect(comboMultiplier(13)).toBe(4);
    expect(comboMultiplier(400)).toBe(MAX_MULTIPLIER);
  });

  it('computes accuracy percentages with one decimal and safe defaults', () => {
    expect(accuracyPercent(0, 0, 0)).toBe(0);
    expect(accuracyPercent(3, 1, 0)).toBe(75);
    expect(accuracyPercent(1, 2, 0)).toBe(33.3);
    expect(accuracyPercent(2, 1, 0)).toBe(66.7);
    expect(accuracyPercent(5, 0, 0)).toBe(100);
    expect(accuracyPercent(1, 1, 1)).toBe(33.3);
    expect(accuracyPercent(-5, 0, 0)).toBe(0);
    expect(accuracyPercent(Number.NaN, 2, 0)).toBe(0);
  });

  it('scales target radius with field size inside 0.85–1.35 and keeps size order', () => {
    const at600 = targetRadiusFor({ width: 600, height: 600 }, 'medium');
    expect(at600).toBe(MEDIUM_RADIUS);
    expect(targetRadiusFor({ width: 600, height: 600 }, 'small')).toBe(SMALL_RADIUS);
    expect(targetRadiusFor({ width: 600, height: 600 }, 'large')).toBe(LARGE_RADIUS);

    const tiny = targetRadiusFor(PORTRAIT, 'medium');
    expect(tiny).toBeCloseTo(MEDIUM_RADIUS * 0.85, 5);
    const huge = targetRadiusFor({ width: 2000, height: 1400 }, 'medium');
    expect(huge).toBeCloseTo(MEDIUM_RADIUS * 1.35, 5);

    for (const field of FIELDS) {
      const small = targetRadiusFor(field, 'small');
      const medium = targetRadiusFor(field, 'medium');
      const large = targetRadiusFor(field, 'large');
      expect(small).toBeLessThan(medium);
      expect(medium).toBeLessThan(large);
    }
    // Invalid field / size never throws and falls back to defaults.
    expect(targetRadiusFor({ width: -5, height: Number.NaN }, 'medium')).toBe(MEDIUM_RADIUS);
    expect(targetRadiusFor({ width: 600, height: 600 }, 'gigantic' as TargetSizeId)).toBe(
      MEDIUM_RADIUS,
    );
  });

  it('computes shrinking radii for timed modes', () => {
    const base: Target = {
      id: 1,
      x: 0,
      y: 0,
      kind: 'hot',
      baseRadius: 30,
      radius: 30,
      spawnedAt: 100,
      ttlMs: PRECISION_LIFETIME_MS,
      expiresAt: 100 + PRECISION_LIFETIME_MS,
    };
    expect(radiusForTarget(base, 'precision', 100)).toBeCloseTo(30, 6);
    expect(radiusForTarget(base, 'precision', 100 + PRECISION_SHRINK_MS / 2)).toBeCloseTo(
      30 * (1 - (1 - MIN_SHRINK_RATIO) * 0.5),
      6,
    );
    expect(radiusForTarget(base, 'precision', 100 + PRECISION_SHRINK_MS)).toBeCloseTo(
      30 * MIN_SHRINK_RATIO,
      6,
    );
    expect(radiusForTarget(base, 'precision', 9999)).toBeCloseTo(30 * MIN_SHRINK_RATIO, 6);
    // Burst mode never shrinks.
    expect(radiusForTarget(base, 'burst', 9999)).toBe(30);

    const switchHot: Target = {
      ...base,
      ttlMs: SWITCH_HOT_LIFETIME_MS,
      expiresAt: 100 + SWITCH_HOT_LIFETIME_MS,
      kind: 'hot',
    };
    const switchDecoy: Target = { ...switchHot, kind: 'decoy' };
    expect(radiusForTarget(switchHot, 'switch', 100 + SWITCH_HOT_LIFETIME_MS)).toBeLessThan(30);
    expect(radiusForTarget(switchDecoy, 'switch', 5000)).toBe(30);
  });

  it('sanitizes settings and falls back to defaults on corrupt data', () => {
    expect(sanitizeSettings(null)).toEqual({ mode: DEFAULT_MODE, size: DEFAULT_SIZE });
    expect(sanitizeSettings('garbage')).toEqual({ mode: 'burst', size: 'medium' });
    expect(sanitizeSettings([1, 2, 3])).toEqual({ mode: 'burst', size: 'medium' });
    expect(sanitizeSettings({ mode: 'precision', size: 'large' })).toEqual({
      mode: 'precision',
      size: 'large',
    });
    expect(sanitizeSettings({ mode: 'precision', size: 'huge' })).toEqual({
      mode: 'precision',
      size: 'medium',
    });
    expect(sanitizeSettings({ mode: 7, size: 'small' })).toEqual({
      mode: 'burst',
      size: 'small',
    });
  });
});

describe('aim-trainer records', () => {
  it('builds an empty record book with all three modes', () => {
    const book = emptyRecordBook();
    expect(Object.keys(book).sort()).toEqual(['burst', 'precision', 'switch']);
    for (const mode of MODE_ORDER) {
      expect(book[mode]).toEqual({ bestScore: 0, bestAccuracy: 0, maxCombo: 0 });
    }
  });

  it('sanitizes corrupt record data field by field', () => {
    expect(sanitizeModeRecord(null)).toEqual({ bestScore: 0, bestAccuracy: 0, maxCombo: 0 });
    expect(sanitizeModeRecord('oops')).toEqual({ bestScore: 0, bestAccuracy: 0, maxCombo: 0 });
    expect(sanitizeModeRecord([1, 2])).toEqual({ bestScore: 0, bestAccuracy: 0, maxCombo: 0 });

    const cleaned = sanitizeModeRecord({
      bestScore: 1234.9,
      bestAccuracy: 87.654,
      maxCombo: 17.8,
    });
    expect(cleaned).toEqual({ bestScore: 1234, bestAccuracy: 87.7, maxCombo: 17 });

    expect(
      sanitizeModeRecord({ bestScore: '999', bestAccuracy: Number.NaN, maxCombo: -4 }),
    ).toEqual({ bestScore: 0, bestAccuracy: 0, maxCombo: 0 });
    expect(
      sanitizeModeRecord({
        bestScore: Number.POSITIVE_INFINITY,
        bestAccuracy: 250,
        maxCombo: 1e12,
      }),
    ).toEqual({ bestScore: 0, bestAccuracy: 100, maxCombo: 99_999 });
    expect(sanitizeModeRecord({ bestScore: MAX_STORED_SCORE * 10 })).toEqual({
      bestScore: MAX_STORED_SCORE,
      bestAccuracy: 0,
      maxCombo: 0,
    });
  });

  it('sanitizes whole books and ignores unknown modes or shapes', () => {
    for (const raw of [null, undefined, 'x', 42, [1, 2, 3], true]) {
      expect(sanitizeRecordBook(raw)).toEqual(emptyRecordBook());
    }
    const book = sanitizeRecordBook({
      burst: { bestScore: 4200, bestAccuracy: 91.2, maxCombo: 22 },
      precision: { bestScore: 'bad', bestAccuracy: 80, maxCombo: null },
      unknown: { bestScore: 99999 },
    });
    expect(book.burst).toEqual({ bestScore: 4200, bestAccuracy: 91.2, maxCombo: 22 });
    expect(book.precision).toEqual({ bestScore: 0, bestAccuracy: 80, maxCombo: 0 });
    expect(book.switch).toEqual({ bestScore: 0, bestAccuracy: 0, maxCombo: 0 });
    expect(Object.keys(book).sort()).toEqual(['burst', 'precision', 'switch']);
  });

  it('records new bests per mode without mutating the previous book', () => {
    const original = emptyRecordBook();
    const first = recordRun(original, {
      mode: 'burst',
      score: 1500,
      hits: 9,
      misses: 1,
      wrongs: 0,
      maxCombo: 9,
    });
    expect(first.newBestScore).toBe(true);
    expect(first.newBestAccuracy).toBe(true);
    expect(first.newMaxCombo).toBe(true);
    expect(first.record).toEqual({ bestScore: 1500, bestAccuracy: 90, maxCombo: 9 });
    expect(first.book.burst.bestScore).toBe(1500);
    // Input book untouched, other modes untouched.
    expect(original.burst.bestScore).toBe(0);
    expect(first.book.precision.bestScore).toBe(0);

    // Equal or lower results are not new records, but missing metrics still update.
    const second = recordRun(first.book, {
      mode: 'burst',
      score: 1500,
      hits: 4,
      misses: 0,
      wrongs: 0,
      maxCombo: 4,
    });
    expect(second.newBestScore).toBe(false);
    expect(second.newBestAccuracy).toBe(true);
    expect(second.newMaxCombo).toBe(false);
    expect(second.record).toEqual({ bestScore: 1500, bestAccuracy: 100, maxCombo: 9 });

    const third = recordRun(second.book, {
      mode: 'burst',
      score: 800,
      hits: 2,
      misses: 3,
      wrongs: 0,
      maxCombo: 2,
    });
    expect(third.newBestScore).toBe(false);
    expect(third.newBestAccuracy).toBe(false);
    expect(third.newMaxCombo).toBe(false);
    expect(third.record).toEqual({ bestScore: 1500, bestAccuracy: 100, maxCombo: 9 });

    // Other modes keep independent records.
    const fourth = recordRun(third.book, {
      mode: 'switch',
      score: 640,
      hits: 4,
      misses: 0,
      wrongs: 1,
      maxCombo: 3,
    });
    expect(fourth.newBestScore).toBe(true);
    expect(fourth.record).toEqual({ bestScore: 640, bestAccuracy: 80, maxCombo: 3 });
    expect(fourth.book.burst.bestScore).toBe(1500);
    expect(fourth.book.precision.bestScore).toBe(0);
  });

  it('never treats zero scores or zero-shot runs as new records', () => {
    const zero = recordRun(null, {
      mode: 'precision',
      score: 0,
      hits: 0,
      misses: 0,
      wrongs: 0,
      maxCombo: 0,
    });
    expect(zero.newBestScore).toBe(false);
    expect(zero.newBestAccuracy).toBe(false);
    expect(zero.newMaxCombo).toBe(false);
    expect(zero.record).toEqual({ bestScore: 0, bestAccuracy: 0, maxCombo: 0 });

    const allMiss = recordRun(zero.book, {
      mode: 'precision',
      score: 0,
      hits: 0,
      misses: 4,
      wrongs: 0,
      maxCombo: 0,
    });
    expect(allMiss.newBestScore).toBe(false);
    expect(allMiss.newBestAccuracy).toBe(false);
    expect(allMiss.record.bestAccuracy).toBe(0);

    const almost = recordRun(allMiss.book, {
      mode: 'precision',
      score: 100,
      hits: 1,
      misses: 1,
      wrongs: 0,
      maxCombo: 1,
    });
    expect(almost.newBestScore).toBe(true);
    expect(almost.newBestAccuracy).toBe(true);
    expect(almost.newMaxCombo).toBe(true);
    expect(almost.record).toEqual({ bestScore: 100, bestAccuracy: 50, maxCombo: 1 });
  });

  it('sanitizes corrupt input books while recording', () => {
    const outcome = recordRun('corrupt', {
      mode: 'burst',
      score: 300,
      hits: 3,
      misses: 0,
      wrongs: 0,
      maxCombo: 3,
    });
    expect(outcome.book.burst).toEqual({ bestScore: 300, bestAccuracy: 100, maxCombo: 3 });
    expect(outcome.book.precision).toEqual({ bestScore: 0, bestAccuracy: 0, maxCombo: 0 });
    expect(outcome.newBestScore).toBe(true);
  });
});

describe('aim-trainer engine construction and spawning', () => {
  it('starts idle with full time and default settings', () => {
    const engine = new AimEngine();
    expect(engine.status).toBe('idle');
    expect(engine.mode).toBe(DEFAULT_MODE);
    expect(engine.size).toBe(DEFAULT_SIZE);
    expect(engine.timeLeft).toBe(ROUND_DURATION_MS);
    expect(engine.timeRatio).toBe(1);
    expect(engine.targets).toEqual([]);
    expect(engine.countdownStep).toBe(0);
    expect(engine.result).toBeNull();
    expect(engine.averageReactionMs).toBeNull();
    expect(engine.field).toEqual({ width: DEFAULT_FIELD_WIDTH, height: DEFAULT_FIELD_HEIGHT });
  });

  it('clamps invalid constructor options safely', () => {
    const engine = new AimEngine({
      field: { width: 10, height: Number.NaN },
      mode: 'nope' as ModeId,
      size: 'xxl' as TargetSizeId,
    });
    expect(engine.mode).toBe(DEFAULT_MODE);
    expect(engine.size).toBe(DEFAULT_SIZE);
    expect(engine.field.width).toBe(MIN_FIELD_SIZE);
    expect(engine.field.height).toBe(DEFAULT_FIELD_HEIGHT);
  });

  it('only accepts fire in playing state and reports the right noop reason', () => {
    const engine = createEngine();
    expect(engine.fire(10, 10)).toEqual({ kind: 'noop', reason: 'idle' });
    expect(engine.start()).toBe(true);
    expect(engine.fire(10, 10)).toEqual({ kind: 'noop', reason: 'countdown' });
    expect(engine.misses).toBe(0);
    expect(engine.shots).toBe(0);
    engine.update(COUNTDOWN_MS);
    expect(engine.fire(Number.NaN, 10)).toEqual({ kind: 'noop', reason: 'invalid' });
    expect(engine.fire(10, Number.POSITIVE_INFINITY)).toEqual({ kind: 'noop', reason: 'invalid' });
    engine.pause();
    expect(engine.fire(10, 10)).toEqual({ kind: 'noop', reason: 'paused' });
    engine.resume();
    engine.update(ROUND_DURATION_MS);
    expect(engine.status).toBe('finished');
    expect(engine.fire(10, 10)).toEqual({ kind: 'noop', reason: 'finished' });
  });

  it('spawns the documented target counts and kinds for each mode', () => {
    for (const mode of MODE_ORDER) {
      const engine = createEngine({ mode, field: PORTRAIT });
      const events = startPlaying(engine);
      expect(events.map((event) => event.type)).toEqual(['go']);
      expect(engine.status).toBe('playing');
      const spec = MODES[mode];
      expect(engine.targets).toHaveLength(spec.targetCount);
      if (mode === 'burst') {
        expect(engine.targets.every((target) => target.kind === 'hot')).toBe(true);
        expect(engine.targets).toHaveLength(BURST_TARGET_COUNT);
      } else if (mode === 'precision') {
        expect(engine.targets).toHaveLength(1);
        expect(engine.targets[0]!.kind).toBe('hot');
      } else {
        expect(engine.targets).toHaveLength(3);
        expect(
          engine.targets.filter((target) => target.kind === 'hot').length,
        ).toBeGreaterThanOrEqual(1);
        expect(
          engine.targets.filter((target) => target.kind === 'decoy').length,
        ).toBeGreaterThanOrEqual(1);
      }
    }
  });

  it.each(FIELDS)(
    'keeps initial targets inside the safe area and non-overlapping (%o)',
    (field) => {
      for (const mode of MODE_ORDER) {
        for (const size of TARGET_SIZE_ORDER) {
          for (let seed = 1; seed <= 6; seed += 1) {
            const engine = createEngine({ mode, size, seed, field });
            startPlaying(engine);
            for (const target of engine.targets) {
              expectInsideSafeArea(target, field);
              expect(target.baseRadius).toBe(targetRadiusFor(field, size));
              expect(target.radius).toBeCloseTo(target.baseRadius, 6);
            }
            expectNoOverlap(engine.targets);
          }
        }
      }
    },
  );

  it('always spawns initial targets with target-specific lifetimes', () => {
    const burst = createEngine({ mode: 'burst', field: PORTRAIT });
    startPlaying(burst);
    for (const target of burst.targets) {
      expect(target.ttlMs).toBeNull();
      expect(target.expiresAt).toBeNull();
      expect(target.spawnedAt).toBe(0);
    }

    const precision = createEngine({ mode: 'precision', field: PORTRAIT });
    startPlaying(precision);
    expect(precision.targets[0]!.ttlMs).toBe(PRECISION_LIFETIME_MS);
    expect(precision.targets[0]!.expiresAt).toBe(PRECISION_LIFETIME_MS);

    const sw = createEngine({ mode: 'switch', field: PORTRAIT });
    startPlaying(sw);
    for (const target of sw.targets) {
      expect(target.ttlMs).toBe(
        target.kind === 'hot' ? SWITCH_HOT_LIFETIME_MS : SWITCH_DECOY_LIFETIME_MS,
      );
      expect(target.expiresAt).toBe(target.ttlMs);
    }
  });

  it('is deterministic for the same rng and varies with a different seed', () => {
    const first = createEngine({ seed: 1234, mode: 'burst', field: DESKTOP });
    const second = createEngine({ seed: 1234, mode: 'burst', field: DESKTOP });
    const other = createEngine({ seed: 999, mode: 'burst', field: DESKTOP });
    startPlaying(first);
    startPlaying(second);
    startPlaying(other);
    expect(first.targets.map((t) => [t.x, t.y])).toEqual(second.targets.map((t) => [t.x, t.y]));
    expect(first.targets.map((t) => [t.x, t.y])).not.toEqual(other.targets.map((t) => [t.x, t.y]));
  });

  it('keeps replacements clear of remaining targets and the previous position', () => {
    for (const mode of MODE_ORDER) {
      for (const field of FIELDS) {
        const engine = createEngine({ mode, seed: 7, field });
        startPlaying(engine);
        for (let step = 0; step < 12; step += 1) {
          const hot = engine.targets.find((target) => target.kind === 'hot');
          expect(hot).toBeDefined();
          if (!hot) break;
          const previous = { x: hot.x, y: hot.y };
          const radius = hot.baseRadius;
          const outcome = hitTarget(engine, hot);
          expect(outcome.kind).toBe('hit');
          const replaced = (outcome as Extract<FireOutcome, { kind: 'hit' }>).replaced;
          expect(replaced).not.toBeNull();
          if (!replaced) break;
          expect(distanceBetween(replaced, previous)).toBeGreaterThanOrEqual(
            radius * AVOID_DISTANCE_FACTOR - 1e-6,
          );
          const count = MODES[mode].targetCount;
          expect(engine.targets).toHaveLength(count);
          for (const target of engine.targets) expectInsideSafeArea(target, field);
          expectNoOverlap(engine.targets);
        }
      }
    }
  });

  it('replaces precision targets somewhere else after each hit and expiry', () => {
    const engine = createEngine({ mode: 'precision', seed: 21, field: LANDSCAPE });
    startPlaying(engine);
    for (let step = 0; step < 10; step += 1) {
      const current = engine.targets[0]!;
      const previous = { x: current.x, y: current.y };
      if (step % 2 === 0) {
        const outcome = hitTarget(engine, current);
        expect(outcome.kind).toBe('hit');
        const replaced = engine.targets[0]!;
        expect(replaced.id).not.toBe(current.id);
        expect(distanceBetween(replaced, previous)).toBeGreaterThanOrEqual(
          current.baseRadius * AVOID_DISTANCE_FACTOR - 1e-6,
        );
      } else {
        engine.update(PRECISION_LIFETIME_MS);
        const replaced = engine.targets[0]!;
        expect(replaced.id).not.toBe(current.id);
        expect(distanceBetween(replaced, previous)).toBeGreaterThanOrEqual(
          current.baseRadius * AVOID_DISTANCE_FACTOR - 1e-6,
        );
      }
      expectInsideSafeArea(engine.targets[0]!, LANDSCAPE);
    }
  });

  it('uses bigger radii for bigger target sizes in the same field', () => {
    const draw = (size: TargetSizeId): number => {
      const engine = createEngine({ mode: 'burst', size, field: PORTRAIT, seed: 3 });
      startPlaying(engine);
      return engine.targets[0]!.baseRadius;
    };
    expect(draw('small')).toBeLessThan(draw('medium'));
    expect(draw('medium')).toBeLessThan(draw('large'));
  });
});

describe('aim-trainer state machine and timing', () => {
  it('walks countdown 3-2-1 with tick events and starts on the exact boundary', () => {
    const engine = createEngine({ field: PORTRAIT });
    expect(engine.start()).toBe(true);
    expect(engine.status).toBe('countdown');
    expect(engine.countdownStep).toBe(COUNTDOWN_STEPS);
    expect(engine.timeLeft).toBe(ROUND_DURATION_MS);
    expect(engine.targets).toEqual([]);

    const second = engine.update(COUNTDOWN_STEP_MS);
    expect(second).toEqual([{ type: 'countdown', step: 2 }]);
    expect(engine.countdownStep).toBe(2);
    expect(engine.status).toBe('countdown');

    const first = engine.update(COUNTDOWN_STEP_MS);
    expect(first).toEqual([{ type: 'countdown', step: 1 }]);
    expect(engine.countdownStep).toBe(1);

    const go = engine.update(COUNTDOWN_STEP_MS);
    expect(go.map((event) => event.type)).toEqual(['go']);
    expect(engine.status).toBe('playing');
    expect(engine.countdownStep).toBe(0);
    expect(engine.timeLeft).toBe(ROUND_DURATION_MS);
    expect(engine.playElapsedMs).toBe(0);
    expect(engine.targets.length).toBeGreaterThan(0);
  });

  it('ignores zero, negative and non-finite update deltas', () => {
    const engine = createEngine({ field: PORTRAIT });
    engine.start();
    for (const dt of [0, -10, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(engine.update(dt)).toEqual([]);
    }
    expect(engine.countdownRemaining).toBe(COUNTDOWN_MS);
    expect(engine.status).toBe('countdown');
  });

  it('carries leftover delta from countdown into the playing clock', () => {
    const engine = createEngine({ mode: 'precision', field: PORTRAIT });
    engine.start();
    const events = engine.update(COUNTDOWN_MS + 500);
    expect(events.map((event) => event.type)).toEqual(['go']);
    expect(engine.status).toBe('playing');
    expect(engine.timeLeft).toBe(ROUND_DURATION_MS - 500);
    expect(engine.playElapsedMs).toBe(500);
    // Leftover also aged the freshly spawned targets.
    const expectedRadius = radiusForTarget(engine.targets[0]!, engine.mode, 500);
    expect(engine.targets[0]!.radius).toBeCloseTo(expectedRadius, 6);
  });

  it('finishes exactly when the 30-second clock runs out and emits one finish event', () => {
    const engine = createEngine({ mode: 'burst', field: PORTRAIT });
    startPlaying(engine);
    expect(engine.update(ROUND_DURATION_MS - 1).filter((event) => event.type === 'finish')).toEqual(
      [],
    );
    expect(engine.status).toBe('playing');
    const events = engine.update(1);
    expect(events.map((event) => event.type)).toEqual(['finish']);
    expect(engine.status).toBe('finished');
    expect(engine.timeLeft).toBe(0);
    expect(engine.timeRatio).toBe(0);
    const finish = events[0] as Extract<AimEvent, { type: 'finish' }>;
    expect(engine.result).toEqual(finish.result);
    expect(engine.result?.score).toBe(0);
    expect(engine.result?.shots).toBe(0);
    expect(engine.result?.accuracy).toBe(0);
    expect(engine.result?.averageReactionMs).toBeNull();
    expect(engine.update(1000)).toEqual([]);
    expect(engine.fire(10, 10)).toEqual({ kind: 'noop', reason: 'finished' });
  });

  it('start is only allowed from idle or finished; restart works from any state', () => {
    const engine = createEngine({ field: PORTRAIT });
    expect(engine.start()).toBe(true);
    expect(engine.status).toBe('countdown');
    expect(engine.start()).toBe(false);
    engine.update(COUNTDOWN_MS);
    expect(engine.status).toBe('playing');
    expect(engine.start()).toBe(false);
    centerHit(engine);
    expect(engine.score).toBeGreaterThan(0);
    expect(engine.restart()).toBe(true);
    expect(engine.status).toBe('countdown');
    expect(engine.score).toBe(0);
    expect(engine.hits).toBe(0);
    expect(engine.targets).toEqual([]);
    expect(engine.playElapsedMs).toBe(0);
    expect(engine.countdownStep).toBe(COUNTDOWN_STEPS);
    expect(engine.timeLeft).toBe(ROUND_DURATION_MS);

    engine.update(COUNTDOWN_MS);
    engine.update(ROUND_DURATION_MS);
    expect(engine.status).toBe('finished');
    expect(engine.start()).toBe(true);
    expect(engine.status).toBe('countdown');
    expect(engine.result).toBeNull();
  });

  it('reset returns to idle and clears run state', () => {
    const engine = createEngine({ mode: 'precision', field: PORTRAIT });
    startPlaying(engine);
    centerHit(engine);
    engine.reset();
    expect(engine.status).toBe('idle');
    expect(engine.score).toBe(0);
    expect(engine.targets).toEqual([]);
    expect(engine.result).toBeNull();
    expect(engine.timeLeft).toBe(ROUND_DURATION_MS);
    expect(engine.countdownStep).toBe(0);
    expect(engine.mode).toBe('precision');
  });

  it('freezes countdown while paused and resumes where it stopped', () => {
    const engine = createEngine({ field: PORTRAIT });
    engine.start();
    engine.update(500);
    expect(engine.countdownRemaining).toBe(COUNTDOWN_MS - 500);
    expect(engine.countdownStep).toBe(3);
    expect(engine.pause()).toBe(true);
    expect(engine.status).toBe('paused');
    expect(engine.countdownStep).toBe(3);
    expect(engine.update(5000)).toEqual([]);
    expect(engine.countdownRemaining).toBe(COUNTDOWN_MS - 500);
    expect(engine.status).toBe('paused');
    expect(engine.pause()).toBe(false);
    expect(engine.resume()).toBe(true);
    expect(engine.status).toBe('countdown');
    expect(engine.resume()).toBe(false);
    const tick = engine.update(250);
    expect(tick).toEqual([{ type: 'countdown', step: 2 }]);
    const rest = engine.update(1500);
    expect(rest.map((event) => event.type)).toEqual(['go']);
    expect(engine.status).toBe('playing');
  });

  it('freezes targets, clock and input while paused during play', () => {
    const engine = createEngine({ mode: 'burst', field: PORTRAIT });
    startPlaying(engine);
    engine.update(1000);
    expect(engine.playElapsedMs).toBe(1000);
    expect(engine.timeLeft).toBe(ROUND_DURATION_MS - 1000);
    const snapshot = engine.targets.map((target) => ({ id: target.id, x: target.x, y: target.y }));
    expect(engine.pause()).toBe(true);
    expect(engine.status).toBe('paused');
    expect(engine.update(8000)).toEqual([]);
    expect(engine.playElapsedMs).toBe(1000);
    expect(engine.timeLeft).toBe(ROUND_DURATION_MS - 1000);
    expect(engine.fire(5, 5)).toEqual({ kind: 'noop', reason: 'paused' });
    expect(engine.targets.map((target) => ({ id: target.id, x: target.x, y: target.y }))).toEqual(
      snapshot,
    );
    expect(engine.misses).toBe(0);
    expect(engine.resume()).toBe(true);
    expect(engine.status).toBe('playing');
    engine.update(500);
    expect(engine.playElapsedMs).toBe(1500);
    expect(engine.timeLeft).toBe(ROUND_DURATION_MS - 1500);
  });

  it('cannot pause in idle or finished and keeps pause state across restart', () => {
    const engine = createEngine({ field: PORTRAIT });
    expect(engine.pause()).toBe(false);
    expect(engine.resume()).toBe(false);
    startPlaying(engine);
    engine.pause();
    expect(engine.status).toBe('paused');
    expect(engine.restart()).toBe(true);
    expect(engine.status).toBe('countdown');
    expect(engine.pause()).toBe(true);
    engine.resume();
    engine.update(ROUND_DURATION_MS * 2);
    expect(engine.status).toBe('finished');
    expect(engine.pause()).toBe(false);
    expect(engine.resume()).toBe(false);
  });

  it('locks mode and size changes while a run is active', () => {
    const engine = createEngine({ field: PORTRAIT });
    expect(engine.setMode('burst')).toBe(false);
    expect(engine.setSize('medium')).toBe(false);
    expect(engine.setMode('precision')).toBe(true);
    expect(engine.mode).toBe('precision');
    expect(engine.status).toBe('idle');
    expect(engine.setSize('large')).toBe(true);
    expect(engine.size).toBe('large');
    expect(engine.setMode('bogus' as ModeId)).toBe(false);
    expect(engine.setSize('bogus' as TargetSizeId)).toBe(false);

    engine.start();
    expect(engine.setMode('switch')).toBe(false);
    expect(engine.setSize('small')).toBe(false);
    engine.update(COUNTDOWN_MS);
    expect(engine.setMode('switch')).toBe(false);
    expect(engine.setSize('small')).toBe(false);
    engine.pause();
    expect(engine.setMode('switch')).toBe(false);
    expect(engine.setSize('small')).toBe(false);
    engine.resume();
    engine.update(ROUND_DURATION_MS);
    expect(engine.status).toBe('finished');
    // Same mode from finished keeps the result screen untouched.
    expect(engine.setMode('precision')).toBe(false);
    expect(engine.status).toBe('finished');
    expect(engine.setMode('switch')).toBe(true);
    expect(engine.status).toBe('idle');
    expect(engine.mode).toBe('switch');
    expect(engine.size).toBe('large');
    expect(engine.result).toBeNull();
    expect(engine.setSize('small')).toBe(true);
    expect(engine.size).toBe('small');
    expect(engine.status).toBe('idle');
  });

  it('resize recomputes radii and keeps targets inside the new safe area', () => {
    const engine = createEngine({ mode: 'burst', size: 'large', field: DESKTOP });
    startPlaying(engine);
    expect(engine.targets[0]!.baseRadius).toBe(targetRadiusFor(DESKTOP, 'large'));
    engine.resize(PORTRAIT.width, PORTRAIT.height);
    expect(engine.field).toEqual(PORTRAIT);
    for (const target of engine.targets) {
      expect(target.baseRadius).toBe(targetRadiusFor(PORTRAIT, 'large'));
      expectInsideSafeArea(target, PORTRAIT);
    }
    // Invalid sizes are ignored; tiny sizes clamp to MIN_FIELD_SIZE.
    engine.resize(Number.NaN, 500);
    expect(engine.field).toEqual(PORTRAIT);
    engine.resize(10, 10);
    expect(engine.field).toEqual({ width: MIN_FIELD_SIZE, height: MIN_FIELD_SIZE });
    // Resizing while idle simply updates the field.
    engine.reset();
    engine.resize(DESKTOP.width, DESKTOP.height);
    expect(engine.field).toEqual(DESKTOP);
    expect(engine.status).toBe('idle');
  });
});

describe('aim-trainer firing, combo scoring and stats', () => {
  it('burst mode: hitting a target scores, refreshes and keeps three targets', () => {
    const engine = createEngine({ mode: 'burst', field: DESKTOP, seed: 5 });
    startPlaying(engine);
    const target = engine.targets[0]!;
    const outcome = engine.fire(target.x + target.radius * 0.5, target.y - target.radius * 0.3);
    expect(outcome.kind).toBe('hit');
    if (outcome.kind !== 'hit') return;
    expect(outcome.points).toBe(BASE_HIT_POINTS);
    expect(outcome.basePoints).toBe(BASE_HIT_POINTS);
    expect(outcome.combo).toBe(1);
    expect(outcome.maxCombo).toBe(1);
    expect(outcome.multiplier).toBe(1);
    expect(outcome.multiplierUp).toBe(false);
    expect(outcome.reactionMs).toBe(0);
    expect(outcome.replaced).not.toBeNull();
    expect(engine.score).toBe(100);
    expect(engine.hits).toBe(1);
    expect(engine.combo).toBe(1);
    expect(engine.targets).toHaveLength(3);
    expect(engine.targets.some((candidate) => candidate.id === target.id)).toBe(false);
    expect(engine.targets.some((candidate) => candidate.id === outcome.replaced?.id)).toBe(true);
  });

  it('hit testing respects the circle boundary', () => {
    const engine = createEngine({ mode: 'burst', field: DESKTOP, seed: 8 });
    startPlaying(engine);
    const target = engine.targets[0]!;
    // A point outside every target, very close to one, must miss.
    const outside = engine.fire(target.x + target.radius + 0.05, target.y);
    expect(outside.kind).toBe('miss');
    expect(engine.misses).toBe(1);
    // A point just inside the rim counts as a hit.
    const inside = engine.fire(target.x + target.radius - 0.01, target.y);
    expect(inside.kind).toBe('hit');
  });

  it('misses break the combo and count toward accuracy', () => {
    const engine = createEngine({ mode: 'burst', field: DESKTOP, seed: 11 });
    startPlaying(engine);
    centerHit(engine);
    centerHit(engine);
    expect(engine.combo).toBe(2);
    const miss = engine.fire(1, 1);
    expect(miss).toEqual({ kind: 'miss', comboBroken: 2 });
    expect(engine.combo).toBe(0);
    expect(engine.misses).toBe(1);
    expect(engine.maxCombo).toBe(2);
    expect(engine.score).toBe(200);
    // Another miss at zero combo reports 0 broken combo.
    expect(engine.fire(2, 2)).toEqual({ kind: 'miss', comboBroken: 0 });
    expect(engine.misses).toBe(2);
    const next = centerHit(engine);
    expect(next.combo).toBe(1);
    expect(next.multiplier).toBe(1);
    expect(next.multiplierUp).toBe(false);
    expect(engine.accuracy).toBe(accuracyPercent(3, 2, 0));
  });

  it('raises the multiplier every four consecutive hits up to ×4', () => {
    const engine = createEngine({ mode: 'burst', field: DESKTOP, seed: 13 });
    startPlaying(engine);
    const points: number[] = [];
    const multipliers: number[] = [];
    const ups: boolean[] = [];
    for (let index = 0; index < 18; index += 1) {
      const outcome = centerHit(engine);
      points.push(outcome.points);
      multipliers.push(outcome.multiplier);
      ups.push(outcome.multiplierUp);
    }
    expect(multipliers).toEqual([1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 4, 4]);
    expect(points).toEqual([
      100, 100, 100, 100, 200, 200, 200, 200, 300, 300, 300, 300, 400, 400, 400, 400, 400, 400,
    ]);
    expect(ups).toEqual([
      false,
      false,
      false,
      false,
      true,
      false,
      false,
      false,
      true,
      false,
      false,
      false,
      true,
      false,
      false,
      false,
      false,
      false,
    ]);
    expect(engine.score).toBe(points.reduce((sum, value) => sum + value, 0));
    expect(engine.combo).toBe(18);
    expect(engine.maxCombo).toBe(18);
  });

  it('measures reaction time from spawn to hit and averages all hits', () => {
    const engine = createEngine({ mode: 'precision', field: DESKTOP, seed: 17 });
    startPlaying(engine);
    engine.update(300);
    const first = centerHit(engine);
    expect(first.reactionMs).toBe(300);
    engine.update(450);
    const second = centerHit(engine);
    expect(second.reactionMs).toBe(450);
    expect(engine.averageReactionMs).toBe(375);
    expect(engine.hits).toBe(2);

    engine.update(ROUND_DURATION_MS);
    expect(engine.result?.reactionTimes).toEqual([300, 450]);
    expect(engine.result?.averageReactionMs).toBe(375);
  });

  it('precision mode: later hits on a smaller target score more, up to 200 base', () => {
    const fresh = createEngine({ mode: 'precision', field: DESKTOP, seed: 19 });
    startPlaying(fresh);
    const immediate = centerHit(fresh);
    expect(immediate.basePoints).toBe(100);
    expect(immediate.points).toBe(100);

    const mid = createEngine({ mode: 'precision', field: DESKTOP, seed: 19 });
    startPlaying(mid);
    mid.update(PRECISION_SHRINK_MS / 2);
    const base = mid.targets[0]!.baseRadius;
    expect(mid.targets[0]!.radius).toBeCloseTo(base * (1 - (1 - MIN_SHRINK_RATIO) * 0.5), 5);
    const midHit = centerHit(mid);
    expect(midHit.basePoints).toBe(150);

    const late = createEngine({ mode: 'precision', field: DESKTOP, seed: 19 });
    startPlaying(late);
    late.update(PRECISION_SHRINK_MS);
    expect(late.targets[0]!.radius).toBeCloseTo(late.targets[0]!.baseRadius * MIN_SHRINK_RATIO, 5);
    const lateHit = centerHit(late);
    expect(lateHit.basePoints).toBe(200);
    expect(lateHit.points).toBe(200);

    // Even after the shrink completes, hitting before expiry stays at 200 base.
    const held = createEngine({ mode: 'precision', field: DESKTOP, seed: 19 });
    startPlaying(held);
    held.update(PRECISION_SHRINK_MS + 800);
    expect(centerHit(held).basePoints).toBe(200);
  });

  it('precision mode hit area follows the shrunken radius, not the spawn radius', () => {
    const engine = createEngine({ mode: 'precision', field: DESKTOP, seed: 23 });
    startPlaying(engine);
    engine.update(PRECISION_SHRINK_MS);
    const target = engine.targets[0]!;
    expect(target.radius).toBeLessThan(target.baseRadius);
    // Inside the current radius → hit.
    const inside = engine.fire(target.x + target.radius - 0.5, target.y);
    expect(inside.kind).toBe('hit');

    const engine2 = createEngine({ mode: 'precision', field: DESKTOP, seed: 23 });
    startPlaying(engine2);
    engine2.update(PRECISION_SHRINK_MS);
    const target2 = engine2.targets[0]!;
    // Between current radius and original radius → miss.
    const between = engine2.fire(target2.x + target2.radius + 2, target2.y);
    expect(between.kind).toBe('miss');
  });

  it('precision mode expires targets after 4 seconds, breaks combo and respawns', () => {
    const engine = createEngine({ mode: 'precision', field: DESKTOP, seed: 29 });
    startPlaying(engine);
    centerHit(engine);
    expect(engine.combo).toBe(1);
    const current = engine.targets[0]!;
    const previous = { x: current.x, y: current.y };
    // The replacement was spawned at t=0, so it expires at 4000ms.
    const almost = engine.update(PRECISION_LIFETIME_MS - 1);
    expect(almost).toEqual([]);
    expect(engine.expired).toBe(0);
    expect(engine.targets[0]!.id).toBe(current.id);
    ensureTargetRadius(engine);
    const events = engine.update(1);
    expect(events).toHaveLength(1);
    const expire = events[0]!;
    expect(expire.type).toBe('expire');
    if (expire.type !== 'expire') return;
    expect(expire.penalized).toBe(true);
    expect(expire.target.id).toBe(current.id);
    expect(expire.replaced.id).not.toBe(current.id);
    expect(engine.expired).toBe(1);
    expect(engine.combo).toBe(0);
    expect(engine.targets).toHaveLength(1);
    expect(engine.targets[0]!.id).toBe(expire.replaced.id);
    expect(distanceBetween(engine.targets[0]!, previous)).toBeGreaterThanOrEqual(
      current.baseRadius * AVOID_DISTANCE_FACTOR - 1e-6,
    );
  });

  it('precision mode combo multiplier applies on top of the precision bonus', () => {
    const engine = createEngine({ mode: 'precision', field: DESKTOP, seed: 31 });
    startPlaying(engine);
    // Build a 4-hit combo at full size, then wait for shrink before the 5th hit (×2).
    for (let index = 0; index < 4; index += 1) centerHit(engine);
    expect(engine.combo).toBe(4);
    engine.update(PRECISION_SHRINK_MS);
    const boosted = centerHit(engine);
    expect(boosted.multiplier).toBe(2);
    expect(boosted.multiplierUp).toBe(true);
    expect(boosted.basePoints).toBe(200);
    expect(boosted.points).toBe(400);
  });

  it('switch mode: hitting a decoy penalizes score, breaks combo and replaces it', () => {
    const engine = createEngine({ mode: 'switch', field: DESKTOP, seed: 37 });
    startPlaying(engine);
    // Score some points first via hot hits, then hit the decoy.
    centerHit(engine);
    centerHit(engine);
    expect(engine.score).toBe(200);
    expect(engine.combo).toBe(2);
    const decoy = engine.targets.find((target) => target.kind === 'decoy');
    expect(decoy).toBeDefined();
    if (!decoy) return;
    const wrong = engine.fire(decoy.x, decoy.y);
    expect(wrong.kind).toBe('wrong');
    if (wrong.kind !== 'wrong') return;
    expect(wrong.penalty).toBe(WRONG_PENALTY);
    expect(wrong.comboBroken).toBe(2);
    expect(engine.score).toBe(200 - WRONG_PENALTY);
    expect(engine.combo).toBe(0);
    expect(engine.wrongs).toBe(1);
    expect(engine.maxCombo).toBe(2);
    expect(wrong.replaced).not.toBeNull();
    expect(engine.targets).toHaveLength(3);
    // A decoy was removed while two hots remain, so the replacement must be a decoy.
    expect(wrong.replaced?.kind).toBe('decoy');
    expect(engine.targets.filter((target) => target.kind === 'hot')).toHaveLength(2);
    expect(engine.targets.filter((target) => target.kind === 'decoy')).toHaveLength(1);
    expect(engine.targets.some((target) => target.id === decoy.id)).toBe(false);
  });

  it('switch mode: wrong-click penalty never pushes the score below zero', () => {
    const engine = createEngine({ mode: 'switch', field: DESKTOP, seed: 41 });
    startPlaying(engine);
    const decoy = engine.targets.find((target) => target.kind === 'decoy')!;
    const first = engine.fire(decoy.x, decoy.y);
    expect(first.kind).toBe('wrong');
    if (first.kind !== 'wrong') return;
    expect(first.penalty).toBe(0);
    expect(engine.score).toBe(0);
    expect(engine.wrongs).toBe(1);

    // One hit (100), then a wrong click (40 penalty) leaves 60.
    centerHit(engine);
    expect(engine.score).toBe(100);
    const nextDecoy = engine.targets.find((target) => target.kind === 'decoy')!;
    const second = engine.fire(nextDecoy.x, nextDecoy.y);
    expect(second.kind).toBe('wrong');
    if (second.kind !== 'wrong') return;
    expect(second.penalty).toBe(WRONG_PENALTY);
    expect(second.comboBroken).toBe(1);
    expect(engine.score).toBe(60);
  });

  it('switch mode: hot replacements are forced when no hots remain', () => {
    const engine = createEngine({ mode: 'switch', field: DESKTOP, seed: 43 });
    startPlaying(engine);
    // Force a state with one hot and two decoys, then hit the only hot target.
    engine.targets[0]!.kind = 'hot';
    engine.targets[1]!.kind = 'decoy';
    engine.targets[2]!.kind = 'decoy';
    const hot = engine.targets[0]!;
    const outcome = engine.fire(hot.x, hot.y);
    expect(outcome.kind).toBe('hit');
    if (outcome.kind !== 'hit') return;
    expect(outcome.replaced?.kind).toBe('hot');
    expect(engine.targets.filter((target) => target.kind === 'decoy')).toHaveLength(2);
    expect(engine.targets.filter((target) => target.kind === 'hot')).toHaveLength(1);
  });

  it('switch mode: decoy expiry is free, hot expiry is penalized', () => {
    const engine = createEngine({ mode: 'switch', field: DESKTOP, seed: 47 });
    startPlaying(engine);
    // Initial state: two hots and one decoy, all spawned at t=0.
    const events = engine.update(SWITCH_HOT_LIFETIME_MS);
    const expires = events.filter(
      (event): event is Extract<AimEvent, { type: 'expire' }> => event.type === 'expire',
    );
    // Both hot targets expire together; the original decoy survives.
    expect(expires).toHaveLength(2);
    expect(expires.every((event) => event.penalized && event.target.kind === 'hot')).toBe(true);
    expect(engine.expired).toBe(2);
    expect(engine.combo).toBe(0);
    expect(engine.targets).toHaveLength(3);
    // The original decoy (spawned at 0, 4200ms lifetime) expires at 4200ms without penalty.
    const later = engine.update(SWITCH_DECOY_LIFETIME_MS - SWITCH_HOT_LIFETIME_MS);
    const decoyExpires = later.filter(
      (event): event is Extract<AimEvent, { type: 'expire' }> => event.type === 'expire',
    );
    expect(decoyExpires).toHaveLength(1);
    expect(decoyExpires[0]!.penalized).toBe(false);
    expect(decoyExpires[0]!.target.kind).toBe('decoy');
    expect(engine.expired).toBe(2);
    expect(engine.targets).toHaveLength(3);
    const hots = engine.targets.filter((target) => target.kind === 'hot').length;
    expect(hots).toBeGreaterThanOrEqual(1);
    expect(hots).toBeLessThanOrEqual(2);

    // A hot expiry breaks an active combo.
    const comboEngine = createEngine({ mode: 'switch', field: DESKTOP, seed: 47 });
    startPlaying(comboEngine);
    centerHit(comboEngine);
    expect(comboEngine.combo).toBe(1);
    const comboEvents = comboEngine.update(SWITCH_HOT_LIFETIME_MS);
    const penalized = comboEvents.filter(
      (event): event is Extract<AimEvent, { type: 'expire' }> =>
        event.type === 'expire' && event.penalized,
    );
    expect(penalized.length).toBeGreaterThanOrEqual(1);
    expect(comboEngine.combo).toBe(0);
    expect(comboEngine.expired).toBe(penalized.length);
  });

  it('switch mode keeps three targets with at least one hot and one decoy through mixed play', () => {
    for (const field of FIELDS) {
      const rng = mulberry32(97);
      const engine = createEngine({ mode: 'switch', field, seed: 53, rng });
      startPlaying(engine);
      for (let step = 0; step < 30; step += 1) {
        expect(engine.targets).toHaveLength(3);
        const hots = engine.targets.filter((target) => target.kind === 'hot').length;
        expect(hots).toBeGreaterThanOrEqual(1);
        expect(hots).toBeLessThanOrEqual(2);
        for (const target of engine.targets) expectInsideSafeArea(target, field);
        expectNoOverlap(engine.targets);
        if (rng() < 0.55) {
          const target = engine.targets[Math.floor(rng() * engine.targets.length)]!;
          const outcome = engine.fire(target.x, target.y);
          expect(['hit', 'wrong']).toContain(outcome.kind);
        } else {
          engine.update(200 + rng() * 700);
        }
        if (engine.status === 'finished') break;
      }
      expect(engine.status).toBe('playing');
    }
  });

  it('builds a complete result with accuracy, combo and reaction data', () => {
    const engine = createEngine({ mode: 'switch', field: DESKTOP, seed: 59 });
    startPlaying(engine);
    engine.update(200);
    centerHit(engine); // hit at 200ms
    engine.update(300);
    centerHit(engine); // hit at 500ms
    engine.fire(1, 1); // miss at 500ms
    const decoy = engine.targets.find((target) => target.kind === 'decoy')!;
    engine.fire(decoy.x, decoy.y); // wrong at 500ms
    engine.update(700);
    centerHit(engine); // hit at 1200ms
    engine.update(ROUND_DURATION_MS);

    const result = engine.result!;
    expect(result).not.toBeNull();
    expect(result.mode).toBe('switch');
    expect(result.size).toBe('medium');
    expect(result.hits).toBe(3);
    expect(result.misses).toBe(1);
    expect(result.wrongs).toBe(1);
    expect(result.shots).toBe(5);
    expect(result.accuracy).toBe(60);
    expect(result.maxCombo).toBe(2);
    expect(result.reactionTimes).toEqual([200, 500, 1000]);
    expect(result.averageReactionMs).toBe(567);
    expect(result.expired).toBeGreaterThanOrEqual(0);
    expect(result.score).toBe(engine.score);
    // accuracy helper agrees with the engine getter.
    expect(result.accuracy).toBe(accuracyPercent(result.hits, result.misses, result.wrongs));
  });

  it('finish event carries the same result as engine.result and ignores later updates', () => {
    const engine = createEngine({ mode: 'burst', field: PORTRAIT, seed: 61 });
    startPlaying(engine);
    centerHit(engine);
    const events = engine.update(ROUND_DURATION_MS);
    const finish = events.find((event) => event.type === 'finish');
    expect(finish).toBeDefined();
    if (!finish || finish.type !== 'finish') return;
    expect(finish.result).toEqual(engine.result);
    expect(finish.result.score).toBe(100);
    expect(engine.update(5000)).toEqual([]);
    expect(engine.playElapsedMs).toBe(ROUND_DURATION_MS);
  });

  it('identical seeded runs produce identical results', () => {
    const play = (): unknown => {
      const engine = createEngine({ mode: 'switch', field: PORTRAIT, seed: 555 });
      startPlaying(engine);
      engine.update(120);
      centerHit(engine);
      engine.update(340);
      const target = engine.targets[0]!;
      engine.fire(target.x, target.y);
      engine.update(ROUND_DURATION_MS);
      return {
        result: engine.result,
        score: engine.score,
      };
    };
    expect(play()).toEqual(play());
  });
});

/** Recomputes target radii without advancing time (mirrors the engine's per-frame refresh). */
function ensureTargetRadius(engine: AimEngine): void {
  for (const target of engine.targets) {
    target.radius = radiusForTarget(target, engine.mode, engine.playElapsedMs);
  }
}
