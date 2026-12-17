/**
 * 七巧板（tangram）纯规则引擎。
 *
 * 几何模型：
 * - 所有拼块顶点都落在整数格点（格 = 半个大正方形边长的一半……更准确地说：大三角形斜边 4 格、
 *   小三角形斜边 2 格、正方形对角线 2 格），边只沿 0°/45°/90°/135° 四个方向。
 * - 拼块只允许 90° 整数倍旋转（平行四边形额外可翻转）：在整数格点上，其余 45° 角度会让顶点落到
 *   非整数坐标，因此所有合法的整格拼法都恰好被这组朝向覆盖。
 * - 判定用「微三角」栅格：每个单位格被两条对角线切成 4 个全等的小直角三角形（面积 1/4 格），
 *   所有拼块与剪影的边界都沿网格线或对角线，因此每个微三角要么完整在图形内、要么完整在外。
 *   覆盖 / 重叠 / 越界 / 过关全部化为微三角集合运算，结果精确且与浮点无关。
 * - 每个关卡的目标剪影由一组参考解（7 块的标准摆放）取并集得到，参考解本身保证剪影可被 7 块精确铺满。
 *
 * 本文件不触碰 DOM、不播放音效、不读写存储，所有函数对相同输入返回相同结果。
 */
import { LEVELS, LEVEL_BY_ID, type LevelDefinition } from './levels';

export type Rotation = 0 | 1 | 2 | 3;
export type PieceKind = 'large' | 'medium' | 'small' | 'square' | 'parallelogram';
export type PieceId = 'L1' | 'L2' | 'M' | 'S1' | 'S2' | 'SQ' | 'P';

export interface Point {
  x: number;
  y: number;
}

/** 一块拼块的摆放：rot 为顺时针 90° 的倍数，flip 仅平行四边形可用，x/y 为朝向包围盒左下角（屏幕坐标 y 向下）的格坐标。 */
export interface Placement {
  rot: Rotation;
  flip: boolean;
  x: number;
  y: number;
}

export type PiecePlacements = Record<PieceId, Placement>;

export const PIECE_IDS: readonly PieceId[] = ['L1', 'L2', 'M', 'S1', 'S2', 'SQ', 'P'];

export const PIECE_KINDS: Readonly<Record<PieceId, PieceKind>> = {
  L1: 'large',
  L2: 'large',
  M: 'medium',
  S1: 'small',
  S2: 'small',
  SQ: 'square',
  P: 'parallelogram',
};

export const PIECE_NAMES: Readonly<Record<PieceId, string>> = {
  L1: '大三角·珊瑚',
  L2: '大三角·琥珀',
  M: '中三角·明黄',
  S1: '小三角·嫩绿',
  S2: '小三角·天蓝',
  SQ: '正方形·紫罗兰',
  P: '平行四边形·樱粉',
};

/** 7 块面积（格²）：4 + 4 + 2 + 1 + 1 + 2 + 2 = 16。 */
export const PIECE_AREAS: Readonly<Record<PieceKind, number>> = {
  large: 4,
  medium: 2,
  small: 1,
  square: 2,
  parallelogram: 2,
};

export const TOTAL_AREA = 16;
export const BOARD_WIDTH = 12;
export const BOARD_HEIGHT = 11;
export const MICROS_PER_UNIT = 4;
export const BOARD_MICRO_COUNT = BOARD_WIDTH * BOARD_HEIGHT * MICROS_PER_UNIT;

const BASE_SHAPES: Readonly<Record<PieceKind, readonly Point[]>> = {
  large: [
    { x: 0, y: 0 },
    { x: 4, y: 0 },
    { x: 2, y: 2 },
  ],
  medium: [
    { x: 0, y: 0 },
    { x: 2, y: 0 },
    { x: 0, y: 2 },
  ],
  small: [
    { x: 0, y: 0 },
    { x: 2, y: 0 },
    { x: 1, y: 1 },
  ],
  square: [
    { x: 1, y: 0 },
    { x: 2, y: 1 },
    { x: 1, y: 2 },
    { x: 0, y: 1 },
  ],
  parallelogram: [
    { x: 0, y: 0 },
    { x: 2, y: 0 },
    { x: 3, y: 1 },
    { x: 1, y: 1 },
  ],
};

const CAN_FLIP: Readonly<Record<PieceKind, boolean>> = {
  large: false,
  medium: false,
  small: false,
  square: false,
  parallelogram: true,
};

/** 每块拼块在 14×11 棋盘底部的初始托盘位置（各关通用，互不重叠、全部在棋盘内且不在剪影上）。 */
export const INITIAL_TRAY: PiecePlacements = {
  L1: { rot: 0, flip: false, x: 0, y: 8 },
  L2: { rot: 0, flip: false, x: 4, y: 8 },
  M: { rot: 0, flip: false, x: 8, y: 8 },
  SQ: { rot: 0, flip: false, x: 10, y: 8 },
  P: { rot: 0, flip: false, x: 0, y: 10 },
  S1: { rot: 0, flip: false, x: 3, y: 10 },
  S2: { rot: 0, flip: false, x: 6, y: 10 },
};

/* ------------------------------------------------------------------ */
/* 几何：朝向、顶点、旋转、翻转                                          */
/* ------------------------------------------------------------------ */

function transformPoint(point: Point, rot: Rotation, flip: boolean): Point {
  let { x, y } = point;
  if (flip) x = -x;
  for (let step = 0; step < rot; step += 1) {
    const nx = -y;
    const ny = x;
    x = nx;
    y = ny;
  }
  return { x, y };
}

interface RawShape {
  vertices: Point[];
  minX: number;
  minY: number;
  signature: string;
}

const RAW_SHAPE_CACHE = new Map<string, RawShape>();

function rawShape(kind: PieceKind, rot: Rotation, flip: boolean): RawShape {
  const effectiveFlip = CAN_FLIP[kind] && flip;
  const key = `${kind}:${rot}:${effectiveFlip ? 1 : 0}`;
  const cached = RAW_SHAPE_CACHE.get(key);
  if (cached) return cached;
  const transformed = BASE_SHAPES[kind].map((point) => transformPoint(point, rot, effectiveFlip));
  let minX = Infinity;
  let minY = Infinity;
  for (const point of transformed) {
    if (point.x < minX) minX = point.x;
    if (point.y < minY) minY = point.y;
  }
  const normalized = transformed.map((point) => ({ x: point.x - minX, y: point.y - minY }));
  const signature = normalized
    .map((point) => `${point.x},${point.y}`)
    .sort()
    .join(';');
  const shape: RawShape = { vertices: normalized, minX, minY, signature };
  RAW_SHAPE_CACHE.set(key, shape);
  return shape;
}

