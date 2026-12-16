import { describe, expect, it } from 'vitest';
import type { RunSummary } from './engine';
import { computeLayout, describeRun } from './renderer';

const summary: RunSummary = {
  score: 18,
  time: 42.6,
  stage: 2,
  flaps: 31,
  reason: 'pipe',
  grade: 'silver',
};

describe('sky glider layout', () => {
  it('fits a tall desktop stage by height and centres the portrait field', () => {
    const layout = computeLayout(1280, 800, 2, 44);
    expect(layout.dpr).toBe(2);
    expect(layout.scale).toBeCloseTo(800 / 720, 5);
    expect(layout.fieldH).toBeCloseTo(800, 5);
    expect(layout.fieldW).toBeCloseTo((480 / 720) * 800, 5);
    expect(layout.fieldX).toBeCloseTo((1280 - layout.fieldW) / 2, 5);
    expect(layout.fieldY).toBeCloseTo(0, 5);
    expect(layout.ui).toBeCloseTo(1.1111, 3);
  });

  it('fills a portrait phone by width and letterboxes vertically', () => {
    const layout = computeLayout(390, 652, 3, 44);
    expect(layout.scale).toBeCloseTo(390 / 480, 5);
    expect(layout.fieldW).toBeCloseTo(390, 5);
    expect(layout.fieldH).toBeCloseTo(585, 5);
    expect(layout.fieldX).toBeCloseTo(0, 5);
    expect(layout.fieldY).toBeCloseTo((652 - 585) / 2, 5);
    expect(layout.ui).toBeCloseTo(0.8125, 4);
  });

  it('keeps the field playable in a short landscape phone', () => {
    const layout = computeLayout(844, 390, 3, 44);
    expect(layout.scale).toBeCloseTo(390 / 720, 5);
    expect(layout.fieldW).toBeCloseTo(260, 5);
    expect(layout.fieldH).toBeCloseTo(390, 5);
    expect(layout.fieldX).toBeCloseTo(292, 5);
    expect(layout.fieldY).toBeCloseTo(0, 5);
    expect(layout.ui).toBe(0.8);
    expect(layout.topInset).toBe(44);
  });

  it('clamps degenerate sizes and the UI scale', () => {
    const tiny = computeLayout(0, 0, 0, -10);
    expect(tiny.cssW).toBe(1);
    expect(tiny.cssH).toBe(1);
    expect(tiny.dpr).toBe(0.5);
    expect(tiny.topInset).toBe(0);
    expect(tiny.ui).toBe(0.8);
    expect(tiny.scale).toBeGreaterThan(0);

    const huge = computeLayout(4000, 4000, 2, 40);
    expect(huge.ui).toBe(1.2);
    expect(huge.fieldW).toBeLessThanOrEqual(4000);
    expect(huge.fieldH).toBeLessThanOrEqual(4000);
  });
});

describe('describeRun', () => {
  it('summarizes a finished run for assistive text', () => {
    expect(describeRun(null)).toBe('尚未开始');
    expect(describeRun(summary)).toBe('得分 18，银羽，拍翼 31 次');
  });
});
