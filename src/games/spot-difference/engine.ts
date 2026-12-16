/**
 * 找不同（spot-difference）纯规则引擎。
 *
 * 包含：原创场景数据（森林小屋 / 海底世界 / 太空站 / 城市夜景 / 农场）、
 * 每关的差异定义（颜色 / 隐藏 / 新增 / 位移 / 缩放）、命中判定与容错半径、
 * 错误点击罚时、提示次数、计时 / 暂停状态，以及每关最佳用时与进度的清洗持久化辅助。
 *
 * 这里不触碰 DOM、Web Audio 或存储 API —— 这些都在 React / Game 层完成。
 */

export const VIEW_WIDTH = 800;
export const VIEW_HEIGHT = 600;

/** 每次点错增加的罚时（毫秒）。 */
export const PENALTY_MS = 2000;

/** 触屏点击命中判定额外放宽的倍数。 */
export const TOUCH_HIT_TOLERANCE = 1.3;

/* ------------------------------------------------------------------ */
/* 场景基元                                                            */
/* ------------------------------------------------------------------ */

interface ShapeBase {
  fill?: string;
  stroke?: string;
  strokeWidth?: number;
  opacity?: number;
  transform?: string;
  linecap?: 'butt' | 'round' | 'square';
  fillRule?: 'nonzero' | 'evenodd';
}

export interface RectShape extends ShapeBase {
  kind: 'rect';
  x: number;
  y: number;
  w: number;
  h: number;
  rx?: number;
}

export interface CircleShape extends ShapeBase {
  kind: 'circle';
  cx: number;
  cy: number;
  r: number;
}

export interface EllipseShape extends ShapeBase {
  kind: 'ellipse';
  cx: number;
  cy: number;
  rx: number;
  ry: number;
}

export interface PolygonShape extends ShapeBase {
  kind: 'polygon';
  points: string;
}

export interface PathShape extends ShapeBase {
  kind: 'path';
  d: string;
}