/** 在 doubled 坐标系里判断整点是否严格位于多边形内部（射线法，整数运算无误差）。 */
function pointInPolygonInt(px: number, py: number, polygon: readonly Point[]): boolean {
  let inside = false;
  const count = polygon.length;
  for (let i = 0, j = count - 1; i < count; j = i, i += 1) {
    const xi = polygon[i].x;
    const yi = polygon[i].y;
    const xj = polygon[j].x;
    const yj = polygon[j].y;
    if (yi > py !== yj > py) {
      const dy = yj - yi;
      const lhs = (px - xi) * dy;
      const rhs = (py - yi) * (xj - xi);
      if (dy > 0 ? lhs < rhs : lhs > rhs) inside = !inside;
    }
  }
  return inside;
}

export interface FootprintCell {
  dx: number;
  dy: number;
  k: number;
}

export interface Orientation {
  kind: PieceKind;
  rot: Rotation;
  flip: boolean;
  /** 归一化顶点（min x = min y = 0），整数格坐标。 */
  vertices: readonly Point[];
  width: number;
  height: number;
  signature: string;
  /** 相对微三角（dx, dy, k），k ∈ 0..3 依次为格内下、右、上、左四个微三角。 */
  footprint: readonly FootprintCell[];
  centroid: Point;
}

function polygonArea2(vertices: readonly Point[]): number {
  let sum = 0;
  for (let i = 0; i < vertices.length; i += 1) {
    const a = vertices[i];
    const b = vertices[(i + 1) % vertices.length];
    sum += a.x * b.y - b.x * a.y;
  }
  return Math.abs(sum);
}

/** 微三角重心（乘 3 后的整数坐标，基于 doubled 坐标 = 顶点 × 6 的多边形）。 */
const MICRO_CENTROID_OFFSETS: readonly Point[] = [
  { x: 3, y: 1 },
  { x: 5, y: 3 },
  { x: 3, y: 5 },
  { x: 1, y: 3 },
];

function buildFootprint(vertices: readonly Point[]): FootprintCell[] {
  const scaled = vertices.map((point) => ({ x: point.x * 6, y: point.y * 6 }));
  let maxX = 0;
  let maxY = 0;
  for (const point of vertices) {
    if (point.x > maxX) maxX = point.x;
    if (point.y > maxY) maxY = point.y;
  }
  const cells: FootprintCell[] = [];
  for (let dy = 0; dy < maxY; dy += 1) {
    for (let dx = 0; dx < maxX; dx += 1) {
      for (let k = 0; k < 4; k += 1) {
        const offset = MICRO_CENTROID_OFFSETS[k];
        const px = dx * 6 + offset.x;
        const py = dy * 6 + offset.y;
        if (pointInPolygonInt(px, py, scaled)) cells.push({ dx, dy, k });
      }
    }
  }
  return cells;
}

const ORIENTATIONS_BY_KIND: Readonly<Record<PieceKind, readonly Orientation[]>> = (() => {
  const kinds: PieceKind[] = ['large', 'medium', 'small', 'square', 'parallelogram'];
  const result = {} as Record<PieceKind, Orientation[]>;
  for (const kind of kinds) {
    const list: Orientation[] = [];
    for (let rotIndex = 0; rotIndex < 4; rotIndex += 1) {
      const rot = rotIndex as Rotation;
      const flips: boolean[] = CAN_FLIP[kind] ? [false, true] : [false];
      for (const flip of flips) {
        const raw = rawShape(kind, rot, flip);
        let width = 0;
        let height = 0;
        let sumX = 0;
        let sumY = 0;
        for (const vertex of raw.vertices) {
          if (vertex.x > width) width = vertex.x;
          if (vertex.y > height) height = vertex.y;
          sumX += vertex.x;
          sumY += vertex.y;
        }
        list.push({
          kind,
          rot,
          flip,
          vertices: raw.vertices,
          width,
          height,
          signature: raw.signature,
          footprint: buildFootprint(raw.vertices),
          centroid: { x: sumX / raw.vertices.length, y: sumY / raw.vertices.length },
        });
      }
    }
    result[kind] = list;
  }
  return result;
})();

const ORIENTATION_LOOKUP = new Map<string, Orientation>();
for (const kind of Object.keys(ORIENTATIONS_BY_KIND) as PieceKind[]) {
  for (const orientation of ORIENTATIONS_BY_KIND[kind]) {
    ORIENTATION_LOOKUP.set(`${kind}:${orientation.rot}:${orientation.flip ? 1 : 0}`, orientation);
  }
}

/** 把摆放规范化到该形状最简朝向（正方形恒为 rot 0；平行四边形 rot 0/2、1/3 等价；非平行四边形 flip 恒为 false）。 */
export function canonicalPlacement(kind: PieceKind, placement: Placement): Placement {
  const raw = rawShape(kind, placement.rot, placement.flip);
  const match = ORIENTATIONS_BY_KIND[kind].find((item) => item.signature === raw.signature);
  if (!match) throw new Error(`invalid orientation for ${kind}`);
  return { rot: match.rot, flip: match.flip, x: placement.x, y: placement.y };
}

/** 取某朝向（自动规范化）。 */
export function orientationFor(
  kind: PieceKind,
  placement: Pick<Placement, 'rot' | 'flip'>,
): Orientation {
  const canonical = canonicalPlacement(kind, {
    rot: placement.rot,
    flip: placement.flip,
    x: 0,
    y: 0,
  });
  const orientation = ORIENTATION_LOOKUP.get(`${kind}:${canonical.rot}:${canonical.flip ? 1 : 0}`);
  if (!orientation) throw new Error(`missing orientation for ${kind}`);
  return orientation;
}

export function pieceArea(kind: PieceKind): number {
  return polygonArea2(BASE_SHAPES[kind]) / 2;
}

export function orientationVertices(
  kind: PieceKind,
  rot: Rotation,
  flip: boolean,
): readonly Point[] {
  return orientationFor(kind, { rot, flip }).vertices;
}

/** 拼块在棋盘格坐标系中的绝对顶点。 */
export function piecePolygon(kind: PieceKind, placement: Placement): Point[] {
  const canonical = canonicalPlacement(kind, placement);
  const orientation = orientationFor(kind, canonical);
  return orientation.vertices.map((vertex) => ({
    x: vertex.x + canonical.x,
    y: vertex.y + canonical.y,
  }));
}

/** 绕重心旋转 90°：返回保持重心位置最近的规范化摆放。 */
export function rotatedPlacement(kind: PieceKind, placement: Placement, dir: 1 | -1): Placement {
  const current = canonicalPlacement(kind, placement);
  const currentOrientation = orientationFor(kind, current);
  const centerX = current.x + currentOrientation.centroid.x;
  const centerY = current.y + currentOrientation.centroid.y;
  const nextRot = ((((current.rot + dir) % 4) + 4) % 4) as Rotation;
  const targetFlip = CAN_FLIP[kind] ? current.flip : false;
  const next = canonicalPlacement(kind, { rot: nextRot, flip: targetFlip, x: 0, y: 0 });
  const nextOrientation = orientationFor(kind, next);
  return {
    rot: next.rot,
    flip: next.flip,
    x: Math.round(centerX - nextOrientation.centroid.x),
    y: Math.round(centerY - nextOrientation.centroid.y),
  };
}

