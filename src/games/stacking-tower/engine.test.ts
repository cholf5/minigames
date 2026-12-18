import { describe, expect, it } from 'vitest';
import {
  BASE_LAYER_POINTS,
  BASE_WIDTH,
  BEST_KEY,
  DEFAULT_DIFFICULTY,
  DIFFICULTY_CONFIG,
  DIFFICULTY_IDS,
  FALL_DISTANCE,
  FALL_GRAVITY,
  FIELD_WIDTH,
  MAX_COMBO_MULTIPLIER,
  MAX_HEIGHT,
  MAX_SCORE,
  MAX_STEP_SECONDS,
  MEDALS,
  PERFECT_BONUS,
  SETTINGS_KEY,
  STATS_KEY,
  StackingEngine,
  applyRunToBest,
  applyRunToStats,
  basePointsForLayer,
  comboMultiplierFor,
  computeLayerScore,
  defaultSettings,
  difficultyConfig,
  effectiveTolerance,
  emptyBestScores,
  emptyStats,
  formatMultiplier,
  formatScore,
  isDifficulty,
  isNewBest,
  medalForHeight,
  milestoneForHeight,
  nextMedalForHeight,
  sanitizeBestScores,
  sanitizeSettings,
  sanitizeStats,
  speedForLayer,
  type BestScores,
  type Difficulty,
  type PlacementResult,
  type StackingEvent,
  type StackingStats,
} from './engine';

/** Deterministic LCG so spawn sequences are reproducible across runs. */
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

/** Standard engine started with rng 0.5: the first moving block starts aligned at x = 90. */
function makeEngine(
  difficulty: Difficulty = 'standard',
  rng: () => number = constantRng(0.5),
): StackingEngine {
  const engine = new StackingEngine({ difficulty, rng });
  engine.start();
  return engine;
}

/** Drops the current moving block and advances until it lands (or the run ends). */
function dropAndSettle(engine: StackingEngine): StackingEvent[] {
  const events: StackingEvent[] = [];
  expect(engine.drop()).toBe(true);
  for (let step = 0; step < 120; step += 1) {
    if (engine.status !== 'playing' || engine.phase !== 'falling') break;
    events.push(...engine.update(1 / 60));
  }
  expect(engine.phase).not.toBe('falling');
  return events;
}

/** Places the current moving block at an exact left edge x. */
function placeAt(engine: StackingEngine, x: number): StackingEvent[] {
  const moving = engine.moving;
  expect(moving).not.toBeNull();
  if (!moving) throw new Error('expected moving block');
  moving.x = x;
  return dropAndSettle(engine);
}

function firstLand(events: StackingEvent[]): PlacementResult {
  const land = events.find((event) => event.type === 'land');
  if (!land || land.type !== 'land') throw new Error('expected a land event');
  return land.result;
}

/** Builds a two-block tower whose top block is [150, 210] (width 60). */
function buildNarrowTower(engine: StackingEngine): void {
  placeAt(engine, 110); // cut 20 from the right → [110, 210] width 100
  placeAt(engine, 150); // cut 40 from the right → [150, 210] width 60
}

describe('difficulty configuration', () => {
  it('defines casual / standard / challenge with Chinese labels and standard as default', () => {
    expect(DIFFICULTY_IDS).toEqual(['casual', 'standard', 'challenge']);
    expect(DEFAULT_DIFFICULTY).toBe('standard');
    expect(difficultyConfig('casual').label).toBe('休闲');
    expect(difficultyConfig('standard').label).toBe('标准');
    expect(difficultyConfig('challenge').label).toBe('挑战');
    expect(isDifficulty('casual')).toBe(true);
    expect(isDifficulty('standard')).toBe(true);
    expect(isDifficulty('challenge')).toBe(true);
    expect(isDifficulty('easy')).toBe(false);
    expect(isDifficulty(null)).toBe(false);
    expect(isDifficulty(3)).toBe(false);
    expect(difficultyConfig('unknown' as Difficulty)).toBe(DIFFICULTY_CONFIG.standard);
  });

  it('increases movement speed with layers and caps it per difficulty', () => {
    for (const id of DIFFICULTY_IDS) {
      const config = difficultyConfig(id);
      expect(config.speedPerLayer).toBeGreaterThan(0);
      expect(config.maxSpeed).toBeGreaterThan(config.baseSpeed);
      expect(speedForLayer(id, 1)).toBe(config.baseSpeed);
      expect(speedForLayer(id, 2)).toBeGreaterThan(speedForLayer(id, 1));
      let previous = 0;
      for (let layer = 1; layer <= 80; layer += 1) {
        const speed = speedForLayer(id, layer);
        expect(speed).toBeGreaterThanOrEqual(previous);
        expect(speed).toBeLessThanOrEqual(config.maxSpeed);
        previous = speed;
      }
      expect(speedForLayer(id, 10_000)).toBe(config.maxSpeed);
      expect(speedForLayer(id, 0)).toBe(config.baseSpeed);
      expect(speedForLayer(id, Number.NaN)).toBe(config.baseSpeed);
    }
    // Harder difficulties are faster at the same layer.
    expect(speedForLayer('challenge', 5)).toBeGreaterThan(speedForLayer('standard', 5));
    expect(speedForLayer('standard', 5)).toBeGreaterThan(speedForLayer('casual', 5));
    expect(DIFFICULTY_CONFIG.casual.maxSpeed).toBeLessThan(DIFFICULTY_CONFIG.standard.maxSpeed);
    expect(DIFFICULTY_CONFIG.standard.maxSpeed).toBeLessThan(DIFFICULTY_CONFIG.challenge.maxSpeed);
  });

  it('scales perfect tolerance by difficulty and block width, always below the width', () => {
    const casual = difficultyConfig('casual');
    const standard = difficultyConfig('standard');
    const challenge = difficultyConfig('challenge');
    expect(effectiveTolerance(casual, BASE_WIDTH)).toBe(8);
    expect(effectiveTolerance(standard, BASE_WIDTH)).toBe(5);
    expect(effectiveTolerance(challenge, BASE_WIDTH)).toBe(3);
    expect(effectiveTolerance(casual, 60)).toBeCloseTo(4.8, 6);
    expect(effectiveTolerance(standard, 60)).toBeCloseTo(3.3, 6);
    expect(effectiveTolerance(challenge, 60)).toBeCloseTo(2.1, 6);
    expect(effectiveTolerance(casual, 30)).toBeCloseTo(2.4, 6);
    expect(effectiveTolerance(standard, 30)).toBeCloseTo(1.65, 6);
    expect(effectiveTolerance(challenge, 30)).toBeCloseTo(1.05, 6);
    expect(effectiveTolerance(casual, 10)).toBeCloseTo(1.8, 6);
    expect(effectiveTolerance(standard, 10)).toBeCloseTo(1.2, 6);
    expect(effectiveTolerance(challenge, 10)).toBeCloseTo(0.8, 6);
    expect(effectiveTolerance(casual, 3)).toBeCloseTo(1.35, 6);
    expect(effectiveTolerance(standard, 2)).toBeCloseTo(0.9, 6);
    expect(effectiveTolerance(challenge, 1)).toBeCloseTo(0.45, 6);
    expect(effectiveTolerance(casual, 0)).toBe(0);
    expect(effectiveTolerance(casual, -10)).toBe(0);
    expect(effectiveTolerance(casual, Number.NaN)).toBe(0);

    for (const width of [0.01, 0.1, 0.5, 1, 2, 3, 5, 10, 30, 60, 120]) {
      const values = [casual, standard, challenge].map((config) =>
        effectiveTolerance(config, width),
      );
      expect(values[0]).toBeGreaterThanOrEqual(values[1]);
      expect(values[1]).toBeGreaterThanOrEqual(values[2]);
      for (const value of values) {
        expect(value).toBeGreaterThan(0);
        expect(value).toBeLessThan(width);
      }
    }
    // At widths where the 45% safety cap does not dominate, harder = stricter.
    for (const width of [3, 5, 10, 30, 60, 120]) {
      const values = [casual, standard, challenge].map((config) =>
        effectiveTolerance(config, width),
      );
      expect(values[0]).toBeGreaterThan(values[1]);
      expect(values[1]).toBeGreaterThan(values[2]);
    }
    // Widening a block never shrinks its tolerance.
    let previous = 0;
    for (const width of [1, 2, 5, 10, 20, 30, 60, 90, 120]) {
      const value = effectiveTolerance(standard, width);
      expect(value).toBeGreaterThanOrEqual(previous - 1e-9);
      previous = value;
    }
  });
});

