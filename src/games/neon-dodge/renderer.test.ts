import { describe, expect, it } from 'vitest';
import { FIELD_SIZE, PLAYER_MARGIN } from './engine';
import { computeLayout, fieldToScreen, formatDuration, pointerToField } from './renderer';

describe('neon-dodge renderer layout', () => {
  it('keeps a centred square arena below the top HUD in portrait', () => {
    const layout = computeLayout(390, 778, 2, 44);
    expect(layout.sideHud).toBe(false);
    expect(layout.fieldSize).toBeGreaterThan(200);
    expect(layout.fieldX).toBeGreaterThanOrEqual(0);
    expect(layout.fieldX + layout.fieldSize).toBeLessThanOrEqual(390);
    expect(layout.fieldY).toBeGreaterThanOrEqual(layout.toolbarH + layout.hudH);
    expect(layout.fieldY + layout.fieldSize).toBeLessThanOrEqual(778);
    expect(layout.fieldX * 2 + layout.fieldSize).toBeCloseTo(390, 6);
  });

  it('moves the HUD into a side column and enlarges the arena in short landscape', () => {
    const layout = computeLayout(818, 308, 2, 0);
    expect(layout.sideHud).toBe(true);
    expect(layout.fieldSize).toBeGreaterThan(250);
    expect(layout.fieldX).toBeGreaterThan(layout.hudX + layout.hudW);
    expect(layout.fieldX + layout.fieldSize).toBeLessThanOrEqual(818);
    expect(layout.fieldY).toBeGreaterThanOrEqual(0);
    expect(layout.fieldY + layout.fieldSize).toBeLessThanOrEqual(308);
  });

  it('maps logical coordinates to the screen and back', () => {
    const layout = computeLayout(1280, 810, 1, 40);
    const rect = { left: 17, top: 73 };
    const screen = fieldToScreen(layout, 123, 456);
    const point = pointerToField(layout, rect, screen.x + rect.left, screen.y + rect.top);
    expect(point.x).toBeCloseTo(123, 6);
    expect(point.y).toBeCloseTo(456, 6);
    expect(layout.scale).toBeCloseTo(layout.fieldSize / FIELD_SIZE, 8);
    expect(PLAYER_MARGIN).toBeLessThan(layout.fieldSize / 2);
  });

  it('formats survival time as mm:ss', () => {
    expect(formatDuration(0)).toBe('00:00');
    expect(formatDuration(9.9)).toBe('00:09');
    expect(formatDuration(61)).toBe('01:01');
    expect(formatDuration(-5)).toBe('00:00');
    expect(formatDuration(Number.NaN)).toBe('00:00');
  });
});
