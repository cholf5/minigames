/**
 * 沙包投准（cornhole）— Canvas 2D 场景绘制。
 *
 * 原创的黄昏后院主题：暮色天空、低垂的落日、彩灯与树影围出后院草坪，草坪尽头是一块
 * 带洞的彩绘斜板（透视梯形 + 木板侧沿）。所有画面都由 Canvas 几何 + 中文系统字体绘制，
 * 不引用任何外部图片或字体资源。
 *
 * 世界坐标（引擎里的顶视平面 x/y/z）通过 `projectWorld` 透视投影到舞台矩形：
 * 越远越小、越远越靠上，z 高度表现为向上的位移。HUD、控制条、遮罩与按钮都在画布
 * 的 CSS 像素坐标系里绘制，由 Game 层负责 DPR 缩放。
 */

import {
  AIM_MAX_ANGLE,
  BAG_RADIUS,
  BAGS_PER_ROUND,
  BOARD_FAR_Y,
  BOARD_HALF_WIDTH,
  BOARD_NEAR_Y,
  DIFFICULTY_IDS,
  HOLE_X,
  HOLE_Y,
  THROW_ORIGIN_X,
  THROW_ORIGIN_Y,
  WORLD_FAR_Y,
  difficultyConfig,
  type ActiveBag,
  type BagOutcome,
  type BagResult,
  type CornholeStatus,
  type Difficulty,
  type RestingBag,
  type ThrowPrediction,
} from './engine';

// ---------------------------------------------------------------------------------------
// Layout & projection constants
// ---------------------------------------------------------------------------------------

/** 逻辑舞台设计尺寸（等比缩放到可用区域并居中）。 */
export const STAGE_W = 640;
export const STAGE_H = 900;
/** 地平线在设计舞台里的 y（上方是天空，下方是草坪）。 */
export const GROUND_TOP = 250;
/** 投掷线（世界 y = 0）在设计舞台里的 y。 */
export const GROUND_BOTTOM = 860;
/** 透视：近处与最远处的缩放比例。 */
export const PERSP_NEAR = 1;
export const PERSP_FAR = 0.52;
/** 每个世界单位横向对应的设计像素。 */
export const WORLD_UNIT = 1.25;
/** 高度 z 的视觉抬升系数。 */
export const Z_LIFT = 0.9;

export const MIN_DRAG_PX = 10;
export const MIN_DRAG_POWER = 0.05;

const FONT_FAMILY =
  "system-ui, 'Segoe UI', 'PingFang SC', 'Hiragino Sans GB', 'Microsoft YaHei', 'Noto Sans SC', sans-serif";

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface CornholeLayout {
  w: number;
  h: number;
  dpr: number;
  compact: boolean;
  horizontal: boolean;
  /** 底部控制条悬浮在草坪两侧（矮横屏）。 */
  floating: boolean;
  hudH: number;
  controlsH: number;
  pad: number;
  /** HUD 与底部控制条之间的可用区域。 */
  stageArea: Rect;
  /** 等比缩放后的 640×900 逻辑舞台。 */
  stage: Rect;
  stageScale: number;
  horizonY: number;
  card: Rect;
  startRect: Rect;
  controls: Rect;
  floatingPanel: Rect | null;
  difficultyRects: Record<Difficulty, Rect>;
  powerBar: Rect;
  aimLabelX: number;
  powerLabelX: number;
  powerValueRight: number;
  contentX: number;
  contentW: number;
  dragSpan: number;
  /** 指针拖动位移到投掷参数的换算跨度（屏幕像素）。 */
}

export interface DragThrow {
  active: boolean;
  aim: number;
  power: number;
}

export interface Particle {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  life: number;
  maxLife: number;
  size: number;
  color: string;
  shape: 'dot' | 'spark' | 'ring';
  gravity: number;
}

export interface Floater {
  x: number;
  y: number;
  text: string;
  sub: string;
  color: string;
  life: number;
  maxLife: number;
}

export interface TrailPoint {
  x: number;
  y: number;
  z: number;
}

export interface DragVisual {
  startX: number;
  startY: number;
  x: number;
  y: number;
  active: boolean;
}

export type BannerTone = 'info' | 'score' | 'combo' | 'record' | 'miss';

export interface CornholeVisualState {
  status: CornholeStatus;
  paused: boolean;
  difficulty: Difficulty;
  wind: number;
  aim: number;
  power: number;
  hintMode: 'pointer' | 'key';
  bagsThrown: number;
  total: number;
  combo: number;
  bestCombo: number;
  holeCount: number;
  boardCount: number;
  missCount: number;
  best: number;
  newRecord: boolean;
  lastResult: BagResult | null;
  bags: readonly RestingBag[];
  activeBag: ActiveBag | null;
  preview: ThrowPrediction | null;
  drag: DragVisual | null;
  particles: readonly Particle[];
  floaters: readonly Floater[];
  trail: readonly TrailPoint[];
  bannerText: string;
  bannerTone: BannerTone;
  bannerLife: number;
  bannerMaxLife: number;
  timeMs: number;
  shakeX: number;
  shakeY: number;
  reducedMotion: boolean;
}

// ---------------------------------------------------------------------------------------
// Pure layout & input helpers
// ---------------------------------------------------------------------------------------

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function hashFraction(seed: number): number {
  const value = Math.sin(seed * 127.1 + 311.7) * 43758.5453;
  return value - Math.floor(value);
}

export function isPointInRect(rect: Rect, x: number, y: number): boolean {
  return x >= rect.x && x <= rect.x + rect.w && y >= rect.y && y <= rect.y + rect.h;
}

/**
 * 指针拖动 → 投掷参数：向上拖动蓄力（-dy），左右拖动瞄准（dx）。
 * 位移过短或蓄力低于阈值时 active 为 false（松手取消，不消耗沙包）。
 */
export function dragToThrow(dx: number, dy: number, span: number): DragThrow {
  const safeSpan = Number.isFinite(span) && span > 0 ? span : 1;
  const x = Number.isFinite(dx) ? dx : 0;
  const y = Number.isFinite(dy) ? dy : 0;
  const aim = clamp(x / safeSpan, -1, 1);
  const power = clamp(-y / safeSpan, 0, 1);
  const distance = Math.hypot(x, y);
  const active = distance >= MIN_DRAG_PX && power >= MIN_DRAG_POWER;
  return { active, aim, power };
}

export function computeLayout(width: number, height: number, dpr: number): CornholeLayout {
  const w = Math.max(1, width);
  const h = Math.max(1, height);
  const compact = w < 430 || h < 470;
  const horizontal = w > h * 1.25;
  const floating = horizontal && h < 500;
  const hudH = floating ? 40 : compact ? 46 : 58;
  const pad = compact ? 6 : 10;
  const controlsH = floating ? 0 : compact ? 76 : 92;

  const stageArea: Rect = floating
    ? { x: 0, y: hudH, w, h: Math.max(40, h - hudH) }
    : { x: 0, y: hudH, w, h: Math.max(40, h - hudH - controlsH) };
  const availW = Math.max(40, stageArea.w - pad * 2);
  const availH = Math.max(40, stageArea.h - pad * 2);
  const stageScale = Math.min(availW / STAGE_W, availH / STAGE_H);
  const stageW = STAGE_W * stageScale;
  const stageH = STAGE_H * stageScale;
  const stage: Rect = {
    x: stageArea.x + (stageArea.w - stageW) / 2,
    y: stageArea.y + (stageArea.h - stageH) / 2,
    w: stageW,
    h: stageH,
  };
  const horizonY = stage.y + (GROUND_TOP / STAGE_H) * stage.h;

  const cardW = Math.min(360, w - 24);
  const cardArea: Rect = floating
    ? { x: 0, y: hudH, w, h: Math.max(60, h - hudH - (pad + 46 + 8)) }
    : { x: 0, y: stageArea.y, w, h: stageArea.h };
  const cardH = Math.min(compact ? 256 : 286, Math.max(170, cardArea.h - 8));
  const cardX = (w - cardW) / 2;
  const cardY = cardArea.y + (cardArea.h - cardH) / 2;
  const card: Rect = { x: cardX, y: cardY, w: cardW, h: cardH };
  const tinyCard = cardH < 230;
  const buttonH = tinyCard ? 34 : cardH < 276 ? 38 : 42;
  const startRect: Rect = {
    x: cardX + 20,
    y: cardY + cardH - (tinyCard ? 12 : 14) - buttonH,
    w: cardW - 40,
    h: buttonH,
  };

  const contentW = floating ? Math.min(250, Math.max(190, w * 0.3)) : Math.min(w - 20, 560);
  const contentX = floating ? w - pad - contentW - 2 : (w - contentW) / 2;

  let controls: Rect;
  let floatingPanel: Rect | null = null;
  let difficultyRects: Record<Difficulty, Rect>;
  let powerBar: Rect;

  if (floating) {
    controls = { x: 0, y: h, w, h: 0 };
    const pillH = 26;
    const pillW = 60;
    const gap = 5;
    const x0 = pad + 2;
    const y0 = h - pad - pillH - 2;
    difficultyRects = {
      easy: { x: x0, y: y0, w: pillW, h: pillH },
      normal: { x: x0 + pillW + gap, y: y0, w: pillW, h: pillH },
      hard: { x: x0 + (pillW + gap) * 2, y: y0, w: pillW, h: pillH },
    };
    floatingPanel = { x: contentX, y: h - pad - 46 - 2, w: contentW, h: 46 };
    powerBar = {
      x: contentX + 34,
      y: floatingPanel.y + 11,
      w: Math.max(30, contentW - 34 - 38),
      h: 8,
    };
  } else {
    controls = { x: 0, y: h - controlsH, w, h: controlsH };
    const pillH = compact ? 24 : 28;
    const pillW = Math.min(compact ? 96 : 112, (contentW - 12) / 3);
    const groupW = pillW * 3 + 12;
    const groupX = contentX + (contentW - groupW) / 2;
    const pillY = controls.y + (compact ? 6 : 9);
    difficultyRects = {
      easy: { x: groupX, y: pillY, w: pillW, h: pillH },
      normal: { x: groupX + pillW + 6, y: pillY, w: pillW, h: pillH },
      hard: { x: groupX + (pillW + 6) * 2, y: pillY, w: pillW, h: pillH },
    };
    const barY = controls.y + (compact ? 38 : 47);
    const barH = compact ? 10 : 12;
    powerBar = {
      x: contentX + 122,
      y: barY,
      w: Math.max(30, contentW - 122 - 40),
      h: barH,
    };
  }

  const aimLabelX = floating ? contentX + 8 : contentX;
  const powerLabelX = floating ? contentX + 8 : contentX + 94;
  const powerValueRight = floating ? contentX + contentW - 8 : contentX + contentW;
  const dragSpan = clamp(Math.min(w, h) * 0.38, 100, 150);

  return {
    w,
    h,
    dpr,
    compact,
    horizontal,
    floating,
    hudH,
    controlsH,
    pad,
    stageArea,
    stage,
    stageScale,
    horizonY,
    card,
    startRect,
    controls,
    floatingPanel,
    difficultyRects,
    powerBar,
    aimLabelX,
    powerLabelX,
    powerValueRight,
    contentX,
    contentW,
    dragSpan,
  };
}

