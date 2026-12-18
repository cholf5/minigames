/**
 * 光路折射（laser-mirror）原创关卡表。
 *
 * 坐标：x 向右、y 向下，左上角为 (0, 0)。每关由以下固定元素组成：
 * - walls：墙壁，光束撞到即停在墙面（不进入该格）；
 * - emitters：激光发射器，带初始方向；光束从发射器格中心出发沿方向前进；
 * - mirrors：镜子，`orientation` 为初始朝向（'/' 或 '\'）。`rotatable: true` 的镜子可点击旋转，
 *   在 '/' 与 '\' 两种状态间切换；`rotatable: false` 的固定镜不可旋转；
 * - targets：光晶（靶点），光束经过其格子即点亮，并继续直行；
 * - hazards：暗晶（吸收格），光束进入即被吸收，且本关判定失败。
 *
 * 光束每进入一个格子就继续直行或按反射定律转向，直到撞墙、离开网格、被暗晶吸收或检测到循环状态。
 * 发射器格可被光束穿过；若光束回到发射器格且方向与初始状态相同，会因循环检测而终止。
 *
 * `solution` 是每关的参考解：为所有可旋转镜给出通关朝向（固定镜不在其中）。
 * `par` 是参考解需要旋转的镜子数（初始朝向与参考解不同的可旋转镜数量），用于展示与最佳步数对比。
 * engine.test.ts 会验证每关参考解可点亮全部光晶且不触碰暗晶、初始状态不过关，并且全部 12 关都有唯一解。
 */

export type Direction = 'up' | 'right' | 'down' | 'left';
export type MirrorOrientation = '/' | '\\';

export interface CellPos {
  readonly x: number;
  readonly y: number;
}

export interface EmitterDef extends CellPos {
  readonly id: string;
  readonly dir: Direction;
}

export interface MirrorDef extends CellPos {
  readonly id: string;
  readonly rotatable: boolean;
  /** 初始朝向；固定镜的朝向固定不变。 */
  readonly orientation: MirrorOrientation;
}

export interface TargetDef extends CellPos {
  readonly id: string;
}

export interface HazardDef extends CellPos {
  readonly id: string;
}

export interface LevelDefinition {
  readonly id: string;
  readonly name: string;
  readonly cols: number;
  readonly rows: number;
  /** 参考解需要旋转的镜子数。 */
  readonly par: number;
  readonly walls: readonly CellPos[];
  readonly emitters: readonly EmitterDef[];
  readonly mirrors: readonly MirrorDef[];
  readonly targets: readonly TargetDef[];
  readonly hazards: readonly HazardDef[];
  /** 参考解：每个可旋转镜的过关朝向。 */
  readonly solution: Readonly<Record<string, MirrorOrientation>>;
}

