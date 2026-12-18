/**
 * 叠叠高（stacking-tower）— Canvas 2D 场景绘制。
 *
 * 原创的「晚霞 → 暮色 → 夜空 → 极光」主题：随着塔越叠越高，天空从黄昏晚霞渐变到
 * 繁星与极光；云朵、星点与远山带视差滚动，塔底石台与地面随镜头上升离开画面。
 * 积木是 8 色循环的圆角渐变块，带顶部高光、铆钉与完美对齐的菱形宝石标记；裁切时
 * 由 Game 层生成碎块粒子，完美对齐有金色光环与屏震。
 *
 * 所有画面都由 Canvas 几何 + 中文系统字体绘制，不引用任何外部图片或字体资源。
 * 世界坐标 → 画布 CSS 像素的换算集中在 computeLayout / cameraTargetFor /
 * worldToScreenX / worldToScreenY / blockScreenRect，HUD、遮罩与按钮直接在 CSS 像素里
 * 按容器尺寸自适应布局，由 Game 层负责 DPR 缩放。
 */

import {
  BASE_WIDTH,
  BLOCK_HEIGHT,
  DIFFICULTY_IDS,
  FALL_DISTANCE,
  FIELD_WIDTH,
  MEDALS,
  comboMultiplierFor,
  difficultyConfig,
  formatMultiplier,
  formatScore,
  medalForHeight,
  nextMedalForHeight,
  type BestRecord,
  type Difficulty,
  type MedalDef,
  type RunSummary,
  type StackingEngine,
} from './engine';

// ---------------------------------------------------------------------------------------
// Layout constants
// ---------------------------------------------------------------------------------------

const FONT_FAMILY =
  "system-ui, 'Segoe UI', 'PingFang SC', 'Hiragino Sans GB', 'Microsoft YaHei', 'Noto Sans SC', sans-serif";
const TAU = Math.PI * 2;

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface StackingLayout {
  w: number;
  h: number;
  dpr: number;
  compact: boolean;
  horizontal: boolean;
  short: boolean;
  hudH: number;
  controlsH: number;
  pad: number;
  playArea: Rect;
  /** 1 个世界单位对应的 CSS 像素。 */
  pxPerUnit: number;
  fieldLeft: number;
  fieldWidthPx: number;
  fieldRight: number;
  /** 镜头未滚动时地面线（世界高度 0）的画布 y。 */
  groundBaseY: number;
  /** 镜头跟随塔顶时，活动积木底边停留的画布 y。 */
  anchorY: number;
  difficultyRects: Record<Difficulty, Rect>;
  controls: Rect;
  card: Rect;
  cardTiny: boolean;
  primaryButton: Rect;
}

// ---------------------------------------------------------------------------------------
// Color helpers
// ---------------------------------------------------------------------------------------

interface Rgb {
  r: number;
  g: number;
  b: number;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return clamp(value, 0, 1);
}

function parseHex(hex: string): Rgb {
  const clean = hex.replace('#', '');
  const expanded =
    clean.length === 3
      ? clean
          .split('')
          .map((char) => char + char)
          .join('')
      : clean;
  const value = Number.parseInt(expanded, 16);
  if (!Number.isFinite(value) || expanded.length !== 6) return { r: 0, g: 0, b: 0 };
  return { r: (value >> 16) & 255, g: (value >> 8) & 255, b: value & 255 };
}

function rgbStr(color: Rgb): string {
  return `rgb(${Math.round(color.r)}, ${Math.round(color.g)}, ${Math.round(color.b)})`;
}

function rgbaStr(color: Rgb, alpha: number): string {
  return `rgba(${Math.round(color.r)}, ${Math.round(color.g)}, ${Math.round(color.b)}, ${clamp01(
    alpha,
  ).toFixed(3)})`;
}

function mixRgb(a: Rgb, b: Rgb, t: number): Rgb {
  const f = clamp01(t);
  return {
    r: a.r + (b.r - a.r) * f,
    g: a.g + (b.g - a.g) * f,
    b: a.b + (b.b - a.b) * f,
  };
}

/** 两个 #rrggbb 颜色按 t（0→a，1→b）混合，返回 rgb(...) 字符串。 */
export function mixColor(a: string, b: string, t: number): string {
  return rgbStr(mixRgb(parseHex(a), parseHex(b), t));
}

// ---------------------------------------------------------------------------------------
// Sky palette (dusk → twilight → night → aurora)
// ---------------------------------------------------------------------------------------

interface SkyKey {
  t: number;
  top: string;
  mid: string;
  low: string;
  glow: string;
  hillFar: string;
  hillNear: string;
  ground: string;
  groundDeep: string;
  cloud: string;
  sun: string;
  star: number;
  aurora: number;
}

const SKY_KEYS: readonly SkyKey[] = [
  {
    t: 0,
    top: '#1c1747',
    mid: '#5a2e72',
    low: '#b84a78',
    glow: '#ff9e6e',
    hillFar: '#3b2360',
    hillNear: '#221845',
    ground: '#171130',
    groundDeep: '#0c0a1e',
    cloud: '#ffb08a',
    sun: '#ffd98f',
    star: 0,
    aurora: 0,
  },
  {
    t: 0.35,
    top: '#111848',
    mid: '#332d7a',
    low: '#7a4596',
    glow: '#ff8a86',
    hillFar: '#2b245c',
    hillNear: '#17143c',
    ground: '#100e2a',
    groundDeep: '#080718',
    cloud: '#e39ac0',
    sun: '#ffc6a0',
    star: 0.45,
    aurora: 0.12,
  },
  {
    t: 0.7,
    top: '#060b26',
    mid: '#131c54',
    low: '#263a88',
    glow: '#6f86e8',
    hillFar: '#182050',
    hillNear: '#0c1134',
    ground: '#090d24',
    groundDeep: '#050718',
    cloud: '#8ea0e0',
    sun: '#dfe8ff',
    star: 0.9,
    aurora: 0.5,
  },
  {
    t: 1,
    top: '#030716',
    mid: '#0a1c42',
    low: '#10455c',
    glow: '#58e2c2',
    hillFar: '#0b2844',
    hillNear: '#071628',
    ground: '#061020',
    groundDeep: '#030811',
    cloud: '#8ff0dc',
    sun: '#e8fff8',
    star: 1,
    aurora: 0.95,
  },
];

export interface SkyPalette {
  top: Rgb;
  mid: Rgb;
  low: Rgb;
  glow: Rgb;
  hillFar: Rgb;
  hillNear: Rgb;
  ground: Rgb;
  groundDeep: Rgb;
  cloud: Rgb;
  sun: Rgb;
  star: number;
  aurora: number;
}

/** 高度 → 天空进度 0…1（40 层时进入完整的极光夜空）。 */
export function skyProgressFor(height: number): number {
  if (!Number.isFinite(height)) return 0;
  return clamp01(Math.max(0, height) / 40);
}

/** 按进度插值出当前天空色板。 */
export function skyPaletteAt(t: number): SkyPalette {
  const tt = clamp01(Number.isFinite(t) ? t : 0);
  let lower = SKY_KEYS[0];
  let upper = SKY_KEYS[SKY_KEYS.length - 1];
  for (let index = 0; index < SKY_KEYS.length - 1; index += 1) {
    const a = SKY_KEYS[index];
    const b = SKY_KEYS[index + 1];
    if (tt >= a.t && tt <= b.t) {
      lower = a;
      upper = b;
      break;
    }
  }
  const span = upper.t - lower.t;
  const f = span > 0 ? clamp01((tt - lower.t) / span) : 0;
  return {
    top: mixRgb(parseHex(lower.top), parseHex(upper.top), f),
    mid: mixRgb(parseHex(lower.mid), parseHex(upper.mid), f),
    low: mixRgb(parseHex(lower.low), parseHex(upper.low), f),
    glow: mixRgb(parseHex(lower.glow), parseHex(upper.glow), f),
    hillFar: mixRgb(parseHex(lower.hillFar), parseHex(upper.hillFar), f),
    hillNear: mixRgb(parseHex(lower.hillNear), parseHex(upper.hillNear), f),
    ground: mixRgb(parseHex(lower.ground), parseHex(upper.ground), f),
    groundDeep: mixRgb(parseHex(lower.groundDeep), parseHex(upper.groundDeep), f),
    cloud: mixRgb(parseHex(lower.cloud), parseHex(upper.cloud), f),
    sun: mixRgb(parseHex(lower.sun), parseHex(upper.sun), f),
    star: lower.star + (upper.star - lower.star) * f,
    aurora: lower.aurora + (upper.aurora - lower.aurora) * f,
  };
}

// ---------------------------------------------------------------------------------------
// Block palettes
// ---------------------------------------------------------------------------------------

export interface LayerPalette {
  light: string;
  main: string;
  dark: string;
  glow: string;
}

const FOUNDATION_PALETTE: LayerPalette = {
  light: '#6d68b5',
  main: '#423c86',
  dark: '#221d52',
  glow: '#7ff0ff',
};

const LAYER_PALETTES: readonly LayerPalette[] = [
  { light: '#a78bfa', main: '#7c5cff', dark: '#4a34c4', glow: '#c4b5fd' },
  { light: '#ff9ec4', main: '#ff5c97', dark: '#c42f6d', glow: '#ffc2dc' },
  { light: '#7ff0e0', main: '#2fd6c0', dark: '#168f84', glow: '#b3fff4' },
  { light: '#ffd48a', main: '#ffa93a', dark: '#c9751b', glow: '#ffe6bd' },
  { light: '#8bdcff', main: '#3db4ff', dark: '#1c76cc', glow: '#c9efff' },
  { light: '#c9f27a', main: '#8fdc3f', dark: '#549e1f', glow: '#e8ffc4' },
  { light: '#ffb199', main: '#ff7a59', dark: '#c44a2f', glow: '#ffd8cc' },
  { light: '#9db2ff', main: '#5c7cff', dark: '#324bc4', glow: '#cbd5ff' },
];