export interface ProjectedPoint {
  x: number;
  y: number;
  /** 该深度上 1 个世界单位对应的 CSS 像素。 */
  unit: number;
  /** 透视缩放系数（1 = 最近处）。 */
  perspective: number;
}

/** 世界坐标 → 画布 CSS 像素（透视投影：越远越小、越靠上；z 向上抬升）。 */
export function projectWorld(
  layout: CornholeLayout,
  worldX: number,
  worldY: number,
  worldZ = 0,
): ProjectedPoint {
  const k = layout.stage.w / STAGE_W;
  const t = clamp(worldY / WORLD_FAR_Y, 0, 1);
  const perspective = PERSP_NEAR + (PERSP_FAR - PERSP_NEAR) * t;
  const designX = STAGE_W / 2 + worldX * perspective * WORLD_UNIT;
  const groundY = GROUND_BOTTOM - (GROUND_BOTTOM - GROUND_TOP) * t;
  const designY = groundY - worldZ * perspective * WORLD_UNIT * Z_LIFT;
  return {
    x: layout.stage.x + designX * k,
    y: layout.stage.y + designY * k,
    unit: perspective * WORLD_UNIT * k,
    perspective,
  };
}

// ---------------------------------------------------------------------------------------
// Palette (original dusk-backyard theme)
// ---------------------------------------------------------------------------------------

const C = {
  skyTop: '#130e2b',
  skyMid: '#34204f',
  skyLow: '#83395c',
  skyGlow: '#e87a4b',
  sunCore: '#fff4cf',
  sunRim: '#ffb45e',
  hillFar: '#2a1c47',
  hillNear: '#1b1633',
  tree: '#120f26',
  lawnFar: '#5d6f43',
  lawnMid: '#35593b',
  lawnNear: '#132b22',
  lawnEdge: '#0c1f1b',
  woodLight: '#b07a48',
  wood: '#855532',
  woodDark: '#4f2f1c',
  woodEdge: '#3a2014',
  boardTop: '#f9e6ba',
  boardTopShade: '#e6c58b',
  boardCoral: '#e0674b',
  boardTeal: '#2f9f96',
  boardTealDeep: '#1f7d78',
  holeDark: '#140d15',
  holeEdge: '#33222f',
  rim: '#f8ecce',
  gold: '#ffd166',
  goldDeep: '#e0a53a',
  mint: '#6ee7d3',
  mintDeep: '#1f9e91',
  coral: '#ff8a70',
  coralDeep: '#d4563f',
  ink: '#fff4e2',
  muted: '#d7bcc7',
  dim: 'rgba(215, 188, 199, 0.62)',
  panel: 'rgba(18, 11, 30, 0.92)',
  panelSoft: 'rgba(22, 14, 36, 0.78)',
  panelEdge: 'rgba(255, 196, 140, 0.24)',
  shadow: 'rgba(8, 5, 16, 0.42)',
} as const;

interface BagPalette {
  light: string;
  dark: string;
  edge: string;
  stitch: string;
  patch: string;
}

const BAG_PALETTES: Record<'coral' | 'teal' | 'cream', BagPalette> = {
  coral: {
    light: '#ffa48c',
    dark: '#cb463d',
    edge: '#7a2620',
    stitch: '#ffe8cb',
    patch: '#ffe0a6',
  },
  teal: {
    light: '#63e6d5',
    dark: '#147b76',
    edge: '#0b4341',
    stitch: '#f1fffb',
    patch: '#ffe0a6',
  },
  cream: {
    light: '#fff1cc',
    dark: '#cb9a55',
    edge: '#77521f',
    stitch: '#fffaf0',
    patch: '#ff8a70',
  },
};

function bagPaletteFor(id: number): BagPalette {
  return id % 2 === 1 ? BAG_PALETTES.coral : BAG_PALETTES.teal;
}

const TONE_COLORS: Record<BannerTone, string> = {
  info: C.ink,
  score: C.mint,
  combo: C.gold,
  record: C.gold,
  miss: C.coral,
};

// ---------------------------------------------------------------------------------------
// Drawing primitives
// ---------------------------------------------------------------------------------------

function roundedRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  radius: number,
): void {
  const r = Math.min(radius, Math.abs(w) / 2, Math.abs(h) / 2);
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

/** 世界平面上的圆在透视投影后形成的闭合多边形路径。 */
function traceWorldCircle(
  ctx: CanvasRenderingContext2D,
  layout: CornholeLayout,
  cx: number,
  cy: number,
  radius: number,
  segments = 28,
): void {
  ctx.beginPath();
  for (let index = 0; index <= segments; index += 1) {
    const angle = (index / segments) * Math.PI * 2;
    const point = projectWorld(
      layout,
      cx + Math.cos(angle) * radius,
      cy + Math.sin(angle) * radius,
      0,
    );
    if (index === 0) ctx.moveTo(point.x, point.y);
    else ctx.lineTo(point.x, point.y);
  }
  ctx.closePath();
}

function traceWorldPolygon(
  ctx: CanvasRenderingContext2D,
  layout: CornholeLayout,
  points: readonly (readonly [number, number, number?])[],
): void {
  ctx.beginPath();
  points.forEach(([wx, wy, wz], index) => {
    const point = projectWorld(layout, wx, wy, wz ?? 0);
    if (index === 0) ctx.moveTo(point.x, point.y);
    else ctx.lineTo(point.x, point.y);
  });
  ctx.closePath();
}

function drawBagShape(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  radius: number,
  rotation: number,
  palette: BagPalette,
  alpha = 1,
): void {
  const r = Math.max(3, radius);
  const hw = r;
  const hh = r * 0.8;
  ctx.save();
  ctx.globalAlpha *= alpha;
  ctx.translate(x, y);
  ctx.rotate(rotation);

  // Pillow body.
  const body = ctx.createLinearGradient(-hw, -hh, hw, hh);
  body.addColorStop(0, palette.light);
  body.addColorStop(0.55, palette.light);
  body.addColorStop(0.56, palette.dark);
  body.addColorStop(1, palette.dark);
  roundedRectPath(ctx, -hw, -hh, hw * 2, hh * 2, r * 0.46);
  ctx.fillStyle = body;
  ctx.fill();
  ctx.strokeStyle = palette.edge;
  ctx.lineWidth = Math.max(1, r * 0.1);
  ctx.stroke();

  // Soft sheen on the lit half.
  ctx.save();
  roundedRectPath(ctx, -hw, -hh, hw * 2, hh * 2, r * 0.46);
  ctx.clip();
  const sheen = ctx.createLinearGradient(0, -hh, 0, hh * 0.2);
  sheen.addColorStop(0, 'rgba(255, 255, 255, 0.34)');
  sheen.addColorStop(1, 'rgba(255, 255, 255, 0)');
  ctx.fillStyle = sheen;
  ctx.fillRect(-hw, -hh, hw * 2, hh * 1.2);
  ctx.restore();

  // Stitched seam.
  roundedRectPath(ctx, -hw * 0.72, -hh * 0.7, hw * 1.44, hh * 1.4, r * 0.28);
  ctx.setLineDash([Math.max(2, r * 0.22), Math.max(1.6, r * 0.16)]);
  ctx.strokeStyle = palette.stitch;
  ctx.lineWidth = Math.max(0.9, r * 0.075);
  ctx.stroke();
  ctx.setLineDash([]);

  // Centre patch.
  const patch = r * 0.26;
  ctx.beginPath();
  ctx.moveTo(0, -patch);
  ctx.lineTo(patch, 0);
  ctx.lineTo(0, patch);
  ctx.lineTo(-patch, 0);
  ctx.closePath();
  ctx.fillStyle = palette.patch;
  ctx.fill();
  ctx.strokeStyle = palette.edge;
  ctx.lineWidth = Math.max(0.8, r * 0.055);
  ctx.stroke();

  ctx.restore();
}

// ---------------------------------------------------------------------------------------
// Backdrop: sunset sky, hills, trees, string lights, lawn
// ---------------------------------------------------------------------------------------

function drawBackdrop(
  ctx: CanvasRenderingContext2D,
  layout: CornholeLayout,
  state: CornholeVisualState,
): void {
  const { w, h, stage, horizonY } = layout;
  const k = stage.w / STAGE_W;

  // Sky gradient.
  const sky = ctx.createLinearGradient(0, 0, 0, horizonY);
  sky.addColorStop(0, C.skyTop);
  sky.addColorStop(0.42, C.skyMid);
  sky.addColorStop(0.78, C.skyLow);
  sky.addColorStop(1, C.skyGlow);
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, w, horizonY + 1);

  // Stars in the upper sky; twinkle is frozen for reduced-motion users.
  const twinkleTime = state.reducedMotion ? 0 : state.timeMs / 900;
  for (let index = 0; index < 30; index += 1) {
    const sx = hashFraction(index * 3.1 + 1) * w;
    const sy = hashFraction(index * 3.1 + 2) * horizonY * 0.58;
    const twinkle = state.reducedMotion ? 0.55 : 0.4 + 0.35 * Math.sin(twinkleTime + index * 1.7);
    const size = (0.7 + hashFraction(index * 5.3 + 3) * 1.1) * Math.max(0.7, k);
    ctx.globalAlpha = twinkle;
    ctx.fillStyle = index % 3 === 0 ? '#ffe7c2' : '#e8dcff';
    ctx.beginPath();
    ctx.arc(sx, sy, size, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;

  // Setting sun, anchored to the stage.
  const sunX = stage.x + 446 * k;
  const sunY = horizonY - 46 * k;
  const glowR = 170 * k;
  const glow = ctx.createRadialGradient(sunX, sunY, 6 * k, sunX, sunY, glowR);
  glow.addColorStop(0, 'rgba(255, 224, 160, 0.62)');
  glow.addColorStop(0.35, 'rgba(255, 150, 96, 0.26)');
  glow.addColorStop(1, 'rgba(255, 120, 90, 0)');
  ctx.fillStyle = glow;
  ctx.beginPath();
  ctx.arc(sunX, sunY, glowR, 0, Math.PI * 2);
  ctx.fill();

  const sunDisc = ctx.createRadialGradient(sunX - 8 * k, sunY - 8 * k, 2 * k, sunX, sunY, 36 * k);
  sunDisc.addColorStop(0, C.sunCore);
  sunDisc.addColorStop(0.6, '#ffd58c');
  sunDisc.addColorStop(1, C.sunRim);
  ctx.fillStyle = sunDisc;
  ctx.beginPath();
  ctx.arc(sunX, sunY, 33 * k, 0, Math.PI * 2);
  ctx.fill();

  // Thin cloud bands catching the sunset.
  ctx.fillStyle = 'rgba(255, 190, 140, 0.16)';
  for (let index = 0; index < 4; index += 1) {
    const cx = stage.x + (120 + index * 170 + hashFraction(index + 4) * 60) * k;
    const cy = horizonY - (70 + hashFraction(index + 9) * 70) * k;
    const cw = (70 + hashFraction(index + 2) * 70) * k;
    const ch = 7 * k;
    roundedRectPath(ctx, cx - cw / 2, cy - ch / 2, cw, ch, ch / 2);
    ctx.fill();
    roundedRectPath(ctx, cx - cw * 0.28, cy - ch * 1.3, cw * 0.52, ch, ch / 2);
    ctx.fill();
  }

  // Distant hills (draw across the full canvas so wide screens never show gaps).
  const wave = (x: number, base: number, amp: number, freq: number, phase: number): number =>
    horizonY - base * stage.h - amp * stage.h * Math.sin(((x - stage.x) / stage.w) * freq + phase);

  ctx.fillStyle = C.hillFar;
  ctx.beginPath();
  ctx.moveTo(0, horizonY + 4);
  for (let step = 0; step <= 24; step += 1) {
    const x = (step / 24) * w;
    ctx.lineTo(x, wave(x, 0.05, 0.03, 5.2, 0.8));
  }
  ctx.lineTo(w, horizonY + 4);
  ctx.closePath();
  ctx.fill();

  ctx.fillStyle = C.hillNear;
  ctx.beginPath();
  ctx.moveTo(0, horizonY + 4);
  for (let step = 0; step <= 24; step += 1) {
    const x = (step / 24) * w;
    ctx.lineTo(x, wave(x, 0.022, 0.02, 8.4, 2.3));
  }
  ctx.lineTo(w, horizonY + 4);
  ctx.closePath();
  ctx.fill();

  // Tree silhouettes left and right of the yard.
  const trees = [
    { dx: 16, s: 0.86 },
    { dx: 86, s: 0.62 },
    { dx: 560, s: 0.72 },
    { dx: 636, s: 1.0 },
  ];
  for (const tree of trees) {
    const tx = stage.x + tree.dx * k;
    const baseY = horizonY + 6 * k;
    const scale = tree.s * k;
    ctx.fillStyle = C.tree;
    ctx.fillRect(tx - 5 * scale, baseY - 66 * scale, 10 * scale, 70 * scale);
    const blobs: readonly (readonly [number, number, number])[] = [
      [0, -96, 38],
      [-26, -74, 28],
      [26, -74, 28],
      [-12, -116, 25],
      [14, -118, 24],
    ];
    for (const [bx, by, br] of blobs) {
      ctx.beginPath();
      ctx.arc(tx + bx * scale, baseY + by * scale, br * scale, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // Lawn.
  const lawn = ctx.createLinearGradient(0, horizonY, 0, h);
  lawn.addColorStop(0, C.lawnFar);
  lawn.addColorStop(0.28, C.lawnMid);
  lawn.addColorStop(0.72, '#21422f');
  lawn.addColorStop(1, C.lawnNear);
  ctx.fillStyle = lawn;
  ctx.fillRect(0, horizonY, w, Math.max(0, h - horizonY));

  // Warm light spilling from the horizon onto the grass.
  const spill = ctx.createLinearGradient(0, horizonY, 0, horizonY + Math.max(40, stage.h * 0.2));
  spill.addColorStop(0, 'rgba(255, 176, 112, 0.30)');
  spill.addColorStop(1, 'rgba(255, 176, 112, 0)');
  ctx.fillStyle = spill;
  ctx.fillRect(0, horizonY, w, Math.max(40, stage.h * 0.2));

  // Perspective mowing stripes converging to a vanishing point above the horizon.
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, horizonY, w, Math.max(0, h - horizonY));
  ctx.clip();
  const vpX = stage.x + stage.w * 0.5;
  const vpY = horizonY - stage.h * 0.18;
  const spread = 0.62;
  for (let band = -7; band < 7; band += 1) {
    const b0 = band * 0.42;
    const b1 = b0 + 0.42;
    const x0Top = vpX + b0 * (horizonY - vpY) * spread;
    const x1Top = vpX + b1 * (horizonY - vpY) * spread;
    const x0Bottom = vpX + b0 * (h - vpY) * spread;
    const x1Bottom = vpX + b1 * (h - vpY) * spread;
    ctx.beginPath();
    ctx.moveTo(x0Top, horizonY);
    ctx.lineTo(x1Top, horizonY);
    ctx.lineTo(x1Bottom, h);
    ctx.lineTo(x0Bottom, h);
    ctx.closePath();
    ctx.fillStyle = band % 2 === 0 ? 'rgba(255, 236, 178, 0.055)' : 'rgba(6, 22, 18, 0.07)';
    ctx.fill();
  }
  ctx.restore();

  // Fence along the horizon.
  ctx.strokeStyle = 'rgba(20, 16, 38, 0.85)';
  ctx.lineWidth = Math.max(1.4, 2.4 * k);
  ctx.beginPath();
  ctx.moveTo(0, horizonY + 6 * k);
  ctx.lineTo(w, horizonY + 6 * k);
  ctx.moveTo(0, horizonY + 15 * k);
  ctx.lineTo(w, horizonY + 15 * k);
  ctx.stroke();
  const postGap = Math.max(26, 46 * k);
  ctx.lineWidth = Math.max(2, 4 * k);
  for (let x = (stage.x % postGap) - postGap; x < w + postGap; x += postGap) {
    ctx.beginPath();
    ctx.moveTo(x, horizonY + 2 * k);
    ctx.lineTo(x, horizonY + 22 * k);
    ctx.stroke();
  }

  // String lights across the sky.
  drawStringLights(ctx, layout, state);
}

function drawStringLights(
  ctx: CanvasRenderingContext2D,
  layout: CornholeLayout,
  state: CornholeVisualState,
): void {
  const { stage } = layout;
  const k = stage.w / STAGE_W;
  const anchorY = stage.y + 2;
  const cables: readonly (readonly [number, number, number, number, number, number])[] = [
    [-320, 10, 320, 56, 960, 18],
    [-240, 44, 340, 44, 900, 56],
  ];
  const time = state.timeMs;
  for (const [x0, y0, cx, sag, x2, y2] of cables) {
    const p0 = { x: stage.x + x0 * k, y: anchorY + y0 * k };
    const pc = { x: stage.x + cx * k, y: anchorY + Math.max(y0, y2) * k + sag * k };
    const p2 = { x: stage.x + x2 * k, y: anchorY + y2 * k };

    ctx.strokeStyle = 'rgba(24, 16, 40, 0.9)';
    ctx.lineWidth = Math.max(1, 1.6 * k);
    ctx.beginPath();
    ctx.moveTo(p0.x, p0.y);
    ctx.quadraticCurveTo(pc.x, pc.y, p2.x, p2.y);
    ctx.stroke();

    const bulbCount = 13;
    for (let index = 1; index < bulbCount; index += 1) {
      const t = index / bulbCount;
      const inv = 1 - t;
      const bx = inv * inv * p0.x + 2 * inv * t * pc.x + t * t * p2.x;
      const by = inv * inv * p0.y + 2 * inv * t * pc.y + t * t * p2.y;
      const flicker = state.reducedMotion
        ? 0.85
        : 0.72 + 0.28 * Math.sin(time / 620 + index * 1.9 + cx);
      const halo = ctx.createRadialGradient(bx, by + 3 * k, 0, bx, by + 3 * k, 13 * k);
      halo.addColorStop(0, `rgba(255, 226, 160, ${(0.5 * flicker).toFixed(3)})`);
      halo.addColorStop(1, 'rgba(255, 226, 160, 0)');
      ctx.fillStyle = halo;
      ctx.beginPath();
      ctx.arc(bx, by + 3 * k, 13 * k, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = index % 3 === 0 ? '#ffd9a0' : '#ffe9c4';
      ctx.beginPath();
      ctx.arc(bx, by + 3.4 * k, Math.max(1.6, 2.8 * k), 0, Math.PI * 2);
      ctx.fill();
    }
  }
}

// ---------------------------------------------------------------------------------------
// Board, hole and ground markings
// ---------------------------------------------------------------------------------------

function drawThrowPad(ctx: CanvasRenderingContext2D, layout: CornholeLayout): void {
  const k = layout.stage.w / STAGE_W;
  // Pool of warm light around the thrower.
  traceWorldCircle(ctx, layout, THROW_ORIGIN_X, 14, 96, 28);
  ctx.fillStyle = 'rgba(255, 220, 150, 0.10)';
  ctx.fill();
  traceWorldCircle(ctx, layout, THROW_ORIGIN_X, 14, 96, 28);
  ctx.setLineDash([Math.max(4, 9 * k), Math.max(4, 7 * k)]);
  ctx.strokeStyle = 'rgba(255, 228, 176, 0.4)';
  ctx.lineWidth = Math.max(1.2, 2.2 * k);
  ctx.stroke();
  ctx.setLineDash([]);

  // Chalk throw line.
  const left = projectWorld(layout, -235, 0, 0);
  const right = projectWorld(layout, 235, 0, 0);
  ctx.strokeStyle = 'rgba(255, 242, 214, 0.42)';
  ctx.lineWidth = Math.max(1.2, 2.2 * k);
  ctx.setLineDash([Math.max(5, 10 * k), Math.max(5, 9 * k)]);
  ctx.beginPath();
  ctx.moveTo(left.x, left.y);
  ctx.lineTo(right.x, right.y);
  ctx.stroke();
  ctx.setLineDash([]);
}

function drawBoard(ctx: CanvasRenderingContext2D, layout: CornholeLayout): void {
  const k = layout.stage.w / STAGE_W;
  const frame = 18;
  const outerHalf = BOARD_HALF_WIDTH + frame;
  const outerNear = BOARD_NEAR_Y - frame;
  const outerFar = BOARD_FAR_Y + frame;
  const frontDrop = 34;

  // Ground shadow under the whole board.
  ctx.save();
  ctx.translate(4 * k, 9 * k);
  traceWorldPolygon(ctx, layout, [
    [-outerHalf - 4, outerNear],
    [outerHalf + 4, outerNear],
    [outerHalf + 4, outerFar],
    [-outerHalf - 4, outerFar],
  ]);
  ctx.fillStyle = 'rgba(6, 4, 14, 0.4)';
  ctx.fill();
  ctx.restore();

  // Front thickness face.
  const nearLeft = projectWorld(layout, -outerHalf, outerNear, 0);
  const nearRight = projectWorld(layout, outerHalf, outerNear, 0);
  const lowerLeft = projectWorld(layout, -outerHalf, outerNear, -frontDrop);
  const lowerRight = projectWorld(layout, outerHalf, outerNear, -frontDrop);
  ctx.beginPath();
  ctx.moveTo(nearLeft.x, nearLeft.y);
  ctx.lineTo(nearRight.x, nearRight.y);
  ctx.lineTo(lowerRight.x, lowerRight.y);
  ctx.lineTo(lowerLeft.x, lowerLeft.y);
  ctx.closePath();
  const face = ctx.createLinearGradient(0, nearLeft.y, 0, lowerLeft.y);
  face.addColorStop(0, '#6b4326');
  face.addColorStop(0.55, C.woodDark);
  face.addColorStop(1, '#321b10');
  ctx.fillStyle = face;
  ctx.fill();
  ctx.strokeStyle = C.woodEdge;
  ctx.lineWidth = Math.max(1, 1.4 * k);
  ctx.stroke();
  // Front lip highlight.
  ctx.strokeStyle = 'rgba(255, 214, 160, 0.28)';
  ctx.lineWidth = Math.max(1, 1.6 * k);
  ctx.beginPath();
  ctx.moveTo(nearLeft.x, nearLeft.y + 1.5 * k);
  ctx.lineTo(nearRight.x, nearRight.y + 1.5 * k);
  ctx.stroke();

  // Wooden frame (outer top face).
  traceWorldPolygon(ctx, layout, [
    [-outerHalf, outerNear],
    [outerHalf, outerNear],
    [outerHalf, outerFar],
    [-outerHalf, outerFar],
  ]);
  const frameFill = ctx.createLinearGradient(0, nearLeft.y, 0, projectWorld(layout, 0, outerFar).y);
  frameFill.addColorStop(0, C.woodLight);
  frameFill.addColorStop(0.5, C.wood);
  frameFill.addColorStop(1, '#6a4227');
  ctx.fillStyle = frameFill;
  ctx.fill();
  ctx.strokeStyle = C.woodEdge;
  ctx.lineWidth = Math.max(1, 1.6 * k);
  ctx.stroke();

  // Painted playing surface.
  const surface: readonly (readonly [number, number])[] = [
    [-BOARD_HALF_WIDTH, BOARD_NEAR_Y],
    [BOARD_HALF_WIDTH, BOARD_NEAR_Y],
    [BOARD_HALF_WIDTH, BOARD_FAR_Y],
    [-BOARD_HALF_WIDTH, BOARD_FAR_Y],
  ];
  traceWorldPolygon(ctx, layout, surface);
  const topFill = ctx.createLinearGradient(
    0,
    nearLeft.y,
    0,
    projectWorld(layout, 0, BOARD_FAR_Y).y,
  );
  topFill.addColorStop(0, C.boardTopShade);
  topFill.addColorStop(0.45, C.boardTop);
  topFill.addColorStop(1, '#f3dcab');
  ctx.fillStyle = topFill;
  ctx.fill();

  ctx.save();
  traceWorldPolygon(ctx, layout, surface);
  ctx.clip();

  // Painted border band.
  traceWorldPolygon(ctx, layout, [
    [-BOARD_HALF_WIDTH + 13, BOARD_NEAR_Y + 13],
    [BOARD_HALF_WIDTH - 13, BOARD_NEAR_Y + 13],
    [BOARD_HALF_WIDTH - 13, BOARD_FAR_Y - 13],
    [-BOARD_HALF_WIDTH + 13, BOARD_FAR_Y - 13],
  ]);
  ctx.strokeStyle = 'rgba(224, 103, 75, 0.78)';
  ctx.lineWidth = Math.max(2, 8 * k);
  ctx.stroke();

  // Plank seams.
  ctx.strokeStyle = 'rgba(140, 96, 52, 0.22)';
  ctx.lineWidth = Math.max(1, 1.2 * k);
  for (const seamX of [-60, 60]) {
    const a = projectWorld(layout, seamX, BOARD_NEAR_Y + 4, 0);
    const b = projectWorld(layout, seamX, BOARD_FAR_Y - 4, 0);
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
    ctx.stroke();
  }

  // Painted target rings around the hole.
  traceWorldCircle(ctx, layout, HOLE_X, HOLE_Y, 158, 32);
  ctx.fillStyle = 'rgba(47, 159, 150, 0.13)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(31, 125, 120, 0.45)';
  ctx.lineWidth = Math.max(1.2, 2.6 * k);
  ctx.stroke();

  traceWorldCircle(ctx, layout, HOLE_X, HOLE_Y, 112, 32);
  ctx.fillStyle = 'rgba(47, 159, 150, 0.2)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(31, 125, 120, 0.5)';
  ctx.lineWidth = Math.max(1.2, 2.4 * k);
  ctx.stroke();

  // Painted point labels (in front of the hole, toward the thrower).
  const label3 = projectWorld(layout, 0, HOLE_Y - 172, 0);
  const label1 = projectWorld(layout, 0, BOARD_NEAR_Y + 74, 0);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = 'rgba(31, 125, 120, 0.78)';
  ctx.font = `800 ${Math.max(11, Math.round(30 * label3.unit))}px ${FONT_FAMILY}`;
  ctx.fillText('3', label3.x, label3.y);
  ctx.fillStyle = 'rgba(224, 103, 75, 0.72)';
  ctx.font = `800 ${Math.max(10, Math.round(26 * label1.unit))}px ${FONT_FAMILY}`;
  ctx.fillText('1', label1.x, label1.y);

  // Diagonal sheen across the painted surface.
  const nearPoint = projectWorld(layout, -BOARD_HALF_WIDTH, BOARD_NEAR_Y, 0);
  const farPoint = projectWorld(layout, BOARD_HALF_WIDTH, BOARD_FAR_Y, 0);
  const sheen = ctx.createLinearGradient(nearPoint.x, nearPoint.y, farPoint.x, farPoint.y);
  sheen.addColorStop(0, 'rgba(255, 255, 255, 0.16)');
  sheen.addColorStop(0.4, 'rgba(255, 255, 255, 0.02)');
  sheen.addColorStop(1, 'rgba(255, 255, 255, 0.1)');
  ctx.fillStyle = sheen;
  traceWorldPolygon(ctx, layout, surface);
  ctx.fill();
  ctx.restore();

  // Surface outline.
  traceWorldPolygon(ctx, layout, surface);
  ctx.strokeStyle = 'rgba(255, 246, 222, 0.6)';
  ctx.lineWidth = Math.max(1, 1.3 * k);
  ctx.stroke();
}

function drawHole(
  ctx: CanvasRenderingContext2D,
  layout: CornholeLayout,
  difficulty: Difficulty,
): void {
  const k = layout.stage.w / STAGE_W;
  const holeRadius = difficultyConfig(difficulty).holeRadius;
  const center = projectWorld(layout, HOLE_X, HOLE_Y, 0);
  const rx = holeRadius * center.unit;

  // Outer painted groove ring.
  traceWorldCircle(ctx, layout, HOLE_X, HOLE_Y, holeRadius + 10, 32);
  ctx.strokeStyle = 'rgba(255, 209, 102, 0.5)';
  ctx.lineWidth = Math.max(1.2, 2.2 * k);
  ctx.stroke();

  traceWorldCircle(ctx, layout, HOLE_X, HOLE_Y, holeRadius + 4, 32);
  ctx.strokeStyle = 'rgba(110, 64, 34, 0.35)';
  ctx.lineWidth = Math.max(2, 5 * k);
  ctx.stroke();

  // Dark opening.
  traceWorldCircle(ctx, layout, HOLE_X, HOLE_Y, holeRadius, 32);
  const holeFill = ctx.createRadialGradient(
    center.x - rx * 0.2,
    center.y - rx * 0.28,
    rx * 0.1,
    center.x,
    center.y,
    rx * 1.05,
  );
  holeFill.addColorStop(0, '#2a1d2a');
  holeFill.addColorStop(0.55, C.holeDark);
  holeFill.addColorStop(1, '#08050b');
  ctx.fillStyle = holeFill;
  ctx.fill();

  // Rim.
  traceWorldCircle(ctx, layout, HOLE_X, HOLE_Y, holeRadius, 32);
  ctx.strokeStyle = C.rim;
  ctx.lineWidth = Math.max(1.4, 3 * k);
  ctx.stroke();

  // Inner depth lip.
  traceWorldCircle(ctx, layout, HOLE_X, HOLE_Y, holeRadius * 0.9, 32);
  ctx.strokeStyle = 'rgba(255, 232, 196, 0.16)';
  ctx.lineWidth = Math.max(1, 1.6 * k);
  ctx.stroke();
}

// ---------------------------------------------------------------------------------------
// Windsock
// ---------------------------------------------------------------------------------------

function drawWindsock(
  ctx: CanvasRenderingContext2D,
  layout: CornholeLayout,
  state: CornholeVisualState,
): void {
  const k = layout.stage.w / STAGE_W;
  const base = projectWorld(layout, -268, 950, 0);
  const top = projectWorld(layout, -268, 950, 126);
  const wind = state.wind;
  const strength = Math.abs(wind);
  const dir = wind >= 0 ? 1 : -1;

  // Pole.
  ctx.strokeStyle = '#dbc8b2';
  ctx.lineWidth = Math.max(1.6, 2.6 * k);
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(base.x, base.y);
  ctx.lineTo(top.x, top.y);
  ctx.stroke();
  ctx.fillStyle = '#dbc8b2';
  ctx.beginPath();
  ctx.arc(top.x, top.y, Math.max(1.8, 3 * k), 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = 'rgba(18, 12, 28, 0.5)';
  ctx.beginPath();
  ctx.ellipse(base.x + 2 * k, base.y + 1.5 * k, 9 * k, 3.4 * k, 0, 0, Math.PI * 2);
  ctx.fill();

  if (strength < 0.03) {
    // Windless: the streamer hangs limply.
    ctx.strokeStyle = 'rgba(255, 226, 180, 0.7)';
    ctx.lineWidth = Math.max(2.4, 5 * k);
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(top.x + 2 * k, top.y + 2 * k);
    ctx.quadraticCurveTo(top.x + 7 * k, top.y + 16 * k, top.x + 3 * k, top.y + 30 * k);
    ctx.stroke();
  } else {
    // Fluttering streamer pointing downwind.
    const len = (16 + strength * 92) * k;
    const w0 = Math.max(3.2, 5.6 * k);
    const w1 = Math.max(1, 1.4 * k);
    const flutter = state.reducedMotion
      ? 0
      : Math.sin(state.timeMs / 150) * 3.4 * k * (0.4 + strength);
    const droop = (8 + (1 - strength) * 14) * k;
    const tipX = top.x + dir * len;
    const tipY = top.y + droop + flutter;
    const midX = top.x + dir * len * 0.5;
    const midY = top.y + droop * 0.18 + flutter * 0.45;

    ctx.beginPath();
    ctx.moveTo(top.x, top.y - w0);
    ctx.quadraticCurveTo(midX, midY - w0 * 0.85, tipX, tipY - w1);
    ctx.lineTo(tipX, tipY + w1);
    ctx.quadraticCurveTo(midX, midY + w0 * 0.55, top.x, top.y + w0);
    ctx.closePath();
    const sock = ctx.createLinearGradient(top.x, top.y, tipX, tipY);
    sock.addColorStop(0, '#ff9a78');
    sock.addColorStop(0.55, '#ffcf7a');
    sock.addColorStop(1, '#ffe7b0');
    ctx.fillStyle = sock;
    ctx.fill();
    ctx.strokeStyle = 'rgba(110, 46, 30, 0.55)';
    ctx.lineWidth = Math.max(0.8, 1.2 * k);
    ctx.stroke();

    // Banding stripes on the streamer.
    ctx.strokeStyle = 'rgba(255, 250, 236, 0.55)';
    ctx.lineWidth = Math.max(0.8, 1.4 * k);
    for (const ratio of [0.32, 0.62]) {
      const bx = top.x + dir * len * ratio;
      const by = top.y + droop * ratio * 0.6 + flutter * ratio;
      ctx.beginPath();
      ctx.moveTo(bx, by - w0 * 0.62);
      ctx.lineTo(bx, by + w0 * 0.5);
      ctx.stroke();
    }
  }

  // Badge above the pole: "无风" / "风 → 2级".
  const label = formatWindBadge(wind);
  const badgeW = 72;
  const badgeH = 22;
  const bx = clamp(top.x - badgeW / 2, 6, layout.w - badgeW - 6);
  const by = top.y - badgeH - 12 * k - Math.max(4, 6 * k);
  roundedRectPath(ctx, bx, by, badgeW, badgeH, badgeH / 2);
  ctx.fillStyle = 'rgba(18, 11, 30, 0.82)';
  ctx.fill();
  ctx.strokeStyle = strength < 0.03 ? 'rgba(110, 231, 211, 0.45)' : 'rgba(255, 209, 102, 0.55)';
  ctx.lineWidth = 1.2;
  ctx.stroke();
  ctx.fillStyle = strength < 0.03 ? C.mint : C.gold;
  ctx.font = `700 10.5px ${FONT_FAMILY}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(label, bx + badgeW / 2, by + badgeH / 2 + 0.5);
}

export function formatWindBadge(wind: number): string {
  const safe = Number.isFinite(wind) ? wind : 0;
  const strength = Math.abs(safe);
  if (strength < 0.03) return '无风';
  const level = clamp(Math.ceil(strength * 5), 1, 5);
  return safe > 0 ? `风 → ${level}级` : `风 ← ${level}级`;
}

// ---------------------------------------------------------------------------------------
// Bags, trail, active bag
// ---------------------------------------------------------------------------------------

function drawInHoleBags(
  ctx: CanvasRenderingContext2D,
  layout: CornholeLayout,
  state: CornholeVisualState,
): void {
  const holeBags = state.bags.filter((bag) => bag.inHole);
  if (holeBags.length === 0) return;
  const config = difficultyConfig(state.difficulty);
  const center = projectWorld(layout, HOLE_X, HOLE_Y, 0);
  const radiusPx = Math.max(4, config.holeRadius * 0.78 * center.unit);

  ctx.save();
  traceWorldCircle(ctx, layout, HOLE_X, HOLE_Y, config.holeRadius * 0.94, 28);
  ctx.clip();
  for (const bag of holeBags) {
    const angle = hashFraction(bag.id * 3.7 + 1) * Math.PI * 2;
    const distance = hashFraction(bag.id * 5.9 + 2) * radiusPx * 0.32;
    const rotation = (hashFraction(bag.id * 7.3 + 5) - 0.5) * 0.7;
    drawBagShape(
      ctx,
      center.x + Math.cos(angle) * distance,
      center.y + Math.sin(angle) * distance * 0.55,
      radiusPx,
      rotation,
      bagPaletteFor(bag.id),
      0.94,
    );
  }
  // Darken slightly so the bags read as sitting inside the hole.
  traceWorldCircle(ctx, layout, HOLE_X, HOLE_Y, config.holeRadius * 0.94, 28);
  ctx.fillStyle = 'rgba(14, 8, 20, 0.22)';
  ctx.fill();
  ctx.restore();
}

function drawRestingBags(
  ctx: CanvasRenderingContext2D,
  layout: CornholeLayout,
  state: CornholeVisualState,
): void {
  const bags = [...state.bags].filter((bag) => !bag.inHole).sort((a, b) => b.y - a.y);
  for (const bag of bags) {
    const pos = projectWorld(layout, bag.x, bag.y, 0);
    const r = Math.max(4, BAG_RADIUS * pos.unit);
    const rotation = (hashFraction(bag.id * 7.3 + 5) - 0.5) * 0.7;

    // Contact shadow.
    ctx.save();
    ctx.globalAlpha = 0.34;
    ctx.fillStyle = '#0b0714';
    ctx.beginPath();
    ctx.ellipse(pos.x + r * 0.1, pos.y + r * 0.34, r * 1.04, r * 0.52, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    drawBagShape(ctx, pos.x, pos.y, r, rotation, bagPaletteFor(bag.id), 1);
  }
}

function drawTrail(
  ctx: CanvasRenderingContext2D,
  layout: CornholeLayout,
  trail: readonly TrailPoint[],
): void {
  if (trail.length < 2) return;
  const k = layout.stage.w / STAGE_W;
  for (let index = 0; index < trail.length; index += 1) {
    const point = trail[index];
    if (!point) continue;
    const pos = projectWorld(layout, point.x, point.y, point.z);
    const fraction = index / trail.length;
    const radius = Math.max(1.4, (3 + fraction * 5) * k);
    ctx.globalAlpha = 0.08 + fraction * 0.3;
    ctx.fillStyle = '#ffe6b8';
    ctx.beginPath();
    ctx.arc(pos.x, pos.y, radius, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;
}

function drawActiveBag(
  ctx: CanvasRenderingContext2D,
  layout: CornholeLayout,
  state: CornholeVisualState,
): void {
  const bag = state.activeBag;
  if (!bag) return;
  const pos = projectWorld(layout, bag.x, bag.y, bag.z);
  const ground = projectWorld(layout, bag.x, bag.y, 0);
  const r = Math.max(4, BAG_RADIUS * pos.unit);

  // Ground shadow: smaller and fainter when the bag is high in the air.
  const shrink = 1 / (1 + Math.max(0, bag.z) * 0.0042);
  const shadowAlpha = clamp(0.4 * shrink, 0.08, 0.4);
  ctx.save();
  ctx.globalAlpha = shadowAlpha;
  ctx.fillStyle = '#080512';
  ctx.beginPath();
  ctx.ellipse(
    ground.x + r * 0.12 * shrink,
    ground.y + r * 0.2 * shrink,
    r * 1.02 * shrink,
    r * 0.54 * shrink,
    0,
    0,
    Math.PI * 2,
  );
  ctx.fill();
  ctx.restore();

  const wobble = state.reducedMotion ? 0 : Math.sin(state.timeMs / 90) * 0.12;
  drawBagShape(ctx, pos.x, pos.y, r, wobble, bagPaletteFor(bag.id), 1);
}

/** 投掷者身旁剩余的沙包堆。 */
function drawBagPile(
  ctx: CanvasRenderingContext2D,
  layout: CornholeLayout,
  state: CornholeVisualState,
): void {
  if (state.status === 'idle' || state.status === 'finished') return;
  const remaining = Math.max(0, BAGS_PER_ROUND - state.bagsThrown);
  if (remaining <= 0) return;
  const base = projectWorld(layout, -150, 16, 0);
  const k = layout.stage.w / STAGE_W;
  const r = Math.max(4, BAG_RADIUS * base.unit * 0.52);
  const columns = 2;
  for (let index = 0; index < remaining; index += 1) {
    const col = index % columns;
    const row = Math.floor(index / columns);
    const x = base.x + (col - 0.5) * r * 1.5 + (row % 2) * r * 0.16;
    const y = base.y - row * r * 0.68;
    ctx.save();
    ctx.globalAlpha = 0.3;
    ctx.fillStyle = '#080512';
    ctx.beginPath();
    ctx.ellipse(x, y + r * 0.42, r * 1.02, r * 0.45, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
    const rotation = (hashFraction(index * 4.3 + 2) - 0.5) * 0.5;
    drawBagShape(ctx, x, y, r, rotation, bagPaletteFor(state.bagsThrown + index + 1), 0.96);
  }
  // Small label.
  ctx.fillStyle = 'rgba(255, 240, 214, 0.72)';
  ctx.font = `700 ${Math.max(8.5, 9.5 * k + 3)}px ${FONT_FAMILY}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  ctx.fillText(`剩余 ${remaining}`, base.x, base.y + r * 1.25 + 2);
}

// ---------------------------------------------------------------------------------------
// Aim guide, prediction and drag overlay
// ---------------------------------------------------------------------------------------

function outcomeColor(outcome: BagOutcome): string {
  if (outcome === 'hole') return C.gold;
  if (outcome === 'board') return C.mint;
  return C.coral;
}

function outcomeLabel(outcome: BagOutcome, points: number): string {
  if (outcome === 'hole') return `进洞 +${points}`;
  if (outcome === 'board') return `上板 +${points}`;
  return '脱靶';
}

export function formatAimLabel(aim: number): string {
  const safe = clamp(Number.isFinite(aim) ? aim : 0, -1, 1);
  if (Math.abs(safe) < 0.04) return '居中';
  const percent = Math.round(Math.abs(safe) * 100);
  return safe < 0 ? `偏左 ${percent}%` : `偏右 ${percent}%`;
}

function drawGhostBag(
  ctx: CanvasRenderingContext2D,
  layout: CornholeLayout,
  state: CornholeVisualState,
): void {
  const pos = projectWorld(layout, THROW_ORIGIN_X, THROW_ORIGIN_Y, 0);
  const r = Math.max(5, BAG_RADIUS * pos.unit);
  const bob = state.reducedMotion ? 0 : Math.abs(Math.sin(state.timeMs / 520)) * 3.5;
  const pulse = state.reducedMotion ? 0.5 : 0.42 + Math.sin(state.timeMs / 360) * 0.16;

  // Pulsing ring on the mat.
  ctx.save();
  ctx.strokeStyle = `rgba(255, 209, 102, ${pulse.toFixed(3)})`;
  ctx.lineWidth = Math.max(1.4, r * 0.14);
  ctx.beginPath();
  ctx.ellipse(pos.x, pos.y + r * 0.36, r * (1.42 + pulse * 0.12), r * 0.62, 0, 0, Math.PI * 2);
  ctx.stroke();
  ctx.restore();

  // Shadow.
  ctx.save();
  ctx.globalAlpha = 0.32;
  ctx.fillStyle = '#080512';
  ctx.beginPath();
  ctx.ellipse(pos.x + r * 0.1, pos.y + r * 0.38, r * 1.04, r * 0.52, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  const tilt = clamp(state.aim * 0.3, -0.3, 0.3);
  drawBagShape(ctx, pos.x, pos.y - bob, r, tilt, BAG_PALETTES.cream, 1);
}

function drawAimGuide(
  ctx: CanvasRenderingContext2D,
  layout: CornholeLayout,
  state: CornholeVisualState,
): void {
  if (state.status !== 'aiming' || state.paused) return;
  drawGhostBag(ctx, layout, state);

  const k = layout.stage.w / STAGE_W;
  const origin = projectWorld(layout, THROW_ORIGIN_X, THROW_ORIGIN_Y, 0);

  if (state.preview) {
    const preview = state.preview;
    const points = preview.trajectory;
    const step = points.length > 64 ? 2 : 1;
    // Dashed flight arc: dotted path sampled from the real physics.
    for (let index = 2; index < points.length; index += step) {
      const point = points[index];
      if (!point) continue;
      const pos = projectWorld(layout, point.x, point.y, point.z);
      const fraction = index / points.length;
      const radius = Math.max(1.4, (2.4 + fraction * 2.2) * k + 0.6);
      ctx.globalAlpha = 0.28 + fraction * 0.5;
      ctx.fillStyle = '#fff0cf';
      ctx.beginPath();
      ctx.arc(pos.x, pos.y, radius, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;

    // Landing contact marker.
    const landing = projectWorld(layout, preview.landing.x, preview.landing.y, 0);
    ctx.strokeStyle = 'rgba(255, 240, 207, 0.55)';
    ctx.lineWidth = Math.max(1, 1.4 * k);
    ctx.beginPath();
    ctx.arc(landing.x, landing.y, Math.max(3, 4.5 * k), 0, Math.PI * 2);
    ctx.stroke();

    // Predicted rest marker with outcome colour.
    const tone = outcomeColor(preview.outcome);
    const rest = projectWorld(layout, preview.rest.x, preview.rest.y, 0);
    const markerR = Math.max(7, BAG_RADIUS * rest.unit * 0.95);
    ctx.save();
    ctx.setLineDash([Math.max(3, 5 * k), Math.max(3, 4 * k)]);
    ctx.strokeStyle = tone;
    ctx.lineWidth = Math.max(1.5, 2.4 * k);
    ctx.beginPath();
    ctx.arc(rest.x, rest.y, markerR, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = tone;
    ctx.beginPath();
    ctx.arc(rest.x, rest.y, Math.max(2, 2.6 * k), 0, Math.PI * 2);
    ctx.fill();

    // Label.
    const label = outcomeLabel(preview.outcome, preview.basePoints);
    ctx.font = `800 ${layout.compact ? 11 : 12.5}px ${FONT_FAMILY}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'bottom';
    ctx.lineWidth = Math.max(2.5, 3.4 * k);
    ctx.strokeStyle = 'rgba(16, 10, 26, 0.82)';
    ctx.strokeText(label, rest.x, rest.y - markerR - Math.max(4, 6 * k));
    ctx.fillStyle = tone;
    ctx.fillText(label, rest.x, rest.y - markerR - Math.max(4, 6 * k));
    ctx.restore();
  } else {
    // No assist: show the initial throw direction and power length only.
    const angle = state.aim * AIM_MAX_ANGLE;
    const length = 250 + 250 * clamp(state.power, 0, 1);
    const end = projectWorld(
      layout,
      THROW_ORIGIN_X + Math.sin(angle) * length,
      THROW_ORIGIN_Y + Math.cos(angle) * length,
      0,
    );
    ctx.save();
    ctx.setLineDash([Math.max(4, 7 * k), Math.max(4, 6 * k)]);
    ctx.strokeStyle = 'rgba(255, 240, 214, 0.62)';
    ctx.lineWidth = Math.max(1.6, 2.6 * k);
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(origin.x, origin.y - BAG_RADIUS * origin.unit * 0.4);
    ctx.lineTo(end.x, end.y);
    ctx.stroke();
    ctx.setLineDash([]);

    // Arrowhead.
    const dx = end.x - origin.x;
    const dy = end.y - origin.y;
    const len = Math.hypot(dx, dy) || 1;
    const ux = dx / len;
    const uy = dy / len;
    const head = Math.max(7, 11 * k);
    ctx.fillStyle = 'rgba(255, 240, 214, 0.82)';
    ctx.beginPath();
    ctx.moveTo(end.x + ux * head, end.y + uy * head);
    ctx.lineTo(end.x - uy * head * 0.55, end.y + ux * head * 0.55);
    ctx.lineTo(end.x + uy * head * 0.55, end.y - ux * head * 0.55);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }
}

function drawDragOverlay(
  ctx: CanvasRenderingContext2D,
  layout: CornholeLayout,
  state: CornholeVisualState,
): void {
  const drag = state.drag;
  if (!drag) return;
  const k = layout.stage.w / STAGE_W;
  const tone = drag.active ? C.gold : 'rgba(255, 240, 214, 0.55)';
  ctx.save();
  ctx.lineCap = 'round';
  ctx.strokeStyle = 'rgba(16, 10, 26, 0.5)';
  ctx.lineWidth = Math.max(5, 7 * k);
  ctx.beginPath();
  ctx.moveTo(drag.startX, drag.startY);
  ctx.lineTo(drag.x, drag.y);
  ctx.stroke();
  ctx.strokeStyle = tone;
  ctx.lineWidth = Math.max(2.4, 3.4 * k);
  ctx.beginPath();
  ctx.moveTo(drag.startX, drag.startY);
  ctx.lineTo(drag.x, drag.y);
  ctx.stroke();

  ctx.fillStyle = 'rgba(18, 11, 30, 0.7)';
  ctx.beginPath();
  ctx.arc(drag.startX, drag.startY, Math.max(8, 12 * k), 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = tone;
  ctx.lineWidth = 1.6;
  ctx.stroke();

  ctx.fillStyle = tone;
  ctx.beginPath();
  ctx.arc(drag.x, drag.y, Math.max(4.5, 6.5 * k), 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

// ---------------------------------------------------------------------------------------
// Particles, floaters, banner
// ---------------------------------------------------------------------------------------

function drawParticles(
  ctx: CanvasRenderingContext2D,
  layout: CornholeLayout,
  particles: readonly Particle[],
): void {
  for (const particle of particles) {
    const pos = projectWorld(layout, particle.x, particle.y, particle.z);
    const fraction = clamp(particle.life / particle.maxLife, 0, 1);
    const radius = Math.max(1.1, particle.size * pos.unit);
    ctx.globalAlpha = fraction;
    ctx.fillStyle = particle.color;
    if (particle.shape === 'ring') {
      ctx.strokeStyle = particle.color;
      ctx.lineWidth = Math.max(1.2, radius * 0.28);
      ctx.beginPath();
      ctx.arc(pos.x, pos.y, radius * (1.6 - fraction * 1.1), 0, Math.PI * 2);
      ctx.stroke();
    } else if (particle.shape === 'spark') {
      const stretch = Math.max(1.6, radius * 1.9);
      ctx.beginPath();
      ctx.moveTo(pos.x - stretch, pos.y);
      ctx.lineTo(pos.x + stretch, pos.y);
      ctx.moveTo(pos.x, pos.y - stretch * 0.8);
      ctx.lineTo(pos.x, pos.y + stretch * 0.8);
      ctx.strokeStyle = particle.color;
      ctx.lineWidth = Math.max(1, radius * 0.55);
      ctx.stroke();
    } else {
      ctx.beginPath();
      ctx.arc(pos.x, pos.y, radius, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  ctx.globalAlpha = 1;
}

function drawFloaters(
  ctx: CanvasRenderingContext2D,
  layout: CornholeLayout,
  state: CornholeVisualState,
): void {
  const baseSize = layout.compact ? 16 : 19;
  for (const floater of state.floaters) {
    const pos = projectWorld(layout, floater.x, floater.y, 0);
    const fraction = clamp(floater.life / floater.maxLife, 0, 1);
    const rise = state.reducedMotion ? 0 : (1 - fraction) * (layout.compact ? 26 : 34);
    const alpha = Math.min(1, fraction * 2.2);
    const x = clamp(pos.x, 34, layout.w - 34);
    const y = clamp(
      pos.y - rise - 12,
      layout.stageArea.y + 16,
      layout.stageArea.y + layout.stageArea.h - 16,
    );
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';
    ctx.font = `900 ${baseSize}px ${FONT_FAMILY}`;
    ctx.lineWidth = 4;
    ctx.strokeStyle = 'rgba(16, 10, 26, 0.8)';
    ctx.strokeText(floater.text, x, y);
    ctx.fillStyle = floater.color;
    ctx.fillText(floater.text, x, y);
    if (floater.sub) {
      ctx.font = `700 ${layout.compact ? 10.5 : 12}px ${FONT_FAMILY}`;
      ctx.lineWidth = 3;
      ctx.strokeText(floater.sub, x, y + baseSize * 0.86);
      ctx.fillStyle = 'rgba(255, 244, 226, 0.95)';
      ctx.fillText(floater.sub, x, y + baseSize * 0.86);
    }
    ctx.restore();
  }
}

function drawBanner(
  ctx: CanvasRenderingContext2D,
  layout: CornholeLayout,
  state: CornholeVisualState,
): void {
  if (state.bannerLife <= 0 || !state.bannerText) return;
  const fraction = clamp(state.bannerLife / Math.max(1, state.bannerMaxLife), 0, 1);
  const alpha = Math.min(1, fraction * 2.4);
  const tone = TONE_COLORS[state.bannerTone];
  const fontSize = layout.compact ? 12 : 14;
  const height = fontSize + 14;
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.font = `800 ${fontSize}px ${FONT_FAMILY}`;
  const width = Math.min(layout.w - 24, ctx.measureText(state.bannerText).width + 28);
  const x = (layout.w - width) / 2;
  const y = layout.stage.y + 8;
  roundedRectPath(ctx, x, y, width, height, height / 2);
  ctx.fillStyle = 'rgba(18, 11, 30, 0.86)';
  ctx.fill();
  ctx.strokeStyle = tone;
  ctx.lineWidth = 1.2;
  ctx.stroke();
  ctx.fillStyle = tone;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(state.bannerText, layout.w / 2, y + height / 2 + 0.5);
  ctx.restore();
}

// ---------------------------------------------------------------------------------------
// HUD, controls, overlays
// ---------------------------------------------------------------------------------------

function drawPill(
  ctx: CanvasRenderingContext2D,
  rect: Rect,
  label: string,
  active: boolean,
  accent: string,
): void {
  roundedRectPath(ctx, rect.x, rect.y, rect.w, rect.h, rect.h / 2);
  ctx.fillStyle = active ? accent : 'rgba(255, 255, 255, 0.06)';
  ctx.fill();
  ctx.strokeStyle = active ? accent : 'rgba(215, 188, 199, 0.3)';
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.fillStyle = active ? '#1a1020' : C.ink;
  ctx.font = `700 ${Math.max(10, Math.min(13, rect.h * 0.46))}px ${FONT_FAMILY}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(label, rect.x + rect.w / 2, rect.y + rect.h / 2 + 0.5);
}

function drawMeter(
  ctx: CanvasRenderingContext2D,
  rect: Rect,
  fraction: number,
  fill: string | CanvasGradient,
  track = 'rgba(255, 255, 255, 0.09)',
): void {
  roundedRectPath(ctx, rect.x, rect.y, rect.w, rect.h, rect.h / 2);
  ctx.fillStyle = track;
  ctx.fill();
  const clamped = clamp(fraction, 0, 1);
  const width = clamped * rect.w;
  if (width > 1) {
    roundedRectPath(ctx, rect.x, rect.y, Math.max(rect.h, width), rect.h, rect.h / 2);
    ctx.fillStyle = fill;
    ctx.fill();
  }
}

function drawHud(
  ctx: CanvasRenderingContext2D,
  layout: CornholeLayout,
  state: CornholeVisualState,
): void {
  const { w, hudH } = layout;
  const config = difficultyConfig(state.difficulty);
  const gradient = ctx.createLinearGradient(0, 0, 0, hudH);
  gradient.addColorStop(0, 'rgba(18, 11, 32, 0.96)');
  gradient.addColorStop(1, 'rgba(18, 11, 30, 0.8)');
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, w, hudH);
  ctx.strokeStyle = C.panelEdge;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(0, hudH - 0.5);
  ctx.lineTo(w, hudH - 0.5);
  ctx.stroke();

  const remaining = Math.max(0, BAGS_PER_ROUND - state.bagsThrown);
  const stats = [
    { label: '本局得分', value: String(state.total), color: C.gold },
    {
      label: '连击',
      value: state.combo >= 2 ? `×${state.combo}` : state.combo === 1 ? '×1' : '—',
      color: state.combo >= 2 ? C.coral : C.ink,
    },
    { label: '剩余', value: String(remaining), color: C.ink },
    { label: '最佳', value: state.best > 0 ? String(state.best) : '—', color: C.mint },
  ];

  if (w < 520) {
    stats.forEach((stat, index) => {
      const centerX = (w / 4) * (index + 0.5);
      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';
      ctx.fillStyle = C.muted;
      ctx.font = `600 9px ${FONT_FAMILY}`;
      ctx.fillText(stat.label, centerX, 6);
      ctx.fillStyle = stat.color;
      ctx.font = `800 ${hudH < 44 ? 16 : 18}px ${FONT_FAMILY}`;
      ctx.textBaseline = 'alphabetic';
      ctx.fillText(stat.value, centerX, hudH - 7);
    });
    return;
  }

  // Title block.
  const logoX = 20;
  const logoY = hudH / 2;
  const titleScale = hudH < 50 ? 0.82 : 1;
  ctx.save();
  ctx.translate(logoX, logoY);
  ctx.scale(titleScale, titleScale);
  ctx.beginPath();
  ctx.arc(0, 0, 12, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(255, 209, 102, 0.14)';
  ctx.fill();
  ctx.strokeStyle = C.gold;
  ctx.lineWidth = 1.5;
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(2, -1, 4.2, 0, Math.PI * 2);
  ctx.fillStyle = '#1a1020';
  ctx.fill();
  ctx.strokeStyle = 'rgba(255, 209, 102, 0.8)';
  ctx.lineWidth = 1.2;
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(-5, 4.5, 4, 0, Math.PI * 2);
  ctx.fillStyle = C.coral;
  ctx.fill();
  ctx.restore();

  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = C.ink;
  ctx.font = `800 ${hudH < 50 ? 14 : 16}px ${FONT_FAMILY}`;
  ctx.fillText('沙包投准', logoX + (hudH < 50 ? 18 : 22), hudH / 2 - 1);
  ctx.fillStyle = C.muted;
  ctx.font = `600 ${hudH < 50 ? 8.5 : 10}px ${FONT_FAMILY}`;
  ctx.fillText(
    `${config.label} · 8 袋 · 洞 3 分 / 板 1 分`,
    logoX + (hudH < 50 ? 18 : 22),
    hudH / 2 + (hudH < 50 ? 11 : 14),
  );

  const blockW = hudH < 50 ? 74 : 84;
  const startX = w - 16 - blockW * stats.length;
  stats.forEach((stat, index) => {
    const x = startX + index * blockW;
    ctx.textAlign = 'left';
    ctx.fillStyle = C.muted;
    ctx.font = `600 ${hudH < 50 ? 8.5 : 9.5}px ${FONT_FAMILY}`;
    ctx.fillText(stat.label, x, hudH / 2 - (hudH < 50 ? 6 : 9));
    ctx.fillStyle = stat.color;
    ctx.font = `800 ${hudH < 50 ? 17 : 20}px ${FONT_FAMILY}`;
    ctx.fillText(stat.value, x, hudH / 2 + (hudH < 50 ? 12 : 13));
  });
}

function hintTextFor(state: CornholeVisualState): string {
  if (state.status === 'flying') return '沙包飞行中…';
  if (state.status === 'result' && state.lastResult) {
    const result = state.lastResult;
    if (result.outcome === 'miss') return `脱靶 · 总分 ${result.total}`;
    const bonus = result.comboBonus > 0 ? ` · 连击 ×${result.combo} +${result.comboBonus}` : '';
    const tag = result.outcome === 'hole' ? '进洞' : '上板';
    return `${tag} +${result.points}${bonus} · 总分 ${result.total}`;
  }
  if (state.status !== 'aiming') {
    return state.status === 'finished' ? '点击或按空格再来一局' : '选择难度后开始比赛';
  }
  if (state.drag) return '向上拖动蓄力 · 左右拖动瞄准 · 松手投掷';
  return state.hintMode === 'key'
    ? '← → 瞄准 · ↑ ↓ 力度 · 空格投掷 · R 重开'
    : '按住拖动：左右瞄准 · 向上蓄力 · 松手投掷';
}

function powerFillColor(state: CornholeVisualState): string | CanvasGradient {
  if (state.status === 'flying') return C.coral;
  if (state.status === 'result' && state.lastResult) {
    return outcomeColor(state.lastResult.outcome);
  }
  return C.gold;
}

function drawControls(
  ctx: CanvasRenderingContext2D,
  layout: CornholeLayout,
  state: CornholeVisualState,
): void {
  const config = difficultyConfig(state.difficulty);

  if (layout.floating) {
    // Difficulty pills at the bottom-left.
    for (const id of DIFFICULTY_IDS) {
      drawPill(
        ctx,
        layout.difficultyRects[id],
        difficultyConfig(id).shortLabel,
        id === state.difficulty,
        C.gold,
      );
    }
    // Power panel at the bottom-right.
    const panel = layout.floatingPanel;
    if (panel) {
      roundedRectPath(ctx, panel.x, panel.y, panel.w, panel.h, 12);
      ctx.fillStyle = 'rgba(18, 11, 30, 0.86)';
      ctx.fill();
      ctx.strokeStyle = C.panelEdge;
      ctx.lineWidth = 1;
      ctx.stroke();

      ctx.textBaseline = 'middle';
      ctx.textAlign = 'left';
      ctx.fillStyle = C.muted;
      ctx.font = `700 9.5px ${FONT_FAMILY}`;
      ctx.fillText('力度', panel.x + 9, layout.powerBar.y + layout.powerBar.h / 2);
      drawMeter(ctx, layout.powerBar, state.power, powerFillColor(state));
      ctx.textAlign = 'right';
      ctx.fillStyle = C.ink;
      ctx.font = `800 10px ${FONT_FAMILY}`;
      ctx.fillText(
        `${Math.round(clamp(state.power, 0, 1) * 100)}%`,
        panel.x + panel.w - 8,
        layout.powerBar.y + layout.powerBar.h / 2,
      );

      ctx.textAlign = 'left';
      ctx.fillStyle = C.gold;
      ctx.font = `700 9px ${FONT_FAMILY}`;
      const aimLabel =
        state.status === 'aiming' ? `瞄准 ${formatAimLabel(state.aim)}` : config.label;
      ctx.fillText(aimLabel, panel.x + 9, panel.y + panel.h - 10);
      ctx.textAlign = 'right';
      ctx.fillStyle = C.muted;
      ctx.font = `600 8.5px ${FONT_FAMILY}`;
      const shortHint =
        state.status === 'aiming'
          ? '拖动蓄力 · 松手投掷'
          : state.status === 'flying'
            ? '飞行中…'
            : state.status === 'result' && state.lastResult
              ? outcomeLabel(state.lastResult.outcome, state.lastResult.points)
              : '';
      ctx.fillText(shortHint, panel.x + panel.w - 8, panel.y + panel.h - 10);
    }
    return;
  }

  const { w, h, controlsH } = layout;
  const panelY = h - controlsH;
  const compact = layout.compact;
  const gradient = ctx.createLinearGradient(0, panelY, 0, h);
  gradient.addColorStop(0, 'rgba(18, 11, 32, 0.92)');
  gradient.addColorStop(1, 'rgba(13, 8, 24, 0.97)');
  ctx.fillStyle = gradient;
  ctx.fillRect(0, panelY, w, controlsH);
  ctx.strokeStyle = C.panelEdge;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(0, panelY + 0.5);
  ctx.lineTo(w, panelY + 0.5);
  ctx.stroke();

  // Difficulty pills.
  for (const id of DIFFICULTY_IDS) {
    drawPill(
      ctx,
      layout.difficultyRects[id],
      difficultyConfig(id).shortLabel,
      id === state.difficulty,
      C.gold,
    );
  }

  // Aim + power row.
  const rowY = layout.powerBar.y + layout.powerBar.h / 2;
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  ctx.fillStyle = C.muted;
  ctx.font = `700 ${compact ? 9 : 10}px ${FONT_FAMILY}`;
  ctx.fillText('瞄准', layout.aimLabelX, rowY);
  ctx.fillStyle = C.gold;
  ctx.font = `700 ${compact ? 9.5 : 10.5}px ${FONT_FAMILY}`;
  ctx.fillText(formatAimLabel(state.aim), layout.aimLabelX + (compact ? 22 : 24), rowY);

  ctx.fillStyle = C.muted;
  ctx.font = `700 ${compact ? 9 : 10}px ${FONT_FAMILY}`;
  ctx.fillText('力度', layout.powerLabelX, rowY);
  drawMeter(ctx, layout.powerBar, state.power, powerFillColor(state));
  ctx.textAlign = 'right';
  ctx.fillStyle = C.ink;
  ctx.font = `800 ${compact ? 9.5 : 10.5}px ${FONT_FAMILY}`;
  ctx.fillText(`${Math.round(clamp(state.power, 0, 1) * 100)}%`, layout.powerValueRight, rowY);

  // Hint line.
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = C.muted;
  ctx.font = `600 ${compact ? 9.5 : 10.5}px ${FONT_FAMILY}`;
  ctx.fillText(hintTextFor(state), w / 2, panelY + controlsH - (compact ? 13 : 15));
}

function drawButton(
  ctx: CanvasRenderingContext2D,
  rect: Rect,
  label: string,
  accent: 'gold' | 'mint',
  compact: boolean,
): void {
  roundedRectPath(ctx, rect.x, rect.y, rect.w, rect.h, 12);
  const gradient = ctx.createLinearGradient(rect.x, rect.y, rect.x, rect.y + rect.h);
  if (accent === 'gold') {
    gradient.addColorStop(0, '#ffe08a');
    gradient.addColorStop(1, '#e7a233');
  } else {
    gradient.addColorStop(0, '#8af2e0');
    gradient.addColorStop(1, '#23a696');
  }
  ctx.fillStyle = gradient;
  ctx.fill();
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.35)';
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.fillStyle = '#1b1022';
  ctx.font = `800 ${compact ? 15 : 16}px ${FONT_FAMILY}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(label, rect.x + rect.w / 2, rect.y + rect.h / 2 + 0.5);
}

function drawEmblem(ctx: CanvasRenderingContext2D, x: number, y: number, scale: number): void {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(-0.1);
  ctx.scale(scale, scale);
  // Mini board.
  roundedRectPath(ctx, -34, -22, 68, 44, 8);
  ctx.fillStyle = '#8c5a34';
  ctx.fill();
  ctx.strokeStyle = '#4d2e1c';
  ctx.lineWidth = 2;
  ctx.stroke();
  roundedRectPath(ctx, -27, -17, 54, 34, 5);
  ctx.fillStyle = C.boardTop;
  ctx.fill();
  ctx.strokeStyle = 'rgba(224, 103, 75, 0.7)';
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(12, -3, 8.5, 0, Math.PI * 2);
  ctx.fillStyle = '#1c121c';
  ctx.fill();
  ctx.strokeStyle = C.gold;
  ctx.lineWidth = 2;
  ctx.stroke();
  // Mini bag resting on the board.
  ctx.rotate(0.28);
  ctx.fillStyle = C.coral;
  roundedRectPath(ctx, -27, 3, 21, 15, 6);
  ctx.fill();
  ctx.strokeStyle = '#7a2620';
  ctx.lineWidth = 1.4;
  ctx.stroke();
  ctx.fillStyle = '#ffe8cb';
  ctx.beginPath();
  ctx.arc(-16.5, 10.5, 2.2, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function drawOverlay(
  ctx: CanvasRenderingContext2D,
  layout: CornholeLayout,
  state: CornholeVisualState,
): void {
  const dim = (): void => {
    const area = layout.stageArea;
    ctx.fillStyle = 'rgba(12, 7, 22, 0.62)';
    ctx.fillRect(area.x, area.y, area.w, area.h);
  };

  if (state.paused) {
    dim();
    const cx = layout.w / 2;
    const cy = layout.stageArea.y + layout.stageArea.h / 2;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = C.ink;
    ctx.font = `800 ${layout.compact ? 24 : 30}px ${FONT_FAMILY}`;
    ctx.fillText('已暂停', cx, cy - 12);
    ctx.fillStyle = C.muted;
    ctx.font = `600 ${layout.compact ? 11 : 13}px ${FONT_FAMILY}`;
    ctx.fillText('使用顶部工具栏继续比赛', cx, cy + 18);
    return;
  }

  if (state.status !== 'idle' && state.status !== 'finished') return;
  dim();

  const { card } = layout;
  const config = difficultyConfig(state.difficulty);
  const tiny = card.h < 230;
  const cc = !tiny && (card.w < 330 || card.h < 276);
  const centerX = card.x + card.w / 2;
  const top = card.y;
  const buttonCompact = layout.startRect.h < 36;

  roundedRectPath(ctx, card.x, card.y, card.w, card.h, tiny ? 16 : 18);
  ctx.fillStyle = 'rgba(20, 12, 34, 0.95)';
  ctx.fill();
  ctx.strokeStyle =
    state.status === 'finished' && state.newRecord ? C.gold : 'rgba(255, 209, 102, 0.34)';
  ctx.lineWidth = 1.3;
  ctx.stroke();

  if (state.status === 'idle') {
    if (tiny) {
      drawEmblem(ctx, centerX, top + 24, 0.58);
      ctx.textAlign = 'center';
      ctx.textBaseline = 'alphabetic';
      ctx.fillStyle = C.ink;
      ctx.font = `800 19px ${FONT_FAMILY}`;
      ctx.fillText('沙包投准', centerX, top + 53);
      ctx.fillStyle = C.gold;
      ctx.font = `700 9.5px ${FONT_FAMILY}`;
      ctx.fillText(`${config.label} · ${config.blurb}`, centerX, top + 69);
      ctx.fillStyle = C.muted;
      ctx.font = `600 9px ${FONT_FAMILY}`;
      ctx.fillText('洞内 3 分 · 板上 1 分 · 连击最高 +3', centerX, top + 86);
      ctx.fillText('按住拖动瞄准蓄力，松手投掷', centerX, top + 101);
      ctx.fillStyle = state.best > 0 ? C.gold : C.muted;
      ctx.font = `700 9px ${FONT_FAMILY}`;
      ctx.fillText(
        state.best > 0
          ? `${config.label}历史最佳 ${state.best} 分`
          : '本难度还没有纪录，投出第一袋吧',
        centerX,
        top + 117,
      );
      drawButton(ctx, layout.startRect, '开始比赛', 'gold', buttonCompact);
      return;
    }

    drawEmblem(ctx, centerX, top + (cc ? 36 : 42), cc ? 0.82 : 0.95);

    ctx.textAlign = 'center';
    ctx.textBaseline = 'alphabetic';
    ctx.fillStyle = C.ink;
    ctx.font = `800 ${cc ? 22 : 26}px ${FONT_FAMILY}`;
    ctx.fillText('沙包投准', centerX, top + (cc ? 84 : 96));

    ctx.fillStyle = C.gold;
    ctx.font = `700 ${cc ? 10.5 : 11.5}px ${FONT_FAMILY}`;
    ctx.fillText(`${config.label} · ${config.blurb}`, centerX, top + (cc ? 104 : 118));

    ctx.fillStyle = C.muted;
    ctx.font = `600 ${cc ? 10 : 11}px ${FONT_FAMILY}`;
    ctx.fillText('洞内 3 分 · 板上 1 分 · 连击最高 +3', centerX, top + (cc ? 128 : 144));
    ctx.fillText('按住拖动：左右瞄准，向上蓄力，松手投掷', centerX, top + (cc ? 146 : 162));
    ctx.fillStyle = C.dim;
    ctx.font = `600 ${cc ? 9.5 : 10.5}px ${FONT_FAMILY}`;
    ctx.fillText('键盘 ← → 瞄准 · ↑ ↓ 力度 · 空格投掷', centerX, top + (cc ? 162 : 178));

    ctx.fillStyle = state.best > 0 ? C.gold : C.muted;
    ctx.font = `700 ${cc ? 10 : 11}px ${FONT_FAMILY}`;
    ctx.fillText(
      state.best > 0
        ? `${config.label}历史最佳 ${state.best} 分`
        : '本难度还没有纪录，投出第一袋吧',
      centerX,
      top + (cc ? 182 : 200),
    );

    drawButton(ctx, layout.startRect, '开始比赛', 'gold', layout.startRect.h < 40);
    return;
  }

  // Finished summary.
  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = C.muted;
  ctx.font = `700 ${tiny ? 9.5 : cc ? 10.5 : 11.5}px ${FONT_FAMILY}`;
  ctx.fillText('本局结束', centerX, top + (tiny ? 14 : cc ? 24 : 28));

  const scoreY = top + (tiny ? 46 : cc ? 62 : 78);
  ctx.fillStyle = state.newRecord ? C.gold : C.ink;
  ctx.font = `900 ${tiny ? 30 : cc ? 38 : 46}px ${FONT_FAMILY}`;
  const scoreText = String(state.total);
  ctx.fillText(scoreText, centerX - 9, scoreY);
  const scoreWidth = ctx.measureText(scoreText).width;
  ctx.fillStyle = state.newRecord ? C.gold : C.mint;
  ctx.font = `700 ${tiny ? 11 : cc ? 12 : 13}px ${FONT_FAMILY}`;
  ctx.fillText('分', centerX - 9 + scoreWidth / 2 + 9, scoreY);

  if (state.newRecord) {
    const badgeW = tiny ? 56 : 64;
    const badgeH = tiny ? 18 : 20;
    const badgeX = centerX - badgeW / 2;
    const badgeY = top + (tiny ? 52 : cc ? 70 : 90);
    roundedRectPath(ctx, badgeX, badgeY, badgeW, badgeH, badgeH / 2);
    ctx.fillStyle = 'rgba(255, 209, 102, 0.16)';
    ctx.fill();
    ctx.strokeStyle = C.gold;
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.fillStyle = C.gold;
    ctx.font = `800 ${tiny ? 9 : 10}px ${FONT_FAMILY}`;
    ctx.textBaseline = 'middle';
    ctx.fillText('新纪录', centerX, badgeY + badgeH / 2);
    ctx.textBaseline = 'alphabetic';
  }

  const line1Y = top + (tiny ? 92 : cc ? 122 : 146);
  ctx.fillStyle = C.ink;
  ctx.font = `600 ${tiny ? 9.5 : cc ? 10.5 : 11.5}px ${FONT_FAMILY}`;
  ctx.fillText(
    `进洞 ${state.holeCount} · 上板 ${state.boardCount} · 脱靶 ${state.missCount}`,
    centerX,
    line1Y,
  );
  ctx.fillStyle = C.muted;
  ctx.font = `600 ${tiny ? 9 : cc ? 10 : 11}px ${FONT_FAMILY}`;
  ctx.fillText(
    `最高连击 ×${state.bestCombo} · ${config.label}最佳 ${state.best} 分`,
    centerX,
    line1Y + (tiny ? 15 : cc ? 19 : 22),
  );

  drawButton(ctx, layout.startRect, '再来一局', state.newRecord ? 'gold' : 'mint', buttonCompact);
}

// ---------------------------------------------------------------------------------------
// Entry point
// ---------------------------------------------------------------------------------------

export function drawScene(
  ctx: CanvasRenderingContext2D,
  layout: CornholeLayout,
  state: CornholeVisualState,
): void {
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, Math.round(layout.w * layout.dpr), Math.round(layout.h * layout.dpr));
  const dpr = layout.dpr || 1;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

  drawBackdrop(ctx, layout, state);

  const shaking = state.shakeX !== 0 || state.shakeY !== 0;
  ctx.save();
  if (shaking) ctx.translate(state.shakeX, state.shakeY);

  drawThrowPad(ctx, layout);
  drawBoard(ctx, layout);
  drawHole(ctx, layout, state.difficulty);
  drawInHoleBags(ctx, layout, state);
  drawWindsock(ctx, layout, state);
  drawTrail(ctx, layout, state.trail);
  drawRestingBags(ctx, layout, state);
  drawBagPile(ctx, layout, state);
  drawActiveBag(ctx, layout, state);
  drawAimGuide(ctx, layout, state);
  drawParticles(ctx, layout, state.particles);
  drawFloaters(ctx, layout, state);
  ctx.restore();

  drawDragOverlay(ctx, layout, state);
  drawBanner(ctx, layout, state);
  drawHud(ctx, layout, state);
  drawOverlay(ctx, layout, state);
  drawControls(ctx, layout, state);
}