/** 翻转（仅平行四边形）：绕重心镜像。 */
export function flippedPlacement(kind: PieceKind, placement: Placement): Placement {
  const current = canonicalPlacement(kind, placement);
  if (!CAN_FLIP[kind]) return current;
  const currentOrientation = orientationFor(kind, current);
  const centerX = current.x + currentOrientation.centroid.x;
  const centerY = current.y + currentOrientation.centroid.y;
  const nextRot = current.rot;
  const next = canonicalPlacement(kind, { rot: nextRot, flip: !current.flip, x: 0, y: 0 });
  const nextOrientation = orientationFor(kind, next);
  return {
    rot: next.rot,
    flip: next.flip,
    x: Math.round(centerX - nextOrientation.centroid.x),
    y: Math.round(centerY - nextOrientation.centroid.y),
  };
}

export function placementsEqual(a: Placement, b: Placement): boolean {
  return a.rot === b.rot && a.flip === b.flip && a.x === b.x && a.y === b.y;
}

/** 浮点坐标下判断点是否严格位于多边形内部（奇偶射线法；边界上的点视为不在内部）。 */
export function polygonContainsPoint(point: Point, polygon: readonly Point[]): boolean {
  let inside = false;
  const count = polygon.length;
  for (let i = 0, j = count - 1; i < count; j = i, i += 1) {
    const a = polygon[i];
    const b = polygon[j];
    if (a.y > point.y !== b.y > point.y) {
      const crossX = a.x + ((point.y - a.y) * (b.x - a.x)) / (b.y - a.y);
      if (point.x < crossX) inside = !inside;
    }
  }
  return inside;
}

/** 点到多边形边界的最短距离（格坐标）。 */
export function distanceToPolygonBoundary(point: Point, polygon: readonly Point[]): number {
  let best = Infinity;
  const count = polygon.length;
  for (let i = 0, j = count - 1; i < count; j = i, i += 1) {
    const a = polygon[j];
    const b = polygon[i];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const lengthSq = dx * dx + dy * dy;
    let t = lengthSq === 0 ? 0 : ((point.x - a.x) * dx + (point.y - a.y) * dy) / lengthSq;
    if (t < 0) t = 0;
    else if (t > 1) t = 1;
    const px = a.x + dx * t;
    const py = a.y + dy * t;
    const distance = Math.hypot(point.x - px, point.y - py);
    if (distance < best) best = distance;
  }
  return best;
}

/** 多边形顶点平均值（重心）。 */
export function polygonCentroid(vertices: readonly Point[]): Point {
  let x = 0;
  let y = 0;
  for (const vertex of vertices) {
    x += vertex.x;
    y += vertex.y;
  }
  const count = Math.max(1, vertices.length);
  return { x: x / count, y: y / count };
}

export function isRotation(value: unknown): value is Rotation {
  return value === 0 || value === 1 || value === 2 || value === 3;
}

export function isPieceId(value: unknown): value is PieceId {
  return typeof value === 'string' && (PIECE_IDS as readonly string[]).includes(value);
}

/* ------------------------------------------------------------------ */
/* 微三角栅格                                                          */
/* ------------------------------------------------------------------ */

export function microIndex(cellX: number, cellY: number, k: number): number {
  return (cellY * BOARD_WIDTH + cellX) * 4 + k;
}

export function decodeMicro(index: number): { x: number; y: number; k: number } {
  const k = ((index % 4) + 4) % 4;
  const cell = Math.floor(index / 4);
  return { x: cell % BOARD_WIDTH, y: Math.floor(cell / BOARD_WIDTH), k };
}

export interface MicroCoverage {
  /** 棋盘子集内的微三角索引（升序）。 */
  micros: number[];
  /** 所有微三角都落在棋盘内。 */
  inBounds: boolean;
  /** 棋盘外/越界涉及的格数（0 表示完全在棋盘内）。 */
  outsideCells: number;
}

export function placementCoverage(kind: PieceKind, placement: Placement): MicroCoverage {
  const canonical = canonicalPlacement(kind, placement);
  const orientation = orientationFor(kind, canonical);
  const micros: number[] = [];
  let outsideCells = 0;
  const seenOutside = new Set<string>();
  for (const cell of orientation.footprint) {
    const x = canonical.x + cell.dx;
    const y = canonical.y + cell.dy;
    if (x < 0 || x >= BOARD_WIDTH || y < 0 || y >= BOARD_HEIGHT) {
      const key = `${x},${y}`;
      if (!seenOutside.has(key)) {
        seenOutside.add(key);
        outsideCells += 1;
      }
      continue;
    }
    micros.push(microIndex(x, y, cell.k));
  }
  micros.sort((left, right) => left - right);
  return { micros, inBounds: outsideCells === 0, outsideCells };
}

/** 拼块当前占用的微三角数量（应为 面积 × 4）。 */
export function pieceMicroCount(kind: PieceKind): number {
  return PIECE_AREAS[kind] * MICROS_PER_UNIT;
}

/* ------------------------------------------------------------------ */
/* 关卡目标（剪影）                                                     */
/* ------------------------------------------------------------------ */

