import { describe, expect, it } from 'vitest';
import { BOARD_SIZE } from './engine';
import { BOARD_PADDING_RATIO, boardMetrics, cellCenter, pixelToCell } from './renderer';

describe('Reversi renderer geometry', () => {
  it('splits the board into eight square cells with padding', () => {
    for (const size of [280, 320, 512, 640]) {
      const { padding, cell } = boardMetrics(size);
      expect(padding).toBeCloseTo(size * BOARD_PADDING_RATIO);
      expect(cell * BOARD_SIZE + padding * 2).toBeCloseTo(size);
    }
  });

  it('maps cells to their centre pixels', () => {
    const size = 400;
    const { padding, cell } = boardMetrics(size);
    for (const [row, col] of [
      [0, 0],
      [3, 4],
      [7, 7],
    ]) {
      const center = cellCenter({ row: row!, col: col! }, size);
      expect(center.x).toBeCloseTo(padding + (col! + 0.5) * cell);
      expect(center.y).toBeCloseTo(padding + (row! + 0.5) * cell);
      expect(pixelToCell(center.x, center.y, size)).toEqual({ row, col });
    }
  });

  it('rejects points outside the playable area and clamps to the edges inside it', () => {
    const size = 320;
    const { padding } = boardMetrics(size);
    expect(pixelToCell(-1, 100, size)).toBeNull();
    expect(pixelToCell(100, -1, size)).toBeNull();
    expect(pixelToCell(size + 1, 100, size)).toBeNull();
    expect(pixelToCell(100, size + 1, size)).toBeNull();
    expect(pixelToCell(padding - 0.1, size / 2, size)).toBeNull();
    expect(pixelToCell(padding + 0.1, padding + 0.1, size)).toEqual({ row: 0, col: 0 });
    expect(pixelToCell(size - padding - 0.1, size - padding - 0.1, size)).toEqual({
      row: BOARD_SIZE - 1,
      col: BOARD_SIZE - 1,
    });
    expect(pixelToCell(Number.NaN, 10, size)).toBeNull();
    expect(pixelToCell(10, 10, 0)).toBeNull();
  });
});