export interface LineShape extends ShapeBase {
  kind: 'line';
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

export type SceneShape =
  RectShape | CircleShape | EllipseShape | PolygonShape | PathShape | LineShape;

/** 一个可整体着色的场景元素（可以是一组图形）。 */
export interface SceneObject {
  id: string;
  shapes: readonly SceneShape[];
}

/* ------------------------------------------------------------------ */
/* 差异补丁                                                            */
/* ------------------------------------------------------------------ */

export interface RecolorPatch {
  kind: 'recolor';
  /** 按图形下标替换填充色。 */
  fills?: Readonly<Record<number, string>>;
  /** 按图形下标替换描边色。 */
  strokes?: Readonly<Record<number, string>>;
}

export interface HidePatch {
  kind: 'hide';
}

export interface MovePatch {
  kind: 'move';
  dx: number;
  dy: number;
}

export interface ScalePatch {
  kind: 'scale';
  factor: number;
  /** 缩放中心（场景坐标）。 */
  cx: number;
  cy: number;
}

export interface AddPatch {
  kind: 'add';
  shapes: readonly SceneShape[];
}

export type ShapePatch = RecolorPatch | HidePatch | MovePatch | ScalePatch | AddPatch;

/** 一处差异：场景坐标中的命中点、容错半径，以及右图的改动方式。 */
export interface DifferenceDef {
  id: string;
  /** 被修改的场景元素；`add` 类型为空字符串。 */
  targetId: string;
  /** 命中圆心（0–800 × 0–600 场景坐标）。 */
  x: number;
  y: number;
  /** 命中容错半径（场景坐标）。 */
  radius: number;
  patch: ShapePatch;
  /** 中文短标签，仅用于测试与无障碍描述。 */
  label: string;
}

/* ------------------------------------------------------------------ */
/* 关卡                                                                */
/* ------------------------------------------------------------------ */

export const LEVEL_IDS = [
  'forest-cabin',
  'undersea',
  'space-station',
  'city-night',
  'farm',
] as const;

export type LevelId = (typeof LEVEL_IDS)[number];

export interface SpotLevel {
  id: LevelId;
  name: string;
  tagline: string;
  hintLimit: number;
  background: readonly { offset: number; color: string }[];
  objects: readonly SceneObject[];
  differences: readonly DifferenceDef[];
}

/* ------------------------------------------------------------------ */
/* 场景绘制小工具（纯数据）                                            */
/* ------------------------------------------------------------------ */

function rect(x: number, y: number, w: number, h: number, fill: string, rx = 0): RectShape {
  return { kind: 'rect', x, y, w, h, fill, rx };
}

function circle(cx: number, cy: number, r: number, fill: string, opacity?: number): CircleShape {
  return { kind: 'circle', cx, cy, r, fill, ...(opacity === undefined ? {} : { opacity }) };
}

function ellipse(
  cx: number,
  cy: number,
  rx: number,
  ry: number,
  fill: string,
  opacity?: number,
): EllipseShape {
  return {
    kind: 'ellipse',
    cx,
    cy,
    rx,
    ry,
    fill,
    ...(opacity === undefined ? {} : { opacity }),
  };
}

function polygon(points: string, fill: string, opacity?: number): PolygonShape {
  return { kind: 'polygon', points, fill, ...(opacity === undefined ? {} : { opacity }) };
}

function path(
  d: string,
  options: {
    fill?: string;
    stroke?: string;
    strokeWidth?: number;
    opacity?: number;
    linecap?: 'butt' | 'round' | 'square';
    fillRule?: 'nonzero' | 'evenodd';
  } = {},
): PathShape {
  return { kind: 'path', d, ...options };
}

function line(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  stroke: string,
  strokeWidth: number,
  opacity?: number,
): LineShape {
  return {
    kind: 'line',
    x1,
    y1,
    x2,
    y2,
    stroke,
    strokeWidth,
    ...(opacity === undefined ? {} : { opacity }),
  };
}

function obj(id: string, shapes: SceneShape[]): SceneObject {
  return { id, shapes };
}

/** 排列成网格的小灯（楼宇、窗户之类），纯数据生成。 */
function paneGrid(
  x: number,
  y: number,
  cols: number,
  rows: number,
  cellW: number,
  cellH: number,
  gapX: number,
  gapY: number,
  fill: string,
  opacity = 0.85,
): SceneShape[] {
  const shapes: SceneShape[] = [];
  for (let row = 0; row < rows; row += 1) {
    for (let col = 0; col < cols; col += 1) {
      shapes.push({
        kind: 'rect',
        x: x + col * (cellW + gapX),
        y: y + row * (cellH + gapY),
        w: cellW,
        h: cellH,
        rx: 2,
        fill,
        opacity,
      });
    }
  }
  return shapes;
}

function starField(points: readonly (readonly [number, number, number])[]): SceneShape[] {
  return points.map(([cx, cy, r]) => circle(cx, cy, r, '#f8fafc', 0.85));
}

/* ------------------------------------------------------------------ */
/* 关卡 1：森林小屋                                                    */
/* ------------------------------------------------------------------ */

const forestCabin: SpotLevel = {
  id: 'forest-cabin',
  name: '森林小屋',
  tagline: '阳光、松树与冒烟的小屋',
  hintLimit: 3,
  background: [
    { offset: 0, color: '#a9dcff' },
    { offset: 0.55, color: '#dff2ff' },
    { offset: 1, color: '#eef9dc' },
  ],
  objects: [
    obj('sun', [circle(665, 100, 78, '#ffe9a8', 0.22), circle(665, 100, 56, '#ffe08a')]),
    obj('cloud-a', [
      ellipse(150, 95, 60, 26, '#ffffff', 0.92),
      ellipse(198, 86, 44, 22, '#ffffff', 0.92),
      ellipse(108, 108, 40, 18, '#ffffff', 0.92),
    ]),
    obj('cloud-b', [
      ellipse(455, 150, 54, 22, '#ffffff', 0.85),
      ellipse(500, 143, 38, 17, '#ffffff', 0.85),
      ellipse(420, 160, 32, 15, '#ffffff', 0.85),
    ]),
    obj('birds', [
      path('M 235 195 q 12 -10 24 0 q 12 -10 24 0', {
        stroke: '#5b6b7c',
        strokeWidth: 3,
        linecap: 'round',
      }),
      path('M 300 178 q 10 -8 20 0 q 10 -8 20 0', {
        stroke: '#5b6b7c',
        strokeWidth: 2.6,
        linecap: 'round',
      }),
      path('M 180 220 q 8 -7 16 0 q 8 -7 16 0', {
        stroke: '#5b6b7c',
        strokeWidth: 2.2,
        linecap: 'round',
      }),
    ]),
    obj('hills-back', [
      path('M0 372 Q 140 310 300 366 T 620 350 T 800 372 L800 600 L0 600 Z', {
        fill: '#a7d8a0',
      }),
    ]),
    obj('hills-front', [
      path('M0 440 Q 180 385 380 434 T 800 420 L800 600 L0 600 Z', { fill: '#7cc47f' }),
    ]),
    obj('ground', [
      path('M0 496 Q 200 470 420 496 T 800 486 L800 600 L0 600 Z', { fill: '#5fae63' }),
    ]),
    obj('trail', [
      path('M428 496 C 420 530 455 552 448 600 L 500 600 C 494 548 462 528 470 496 Z', {
        fill: '#d8bf8a',
      }),
    ]),
    obj('cabin-body', [
      rect(302, 326, 246, 170, '#c58a58', 4),
      rect(302, 468, 246, 12, '#a9744a', 3),
    ]),
    obj('cabin-roof', [
      polygon('288,330 425,232 562,330', '#a24f3f'),
      path('M288 334 L425 236 L562 334', { stroke: '#7c3b2e', strokeWidth: 5, linecap: 'round' }),
    ]),
    obj('cabin-door', [
      path('M402 496 L402 430 Q402 402 430 402 Q458 402 458 430 L458 496 Z', { fill: '#6f432c' }),
      circle(447, 452, 4, '#f2d38d'),
    ]),
    obj('cabin-pane', [
      rect(340, 362, 64, 54, '#ffe9a8', 3),
      line(372, 362, 372, 416, '#7c5433', 3),
      line(340, 389, 404, 389, '#7c5433', 3),
    ]),
    obj('cabin-chimney', [
      rect(512, 246, 28, 62, '#8d6a52'),
      rect(508, 238, 36, 12, '#a27d62', 2),
      circle(526, 230, 9, '#ffffff', 0.55),
      circle(535, 214, 12, '#ffffff', 0.5),
      circle(546, 196, 15, '#ffffff', 0.42),
    ]),
    obj('pine-left', [
      rect(112, 416, 20, 78, '#7b5433', 2),
      polygon('78,424 156,424 117,326', '#2f7d4f'),
      polygon('86,386 148,386 117,296', '#3a9460'),
      polygon('96,348 138,348 117,270', '#46a86e'),
    ]),
    obj('pine-right', [
      rect(690, 430, 20, 76, '#7b5433', 2),
      polygon('648,438 732,438 690,338', '#2f7d4f'),
      polygon('658,400 722,400 690,310', '#3a9460'),
      polygon('668,364 712,364 690,292', '#46a86e'),
    ]),
    obj('bush', [
      circle(600, 516, 26, '#4c9a5b'),
      circle(628, 522, 20, '#4c9a5b'),
      circle(618, 498, 18, '#5cb06a'),
      circle(592, 506, 14, '#5cb06a'),
    ]),
    obj('flowers-left', [
      line(250, 524, 250, 500, '#3f8b4a', 3),
      line(266, 524, 266, 512, '#3f8b4a', 3),
      line(238, 524, 238, 514, '#3f8b4a', 3),
      circle(250, 496, 7, '#ff8fab'),
      circle(266, 510, 6, '#ffd166'),
      circle(238, 512, 5, '#c4b5fd'),
    ]),
    obj('flowers-right', [
      line(655, 552, 655, 530, '#3f8b4a', 3),
      line(670, 552, 670, 542, '#3f8b4a', 3),
      line(642, 552, 642, 544, '#3f8b4a', 3),
      circle(655, 526, 8, '#f472b6'),
      circle(670, 540, 6, '#facc15'),
      circle(642, 542, 6, '#a78bfa'),
    ]),
    obj('butterfly', [
      ellipse(330, 246, 10, 6, '#f9a8d4', 0.9),
      ellipse(348, 246, 10, 6, '#f9a8d4', 0.9),
      line(339, 240, 339, 252, '#be185d', 2),
    ]),
  ],
  differences: [
    {
      id: 'forest-sun',
      targetId: 'sun',
      x: 665,
      y: 100,
      radius: 62,
      patch: { kind: 'recolor', fills: { 1: '#ff9f43' } },
      label: '太阳的颜色变了',
    },
    {
      id: 'forest-pane',
      targetId: 'cabin-pane',
      x: 372,
      y: 389,
      radius: 46,
      patch: { kind: 'hide' },
      label: '小屋的窗格不见了',
    },
    {
      id: 'forest-cloud',
      targetId: '',
      x: 555,
      y: 92,
      radius: 48,
      patch: {
        kind: 'add',
        shapes: [
          ellipse(555, 92, 46, 21, '#ffffff', 0.9),
          ellipse(590, 84, 30, 16, '#ffffff', 0.9),
          ellipse(520, 102, 26, 13, '#ffffff', 0.9),
        ],
      },
      label: '多了一朵云',
    },
    {
      id: 'forest-flowers',
      targetId: 'flowers-right',
      x: 667,
      y: 521,
      radius: 52,
      patch: { kind: 'move', dx: 30, dy: -34 },
      label: '右下角的野花移动了',
    },
    {
      id: 'forest-pine',
      targetId: 'pine-right',
      x: 700,
      y: 400,
      radius: 60,
      patch: { kind: 'scale', factor: 0.8, cx: 700, cy: 506 },
      label: '右侧松树变小了',
    },
  ],
};

/* ------------------------------------------------------------------ */
/* 关卡 2：海底世界                                                    */
/* ------------------------------------------------------------------ */

const undersea: SpotLevel = {
  id: 'undersea',
  name: '海底世界',
  tagline: '鱼群、气泡与晃动的珊瑚',
  hintLimit: 3,
  background: [
    { offset: 0, color: '#062f52' },
    { offset: 0.5, color: '#0e7490' },
    { offset: 1, color: '#22b8c9' },
  ],
  objects: [
    obj('rays', [
      polygon('150,0 300,0 430,600 220,600', '#e0f7ff', 0.06),
      polygon('520,0 640,0 800,600 640,600', '#e0f7ff', 0.05),
    ]),
    obj('sand', [
      path('M0 512 Q 180 482 360 512 T 720 505 T 800 512 L800 600 L0 600 Z', {
        fill: '#e7cf9b',
      }),
      path('M0 522 Q 200 494 400 522 T 800 518', { stroke: '#cdb079', strokeWidth: 4 }),
    ]),
    obj('rock-left', [
      path('M40 540 Q 70 488 110 500 Q 140 510 150 560 Z', { fill: '#5f6b78' }),
      circle(92, 516, 8, '#788696', 0.7),
    ]),
    obj('rock-right', [
      path('M660 552 Q 676 500 712 494 Q 748 500 756 552 Z', { fill: '#5f6b78' }),
      circle(710, 518, 9, '#788696', 0.7),
    ]),
    obj('seaweed-a', [
      path('M90 530 C 70 470 120 440 100 380', {
        stroke: '#2f9e6b',
        strokeWidth: 9,
        linecap: 'round',
      }),
      path('M112 530 C 120 480 100 452 128 408', {
        stroke: '#37b57b',
        strokeWidth: 8,
        linecap: 'round',
      }),
    ]),
    obj('seaweed-b', [
      path('M720 540 C 740 470 710 440 730 380', {
        stroke: '#2f9e6b',
        strokeWidth: 9,
        linecap: 'round',
      }),
      path('M748 540 C 758 480 738 440 760 404', {
        stroke: '#37b57b',
        strokeWidth: 8,
        linecap: 'round',
      }),
    ]),
    obj('coral', [
      path('M630 520 C 626 480 644 468 640 440', {
        stroke: '#ff7f9e',
        strokeWidth: 8,
        linecap: 'round',
      }),
      path('M640 486 C 660 470 670 452 668 434', {
        stroke: '#ff7f9e',
        strokeWidth: 7,
        linecap: 'round',
      }),
      path('M636 500 C 618 482 610 466 612 448', {
        stroke: '#ff7f9e',
        strokeWidth: 6,
        linecap: 'round',
      }),
      circle(640, 438, 5, '#ffb3c4'),
      circle(668, 432, 4, '#ffb3c4'),
      circle(612, 446, 4, '#ffb3c4'),
    ]),
    obj('fish-big', [
      ellipse(255, 250, 62, 34, '#ffb03a'),
      polygon('310,250 356,222 356,278', '#f08a24'),
      path('M255 222 Q 270 208 286 224 Z', { fill: '#f08a24' }),
      circle(226, 240, 5.5, '#102a3c'),
      path('M270 222 Q 262 250 270 278', { stroke: '#e07a12', strokeWidth: 5 }),
    ]),
    obj('fish-small', [
      ellipse(500, 158, 34, 19, '#5ad2ff'),
      polygon('531,158 558,142 558,174', '#2fbbea'),
      circle(482, 152, 4, '#102a3c'),
    ]),
    obj('fish-pink', [
      ellipse(590, 340, 44, 24, '#f472b6'),
      polygon('632,340 660,320 660,360', '#db2777'),
      circle(572, 332, 4, '#102a3c'),
      path('M590 318 Q 594 340 590 362', { stroke: '#e5559c', strokeWidth: 4 }),
    ]),
    obj('bubbles', [
      circle(335, 190, 13, '#e0f7ff', 0.45),
      circle(362, 162, 9, '#e0f7ff', 0.5),
      circle(315, 150, 6, '#e0f7ff', 0.55),
      circle(350, 120, 5, '#e0f7ff', 0.55),
    ]),
    obj('jellyfish', [
      path('M400 400 Q 400 344 456 344 Q 512 344 512 400 Q 486 412 456 404 Q 426 412 400 400 Z', {
        fill: '#c084fc',
        opacity: 0.92,
      }),
      path('M418 404 C 412 440 424 462 416 494', {
        stroke: '#d8b4fe',
        strokeWidth: 6,
        linecap: 'round',
      }),
      path('M444 406 C 444 444 456 462 448 500', {
        stroke: '#d8b4fe',
        strokeWidth: 6,
        linecap: 'round',
      }),
      path('M470 406 C 476 440 462 466 472 492', {
        stroke: '#d8b4fe',
        strokeWidth: 6,
        linecap: 'round',
      }),
      path('M498 402 C 500 440 490 458 498 486', {
        stroke: '#d8b4fe',
        strokeWidth: 6,
        linecap: 'round',
      }),
    ]),
  ],
  differences: [
    {
      id: 'sea-fish',
      targetId: 'fish-big',
      x: 265,
      y: 250,
      radius: 62,
      patch: { kind: 'recolor', fills: { 0: '#7ed957', 1: '#4fb832' } },
      label: '大鱼的橙色变成了绿色',
    },
    {
      id: 'sea-bubbles',
      targetId: 'bubbles',
      x: 342,
      y: 172,
      radius: 50,
      patch: { kind: 'hide' },
      label: '一串气泡不见了',
    },
    {
      id: 'sea-starfish',
      targetId: '',
      x: 420,
      y: 556,
      radius: 44,
      patch: {
        kind: 'add',
        shapes: [
          polygon(
            '420,530 426.5,547.1 444.7,548 430.5,559.4 435.3,577 420,567 404.7,577 409.5,559.4 395.3,548 413.5,547.1',
            '#ffb067',
          ),
          circle(420, 552, 3, '#ff9a4d', 0.8),
        ],
      },
      label: '沙地上多了一只海星',
    },
    {
      id: 'sea-fish-small',
      targetId: 'fish-small',
      x: 517,
      y: 141,
      radius: 54,
      patch: { kind: 'move', dx: 34, dy: -34 },
      label: '小蓝鱼游到了别处',
    },
    {
      id: 'sea-jelly',
      targetId: 'jellyfish',
      x: 456,
      y: 415,
      radius: 60,
      patch: { kind: 'scale', factor: 1.2, cx: 456, cy: 420 },
      label: '水母变大了',
    },
    {
      id: 'sea-coral',
      targetId: 'coral',
      x: 638,
      y: 470,
      radius: 52,
      patch: { kind: 'recolor', strokes: { 0: '#ffd166', 1: '#ffd166', 2: '#ffd166' } },
      label: '珊瑚由粉变黄',
    },
  ],
};

/* ------------------------------------------------------------------ */
/* 关卡 3：太空站                                                      */
/* ------------------------------------------------------------------ */

const spaceStation: SpotLevel = {
  id: 'space-station',
  name: '太空站',
  tagline: '行星、太阳能板与漂浮的宇航员',
  hintLimit: 2,
  background: [
    { offset: 0, color: '#070b1f' },
    { offset: 0.55, color: '#121033' },
    { offset: 1, color: '#1c1440' },
  ],
  objects: [
    obj(
      'stars',
      starField([
        [60, 60, 1.6],
        [120, 30, 2.2],
        [190, 88, 1.4],
        [260, 42, 2],
        [340, 20, 1.8],
        [430, 70, 1.3],
        [520, 34, 2.1],
        [610, 62, 1.6],
        [700, 26, 2],
        [760, 84, 1.4],
        [40, 150, 1.5],
        [150, 130, 1.2],
        [680, 150, 1.8],
        [740, 200, 1.3],
        [90, 240, 2],
        [60, 330, 1.4],
        [770, 300, 1.6],
        [200, 180, 1.2],
        [480, 180, 1.4],
        [570, 120, 1.2],
      ]),
    ),
    obj('nebula', [circle(650, 430, 130, '#7c3aed', 0.12), circle(190, 450, 150, '#0ea5e9', 0.08)]),
    obj('planet', [
      circle(145, 150, 78, '#c084fc'),
      circle(120, 128, 16, '#a855f7', 0.6),
      circle(168, 180, 10, '#a855f7', 0.5),
      {
        ...ellipse(145, 150, 112, 30, 'none'),
        stroke: '#f0abfc',
        strokeWidth: 6,
        opacity: 0.7,
        transform: 'rotate(-18 145 150)',
      },
    ]),
    obj('asteroid', [
      polygon('240,510 262,486 292,492 302,520 282,542 248,538', '#64748b'),
      circle(268, 512, 5, '#475569'),
      circle(282, 524, 3, '#475569'),
    ]),
    obj('station-hub', [circle(400, 290, 56, '#dbe4f0'), circle(400, 290, 38, '#c3d0e4')]),
    obj('panel-left', [
      rect(258, 254, 118, 72, '#2563eb', 8),
      line(278, 254, 278, 326, '#93c5fd', 2, 0.7),
      line(298, 254, 298, 326, '#93c5fd', 2, 0.7),
      line(318, 254, 318, 326, '#93c5fd', 2, 0.7),
      line(338, 254, 338, 326, '#93c5fd', 2, 0.7),
      line(258, 290, 376, 290, '#93c5fd', 2, 0.7),
    ]),
    obj('panel-right', [
      rect(424, 254, 118, 72, '#2563eb', 8),
      line(444, 254, 444, 326, '#93c5fd', 2, 0.7),
      line(464, 254, 464, 326, '#93c5fd', 2, 0.7),
      line(484, 254, 484, 326, '#93c5fd', 2, 0.7),
      line(504, 254, 504, 326, '#93c5fd', 2, 0.7),
      line(424, 290, 542, 290, '#93c5fd', 2, 0.7),
    ]),
    obj('station-porthole', [circle(400, 272, 20, '#7dd3fc'), circle(400, 272, 20, 'none')]),
    obj('station-arm', [
      line(400, 234, 400, 204, '#cbd5e1', 7, 1),
      line(358, 204, 442, 204, '#cbd5e1', 7, 1),
      line(358, 204, 358, 188, '#cbd5e1', 5, 1),
      line(442, 204, 442, 188, '#cbd5e1', 5, 1),
    ]),
    obj('station-beacon', [circle(462, 236, 12, '#f87171', 0.3), circle(462, 236, 6.5, '#f87171')]),
    obj('astronaut', [
      circle(592, 382, 30, '#e2e8f0'),
      circle(592, 382, 18, '#38bdf8'),
      rect(570, 414, 44, 58, '#f1f5f9', 18),
      rect(552, 420, 18, 44, '#cbd5e1', 6),
      line(574, 430, 546, 458, '#f1f5f9', 10),
      line(610, 430, 636, 450, '#f1f5f9', 10),
      line(584, 468, 578, 506, '#f1f5f9', 10),
      line(600, 468, 608, 506, '#f1f5f9', 10),
      rect(576, 428, 32, 22, '#cbd5e1', 4),
    ]),
    obj('satellite', [
      line(690, 196, 690, 150, '#94a3b8', 5),
      path('M660 148 Q 690 116 720 148 Q 690 168 660 148 Z', { fill: '#cbd5e1' }),
      line(690, 150, 690, 132, '#94a3b8', 3),
      circle(690, 130, 3, '#f87171'),
    ]),
    obj('meteor', [
      path('M520 470 L570 520', {
        stroke: '#fbbf24',
        strokeWidth: 4,
        opacity: 0.75,
        linecap: 'round',
      }),
      polygon('566,516 578,524 568,530', '#fbbf24', 0.6),
    ]),
  ],
  differences: [
    {
      id: 'space-planet',
      targetId: 'planet',
      x: 145,
      y: 150,
      radius: 74,
      patch: { kind: 'recolor', fills: { 0: '#fb923c' } },
      label: '紫色行星变成了橙色',
    },
    {
      id: 'space-panel',
      targetId: 'panel-left',
      x: 317,
      y: 290,
      radius: 60,
      patch: { kind: 'recolor', fills: { 0: '#15803d' } },
      label: '左侧太阳能板由蓝变绿',
    },
    {
      id: 'space-asteroid',
      targetId: 'asteroid',
      x: 271,
      y: 514,
      radius: 48,
      patch: { kind: 'hide' },
      label: '漂浮的陨石不见了',
    },
    {
      id: 'space-moon',
      targetId: '',
      x: 520,
      y: 108,
      radius: 42,
      patch: {
        kind: 'add',
        shapes: [
          circle(520, 108, 22, '#fcd34d'),
          circle(512, 101, 6, '#fbbf24', 0.7),
          circle(528, 116, 4, '#fbbf24', 0.6),
        ],
      },
      label: '多了一颗小卫星',
    },
    {
      id: 'space-astronaut',
      targetId: 'astronaut',
      x: 610,
      y: 450,
      radius: 86,
      patch: { kind: 'move', dx: 42, dy: 22 },
      label: '宇航员漂到了别处',
    },
    {
      id: 'space-porthole',
      targetId: 'station-porthole',
      x: 400,
      y: 272,
      radius: 36,
      patch: { kind: 'scale', factor: 1.35, cx: 400, cy: 272 },
      label: '空间站舷窗变大了',
    },
    {
      id: 'space-beacon',
      targetId: 'station-beacon',
      x: 462,
      y: 236,
      radius: 32,
      patch: { kind: 'recolor', fills: { 1: '#4ade80' } },
      label: '信号灯由红变绿',
    },
  ],
};

/* ------------------------------------------------------------------ */
/* 关卡 4：城市夜景                                                    */
/* ------------------------------------------------------------------ */

const cityNight: SpotLevel = {
  id: 'city-night',
  name: '城市夜景',
  tagline: '月亮、街灯与夜色里的小车',
  hintLimit: 2,
  background: [
    { offset: 0, color: '#080d22' },
    { offset: 0.55, color: '#161335' },
    { offset: 1, color: '#241a4d' },
  ],
  objects: [
    obj(
      'stars',
      starField([
        [50, 55, 1.8],
        [130, 90, 1.3],
        [210, 40, 2],
        [270, 110, 1.4],
        [330, 60, 1.8],
        [400, 30, 1.4],
        [470, 96, 2],
        [540, 50, 1.5],
        [610, 30, 1.8],
        [730, 70, 1.5],
        [780, 130, 1.2],
        [90, 200, 1.3],
        [170, 150, 1.6],
        [300, 180, 1.2],
        [560, 140, 1.5],
        [690, 190, 1.3],
        [40, 280, 1.4],
        [770, 250, 1.6],
      ]),
    ),
    obj('moon', [
      circle(662, 96, 42, '#f6f1c6'),
      circle(650, 84, 8, '#e7dfa9', 0.7),
      circle(674, 108, 6, '#e7dfa9', 0.6),
      circle(672, 76, 3, '#e7dfa9', 0.5),
    ]),
    obj('skyline-back', [
      path(
        'M0 430 L60 384 L120 430 L180 356 L250 430 L320 398 L380 430 L450 366 L520 430 L590 392 L660 430 L720 374 L800 430 L800 600 L0 600 Z',
        { fill: '#151f3d' },
      ),
    ]),
    obj('tower-left', [
      rect(70, 300, 132, 238, '#202b4f', 4),
      rect(100, 286, 50, 16, '#28365f', 2),
      ...paneGrid(88, 316, 3, 6, 22, 18, 16, 16, '#ffd479'),
    ]),
    obj('tower-center', [
      rect(300, 356, 150, 182, '#1b2547', 4),
      ...paneGrid(318, 372, 4, 4, 22, 18, 16, 16, '#fcd68a', 0.7),
      line(292, 322, 312, 322, '#475569', 4),
      line(438, 322, 458, 322, '#475569', 4),
    ]),
    obj('tower-right', [
      rect(596, 268, 140, 270, '#232d55', 4),
      ...paneGrid(612, 292, 3, 7, 24, 20, 20, 18, '#ffcf7d', 0.75),
      line(666, 268, 666, 236, '#94a3b8', 3),
    ]),
    obj('billboard', [
      rect(318, 310, 114, 34, '#ec4899', 5),
      rect(326, 317, 98, 20, '#f9a8d4', 3),
      line(330, 344, 330, 356, '#64748b', 4),
      line(420, 344, 420, 356, '#64748b', 4),
    ]),
    obj('sidewalk', [rect(0, 512, 800, 16, '#27324f')]),
    obj('road', [rect(0, 528, 800, 72, '#111a30')]),
    obj('road-dashes', [
      line(20, 566, 60, 566, '#fbbf24', 4, 0.85),
      line(100, 566, 140, 566, '#fbbf24', 4, 0.85),
      line(180, 566, 220, 566, '#fbbf24', 4, 0.85),
      line(260, 566, 300, 566, '#fbbf24', 4, 0.85),
      line(340, 566, 380, 566, '#fbbf24', 4, 0.85),
      line(420, 566, 460, 566, '#fbbf24', 4, 0.85),
      line(500, 566, 540, 566, '#fbbf24', 4, 0.85),
      line(580, 566, 620, 566, '#fbbf24', 4, 0.85),
      line(660, 566, 700, 566, '#fbbf24', 4, 0.85),
      line(740, 566, 780, 566, '#fbbf24', 4, 0.85),
    ]),
    obj('lamp-left-post', [
      line(200, 520, 200, 452, '#334155', 6, 1),
      rect(190, 512, 20, 8, '#334155', 2),
    ]),
    obj('lamp-left-light', [circle(200, 444, 20, '#fde68a', 0.18), circle(200, 444, 9, '#ffe08a')]),
    obj('lamp-right', [
      line(560, 520, 560, 452, '#334155', 6, 1),
      rect(550, 512, 20, 8, '#334155', 2),
      circle(560, 444, 20, '#fde68a', 0.18),
      circle(560, 444, 9, '#ffe08a'),
    ]),
    obj('car', [
      rect(428, 512, 84, 26, '#ef4444', 9),
      path('M444 512 Q 452 494 472 494 L486 494 Q 500 494 506 512 Z', { fill: '#ef4444' }),
      rect(452, 498, 16, 11, '#93c5fd', 2),
      rect(472, 498, 16, 11, '#93c5fd', 2),
      circle(448, 538, 8, '#0f172a'),
      circle(492, 538, 8, '#0f172a'),
      circle(509, 518, 3, '#fde047'),
    ]),
    obj('bench', [
      rect(250, 496, 64, 8, '#8b5e3c', 3),
      rect(250, 480, 64, 6, '#8b5e3c', 2),
      rect(258, 504, 5, 16, '#6b472c'),
      rect(301, 504, 5, 16, '#6b472c'),
    ]),
  ],
  differences: [
    {
      id: 'city-moon',
      targetId: 'moon',
      x: 662,
      y: 96,
      radius: 52,
      patch: { kind: 'recolor', fills: { 0: '#ffd08a' } },
      label: '月亮变成了暖橙色',
    },
    {
      id: 'city-lamp-right',
      targetId: 'lamp-right',
      x: 560,
      y: 470,
      radius: 54,
      patch: { kind: 'hide' },
      label: '右侧街灯不见了',
    },
    {
      id: 'city-stars',
      targetId: '',
      x: 420,
      y: 80,
      radius: 44,
      patch: {
        kind: 'add',
        shapes: [
          circle(420, 80, 3, '#fef3c7', 0.95),
          circle(435, 66, 2.2, '#fef3c7', 0.9),
          circle(405, 62, 1.8, '#fef3c7', 0.9),
          circle(430, 96, 1.6, '#fef3c7', 0.85),
        ],
      },
      label: '夜空多了一小簇星星',
    },
    {
      id: 'city-car',
      targetId: 'car',
      x: 494,
      y: 518,
      radius: 64,
      patch: { kind: 'move', dx: 48, dy: 0 },
      label: '红色小车往前挪了',
    },
    {
      id: 'city-billboard',
      targetId: 'billboard',
      x: 375,
      y: 328,
      radius: 42,
      patch: { kind: 'recolor', fills: { 0: '#0891b2', 1: '#a5f3fc' } },
      label: '楼顶广告牌由粉变青',
    },
    {
      id: 'city-lamp-left',
      targetId: 'lamp-left-light',
      x: 200,
      y: 444,
      radius: 34,
      patch: { kind: 'recolor', fills: { 1: '#7dd3fc' } },
      label: '左侧街灯变成蓝色',
    },
    {
      id: 'city-bench',
      targetId: 'bench',
      x: 299,
      y: 500,
      radius: 48,
      patch: { kind: 'move', dx: 34, dy: 0 },
      label: '长椅位置变了',
    },
  ],
};

/* ------------------------------------------------------------------ */
/* 关卡 5：农场                                                        */
/* ------------------------------------------------------------------ */

const farm: SpotLevel = {
  id: 'farm',
  name: '阳光农场',
  tagline: '红色谷仓、白绵羊与小鸭子',
  hintLimit: 2,
  background: [
    { offset: 0, color: '#9fdcff' },
    { offset: 0.55, color: '#e5f6c8' },
    { offset: 1, color: '#f8f1cf' },
  ],
  objects: [
    obj('sun', [
      circle(668, 92, 64, '#ffe9a8', 0.2),
      circle(668, 92, 46, '#ffd44d'),
      line(668, 30, 668, 14, '#ffd44d', 4, 0.7),
      line(730, 92, 746, 92, '#ffd44d', 4, 0.7),
      line(606, 92, 590, 92, '#ffd44d', 4, 0.7),
      line(712, 48, 724, 36, '#ffd44d', 4, 0.7),
      line(624, 48, 612, 36, '#ffd44d', 4, 0.7),
    ]),
    obj('cloud-a', [
      ellipse(180, 88, 62, 24, '#ffffff', 0.92),
      ellipse(228, 80, 42, 20, '#ffffff', 0.92),
      ellipse(138, 100, 36, 16, '#ffffff', 0.92),
    ]),
    obj('cloud-b', [
      ellipse(470, 140, 50, 20, '#ffffff', 0.8),
      ellipse(510, 132, 34, 15, '#ffffff', 0.8),
      ellipse(438, 150, 28, 13, '#ffffff', 0.8),
    ]),
    obj('birds', [
      path('M 300 200 q 10 -8 20 0 q 10 -8 20 0', {
        stroke: '#5b6b7c',
        strokeWidth: 2.6,
        linecap: 'round',
      }),
      path('M 360 176 q 8 -7 16 0 q 8 -7 16 0', {
        stroke: '#5b6b7c',
        strokeWidth: 2.2,
        linecap: 'round',
      }),
    ]),
    obj('hills-back', [
      path('M0 380 Q 160 322 330 372 T 640 356 T 800 380 L800 600 L0 600 Z', { fill: '#b5df9b' }),
    ]),
    obj('ground', [
      path('M0 452 Q 200 424 420 452 T 800 444 L800 600 L0 600 Z', { fill: '#8ac96b' }),
    ]),
    obj('barn-body', [
      rect(286, 310, 226, 176, '#c0392b', 3),
      line(310, 330, 310, 470, '#a93226', 2, 0.55),
      line(350, 330, 350, 470, '#a93226', 2, 0.55),
      line(450, 330, 450, 470, '#a93226', 2, 0.55),
      line(490, 330, 490, 470, '#a93226', 2, 0.55),
    ]),
    obj('barn-roof', [
      polygon('270,314 399,214 528,314', '#7f2d1f'),
      path('M270 316 L399 216 L528 316', { stroke: '#5f2017', strokeWidth: 4, linecap: 'round' }),
    ]),
    obj('barn-door', [
      rect(360, 378, 78, 108, '#f2e3c4', 3),
      line(360, 378, 438, 486, '#b08b5a', 3),
      line(438, 378, 360, 486, '#b08b5a', 3),
    ]),
    obj('weather-vane', [
      line(399, 214, 399, 182, '#475569', 3),
      path('M380 186 L418 186 M410 180 L418 186 L410 192', {
        stroke: '#475569',
        strokeWidth: 3,
        linecap: 'round',
      }),
      circle(399, 180, 4, '#475569'),
    ]),
    obj('silo', [
      rect(560, 268, 64, 160, '#cbd5e1', 3),
      path('M556 270 Q 592 220 628 270 Z', { fill: '#94a3b8' }),
      line(560, 300, 624, 300, '#94a3b8', 3),
      line(560, 340, 624, 340, '#94a3b8', 3),
      line(560, 380, 624, 380, '#94a3b8', 3),
    ]),
    obj('tree', [
      rect(128, 360, 20, 96, '#7b5433', 2),
      circle(138, 330, 46, '#4a9a56'),
      circle(108, 352, 30, '#54a860'),
      circle(168, 352, 32, '#3f8b4a'),
      circle(138, 296, 30, '#59b06b'),
    ]),
    obj('fence', [
      line(32, 470, 32, 520, '#b98a54', 6),
      line(72, 470, 72, 520, '#b98a54', 6),
      line(112, 470, 112, 520, '#b98a54', 6),
      line(152, 470, 152, 520, '#b98a54', 6),
      line(192, 470, 192, 520, '#b98a54', 6),
      line(28, 480, 200, 480, '#c99a63', 4),
      line(28, 504, 200, 504, '#c99a63', 4),
    ]),
    obj('hay-bale', [
      rect(250, 528, 58, 40, '#e2b93b', 8),
      line(262, 532, 262, 564, '#c9a22d', 2),
      line(278, 532, 278, 564, '#c9a22d', 2),
      line(294, 532, 294, 564, '#c9a22d', 2),
    ]),
    obj('sheep', [
      ellipse(622, 480, 44, 28, '#f8fafc'),
      ellipse(586, 472, 16, 13, '#e2e8f0'),
      circle(582, 470, 2.5, '#1e293b'),
      ellipse(598, 462, 6, 4, '#e2e8f0'),
      line(606, 504, 606, 522, '#94a3b8', 4),
      line(622, 504, 622, 522, '#94a3b8', 4),
      line(638, 504, 638, 522, '#94a3b8', 4),
      ellipse(626, 458, 12, 9, '#e2e8f0'),
    ]),
    obj('chicken', [
      ellipse(470, 534, 14, 18, '#f5f5f4'),
      circle(478, 514, 9, '#f8fafc'),
      circle(478, 504, 4, '#ef4444'),
      polygon('487,514 496,517 487,520', '#f59e0b'),
      circle(481, 512, 1.8, '#1e293b'),
      line(470, 552, 470, 560, '#f59e0b', 3),
      line(478, 552, 478, 560, '#f59e0b', 3),
    ]),
  ],
  differences: [
    {
      id: 'farm-roof',
      targetId: 'barn-roof',
      x: 399,
      y: 270,
      radius: 62,
      patch: { kind: 'recolor', fills: { 0: '#2e6b4f' } },
      label: '谷仓屋顶由红变绿',
    },
    {
      id: 'farm-vane',
      targetId: 'weather-vane',
      x: 399,
      y: 194,
      radius: 36,
      patch: { kind: 'hide' },
      label: '风向标不见了',
    },
    {
      id: 'farm-duck',
      targetId: '',
      x: 340,
      y: 550,
      radius: 40,
      patch: {
        kind: 'add',
        shapes: [
          ellipse(330, 556, 20, 12, '#fde68a'),
          ellipse(318, 548, 8, 6, '#fde68a'),
          circle(348, 544, 9, '#fde68a'),
          polygon('357,544 366,547 357,550', '#f97316'),
          circle(350, 542, 2, '#1e293b'),
        ],
      },
      label: '多了一只小鸭子',
    },
    {
      id: 'farm-sheep',
      targetId: 'sheep',
      x: 632,
      y: 476,
      radius: 58,
      patch: { kind: 'move', dx: 36, dy: -8 },
      label: '绵羊挪动了位置',
    },
    {
      id: 'farm-tree',
      targetId: 'tree',
      x: 138,
      y: 320,
      radius: 62,
      patch: { kind: 'scale', factor: 1.15, cx: 138, cy: 360 },
      label: '树冠变大了',
    },
    {
      id: 'farm-sun',
      targetId: 'sun',
      x: 668,
      y: 92,
      radius: 52,
      patch: { kind: 'recolor', fills: { 1: '#ff9f43' } },
      label: '太阳变成橙色',
    },
    {
      id: 'farm-silo',
      targetId: 'silo',
      x: 592,
      y: 252,
      radius: 38,
      patch: { kind: 'recolor', fills: { 1: '#f59e0b' } },
      label: '粮仓圆顶变成橙色',
    },
    {
      id: 'farm-hay',
      targetId: 'hay-bale',
      x: 279,
      y: 548,
      radius: 42,
      patch: { kind: 'hide' },
      label: '一捆干草不见了',
    },
  ],
};

/* ------------------------------------------------------------------ */
/* 关卡目录                                                            */
/* ------------------------------------------------------------------ */

export const LEVELS: readonly SpotLevel[] = [forestCabin, undersea, spaceStation, cityNight, farm];

const LEVEL_INDEX: ReadonlyMap<string, number> = new Map(
  LEVELS.map((level, index) => [level.id, index]),
);

export function isLevelId(value: unknown): value is LevelId {
  return typeof value === 'string' && LEVEL_INDEX.has(value);
}

export function levelIndexById(id: string): number {
  return LEVEL_INDEX.get(id) ?? -1;
}

export function getLevel(id: LevelId): SpotLevel {
  const level = LEVELS[levelIndexById(id)];
  if (!level) throw new Error(`Unknown level: ${id}`);
  return level;
}

/** 找到差异后圆环的大致半径。 */
export function markRadius(difference: DifferenceDef): number {
  return Math.max(20, Math.round(difference.radius * 0.58));
}

/* ------------------------------------------------------------------ */
/* 差异补丁工具（供渲染层复用）                                        */
/* ------------------------------------------------------------------ */

/** 按重着色补丁替换单个图形的填充 / 描边。 */
export function recolorShape(shape: SceneShape, fill?: string, stroke?: string): SceneShape {
  if (fill === undefined && stroke === undefined) return shape;
  return {
    ...shape,
    ...(fill === undefined ? {} : { fill }),
    ...(stroke === undefined ? {} : { stroke }),
  };
}

export function patchShapes(
  shapes: readonly SceneShape[],
  patch: ShapePatch | undefined,
): readonly SceneShape[] {
  if (!patch || patch.kind !== 'recolor') return shapes;
  return shapes.map((shape, index) =>
    recolorShape(shape, patch.fills?.[index], patch.strokes?.[index]),
  );
}

/* ------------------------------------------------------------------ */
/* 命中判定                                                            */
/* ------------------------------------------------------------------ */

/** 在未找到的差异中找距离最近的命中项；`tolerance` 用于放宽触屏点击。 */
export function findUnfoundAt(
  level: SpotLevel,
  x: number,
  y: number,
  found: ReadonlySet<string>,
  tolerance = 1,
): DifferenceDef | null {
  let best: DifferenceDef | null = null;
  let bestDistance = Number.POSITIVE_INFINITY;
  for (const difference of level.differences) {
    if (found.has(difference.id)) continue;
    const distance = Math.hypot(x - difference.x, y - difference.y);
    if (distance <= difference.radius * tolerance && distance < bestDistance) {
      best = difference;
      bestDistance = distance;
    }
  }
  return best;
}

/** 点击是否落在已找到的差异上（用于“已经找到啦”的提示，不罚时）。 */
export function findFoundAt(
  level: SpotLevel,
  x: number,
  y: number,
  found: ReadonlySet<string>,
  tolerance = 1,
): DifferenceDef | null {
  let best: DifferenceDef | null = null;
  let bestDistance = Number.POSITIVE_INFINITY;
  for (const difference of level.differences) {
    if (!found.has(difference.id)) continue;
    const distance = Math.hypot(x - difference.x, y - difference.y);
    if (distance <= difference.radius * tolerance && distance < bestDistance) {
      best = difference;
      bestDistance = distance;
    }
  }
  return best;
}

/* ------------------------------------------------------------------ */
/* 游戏引擎                                                            */
/* ------------------------------------------------------------------ */

export interface SpotDifferenceEngineOptions {
  levelId?: LevelId;
  /** 默认取关卡配置。 */
  hintLimit?: number;
  /** 默认 {@link PENALTY_MS}。 */
  penaltyMs?: number;
}

export type TapOutcome = 'hit' | 'duplicate' | 'miss' | 'ignored';

export interface TapResult {
  outcome: TapOutcome;
  difference: DifferenceDef | null;
  foundCount: number;
  remaining: number;
  mistakes: number;
  penaltyTotalMs: number;
  won: boolean;
}

export class SpotDifferenceEngine {
  readonly level: SpotLevel;
  readonly hintLimit: number;
  readonly penaltyMs: number;