export interface TargetInfo {
  levelId: string;
  micros: ReadonlySet<number>;
  microCount: number;
  /** 剪影外轮廓闭环（格坐标；通常为单个闭环，每个点已合并共线点）。 */
  outline: readonly (readonly Point[])[];
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

const TARGET_CACHE = new Map<string, TargetInfo>();

function microNeighbor(index: number, edge: number): number | null {
  const { x, y, k } = decodeMicro(index);
  let nx = x;
  let ny = y;
  let nk = k;
  if (k === 0) {
    if (edge === 0) {
      ny -= 1;
      nk = 2;
    } else if (edge === 1) nk = 1;
    else nk = 3;
  } else if (k === 1) {
    if (edge === 0) {
      nx += 1;
      nk = 3;
    } else if (edge === 1) nk = 2;
    else nk = 0;
  } else if (k === 2) {
    if (edge === 0) {
      ny += 1;
      nk = 0;
    } else if (edge === 1) nk = 3;
    else nk = 1;
  } else {
    if (edge === 0) {
      nx -= 1;
      nk = 1;
    } else if (edge === 1) nk = 0;
    else nk = 2;
  }
  if (nx < 0 || nx >= BOARD_WIDTH || ny < 0 || ny >= BOARD_HEIGHT) return null;
  return microIndex(nx, ny, nk);
}

/** 每个微三角的三条有向边（按 doubled 坐标，相对格原点）。 */
const MICRO_EDGE_OFFSETS: readonly (readonly [Point, Point])[][] = [
  // k=0：BL(0,0) → BR(2,0) → C(1,1)
  [
    [
      { x: 0, y: 0 },
      { x: 2, y: 0 },
    ],
    [
      { x: 2, y: 0 },
      { x: 1, y: 1 },
    ],
    [
      { x: 1, y: 1 },
      { x: 0, y: 0 },
    ],
  ],
  // k=1：BR(2,0) → TR(2,2) → C(1,1)
  [
    [
      { x: 2, y: 0 },
      { x: 2, y: 2 },
    ],
    [
      { x: 2, y: 2 },
      { x: 1, y: 1 },
    ],
    [
      { x: 1, y: 1 },
      { x: 2, y: 0 },
    ],
  ],
  // k=2：TR(2,2) → TL(0,2) → C(1,1)
  [
    [
      { x: 2, y: 2 },
      { x: 0, y: 2 },
    ],
    [
      { x: 0, y: 2 },
      { x: 1, y: 1 },
    ],
    [
      { x: 1, y: 1 },
      { x: 2, y: 2 },
    ],
  ],
  // k=3：TL(0,2) → BL(0,0) → C(1,1)
  [
    [
      { x: 0, y: 2 },
      { x: 0, y: 0 },
    ],
    [
      { x: 0, y: 0 },
      { x: 1, y: 1 },
    ],
    [
      { x: 1, y: 1 },
      { x: 0, y: 2 },
    ],
  ],
];

interface DirectedEdge {
  ax: number;
  ay: number;
  bx: number;
  by: number;
}

function simplifyLoop(points: Point[]): Point[] {
  const result = points.slice();
  let changed = true;
  while (changed && result.length > 3) {
    changed = false;
    for (let i = 0; i < result.length; i += 1) {
      const prev = result[(i - 1 + result.length) % result.length];
      const current = result[i];
      const next = result[(i + 1) % result.length];
      const cross =
        (current.x - prev.x) * (next.y - current.y) - (current.y - prev.y) * (next.x - current.x);
      if (cross === 0) {
        result.splice(i, 1);
        changed = true;
        break;
      }
    }
  }
  return result;
}

function computeOutline(micros: ReadonlySet<number>): Point[][] {
  const boundary: DirectedEdge[] = [];
  for (const index of micros) {
    const { x, y, k } = decodeMicro(index);
    const edges = MICRO_EDGE_OFFSETS[k];
    for (let edge = 0; edge < 3; edge += 1) {
      const neighbor = microNeighbor(index, edge);
      if (neighbor !== null && micros.has(neighbor)) continue;
      const [from, to] = edges[edge];
      boundary.push({
        ax: x * 2 + from.x,
        ay: y * 2 + from.y,
        bx: x * 2 + to.x,
        by: y * 2 + to.y,
      });
    }
  }
  const byStart = new Map<string, DirectedEdge[]>();
  for (const edge of boundary) {
    const key = `${edge.ax},${edge.ay}`;
    const list = byStart.get(key);
    if (list) list.push(edge);
    else byStart.set(key, [edge]);
  }
  const loops: Point[][] = [];
  const used = new Set<DirectedEdge>();
  for (const first of boundary) {
    if (used.has(first)) continue;
    const loop: DirectedEdge[] = [];
    let current: DirectedEdge | undefined = first;
    let guard = 0;
    while (current && !used.has(current) && guard < boundary.length + 4) {
      used.add(current);
      loop.push(current);
      const candidates: DirectedEdge[] = byStart.get(`${current.bx},${current.by}`) ?? [];
      current = candidates.find((candidate) => !used.has(candidate));
      guard += 1;
    }
    if (loop.length === 0) continue;
    const points: Point[] = loop.map((edge) => ({ x: edge.ax / 2, y: edge.ay / 2 }));
    loops.push(simplifyLoop(points));
  }
  return loops;
}

/** 关卡参考解各块覆盖的微三角（校验参考解合法）。 */
function computeReferenceMicros(level: LevelDefinition): Set<number> {
  const occupied = new Set<number>();
  for (const id of PIECE_IDS) {
    const kind = PIECE_KINDS[id];
    const raw = level.reference[id];
    if (!raw) throw new Error(`level ${level.id} missing reference for ${id}`);
    const placement = canonicalPlacement(kind, raw);
    const coverage = placementCoverage(kind, placement);
    if (!coverage.inBounds) throw new Error(`level ${level.id} reference ${id} out of bounds`);
    for (const micro of coverage.micros) {
      if (occupied.has(micro)) throw new Error(`level ${level.id} reference overlaps at ${id}`);
      occupied.add(micro);
    }
  }
  return occupied;
}

export function getTarget(levelId: string): TargetInfo {
  const cached = TARGET_CACHE.get(levelId);
  if (cached) return cached;
  const level = LEVEL_BY_ID.get(levelId);
  if (!level) throw new Error(`unknown tangram level: ${levelId}`);
  const micros = computeReferenceMicros(level);
  const outline = computeOutline(micros);
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const micro of micros) {
    const { x, y } = decodeMicro(micro);
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (x + 1 > maxX) maxX = x + 1;
    if (y + 1 > maxY) maxY = y + 1;
  }
  const info: TargetInfo = {
    levelId,
    micros,
    microCount: micros.size,
    outline,
    minX,
    minY,
    maxX,
    maxY,
  };
  TARGET_CACHE.set(levelId, info);
  return info;
}

export function getLevels(): readonly LevelDefinition[] {
  return LEVELS;
}

export function getLevel(levelId: string): LevelDefinition {
  const level = LEVEL_BY_ID.get(levelId);
  if (!level) throw new Error(`unknown tangram level: ${levelId}`);
  return level;
}

export function isLevelId(value: unknown): value is string {
  return typeof value === 'string' && LEVEL_BY_ID.has(value);
}

/* ------------------------------------------------------------------ */
/* 局面状态与判定                                                       */
/* ------------------------------------------------------------------ */

export interface GameState {
  levelId: string;
  pieces: PiecePlacements;
  selected: PieceId | null;
  moves: number;
  hintsUsed: number;
  /** 已累计的活跃用时（毫秒）。 */
  elapsedMs: number;
  /** 计时运行中时最近一次结算的时间戳；暂停 / 未开始 / 已过关时为 null。 */
  lastResumeAt: number | null;
  started: boolean;
  paused: boolean;
  solved: boolean;
  /** 过关瞬间的用时快照。 */
  solvedTimeMs: number | null;
}

export interface PlacementEvaluation {
  id: PieceId;
  inBounds: boolean;
  overlaps: PieceId[];
  insideTarget: boolean;
  targetCoverage: number;
  microCount: number;
  valid: boolean;
  seated: boolean;
}

export interface BoardEvaluation {
  pieces: Record<PieceId, PlacementEvaluation>;
  seatedCount: number;
  coveredTargetMicros: number;
  totalTargetMicros: number;
  hasOverlap: boolean;
  hasOutOfBounds: boolean;
  solved: boolean;
}

