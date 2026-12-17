/**
 * 方块拼图（block-fit）原创关卡表。
 *
 * 棋盘是一块 width × height 的矩形网格：字符 'o' 是需要被方块恰好铺满的目标格，
 * '#' 是实心障碍块（不可放置、不可穿越）。每关都由一组互不相同的多连方块组成，
 * 每块方块的面积之和恰好等于目标格总数。
 *
 * `reference` 是每关的参考解（同时用于「提示」与「显示参考底纹」）：
 * key 为方块 id，value 为该方块以包围盒左上角为锚点的摆放。engine.test.ts 会验证
 * 每关的参考解恰好铺满所有目标格、互不重叠且不压障碍，并且全部 12 关都有唯一解。
 */
import type { Placement } from './engine';
import type { ShapeKey } from './shapes';

export interface PieceSpec {
  id: string;
  shape: ShapeKey;
}

export interface LevelDefinition {
  id: string;
  /** 中文关卡名。 */
  name: string;
  /** 一句话关卡提示 / 风格描述。 */
  hint: string;
  /** 1 = 入门，2 = 进阶，3 = 挑战。 */
  difficulty: 1 | 2 | 3;
  width: number;
  height: number;
  /** 每一行的字符：'o' 目标格，'#' 障碍块。 */
  rows: readonly string[];
  /** 本关方块清单（顺序决定编号 1..N 与配色顺序）。 */
  pieces: readonly PieceSpec[];
  /** 参考解：每块方块的合法摆放（恰好铺满整片目标区域）。 */
  reference: Readonly<Record<string, Placement>>;
}

const p = (x: number, y: number, rot: 0 | 1 | 2 | 3 = 0, flip = false): Placement => ({
  x,
  y,
  rot,
  flip,
});

