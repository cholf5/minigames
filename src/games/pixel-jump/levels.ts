/**
 * 像素跳跳（pixel-jump）原创关卡数据。
 *
 * 所有坐标都以「格」为单位，默认每格 32 像素、关卡高 18 格。关卡用对象描述而非大段
 * ASCII，便于并行维护与校验：
 *
 * - `solids`：实心砖块/地面矩形 `[x, y, w, h]`。
 * - `spikes`：尖刺矩形 `[x, y, w, h]`，每一格都会生成一个伤害判定。
 * - `coins`：金币所在的格子 `[x, y]`。
 * - `enemies`：巡逻小兵的落脚点（y 为脚下所在的地面格）。
 * - `checkpoints`：存档点所在的格子（y 为脚下地面格）。
 * - `spawn`：出生点，玩家双脚站在 `y * 32` 处，`x` 为脚下地面格。
 * - `goal`：终点旗帜所在的空中格（下一格应为实心地面）。
 *
 * 关卡从易到难，逐步引入跳跃平台、冲刺缺口、尖刺、巡逻兵与高处攀爬。
 */

export type TileTuple = readonly [number, number, number, number];
export type PointTuple = readonly [number, number];

export interface EnemySpec {
  x: number;
  y: number;
  dir?: 1 | -1;
  speed?: number;
}

export interface LevelDefinition {
  id: string;
  name: string;
  /** Width in tiles (24..128). */
  width: number;
  /** Height in tiles; defaults to 18. */
  height?: number;
  spawn: { x: number; y: number };
  goal: { x: number; y: number };
  solids: readonly TileTuple[];
  spikes?: readonly TileTuple[];
  coins?: readonly PointTuple[];
  enemies?: readonly EnemySpec[];
  checkpoints?: readonly PointTuple[];
  /** Index into the renderer palette list (0..6). */
  theme?: number;
}

export const LEVEL_HEIGHT_TILES = 18;