function canonicalPieces(pieces: PiecePlacements): PiecePlacements {
  const result = {} as PiecePlacements;
  for (const id of PIECE_IDS) {
    result[id] = canonicalPlacement(PIECE_KINDS[id], pieces[id]);
  }
  return result;
}

export function createFreshState(levelId: string): GameState {
  return {
    levelId,
    pieces: canonicalPieces(INITIAL_TRAY),
    selected: null,
    moves: 0,
    hintsUsed: 0,
    elapsedMs: 0,
    lastResumeAt: null,
    started: false,
    paused: false,
    solved: false,
    solvedTimeMs: null,
  };
}

export function resetLevel(state: GameState): GameState {
  return createFreshState(state.levelId);
}

export function getElapsedMs(state: GameState, now: number): number {
  if (state.solved && state.solvedTimeMs !== null) return state.solvedTimeMs;
  if (state.lastResumeAt === null) return state.elapsedMs;
  return state.elapsedMs + Math.max(0, now - state.lastResumeAt);
}

/** 把正在走的计时结算到 now（不改变运行状态）。 */
export function tickClock(state: GameState, now: number): GameState {
  if (state.lastResumeAt === null) return state;
  const delta = Math.max(0, now - state.lastResumeAt);
  if (delta === 0) return state;
  return { ...state, elapsedMs: state.elapsedMs + delta, lastResumeAt: now };
}

export function pauseClock(state: GameState, now: number, paused = true): GameState {
  const ticked = tickClock(state, now);
  if (paused) return { ...ticked, paused: true, lastResumeAt: null };
  return { ...ticked, paused: false };
}

export function resumeClock(state: GameState, now: number): GameState {
  if (!state.paused) return state;
  const resumed: GameState = { ...state, paused: false };
  if (resumed.started && !resumed.solved && resumed.lastResumeAt === null) {
    return { ...resumed, lastResumeAt: now };
  }
  return resumed;
}

/** 首次操作时启动计时（若尚未开始）。 */
function withActionClock(state: GameState, now: number): GameState {
  const ticked = tickClock(state, now);
  if (ticked.started) return ticked;
  return { ...ticked, started: true, lastResumeAt: now };
}

function finalizeSolve(state: GameState, now: number): { state: GameState; solvedNow: boolean } {
  if (state.solved) return { state, solvedNow: false };
  if (!evaluateBoard(state).solved) return { state, solvedNow: false };
  const ticked = tickClock(state, now);
  const finalElapsed = ticked.elapsedMs;
  return {
    state: {
      ...ticked,
      solved: true,
      solvedTimeMs: finalElapsed,
      elapsedMs: finalElapsed,
      lastResumeAt: null,
    },
    solvedNow: true,
  };
}

export function evaluatePlacement(
  state: GameState,
  id: PieceId,
  placement: Placement,
): PlacementEvaluation {
  const kind = PIECE_KINDS[id];
  const canonical = canonicalPlacement(kind, placement);
  const coverage = placementCoverage(kind, canonical);
  const ownSet = new Set(coverage.micros);
  const overlaps: PieceId[] = [];
  for (const other of PIECE_IDS) {
    if (other === id) continue;
    const otherCoverage = placementCoverage(PIECE_KINDS[other], state.pieces[other]);
    let intersects = false;
    for (const micro of otherCoverage.micros) {
      if (ownSet.has(micro)) {
        intersects = true;
        break;
      }
    }
    if (intersects) overlaps.push(other);
  }
  const target = getTarget(state.levelId);
  let targetCoverage = 0;
  let allInside = coverage.inBounds;
  for (const micro of coverage.micros) {
    if (target.micros.has(micro)) targetCoverage += 1;
    else allInside = false;
  }
  const valid = coverage.inBounds && overlaps.length === 0;
  return {
    id,
    inBounds: coverage.inBounds,
    overlaps,
    insideTarget: allInside,
    targetCoverage,
    microCount: coverage.micros.length,
    valid,
    seated: valid && allInside,
  };
}

export function evaluateBoard(state: GameState): BoardEvaluation {
  const target = getTarget(state.levelId);
  const coverageById = new Map<PieceId, MicroCoverage>();
  const microSets = new Map<PieceId, Set<number>>();
  for (const id of PIECE_IDS) {
    const coverage = placementCoverage(PIECE_KINDS[id], state.pieces[id]);
    coverageById.set(id, coverage);
    microSets.set(id, new Set(coverage.micros));
  }
  const pieces = {} as Record<PieceId, PlacementEvaluation>;
  const covered = new Set<number>();
  let seatedCount = 0;
  let hasOverlap = false;
  let hasOutOfBounds = false;
  for (const id of PIECE_IDS) {
    const coverage = coverageById.get(id)!;
    const ownSet = microSets.get(id)!;
    if (!coverage.inBounds) hasOutOfBounds = true;
    const overlaps: PieceId[] = [];
    for (const other of PIECE_IDS) {
      if (other === id) continue;
      const otherSet = microSets.get(other)!;
      let intersects = false;
      for (const micro of otherSet) {
        if (ownSet.has(micro)) {
          intersects = true;
          break;
        }
      }
      if (intersects) overlaps.push(other);
    }
    if (overlaps.length > 0) hasOverlap = true;
    let targetCoverage = 0;
    let allInside = coverage.inBounds;
    for (const micro of coverage.micros) {
      covered.add(micro);
      if (target.micros.has(micro)) targetCoverage += 1;
      else allInside = false;
    }
    const valid = coverage.inBounds && overlaps.length === 0;
    const seated = valid && allInside;
    if (seated) seatedCount += 1;
    pieces[id] = {
      id,
      inBounds: coverage.inBounds,
      overlaps,
      insideTarget: allInside,
      targetCoverage,
      microCount: coverage.micros.length,
      valid,
      seated,
    };
  }
  let coveredTargetMicros = 0;
  for (const micro of covered) {
    if (target.micros.has(micro)) coveredTargetMicros += 1;
  }
  const solved =
    seatedCount === PIECE_IDS.length &&
    !hasOverlap &&
    !hasOutOfBounds &&
    covered.size === target.microCount;
  return {
    pieces,
    seatedCount,
    coveredTargetMicros,
    totalTargetMicros: target.microCount,
    hasOverlap,
    hasOutOfBounds,
    solved,
  };
}

/* ------------------------------------------------------------------ */
/* 操作（纯函数，返回新状态）                                           */
/* ------------------------------------------------------------------ */

export type RejectReason = 'paused' | 'solved' | 'out-of-bounds' | 'overlap' | 'blocked';
export type NoopReason = 'paused' | 'solved' | 'unchanged' | 'not-flippable' | 'invalid-piece';