/** 第 1 层起 8 色循环；基座（layer ≤ 0）使用深靛青石台色板。 */
export function layerPalette(layer: number): LayerPalette {
  if (!Number.isFinite(layer) || layer <= 0) return FOUNDATION_PALETTE;
  const index = (Math.floor(layer) - 1) % LAYER_PALETTES.length;
  return LAYER_PALETTES[index] ?? LAYER_PALETTES[0];
}

// ---------------------------------------------------------------------------------------
// Visual state types
// ---------------------------------------------------------------------------------------

export interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  w: number;
  h: number;
  color: string;
  life: number;
  maxLife: number;
  gravity: number;
  rot: number;
  vrot: number;
  shape: 'dot' | 'spark' | 'shard';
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

export interface Ring {
  x: number;
  y: number;
  startRadius: number;
  endRadius: number;
  color: string;
  life: number;
  maxLife: number;
  lineWidth: number;
}

export type BannerTone = 'info' | 'gold' | 'record' | 'milestone' | 'warn';

export interface StackingVisualState {
  cameraScroll: number;
  timeMs: number;
  reducedMotion: boolean;
  paused: boolean;
  particles: Particle[];
  floaters: Floater[];
  rings: Ring[];
  shakeX: number;
  shakeY: number;
  flashAlpha: number;
  flashColor: string;
  /** 连击徽章弹跳量 0…1。 */
  streakPop: number;
  /** 失败积木翻滚进度 0…1。 */
  missAnim: number;
  bannerText: string;
  bannerTone: BannerTone;
  bannerLife: number;
  bannerMaxLife: number;
  newRecord: boolean;
  summary: RunSummary | null;
  best: BestRecord;
}

// ---------------------------------------------------------------------------------------
// Responsive layout
// ---------------------------------------------------------------------------------------

export function computeLayout(width: number, height: number, dpr: number): StackingLayout {
  const w = Math.max(1, width);
  const h = Math.max(1, height);
  const compact = w < 430 || h < 470;
  const horizontal = w > h * 1.25;
  const short = h < 420;
  const hudH = short ? 44 : compact ? 56 : 64;
  const controlsH = short ? 38 : compact ? 46 : 52;
  const pad = compact || short ? 6 : 10;

  const playArea: Rect = {
    x: 0,
    y: hudH,
    w,
    h: Math.max(40, h - hudH - controlsH),
  };

  const pxPerUnit = clamp(Math.min(Math.max(40, w - 24) / FIELD_WIDTH, playArea.h / 330), 0.5, 1.3);
  const fieldWidthPx = FIELD_WIDTH * pxPerUnit;
  const fieldLeft = (w - fieldWidthPx) / 2;
  const groundBaseY = playArea.y + playArea.h - (short ? 3 : 5);
  const anchorY = playArea.y + playArea.h * (short ? 0.3 : 0.34);

  // Overlay card (idle / game over), centred inside the play area.
  const cardW = Math.min(compact ? 340 : 380, Math.max(160, w - 24));
  const cardH = Math.min(compact ? 340 : 380, Math.max(170, playArea.h - (short ? 10 : 20)));
  const card: Rect = {
    x: (w - cardW) / 2,
    y: playArea.y + (playArea.h - cardH) / 2,
    w: cardW,
    h: cardH,
  };
  const cardTiny = short || cardH < 262;
  const buttonPad = cardTiny ? 14 : 20;
  const buttonH = cardTiny ? 34 : 42;
  const primaryButton: Rect = {
    x: card.x + buttonPad,
    y: card.y + card.h - (cardTiny ? 10 : 16) - buttonH,
    w: card.w - buttonPad * 2,
    h: buttonH,
  };

  // Bottom difficulty pills.
  const controls: Rect = { x: 0, y: h - controlsH, w, h: controlsH };
  const pillH = short ? 26 : compact ? 30 : 34;
  const gap = compact || short ? 6 : 8;
  const maxPillW = short ? 86 : compact ? 92 : 112;
  const pillW = Math.min(maxPillW, Math.max(52, (w - 24 - gap * 2) / 3));
  const groupW = pillW * 3 + gap * 2;
  const groupX = (w - groupW) / 2;
  const pillY = controls.y + (controlsH - pillH) / 2;
  const difficultyRects: Record<Difficulty, Rect> = {
    casual: { x: groupX, y: pillY, w: pillW, h: pillH },
    standard: { x: groupX + pillW + gap, y: pillY, w: pillW, h: pillH },
    challenge: { x: groupX + (pillW + gap) * 2, y: pillY, w: pillW, h: pillH },
  };

  return {
    w,
    h,
    dpr,
    compact,
    horizontal,
    short,
    hudH,
    controlsH,
    pad,
    playArea,
    pxPerUnit,
    fieldLeft,
    fieldWidthPx,
    fieldRight: fieldLeft + fieldWidthPx,
    groundBaseY,
    anchorY,
    difficultyRects,
    controls,
    card,
    cardTiny,
    primaryButton,
  };
}

export function isPointInRect(rect: Rect, x: number, y: number): boolean {
  return x >= rect.x && x <= rect.x + rect.w && y >= rect.y && y <= rect.y + rect.h;
}

/** 世界 x → 画布 x。 */
export function worldToScreenX(layout: StackingLayout, worldX: number): number {
  return layout.fieldLeft + worldX * layout.pxPerUnit;
}

/** 世界高度（基座底面为 0）→ 画布 y（含镜头滚动偏移）。 */
export function worldToScreenY(
  layout: StackingLayout,
  cameraScroll: number,
  worldHeight: number,
): number {
  return layout.groundBaseY - worldHeight * layout.pxPerUnit + cameraScroll;
}

/**
 * 当前塔高下镜头应滚动到的位置：让下一块活动积木的底边停留在 anchorY，
 * 塔还不够高时镜头保持 0（基地不动）。
 */
export function cameraTargetFor(layout: StackingLayout, height: number): number {
  const safeHeight = Number.isFinite(height) ? Math.max(0, Math.floor(height)) : 0;
  const bottomWorld = (safeHeight + 1) * BLOCK_HEIGHT + FALL_DISTANCE;
  const desired = bottomWorld * layout.pxPerUnit;
  const slack = Math.max(0, layout.groundBaseY - layout.anchorY);
  return Math.max(0, desired - slack);
}

/** 指定层上积木（左边缘 x、宽度 width）在画布上的矩形。 */
export function blockScreenRect(
  layout: StackingLayout,
  cameraScroll: number,
  x: number,
  width: number,
  layer: number,
): Rect {
  const bottom = worldToScreenY(layout, cameraScroll, layer * BLOCK_HEIGHT);
  const blockH = BLOCK_HEIGHT * layout.pxPerUnit;
  return {
    x: worldToScreenX(layout, x),
    y: bottom - blockH,
    w: Math.max(0, width * layout.pxPerUnit),
    h: blockH,
  };
}

// ---------------------------------------------------------------------------------------
// Canvas primitives
// ---------------------------------------------------------------------------------------

function roundedRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  radius: number,
): void {
  const r = Math.max(0, Math.min(radius, Math.abs(w) / 2, Math.abs(h) / 2));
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

function fillRoundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  radius: number,
  fill: string | CanvasGradient,
): void {
  roundedRectPath(ctx, x, y, w, h, radius);
  ctx.fillStyle = fill;
  ctx.fill();
}

function strokeRoundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  radius: number,
  stroke: string | CanvasGradient,
  lineWidth = 1,
): void {
  roundedRectPath(ctx, x, y, w, h, radius);
  ctx.strokeStyle = stroke;
  ctx.lineWidth = lineWidth;
  ctx.stroke();
}

function setFont(ctx: CanvasRenderingContext2D, size: number, weight: number | string = 600): void {
  ctx.font = `${weight} ${Math.max(1, size)}px ${FONT_FAMILY}`;
}

/** 测量并返回能放进 maxWidth 的字号（不小于 minSize）。 */
function fitFontSize(
  ctx: CanvasRenderingContext2D,
  text: string,
  weight: number | string,
  baseSize: number,
  maxWidth: number,
  minSize = 9,
): number {
  ctx.save();
  setFont(ctx, baseSize, weight);
  const width = ctx.measureText(text).width;
  ctx.restore();
  if (width <= maxWidth || width <= 0) return baseSize;
  return Math.max(minSize, (baseSize * maxWidth) / width);
}

interface CenteredTextOptions {
  size: number;
  weight?: number | string;
  color: string;
  baseline?: CanvasTextBaseline;
}

function drawCenteredText(
  ctx: CanvasRenderingContext2D,
  text: string,
  cx: number,
  y: number,
  options: CenteredTextOptions,
): void {
  ctx.save();
  setFont(ctx, options.size, options.weight ?? 600);
  ctx.fillStyle = options.color;
  ctx.textAlign = 'center';
  ctx.textBaseline = options.baseline ?? 'middle';
  ctx.fillText(text, cx, y);
  ctx.restore();
}

function hash01(seed: number): number {
  const value = Math.sin(seed * 127.1 + 311.7) * 43758.5453;
  return value - Math.floor(value);
}

