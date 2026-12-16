import { describe, expect, it } from 'vitest';
import { computeLayout, formatClock, formatPrecise, levelRecordLabel } from './renderer';

describe('formatClock', () => {
  it('formats whole minutes and seconds', () => {
    expect(formatClock(0)).toBe('00:00');
    expect(formatClock(999)).toBe('00:00');
    expect(formatClock(61_000)).toBe('01:01');
    expect(formatClock(600_000)).toBe('10:00');
    expect(formatClock(-50)).toBe('00:00');
  });
});

describe('formatPrecise', () => {
  it('keeps one decimal place', () => {
    expect(formatPrecise(0)).toBe('0:00.0');
    expect(formatPrecise(12_340)).toBe('0:12.3');
    expect(formatPrecise(61_500)).toBe('1:01.5');
  });
});

describe('levelRecordLabel', () => {
  it('shows a dash without a record', () => {
    expect(levelRecordLabel(null)).toBe('—');
    expect(levelRecordLabel({ timeMs: 65_000, steps: 40 })).toBe('1:05.0 · 40 步');
  });
});

describe('computeLayout', () => {
  it('fits the board inside the canvas on desktop and narrow phones', () => {
    for (const [width, height] of [
      [1280, 720],
      [390, 700],
      [320, 560],
      [640, 360],
    ]) {
      const layout = computeLayout(width, height, 2, 21, 21);
      expect(layout.cellSize).toBeGreaterThan(0);
      expect(layout.boardX).toBeGreaterThanOrEqual(0);
      expect(layout.boardY).toBeGreaterThanOrEqual(layout.hudHeight);
      expect(layout.boardX + layout.boardWidth).toBeLessThanOrEqual(width + 0.001);
      expect(layout.boardY + layout.boardHeight).toBeLessThanOrEqual(height + 0.001);
      expect(layout.boardWidth).toBeCloseTo(layout.cellSize * 21, 5);
    }
  });

  it('uses the compact HUD on small screens', () => {
    expect(computeLayout(390, 700, 1, 11, 11).compact).toBe(true);
    expect(computeLayout(1024, 720, 1, 11, 11).compact).toBe(false);
  });

  it('still yields a positive cell size in a tiny viewport', () => {
    const layout = computeLayout(120, 90, 1, 21, 21);
    expect(layout.cellSize).toBeGreaterThan(0);
  });
});