describe('scoring helpers', () => {
  it('builds base points with a height tier every 10 layers', () => {
    expect(BASE_LAYER_POINTS).toBe(10);
    expect(PERFECT_BONUS).toBe(20);
    expect(basePointsForLayer(1)).toBe(10);
    expect(basePointsForLayer(9)).toBe(10);
    expect(basePointsForLayer(10)).toBe(10);
    expect(basePointsForLayer(11)).toBe(15);
    expect(basePointsForLayer(20)).toBe(15);
    expect(basePointsForLayer(21)).toBe(20);
    expect(basePointsForLayer(40)).toBe(25);
    expect(basePointsForLayer(41)).toBe(30);
    expect(basePointsForLayer(101)).toBe(60);
    expect(basePointsForLayer(0)).toBe(10);
    expect(basePointsForLayer(-4)).toBe(10);
    expect(basePointsForLayer(Number.NaN)).toBe(10);
  });

  it('computes consecutive-perfect multipliers up to the cap', () => {
    expect(MAX_COMBO_MULTIPLIER).toBe(3);
    expect(comboMultiplierFor(0)).toBe(1);
    expect(comboMultiplierFor(1)).toBe(1);
    expect(comboMultiplierFor(2)).toBe(1.5);
    expect(comboMultiplierFor(3)).toBe(2);
    expect(comboMultiplierFor(4)).toBe(2.5);
    expect(comboMultiplierFor(5)).toBe(3);
    expect(comboMultiplierFor(12)).toBe(3);
    expect(comboMultiplierFor(-2)).toBe(1);
    expect(comboMultiplierFor(Number.NaN)).toBe(1);
  });

  it('computes layer scores for normal and perfect placements', () => {
    expect(computeLayerScore(1, true, 1)).toEqual({
      basePoints: 10,
      perfectBonus: 20,
      multiplier: 1,
      points: 30,
    });
    expect(computeLayerScore(1, true, 2)).toEqual({
      basePoints: 10,
      perfectBonus: 20,
      multiplier: 1.5,
      points: 45,
    });
    expect(computeLayerScore(1, true, 3).points).toBe(60);
    expect(computeLayerScore(1, true, 4).points).toBe(75);
    expect(computeLayerScore(1, true, 5).points).toBe(90);
    expect(computeLayerScore(1, true, 99).points).toBe(90);
    expect(computeLayerScore(1, false, 3)).toEqual({
      basePoints: 10,
      perfectBonus: 0,
      multiplier: 1,
      points: 10,
    });
    expect(computeLayerScore(11, true, 1).points).toBe(35);
    expect(computeLayerScore(11, true, 2).points).toBe(53);
    expect(computeLayerScore(21, false, 0).points).toBe(20);
  });

  it('formats multipliers and scores for the HUD', () => {
    expect(formatMultiplier(1)).toBe('1');
    expect(formatMultiplier(1.5)).toBe('1.5');
    expect(formatMultiplier(2)).toBe('2');
    expect(formatMultiplier(2.5)).toBe('2.5');
    expect(formatMultiplier(3)).toBe('3');
    expect(formatMultiplier(Number.NaN)).toBe('1');
    expect(formatScore(0)).toBe('0');
    expect(formatScore(999)).toBe('999');
    expect(formatScore(1000)).toBe('1,000');
    expect(formatScore(1234567)).toBe('1,234,567');
    expect(formatScore(-20)).toBe('0');
    expect(formatScore(Number.NaN)).toBe('0');
  });
});