  readonly foundIds: string[] = [];
  private readonly foundSet = new Set<string>();

  hintsUsed = 0;
  mistakes = 0;
  penaltyTotalMs = 0;
  status: 'playing' | 'won' = 'playing';
  startedAt: number | null = null;
  pausedAt: number | null = null;
  pausedTotalMs = 0;
  endedAt: number | null = null;

  constructor(options: SpotDifferenceEngineOptions = {}) {
    this.level = getLevel(options.levelId ?? LEVELS[0]!.id);
    this.hintLimit = Math.max(0, Math.floor(options.hintLimit ?? this.level.hintLimit));
    this.penaltyMs = Math.max(0, Math.floor(options.penaltyMs ?? PENALTY_MS));
  }

  get found(): ReadonlySet<string> {
    return this.foundSet;
  }

  get foundCount(): number {
    return this.foundIds.length;
  }

  get remaining(): number {
    return this.level.differences.length - this.foundIds.length;
  }

  get hintsLeft(): number {
    return Math.max(0, this.hintLimit - this.hintsUsed);
  }

  get isPaused(): boolean {
    return this.pausedAt !== null;
  }

  get isComplete(): boolean {
    return this.status === 'won';
  }

  get progressRatio(): number {
    const total = this.level.differences.length;
    return total === 0 ? 0 : this.foundIds.length / total;
  }

