import { describe, expect, it } from 'vitest';
import { FIELD_HEIGHT, FIELD_WIDTH } from './engine';
import { computeLayout, fieldToScreen, formatDistance, pointerToField } from './renderer';

const ASPECT = FIELD_WIDTH / FIELD_HEIGHT;

describe('lane racer layout', () => {
  it('centres a portrait track below the top HUD', () => {
    const layout = computeLayout(390, 778, 2, 34);
    expect(layout.sideHud).toBe(false);
    expect(layout.fieldW).toBeGreaterThan(200);
    expect(layout.fieldW / layout.fieldH).toBeCloseTo(ASPECT, 6);
    expect(layout.fieldX).toBeGreaterThanOrEqual(0);
    expect(layout.fieldX + layout.fieldW).toBeLessThanOrEqual(390);
    expect(layout.fieldY).toBeGreaterThanOrEqual(layout.toolbarH + layout.hudH);
    expect(layout.fieldY + layout.fieldH).toBeLessThanOrEqual(778);
    expect(layout.fieldX * 2 + layout.fieldW).toBeCloseTo(390, 6);
  });

  it('fits a narrow 320px phone without overflow', () => {
    const layout = computeLayout(320, 640, 2, 34);
    expect(layout.sideHud).toBe(false);
    expect(layout.fieldW).toBeLessThanOrEqual(320);
    expect(layout.fieldY + layout.fieldH).toBeLessThanOrEqual(640);
    expect(layout.scale).toBeGreaterThan(0);
  });

  it('moves the HUD into a side column on short landscape windows', () => {
    const layout = computeLayout(818, 308, 2, 34);
    expect(layout.sideHud).toBe(true);
    expect(layout.fieldX).toBeGreaterThan(layout.hudX + layout.hudW);
    expect(layout.fieldX + layout.fieldW).toBeLessThanOrEqual(818);
    expect(layout.fieldY).toBeGreaterThanOrEqual(34);
    expect(layout.fieldY + layout.fieldH).toBeLessThanOrEqual(308);
    expect(layout.fieldW / layout.fieldH).toBeCloseTo(ASPECT, 6);
  });

  it('maps logical coordinates to the screen and back', () => {
    const layout = computeLayout(1280, 900, 1, 40);
    const rect = { left: 23, top: 61 };
    const screen = fieldToScreen(layout, 123, 456);
    const point = pointerToField(layout, rect, screen.x + rect.left, screen.y + rect.top);
    expect(point.x).toBeCloseTo(123, 6);
    expect(point.y).toBeCloseTo(456, 6);
    expect(layout.scale).toBeCloseTo(layout.fieldH / FIELD_HEIGHT, 8);
  });

  it('formats distances for the HUD', () => {
    expect(formatDistance(0)).toBe('0');
    expect(formatDistance(999)).toBe('999');
    expect(formatDistance(9999)).toBe('9999');
    expect(formatDistance(12_345)).toBe('12.3k');
    expect(formatDistance(123_456)).toBe('123k');
    expect(formatDistance(-4)).toBe('0');
    expect(formatDistance(Number.NaN)).toBe('0');
  });
});
