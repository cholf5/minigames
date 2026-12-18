import { describe, expect, it } from 'vitest';
import { BOARD_SIZES, getNeighbors } from './engine';
import { HEX_VERTICES, createBoardGeometry } from './geometry';

describe('hex board geometry', () => {
  it('defines six pointy-top vertices with equal radius', () => {
    expect(HEX_VERTICES).toHaveLength(6);
    for (const [x, y] of HEX_VERTICES) {
      expect(Math.hypot(x, y)).toBeCloseTo(1, 9);
    }
    // Top and bottom vertices are vertical for a pointy-top hexagon.
    expect(HEX_VERTICES[0]).toEqual([0, -1]);
    expect(HEX_VERTICES[3]).toEqual([0, 1]);
  });

  it.each([...BOARD_SIZES])(
    'builds %i×%i cells with distinct centres and matching pitch',
    (size) => {
      const geometry = createBoardGeometry(size);
      const total = size * size;
      expect(geometry.cells).toHaveLength(total);
      expect(geometry.viewWidth).toBeGreaterThan(0);
      expect(geometry.viewHeight).toBeGreaterThan(0);
      expect(geometry.aspect).toBeCloseTo(geometry.viewWidth / geometry.viewHeight, 9);
      expect(geometry.cellPitch).toBeCloseTo(Math.sqrt(3), 9);

      const seen = new Set<string>();
      geometry.cells.forEach((cell, index) => {
        expect(cell.index).toBe(index);
        expect(cell.outline.startsWith('M ')).toBe(true);
        expect(cell.outline.endsWith(' Z')).toBe(true);
        expect(cell.cx).toBeGreaterThan(0);
        expect(cell.cx).toBeLessThan(geometry.viewWidth);
        expect(cell.cy).toBeGreaterThan(0);
        expect(cell.cy).toBeLessThan(geometry.viewHeight);
        seen.add(`${cell.cx.toFixed(3)},${cell.cy.toFixed(3)}`);
        // Neighbouring centres are exactly one cell pitch apart.
        for (const next of getNeighbors(index, size)) {
          const other = geometry.cells[next]!;
          expect(Math.hypot(other.cx - cell.cx, other.cy - cell.cy)).toBeCloseTo(
            geometry.cellPitch,
            6,
          );
        }
      });
      expect(seen.size).toBe(total);
    },
  );

  it.each([...BOARD_SIZES])('partitions the boundary edges for %i×%i without overlap', (size) => {
    const geometry = createBoardGeometry(size);
    const countSegments = (path: string) => (path.match(/M /g) ?? []).length;
    // Outer boundary of an N×N rhombus has 8N - 2 hex edges in total.
    const left = countSegments(geometry.edgePaths.left);
    const right = countSegments(geometry.edgePaths.right);
    const top = countSegments(geometry.edgePaths.top);
    const bottom = countSegments(geometry.edgePaths.bottom);
    expect(left).toBe(2 * size);
    expect(top).toBe(2 * size);
    expect(right).toBe(2 * size - 1);
    expect(bottom).toBe(2 * size - 1);
    expect(left + right + top + bottom).toBe(8 * size - 2);

    for (const cell of geometry.cells) {
      expect(cell.onLeft).toBe(cell.q === 0);
      expect(cell.onRight).toBe(cell.q === size - 1);
      expect(cell.onTop).toBe(cell.r === 0);
      expect(cell.onBottom).toBe(cell.r === size - 1);
    }
  });
});