  isFound(id: string): boolean {
    return this.foundSet.has(id);
  }

  /** 点击场景坐标（0–800 × 0–600）。 */
  tapScene(x: number, y: number, now: number, tolerance = 1): TapResult {
    if (this.status === 'won' || this.isPaused) {
      return this.buildResult('ignored', null);
    }
    this.ensureClock(now);

    const target = findUnfoundAt(this.level, x, y, this.foundSet, tolerance);
    if (target) {
      this.foundSet.add(target.id);
      this.foundIds.push(target.id);
      if (this.foundIds.length >= this.level.differences.length) {
        this.status = 'won';
        this.endedAt = now;
      }
      return this.buildResult('hit', target);
    }

    const already = findFoundAt(this.level, x, y, this.foundSet, tolerance);
    if (already) return this.buildResult('duplicate', already);

    this.mistakes += 1;
    this.penaltyTotalMs += this.penaltyMs;
    return this.buildResult('miss', null);
  }

  /** 提示一个尚未找到的差异位置；次数用尽、暂停或已完成时返回 null。 */
  hint(now: number): DifferenceDef | null {
    if (this.status === 'won' || this.isPaused || this.hintsLeft <= 0) return null;
    const next = this.level.differences.find((difference) => !this.foundSet.has(difference.id));
    if (!next) return null;
    this.ensureClock(now);
    this.hintsUsed += 1;
    return next;
  }