function smoothstep(edge0: number, edge1: number, value: number): number {
  if (edge1 <= edge0) return value >= edge1 ? 1 : 0;
  const t = clamp01((value - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}

// ---------------------------------------------------------------------------------------
// Sky layers
// ---------------------------------------------------------------------------------------

function drawStars(
  ctx: CanvasRenderingContext2D,
  layout: StackingLayout,
  palette: SkyPalette,
  visual: StackingVisualState,
): void {
  const zone = Math.max(60, layout.playArea.y + layout.playArea.h * 0.92);
  const count = layout.compact && layout.short ? 40 : 64;
  for (let index = 0; index < count; index += 1) {
    const depth = 0.35 + hash01(index * 4 + 3) * 0.65;
    const rawY = hash01(index * 4 + 2) * zone + visual.cameraScroll * (0.015 + depth * 0.07);
    const wrapped = ((rawY % zone) + zone) % zone;
    const y = wrapped - layout.playArea.y * 0.25;
    if (y < -4 || y > zone + 10) continue;
    const x = hash01(index * 4 + 1) * layout.w;
    const twinkle = visual.reducedMotion
      ? 1
      : 0.72 + 0.28 * Math.sin(visual.timeMs * 0.0015 * (0.5 + depth) + index * 1.9);
    const alpha = clamp01(palette.star * depth * twinkle);
    if (alpha < 0.03) continue;
    const radius = 0.55 + depth * 1.15;
    if (depth > 0.86) {
      ctx.strokeStyle = `rgba(255, 249, 235, ${(alpha * 0.9).toFixed(3)})`;
      ctx.lineWidth = Math.max(0.8, radius * 0.7);
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(x - radius * 3, y);
      ctx.lineTo(x + radius * 3, y);
      ctx.moveTo(x, y - radius * 3);
      ctx.lineTo(x, y + radius * 3);
      ctx.stroke();
      ctx.fillStyle = `rgba(255, 253, 245, ${alpha.toFixed(3)})`;
      ctx.beginPath();
      ctx.arc(x, y, radius * 0.85, 0, TAU);
      ctx.fill();
    } else {
      ctx.fillStyle = `rgba(255, 249, 235, ${alpha.toFixed(3)})`;
      ctx.beginPath();
      ctx.arc(x, y, radius, 0, TAU);
      ctx.fill();
    }
  }
}

interface AuroraBand {
  color: string;
  baseY: number;
  amp: number;
  freq: number;
  speed: number;
  phase: number;
  thick: number;
  alpha: number;
}

const AURORA_BANDS: readonly AuroraBand[] = [
  {
    color: 'rgba(110, 231, 211, ',
    baseY: 0.08,
    amp: 26,
    freq: 0.006,
    speed: 0.00035,
    phase: 0.4,
    thick: 48,
    alpha: 0.3,
  },
  {
    color: 'rgba(124, 92, 255, ',
    baseY: 0.17,
    amp: 34,
    freq: 0.0045,
    speed: -0.00028,
    phase: 2.1,
    thick: 62,
    alpha: 0.26,
  },
  {
    color: 'rgba(103, 232, 249, ',
    baseY: 0.05,
    amp: 20,
    freq: 0.0075,
    speed: 0.00022,
    phase: 4.3,
    thick: 34,
    alpha: 0.2,
  },
];

function drawAurora(
  ctx: CanvasRenderingContext2D,
  layout: StackingLayout,
  palette: SkyPalette,
  visual: StackingVisualState,
): void {
  const strength = palette.aurora;
  if (strength <= 0.02) return;
  const scale = clamp(layout.pxPerUnit, 0.65, 1.15);
  const step = Math.max(18, layout.w / 22);
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  for (const band of AURORA_BANDS) {
    const time = visual.reducedMotion ? 0 : visual.timeMs * band.speed;
    const baseY =
      layout.playArea.y +
      layout.playArea.h * band.baseY -
      Math.min(visual.cameraScroll * 0.03, layout.playArea.h * 0.2);
    ctx.beginPath();
    let first = true;
    for (let x = -step; x <= layout.w + step; x += step) {
      const y =
        baseY +
        Math.sin(x * band.freq + time + band.phase) * band.amp * scale +
        Math.sin(x * band.freq * 2.3 + time * 1.4 + band.phase) * band.amp * 0.35 * scale;
      if (first) {
        ctx.moveTo(x, y);
        first = false;
      } else {
        ctx.lineTo(x, y);
      }
    }
    for (let x = layout.w + step; x >= -step; x -= step) {
      const y =
        baseY +
        band.thick * scale +
        Math.sin(x * band.freq + time + band.phase + 0.8) * band.amp * 0.8 * scale;
      ctx.lineTo(x, y);
    }
    ctx.closePath();
    const gradient = ctx.createLinearGradient(
      0,
      baseY - band.amp * scale,
      0,
      baseY + (band.thick + band.amp) * scale,
    );
    gradient.addColorStop(0, `${band.color}0)`);
    gradient.addColorStop(0.35, `${band.color}${(band.alpha * strength).toFixed(3)})`);
    gradient.addColorStop(1, `${band.color}0)`);
    ctx.fillStyle = gradient;
    ctx.fill();
  }
  ctx.restore();
}

function drawSunAndMoon(
  ctx: CanvasRenderingContext2D,
  layout: StackingLayout,
  palette: SkyPalette,
  skyT: number,
  visual: StackingVisualState,
): void {
  const scale = layout.pxPerUnit;
  const horizonY = layout.groundBaseY + visual.cameraScroll * 0.55;

  // Setting sun (visible from dusk into twilight).
  const sunAlpha = clamp01(1 - (skyT - 0.12) / 0.42);
  if (sunAlpha > 0.01) {
    const cx = layout.fieldLeft + layout.fieldWidthPx * 0.72;
    const cy = horizonY - (112 - (skyT / 0.58) * 150) * scale;
    const radius = 36 * scale;
    ctx.save();
    ctx.globalAlpha = sunAlpha;
    const glow = ctx.createRadialGradient(cx, cy, radius * 0.25, cx, cy, radius * 3.8);
    glow.addColorStop(0, rgbaStr(palette.sun, 0.55));
    glow.addColorStop(0.45, rgbaStr(palette.glow, 0.22));
    glow.addColorStop(1, rgbaStr(palette.glow, 0));
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.arc(cx, cy, radius * 3.8, 0, TAU);
    ctx.fill();
    const disc = ctx.createRadialGradient(
      cx - radius * 0.3,
      cy - radius * 0.3,
      radius * 0.1,
      cx,
      cy,
      radius,
    );
    disc.addColorStop(0, '#fff7df');
    disc.addColorStop(0.55, rgbStr(palette.sun));
    disc.addColorStop(1, rgbStr(mixRgb(palette.sun, palette.glow, 0.55)));
    ctx.fillStyle = disc;
    ctx.beginPath();
    ctx.arc(cx, cy, radius, 0, TAU);
    ctx.fill();
    ctx.restore();
  }

  // Rising moon at night.
  const moonAlpha = smoothstep(0.38, 0.72, skyT);
  if (moonAlpha > 0.01) {
    const cx = layout.fieldLeft + layout.fieldWidthPx * 0.22;
    const cy = layout.playArea.y + layout.playArea.h * 0.15 + (1 - moonAlpha) * 70 * scale;
    const radius = 19 * scale;
    ctx.save();
    ctx.globalAlpha = moonAlpha;
    const glow = ctx.createRadialGradient(cx, cy, radius * 0.4, cx, cy, radius * 3.2);
    glow.addColorStop(0, rgbaStr(palette.sun, 0.32));
    glow.addColorStop(1, rgbaStr(palette.sun, 0));
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.arc(cx, cy, radius * 3.2, 0, TAU);
    ctx.fill();
    const disc = ctx.createRadialGradient(
      cx - radius * 0.35,
      cy - radius * 0.35,
      radius * 0.15,
      cx,
      cy,
      radius,
    );
    disc.addColorStop(0, '#ffffff');
    disc.addColorStop(0.6, '#e6edff');
    disc.addColorStop(1, '#b9c8f2');
    ctx.fillStyle = disc;
    ctx.beginPath();
    ctx.arc(cx, cy, radius, 0, TAU);
    ctx.fill();
    // Subtle craters.
    ctx.fillStyle = 'rgba(140, 158, 210, 0.32)';
    ctx.beginPath();
    ctx.arc(cx + radius * 0.28, cy - radius * 0.18, radius * 0.2, 0, TAU);
    ctx.fill();
    ctx.beginPath();
    ctx.arc(cx - radius * 0.3, cy + radius * 0.3, radius * 0.14, 0, TAU);
    ctx.fill();
    ctx.beginPath();
    ctx.arc(cx + radius * 0.1, cy + radius * 0.42, radius * 0.1, 0, TAU);
    ctx.fill();
    ctx.restore();
  }
}

interface CloudSpec {
  x: number;
  y: number;
  scale: number;
  depth: number;
  speed: number;
}

const CLOUDS: readonly CloudSpec[] = [
  { x: 0.08, y: 0.22, scale: 1, depth: 0.5, speed: 0.006 },
  { x: 0.62, y: 0.13, scale: 0.72, depth: 0.35, speed: 0.004 },
  { x: 0.3, y: 0.46, scale: 1.22, depth: 0.8, speed: 0.009 },
  { x: 0.84, y: 0.34, scale: 0.88, depth: 0.65, speed: -0.005 },
  { x: 0.48, y: 0.62, scale: 0.62, depth: 0.9, speed: 0.007 },
];

function drawCloud(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  size: number,
  color: Rgb,
  alpha: number,
): void {
  if (alpha <= 0.01) return;
  ctx.save();
  ctx.fillStyle = rgbaStr(color, alpha);
  const puffs: readonly (readonly [number, number, number])[] = [
    [-0.95, 0.16, 0.5],
    [-0.35, -0.16, 0.66],
    [0.32, -0.08, 0.58],
    [0.95, 0.18, 0.46],
    [0, 0.24, 0.6],
  ];
  // One union path (nonzero winding) keeps the silhouette flat instead of stacking alpha.
  ctx.beginPath();
  for (const [px, py, pr] of puffs) {
    const x = cx + px * size;
    const y = cy + py * size;
    const r = pr * size;
    ctx.moveTo(x + r, y);
    ctx.arc(x, y, r, 0, TAU);
  }
  ctx.fill();
  ctx.restore();
}

function drawClouds(
  ctx: CanvasRenderingContext2D,
  layout: StackingLayout,
  palette: SkyPalette,
  skyT: number,
  visual: StackingVisualState,
): void {
  const sizeBase = clamp(layout.pxPerUnit, 0.7, 1.2) * 42;
  const alphaBase = 0.24 - skyT * 0.08;
  for (let index = 0; index < CLOUDS.length; index += 1) {
    const cloud = CLOUDS[index];
    const size = sizeBase * cloud.scale;
    const y =
      layout.playArea.y + cloud.y * layout.playArea.h + visual.cameraScroll * cloud.depth * 0.28;
    if (y < -size || y > layout.playArea.y + layout.playArea.h + size) continue;
    const drift = visual.reducedMotion ? 0 : visual.timeMs * cloud.speed * 0.06;
    const rawX = (((cloud.x + drift + visual.cameraScroll * 0.0012 * cloud.depth) % 1) + 1) % 1;
    const x = rawX * (layout.w + size * 4) - size * 2;
    drawCloud(ctx, x, y, size, palette.cloud, alphaBase);
    drawCloud(ctx, x - size * 0.08, y - size * 0.14, size * 0.62, palette.glow, alphaBase * 0.5);
  }
}

function drawHills(
  ctx: CanvasRenderingContext2D,
  layout: StackingLayout,
  palette: SkyPalette,
  horizonY: number,
): void {
  const scale = clamp(layout.pxPerUnit, 0.65, 1.15);
  const layers = [
    { color: palette.hillFar, base: horizonY, amp: 24, freq: 0.0065, phase: 1.1 },
    { color: palette.hillNear, base: horizonY + 16 * scale, amp: 20, freq: 0.0092, phase: 2.7 },
  ];
  const step = Math.max(14, layout.w / 44);
  for (const layer of layers) {
    ctx.beginPath();
    ctx.moveTo(-step, layout.h + 2);
    for (let x = -step; x <= layout.w + step; x += step) {
      const wave =
        Math.sin(x * layer.freq + layer.phase) * 0.62 +
        Math.sin(x * layer.freq * 2.4 + layer.phase * 1.7) * 0.28 +
        Math.sin(x * layer.freq * 0.45 + layer.phase * 0.6) * 0.35;
      ctx.lineTo(x, layer.base - wave * layer.amp * scale);
    }
    ctx.lineTo(layout.w + step, layout.h + 2);
    ctx.closePath();
    ctx.fillStyle = rgbStr(layer.color);
    ctx.fill();
  }
}

function drawGround(
  ctx: CanvasRenderingContext2D,
  layout: StackingLayout,
  palette: SkyPalette,
  visual: StackingVisualState,
): void {
  const groundY = layout.groundBaseY + visual.cameraScroll;
  if (groundY > layout.h + 170) return;

  const gradient = ctx.createLinearGradient(0, groundY, 0, Math.max(groundY + 1, layout.h));
  gradient.addColorStop(0, rgbStr(palette.ground));
  gradient.addColorStop(1, rgbStr(palette.groundDeep));
  ctx.fillStyle = gradient;
  ctx.fillRect(0, groundY - 1, layout.w, Math.max(0, layout.h - groundY) + 3);

  // Horizon glow line.
  const line = ctx.createLinearGradient(0, 0, layout.w, 0);
  line.addColorStop(0, rgbaStr(palette.glow, 0));
  line.addColorStop(0.5, rgbaStr(palette.glow, 0.5));
  line.addColorStop(1, rgbaStr(palette.glow, 0));
  ctx.fillStyle = line;
  ctx.fillRect(0, groundY - 1.5, layout.w, 2.4);

  // Stone pedestal under the tower.
  const scale = layout.pxPerUnit;
  const cx = layout.fieldLeft + layout.fieldWidthPx / 2;
  const pedW = Math.min(layout.fieldWidthPx + 24, (BASE_WIDTH + 48) * scale);
  const pedX = cx - pedW / 2;
  const pedH = Math.max(9, 16 * scale);
  roundedRectPath(ctx, pedX, groundY - 1, pedW, pedH + 8, Math.max(4, 6 * scale));
  const ped = ctx.createLinearGradient(0, groundY, 0, groundY + pedH);
  ped.addColorStop(0, '#403a78');
  ped.addColorStop(1, '#16122f');
  ctx.fillStyle = ped;
  ctx.fill();
  ctx.strokeStyle = 'rgba(255,255,255,0.12)';
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.fillStyle = rgbaStr(palette.glow, 0.6);
  ctx.fillRect(pedX + 12, groundY - 1.5, Math.max(0, pedW - 24), 2);
}

function drawSky(
  ctx: CanvasRenderingContext2D,
  layout: StackingLayout,
  palette: SkyPalette,
  skyT: number,
  visual: StackingVisualState,
): void {
  const { w, h } = layout;
  const gradient = ctx.createLinearGradient(0, 0, 0, h);
  gradient.addColorStop(0, rgbStr(palette.top));
  gradient.addColorStop(0.5, rgbStr(palette.mid));
  gradient.addColorStop(0.82, rgbStr(palette.low));
  gradient.addColorStop(1, rgbStr(mixRgb(palette.low, palette.glow, 0.55)));
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, w, h);

  drawAurora(ctx, layout, palette, visual);
  drawStars(ctx, layout, palette, visual);
  drawSunAndMoon(ctx, layout, palette, skyT, visual);
  drawClouds(ctx, layout, palette, skyT, visual);

  const horizonY = layout.groundBaseY + visual.cameraScroll * 0.55;
  if (horizonY < h + 90) drawHills(ctx, layout, palette, horizonY);
  drawGround(ctx, layout, palette, visual);
}

// ---------------------------------------------------------------------------------------
// Tower & blocks
// ---------------------------------------------------------------------------------------

interface BlockStyleOptions {
  perfect?: boolean;
  foundation?: boolean;
  glow?: boolean;
}

function drawBlock(
  ctx: CanvasRenderingContext2D,
  rect: Rect,
  layer: number,
  options: BlockStyleOptions = {},
): void {
  const { x, y, w, h } = rect;
  if (w <= 0.2 || h <= 0.2) return;
  const palette = layerPalette(layer);
  const radius = Math.min(h * 0.26, w * 0.22, 9);

  // Body (with optional glow halo).
  ctx.save();
  if (options.glow) {
    ctx.shadowColor = palette.glow;
    ctx.shadowBlur = Math.max(9, h * 0.6);
  }
  roundedRectPath(ctx, x, y, w, h, radius);
  const body = ctx.createLinearGradient(x, y, x, y + h);
  body.addColorStop(0, palette.light);
  body.addColorStop(0.42, palette.main);
  body.addColorStop(1, palette.dark);
  ctx.fillStyle = body;
  ctx.fill();
  ctx.restore();

  // Inner highlights & textures, clipped to the block shape.
  ctx.save();
  roundedRectPath(ctx, x, y, w, h, radius);
  ctx.clip();
  ctx.fillStyle = 'rgba(255,255,255,0.22)';
  ctx.fillRect(x, y, w, h * 0.22);
  const sheen = ctx.createLinearGradient(x, y, x + w * 0.75, y + h);
  sheen.addColorStop(0, 'rgba(255,255,255,0.22)');
  sheen.addColorStop(0.36, 'rgba(255,255,255,0.04)');
  sheen.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = sheen;
  ctx.fillRect(x, y, w, h);
  const shade = ctx.createLinearGradient(x, y + h * 0.62, x, y + h);
  shade.addColorStop(0, 'rgba(0,0,0,0)');
  shade.addColorStop(1, 'rgba(0,0,0,0.3)');
  ctx.fillStyle = shade;
  ctx.fillRect(x, y + h * 0.62, w, h * 0.38);

  if (options.foundation && w > 30) {
    // Circuit trace on the pedestal block.
    const midY = y + h * 0.56;
    ctx.strokeStyle = 'rgba(140, 240, 255, 0.34)';
    ctx.lineWidth = Math.max(1, h * 0.06);
    ctx.beginPath();
    ctx.moveTo(x + w * 0.1, midY);
    ctx.lineTo(x + w * 0.3, midY);
    ctx.lineTo(x + w * 0.37, midY - h * 0.17);
    ctx.lineTo(x + w * 0.63, midY - h * 0.17);
    ctx.lineTo(x + w * 0.7, midY);
    ctx.lineTo(x + w * 0.9, midY);
    ctx.stroke();
    ctx.fillStyle = 'rgba(150, 245, 255, 0.6)';
    for (const px of [x + w * 0.1, x + w * 0.9]) {
      ctx.beginPath();
      ctx.arc(px, midY, Math.max(1.2, h * 0.075), 0, TAU);
      ctx.fill();
    }
  }

  if (!options.foundation && w > 26 && h > 8) {
    // Rivets.
    const rivetX = Math.min(w * 0.15, 12);
    const r = Math.max(1.1, h * 0.075);
    for (const px of [x + rivetX, x + w - rivetX]) {
      ctx.fillStyle = 'rgba(255,255,255,0.34)';
      ctx.beginPath();
      ctx.arc(px, y + h * 0.5, r, 0, TAU);
      ctx.fill();
      ctx.fillStyle = 'rgba(0,0,0,0.16)';
      ctx.beginPath();
      ctx.arc(px + r * 0.8, y + h * 0.5 + r * 0.7, r, 0, TAU);
      ctx.fill();
    }
  }

  if (options.perfect && w > 14) {
    const cx = x + w / 2;
    const cy = y + h * 0.5;
    const g = Math.max(2.2, Math.min(h * 0.2, w * 0.14));
    ctx.fillStyle = 'rgba(255, 244, 190, 0.94)';
    ctx.beginPath();
    ctx.moveTo(cx, cy - g);
    ctx.lineTo(cx + g * 0.72, cy);
    ctx.lineTo(cx, cy + g);
    ctx.lineTo(cx - g * 0.72, cy);
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();

  // Outline / rim.
  roundedRectPath(ctx, x, y, w, h, radius);
  if (options.foundation) {
    ctx.strokeStyle = 'rgba(140, 235, 255, 0.55)';
    ctx.lineWidth = Math.max(1, h * 0.07);
    ctx.stroke();
    ctx.fillStyle = 'rgba(150, 240, 255, 0.78)';
    ctx.fillRect(x + radius, y, Math.max(0, w - radius * 2), Math.max(1.2, h * 0.09));
  } else if (options.perfect) {
    ctx.strokeStyle = 'rgba(255, 236, 168, 0.92)';
    ctx.lineWidth = Math.max(1.2, h * 0.075);
    ctx.stroke();
  } else {
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.24)';
    ctx.lineWidth = Math.max(1, h * 0.055);
    ctx.stroke();
  }
}

function drawLandingEcho(ctx: CanvasRenderingContext2D, rect: Rect, scale: number): void {
  if (rect.w < 2 || rect.h < 2) return;
  const radius = Math.min(rect.h * 0.24, rect.w * 0.2, 8);
  fillRoundRect(ctx, rect.x, rect.y, rect.w, rect.h, radius, 'rgba(255, 255, 255, 0.08)');
  ctx.save();
  ctx.setLineDash([Math.max(3, 5 * scale), Math.max(3, 4 * scale)]);
  strokeRoundRect(
    ctx,
    rect.x + 0.5,
    rect.y + 0.5,
    Math.max(0, rect.w - 1),
    Math.max(0, rect.h - 1),
    radius,
    'rgba(255, 255, 255, 0.4)',
    1.2,
  );
  ctx.restore();
}

function drawTower(
  ctx: CanvasRenderingContext2D,
  layout: StackingLayout,
  engine: StackingEngine,
  visual: StackingVisualState,
): void {
  const scale = layout.pxPerUnit;
  const blockH = BLOCK_HEIGHT * scale;

  for (const block of engine.blocks) {
    const rect = blockScreenRect(layout, visual.cameraScroll, block.x, block.width, block.layer);
    if (rect.y > layout.h + 80) continue;
    if (rect.y + rect.h < layout.playArea.y - 120) continue;
    drawBlock(
      ctx,
      rect,
      block.layer,
      block.layer === 0
        ? { foundation: true }
        : {
            perfect: block.perfect,
            glow: block.layer === engine.height && engine.status !== 'over',
          },
    );
  }

  if (engine.status !== 'playing') return;
  const nextLayer = engine.height + 1;
  const active = engine.falling ?? engine.moving;
  if (!active) return;

  // Dashed landing footprint at the tower top.
  const echo = blockScreenRect(layout, visual.cameraScroll, active.x, active.width, nextLayer);
  drawLandingEcho(ctx, echo, scale);

  if (engine.falling) {
    const fall = engine.falling;
    const bottomY = worldToScreenY(
      layout,
      visual.cameraScroll,
      fall.layer * BLOCK_HEIGHT + fall.dropOffset,
    );
    const rect: Rect = {
      x: worldToScreenX(layout, fall.x),
      y: bottomY - blockH,
      w: fall.width * scale,
      h: blockH,
    };
    drawBlock(ctx, rect, fall.layer, { glow: true });
    if (!visual.reducedMotion) {
      // Vertical motion streaks above the falling block.
      const palette = layerPalette(fall.layer);
      ctx.save();
      ctx.strokeStyle = rgbaStr(parseHex(palette.glow), 0.3);
      ctx.lineWidth = Math.max(1.2, 1.6 * scale);
      ctx.lineCap = 'round';
      const streaks = [0.22, 0.5, 0.78];
      for (const ratio of streaks) {
        const sx = rect.x + rect.w * ratio;
        ctx.beginPath();
        ctx.moveTo(sx, rect.y - 4 * scale);
        ctx.lineTo(sx, rect.y - (10 + 12 * ratio) * scale);
        ctx.stroke();
      }
      ctx.restore();
    }
  } else if (engine.moving) {
    const moving = engine.moving;
    const bottomY = worldToScreenY(
      layout,
      visual.cameraScroll,
      moving.layer * BLOCK_HEIGHT + FALL_DISTANCE,
    );
    const rect: Rect = {
      x: worldToScreenX(layout, moving.x),
      y: bottomY - blockH,
      w: moving.width * scale,
      h: blockH,
    };
    drawBlock(ctx, rect, moving.layer, { glow: true });
    // Directional chevron hint on the moving block.
    if (rect.w > 26 && rect.h > 12) {
      const bob = visual.reducedMotion
        ? 0
        : Math.sin(visual.timeMs * 0.006) * Math.min(2, rect.h * 0.08);
      const cx = rect.x + rect.w / 2;
      const cy = rect.y + rect.h * 0.5;
      const dir = moving.dir;
      ctx.save();
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.78)';
      ctx.lineWidth = Math.max(1.4, rect.h * 0.09);
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      const arrow = Math.min(6, rect.h * 0.22);
      ctx.beginPath();
      ctx.moveTo(cx - dir * arrow * 0.6 + bob, cy - arrow);
      ctx.lineTo(cx + dir * arrow * 0.6 + bob, cy);
      ctx.lineTo(cx - dir * arrow * 0.6 + bob, cy + arrow);
      ctx.stroke();
      ctx.restore();
    }
  }
}