export type ActionOutcome =
  | {
      kind: 'committed';
      state: GameState;
      placement: Placement;
      solvedNow: boolean;
      seated: boolean;
    }
  | { kind: 'rejected'; state: GameState; reason: RejectReason; overlaps: PieceId[] }
  | { kind: 'noop'; state: GameState; reason: NoopReason };

function lockedOutcome(state: GameState): ActionOutcome | null {
  if (state.paused) return { kind: 'noop', state, reason: 'paused' };
  if (state.solved) return { kind: 'noop', state, reason: 'solved' };
  return null;
}

function commitPlacement(
  state: GameState,
  id: PieceId,
  placement: Placement,
  now: number,
  extra?: { hintsUsed?: number },
): ActionOutcome {
  const locked = lockedOutcome(state);
  if (locked) return locked;
  const kind = PIECE_KINDS[id];
  const canonical = canonicalPlacement(kind, placement);
  if (placementsEqual(canonical, state.pieces[id])) {
    return { kind: 'noop', state, reason: 'unchanged' };
  }
  const evaluation = evaluatePlacement(state, id, canonical);
  if (!evaluation.inBounds) {
    return { kind: 'rejected', state, reason: 'out-of-bounds', overlaps: [] };
  }
  if (evaluation.overlaps.length > 0) {
    return {
      kind: 'rejected',
      state,
      reason: 'overlap',
      overlaps: evaluation.overlaps,
    };
  }
  const clocked = withActionClock(state, now);
  const nextPieces: PiecePlacements = { ...clocked.pieces, [id]: canonical };
  const moved: GameState = {
    ...clocked,
    pieces: nextPieces,
    selected: id,
    moves: clocked.moves + 1,
    hintsUsed: clocked.hintsUsed + (extra?.hintsUsed ?? 0),
  };
  const finalized = finalizeSolve(moved, now);
  return {
    kind: 'committed',
    state: finalized.state,
    placement: canonical,
    solvedNow: finalized.solvedNow,
    seated: evaluatePlacement(finalized.state, id, canonical).seated,
  };
}

/** 提交拖放结果：只接受合法落点（越界或与其它拼块重叠会被拒绝，不改变局面）。 */
export function commitPlacementAt(
  state: GameState,
  id: PieceId,
  placement: Placement,
  now: number,
): ActionOutcome {
  if (!isPieceId(id)) return { kind: 'noop', state, reason: 'invalid-piece' };
  return commitPlacement(state, id, placement, now);
}

function nearbyOffsets(maxRadius: number): Point[] {
  const offsets: Point[] = [{ x: 0, y: 0 }];
  for (let radius = 1; radius <= maxRadius; radius += 1) {
    for (let dx = -radius; dx <= radius; dx += 1) {
      for (let dy = -radius; dy <= radius; dy += 1) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== radius) continue;
        offsets.push({ x: dx, y: dy });
      }
    }
  }
  // 按到原点的距离排序（同距离按角度稳定排序），让自动让位尽量贴近原重心。
  offsets.sort((a, b) => {
    const da = a.x * a.x + a.y * a.y;
    const db = b.x * b.x + b.y * b.y;
    if (da !== db) return da - db;
    const aa = Math.atan2(a.y, a.x);
    const ab = Math.atan2(b.y, b.x);
    if (aa !== ab) return aa - ab;
    return 0;
  });
  return offsets;
}

const NUDGE_OFFSETS = nearbyOffsets(2);

function commitWithNudge(
  state: GameState,
  id: PieceId,
  preferred: Placement,
  now: number,
): ActionOutcome {
  const kind = PIECE_KINDS[id];
  const canonicalPreferred = canonicalPlacement(kind, preferred);
  if (placementsEqual(canonicalPreferred, state.pieces[id])) {
    return { kind: 'noop', state, reason: 'unchanged' };
  }
  let blockedOverlaps: PieceId[] = [];
  let sawOverlap = false;
  for (const offset of NUDGE_OFFSETS) {
    const candidate: Placement = {
      ...canonicalPreferred,
      x: canonicalPreferred.x + offset.x,
      y: canonicalPreferred.y + offset.y,
    };
    const evaluation = evaluatePlacement(state, id, candidate);
    if (evaluation.inBounds && evaluation.overlaps.length === 0) {
      return commitPlacement(state, id, candidate, now);
    }
    if (evaluation.overlaps.length > 0 && !sawOverlap) {
      sawOverlap = true;
      blockedOverlaps = evaluation.overlaps;
    }
  }
  return sawOverlap
    ? { kind: 'rejected', state, reason: 'blocked', overlaps: blockedOverlaps }
    : { kind: 'rejected', state, reason: 'blocked', overlaps: [] };
}

/** 顺时针（dir=1）或逆时针（dir=-1）旋转 90°；若原位置被占，会在附近自动让位。 */
export function rotatePiece(
  state: GameState,
  id: PieceId,
  dir: 1 | -1,
  now: number,
): ActionOutcome {
  const locked = lockedOutcome(state);
  if (locked) return locked;
  if (!isPieceId(id)) return { kind: 'noop', state, reason: 'invalid-piece' };
  const kind = PIECE_KINDS[id];
  const preferred = rotatedPlacement(kind, state.pieces[id], dir);
  if (placementsEqual(canonicalPlacement(kind, preferred), state.pieces[id])) {
    return { kind: 'noop', state, reason: 'unchanged' };
  }
  return commitWithNudge(state, id, preferred, now);
}

/** 翻转平行四边形（其它拼块不支持翻转）。 */
export function flipPiece(state: GameState, id: PieceId, now: number): ActionOutcome {
  const locked = lockedOutcome(state);
  if (locked) return locked;
  if (!isPieceId(id)) return { kind: 'noop', state, reason: 'invalid-piece' };
  const kind = PIECE_KINDS[id];
  if (!CAN_FLIP[kind]) return { kind: 'noop', state, reason: 'not-flippable' };
  const preferred = flippedPlacement(kind, state.pieces[id]);
  return commitWithNudge(state, id, preferred, now);
}

/** 把拼块平移整数格 (dx, dy)；目标位置非法时拒绝。 */
export function movePieceBy(
  state: GameState,
  id: PieceId,
  dx: number,
  dy: number,
  now: number,
): ActionOutcome {
  const locked = lockedOutcome(state);
  if (locked) return locked;
  if (!isPieceId(id)) return { kind: 'noop', state, reason: 'invalid-piece' };
  if (!Number.isInteger(dx) || !Number.isInteger(dy)) {
    return { kind: 'noop', state, reason: 'unchanged' };
  }
  if (dx === 0 && dy === 0) return { kind: 'noop', state, reason: 'unchanged' };
  const current = canonicalPlacement(PIECE_KINDS[id], state.pieces[id]);
  const candidate: Placement = { ...current, x: current.x + dx, y: current.y + dy };
  return commitPlacement(state, id, candidate, now);
}