describe('medals and milestones', () => {
  it('defines the four height medals in ascending order', () => {
    expect(MEDALS.map((medal) => medal.height)).toEqual([10, 20, 40, 60]);
    expect(MEDALS.map((medal) => medal.label)).toEqual(['青铜', '白银', '黄金', '钻石']);
    expect(new Set(MEDALS.map((medal) => medal.id)).size).toBe(4);
    for (const medal of MEDALS) {
      expect(medal.color).toMatch(/^#[0-9a-f]{6}$/i);
      expect(medal.accent).toMatch(/^#[0-9a-f]{6}$/i);
      expect(medal.title).toContain(String(medal.height));
    }
  });

  it('resolves the best medal for a height', () => {
    expect(medalForHeight(0)).toBeNull();
    expect(medalForHeight(9)).toBeNull();
    expect(medalForHeight(-5)).toBeNull();
    expect(medalForHeight(10)?.id).toBe('bronze');
    expect(medalForHeight(19)?.id).toBe('bronze');
    expect(medalForHeight(20)?.id).toBe('silver');
    expect(medalForHeight(39)?.id).toBe('silver');
    expect(medalForHeight(40)?.id).toBe('gold');
    expect(medalForHeight(59)?.id).toBe('gold');
    expect(medalForHeight(60)?.id).toBe('diamond');
    expect(medalForHeight(150)?.id).toBe('diamond');
    expect(medalForHeight(Number.NaN)).toBeNull();
    expect(medalForHeight(Number.POSITIVE_INFINITY)).toBeNull();
  });

  it('matches exact milestone layers and the next medal target', () => {
    expect(milestoneForHeight(9)).toBeNull();
    expect(milestoneForHeight(10)?.id).toBe('bronze');
    expect(milestoneForHeight(11)).toBeNull();
    expect(milestoneForHeight(20)?.id).toBe('silver');
    expect(milestoneForHeight(40)?.id).toBe('gold');
    expect(milestoneForHeight(60)?.id).toBe('diamond');
    expect(milestoneForHeight(41)).toBeNull();
    expect(milestoneForHeight(Number.NaN)).toBeNull();

    expect(nextMedalForHeight(0)?.height).toBe(10);
    expect(nextMedalForHeight(9)?.height).toBe(10);
    expect(nextMedalForHeight(10)?.height).toBe(20);
    expect(nextMedalForHeight(20)?.height).toBe(40);
    expect(nextMedalForHeight(40)?.height).toBe(60);
    expect(nextMedalForHeight(60)).toBeNull();
    expect(nextMedalForHeight(999)).toBeNull();
    expect(nextMedalForHeight(Number.NaN)?.height).toBe(10);
  });
});

describe('persistence helpers', () => {
  it('uses the expected storage keys and fresh default objects', () => {
    expect(SETTINGS_KEY).toBe('settings');
    expect(BEST_KEY).toBe('best');
    expect(STATS_KEY).toBe('stats');
    expect(defaultSettings()).toEqual({ difficulty: 'standard' });
    expect(defaultSettings()).not.toBe(defaultSettings());
    expect(emptyBestScores()).toEqual({
      casual: { score: 0, height: 0, perfect: 0 },
      standard: { score: 0, height: 0, perfect: 0 },
      challenge: { score: 0, height: 0, perfect: 0 },
    });
    expect(emptyStats()).toEqual({
      plays: 0,
      totalBlocks: 0,
      totalPerfects: 0,
      totalScore: 0,
      bestCombo: 0,
    });
    expect(emptyBestScores()).not.toBe(emptyBestScores());
    expect(emptyStats()).not.toBe(emptyStats());
  });

  it('sanitizes settings from corrupt or partial data', () => {
    expect(sanitizeSettings(null)).toEqual({ difficulty: 'standard' });
    expect(sanitizeSettings(undefined)).toEqual({ difficulty: 'standard' });
    expect(sanitizeSettings('casual')).toEqual({ difficulty: 'standard' });
    expect(sanitizeSettings({})).toEqual({ difficulty: 'standard' });
    expect(sanitizeSettings({ difficulty: 'nope' })).toEqual({ difficulty: 'standard' });
    expect(sanitizeSettings({ difficulty: 'casual' })).toEqual({ difficulty: 'casual' });
    expect(sanitizeSettings({ difficulty: 'challenge', extra: 1 })).toEqual({
      difficulty: 'challenge',
    });
    expect(sanitizeSettings({ difficulty: 2 })).toEqual({ difficulty: 'standard' });
  });

  it('sanitizes best scores per difficulty and clamps inconsistent values', () => {
    expect(sanitizeBestScores(null)).toEqual(emptyBestScores());
    expect(sanitizeBestScores('garbage')).toEqual(emptyBestScores());
    expect(sanitizeBestScores([])).toEqual(emptyBestScores());
    const cleaned = sanitizeBestScores({
      casual: { score: '120', height: 8, perfect: 99 },
      standard: { score: -50, height: Number.NaN, perfect: 3 },
      challenge: { score: Number.POSITIVE_INFINITY, height: 999_999_999, perfect: 5.9 },
      extra: { score: 1000 },
    });
    expect(cleaned).toEqual({
      casual: { score: 120, height: 8, perfect: 8 },
      standard: { score: 0, height: 0, perfect: 0 },
      challenge: { score: 0, height: MAX_HEIGHT, perfect: 5 },
    });
    expect(
      sanitizeBestScores({ casual: { score: 1e12, height: 3, perfect: 2 } }).casual.score,
    ).toBe(MAX_SCORE);
    expect(
      sanitizeBestScores({ casual: { score: 15.9, height: 7.8, perfect: 2.9 } }).casual,
    ).toEqual({ score: 15, height: 7, perfect: 2 });
    expect(sanitizeBestScores({ casual: { score: true, height: '', perfect: [] } }).casual).toEqual(
      { score: 0, height: 0, perfect: 0 },
    );
    const first = sanitizeBestScores({ casual: { score: 10, height: 2, perfect: 1 } });
    first.casual.score = 999;
    expect(sanitizeBestScores({ casual: { score: 10, height: 2, perfect: 1 } }).casual.score).toBe(
      10,
    );
  });

  it('sanitizes stats with non-negative integers and consistent totals', () => {
    expect(sanitizeStats(null)).toEqual(emptyStats());
    expect(sanitizeStats('x')).toEqual(emptyStats());
    expect(
      sanitizeStats({
        plays: '3',
        totalBlocks: 20,
        totalPerfects: 50,
        totalScore: -10,
        bestCombo: 99,
      }),
    ).toEqual({
      plays: 3,
      totalBlocks: 20,
      totalPerfects: 20,
      totalScore: 0,
      bestCombo: 20,
    });
    expect(
      sanitizeStats({
        plays: 4,
        totalBlocks: 30,
        totalPerfects: 12,
        totalScore: 400,
        bestCombo: 6,
      }),
    ).toEqual({
      plays: 4,
      totalBlocks: 30,
      totalPerfects: 12,
      totalScore: 400,
      bestCombo: 6,
    });
    expect(sanitizeStats({ plays: 1e12, totalBlocks: 1e12, totalPerfects: 1e12 }).plays).toBe(
      999_999_999,
    );
    expect(
      sanitizeStats({ plays: 2.9, totalBlocks: Number.NaN, bestCombo: true }).totalBlocks,
    ).toBe(0);
  });

  it('flags a new record only for a positive score strictly above the old best', () => {
    expect(isNewBest(10, 0)).toBe(true);
    expect(isNewBest(11, 10)).toBe(true);
    expect(isNewBest(10, 10)).toBe(false);
    expect(isNewBest(9, 10)).toBe(false);
    expect(isNewBest(0, 0)).toBe(false);
    expect(isNewBest(0, -5)).toBe(false);
    expect(isNewBest(-3, -5)).toBe(false);
    expect(isNewBest(Number.NaN, 0)).toBe(false);
    expect(isNewBest(10, Number.NaN)).toBe(false);
  });

  it('merges a run into best records without mutating the input', () => {
    const before = emptyBestScores();
    const summary = {
      difficulty: 'standard' as Difficulty,
      score: 30,
      height: 1,
      perfectCount: 1,
      bestStreak: 1,
      cuts: 0,
      medal: null,
    };
    const first = applyRunToBest(before, 'standard', summary);
    expect(first.newRecord).toBe(true);
    expect(first.newHeight).toBe(true);
    expect(first.newPerfect).toBe(true);
    expect(first.best.standard).toEqual({ score: 30, height: 1, perfect: 1 });
    expect(first.best.casual).toEqual({ score: 0, height: 0, perfect: 0 });
    expect(before.standard).toEqual({ score: 0, height: 0, perfect: 0 });

    // Lower score, but taller and more perfects: flags follow each field independently.
    const second = applyRunToBest(first.best, 'standard', {
      ...summary,
      score: 20,
      height: 5,
      perfectCount: 2,
    });
    expect(second.newRecord).toBe(false);
    expect(second.newHeight).toBe(true);
    expect(second.newPerfect).toBe(true);
    expect(second.best.standard).toEqual({ score: 30, height: 5, perfect: 2 });
    expect(first.best.standard).toEqual({ score: 30, height: 1, perfect: 1 });

    // Ties are not new records.
    const tie = applyRunToBest(second.best, 'standard', {
      ...summary,
      score: 30,
      height: 5,
      perfectCount: 2,
    });
    expect(tie.newRecord).toBe(false);
    expect(tie.newHeight).toBe(false);
    expect(tie.newPerfect).toBe(false);

    // A zero-score run never claims a record.
    const zero = applyRunToBest(emptyBestScores(), 'casual', {
      ...summary,
      difficulty: 'casual',
      score: 0,
      height: 0,
      perfectCount: 0,
    });
    expect(zero.newRecord).toBe(false);
    expect(zero.best.casual).toEqual({ score: 0, height: 0, perfect: 0 });

    // Difficulties are tracked separately.
    const other = applyRunToBest(second.best, 'challenge', {
      ...summary,
      difficulty: 'challenge',
      score: 45,
      height: 2,
      perfectCount: 2,
    });
    expect(other.newRecord).toBe(true);
    expect(other.best.challenge).toEqual({ score: 45, height: 2, perfect: 2 });
    expect(other.best.standard).toEqual({ score: 30, height: 5, perfect: 2 });
    expect(other.best.casual).toEqual({ score: 0, height: 0, perfect: 0 });
  });

  it('cleans corrupt best/stats inputs and summaries before merging', () => {
    const corruptBest = { casual: { score: -5, height: 'x', perfect: 9 } } as unknown as BestScores;
    const update = applyRunToBest(corruptBest, 'casual', {
      difficulty: 'casual',
      score: 12,
      height: 2,
      perfectCount: 5,
      bestStreak: 5,
      cuts: 0,
      medal: null,
    });
    expect(update.best.casual).toEqual({ score: 12, height: 2, perfect: 2 });
    expect(update.newRecord).toBe(true);

    const corruptStats = {
      plays: -3,
      totalBlocks: 'oops',
      totalPerfects: 10,
      totalScore: Number.NaN,
      bestCombo: 99,
    } as unknown as StackingStats;
    const stats = applyRunToStats(corruptStats, {
      difficulty: 'standard',
      score: 85,
      height: 3,
      perfectCount: 2,
      bestStreak: 2,
      cuts: 1,
      medal: null,
    });
    expect(stats).toEqual({
      plays: 1,
      totalBlocks: 3,
      totalPerfects: 2,
      totalScore: 85,
      bestCombo: 2,
    });
  });

  it('accumulates stats across runs and caps them at the maximum', () => {
    const before = emptyStats();
    const first = applyRunToStats(before, {
      difficulty: 'standard',
      score: 75,
      height: 2,
      perfectCount: 2,
      bestStreak: 2,
      cuts: 0,
      medal: null,
    });
    expect(first).toEqual({
      plays: 1,
      totalBlocks: 2,
      totalPerfects: 2,
      totalScore: 75,
      bestCombo: 2,
    });
    expect(before.plays).toBe(0);

    const second = applyRunToStats(first, {
      difficulty: 'standard',
      score: 20,
      height: 3,
      perfectCount: 1,
      bestStreak: 1,
      cuts: 2,
      medal: null,
    });
    expect(second).toEqual({
      plays: 2,
      totalBlocks: 5,
      totalPerfects: 3,
      totalScore: 95,
      bestCombo: 2,
    });

    const maxed: StackingStats = {
      plays: 999_999_999,
      totalBlocks: 999_999_999,
      totalPerfects: 999_999_999,
      totalScore: 999_999_999,
      bestCombo: 999_999_999,
    };
    const capped = applyRunToStats(maxed, {
      difficulty: 'standard',
      score: 50,
      height: 2,
      perfectCount: 2,
      bestStreak: 2,
      cuts: 0,
      medal: null,
    });
    expect(capped).toEqual(maxed);
  });
});

describe('engine state machine', () => {
  it('starts idle with only the centred foundation block', () => {
    const engine = new StackingEngine();
    expect(engine.status).toBe('idle');
    expect(engine.phase).toBe('none');
    expect(engine.difficulty).toBe('standard');
    expect(engine.blocks).toEqual([
      { layer: 0, x: (FIELD_WIDTH - BASE_WIDTH) / 2, width: BASE_WIDTH, perfect: false },
    ]);
    expect(engine.blocks[0]?.x).toBe(90);
    expect(engine.moving).toBeNull();
    expect(engine.falling).toBeNull();
    expect(engine.height).toBe(0);
    expect(engine.score).toBe(0);
    expect(engine.perfectStreak).toBe(0);
    expect(engine.perfectCount).toBe(0);
    expect(engine.bestStreak).toBe(0);
    expect(engine.cuts).toBe(0);
    expect(engine.lastResult).toBeNull();
    expect(engine.lastMiss).toBeNull();
    expect(engine.nextLayer).toBe(1);
    expect(engine.update(1 / 60)).toEqual([]);
    expect(engine.drop()).toBe(false);
    expect(engine.summary()).toEqual({
      difficulty: 'standard',
      score: 0,
      height: 0,
      perfectCount: 0,
      bestStreak: 0,
      cuts: 0,
      medal: null,
    });
  });

  it('starts a run and spawns the first moving block from two rng samples', () => {
    let calls = 0;
    const engine = new StackingEngine({
      difficulty: 'standard',
      rng: () => {
        calls += 1;
        return 0.5;
      },
    });
    engine.start();
    expect(calls).toBe(2);
    expect(engine.status).toBe('playing');
    expect(engine.phase).toBe('moving');
    expect(engine.moving).toEqual({
      layer: 1,
      x: 90,
      width: BASE_WIDTH,
      dir: 1,
      speed: speedForLayer('standard', 1),
    });
    expect(engine.nextLayer).toBe(1);
  });

  it('uses the injectable rng for start position and direction with safe clamping', () => {
    const at = (rng: () => number, difficulty: Difficulty = 'standard'): StackingEngine => {
      const engine = new StackingEngine({ difficulty, rng });
      engine.start();
      return engine;
    };
    expect(at(constantRng(0)).moving?.x).toBe(0);
    expect(at(constantRng(0)).moving?.dir).toBe(-1);
    expect(at(constantRng(0.25)).moving?.x).toBeCloseTo(45, 6);
    expect(at(constantRng(0.25)).moving?.dir).toBe(-1);
    expect(at(constantRng(0.5)).moving?.x).toBeCloseTo(90, 6);
    expect(at(constantRng(0.5)).moving?.dir).toBe(1);
    expect(at(constantRng(0.75)).moving?.x).toBeCloseTo(135, 6);
    expect(at(constantRng(0.75)).moving?.dir).toBe(1);
    expect(at(constantRng(1)).moving?.x).toBeCloseTo(180, 6);
    expect(at(constantRng(1)).moving?.dir).toBe(1);
    // Out-of-range and broken rng values fall back safely.
    expect(at(constantRng(5)).moving?.x).toBeCloseTo(180, 6);
    expect(at(constantRng(-3)).moving?.x).toBe(0);
    expect(at(constantRng(Number.NaN)).moving?.x).toBeCloseTo(90, 6);
    expect(at(constantRng(Number.NaN)).moving?.dir).toBe(1);
    expect(
      at(() => {
        throw new Error('rng failure');
      }).moving,
    ).toEqual({ layer: 1, x: 90, width: BASE_WIDTH, dir: 1, speed: speedForLayer('standard', 1) });
  });

  it('resets to idle when switching difficulty, falling back to standard on bad input', () => {
    const engine = makeEngine('standard');
    placeAt(engine, 90);
    expect(engine.height).toBe(1);
    engine.setDifficulty('casual');
    expect(engine.difficulty).toBe('casual');
    expect(engine.config.id).toBe('casual');
    expect(engine.status).toBe('idle');
    expect(engine.phase).toBe('none');
    expect(engine.blocks).toHaveLength(1);
    expect(engine.height).toBe(0);
    expect(engine.score).toBe(0);
    expect(engine.moving).toBeNull();
    expect(engine.falling).toBeNull();

    engine.setDifficulty('bogus' as Difficulty);
    expect(engine.difficulty).toBe('standard');
    expect(engine.status).toBe('idle');

    const custom = new StackingEngine({ difficulty: 'casual' });
    expect(custom.difficulty).toBe('casual');
    const invalid = new StackingEngine({ difficulty: 'nope' as Difficulty });
    expect(invalid.difficulty).toBe('standard');
  });

  it('accepts drop only while the block is moving', () => {
    const engine = makeEngine();
    expect(engine.drop()).toBe(true);
    expect(engine.phase).toBe('falling');
    expect(engine.moving).toBeNull();
    expect(engine.falling).toEqual({
      layer: 1,
      x: 90,
      width: BASE_WIDTH,
      dropOffset: FALL_DISTANCE,
      velocity: 0,
    });
    expect(engine.drop()).toBe(false);
    engine.update(1 / 60);
    expect(engine.phase).toBe('falling');
    expect(engine.drop()).toBe(false);
  });

  it('can be reset and restarted cleanly from any phase', () => {
    const engine = makeEngine('casual');
    placeAt(engine, 90);
    engine.drop();
    engine.reset();
    expect(engine.status).toBe('idle');
    expect(engine.blocks).toHaveLength(1);
    expect(engine.score).toBe(0);
    expect(engine.falling).toBeNull();
    engine.start();
    expect(engine.status).toBe('playing');
    expect(engine.phase).toBe('moving');
    expect(engine.moving?.layer).toBe(1);
    expect(engine.moving?.speed).toBe(speedForLayer('casual', 1));
  });
});

describe('moving block', () => {
  it('advances horizontally and clamps oversized or invalid frame deltas', () => {
    const engine = makeEngine();
    const moving = engine.moving;
    if (!moving) throw new Error('expected moving block');
    expect(engine.update(0)).toEqual([]);
    expect(moving.x).toBe(90);
    expect(engine.update(-1)).toEqual([]);
    expect(engine.update(Number.NaN)).toEqual([]);
    expect(moving.x).toBe(90);

    engine.update(0.05);
    expect(moving.x).toBeCloseTo(90 + moving.speed * 0.05, 6);
    expect(moving.dir).toBe(1);

    // A huge delta is clamped to MAX_STEP_SECONDS.
    const before = moving.x;
    engine.update(10);
    expect(MAX_STEP_SECONDS).toBe(0.05);
    expect(moving.x).toBeCloseTo(before + moving.speed * MAX_STEP_SECONDS, 6);
  });

  it('bounces off both field edges and stays inside the range', () => {
    const engine = makeEngine();
    const moving = engine.moving;
    if (!moving) throw new Error('expected moving block');
    const range = FIELD_WIDTH - moving.width; // 180

    moving.x = range - 1;
    moving.dir = 1;
    engine.update(0.05); // +4.4 → reflects around range
    expect(moving.dir).toBe(-1);
    expect(moving.x).toBeCloseTo(2 * range - (range - 1 + moving.speed * 0.05), 6);

    moving.x = 2;
    moving.dir = -1;
    engine.update(0.05); // 2 − 4.4 → reflects to 2.4
    expect(moving.dir).toBe(1);
    expect(moving.x).toBeCloseTo(2.4, 6);
  });

  it('keeps oscillating inside [0, FIELD_WIDTH - width] over a long run', () => {
    const engine = makeEngine('challenge', seededRng(7));
    const moving = engine.moving;
    if (!moving) throw new Error('expected moving block');
    const range = FIELD_WIDTH - moving.width;
    let directionChanges = 0;
    let previousDir = moving.dir;
    for (let step = 0; step < 600; step += 1) {
      engine.update(1 / 60);
      expect(moving.x).toBeGreaterThanOrEqual(0);
      expect(moving.x).toBeLessThanOrEqual(range);
      expect(Math.abs(moving.dir)).toBe(1);
      if (moving.dir !== previousDir) {
        directionChanges += 1;
        previousDir = moving.dir;
      }
    }
    expect(directionChanges).toBeGreaterThan(2);
  });

  it('spawns the next block with the new top width and faster layer speed', () => {
    const engine = makeEngine('standard');
    placeAt(engine, 130); // cut right 40 → width 80, [130, 210]
    expect(engine.moving?.layer).toBe(2);
    expect(engine.moving?.width).toBe(80);
    expect(engine.moving?.speed).toBe(speedForLayer('standard', 2));
    expect(engine.moving?.speed).toBeGreaterThan(speedForLayer('standard', 1));
    expect(engine.moving?.x).toBeCloseTo(0.5 * (FIELD_WIDTH - 80), 6);
    // Range now matches the narrower block.
    const next = engine.moving;
    if (!next) throw new Error('expected moving block');
    next.x = FIELD_WIDTH - next.width - 0.5;
    next.dir = 1;
    engine.update(0.05);
    expect(next.dir).toBe(-1);
    expect(next.x).toBeLessThanOrEqual(FIELD_WIDTH - next.width);
  });
});

describe('falling block', () => {
  it('falls under gravity without drifting horizontally', () => {
    const engine = makeEngine();
    const startX = engine.moving?.x ?? 0;
    engine.drop();
    const falling = engine.falling;
    if (!falling) throw new Error('expected falling block');
    const dt = 0.016;
    expect(engine.update(dt)).toEqual([]);
    expect(falling.x).toBe(startX);
    expect(falling.velocity).toBeCloseTo(FALL_GRAVITY * dt, 6);
    expect(falling.dropOffset).toBeCloseTo(FALL_DISTANCE - FALL_GRAVITY * dt * dt, 6);
    expect(engine.status).toBe('playing');
    expect(engine.phase).toBe('falling');
  });

  it('clamps big frame deltas while falling', () => {
    const engine = makeEngine();
    engine.drop();
    const falling = engine.falling;
    if (!falling) throw new Error('expected falling block');
    engine.update(10); // clamped to 0.05 s
    expect(falling.velocity).toBeCloseTo(FALL_GRAVITY * MAX_STEP_SECONDS, 6);
    expect(falling.dropOffset).toBeCloseTo(
      FALL_DISTANCE - FALL_GRAVITY * MAX_STEP_SECONDS * MAX_STEP_SECONDS,
      6,
    );
    expect(engine.phase).toBe('falling');
  });

  it('lands in a fraction of a second and emits a single land event', () => {
    const engine = makeEngine();
    engine.drop();
    let steps = 0;
    const events: StackingEvent[] = [];
    while (engine.phase === 'falling' && steps < 200) {
      events.push(...engine.update(1 / 60));
      steps += 1;
    }
    expect(engine.phase).toBe('moving');
    expect(steps).toBeGreaterThan(3);
    expect(steps).toBeLessThan(30);
    expect(events).toHaveLength(1);
    expect(events[0]?.type).toBe('land');
    expect(engine.falling).toBeNull();
    expect(engine.lastResult).not.toBeNull();
  });
});

describe('perfect alignment', () => {
  it('snaps exactly aligned blocks, keeps full width and awards the perfect bonus', () => {
    const engine = makeEngine('standard');
    const events = placeAt(engine, 90);
    expect(events).toHaveLength(1);
    const result = firstLand(events);
    expect(result).toEqual({
      layer: 1,
      perfect: true,
      cut: false,
      cutSide: 'none',
      cutWidth: 0,
      overlap: 120,
      rawX: 90,
      offset: 0,
      tolerance: 5,
      x: 90,
      width: 120,
      widthBefore: 120,
      basePoints: 10,
      perfectBonus: 20,
      multiplier: 1,
      points: 30,
      perfectStreak: 1,
      height: 1,
      score: 30,
    });
    expect(engine.score).toBe(30);
    expect(engine.height).toBe(1);
    expect(engine.perfectCount).toBe(1);
    expect(engine.perfectStreak).toBe(1);
    expect(engine.bestStreak).toBe(1);
    expect(engine.cuts).toBe(0);
    expect(engine.blocks).toHaveLength(2);
    expect(engine.blocks[1]).toEqual({ layer: 1, x: 90, width: 120, perfect: true });
    expect(engine.lastResult).toBe(result);
    expect(engine.status).toBe('playing');
    expect(engine.phase).toBe('moving');
    expect(engine.moving?.layer).toBe(2);
    expect(engine.moving?.speed).toBe(speedForLayer('standard', 2));
  });

  it('treats "completely overlapping" (same x) as perfect without cutting', () => {
    const engine = makeEngine('standard');
    placeAt(engine, 130); // cut right 40 → block1 [130, 210] width 80
    expect(engine.topBlock).toEqual({ layer: 1, x: 130, width: 80, perfect: false });
    const result = firstLand(placeAt(engine, 130));
    expect(result.perfect).toBe(true);
    expect(result.cut).toBe(false);
    expect(result.cutWidth).toBe(0);
    expect(result.x).toBe(130);
    expect(result.width).toBe(80);
    expect(result.widthBefore).toBe(80);
    expect(engine.topBlock).toEqual({ layer: 2, x: 130, width: 80, perfect: true });
    // The already-cut width is preserved, not restored.
    expect(engine.topBlock.width).toBe(80);
  });

  it('accepts offsets up to and including the tolerance, on both sides', () => {
    const right = makeEngine('standard');
    const rightResult = firstLand(placeAt(right, 95)); // dx = +5 = tolerance
    expect(rightResult.perfect).toBe(true);
    expect(rightResult.offset).toBe(5);
    expect(rightResult.x).toBe(90);
    expect(rightResult.width).toBe(120);

    const left = makeEngine('standard');
    const leftResult = firstLand(placeAt(left, 85)); // dx = −5 = tolerance
    expect(leftResult.perfect).toBe(true);
    expect(leftResult.offset).toBe(-5);
    expect(leftResult.x).toBe(90);
    expect(leftResult.width).toBe(120);
  });

  it('cuts as soon as the offset exceeds the tolerance by a hair', () => {
    const right = makeEngine('standard');
    const rightResult = firstLand(placeAt(right, 95.001));
    expect(rightResult.perfect).toBe(false);
    expect(rightResult.cut).toBe(true);
    expect(rightResult.cutSide).toBe('right');
    expect(rightResult.offset).toBeCloseTo(5.001, 6);
    expect(rightResult.overlap).toBeCloseTo(114.999, 6);
    expect(rightResult.cutWidth).toBeCloseTo(5.001, 6);
    expect(rightResult.x).toBeCloseTo(95.001, 6);
    expect(rightResult.width).toBeCloseTo(114.999, 6);
    expect(right.score).toBe(10);

    const left = makeEngine('standard');
    const leftResult = firstLand(placeAt(left, 84.999));
    expect(leftResult.perfect).toBe(false);
    expect(leftResult.cutSide).toBe('left');
    expect(leftResult.x).toBe(90);
    expect(leftResult.width).toBeCloseTo(114.999, 6);
    expect(leftResult.cutWidth).toBeCloseTo(5.001, 6);
    expect(left.score).toBe(10);
  });

  it('applies each difficulty tolerance to the same offset', () => {
    // Offset 4 units at full width: perfect in casual & standard, a cut in challenge.
    const casual = makeEngine('casual');
    expect(firstLand(placeAt(casual, 94)).perfect).toBe(true);
    const standard = makeEngine('standard');
    expect(firstLand(placeAt(standard, 94)).perfect).toBe(true);
    const challenge = makeEngine('challenge');
    const challengeResult = firstLand(placeAt(challenge, 94));
    expect(challengeResult.perfect).toBe(false);
    expect(challengeResult.cut).toBe(true);
    expect(challengeResult.cutSide).toBe('right');
    expect(challengeResult.tolerance).toBe(3);
    expect(challengeResult.cutWidth).toBeCloseTo(4, 6);
  });

  it('narrows the perfect tolerance as the tower gets thinner', () => {
    const engine = makeEngine('standard');
    placeAt(engine, 110); // block1 [110, 210] width 100 → tolerance 5
    placeAt(engine, 150); // block2 [150, 210] width 60
    expect(engine.height).toBe(2);
    expect(engine.topBlock.width).toBe(60);
    const tolerance60 = effectiveTolerance(difficultyConfig('standard'), 60);
    expect(tolerance60).toBeCloseTo(3.3, 6);

    // dx = 3.29 → within the 3.3 tolerance, so it snaps back to x = 150.
    const perfect = firstLand(placeAt(engine, 150 + 3.29));
    expect(perfect.perfect).toBe(true);
    expect(perfect.tolerance).toBeCloseTo(3.3, 6);
    expect(perfect.x).toBeCloseTo(150, 6);
    expect(perfect.width).toBeCloseTo(60, 6);
    expect(engine.topBlock.width).toBeCloseTo(60, 6);

    // Next block at dx = 3.35 → cut right, keeping ~56.65 width.
    const cut = firstLand(placeAt(engine, 150 + 3.35));
    expect(cut.perfect).toBe(false);
    expect(cut.cutSide).toBe('right');
    expect(cut.width).toBeCloseTo(56.65, 6);
    expect(cut.x).toBeCloseTo(153.35, 6);
  });

  it('keeps a perfect streak multiplier at the same width when snapping', () => {
    const engine = makeEngine('standard');
    firstLand(placeAt(engine, 93)); // snapped to x = 90, width 120
    expect(engine.topBlock.x).toBe(90);
    expect(engine.topBlock.width).toBe(120);
    const result = firstLand(placeAt(engine, 88)); // raw x 88, snaps to 90
    expect(result.perfect).toBe(true);
    expect(result.rawX).toBe(88);
    expect(result.offset).toBe(-2);
    expect(result.x).toBe(90);
    expect(result.width).toBe(120);
    expect(engine.topBlock).toEqual({ layer: 2, x: 90, width: 120, perfect: true });
  });
});

describe('partial overlap and edge clipping', () => {
  it('cuts the overhang on the left and keeps the overlap', () => {
    const engine = makeEngine('standard');
    const result = firstLand(placeAt(engine, 70));
    // Foundation [90, 210], falling [70, 190] → overlap [90, 190].
    expect(result).toEqual({
      layer: 1,
      perfect: false,
      cut: true,
      cutSide: 'left',
      cutWidth: 20,
      overlap: 100,
      rawX: 70,
      offset: -20,
      tolerance: 5,
      x: 90,
      width: 100,
      widthBefore: 120,
      basePoints: 10,
      perfectBonus: 0,
      multiplier: 1,
      points: 10,
      perfectStreak: 0,
      height: 1,
      score: 10,
    });
    expect(engine.blocks[1]).toEqual({ layer: 1, x: 90, width: 100, perfect: false });
    expect(engine.score).toBe(10);
    expect(engine.cuts).toBe(1);
    expect(engine.perfectCount).toBe(0);
    expect(engine.moving?.width).toBe(100);
    expect(engine.moving?.layer).toBe(2);
  });

  it('cuts the overhang on the right and updates the final position', () => {
    const engine = makeEngine('standard');
    const result = firstLand(placeAt(engine, 130));
    // Foundation [90, 210], falling [130, 250] → overlap [130, 210].
    expect(result.perfect).toBe(false);
    expect(result.cut).toBe(true);
    expect(result.cutSide).toBe('right');
    expect(result.cutWidth).toBe(40);
    expect(result.overlap).toBe(80);
    expect(result.rawX).toBe(130);
    expect(result.offset).toBe(40);
    expect(result.x).toBe(130);
    expect(result.width).toBe(80);
    expect(result.widthBefore).toBe(120);
    expect(result.points).toBe(10);
    expect(engine.blocks[1]).toEqual({ layer: 1, x: 130, width: 80, perfect: false });
    expect(engine.perfectStreak).toBe(0);
    expect(engine.score).toBe(10);
  });

  it('chains cuts across multiple layers, shrinking the block each time', () => {
    const engine = makeEngine('standard');
    const r1 = firstLand(placeAt(engine, 110)); // [110, 210] w100, cut right 20
    expect(r1.x).toBe(110);
    expect(r1.width).toBe(100);
    expect(r1.cutWidth).toBe(20);
    const r2 = firstLand(placeAt(engine, 150)); // [150, 210] w60, cut right 40
    expect(r2.x).toBe(150);
    expect(r2.width).toBe(60);
    expect(r2.cutWidth).toBe(40);
    expect(r2.cutSide).toBe('right');
    expect(r2.widthBefore).toBe(100);
    expect(r2.tolerance).toBe(5);
    expect(engine.height).toBe(2);
    expect(engine.score).toBe(20);
    expect(engine.cuts).toBe(2);
    expect(engine.moving?.width).toBe(60);
    expect(engine.moving?.layer).toBe(3);
    expect(engine.moving?.speed).toBe(speedForLayer('standard', 3));
  });

  it('keeps even a tiny positive overlap and stays losable for narrow blocks', () => {
    const engine = makeEngine('standard');
    buildNarrowTower(engine); // top [150, 210] w60
    // Next block [90.5, 150.5] overlaps the top by just 0.5.
    const clipped = firstLand(placeAt(engine, 90.5));
    expect(clipped.perfect).toBe(false);
    expect(clipped.cut).toBe(true);
    expect(clipped.cutSide).toBe('left');
    expect(clipped.overlap).toBeCloseTo(0.5, 6);
    expect(clipped.cutWidth).toBeCloseTo(59.5, 6);
    expect(clipped.x).toBeCloseTo(150, 6);
    expect(clipped.width).toBeCloseTo(0.5, 6);
    expect(engine.height).toBe(3);
    expect(engine.status).toBe('playing');
    expect(engine.moving?.width).toBeCloseTo(0.5, 6);

    // Perfect tolerance is always under 45% of the width, so an edge-touch miss is still possible.
    const tolerance = effectiveTolerance(difficultyConfig('standard'), 0.5);
    expect(tolerance).toBeCloseTo(0.225, 6);
    expect(tolerance).toBeLessThan(0.5);
    const moving = engine.moving;
    if (!moving) throw new Error('expected moving block');
    moving.x = 150 + 0.5; // touching the right edge only → zero overlap
    const events = dropAndSettle(engine);
    expect(events[0]?.type).toBe('game-over');
    expect(engine.status).toBe('over');
    expect(engine.height).toBe(3);
  });

  it('counts an exact edge-touch as zero overlap and a miss', () => {
    const engine = makeEngine('standard');
    buildNarrowTower(engine); // top [150, 210] w60
    const moving = engine.moving;
    if (!moving) throw new Error('expected moving block');
    moving.x = 210; // [210, 270] touches the top's right edge
    const events = dropAndSettle(engine);
    expect(events).toHaveLength(1);
    expect(events[0]?.type).toBe('game-over');
    expect(engine.status).toBe('over');
  });
});

describe('game over', () => {
  it('ends the run when the block completely misses the tower', () => {
    const engine = makeEngine('standard');
    buildNarrowTower(engine);
    expect(engine.height).toBe(2);
    expect(engine.score).toBe(20);
    const moving = engine.moving;
    if (!moving) throw new Error('expected moving block');
    moving.x = 240; // [240, 300] vs top [150, 210] → fully separated
    const events = dropAndSettle(engine);
    expect(events).toHaveLength(1);
    const over = events[0];
    expect(over?.type).toBe('game-over');
    if (!over || over.type !== 'game-over') throw new Error('expected game-over');
    expect(over.summary).toEqual({
      difficulty: 'standard',
      score: 20,
      height: 2,
      perfectCount: 0,
      bestStreak: 0,
      cuts: 2,
      medal: null,
    });
    expect(over.missed).toEqual({ layer: 3, x: 240, width: 60 });
    expect(engine.status).toBe('over');
    expect(engine.phase).toBe('none');
    expect(engine.moving).toBeNull();
    expect(engine.falling).toBeNull();
    expect(engine.lastMiss).toEqual({ layer: 3, x: 240, width: 60 });
    expect(engine.lastResult).toBeNull();
    expect(engine.height).toBe(2);
    expect(engine.score).toBe(20);
    expect(engine.blocks).toHaveLength(3);
    expect(engine.drop()).toBe(false);
    expect(engine.update(1 / 60)).toEqual([]);
    expect(engine.update(5)).toEqual([]);
    expect(engine.summary()).toEqual(over.summary);
  });

  it('loses the streak snapshot and reports the best streak in the summary', () => {
    const engine = makeEngine('standard');
    firstLand(placeAt(engine, 90)); // perfect 1
    firstLand(placeAt(engine, 90)); // perfect 2
    firstLand(placeAt(engine, 120)); // cut right 30 → [120, 210] w90, streak reset
    expect(engine.perfectStreak).toBe(0);
    expect(engine.bestStreak).toBe(2);
    expect(engine.score).toBe(85);
    firstLand(placeAt(engine, 150)); // dx 30 → cut right 30 → [150, 210] w60
    expect(engine.score).toBe(95);
    const moving = engine.moving;
    if (!moving) throw new Error('expected moving block');
    moving.x = 240;
    const events = dropAndSettle(engine);
    const over = events[0];
    if (!over || over.type !== 'game-over') throw new Error('expected game-over');
    expect(over.summary).toMatchObject({
      score: 95,
      height: 4,
      perfectCount: 2,
      bestStreak: 2,
      cuts: 2,
      medal: null,
    });
    expect(engine.perfectStreak).toBe(0);
  });

  it('always allows the very first block to land somewhere on the foundation', () => {
    for (const sample of [0, 0.1, 0.25, 0.5, 0.75, 0.9, 1]) {
      const engine = makeEngine('standard', constantRng(sample));
      const events = dropAndSettle(engine);
      expect(engine.status).toBe('playing');
      expect(engine.height).toBe(1);
      expect(events.some((event) => event.type === 'game-over')).toBe(false);
    }
  });

  it('restarts cleanly after game over', () => {
    const engine = makeEngine('standard');
    buildNarrowTower(engine);
    const moving = engine.moving;
    if (!moving) throw new Error('expected moving block');
    moving.x = 240;
    dropAndSettle(engine);
    expect(engine.status).toBe('over');
    engine.start();
    expect(engine.status).toBe('playing');
    expect(engine.phase).toBe('moving');
    expect(engine.height).toBe(0);
    expect(engine.score).toBe(0);
    expect(engine.cuts).toBe(0);
    expect(engine.blocks).toHaveLength(1);
    expect(engine.lastMiss).toBeNull();
    expect(engine.lastResult).toBeNull();
    expect(engine.moving?.layer).toBe(1);
  });
});

describe('combo scoring and milestones through play', () => {
  it('builds consecutive-perfect multipliers through the cap', () => {
    const engine = makeEngine('standard');
    const points: number[] = [];
    const multipliers: number[] = [];
    for (let layer = 1; layer <= 5; layer += 1) {
      const result = firstLand(placeAt(engine, 90));
      expect(result.perfect).toBe(true);
      expect(result.perfectStreak).toBe(layer);
      points.push(result.points);
      multipliers.push(result.multiplier);
    }
    expect(points).toEqual([30, 45, 60, 75, 90]);
    expect(multipliers).toEqual([1, 1.5, 2, 2.5, 3]);
    expect(engine.score).toBe(300);
    expect(engine.perfectCount).toBe(5);
    expect(engine.bestStreak).toBe(5);
    expect(engine.perfectStreak).toBe(5);
    expect(engine.height).toBe(5);
  });

  it('resets the perfect streak on a cut and restarts the multiplier at ×1', () => {
    const engine = makeEngine('standard');
    firstLand(placeAt(engine, 90));
    firstLand(placeAt(engine, 90));
    expect(engine.score).toBe(75);
    expect(engine.perfectStreak).toBe(2);

    const cut = firstLand(placeAt(engine, 120)); // [120, 210] w90
    expect(cut.perfect).toBe(false);
    expect(cut.multiplier).toBe(1);
    expect(cut.perfectBonus).toBe(0);
    expect(cut.points).toBe(10);
    expect(cut.perfectStreak).toBe(0);
    expect(engine.score).toBe(85);
    expect(engine.perfectStreak).toBe(0);
    expect(engine.bestStreak).toBe(2);
    expect(engine.perfectCount).toBe(2);

    const next = firstLand(placeAt(engine, 120));
    expect(next.perfect).toBe(true);
    expect(next.perfectStreak).toBe(1);
    expect(next.multiplier).toBe(1);
    expect(next.points).toBe(30);
    expect(engine.score).toBe(115);
    expect(engine.bestStreak).toBe(2);
  });

  it('raises base points after every 10 layers', () => {
    const engine = makeEngine('standard');
    for (let layer = 1; layer <= 10; layer += 1) {
      const result = firstLand(placeAt(engine, 90));
      expect(result.basePoints).toBe(10);
      if (layer === 1) expect(result.points).toBe(30);
      else if (layer === 2) expect(result.points).toBe(45);
      else if (layer === 3) expect(result.points).toBe(60);
      else if (layer === 4) expect(result.points).toBe(75);
      else expect(result.points).toBe(90);
    }
    // 30 + 45 + 60 + 75 + 90 × 6 = 750
    expect(engine.score).toBe(750);
    const eleventh = firstLand(placeAt(engine, 90));
    expect(eleventh.layer).toBe(11);
    expect(eleventh.basePoints).toBe(15);
    expect(eleventh.multiplier).toBe(3);
    expect(eleventh.points).toBe(105);
    expect(eleventh.score).toBe(855);
  });

  it('emits milestone events at 10 / 20 / 40 / 60 layers with the matching medals', () => {
    const engine = makeEngine('casual');
    const milestones: { height: number; id: string; label: string }[] = [];
    let lastEvents: StackingEvent[] = [];
    for (let layer = 1; layer <= 60; layer += 1) {
      lastEvents = placeAt(engine, 90);
      for (const event of lastEvents) {
        if (event.type === 'milestone') {
          milestones.push({ height: event.height, id: event.medal.id, label: event.medal.label });
        }
      }
      if (layer === 10) {
        expect(lastEvents.map((event) => event.type)).toEqual(['land', 'milestone']);
        expect(engine.summary().medal).toBe('bronze');
      }
      if (layer === 11) {
        expect(lastEvents.map((event) => event.type)).toEqual(['land']);
        expect(engine.summary().medal).toBe('bronze');
      }
      if (layer === 20) expect(engine.summary().medal).toBe('silver');
      if (layer === 40) expect(engine.summary().medal).toBe('gold');
      if (layer === 60) expect(engine.summary().medal).toBe('diamond');
    }
    expect(milestones).toEqual([
      { height: 10, id: 'bronze', label: '青铜' },
      { height: 20, id: 'silver', label: '白银' },
      { height: 40, id: 'gold', label: '黄金' },
      { height: 60, id: 'diamond', label: '钻石' },
    ]);
    expect(engine.height).toBe(60);
    expect(engine.perfectCount).toBe(60);
    expect(engine.bestStreak).toBe(60);
    expect(engine.cuts).toBe(0);
    expect(engine.score).toBeGreaterThan(750);
    // At max multiplier every layer scores (base + 20) × 3.
    const summary = engine.summary();
    expect(summary.medal).toBe('diamond');
    expect(summary.difficulty).toBe('casual');
  });

  it('reports a full run summary for mixed placements', () => {
    const engine = makeEngine('standard');
    firstLand(placeAt(engine, 90)); // perfect layer 1: +30
    firstLand(placeAt(engine, 90)); // perfect layer 2: +45
    firstLand(placeAt(engine, 120)); // cut layer 3: +10, block [120, 210] w90
    expect(engine.summary()).toEqual({
      difficulty: 'standard',
      score: 85,
      height: 3,
      perfectCount: 2,
      bestStreak: 2,
      cuts: 1,
      medal: null,
    });
  });
});

describe('determinism', () => {
  function runScript(seed: number): {
    events: string[];
    snapshots: string[];
    final: string;
  } {
    const engine = new StackingEngine({ difficulty: 'standard', rng: seededRng(seed) });
    const events: string[] = [];
    const snapshots: string[] = [];
    engine.start();
    for (let round = 0; round < 14; round += 1) {
      const steps = ((round * 7) % 19) + 2;
      for (let step = 0; step < steps; step += 1) {
        for (const event of engine.update(1 / 60)) events.push(JSON.stringify(event));
      }
      if (engine.status === 'playing' && engine.phase === 'moving') {
        const accepted = engine.drop();
        if (accepted && round % 3 === 0) {
          // Occasionally inject a tiny mid-fall pause to confirm dt handling stays deterministic.
          engine.update(0);
        }
        events.push(`drop:${accepted}:${round}`);
      }
      for (let step = 0; step < 90; step += 1) {
        if (engine.status !== 'playing' || engine.phase !== 'falling') break;
        for (const event of engine.update(1 / 60)) events.push(JSON.stringify(event));
      }
      snapshots.push(
        JSON.stringify({
          status: engine.status,
          phase: engine.phase,
          height: engine.height,
          score: engine.score,
          blocks: engine.blocks,
          moving: engine.moving,
          falling: engine.falling,
          lastMiss: engine.lastMiss,
        }),
      );
      if (engine.status === 'over' && round < 13) engine.start();
    }
    return { events, snapshots, final: JSON.stringify(engine.summary()) };
  }

  it('produces identical events and states for the same seed and actions', () => {
    const first = runScript(20260101);
    const second = runScript(20260101);
    expect(second.events).toEqual(first.events);
    expect(second.snapshots).toEqual(first.snapshots);
    expect(second.final).toEqual(first.final);
    expect(first.events.length).toBeGreaterThan(0);
    expect(first.snapshots.length).toBeGreaterThan(3);
  });

  it('changes the first spawn when the seed changes', () => {
    const a = new StackingEngine({ difficulty: 'standard', rng: seededRng(1) });
    const b = new StackingEngine({ difficulty: 'standard', rng: seededRng(987654321) });
    a.start();
    b.start();
    expect(a.moving?.x).not.toBeCloseTo(b.moving?.x ?? -1, 6);
  });

  it('advances identically when frames are split vs merged within the dt clamp', () => {
    const a = makeEngine('challenge', seededRng(42));
    const b = makeEngine('challenge', seededRng(42));
    a.update(0.02);
    a.update(0.02);
    b.update(0.04);
    expect(a.moving?.x).toBeCloseTo(b.moving?.x ?? -1, 6);
    expect(a.moving?.dir).toBe(b.moving?.dir);
  });
});