// ---------------------------------------------------------------------------------------
// Effects
// ---------------------------------------------------------------------------------------

function drawWorldEffects(
  ctx: CanvasRenderingContext2D,
  layout: StackingLayout,
  engine: StackingEngine,
  visual: StackingVisualState,
): void {
  for (const ring of visual.rings) {
    const elapsed = 1 - ring.life / ring.maxLife;
    const eased = 1 - Math.pow(1 - clamp01(elapsed), 3);
    const radius =
      ring.startRadius +
      (ring.endRadius - ring.startRadius) * (visual.reducedMotion ? 0.35 : eased);
    const alpha = clamp01(ring.life / ring.maxLife) * (visual.reducedMotion ? 0.55 : 1);
    if (alpha <= 0.01) continue;
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.strokeStyle = ring.color;
    ctx.lineWidth = ring.lineWidth;
    ctx.beginPath();
    ctx.arc(ring.x, ring.y, Math.max(1, radius), 0, TAU);
    ctx.stroke();
    ctx.restore();
  }

  for (const particle of visual.particles) {
    const alpha = clamp01(particle.life / (particle.maxLife * 0.45));
    if (alpha <= 0.01) continue;
    ctx.save();
    ctx.globalAlpha = alpha;
    if (particle.shape === 'shard') {
      ctx.translate(particle.x, particle.y);
      ctx.rotate(particle.rot);
      ctx.fillStyle = particle.color;
      roundedRectPath(
        ctx,
        -particle.w / 2,
        -particle.h / 2,
        particle.w,
        particle.h,
        Math.min(particle.w, particle.h) * 0.25,
      );
      ctx.fill();
      ctx.fillStyle = 'rgba(255,255,255,0.28)';
      ctx.fillRect(-particle.w / 2, -particle.h / 2, particle.w, Math.max(0.8, particle.h * 0.28));
    } else if (particle.shape === 'spark') {
      ctx.strokeStyle = particle.color;
      ctx.lineWidth = Math.max(1, particle.w * 0.5);
      ctx.lineCap = 'round';
      const length = Math.max(2, particle.w * 2.2);
      const dx = Math.cos(particle.rot) * length;
      const dy = Math.sin(particle.rot) * length;
      ctx.beginPath();
      ctx.moveTo(particle.x - dx, particle.y - dy);
      ctx.lineTo(particle.x + dx, particle.y + dy);
      ctx.stroke();
    } else {
      ctx.fillStyle = particle.color;
      ctx.beginPath();
      ctx.arc(particle.x, particle.y, Math.max(0.6, particle.w), 0, TAU);
      ctx.fill();
    }
    ctx.restore();
  }

  // Missed block tumbling off the tower.
  if (engine.status === 'over' && engine.lastMiss) {
    const miss = engine.lastMiss;
    const progress = clamp01(visual.missAnim);
    if (progress < 1) {
      const scale = layout.pxPerUnit;
      const top = engine.topBlock;
      const side = miss.x + miss.width / 2 < top.x + top.width / 2 ? -1 : 1;
      const base = blockScreenRect(layout, visual.cameraScroll, miss.x, miss.width, miss.layer);
      const fall = progress * progress;
      const cx = base.x + base.w / 2 + side * (36 + base.w * 0.6) * fall;
      const cy = base.y + base.h / 2 + 250 * scale * fall;
      ctx.save();
      ctx.globalAlpha = 1 - progress * 0.85;
      ctx.translate(cx, cy);
      ctx.rotate(side * fall * 2.2);
      drawBlock(ctx, { x: -base.w / 2, y: -base.h / 2, w: base.w, h: base.h }, miss.layer, {});
      ctx.restore();
    }
  }

  // Floating score texts.
  for (const floater of visual.floaters) {
    const elapsed = 1 - floater.life / floater.maxLife;
    const alpha = clamp01(floater.life / (floater.maxLife * 0.35)) * clamp01(elapsed / 0.08);
    if (alpha <= 0.01) continue;
    const rise = 28 * (1 - Math.pow(1 - clamp01(elapsed), 2));
    const y = floater.y - rise;
    const mainSize = clamp(layout.pxPerUnit * 17, 14, 22);
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.shadowColor = 'rgba(6, 5, 20, 0.72)';
    ctx.shadowBlur = 6;
    ctx.fillStyle = floater.color;
    setFont(ctx, mainSize, 800);
    ctx.fillText(floater.text, floater.x, y);
    if (floater.sub) {
      const subSize = clamp(layout.pxPerUnit * 9.5, 10, 13);
      ctx.fillStyle = 'rgba(255,255,255,0.88)';
      setFont(ctx, subSize, 700);
      ctx.fillText(floater.sub, floater.x, y + mainSize * 0.88);
    }
    ctx.restore();
  }
}