export const LEVELS: readonly LevelDefinition[] = [
  {
    id: 'level-1',
    name: '初春小径',
    width: 50,
    spawn: { x: 3, y: 16 },
    goal: { x: 46, y: 15 },
    theme: 0,
    solids: [
      [0, 16, 50, 2],
      [10, 14, 3, 1],
      [19, 13, 3, 1],
      [25, 14, 2, 1],
      [33, 13, 3, 1],
    ],
    spikes: [
      [16, 15, 2, 1],
      [30, 15, 2, 1],
    ],
    coins: [
      [6, 15],
      [7, 15],
      [10, 13],
      [11, 13],
      [12, 13],
      [16, 14],
      [17, 14],
      [19, 12],
      [20, 12],
      [21, 12],
      [25, 13],
      [26, 13],
      [30, 14],
      [31, 14],
      [33, 12],
      [34, 12],
      [35, 12],
      [41, 15],
      [42, 15],
    ],
    enemies: [],
    checkpoints: [],
  },
  {
    id: 'level-2',
    name: '跳台初试',
    width: 58,
    spawn: { x: 2, y: 16 },
    goal: { x: 54, y: 15 },
    theme: 1,
    solids: [
      [0, 16, 12, 2],
      [15, 16, 11, 2],
      [29, 16, 9, 2],
      [41, 16, 17, 2],
      [8, 13, 3, 1],
      [15, 12, 3, 1],
      [26, 14, 2, 1],
      [35, 12, 2, 1],
      [46, 13, 3, 1],
    ],
    spikes: [
      [21, 15, 2, 1],
      [33, 15, 1, 1],
    ],
    coins: [
      [8, 12],
      [9, 12],
      [10, 12],
      [13, 14],
      [14, 14],
      [15, 11],
      [16, 11],
      [17, 11],
      [26, 13],
      [27, 13],
      [31, 14],
      [32, 14],
      [35, 11],
      [36, 11],
      [38, 14],
      [39, 14],
      [40, 14],
      [46, 12],
      [47, 12],
      [48, 12],
      [52, 15],
      [53, 15],
    ],
    enemies: [
      { x: 24, y: 16, dir: -1, speed: 44 },
      { x: 50, y: 16, dir: 1, speed: 44 },
    ],
    checkpoints: [[30, 16]],
  },
  {
    id: 'level-3',
    name: '尖刺回廊',
    width: 66,
    spawn: { x: 2, y: 16 },
    goal: { x: 63, y: 15 },
    theme: 2,
    solids: [
      [0, 16, 66, 2],
      [18, 14, 8, 1],
      [12, 13, 3, 1],
      [34, 12, 4, 1],
      [36, 14, 4, 1],
      [49, 13, 3, 1],
      [54, 14, 3, 1],
    ],
    spikes: [
      [8, 15, 3, 1],
      [22, 13, 2, 1],
      [30, 15, 2, 1],
      [44, 15, 3, 1],
      [60, 15, 2, 1],
    ],
    coins: [
      [12, 12],
      [13, 12],
      [14, 12],
      [16, 15],
      [17, 15],
      [19, 13],
      [20, 13],
      [25, 13],
      [26, 13],
      [30, 14],
      [31, 14],
      [34, 11],
      [35, 11],
      [36, 11],
      [37, 11],
      [44, 14],
      [45, 14],
      [46, 14],
      [49, 12],
      [50, 12],
      [51, 12],
      [55, 15],
      [56, 15],
      [60, 14],
      [61, 14],
    ],
    enemies: [
      { x: 14, y: 16, dir: -1, speed: 46 },
      { x: 38, y: 16, dir: 1, speed: 46 },
      { x: 54, y: 16, dir: -1, speed: 46 },
    ],
    checkpoints: [
      [28, 16],
      [52, 16],
    ],
  },
  {
    id: 'level-4',
    name: '巡逻小兵',
    width: 74,
    spawn: { x: 2, y: 16 },
    goal: { x: 71, y: 15 },
    theme: 3,
    solids: [
      [0, 16, 16, 2],
      [18, 16, 10, 2],
      [31, 16, 12, 2],
      [45, 16, 13, 2],
      [61, 16, 13, 2],
      [5, 13, 3, 1],
      [20, 12, 3, 1],
      [32, 13, 3, 1],
      [47, 12, 3, 1],
      [62, 13, 3, 1],
    ],
    spikes: [
      [11, 15, 2, 1],
      [24, 15, 2, 1],
      [38, 15, 2, 1],
      [53, 15, 2, 1],
      [68, 15, 2, 1],
    ],
    coins: [
      [5, 12],
      [6, 12],
      [7, 12],
      [14, 14],
      [15, 14],
      [20, 11],
      [21, 11],
      [22, 11],
      [24, 14],
      [25, 14],
      [29, 14],
      [30, 14],
      [32, 12],
      [33, 12],
      [34, 12],
      [43, 14],
      [44, 14],
      [47, 11],
      [48, 11],
      [49, 11],
      [58, 14],
      [59, 14],
      [60, 14],
      [62, 12],
      [63, 12],
      [64, 12],
      [68, 14],
      [69, 14],
    ],
    enemies: [
      { x: 9, y: 16, dir: -1, speed: 48 },
      { x: 21, y: 16, dir: 1, speed: 48 },
      { x: 34, y: 16, dir: -1, speed: 48 },
      { x: 48, y: 16, dir: 1, speed: 48 },
      { x: 65, y: 16, dir: -1, speed: 48 },
    ],
    checkpoints: [
      [33, 16],
      [62, 16],
    ],
  },
  {
    id: 'level-5',
    name: '云上高塔',
    width: 64,
    spawn: { x: 2, y: 16 },
    goal: { x: 60, y: 15 },
    theme: 4,
    solids: [
      [0, 16, 10, 2],
      [11, 14, 3, 1],
      [15, 12, 3, 1],
      [19, 10, 3, 1],
      [23, 8, 3, 1],
      [27, 8, 8, 1],
      [36, 10, 3, 1],
      [40, 12, 3, 1],
      [44, 14, 3, 1],
      [47, 16, 17, 2],
    ],
    spikes: [
      [32, 7, 2, 1],
      [51, 15, 2, 1],
    ],
    coins: [
      [5, 15],
      [6, 15],
      [11, 13],
      [12, 13],
      [15, 11],
      [16, 11],
      [19, 9],
      [20, 9],
      [23, 7],
      [24, 7],
      [27, 7],
      [28, 7],
      [30, 7],
      [35, 7],
      [36, 9],
      [37, 9],
      [40, 11],
      [41, 11],
      [44, 13],
      [45, 13],
      [48, 15],
      [49, 15],
      [54, 14],
      [55, 14],
    ],
    enemies: [
      { x: 29, y: 8, dir: 1, speed: 44 },
      { x: 50, y: 16, dir: -1, speed: 46 },
      { x: 58, y: 16, dir: 1, speed: 46 },
    ],
    checkpoints: [[30, 8]],
  },
  {
    id: 'level-6',
    name: '断桥',
    width: 84,
    spawn: { x: 2, y: 16 },
    goal: { x: 80, y: 15 },
    theme: 5,
    solids: [
      [0, 16, 14, 2],
      [17, 16, 10, 2],
      [31, 16, 12, 2],
      [46, 16, 16, 2],
      [65, 16, 19, 2],
      [8, 13, 3, 1],
      [15, 12, 3, 1],
      [28, 14, 2, 1],
      [33, 13, 3, 1],
      [46, 12, 4, 1],
      [58, 14, 2, 1],
      [67, 13, 3, 1],
      [76, 12, 3, 1],
    ],
    spikes: [
      [21, 15, 3, 1],
      [39, 15, 2, 1],
      [53, 15, 3, 1],
      [74, 15, 2, 1],
    ],
    coins: [
      [8, 12],
      [9, 12],
      [10, 12],
      [12, 14],
      [13, 14],
      [15, 11],
      [16, 11],
      [17, 11],
      [28, 13],
      [29, 13],
      [33, 12],
      [34, 12],
      [35, 12],
      [44, 14],
      [46, 11],
      [47, 11],
      [48, 11],
      [49, 11],
      [59, 13],
      [60, 13],
      [63, 14],
      [67, 12],
      [68, 12],
      [69, 12],
      [76, 11],
      [77, 11],
      [78, 11],
    ],
    enemies: [
      { x: 10, y: 16, dir: -1, speed: 50 },
      { x: 33, y: 16, dir: 1, speed: 50 },
      { x: 48, y: 16, dir: -1, speed: 50 },
      { x: 69, y: 16, dir: 1, speed: 50 },
      { x: 78, y: 16, dir: -1, speed: 50 },
    ],
    checkpoints: [
      [32, 16],
      [66, 16],
    ],
  },
  {
    id: 'level-7',
    name: '终点之门',
    width: 96,
    spawn: { x: 2, y: 16 },
    goal: { x: 93, y: 15 },
    theme: 6,
    solids: [
      [0, 16, 16, 2],
      [19, 16, 9, 2],
      [31, 16, 11, 2],
      [45, 16, 10, 2],
      [58, 16, 8, 2],
      [68, 16, 10, 2],
      [80, 16, 16, 2],
      [10, 13, 3, 1],
      [18, 12, 3, 1],
      [31, 13, 4, 1],
      [44, 12, 3, 1],
      [55, 13, 3, 1],
      [68, 12, 3, 1],
      [80, 13, 3, 1],
      [91, 14, 2, 1],
    ],
    spikes: [
      [5, 15, 2, 1],
      [24, 15, 2, 1],
      [38, 15, 2, 1],
      [50, 15, 2, 1],
      [61, 15, 2, 1],
      [74, 15, 2, 1],
      [86, 15, 2, 1],
    ],
    coins: [
      [10, 12],
      [11, 12],
      [12, 12],
      [16, 14],
      [17, 14],
      [18, 11],
      [19, 11],
      [20, 11],
      [28, 14],
      [29, 14],
      [31, 12],
      [32, 12],
      [33, 12],
      [34, 12],
      [42, 14],
      [43, 14],
      [44, 11],
      [45, 11],
      [46, 11],
      [55, 14],
      [56, 14],
      [55, 12],
      [56, 12],
      [57, 12],
      [66, 14],
      [67, 14],
      [68, 11],
      [69, 11],
      [70, 11],
      [78, 14],
      [79, 14],
      [80, 12],
      [81, 12],
      [82, 12],
      [91, 13],
      [92, 13],
    ],
    enemies: [
      { x: 13, y: 16, dir: -1, speed: 52 },
      { x: 21, y: 16, dir: 1, speed: 52 },
      { x: 34, y: 16, dir: -1, speed: 52 },
      { x: 47, y: 16, dir: 1, speed: 52 },
      { x: 63, y: 16, dir: -1, speed: 52 },
      { x: 70, y: 16, dir: 1, speed: 52 },
      { x: 88, y: 16, dir: -1, speed: 52 },
    ],
    checkpoints: [
      [32, 16],
      [59, 16],
      [81, 16],
    ],
  },
];