export function selectPiece(state: GameState, id: PieceId | null): GameState {
  if (state.paused || state.solved) return state;
  if (id !== null && !isPieceId(id)) return state;
  if (state.selected === id) return state;
  return { ...state, selected: id };
}

export function cycleSelection(state: GameState, dir: 1 | -1): GameState {
  if (state.paused || state.solved) return state;
  const index = state.selected === null ? -1 : PIECE_IDS.indexOf(state.selected);
  if (index === -1) {
    return { ...state, selected: dir > 0 ? PIECE_IDS[0] : PIECE_IDS[PIECE_IDS.length - 1] };
  }
  const next = (index + dir + PIECE_IDS.length) % PIECE_IDS.length;
  return { ...state, selected: PIECE_IDS[next] };
}

/* ------------------------------------------------------------------ */
/* 提示                                                                */
/* ------------------------------------------------------------------ */

export interface HintInfo {
  pieceId: PieceId;
  placement: Placement;
  /** 是否已自动放置（会自动抬高步数并计一次提示）。 */
  placed: boolean;
  /** 未放置时挡住目标位置的拼块。 */
  blockedBy: PieceId[];
}

export interface HintResult {
  state: GameState;
  hint: HintInfo | null;
  solvedNow: boolean;
}

/** 某拼块对应的所有参考槽位（同形状拼块可互换，如两块大三角、两块小三角）。 */
export function referenceSlotsFor(levelId: string, id: PieceId): Placement[] {
  const level = getLevel(levelId);
  const kind = PIECE_KINDS[id];
  const slots: Placement[] = [];
  for (const other of PIECE_IDS) {
    if (PIECE_KINDS[other] !== kind) continue;
    const raw = level.reference[other];
    if (!raw) continue;
    slots.push(canonicalPlacement(kind, raw));
  }
  return slots;
}

/** 拼块是否已摆在自己的某个参考槽位上。 */
export function isAtReferenceSlot(state: GameState, id: PieceId): boolean {
  const current = canonicalPlacement(PIECE_KINDS[id], state.pieces[id]);
  return referenceSlotsFor(state.levelId, id).some((slot) => placementsEqual(slot, current));
}

/**
 * 提示：优先为当前选中的未就位拼块找一个空闲的参考位置并自动放置（计入步数与 hintsUsed）；
 * 若该拼块的参考位置都被挡住，则尝试其它未就位拼块；全部被挡住时只返回高亮信息而不改局面。
 */
export function applyHint(state: GameState, now: number): HintResult {
  if (state.paused || state.solved) return { state, hint: null, solvedNow: false };
  const unseated = PIECE_IDS.filter((id) => !isAtReferenceSlot(state, id));
  if (unseated.length === 0) return { state, hint: null, solvedNow: false };
  const ordered = unseated.slice();
  if (state.selected && ordered.includes(state.selected)) {
    ordered.splice(ordered.indexOf(state.selected), 1);
    ordered.unshift(state.selected);
  }
  let fallback: HintInfo | null = null;
  for (const id of ordered) {
    for (const slot of referenceSlotsFor(state.levelId, id)) {
      const evaluation = evaluatePlacement(state, id, slot);
      if (evaluation.inBounds && evaluation.overlaps.length === 0) {
        const locked = lockedOutcome(state);
        if (locked) return { state, hint: null, solvedNow: false };
        const clocked = withActionClock(state, now);
        const moved: GameState = {
          ...clocked,
          pieces: { ...clocked.pieces, [id]: slot },
          selected: id,
          moves: clocked.moves + 1,
          hintsUsed: clocked.hintsUsed + 1,
        };
        const finalized = finalizeSolve(moved, now);
        return {
          state: finalized.state,
          hint: { pieceId: id, placement: slot, placed: true, blockedBy: [] },
          solvedNow: finalized.solvedNow,
        };
      }
      if (!fallback) {
        fallback = {
          pieceId: id,
          placement: slot,
          placed: false,
          blockedBy: evaluation.inBounds ? evaluation.overlaps : [],
        };
      }
    }
  }
  return { state, hint: fallback, solvedNow: false };
}

/* ------------------------------------------------------------------ */
/* 持久化数据清洗                                                       */
/* ------------------------------------------------------------------ */

export interface LevelRecord {
  bestTimeMs: number;
  bestMoves: number;
}

export interface Progress {
  unlockedCount: number;
  completed: Record<string, LevelRecord>;
  lastLevelId: string;
}

export interface Prefs {
  showSolution: boolean;
}

export const MAX_TIME_MS = 99 * 60 * 60 * 1000;
export const MAX_MOVES = 99999;

export function levelIndex(levelId: string): number {
  return LEVELS.findIndex((level) => level.id === levelId);
}

export function isLevelUnlocked(progress: Progress, levelId: string): boolean {
  const index = levelIndex(levelId);
  if (index < 0) return false;
  return index < progress.unlockedCount;
}

export function createDefaultProgress(): Progress {
  return { unlockedCount: 1, completed: {}, lastLevelId: LEVELS[0].id };
}

export function sanitizeProgress(raw: unknown): Progress {
  const fallback = createDefaultProgress();
  if (typeof raw !== 'object' || raw === null) return fallback;
  const record = raw as Record<string, unknown>;
  let unlockedCount = 1;
  if (typeof record.unlockedCount === 'number' && Number.isFinite(record.unlockedCount)) {
    unlockedCount = Math.min(LEVELS.length, Math.max(1, Math.floor(record.unlockedCount)));
  }
  const completed: Record<string, LevelRecord> = {};
  const rawCompleted = record.completed;
  if (typeof rawCompleted === 'object' && rawCompleted !== null && !Array.isArray(rawCompleted)) {
    for (const [levelId, value] of Object.entries(rawCompleted as Record<string, unknown>)) {
      if (!LEVEL_BY_ID.has(levelId)) continue;
      if (typeof value !== 'object' || value === null) continue;
      const entry = value as Record<string, unknown>;
      const time = entry.bestTimeMs;
      const moves = entry.bestMoves;
      if (typeof time !== 'number' || !Number.isFinite(time) || time < 0 || time > MAX_TIME_MS) {
        continue;
      }
      if (typeof moves !== 'number' || !Number.isFinite(moves) || moves < 1) continue;
      completed[levelId] = {
        bestTimeMs: Math.round(time),
        bestMoves: Math.min(MAX_MOVES, Math.max(1, Math.round(moves))),
      };
    }
  }
  // 已完成关卡数至少能解锁其后一关，避免数据不一致把玩家锁在已通关的进度里。
  let maxUnlocked = 1;
  for (const levelId of Object.keys(completed)) {
    const index = levelIndex(levelId);
    if (index >= 0) maxUnlocked = Math.max(maxUnlocked, Math.min(LEVELS.length, index + 2));
  }
  unlockedCount = Math.min(LEVELS.length, Math.max(unlockedCount, maxUnlocked));
  let lastLevelId = fallback.lastLevelId;
  if (isLevelId(record.lastLevelId)) {
    const index = levelIndex(record.lastLevelId);
    if (index >= 0 && index < unlockedCount) lastLevelId = record.lastLevelId;
  }
  return { unlockedCount, completed, lastLevelId };
}