function drawFlash(
  ctx: CanvasRenderingContext2D,
  layout: StackingLayout,
  visual: StackingVisualState,
): void {
  if (visual.flashAlpha <= 0.01) return;
  ctx.save();
  ctx.globalAlpha = clamp01(visual.flashAlpha);
  ctx.fillStyle = visual.flashColor;
  ctx.fillRect(0, 0, layout.w, layout.h);
  ctx.restore();
}

// ---------------------------------------------------------------------------------------
// HUD, banner & controls
// ---------------------------------------------------------------------------------------

const BANNER_COLORS: Record<BannerTone, string> = {
  info: '#ece6ff',
  gold: '#ffe08a',
  record: '#ffd166',
  milestone: '#ffe7a8',
  warn: '#ff9a8a',
};

function drawHud(
  ctx: CanvasRenderingContext2D,
  layout: StackingLayout,
  engine: StackingEngine,
  visual: StackingVisualState,
): void {
  const { w } = layout;
  const short = layout.short;
  const compact = layout.compact || short;
  const marginX = short ? 8 : compact ? 10 : 14;
  const barY = short ? 6 : 8;
  const barH = layout.hudH - barY - (short ? 4 : 6);
  const barW = w - marginX * 2;

  ctx.save();
  fillRoundRect(ctx, marginX, barY, barW, barH, 14, 'rgba(10, 8, 30, 0.52)');
  strokeRoundRect(ctx, marginX, barY, barW, barH, 14, 'rgba(255,255,255,0.10)', 1);

  const innerX = marginX + (compact ? 12 : 18);
  const innerW = barW - (compact ? 24 : 36);
  const labelY = barY + barH * 0.27;
  const valueY = barY + barH * 0.69;
  const labelSize = short ? 9.5 : compact ? 10.5 : 11.5;
  const bigSize = short ? 20 : compact ? 24 : 28;

  // Left: score.
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = 'rgba(214, 200, 246, 0.78)';
  setFont(ctx, labelSize, 600);
  ctx.fillText('得分', innerX, labelY);
  const scoreText = formatScore(engine.score);
  const scoreSize = fitFontSize(ctx, scoreText, 800, bigSize, innerW * 0.42, 12);
  ctx.fillStyle = '#fff7e8';
  setFont(ctx, scoreSize, 800);
  ctx.fillText(scoreText, innerX, valueY + 0.5);

  // Centre: layers.
  const centerX = innerX + innerW * 0.56;
  ctx.textAlign = 'center';
  ctx.fillStyle = 'rgba(214, 200, 246, 0.78)';
  setFont(ctx, labelSize, 600);
  ctx.fillText('层数', centerX, labelY);
  const heightText = `${engine.height} 层`;
  const heightSize = fitFontSize(ctx, heightText, 800, bigSize - 2, innerW * 0.22, 12);
  ctx.fillStyle = '#9ff5e6';
  setFont(ctx, heightSize, 800);
  ctx.fillText(heightText, centerX, valueY + 0.5);

  // Right: best score & best height for the current difficulty.
  const rightX = innerX + innerW;
  const best = visual.best;
  const bestLine = `最佳 ${formatScore(best.score)}`;
  const bestSize = fitFontSize(
    ctx,
    bestLine,
    700,
    short ? 12 : compact ? 13 : 14.5,
    innerW * 0.34,
    9.5,
  );
  ctx.textAlign = 'right';
  ctx.fillStyle = '#ffe3a3';
  setFont(ctx, bestSize, 700);
  ctx.fillText(bestLine, rightX, labelY + 0.5);
  const heightLine = `最高 ${best.height} 层`;
  const heightLineSize = fitFontSize(
    ctx,
    heightLine,
    600,
    short ? 10 : compact ? 11 : 12,
    innerW * 0.34,
    9,
  );
  ctx.fillStyle = 'rgba(214, 200, 246, 0.8)';
  setFont(ctx, heightLineSize, 600);
  ctx.fillText(heightLine, rightX, valueY + 0.5);
  ctx.restore();

  drawDifficultyPills(ctx, layout, engine);
}