export function getLevel(index: number): LevelDefinition | undefined {
  if (!Number.isInteger(index) || index < 0 || index >= LEVELS.length) return undefined;
  return LEVELS[index];
}

export const LEVEL_COUNT = LEVELS.length;

interface SolidLookup {
  solidAt: (col: number, row: number) => boolean;
  width: number;
  height: number;
}

function buildSolidLookup(def: LevelDefinition): SolidLookup {
  const width = Math.max(1, Math.floor(def.width));
  const height = Math.max(1, Math.floor(def.height ?? LEVEL_HEIGHT_TILES));
  const cells = new Uint8Array(width * height);
  for (const [x, y, w, h] of def.solids) {
    for (let row = y; row < y + h; row += 1) {
      if (row < 0 || row >= height) continue;
      for (let col = x; col < x + w; col += 1) {
        if (col < 0 || col >= width) continue;
        cells[row * width + col] = 1;
      }
    }
  }
  return {
    width,
    height,
    solidAt: (col, row) => {
      if (col < 0 || col >= width || row < 0 || row >= height) return false;
      return cells[row * width + col] === 1;
    },
  };
}

const LEVEL_ID_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/**
 * Static sanity checks for a level definition. Returns human-readable problems; an empty
 * array means the level is structurally valid (it does not prove that it is beatable).
 */