  /** 暂停计时并锁定点击。 */
  pause(now: number): boolean {
    if (this.pausedAt !== null || this.status === 'won') return false;
    this.pausedAt = now;
    return true;
  }

  /** 恢复计时，暂停时长不计入用时。 */
  resume(now: number): boolean {
    if (this.pausedAt === null) return false;
    if (this.startedAt !== null) {
      this.pausedTotalMs += Math.max(0, now - this.pausedAt);
    }
    this.pausedAt = null;
    return true;
  }

  /** 本局已用时长（毫秒，已计入罚时，不含暂停）。 */
  elapsed(now: number): number {
    if (this.startedAt === null) return 0;
    const end = this.endedAt ?? this.pausedAt ?? now;
    const active = Math.max(0, end - this.startedAt - this.pausedTotalMs);
    return Math.floor(active + this.penaltyTotalMs);
  }

  private buildResult(outcome: TapOutcome, difference: DifferenceDef | null): TapResult {
    return {
      outcome,
      difference,
      foundCount: this.foundIds.length,
      remaining: this.remaining,
      mistakes: this.mistakes,
      penaltyTotalMs: this.penaltyTotalMs,
      won: this.status === 'won',
    };
  }

  private ensureClock(now: number): void {
    if (this.startedAt === null) this.startedAt = now;
  }
}

/* ------------------------------------------------------------------ */
/* 进度与最佳成绩                                                      */
/* ------------------------------------------------------------------ */

export interface LevelBest {
  timeMs: number;
  mistakes: number;
}

export interface Progress {
  /** 已解锁到第几关（1 起）。 */
  unlocked: number;
  /** 每关最佳（按关卡 id）。 */
  best: Record<string, LevelBest>;
}

export const DEFAULT_PROGRESS: Progress = { unlocked: 1, best: {} };

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/** 清洗存储中的进度：丢弃未知关卡、非法用时与越界的解锁数。 */
export function sanitizeProgress(value: unknown): Progress {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return { unlocked: 1, best: {} };
  }
  const record = value as Record<string, unknown>;
  const best: Record<string, LevelBest> = {};
  let highestCleared = -1;