export const LEVELS: readonly LevelDefinition[] = [
  {
    id: 'warmup',
    name: '初拼',
    hint: '三块积木，恰好填满 4×4 里被切掉三个角的小天地。',
    difficulty: 1,
    width: 4,
    height: 4,
    rows: ['#ooo', 'oooo', 'oooo', '#oo#'],
    pieces: [
      { id: 'p1', shape: 'l3' },
      { id: 'p2', shape: 'v5' },
      { id: 'p3', shape: 'w5' },
    ],
    reference: {
      p1: p(1, 1, 0, true),
      p2: p(1, 0, 2),
      p3: p(0, 1, 0),
    },
  },
  {
    id: 'lane',
    name: '小巷',
    hint: '斜着切掉两个角的 4×5 小巷，四块积木各就各位。',
    difficulty: 1,
    width: 4,
    height: 5,
    rows: ['#ooo', 'oooo', 'oooo', 'oooo', 'oo##'],
    pieces: [
      { id: 'p1', shape: 'o4' },
      { id: 'p2', shape: 't4' },
      { id: 'p3', shape: 's4' },
      { id: 'p4', shape: 'y5' },
    ],
    reference: {
      p1: p(1, 0),
      p2: p(0, 1, 3),
      p3: p(0, 3),
      p4: p(2, 0, 3),
    },
  },
  {
    id: 'pocket',
    name: '口袋',
    hint: '五个方块塞进 5×5 的小口袋，别漏掉任何一个凹槽。',
    difficulty: 1,
    width: 5,
    height: 5,
    rows: ['oo#oo', 'ooooo', 'ooooo', 'ooooo', 'oo#o#'],
    pieces: [
      { id: 'p1', shape: 'i3' },
      { id: 'p2', shape: 'o4' },
      { id: 'p3', shape: 'p5' },
      { id: 'p4', shape: 'u5' },
      { id: 'p5', shape: 'z5' },
    ],
    reference: {
      p1: p(0, 2, 1),
      p2: p(3, 0),
      p3: p(0, 0, 0, true),
      p4: p(1, 3, 2),
      p5: p(2, 1, 1, true),
    },
  },
  {
    id: 'window',
    name: '方窗',
    hint: '单格多米诺配四块五连块，拼出一扇完整的方窗。',
    difficulty: 1,
    width: 5,
    height: 5,
    rows: ['#ooo#', 'ooooo', 'ooooo', 'ooooo', 'ooo##'],
    pieces: [
      { id: 'p1', shape: 'domino' },
      { id: 'p2', shape: 'o4' },
      { id: 'p3', shape: 'w5' },
      { id: 'p4', shape: 'f5' },
      { id: 'p5', shape: 'x5' },
    ],
    reference: {
      p1: p(4, 2, 1),
      p2: p(0, 3),
      p3: p(0, 0, 1),
      p4: p(1, 2, 0, true),
      p5: p(2, 0),
    },
  },
  {
    id: 'courtyard',
    name: '庭院',
    hint: '六块积木铺满 5×6 的庭院，中间立着几根小柱子。',
    difficulty: 2,
    width: 5,
    height: 6,
    rows: ['oooo#', 'oo#oo', 'oo#oo', 'ooooo', 'oo#o#', 'ooooo'],
    pieces: [
      { id: 'p1', shape: 'l3' },
      { id: 'p2', shape: 'o4' },
      { id: 'p3', shape: 's4' },
      { id: 'p4', shape: 'l4' },
      { id: 'p5', shape: 't5' },
      { id: 'p6', shape: 'y5' },
    ],
    reference: {
      p1: p(0, 4),
      p2: p(3, 2),
      p3: p(2, 0, 0, true),
      p4: p(0, 0, 2, true),
      p5: p(0, 1, 2),
      p6: p(1, 4, 0, true),
    },
  },
  {
    id: 'mosaic',
    name: '马赛克',
    hint: '六块形状各异的积木，拼成一块 6×6 的马赛克。',
    difficulty: 2,
    width: 6,
    height: 6,
    rows: ['ooo#o#', '#ooooo', 'oo##o#', 'ooooo#', 'ooooo#', 'ooo###'],
    pieces: [
      { id: 'p1', shape: 'domino' },
      { id: 'p2', shape: 'i4' },
      { id: 'p3', shape: 't4' },
      { id: 'p4', shape: 'l5' },
      { id: 'p5', shape: 'n5' },
      { id: 'p6', shape: 'z5' },
    ],
    reference: {
      p1: p(2, 3),
      p2: p(1, 1, 1),
      p3: p(4, 0, 3),
      p4: p(0, 2),
      p5: p(0, 0, 2),
      p6: p(2, 3, 1),
    },
  },
  {
    id: 'gear',
    name: '齿轮',
    hint: '从最小的单格到五连块，七块拼图咬合成一只齿轮。',
    difficulty: 2,
    width: 6,
    height: 7,
    rows: ['ooo###', '##oooo', 'ooooo#', 'oo####', '#o#oo#', 'ooooo#', '#ooooo'],
    pieces: [
      { id: 'p1', shape: 'mono' },
      { id: 'p2', shape: 'l3' },
      { id: 'p3', shape: 's4' },
      { id: 'p4', shape: 'l4' },
      { id: 'p5', shape: 'f5' },
      { id: 'p6', shape: 't5' },
      { id: 'p7', shape: 'v5' },
    ],
    reference: {
      p1: p(0, 0),
      p2: p(0, 2),
      p3: p(3, 1),
      p4: p(4, 4),
      p5: p(1, 0, 0, true),
      p6: p(0, 3, 2),
      p7: p(1, 4, 0, true),
    },
  },
  {
    id: 'corridor',
    name: '回廊',
    hint: '七块积木沿着回廊转弯，把 7×7 的缺口全部补齐。',
    difficulty: 2,
    width: 7,
    height: 7,
    rows: ['#ooo###', 'ooo#oo#', 'o#ooooo', 'oo#oo##', '#oooo##', '#o#o#oo', '##ooooo'],
    pieces: [
      { id: 'p1', shape: 'i3' },
      { id: 'p2', shape: 'o4' },
      { id: 'p3', shape: 't4' },
      { id: 'p4', shape: 'l5' },
      { id: 'p5', shape: 'p5' },
      { id: 'p6', shape: 'u5' },
      { id: 'p7', shape: 'w5' },
    ],
    reference: {
      p1: p(1, 0),
      p2: p(5, 5),
      p3: p(2, 5, 2),
      p4: p(1, 4, 1),
      p5: p(4, 1, 3),
      p6: p(0, 1, 1),
      p7: p(2, 1),
    },
  },
  {
    id: 'constellation',
    name: '星盘',
    hint: '八块积木散落在星盘上，找到唯一严丝合缝的排法。',
    difficulty: 3,
    width: 7,
    height: 7,
    rows: ['ooooooo', '#oo###o', '#ooo#oo', '#o#ooo#', '##ooo#o', 'ooooooo', '#ooooo#'],
    pieces: [
      { id: 'p1', shape: 'domino' },
      { id: 'p2', shape: 'i4' },
      { id: 'p3', shape: 's4' },
      { id: 'p4', shape: 'f5' },
      { id: 'p5', shape: 'n5' },
      { id: 'p6', shape: 't5' },
      { id: 'p7', shape: 'v5' },
      { id: 'p8', shape: 'y5' },
    ],
    reference: {
      p1: p(3, 5),
      p2: p(1, 6),
      p3: p(5, 4, 1, true),
      p4: p(3, 2, 1, true),
      p5: p(0, 4, 0, true),
      p6: p(1, 1, 3),
      p7: p(4, 0, 2),
      p8: p(0, 0, 2),
    },
  },
  {
    id: 'twin-towers',
    name: '双塔',
    hint: '两座 7×8 的方塔之间，八块积木组成的塔身等你合拢。',
    difficulty: 3,
    width: 7,
    height: 8,
    rows: ['ooo####', '#ooooo#', '#ooooo#', '#o##ooo', '#oo#ooo', 'oooooo#', 'ooo#oo#', '#oo##oo'],
    pieces: [
      { id: 'p1', shape: 'o4' },
      { id: 'p2', shape: 's4' },
      { id: 'p3', shape: 'l4' },
      { id: 'p4', shape: 'i5' },
      { id: 'p5', shape: 'l5' },
      { id: 'p6', shape: 'n5' },
      { id: 'p7', shape: 'y5' },
      { id: 'p8', shape: 'f5' },
    ],
    reference: {
      p1: p(5, 3),
      p2: p(0, 5, 1),
      p3: p(0, 0, 3, true),
      p4: p(1, 1, 1),
      p5: p(4, 2, 2, true),
      p6: p(2, 1, 2, true),
      p7: p(2, 4, 1),
      p8: p(4, 5, 2, true),
    },
  },
  {
    id: 'matrix',
    name: '矩阵',
    hint: '九块五连块在 8×8 矩阵里各占其位，一块都不能错。',
    difficulty: 3,
    width: 8,
    height: 8,
    rows: [
      '#ooooooo',
      '#oo#ooo#',
      'oooo#ooo',
      'oooooooo',
      '#ooooo##',
      'ooo##oo#',
      '##ooooo#',
      '#oo###o#',
    ],
    pieces: [
      { id: 'p1', shape: 'i5' },
      { id: 'p2', shape: 'l5' },
      { id: 'p3', shape: 'p5' },
      { id: 'p4', shape: 'n5' },
      { id: 'p5', shape: 't5' },
      { id: 'p6', shape: 'u5' },
      { id: 'p7', shape: 'v5' },
      { id: 'p8', shape: 'w5' },
      { id: 'p9', shape: 'z5' },
    ],
    reference: {
      p1: p(2, 1, 1),
      p2: p(4, 2, 3),
      p3: p(5, 5, 0, true),
      p4: p(1, 6, 2, true),
      p5: p(5, 0),
      p6: p(0, 3, 3),
      p7: p(3, 2),
      p8: p(3, 0, 2),
      p9: p(0, 0, 0, true),
    },
  },
  {
    id: 'finale',
    name: '终极拼图',
    hint: '八块经典五连块挑战 8×8 终局，冷静观察，一次铺满。',
    difficulty: 3,
    width: 8,
    height: 8,
    rows: [
      '#####o##',
      '#ooooo##',
      '##oooooo',
      'ooooooo#',
      'oooooooo',
      'o#oooo#o',
      'oooooo##',
      '#####o##',
    ],
    pieces: [
      { id: 'p1', shape: 'f5' },
      { id: 'p2', shape: 'p5' },
      { id: 'p3', shape: 't5' },
      { id: 'p4', shape: 'u5' },
      { id: 'p5', shape: 'v5' },
      { id: 'p6', shape: 'w5' },
      { id: 'p7', shape: 'x5' },
      { id: 'p8', shape: 'y5' },
    ],
    reference: {
      p1: p(1, 4, 2),
      p2: p(3, 1),
      p3: p(3, 5, 1),
      p4: p(1, 1, 3),
      p5: p(5, 0),
      p6: p(5, 3, 2),
      p7: p(3, 3),
      p8: p(0, 3, 1),
    },
  },
];

export const LEVEL_BY_ID: ReadonlyMap<string, LevelDefinition> = new Map(
  LEVELS.map((level) => [level.id, level]),
);