export function validateLevelDefinition(def: LevelDefinition): string[] {
  const errors: string[] = [];
  const width = Math.floor(def.width);
  const height = Math.floor(def.height ?? LEVEL_HEIGHT_TILES);

  if (!LEVEL_ID_PATTERN.test(def.id)) errors.push(`关卡 id 不合法：${def.id}`);
  if (!def.name || def.name.trim().length === 0) errors.push(`关卡 ${def.id} 缺少名称`);
  if (!Number.isInteger(width) || width < 16 || width > 128) {
    errors.push(`关卡 ${def.id} 宽度必须是 16..128 的整数`);
  }
  if (!Number.isInteger(height) || height < 10 || height > 32) {
    errors.push(`关卡 ${def.id} 高度必须是 10..32 的整数`);
  }
  if (errors.length > 0) return errors;

  const lookup = buildSolidLookup(def);
  const inBounds = (x: number, y: number): boolean =>
    Number.isInteger(x) && Number.isInteger(y) && x >= 0 && x < width && y >= 0 && y < height;

  if (!inBounds(def.spawn.x, def.spawn.y)) {
    errors.push(`关卡 ${def.id} 出生点越界`);
  } else if (!lookup.solidAt(def.spawn.x, def.spawn.y)) {
    errors.push(`关卡 ${def.id} 出生点脚下没有地面`);
  } else {
    for (let row = def.spawn.y - 1; row >= def.spawn.y - 2; row -= 1) {
      if (lookup.solidAt(def.spawn.x, row)) {
        errors.push(`关卡 ${def.id} 出生点身体位置被砖块占用`);
        break;
      }
    }
  }

  if (!inBounds(def.goal.x, def.goal.y)) {
    errors.push(`关卡 ${def.id} 终点越界`);
  } else {
    if (lookup.solidAt(def.goal.x, def.goal.y)) errors.push(`关卡 ${def.id} 终点格被砖块占用`);
    if (!lookup.solidAt(def.goal.x, def.goal.y + 1)) {
      errors.push(`关卡 ${def.id} 终点脚下没有地面`);
    }
  }

  def.spikes?.forEach(([x, y, w, h], index) => {
    if (!Number.isInteger(x) || !Number.isInteger(y) || w < 1 || h < 1) {
      errors.push(`关卡 ${def.id} 尖刺 #${index} 尺寸不合法`);
      return;
    }
    if (x < 0 || y < 0 || x + w > width || y + h > height) {
      errors.push(`关卡 ${def.id} 尖刺 #${index} 越界`);
    }
  });

  def.coins?.forEach(([x, y], index) => {
    if (!inBounds(x, y)) errors.push(`关卡 ${def.id} 金币 #${index} 越界`);
    else if (lookup.solidAt(x, y)) errors.push(`关卡 ${def.id} 金币 #${index} 埋在砖块里`);
  });

  def.enemies?.forEach((enemy, index) => {
    if (!inBounds(enemy.x, enemy.y)) {
      errors.push(`关卡 ${def.id} 敌人 #${index} 越界`);
      return;
    }
    if (!lookup.solidAt(enemy.x, enemy.y)) {
      errors.push(`关卡 ${def.id} 敌人 #${index} 脚下没有地面`);
    }
    if (enemy.dir !== undefined && enemy.dir !== 1 && enemy.dir !== -1) {
      errors.push(`关卡 ${def.id} 敌人 #${index} 初始方向不合法`);
    }
    if (
      enemy.speed !== undefined &&
      (!Number.isFinite(enemy.speed) || enemy.speed <= 0 || enemy.speed > 200)
    ) {
      errors.push(`关卡 ${def.id} 敌人 #${index} 速度不合法`);
    }
  });

  def.checkpoints?.forEach(([x, y], index) => {
    if (!inBounds(x, y)) {
      errors.push(`关卡 ${def.id} 存档点 #${index} 越界`);
      return;
    }
    if (!lookup.solidAt(x, y)) errors.push(`关卡 ${def.id} 存档点 #${index} 脚下没有地面`);
    if (lookup.solidAt(x, y - 1)) errors.push(`关卡 ${def.id} 存档点 #${index} 被砖块挡住`);
  });

  return errors;
}