  const rawBest = record.best;
  if (rawBest && typeof rawBest === 'object' && !Array.isArray(rawBest)) {
    const bestRecord = rawBest as Record<string, unknown>;
    for (const level of LEVELS) {
      const entry = bestRecord[level.id];
      if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
      const fields = entry as Record<string, unknown>;
      const time = fields.timeMs;
      if (typeof time !== 'number' || !Number.isFinite(time) || time < 0) continue;
      const rawMistakes = fields.mistakes;
      const mistakes =
        typeof rawMistakes === 'number' && Number.isFinite(rawMistakes) && rawMistakes >= 0
          ? Math.floor(rawMistakes)
          : 0;
      best[level.id] = { timeMs: Math.floor(time), mistakes };
      highestCleared = Math.max(highestCleared, levelIndexById(level.id));
    }
  }

  const rawUnlocked = record.unlocked;
  let unlocked =
    typeof rawUnlocked === 'number' && Number.isFinite(rawUnlocked) ? Math.floor(rawUnlocked) : 1;
  unlocked = clamp(unlocked, 1, LEVELS.length);
  if (highestCleared >= 0) {
    unlocked = Math.max(unlocked, Math.min(LEVELS.length, highestCleared + 2));
  }

  return { unlocked, best };
}

export interface ClearRecord {
  progress: Progress;
  cleared: boolean;
  newBest: boolean;
  previousMs: number | null;
  bestMs: number;
  nextLevelId: LevelId | null;
}

