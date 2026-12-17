/**
 * 方块拼图（block-fit）的原创多连方块形状目录。
 *
 * 每个形状用一组整数格坐标描述（x 向右、y 向下），并归一化到左上角为 (0, 0)。
 * 本文件是纯数据：不读取 DOM、不读写存储、不播放音效。
 * 所有旋转 / 翻转都由 engine.ts 的纯函数推导。
 */

export type ShapeKey =
  | 'mono'
  | 'domino'
  | 'i3'
  | 'l3'
  | 'i4'
  | 'o4'
  | 't4'
  | 'l4'
  | 's4'
  | 'i5'
  | 'l5'
  | 'p5'
  | 'n5'
  | 't5'
  | 'u5'
  | 'v5'
  | 'w5'
  | 'z5'
  | 'f5'
  | 'x5'
  | 'y5';

export interface ShapeDefinition {
  key: ShapeKey;
  /** 中文形状名（用于方块卡片、提示与读屏）。 */
  name: string;
  /** 基础朝向的格坐标（已归一化，左上角为 (0, 0)）。 */
  cells: readonly (readonly [number, number])[];
  /** 面积（格数）。 */
  area: number;
}

export const SHAPE_KEYS: readonly ShapeKey[] = [
  'mono',
  'domino',
  'i3',
  'l3',
  'i4',
  'o4',
  't4',
  'l4',
  's4',
  'i5',
  'l5',
  'p5',
  'n5',
  't5',
  'u5',
  'v5',
  'w5',
  'z5',
  'f5',
  'x5',
  'y5',
];

/** 全部 21 种方块：单格、多米诺、两种三连块、五种四连块与全部十二种五连块。 */
export const SHAPES: Readonly<Record<ShapeKey, ShapeDefinition>> = {
  mono: { key: 'mono', name: '单格', area: 1, cells: [[0, 0]] },
  domino: {
    key: 'domino',
    name: '多米诺',
    area: 2,
    cells: [
      [0, 0],
      [1, 0],
    ],
  },
  i3: {
    key: 'i3',
    name: '三连条',
    area: 3,
    cells: [
      [0, 0],
      [1, 0],
      [2, 0],
    ],
  },
  l3: {
    key: 'l3',
    name: '小拐角',
    area: 3,
    cells: [
      [0, 0],
      [1, 0],
      [0, 1],
    ],
  },
  i4: {
    key: 'i4',
    name: '长条',
    area: 4,
    cells: [
      [0, 0],
      [1, 0],
      [2, 0],
      [3, 0],
    ],
  },
  o4: {
    key: 'o4',
    name: '方块',
    area: 4,
    cells: [
      [0, 0],
      [1, 0],
      [0, 1],
      [1, 1],
    ],
  },
  t4: {
    key: 't4',
    name: 'T 形',
    area: 4,
    cells: [
      [0, 0],
      [1, 0],
      [2, 0],
      [1, 1],
    ],
  },
  l4: {
    key: 'l4',
    name: '长拐',
    area: 4,
    cells: [
      [0, 0],
      [0, 1],
      [0, 2],
      [1, 2],
    ],
  },
  s4: {
    key: 's4',
    name: '闪电',
    area: 4,
    cells: [
      [1, 0],
      [2, 0],
      [0, 1],
      [1, 1],
    ],
  },
  i5: {
    key: 'i5',
    name: '长棍',
    area: 5,
    cells: [
      [0, 0],
      [1, 0],
      [2, 0],
      [3, 0],
      [4, 0],
    ],
  },
  l5: {
    key: 'l5',
    name: '长 L',
    area: 5,
    cells: [
      [0, 0],
      [0, 1],
      [0, 2],
      [0, 3],
      [1, 3],
    ],
  },
  p5: {
    key: 'p5',
    name: 'P 形',
    area: 5,
    cells: [
      [0, 0],
      [1, 0],
      [0, 1],
      [1, 1],
      [0, 2],
    ],
  },
  n5: {
    key: 'n5',
    name: '折尺',
    area: 5,
    cells: [
      [0, 0],
      [1, 0],
      [1, 1],
      [2, 1],
      [3, 1],
    ],
  },
  t5: {
    key: 't5',
    name: '大 T',
    area: 5,
    cells: [
      [0, 0],
      [1, 0],
      [2, 0],
      [1, 1],
      [1, 2],
    ],
  },
  u5: {
    key: 'u5',
    name: '凹槽',
    area: 5,
    cells: [
      [0, 0],
      [2, 0],
      [0, 1],
      [1, 1],
      [2, 1],
    ],
  },
  v5: {
    key: 'v5',
    name: '大 V',
    area: 5,
    cells: [
      [0, 0],
      [0, 1],
      [0, 2],
      [1, 2],
      [2, 2],
    ],
  },
  w5: {
    key: 'w5',
    name: '阶梯',
    area: 5,
    cells: [
      [0, 0],
      [0, 1],
      [1, 1],
      [1, 2],
      [2, 2],
    ],
  },
  z5: {
    key: 'z5',
    name: '之字',
    area: 5,
    cells: [
      [0, 0],
      [1, 0],
      [1, 1],
      [1, 2],
      [2, 2],
    ],
  },
  f5: {
    key: 'f5',
    name: 'F 形',
    area: 5,
    cells: [
      [1, 0],
      [2, 0],
      [0, 1],
      [1, 1],
      [1, 2],
    ],
  },
  x5: {
    key: 'x5',
    name: '十字',
    area: 5,
    cells: [
      [1, 0],
      [0, 1],
      [1, 1],
      [2, 1],
      [1, 2],
    ],
  },
  y5: {
    key: 'y5',
    name: '枝丫',
    area: 5,
    cells: [
      [1, 0],
      [0, 1],
      [1, 1],
      [2, 1],
      [3, 1],
    ],
  },
};

/** 把外部输入收窄为合法的 ShapeKey。 */
export function isShapeKey(value: unknown): value is ShapeKey {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(SHAPES, value);
}