export function recordSolve(
  progress: Progress,
  levelId: string,
  timeMs: number,
  moves: number,
): {
  progress: Progress;
  newBestTime: boolean;
  newBestMoves: boolean;
  unlockedNext: boolean;
  unlockedLevelId: string | null;
} {
  const index = levelIndex(levelId);
  if (index < 0) {
    return {
      progress,
      newBestTime: false,
      newBestMoves: false,
      unlockedNext: false,
      unlockedLevelId: null,
    };
  }
  const safeTime = Math.min(MAX_TIME_MS, Math.max(0, Math.round(timeMs)));
  const safeMoves = Math.min(MAX_MOVES, Math.max(1, Math.round(moves)));
  const previous = progress.completed[levelId];
  const newBestTime = !previous || safeTime < previous.bestTimeMs;
  const newBestMoves = !previous || safeMoves < previous.bestMoves;
  const record: LevelRecord = {
    bestTimeMs: newBestTime ? safeTime : previous.bestTimeMs,
    bestMoves: newBestMoves ? safeMoves : previous.bestMoves,
  };
  const nextUnlocked = Math.min(LEVELS.length, index + 2);
  const unlockedNext = nextUnlocked > progress.unlockedCount && index + 1 < LEVELS.length;
  const unlockedLevelId = unlockedNext ? LEVELS[index + 1].id : null;
  return {
    progress: {
      unlockedCount: Math.max(progress.unlockedCount, nextUnlocked),
      completed: { ...progress.completed, [levelId]: record },
      lastLevelId: levelId,
    },
    newBestTime,
    newBestMoves,
    unlockedNext,
    unlockedLevelId,
  };
}

export function sanitizePrefs(raw: unknown): Prefs {
  if (typeof raw !== 'object' || raw === null) return { showSolution: false };
  const record = raw as Record<string, unknown>;
  return { showSolution: record.showSolution === true };
}

export interface SavedSession {
  levelId: string;
  pieces: PiecePlacements;
  moves: number;
  hintsUsed: number;
  elapsedMs: number;
  started: boolean;
}

function sanitizePlacement(kind: PieceKind, raw: unknown): Placement | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const record = raw as Record<string, unknown>;
  if (!isRotation(record.rot)) return null;
  if (typeof record.flip !== 'boolean') return null;
  if (typeof record.x !== 'number' || !Number.isInteger(record.x)) return null;
  if (typeof record.y !== 'number' || !Number.isInteger(record.y)) return null;
  if (record.x < -BOARD_WIDTH || record.x > BOARD_WIDTH * 2) return null;
  if (record.y < -BOARD_HEIGHT || record.y > BOARD_HEIGHT * 2) return null;
  if (record.flip && !CAN_FLIP[kind]) return null;
  return canonicalPlacement(kind, { rot: record.rot, flip: record.flip, x: record.x, y: record.y });
}

/** 清洗持久化的当前局；结构损坏、越界、重叠或已过关的残局一律返回 null。 */
export function sanitizeSession(raw: unknown): SavedSession | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const record = raw as Record<string, unknown>;
  if (!isLevelId(record.levelId)) return null;
  if (typeof record.pieces !== 'object' || record.pieces === null) return null;
  const rawPieces = record.pieces as Record<string, unknown>;
  const pieces = {} as PiecePlacements;
  for (const id of PIECE_IDS) {
    const parsed = sanitizePlacement(PIECE_KINDS[id], rawPieces[id]);
    if (!parsed) return null;
    pieces[id] = parsed;
  }
  const state: GameState = {
    levelId: record.levelId,
    pieces,
    selected: null,
    moves: 0,
    hintsUsed: 0,
    elapsedMs: 0,
    lastResumeAt: null,
    started: false,
    paused: false,
    solved: false,
    solvedTimeMs: null,
  };
  const evaluation = evaluateBoard(state);
  if (evaluation.hasOverlap || evaluation.hasOutOfBounds || evaluation.solved) return null;
  let moves = 0;
  if (typeof record.moves === 'number' && Number.isFinite(record.moves) && record.moves >= 0) {
    moves = Math.min(MAX_MOVES, Math.floor(record.moves));
  }
  let hintsUsed = 0;
  if (
    typeof record.hintsUsed === 'number' &&
    Number.isFinite(record.hintsUsed) &&
    record.hintsUsed >= 0
  ) {
    hintsUsed = Math.min(moves, Math.floor(record.hintsUsed));
  }
  let elapsedMs = 0;
  if (
    typeof record.elapsedMs === 'number' &&
    Number.isFinite(record.elapsedMs) &&
    record.elapsedMs >= 0
  ) {
    elapsedMs = Math.min(MAX_TIME_MS, Math.round(record.elapsedMs));
  }
  const started = record.started === true;
  return { levelId: record.levelId, pieces, moves, hintsUsed, elapsedMs, started };
}

/** 从持久化数据恢复当前局（计时从 now 起继续走；若此前未开始计时则保持未开始）。 */
export function restoreSession(raw: unknown, now: number): GameState | null {
  const session = sanitizeSession(raw);
  if (!session) return null;
  return {
    levelId: session.levelId,
    pieces: session.pieces,
    selected: null,
    moves: session.moves,
    hintsUsed: session.hintsUsed,
    elapsedMs: session.elapsedMs,
    lastResumeAt: session.started ? now : null,
    started: session.started,
    paused: false,
    solved: false,
    solvedTimeMs: null,
  };
}

export function serializeSession(state: GameState, now?: number): SavedSession | null {
  if (state.solved) return null;
  const pieces = canonicalPieces(state.pieces);
  const elapsed = now === undefined ? state.elapsedMs : getElapsedMs(state, now);
  return {
    levelId: state.levelId,
    pieces,
    moves: state.moves,
    hintsUsed: state.hintsUsed,
    elapsedMs: Math.min(MAX_TIME_MS, Math.max(0, Math.round(elapsed))),
    started: state.started,
  };
}

/* ------------------------------------------------------------------ */
/* 展示辅助                                                            */
/* ------------------------------------------------------------------ */

/** 把毫秒格式化为 mm:ss（≥1 小时为 h:mm:ss）。 */
export function formatDuration(ms: number): string {
  const safe = Math.max(0, Math.floor((Number.isFinite(ms) ? ms : 0) / 1000));
  const seconds = safe % 60;
  const minutes = Math.floor(safe / 60) % 60;
  const hours = Math.floor(safe / 3600);
  const mm = String(minutes).padStart(2, '0');
  const ss = String(seconds).padStart(2, '0');
  if (hours > 0) return `${hours}:${mm}:${ss}`;
  return `${mm}:${ss}`;
}