/** 12 个原创关卡，由易到难：1–4 入门、5–8 进阶、9–12 挑战。 */
export const LEVELS: readonly LevelDefinition[] = [
  {
    id: 'level-01',
    name: '初光',
    cols: 5,
    rows: 5,
    par: 1,
    walls: [],
    emitters: [{ id: 'e1', x: 0, y: 2, dir: 'right' }],
    mirrors: [{ id: 'm1', x: 2, y: 2, rotatable: true, orientation: '/' }],
    targets: [{ id: 't1', x: 2, y: 4 }],
    hazards: [],
    solution: { m1: '\\' },
  },
  {
    id: 'level-02',
    name: '折返',
    cols: 6,
    rows: 6,
    par: 2,
    walls: [],
    emitters: [{ id: 'e1', x: 0, y: 1, dir: 'right' }],
    mirrors: [
      { id: 'm1', x: 3, y: 1, rotatable: true, orientation: '/' },
      { id: 'm2', x: 3, y: 4, rotatable: true, orientation: '\\' },
    ],
    targets: [{ id: 't1', x: 1, y: 4 }],
    hazards: [],
    solution: { m1: '\\', m2: '/' },
  },
  {
    id: 'level-03',
    name: '双晶',
    cols: 6,
    rows: 6,
    par: 2,
    walls: [],
    emitters: [{ id: 'e1', x: 0, y: 0, dir: 'right' }],
    mirrors: [
      { id: 'm1', x: 4, y: 0, rotatable: true, orientation: '/' },
      { id: 'm2', x: 4, y: 3, rotatable: true, orientation: '\\' },
    ],
    targets: [
      { id: 't1', x: 2, y: 0 },
      { id: 't2', x: 2, y: 3 },
    ],
    hazards: [],
    solution: { m1: '\\', m2: '/' },
  },
  {
    id: 'level-04',
    name: '回廊',
    cols: 7,
    rows: 7,
    par: 3,
    walls: [],
    emitters: [{ id: 'e1', x: 0, y: 3, dir: 'right' }],
    mirrors: [
      { id: 'm1', x: 4, y: 3, rotatable: true, orientation: '/' },
      { id: 'm2', x: 1, y: 6, rotatable: true, orientation: '/' },
      { id: 'm3', x: 4, y: 6, rotatable: true, orientation: '\\' },
    ],
    targets: [
      { id: 't1', x: 2, y: 3 },
      { id: 't2', x: 1, y: 5 },
    ],
    hazards: [],
    solution: { m1: '\\', m2: '\\', m3: '/' },
  },
  {
    id: 'level-05',
    name: '棱镜门',
    cols: 7,
    rows: 7,
    par: 3,
    walls: [],
    emitters: [{ id: 'e1', x: 0, y: 4, dir: 'right' }],
    mirrors: [
      { id: 'm1', x: 2, y: 1, rotatable: true, orientation: '\\' },
      { id: 'm2', x: 5, y: 4, rotatable: true, orientation: '/' },
      { id: 'f1', x: 2, y: 6, rotatable: false, orientation: '\\' },
      { id: 'm3', x: 5, y: 6, rotatable: true, orientation: '\\' },
    ],
    targets: [
      { id: 't1', x: 4, y: 1 },
      { id: 't2', x: 2, y: 3 },
      { id: 't3', x: 3, y: 4 },
    ],
    hazards: [],
    solution: { m1: '/', m2: '\\', m3: '/' },
  },
  {
    id: 'level-06',
    name: '暗晶',
    cols: 7,
    rows: 7,
    par: 2,
    walls: [],
    emitters: [{ id: 'e1', x: 0, y: 1, dir: 'right' }],
    mirrors: [
      { id: 'm1', x: 4, y: 1, rotatable: true, orientation: '/' },
      { id: 'f1', x: 1, y: 4, rotatable: false, orientation: '\\' },
      { id: 'm2', x: 4, y: 4, rotatable: true, orientation: '\\' },
    ],
    targets: [
      { id: 't1', x: 2, y: 1 },
      { id: 't2', x: 2, y: 4 },
    ],
    hazards: [{ id: 'h1', x: 4, y: 0 }],
    solution: { m1: '\\', m2: '/' },
  },
  {
    id: 'level-07',
    name: '十字路口',
    cols: 8,
    rows: 8,
    par: 4,
    walls: [],
    emitters: [{ id: 'e1', x: 0, y: 0, dir: 'right' }],
    mirrors: [
      { id: 'm1', x: 6, y: 0, rotatable: true, orientation: '/' },
      { id: 'm2', x: 1, y: 2, rotatable: true, orientation: '\\' },
      { id: 'm3', x: 1, y: 4, rotatable: true, orientation: '/' },
      { id: 'm4', x: 6, y: 4, rotatable: true, orientation: '\\' },
    ],
    targets: [
      { id: 't1', x: 2, y: 0 },
      { id: 't2', x: 4, y: 2 },
      { id: 't3', x: 3, y: 4 },
    ],
    hazards: [],
    solution: { m1: '\\', m2: '/', m3: '\\', m4: '/' },
  },
  {
    id: 'level-08',
    name: '双面镜',
    cols: 8,
    rows: 8,
    par: 4,
    walls: [],
    emitters: [{ id: 'e1', x: 0, y: 0, dir: 'right' }],
    mirrors: [
      { id: 'm1', x: 5, y: 0, rotatable: true, orientation: '\\' },
      { id: 'm2', x: 1, y: 2, rotatable: true, orientation: '\\' },
      { id: 'm3', x: 5, y: 2, rotatable: true, orientation: '\\' },
      { id: 'm4', x: 1, y: 5, rotatable: true, orientation: '/' },
      { id: 'm5', x: 6, y: 5, rotatable: true, orientation: '\\' },
    ],
    targets: [
      { id: 't1', x: 3, y: 0 },
      { id: 't2', x: 6, y: 3 },
      { id: 't3', x: 4, y: 5 },
    ],
    hazards: [
      { id: 'h1', x: 0, y: 5 },
      { id: 'h2', x: 6, y: 6 },
    ],
    solution: { m1: '\\', m2: '/', m3: '/', m4: '\\', m5: '/' },
  },
  {
    id: 'level-09',
    name: '三晶连环',
    cols: 9,
    rows: 8,
    par: 5,
    walls: [
      { x: 0, y: 0 },
      { x: 0, y: 3 },
      { x: 1, y: 4 },
      { x: 5, y: 4 },
    ],
    emitters: [{ id: 'e1', x: 4, y: 7, dir: 'up' }],
    mirrors: [
      { id: 'm1', x: 2, y: 1, rotatable: true, orientation: '\\' },
      { id: 'm2', x: 8, y: 1, rotatable: true, orientation: '/' },
      { id: 'f1', x: 4, y: 2, rotatable: false, orientation: '/' },
      { id: 'm3', x: 7, y: 2, rotatable: true, orientation: '/' },
      { id: 'm4', x: 2, y: 6, rotatable: true, orientation: '/' },
      { id: 'm5', x: 7, y: 6, rotatable: true, orientation: '\\' },
    ],
    targets: [
      { id: 't1', x: 7, y: 4 },
      { id: 't2', x: 8, y: 4 },
      { id: 't3', x: 4, y: 5 },
    ],
    hazards: [
      { id: 'h1', x: 0, y: 1 },
      { id: 'h2', x: 2, y: 7 },
    ],
    solution: { m1: '/', m2: '\\', m3: '\\', m4: '\\', m5: '/' },
  },
  {
    id: 'level-10',
    name: '双生光束',
    cols: 8,
    rows: 8,
    par: 4,
    walls: [],
    emitters: [
      { id: 'e1', x: 0, y: 0, dir: 'right' },
      { id: 'e2', x: 7, y: 7, dir: 'left' },
    ],
    mirrors: [
      { id: 'm1', x: 5, y: 0, rotatable: true, orientation: '/' },
      { id: 'f1', x: 2, y: 1, rotatable: false, orientation: '\\' },
      { id: 'm2', x: 1, y: 5, rotatable: true, orientation: '/' },
      { id: 'm3', x: 5, y: 5, rotatable: true, orientation: '\\' },
      { id: 'm4', x: 2, y: 7, rotatable: true, orientation: '/' },
    ],
    targets: [
      { id: 't1', x: 2, y: 0 },
      { id: 't2', x: 5, y: 2 },
      { id: 't3', x: 2, y: 4 },
    ],
    hazards: [
      { id: 'h1', x: 6, y: 5 },
      { id: 'h2', x: 1, y: 6 },
    ],
    solution: { m1: '\\', m2: '\\', m3: '/', m4: '\\' },
  },
  {
    id: 'level-11',
    name: '迷宫折射',
    cols: 9,
    rows: 9,
    par: 5,
    walls: [
      { x: 0, y: 0 },
      { x: 1, y: 0 },
      { x: 2, y: 0 },
      { x: 3, y: 0 },
      { x: 4, y: 0 },
      { x: 6, y: 0 },
      { x: 7, y: 0 },
      { x: 8, y: 0 },
      { x: 0, y: 2 },
      { x: 2, y: 2 },
      { x: 3, y: 2 },
      { x: 4, y: 2 },
      { x: 7, y: 2 },
      { x: 8, y: 2 },
      { x: 0, y: 3 },
      { x: 2, y: 3 },
      { x: 3, y: 3 },
      { x: 4, y: 3 },
      { x: 7, y: 3 },
      { x: 8, y: 3 },
      { x: 0, y: 4 },
      { x: 8, y: 4 },
      { x: 0, y: 5 },
      { x: 2, y: 5 },
      { x: 3, y: 5 },
      { x: 4, y: 5 },
      { x: 5, y: 5 },
      { x: 7, y: 5 },
      { x: 8, y: 5 },
      { x: 7, y: 6 },
      { x: 8, y: 6 },
      { x: 0, y: 7 },
      { x: 1, y: 7 },
      { x: 2, y: 7 },
      { x: 3, y: 7 },
      { x: 4, y: 7 },
      { x: 5, y: 7 },
      { x: 7, y: 7 },
      { x: 8, y: 7 },
      { x: 0, y: 8 },
      { x: 1, y: 8 },
      { x: 2, y: 8 },
      { x: 3, y: 8 },
      { x: 4, y: 8 },
      { x: 5, y: 8 },
      { x: 6, y: 8 },
      { x: 7, y: 8 },
      { x: 8, y: 8 },
    ],
    emitters: [{ id: 'e1', x: 0, y: 1, dir: 'right' }],
    mirrors: [
      { id: 'm1', x: 5, y: 1, rotatable: true, orientation: '/' },
      { id: 'f1', x: 6, y: 1, rotatable: false, orientation: '/' },
      { id: 'm2', x: 1, y: 4, rotatable: true, orientation: '\\' },
      { id: 'm3', x: 5, y: 4, rotatable: true, orientation: '\\' },
      { id: 'm4', x: 1, y: 6, rotatable: true, orientation: '/' },
      { id: 'm5', x: 6, y: 6, rotatable: true, orientation: '\\' },
    ],
    targets: [
      { id: 't1', x: 2, y: 1 },
      { id: 't2', x: 6, y: 3 },
      { id: 't3', x: 3, y: 4 },
    ],
    hazards: [
      { id: 'h1', x: 7, y: 4 },
      { id: 'h2', x: 0, y: 6 },
      { id: 'h3', x: 6, y: 7 },
    ],
    solution: { m1: '\\', m2: '/', m3: '/', m4: '\\', m5: '/' },
  },
  {
    id: 'level-12',
    name: '星核',
    cols: 9,
    rows: 9,
    par: 5,
    walls: [
      { x: 0, y: 1 },
      { x: 2, y: 1 },
      { x: 3, y: 1 },
      { x: 4, y: 1 },
      { x: 5, y: 1 },
      { x: 7, y: 1 },
      { x: 8, y: 1 },
      { x: 0, y: 2 },
      { x: 2, y: 2 },
      { x: 3, y: 2 },
      { x: 4, y: 2 },
      { x: 5, y: 2 },
      { x: 7, y: 2 },
      { x: 8, y: 2 },
      { x: 0, y: 3 },
      { x: 0, y: 4 },
      { x: 2, y: 4 },
      { x: 3, y: 4 },
      { x: 4, y: 4 },
      { x: 5, y: 4 },
      { x: 7, y: 4 },
      { x: 0, y: 5 },
      { x: 2, y: 5 },
      { x: 3, y: 5 },
      { x: 4, y: 5 },
      { x: 5, y: 5 },
      { x: 7, y: 5 },
      { x: 7, y: 6 },
      { x: 0, y: 7 },
      { x: 1, y: 7 },
      { x: 2, y: 7 },
      { x: 3, y: 7 },
      { x: 4, y: 7 },
      { x: 5, y: 7 },
      { x: 7, y: 7 },
      { x: 0, y: 8 },
      { x: 1, y: 8 },
      { x: 2, y: 8 },
      { x: 3, y: 8 },
      { x: 4, y: 8 },
      { x: 5, y: 8 },
      { x: 6, y: 8 },
      { x: 7, y: 8 },
    ],
    emitters: [{ id: 'e1', x: 0, y: 0, dir: 'right' }],
    mirrors: [
      { id: 'm1', x: 6, y: 0, rotatable: true, orientation: '/' },
      { id: 'm2', x: 1, y: 3, rotatable: true, orientation: '\\' },
      { id: 'm3', x: 6, y: 3, rotatable: true, orientation: '\\' },
      { id: 'f1', x: 8, y: 3, rotatable: false, orientation: '\\' },
      { id: 'm4', x: 1, y: 6, rotatable: true, orientation: '/' },
      { id: 'm5', x: 6, y: 6, rotatable: true, orientation: '\\' },
    ],
    targets: [
      { id: 't1', x: 2, y: 0 },
      { id: 't2', x: 4, y: 3 },
      { id: 't3', x: 8, y: 6 },
    ],
    hazards: [
      { id: 'h1', x: 1, y: 1 },
      { id: 'h2', x: 0, y: 6 },
      { id: 'h3', x: 6, y: 7 },
    ],
    solution: { m1: '\\', m2: '/', m3: '/', m4: '\\', m5: '/' },
  },
];

export const LEVEL_COUNT: number = LEVELS.length;
export const FIRST_LEVEL_ID: string = LEVELS[0].id;

export const LEVEL_BY_ID: ReadonlyMap<string, LevelDefinition> = new Map(
  LEVELS.map((level) => [level.id, level]),
);
