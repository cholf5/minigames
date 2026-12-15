import { describe, expect, it } from 'vitest';
import { COLS, ROWS } from './engine';
import { boardMetrics, cellCenter, columnAtPoint } from './renderer';

describe('connect four renderer geometry', () => {
  it('keeps square cells and fits the 7×6 board inside the canvas', () => {
    for (const [width, height] of [
      [700, 600],
      [390, 334],
      [320, 274],
      [900, 300],
      [200, 500],
    ] as const) {
      const metrics = boardMetrics(width, height);
      expect(metrics.cell).toBeGreaterThan(0);
      expect(metrics.boardW).toBeCloseTo(metrics.cell * COLS);
      expect(metrics.boardH).toBeCloseTo(metrics.cell * ROWS);
      expect(metrics.boardX).toBeGreaterThanOrEqual(0);
      expect(metrics.boardY).toBeGreaterThanOrEqual(0);
      expect(metrics.boardX + metrics.boardW).toBeLessThanOrEqual(width + 0.001);
      expect(metrics.boardY + metrics.boardH).toBeLessThanOrEqual(height + 0.001);
    }
  });

  it('maps points to columns and rejects points outside the board', () => {
    const width = 700;
    const height = 600;
    const metrics = boardMetrics(width, height);
    for (let col = 0; col < COLS; col += 1) {
      const { x, y } = cellCenter(2, col, width, height);
      expect(columnAtPoint(x, y, width, height)).toBe(col);
    }
    expect(columnAtPoint(metrics.boardX - 1, height / 2, width, height)).toBeNull();
    expect(
      columnAtPoint(metrics.boardX + metrics.boardW + 1, height / 2, width, height),
    ).toBeNull();
    expect(columnAtPoint(width / 2, metrics.boardY - 1, width, height)).toBeNull();
    expect(columnAtPoint(Number.NaN, height / 2, width, height)).toBeNull();
    expect(columnAtPoint(width / 2, height / 2, 0, 0)).toBeNull();
  });

  it('centres the board symmetrically', () => {
    const metrics = boardMetrics(700, 600);
    expect(metrics.boardX * 2 + metrics.boardW).toBeCloseTo(700);
    expect(metrics.boardY * 2 + metrics.boardH).toBeCloseTo(600);
  });
});