function drawDifficultyPills(
  ctx: CanvasRenderingContext2D,
  layout: StackingLayout,
  engine: StackingEngine,
): void {
  ctx.save();
  for (let index = 0; index < DIFFICULTY_IDS.length; index += 1) {
    const id = DIFFICULTY_IDS[index];
    const rect = layout.difficultyRects[id];
    const active = id === engine.difficulty;
    const config = difficultyConfig(id);
    const radius = rect.h / 2;
    if (active) {
      const gradient = ctx.createLinearGradient(rect.x, rect.y, rect.x + rect.w, rect.y + rect.h);
      gradient.addColorStop(0, '#7c5cff');
      gradient.addColorStop(1, '#ff5c97');
      fillRoundRect(ctx, rect.x, rect.y, rect.w, rect.h, radius, gradient);
      strokeRoundRect(ctx, rect.x, rect.y, rect.w, rect.h, radius, 'rgba(255,255,255,0.6)', 1.2);
    } else {
      fillRoundRect(ctx, rect.x, rect.y, rect.w, rect.h, radius, 'rgba(10, 8, 30, 0.62)');
      strokeRoundRect(ctx, rect.x, rect.y, rect.w, rect.h, radius, 'rgba(255,255,255,0.2)', 1);
    }
    const label = `${index + 1} ${config.label}`;
    const size = fitFontSize(ctx, label, 700, rect.h * 0.44, rect.w - 12, 9);
    ctx.font = `700 ${size}px ${FONT_FAMILY}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = active ? '#ffffff' : 'rgba(232, 224, 255, 0.84)';
    ctx.fillText(label, rect.x + rect.w / 2, rect.y + rect.h / 2 + 0.5);
  }
  ctx.restore();
}

function drawComboPill(
  ctx: CanvasRenderingContext2D,
  layout: StackingLayout,
  engine: StackingEngine,
  visual: StackingVisualState,
): void {
  if (engine.status !== 'playing' || engine.perfectStreak < 2) return;
  const multiplier = comboMultiplierFor(engine.perfectStreak);
  const text = `完美连击 ×${engine.perfectStreak} · 倍率 ×${formatMultiplier(multiplier)}`;
  const baseSize = layout.short ? 11.5 : layout.compact ? 12.5 : 14;
  const pillH = layout.short ? 22 : 26;
  const maxW = layout.w - 28;
  const size = fitFontSize(ctx, text, 700, baseSize, maxW - 26, 9);
  ctx.save();
  setFont(ctx, size, 700);
  const textW = ctx.measureText(text).width;
  const pillW = Math.min(maxW, textW + 26);
  const cx = layout.w / 2;
  const cy = layout.playArea.y + 8 + pillH / 2;
  const pop = visual.reducedMotion ? 0 : clamp01(visual.streakPop);
  ctx.translate(cx, cy);
  ctx.scale(1 + pop * 0.1, 1 + pop * 0.1);
  fillRoundRect(ctx, -pillW / 2, -pillH / 2, pillW, pillH, pillH / 2, 'rgba(255, 186, 72, 0.18)');
  strokeRoundRect(
    ctx,
    -pillW / 2,
    -pillH / 2,
    pillW,
    pillH,
    pillH / 2,
    'rgba(255, 214, 130, 0.68)',
    1.2,
  );
  ctx.fillStyle = '#ffe7a8';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, 0, 0.5);
  ctx.restore();
}

function drawBanner(
  ctx: CanvasRenderingContext2D,
  layout: StackingLayout,
  engine: StackingEngine,
  visual: StackingVisualState,
): void {
  if (!visual.bannerText || visual.bannerLife <= 0) return;
  const elapsed = visual.bannerMaxLife - visual.bannerLife;
  const alphaIn = clamp01(elapsed / 120);
  const alphaOut = clamp01(visual.bannerLife / 240);
  const alpha = Math.min(alphaIn, alphaOut);
  if (alpha <= 0.01) return;
  const tone = BANNER_COLORS[visual.bannerTone] ?? BANNER_COLORS.info;
  const baseSize = layout.short ? 13 : layout.compact ? 14.5 : 16;
  const hasCombo = engine.status === 'playing' && engine.perfectStreak >= 2;
  const pillH = layout.short ? 28 : 32;
  const maxW = layout.w - 36;
  const size = fitFontSize(ctx, visual.bannerText, 700, baseSize, maxW - 28, 9.5);
  ctx.save();
  setFont(ctx, size, 700);
  const textW = ctx.measureText(visual.bannerText).width;
  const pillW = Math.min(maxW, textW + 28);
  const cx = layout.w / 2;
  const cy = layout.playArea.y + (hasCombo ? 42 : 18) + pillH / 2 + (1 - alphaIn) * -6;
  ctx.globalAlpha = alpha;
  fillRoundRect(
    ctx,
    cx - pillW / 2,
    cy - pillH / 2,
    pillW,
    pillH,
    pillH / 2,
    'rgba(8, 7, 26, 0.8)',
  );
  strokeRoundRect(ctx, cx - pillW / 2, cy - pillH / 2, pillW, pillH, pillH / 2, tone, 1.2);
  ctx.fillStyle = tone;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(visual.bannerText, cx, cy + 0.5);
  ctx.restore();
}

// ---------------------------------------------------------------------------------------
// Overlay cards
// ---------------------------------------------------------------------------------------

function drawCardShell(ctx: CanvasRenderingContext2D, card: Rect): void {
  ctx.save();
  ctx.shadowColor = 'rgba(0, 0, 0, 0.5)';
  ctx.shadowBlur = 32;
  ctx.shadowOffsetY = 12;
  roundedRectPath(ctx, card.x, card.y, card.w, card.h, 22);
  const gradient = ctx.createLinearGradient(card.x, card.y, card.x, card.y + card.h);
  gradient.addColorStop(0, 'rgba(30, 24, 70, 0.96)');
  gradient.addColorStop(1, 'rgba(13, 11, 36, 0.97)');
  ctx.fillStyle = gradient;
  ctx.fill();
  ctx.restore();

  strokeRoundRect(ctx, card.x, card.y, card.w, card.h, 22, 'rgba(255,255,255,0.16)', 1.2);
  const accent = ctx.createLinearGradient(card.x + 24, 0, card.x + card.w - 24, 0);
  accent.addColorStop(0, 'rgba(124, 92, 255, 0)');
  accent.addColorStop(0.5, 'rgba(255, 209, 102, 0.68)');
  accent.addColorStop(1, 'rgba(255, 92, 151, 0)');
  ctx.fillStyle = accent;
  ctx.fillRect(card.x + 24, card.y + 1, card.w - 48, 2);
}

function drawPrimaryButton(ctx: CanvasRenderingContext2D, rect: Rect, label: string): void {
  const radius = Math.min(rect.h / 2, 14);
  ctx.save();
  ctx.shadowColor = 'rgba(255, 170, 80, 0.35)';
  ctx.shadowBlur = 16;
  ctx.shadowOffsetY = 4;
  roundedRectPath(ctx, rect.x, rect.y, rect.w, rect.h, radius);
  const gradient = ctx.createLinearGradient(rect.x, rect.y, rect.x + rect.w, rect.y + rect.h);
  gradient.addColorStop(0, '#ffd166');
  gradient.addColorStop(0.55, '#ffb35c');
  gradient.addColorStop(1, '#ff8a70');
  ctx.fillStyle = gradient;
  ctx.fill();
  ctx.restore();

  ctx.save();
  strokeRoundRect(ctx, rect.x, rect.y, rect.w, rect.h, radius, 'rgba(255,255,255,0.55)', 1.2);
  fillRoundRect(
    ctx,
    rect.x + 4,
    rect.y + 2.5,
    rect.w - 8,
    rect.h * 0.4,
    Math.min(rect.h * 0.28, 10),
    'rgba(255,255,255,0.22)',
  );
  const size = fitFontSize(ctx, label, 800, Math.min(17, rect.h * 0.42), rect.w - 24, 11);
  ctx.font = `800 ${size}px ${FONT_FAMILY}`;
  ctx.fillStyle = '#2a1538';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(label, rect.x + rect.w / 2, rect.y + rect.h / 2 + 0.5);
  ctx.restore();
}

function drawMedalIcon(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  radius: number,
  medal: MedalDef | null,
  dim: boolean,
): void {
  ctx.save();
  if (!medal || dim) {
    ctx.beginPath();
    ctx.arc(cx, cy, radius, 0, TAU);
    ctx.fillStyle = 'rgba(255,255,255,0.08)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(220,210,240,0.4)';
    ctx.lineWidth = 1.4;
    ctx.stroke();
    ctx.strokeStyle = 'rgba(220,210,240,0.45)';
    ctx.lineWidth = 1.1;
    ctx.beginPath();
    ctx.moveTo(cx, cy - radius * 0.5);
    ctx.lineTo(cx + radius * 0.38, cy);
    ctx.lineTo(cx, cy + radius * 0.5);
    ctx.lineTo(cx - radius * 0.38, cy);
    ctx.closePath();
    ctx.stroke();
    ctx.restore();
    return;
  }
  const gradient = ctx.createLinearGradient(cx - radius, cy - radius, cx + radius, cy + radius);
  gradient.addColorStop(0, medal.accent);
  gradient.addColorStop(0.45, medal.color);
  gradient.addColorStop(1, mixColor(medal.color, '#1a1030', 0.4));
  ctx.beginPath();
  ctx.arc(cx, cy, radius, 0, TAU);
  ctx.fillStyle = gradient;
  ctx.fill();
  ctx.strokeStyle = 'rgba(255,255,255,0.7)';
  ctx.lineWidth = 1.2;
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(cx, cy, radius * 0.72, 0, TAU);
  ctx.strokeStyle = 'rgba(40, 24, 60, 0.28)';
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.fillStyle = 'rgba(255, 255, 255, 0.94)';
  ctx.beginPath();
  ctx.moveTo(cx, cy - radius * 0.46);
  ctx.lineTo(cx + radius * 0.34, cy);
  ctx.lineTo(cx, cy + radius * 0.46);
  ctx.lineTo(cx - radius * 0.34, cy);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

/** 开始/结算卡片里的迷你积木塔装饰。 */
function drawMiniTower(
  ctx: CanvasRenderingContext2D,
  cx: number,
  bottomY: number,
  availableH: number,
  innerW: number,
): void {
  const specs: readonly (readonly [number, number, number])[] = [
    [0.86, 0, 1],
    [0.74, -0.02, 2],
    [0.62, 0.04, 3],
    [0.52, -0.05, 4],
    [0.42, 0.02, 5],
  ];
  const blockH = 8.5;
  const gap = 2.4;
  const totalH = specs.length * blockH + (specs.length - 1) * gap;
  if (availableH < totalH + 4) return;
  const baseW = Math.min(innerW * 0.8, 196);
  let y = bottomY - blockH;
  for (const [widthRatio, offsetRatio, layer] of specs) {
    const w = baseW * widthRatio;
    const x = cx - w / 2 + baseW * offsetRatio;
    const palette = layerPalette(layer);
    roundedRectPath(ctx, x, y, w, blockH, 3);
    const gradient = ctx.createLinearGradient(x, y, x, y + blockH);
    gradient.addColorStop(0, palette.light);
    gradient.addColorStop(0.45, palette.main);
    gradient.addColorStop(1, palette.dark);
    ctx.fillStyle = gradient;
    ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.28)';
    ctx.lineWidth = 0.8;
    ctx.stroke();
    if (layer === 5) {
      const gx = x + w / 2;
      const gy = y + blockH / 2;
      const r = 2.5;
      ctx.fillStyle = 'rgba(255,244,190,0.95)';
      ctx.beginPath();
      ctx.moveTo(gx, gy - r);
      ctx.lineTo(gx + r * 0.72, gy);
      ctx.lineTo(gx, gy + r);
      ctx.lineTo(gx - r * 0.72, gy);
      ctx.closePath();
      ctx.fill();
    }
    y -= blockH + gap;
  }
  ctx.fillStyle = 'rgba(255, 232, 160, 0.85)';
  ctx.beginPath();
  ctx.arc(cx + baseW * 0.4, bottomY - totalH - 4, 2, 0, TAU);
  ctx.fill();
  ctx.beginPath();
  ctx.arc(cx - baseW * 0.44, bottomY - totalH * 0.55, 1.6, 0, TAU);
  ctx.fill();
}

function drawOverlayDim(ctx: CanvasRenderingContext2D, layout: StackingLayout): void {
  ctx.save();
  ctx.fillStyle = 'rgba(5, 4, 18, 0.46)';
  ctx.fillRect(0, 0, layout.w, layout.h);
  ctx.restore();
}

function drawIdleCard(
  ctx: CanvasRenderingContext2D,
  layout: StackingLayout,
  engine: StackingEngine,
  visual: StackingVisualState,
): void {
  const { card, cardTiny } = layout;
  const config = difficultyConfig(engine.difficulty);
  const best = visual.best;
  const cx = card.x + card.w / 2;
  const padX = cardTiny ? 16 : 22;
  const innerW = card.w - padX * 2;

  drawOverlayDim(ctx, layout);
  drawCardShell(ctx, card);

  const titleSize = cardTiny ? 21 : layout.compact ? 28 : 32;
  const titleY = card.y + (cardTiny ? 30 : 50);
  drawCenteredText(ctx, '叠叠高', cx, titleY, {
    size: titleSize,
    weight: 800,
    color: '#fff7e8',
  });
  const underlineY = titleY + titleSize * 0.6;
  fillRoundRect(ctx, cx - 18, underlineY, 36, 3, 1.5, '#ffd166');

  let y = underlineY + (cardTiny ? 18 : 24);
  if (!cardTiny) {
    drawCenteredText(ctx, '横移落块 · 叠出你的最高塔', cx, y, {
      size: 13.5,
      weight: 500,
      color: 'rgba(222, 212, 248, 0.86)',
    });
    y += 24;
  }

  // Current difficulty blurb pill.
  const diffText = `${config.label}模式 · ${config.blurb}`;
  const diffSize = fitFontSize(ctx, diffText, 600, cardTiny ? 11.5 : 12.5, innerW - 16, 9);
  ctx.save();
  setFont(ctx, diffSize, 600);
  const diffW = Math.min(innerW, ctx.measureText(diffText).width + 20);
  ctx.restore();
  fillRoundRect(ctx, cx - diffW / 2, y - 11, diffW, 22, 11, 'rgba(78, 214, 200, 0.14)');
  strokeRoundRect(ctx, cx - diffW / 2, y - 11, diffW, 22, 11, 'rgba(120, 240, 225, 0.34)', 1);
  drawCenteredText(ctx, diffText, cx, y + 0.5, { size: diffSize, weight: 600, color: '#a9f0e6' });
  y += cardTiny ? 24 : 34;

  // Best record for this difficulty.
  const bestText =
    best.score > 0
      ? `本难度最佳 ${formatScore(best.score)} 分${best.height > 0 ? ` · ${best.height} 层` : ''}`
      : '本难度还没有纪录，来创造第一个吧';
  const bestSize = fitFontSize(ctx, bestText, 700, cardTiny ? 12 : 14, innerW, 10);
  drawCenteredText(ctx, bestText, cx, y, { size: bestSize, weight: 700, color: '#ffe3a3' });
  y += cardTiny ? 17 : 24;

  const bestMedal = best.height > 0 ? medalForHeight(best.height) : null;
  const medalText = bestMedal
    ? `已获 ${bestMedal.label}奖牌 · 奖牌里程碑 ${MEDALS.map((medal) => medal.height).join(' / ')} 层`
    : `奖牌里程碑：${MEDALS.map((medal) => medal.height).join(' / ')} 层`;
  const medalSize = fitFontSize(ctx, medalText, 500, cardTiny ? 10.5 : 11.5, innerW, 9);
  drawCenteredText(ctx, medalText, cx, y, {
    size: medalSize,
    weight: 500,
    color: 'rgba(210, 198, 240, 0.8)',
  });

  const button = layout.primaryButton;
  const hint = '点击任意处 / 空格 落块 · R 重开';
  const hintSize = fitFontSize(ctx, hint, 500, cardTiny ? 10.5 : 12, innerW, 9);
  const hintY = button.y - (cardTiny ? 12 : 20);
  drawCenteredText(ctx, hint, cx, hintY, {
    size: hintSize,
    weight: 500,
    color: 'rgba(208, 196, 238, 0.72)',
  });

  // Decorative mini tower between the text block and the hint when there is room.
  const topLimit = y + medalSize * 0.5 + 6;
  const bottomLimit = hintY - hintSize * 0.6 - 8;
  const miniTowerH = 5 * 8.5 + 4 * 2.4;
  if (bottomLimit - topLimit >= miniTowerH + 4 && innerW >= 150) {
    const bottomY = (topLimit + bottomLimit) / 2 + miniTowerH / 2;
    drawMiniTower(ctx, cx, bottomY, bottomLimit - topLimit, innerW);
  }

  drawPrimaryButton(ctx, button, '开始游戏');
}

interface StatSpec {
  label: string;
  value: string;
}

function drawStatTile(
  ctx: CanvasRenderingContext2D,
  rect: Rect,
  spec: StatSpec,
  compactTile: boolean,
): void {
  fillRoundRect(ctx, rect.x, rect.y, rect.w, rect.h, 10, 'rgba(255,255,255,0.06)');
  strokeRoundRect(ctx, rect.x, rect.y, rect.w, rect.h, 10, 'rgba(255,255,255,0.09)', 1);
  const labelSize = fitFontSize(ctx, spec.label, 600, compactTile ? 9.5 : 10.5, rect.w - 10, 8);
  drawCenteredText(ctx, spec.label, rect.x + rect.w / 2, rect.y + rect.h * 0.3, {
    size: labelSize,
    weight: 600,
    color: 'rgba(208, 196, 238, 0.78)',
  });
  const valueSize = fitFontSize(ctx, spec.value, 800, compactTile ? 15 : 18, rect.w - 10, 10);
  drawCenteredText(ctx, spec.value, rect.x + rect.w / 2, rect.y + rect.h * 0.68, {
    size: valueSize,
    weight: 800,
    color: '#fff7e8',
  });
}

function drawMedalRow(
  ctx: CanvasRenderingContext2D,
  cx: number,
  y: number,
  height: number,
  innerW: number,
  compactRow: boolean,
): void {
  const medal = medalForHeight(height);
  const next = nextMedalForHeight(height);
  let text: string;
  if (medal) {
    text = `达成 ${medal.label}奖牌 · ${medal.height} 层`;
    if (next) text += ` · 下一枚 ${next.height} 层`;
  } else {
    const target = next ?? MEDALS[0];
    text = `距离${target.label}奖牌还差 ${Math.max(0, target.height - height)} 层`;
  }
  const iconR = compactRow ? 8.5 : 10;
  const gap = 6;
  const baseSize = compactRow ? 11.5 : 12.5;
  const textMax = innerW - iconR * 2 - gap;
  const size = fitFontSize(ctx, text, 700, baseSize, textMax, 9);
  ctx.save();
  setFont(ctx, size, 700);
  const textW = ctx.measureText(text).width;
  ctx.restore();
  const groupW = iconR * 2 + gap + textW;
  const startX = cx - groupW / 2;
  drawMedalIcon(ctx, startX + iconR, y, iconR, medal, !medal);
  ctx.save();
  setFont(ctx, size, 700);
  ctx.fillStyle = medal ? medal.accent : 'rgba(210, 198, 240, 0.8)';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, startX + iconR * 2 + gap, y + 0.5);
  ctx.restore();
}

function drawOverCard(
  ctx: CanvasRenderingContext2D,
  layout: StackingLayout,
  engine: StackingEngine,
  visual: StackingVisualState,
): void {
  const { card, cardTiny } = layout;
  const summary = visual.summary;
  if (!summary) return;
  const config = difficultyConfig(engine.difficulty);
  const best = visual.best;
  const cx = card.x + card.w / 2;
  const padX = cardTiny ? 14 : 20;
  const innerW = card.w - padX * 2;

  drawOverlayDim(ctx, layout);
  drawCardShell(ctx, card);

  const loose = !cardTiny && card.h > 350;
  const titleSize = cardTiny ? 20 : layout.compact ? 26 : 30;
  const titleY = card.y + (cardTiny ? 28 : loose ? 50 : 46);
  drawCenteredText(ctx, visual.newRecord ? '新纪录！' : '本局结束', cx, titleY, {
    size: titleSize,
    weight: 800,
    color: visual.newRecord ? '#ffe08a' : '#fff7e8',
  });

  let y = titleY + (cardTiny ? 12 : loose ? 24 : 22);
  if (!cardTiny) {
    drawCenteredText(ctx, `${config.label}模式 · 高度 ${summary.height} 层`, cx, y, {
      size: 12.5,
      weight: 500,
      color: 'rgba(222, 212, 248, 0.82)',
    });
    y += loose ? 22 : 21;
  }

  const stats: readonly StatSpec[] = [
    { label: '得分', value: formatScore(summary.score) },
    { label: '最高层数', value: String(summary.height) },
    { label: '完美次数', value: String(summary.perfectCount) },
    { label: '最高连击', value: String(summary.bestStreak) },
  ];

  const tileY = y + (loose ? 6 : 2);
  if (cardTiny) {
    const gap = 6;
    const tileW = (innerW - gap * 3) / 4;
    const tileH = 42;
    for (let index = 0; index < stats.length; index += 1) {
      drawStatTile(
        ctx,
        { x: card.x + padX + index * (tileW + gap), y: tileY, w: tileW, h: tileH },
        stats[index],
        true,
      );
    }
    y = tileY + tileH + 10;
  } else {
    const gap = loose ? 10 : 8;
    const tileW = (innerW - gap) / 2;
    const tileH = loose ? 50 : card.w < 320 ? 42 : 46;
    for (let index = 0; index < stats.length; index += 1) {
      const col = index % 2;
      const row = Math.floor(index / 2);
      drawStatTile(
        ctx,
        {
          x: card.x + padX + col * (tileW + gap),
          y: tileY + row * (tileH + gap),
          w: tileW,
          h: tileH,
        },
        stats[index],
        false,
      );
    }
    y = tileY + tileH * 2 + gap + (loose ? 20 : 14);
  }

  drawMedalRow(ctx, cx, y, summary.height, innerW, cardTiny);
  y += cardTiny ? 20 : loose ? 32 : 26;

  const bestText =
    best.height > 0
      ? `本难度最佳 ${formatScore(best.score)} 分 · 最高 ${best.height} 层`
      : `本难度最佳 ${formatScore(best.score)} 分`;
  const bestSize = fitFontSize(ctx, bestText, 600, cardTiny ? 11.5 : 12.5, innerW, 9);
  drawCenteredText(ctx, bestText, cx, y, {
    size: bestSize,
    weight: 600,
    color: '#ffe3a3',
  });

  const button = layout.primaryButton;
  const hint = '点击任意处 / 空格 再来一局';
  const hintSize = fitFontSize(ctx, hint, 500, cardTiny ? 10 : 11.5, innerW, 9);
  const hintY = button.y - (cardTiny ? 11 : 18);
  if (hintY > y + bestSize * 0.5 + 8) {
    drawCenteredText(ctx, hint, cx, hintY, {
      size: hintSize,
      weight: 500,
      color: 'rgba(208, 196, 238, 0.72)',
    });
  }

  drawPrimaryButton(ctx, button, '再来一局');
}

// ---------------------------------------------------------------------------------------
// Scene entry
// ---------------------------------------------------------------------------------------

export function drawScene(
  ctx: CanvasRenderingContext2D,
  layout: StackingLayout,
  engine: StackingEngine,
  visual: StackingVisualState,
): void {
  const dpr = layout.dpr || 1;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'source-over';
  ctx.clearRect(0, 0, layout.w, layout.h);

  const skyT = skyProgressFor(engine.height);
  const palette = skyPaletteAt(skyT);

  ctx.save();
  drawSky(ctx, layout, palette, skyT, visual);

  // World layer: clipped to the play area so the tower never paints over HUD/pills.
  ctx.save();
  ctx.beginPath();
  ctx.rect(layout.playArea.x, layout.playArea.y, layout.playArea.w, layout.playArea.h);
  ctx.clip();
  ctx.translate(visual.shakeX, visual.shakeY);
  drawTower(ctx, layout, engine, visual);
  drawWorldEffects(ctx, layout, engine, visual);
  ctx.restore();

  drawFlash(ctx, layout, visual);

  if (engine.status === 'idle') {
    drawIdleCard(ctx, layout, engine, visual);
  } else if (engine.status === 'over') {
    drawOverCard(ctx, layout, engine, visual);
  }

  drawHud(ctx, layout, engine, visual);
  drawComboPill(ctx, layout, engine, visual);
  if (engine.status === 'playing') drawBanner(ctx, layout, engine, visual);
  ctx.restore();
}
