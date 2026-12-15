import { describe, expect, it } from 'vitest';
import { FIELD_HEIGHT, FIELD_WIDTH, STAGE_DISTANCES } from './engine';
import { computeLayout, currentPalette, formatNumber } from './renderer';

describe('endless runner layout', () => {
  it('fits the square field uniformly inside the stage', () => {
    const layout = computeLayout(1280, 800, 2, 40);
    expect(layout.dpr).toBe(2);
    expect(layout.scale).toBeCloseTo(760 / FIELD_HEIGHT, 6);
    expect(layout.fieldSize).toBeCloseTo(760, 6);
    expect(layout.fieldX).toBeCloseTo((1280 - 760) / 2, 6);
    expect(layout.fieldY).toBeCloseTo(40, 6);
    expect(layout.fieldSize / layout.scale).toBeCloseTo(FIELD_WIDTH, 6);
  });

  it('centres the field on a portrait phone without stretching', () => {
    const layout = computeLayout(390, 600, 3, 40);
    expect(layout.fieldSize).toBeCloseTo(390, 6);
    expect(layout.scale).toBeCloseTo(390 / FIELD_WIDTH, 6);
    expect(layout.fieldX).toBeCloseTo(0, 6);
    expect(layout.fieldY).toBeGreaterThan(40);
    expect(layout.fieldX + layout.fieldSize).toBeLessThanOrEqual(390);
    expect(layout.fieldY + layout.fieldSize).toBeLessThanOrEqual(600);
  });

  it('stays inside 320px wide stages and short landscape stages', () => {
    for (const [width, height] of [
      [320, 568],
      [844, 390],
      [360, 640],
    ]) {
      const layout = computeLayout(width!, height!, 1, 44);
      expect(layout.fieldX).toBeGreaterThanOrEqual(-0.01);
      expect(layout.fieldY).toBeGreaterThanOrEqual(43.99);
      expect(layout.fieldX + layout.fieldSize).toBeLessThanOrEqual(width! + 0.01);
      expect(layout.fieldY + layout.fieldSize).toBeLessThanOrEqual(height! + 0.01);
      expect(layout.fieldSize).toBeGreaterThan(0);
    }
  });

  it('does not divide by zero for tiny stages', () => {
    const layout = computeLayout(1, 1, 1, 40);
    expect(layout.scale).toBeGreaterThan(0);
    expect(Number.isFinite(layout.fieldX)).toBe(true);
    expect(Number.isFinite(layout.fieldY)).toBe(true);
  });
});

describe('endless runner formatting and palette', () => {
  it('groups scores with commas', () => {
    expect(formatNumber(0)).toBe('0');
    expect(formatNumber(12)).toBe('12');
    expect(formatNumber(1234)).toBe('1,234');
    expect(formatNumber(1_234_567)).toBe('1,234,567');
    expect(formatNumber(Number.NaN)).toBe('0');
    expect(formatNumber(-5)).toBe('0');
  });

  it('blends the sky palette across stages', () => {
    const dawn = currentPalette(0, 1);
    const night = currentPalette(STAGE_DISTANCES[3]!, 4);
    expect(dawn.starAlpha).toBeLessThan(0.4);
    expect(night.starAlpha).toBeGreaterThan(0.8);
    const transitioning = currentPalette(STAGE_DISTANCES[1]! - 40, 1);
    expect(transitioning.top).not.toBe(dawn.top);
  });
});
