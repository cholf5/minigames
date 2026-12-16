import { describe, expect, it } from 'vitest';
import { computeLayout, formatTime } from './renderer';
import { FIELD_HEIGHT, VIEW_MIN_WIDTH } from './engine';

describe('pixel jump layout', () => {
  it('fills a desktop stage height and keeps the world aspect', () => {
    const layout = computeLayout(1280, 720, 2);
    expect(layout.scale).toBeCloseTo(720 / FIELD_HEIGHT, 5);
    expect(layout.fieldHeight).toBeCloseTo(720, 3);
    expect(layout.fieldY).toBeCloseTo(0, 3);
    expect(layout.fieldWidth).toBe(1280);
    expect(layout.compact).toBe(false);
    expect(layout.visibleWorldWidth).toBeGreaterThan(VIEW_MIN_WIDTH);
  });

  it('centres a letterboxed field on very tall narrow screens', () => {
    const layout = computeLayout(320, 480, 2);
    expect(layout.scale).toBeCloseTo(320 / VIEW_MIN_WIDTH, 5);
    expect(layout.visibleWorldWidth).toBeCloseTo(VIEW_MIN_WIDTH, 4);
    expect(layout.fieldHeight).toBeLessThanOrEqual(480);
    expect(layout.fieldY).toBeGreaterThan(0);
    expect(layout.compact).toBe(true);
  });

  it('keeps at least the minimum view width on landscape phones', () => {
    const layout = computeLayout(844, 390, 3);
    expect(layout.scale).toBeCloseTo(390 / FIELD_HEIGHT, 5);
    expect(layout.visibleWorldWidth).toBeGreaterThan(VIEW_MIN_WIDTH);
    expect(layout.fieldHeight).toBeLessThanOrEqual(390 + 1e-6);
    expect(layout.dpr).toBe(3);
    expect(layout.compact).toBe(false);
  });

  it('handles degenerate sizes without producing zeros or NaNs', () => {
    const layout = computeLayout(0, 0, 0);
    expect(layout.width).toBeGreaterThan(0);
    expect(layout.height).toBeGreaterThan(0);
    expect(layout.scale).toBeGreaterThan(0);
    expect(Number.isFinite(layout.visibleWorldWidth)).toBe(true);
    expect(layout.dpr).toBeGreaterThan(0);
  });
});

describe('formatTime', () => {
  it('renders tenths with a padded seconds field', () => {
    expect(formatTime(0)).toBe('0:00.0');
    expect(formatTime(9_400)).toBe('0:09.4');
    expect(formatTime(63_450)).toBe('1:03.4');
    expect(formatTime(59_999)).toBe('0:59.9');
    expect(formatTime(600_000)).toBe('10:00.0');
  });

  it('clamps invalid input', () => {
    expect(formatTime(-500)).toBe('0:00.0');
    expect(formatTime(Number.NaN)).toBe('0:00.0');
    expect(formatTime(Number.POSITIVE_INFINITY)).toBe('0:00.0');
  });
});
