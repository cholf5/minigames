/**
 * Pure geometry helpers for rendering the pointy-top rhombus Hex board as SVG.
 * One unit equals the circumradius of a single hexagon; the viewBox is computed from it.
 */

import { isOnEdge, type EdgeId } from './engine';

export const HEX_PADDING = 0.48;
const SQRT3 = Math.sqrt(3);
const HALF_WIDTH = SQRT3 / 2;

/** Relative vertices of a pointy-top hexagon of radius 1, clockwise from the top. */
export const HEX_VERTICES: readonly (readonly [number, number])[] = [
  [0, -1],
  [HALF_WIDTH, -0.5],
  [HALF_WIDTH, 0.5],
  [0, 1],
  [-HALF_WIDTH, 0.5],
  [-HALF_WIDTH, -0.5],
];

export interface HexCellGeometry {
  index: number;
  q: number;
  r: number;
  cx: number;
  cy: number;
  /** Outer cell hexagon outline. */
  outline: string;
  /** Slightly inset hexagon for a placed crystal (radius 0.68). */
  piece: string;
  /** Soft shadow below a placed crystal. */
  pieceShadow: string;
  /** Inner facet hexagon (radius 0.4). */
  facet: string;
  onLeft: boolean;
  onRight: boolean;
  onTop: boolean;
  onBottom: boolean;
}

export interface BoardGeometry {
  size: number;
  viewWidth: number;
  viewHeight: number;
  aspect: number;
  radius: number;
  /** Centre-to-centre distance between neighbouring cells (in viewBox units). */
  cellPitch: number;
  cells: readonly HexCellGeometry[];
  edgePaths: Record<EdgeId, string>;
}

function polygonPoints(cx: number, cy: number, radius: number): string {
  return HEX_VERTICES.map(
    ([x, y]) => `${(cx + x * radius).toFixed(4)} ${(cy + y * radius).toFixed(4)}`,
  ).join(' L ');
}

function polygonPath(cx: number, cy: number, radius: number, dy = 0): string {
  return `M ${polygonPoints(cx, cy + dy, radius)} Z`;
}

function edgeSegment(
  vertices: readonly (readonly [number, number])[],
  from: number,
  to: number,
): string {
  const a = vertices[from]!;
  const b = vertices[to]!;
  return `M ${a[0].toFixed(4)} ${a[1].toFixed(4)} L ${b[0].toFixed(4)} ${b[1].toFixed(4)}`;
}

export function createBoardGeometry(size: number): BoardGeometry {
  const rawWidth = SQRT3 * (1.5 * size - 0.5);
  const rawHeight = 1.5 * size + 0.5;
  const viewWidth = rawWidth + HEX_PADDING * 2;
  const viewHeight = rawHeight + HEX_PADDING * 2;
  const originX = HEX_PADDING + HALF_WIDTH;
  const originY = HEX_PADDING + 1;

  const cells: HexCellGeometry[] = [];
  const edgeSegments: Record<EdgeId, string[]> = {
    left: [],
    right: [],
    top: [],
    bottom: [],
  };

  for (let r = 0; r < size; r += 1) {
    for (let q = 0; q < size; q += 1) {
      const index = r * size + q;
      const cx = originX + (q + r / 2) * SQRT3;
      const cy = originY + r * 1.5;
      const vertices = HEX_VERTICES.map(([x, y]) => [cx + x, cy + y] as const);

      // Boundary edge partition (no edge double-counted at the corners):
      // index order: 0 top, 1 upper-right, 2 lower-right, 3 bottom, 4 lower-left, 5 upper-left.
      // W edge = 4->5, SW = 3->4, SE = 2->3, E = 1->2, NE = 0->1, NW = 5->0.
      if (q === 0) {
        edgeSegments.left.push(edgeSegment(vertices, 4, 5), edgeSegment(vertices, 3, 4));
      }
      if (q === size - 1) {
        edgeSegments.right.push(edgeSegment(vertices, 1, 2));
        if (r > 0) edgeSegments.right.push(edgeSegment(vertices, 0, 1));
      }
      if (r === 0) {
        edgeSegments.top.push(edgeSegment(vertices, 5, 0), edgeSegment(vertices, 0, 1));
      }
      if (r === size - 1) {
        if (q > 0) edgeSegments.bottom.push(edgeSegment(vertices, 3, 4));
        edgeSegments.bottom.push(edgeSegment(vertices, 2, 3));
      }

      cells.push({
        index,
        q,
        r,
        cx,
        cy,
        outline: polygonPath(cx, cy, 1),
        piece: polygonPath(cx, cy, 0.7),
        pieceShadow: polygonPath(cx, cy + 0.07, 0.74),
        facet: polygonPath(cx, cy, 0.41),
        onLeft: isOnEdge(index, size, 'left'),
        onRight: isOnEdge(index, size, 'right'),
        onTop: isOnEdge(index, size, 'top'),
        onBottom: isOnEdge(index, size, 'bottom'),
      });
    }
  }

  return {
    size,
    viewWidth,
    viewHeight,
    aspect: viewWidth / viewHeight,
    radius: 1,
    cellPitch: SQRT3,
    cells,
    edgePaths: {
      left: edgeSegments.left.join(' '),
      right: edgeSegments.right.join(' '),
      top: edgeSegments.top.join(' '),
      bottom: edgeSegments.bottom.join(' '),
    },
  };
}
