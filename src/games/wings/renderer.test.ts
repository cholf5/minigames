import { describe, expect, it } from 'vitest';
import { FIELD_HEIGHT, FIELD_WIDTH, type RunSummary } from './engine';
import {
  computeLayout,
  describeRun,
  difficultyLabel,
  formatDuration,
  gradeLabel,
  reasonLabel,
} from './renderer';

const summary: RunSummary = {
  score: 12,
  time: 65.4,
  stage: 3,
  flaps: 27,
  reason: 'obstacle',
  grade: 'silver',
  difficulty: 'standard',
};

describe('wings layout', () => {
  it('fits a wide desktop stage by height, reserves the toolbar and centres the field', () => {
    const layout = computeLayout(1280, 800, 2, 44);
    expect(layout.dpr).toBe(2);
    expect(layout.topInset).toBe(44);
    expect(layout.scale).toBeCloseTo((800 - 44) / FIELD_HEIGHT, 5);
    expect(layout.fieldH).toBeCloseTo(756, 5);
    expect(layout.fieldW).toBeCloseTo(FIELD_WIDTH * layout.scale, 5);
    expect(layout.fieldX).toBeCloseTo((1280 - layout.fieldW) / 2, 5);
    expect(layout.fieldY).toBeCloseTo(44, 5);
    expect(layout.ui).toBe(1.3);
  });

  it('fills a portrait phone by width and centres the field vertically below the toolbar', () => {
    const layout = computeLayout(390, 780, 3, 42);
    expect(layout.scale).toBeCloseTo(390 / FIELD_WIDTH, 5);
    expect(layout.fieldW).toBeCloseTo(390, 5);
    expect(layout.fieldH).toBeCloseTo((390 / FIELD_WIDTH) * FIELD_HEIGHT, 5);
    expect(layout.fieldX).toBeCloseTo(0, 5);
    const available = 780 - 42;
    expect(layout.fieldY).toBeCloseTo(42 + (available - layout.fieldH) / 2, 5);
    expect(layout.ui).toBeCloseTo(layout.fieldH / 400, 3);
    expect(layout.ui).toBeGreaterThanOrEqual(0.7);
  });

  it('keeps the field playable on a small 320-wide phone', () => {
    const layout = computeLayout(304, 500, 2, 42);
    expect(layout.scale).toBeCloseTo(304 / FIELD_WIDTH, 5);
    expect(layout.fieldW).toBeCloseTo(304, 5);
    expect(layout.fieldH).toBeCloseTo((304 / FIELD_WIDTH) * FIELD_HEIGHT, 5);
    expect(layout.fieldX).toBeCloseTo(0, 5);
    expect(layout.fieldY).toBeGreaterThan(42);
    expect(layout.fieldY + layout.fieldH).toBeLessThanOrEqual(500);
    expect(layout.ui).toBe(0.7);
  });

  it('keeps the field playable on a short landscape phone', () => {
    const layout = computeLayout(844, 310, 3, 42);
    expect(layout.scale).toBeCloseTo((310 - 42) / FIELD_HEIGHT, 5);
    expect(layout.fieldH).toBeCloseTo(268, 5);
    expect(layout.fieldW).toBeCloseTo(268 * (FIELD_WIDTH / FIELD_HEIGHT), 5);
    expect(layout.fieldX).toBeCloseTo((844 - layout.fieldW) / 2, 5);
    expect(layout.fieldY).toBeCloseTo(42, 5);
    expect(layout.ui).toBe(0.7);
    expect(layout.fieldX).toBeGreaterThan(0);
  });

  it('clamps degenerate sizes, dpr and toolbar insets', () => {
    const tiny = computeLayout(0, 0, 0, -10);
    expect(tiny.cssW).toBe(1);
    expect(tiny.cssH).toBe(1);
    expect(tiny.dpr).toBe(0.5);
    expect(tiny.topInset).toBe(0);
    expect(tiny.ui).toBe(0.7);
    expect(tiny.scale).toBeCloseTo(0.05, 5);

    const huge = computeLayout(4000, 4000, 2, 40);
    expect(huge.ui).toBe(1.3);
    expect(huge.scale).toBeCloseTo(4000 / FIELD_WIDTH, 5);
    expect(huge.fieldW).toBeCloseTo(4000, 5);
    expect(huge.fieldH).toBeLessThanOrEqual(4000);
    expect(huge.fieldY).toBeGreaterThanOrEqual(40);

    const oversizedToolbar = computeLayout(360, 100, 1, 500);
    expect(oversizedToolbar.topInset).toBe(99);
    expect(oversizedToolbar.scale).toBeGreaterThan(0);
  });
});

describe('wings labels and assistive text', () => {
  it('formats durations as mm:ss', () => {
    expect(formatDuration(0)).toBe('00:00');
    expect(formatDuration(9.9)).toBe('00:09');
    expect(formatDuration(65.4)).toBe('01:05');
    expect(formatDuration(3600)).toBe('60:00');
    expect(formatDuration(-4)).toBe('00:00');
    expect(formatDuration(Number.NaN)).toBe('00:00');
  });

  it('labels grades, crash reasons and difficulties', () => {
    expect(gradeLabel('gold')).toBe('金牌');
    expect(gradeLabel('silver')).toBe('银牌');
    expect(gradeLabel('bronze')).toBe('铜牌');
    expect(gradeLabel('none')).toBe('未获奖牌');
    expect(reasonLabel('obstacle')).toBe('撞上了风车石柱');
    expect(reasonLabel('ground')).toBe('落回了草坡');
    expect(reasonLabel('ceiling')).toBe('冲出了云顶');
    expect(reasonLabel(null)).toBe('飞行结束');
    expect(difficultyLabel('relaxed')).toBe('悠闲');
    expect(difficultyLabel('standard')).toBe('标准');
    expect(difficultyLabel('challenge')).toBe('挑战');
  });

  it('summarizes a finished run for assistive text', () => {
    expect(describeRun(null)).toBe('尚未开始');
    expect(describeRun(summary)).toBe('得分 12，银牌，振翅 27 次，标准难度');
  });
});