/** 记录一次通关：刷新最佳用时、解锁下一关。 */
export function recordClear(
  progress: Progress,
  levelId: string,
  timeMs: number,
  mistakes: number,
): ClearRecord {
  const index = levelIndexById(levelId);
  if (index < 0) {
    return {
      progress,
      cleared: false,
      newBest: false,
      previousMs: null,
      bestMs: 0,
      nextLevelId: null,
    };
  }
  const time = Math.max(0, Math.floor(Number.isFinite(timeMs) ? timeMs : 0));
  const miss = Math.max(0, Math.floor(Number.isFinite(mistakes) ? mistakes : 0));
  const previous = progress.best[levelId]?.timeMs ?? null;
  const newBest = previous === null || time < previous;
  const best = newBest
    ? { ...progress.best, [levelId]: { timeMs: time, mistakes: miss } }
    : progress.best;
  const unlocked = Math.min(LEVELS.length, Math.max(progress.unlocked, index + 2));

  return {
    progress: { unlocked, best },
    cleared: true,
    newBest,
    previousMs: previous,
    bestMs: previous === null || newBest ? time : previous,
    nextLevelId: LEVELS[index + 1]?.id ?? null,
  };
}

export function getBest(progress: Progress, levelId: string): LevelBest | null {
  const entry = progress.best[levelId];
  return entry ? { ...entry } : null;
}

/** 格式化用时：`m:ss.d`，例如 62 340ms → `1:02.3`。 */
export function formatTime(ms: number): string {
  const safe = Math.max(0, Math.floor(Number.isFinite(ms) ? ms : 0));
  const totalTenths = Math.floor(safe / 100);
  const tenths = totalTenths % 10;
  const totalSeconds = Math.floor(totalTenths / 10);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${String(seconds).padStart(2, '0')}.${tenths}`;
}
