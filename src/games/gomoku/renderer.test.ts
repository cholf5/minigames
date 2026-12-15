import { describe, expect, it } from 'vitest';
import { BOARD_SIZE } from './engine';
import { STAR_POINTS, pixelToPosition, positionToPixel, stoneRadius } from './renderer';

describe('gomoku renderer coordinates', () => {
  it('maps pixels to the nearest intersection across the whole board', () => {
    const size = 450;
    const cell = size / BOARD_SIZE;
    expect(cell).toBe(30);
    expect(pixelToPosition(0, 0, size)).toEqual({ row: 0, col: 0 });
    expect(pixelToPosition(size - 0.01, size - 0.01, size)).toEqual({
      row: BOARD_SIZE - 1,
      col: BOARD_SIZE - 1,
    });
    expect(pixelToPosition(7.5 * cell, 3.5 * cell, size)).toEqual({ row: 3, col: 7 });
    expect(pixelToPosition(cell * 3 + cell - 0.1, cell * 14 + 1, size)).toEqual({
      row: 14,
      col: 3,
    });
  });

  it('rejects out-of-bounds or invalid coordinates', () => {
    expect(pixelToPosition(-1, 10, 300)).toBeNull();
    expect(pixelToPosition(10, 300, 300)).toBeNull();
    expect(pixelToPosition(10, 10, 0)).toBeNull();
    expect(pixelToPosition(Number.NaN, 10, 300)).toBeNull();
  });

  it('round-trips stone centres and scales for different sizes', () => {
    for (const size of [300, 375, 520]) {
      const cell = size / BOARD_SIZE;
      for (const pos of [
        { row: 0, col: 0 },
        { row: 7, col: 7 },
        { row: 14, col: 3 },
      ]) {
        const { x, y } = positionToPixel(pos, size);
        expect(pixelToPosition(x, y, size)).toEqual(pos);
        expect(x).toBeCloseTo((pos.col + 0.5) * cell);
        expect(y).toBeCloseTo((pos.row + 0.5) * cell);
      }
      expect(stoneRadius(size)).toBeCloseTo(cell * 0.44);
    }
  });

  it('defines the five standard star points', () => {
    expect(STAR_POINTS).toHaveLength(5);
    expect(STAR_POINTS).toContainEqual({ row: 7, col: 7 });
  });
});
