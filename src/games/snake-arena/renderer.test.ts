import { describe, expect, it } from 'vitest';
import { BASE_SPEED, FIELD_SIZE } from './engine';
import { computeLayout, fieldToScreen, formatScore, formatSpeed } from './renderer';

describe('snake arena layout', () => {
  it('centres a square arena under the top HUD in portrait', () => {
    const layout = computeLayout(390, 778, 2, 34);
    expect(layout.sideHud).toBe(false);
    expect(layout.fieldSize).toBeGreaterThan(240);
    expect(layout.fieldX).toBeGreaterThanOrEqual(0);
    expect(layout.fieldX + layout.fieldSize).toBeLessThanOrEqual(390);
    expect(layout.fieldY).toBeGreaterThanOrEqual(layout.toolbarH + layout.hudH);
    expect(layout.fieldY + layout.fieldSize).toBeLessThanOrEqual(778);
    expect(layout.fieldX * 2 + layout.fieldSize).toBeCloseTo(390, 6);
    expect(layout.scale).toBeCloseTo(layout.fieldSize / FIELD_SIZE, 8);
  });

  it('fits a 320px phone without horizontal overflow', () => {
    const layout = computeLayout(320, 568, 2, 34);
    expect(layout.sideHud).toBe(false);
    expect(layout.fieldX).toBeGreaterThanOrEqual(0);
    expect(layout.fieldX + layout.fieldSize).toBeLessThanOrEqual(320);
    expect(layout.fieldY + layout.fieldSize).toBeLessThanOrEqual(568);
    expect(layout.scale).toBeGreaterThan(0.3);
  });

  it('moves the HUD into a side column on short landscape windows', () => {
    const layout = computeLayout(844, 390, 2, 34);
    expect(layout.sideHud).toBe(true);
    expect(layout.fieldX).toBeGreaterThan(layout.hudX + layout.hudW);
    expect(layout.fieldX + layout.fieldSize).toBeLessThanOrEqual(844);
    expect(layout.fieldY).toBeGreaterThanOrEqual(34);
    expect(layout.fieldY + layout.fieldSize).toBeLessThanOrEqual(390);
    expect(layout.scale).toBeCloseTo(layout.fieldSize / FIELD_SIZE, 8);
  });

  it('keeps the field square and inside a large desktop stage', () => {
    const layout = computeLayout(1280, 900, 1, 40);
    expect(layout.sideHud).toBe(false);
    expect(layout.fieldX + layout.fieldSize).toBeLessThanOrEqual(1280);
    expect(layout.fieldY + layout.fieldSize).toBeLessThanOrEqual(900);
    expect(layout.fieldSize).toBeGreaterThan(500);
  });

  it('maps logical coordinates into the canvas', () => {
    const layout = computeLayout(1024, 768, 1, 40);
    const screen = fieldToScreen(layout, 123, 456);
    expect(screen.x).toBeCloseTo(layout.fieldX + 123 * layout.scale, 6);
    expect(screen.y).toBeCloseTo(layout.fieldY + 456 * layout.scale, 6);
  });
});

describe('snake arena HUD formatting', () => {
  it('groups scores and clamps invalid values', () => {
    expect(formatScore(0)).toBe('0');
    expect(formatScore(1240)).toBe('1,240');
    expect(formatScore(9_999_999)).toBe('9,999,999');
    expect(formatScore(Number.NaN)).toBe('0');
    expect(formatScore(-5)).toBe('0');
  });

  it('shows the speed multiplier within the engine bounds', () => {
    expect(formatSpeed(BASE_SPEED)).toBe('×1.0');
    expect(formatSpeed(BASE_SPEED * 1.5)).toBe('×1.5');
    expect(formatSpeed(10_000)).toBe('×2.0');
    expect(formatSpeed(Number.NaN)).toBe('×1.0');
  });
});
