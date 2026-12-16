/**
 * 像素跳跳（pixel-jump）Canvas 2D 渲染层。
 *
 * 原创像素风：分层天空、像素太阳/星星、视差山脊与云朵、砖土与草皮地块、会摆动的
 * 围巾小人、旋转金币、金属尖刺、巡逻软泥怪、存档旗与终点大旗，以及 HUD 与
 * 开始 / 暂停 / 过关 / 失败遮罩。渲染器只读引擎状态，不修改任何规则。
 *
 * 该模块不触碰 DOM 全局对象，只接收现成的 canvas context，便于在游戏层复用。
 */

import {
  FIELD_HEIGHT,
  TILE,
  VIEW_MIN_WIDTH,
  type CheckpointState,
  type CoinState,
  type EnemyState,
  type LevelRuntime,
  type PixelJumpEngine,
  type PlayerState,
  type SpikeState,
} from './engine';

const FONT_UI =
  "system-ui, 'Segoe UI', 'PingFang SC', 'Hiragino Sans GB', 'Microsoft YaHei', 'Noto Sans SC', sans-serif";
const FONT_MONO =
  "'SFMono-Regular', 'Cascadia Mono', Consolas, 'PingFang SC', 'Microsoft YaHei', monospace";

export interface PixelJumpLayout {
  width: number;
  height: number;
  dpr: number;
  scale: number;
  fieldX: number;
  fieldY: number;
  fieldWidth: number;
  fieldHeight: number;
  /** World pixels visible across the canvas width. */
  visibleWorldWidth: number;
  compact: boolean;
  pad: number;
}

export interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  maxLife: number;
  size: number;
  color: string;
  kind: 'dust' | 'spark' | 'confetti';
}

export interface PixelJumpVisual {
  timeMs: number;
  reducedMotion: boolean;
  particles: readonly Particle[];
  shakeX: number;
  shakeY: number;
  /** 0..1 red damage flash. */
  hitFlash: number;
  bannerText: string;
  /** 0..1 remaining banner lifetime. */
  bannerTimer: number;
}

export interface OverlayAction {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface DrawResult {
  /** Primary overlay button in CSS pixels, or null when no button is shown. */
  primaryAction: OverlayAction | null;
}

interface ThemePalette {
  skyTop: string;
  skyMid: string;
  skyLow: string;
  sun: string;
  sunGlow: string;
  farRidge: string;
  nearRidge: string;
  cloud: string;
  starAlpha: number;
  grass: string;
  grassLight: string;
  grassDark: string;
  soil: string;
  soilDark: string;
  brick: string;
  accent: string;
  accentDark: string;
  coin: string;
  coinDark: string;
  enemy: string;
  enemyDark: string;
  hazard: string;
  hazardDark: string;
}

const THEMES: readonly ThemePalette[] = [
  {
    skyTop: '#3d8fd1',
    skyMid: '#8fd3f4',
    skyLow: '#fdf3d3',
    sun: '#fff6c9',
    sunGlow: 'rgba(255, 236, 160, 0.35)',
    farRidge: '#8db9cf',
    nearRidge: '#5b9c85',
    cloud: '#ffffff',
    starAlpha: 0,
    grass: '#65d06f',
    grassLight: '#b7f08c',
    grassDark: '#2f8f4e',
    soil: '#b06a3c',
    soilDark: '#7c4526',
    brick: '#c4814f',
    accent: '#ffb703',
    accentDark: '#b97200',
    coin: '#ffd23f',
    coinDark: '#d99a00',
    enemy: '#a78bfa',
    enemyDark: '#6d4ac2',
    hazard: '#cbd5e1',
    hazardDark: '#64748b',
  },
  {
    skyTop: '#3b1f66',
    skyMid: '#c95572',
    skyLow: '#ffc97a',
    sun: '#ffe2a8',
    sunGlow: 'rgba(255, 168, 96, 0.4)',
    farRidge: '#7b4a7a',
    nearRidge: '#4c2c52',
    cloud: '#f8c6b4',
    starAlpha: 0.24,
    grass: '#8fd17a',
    grassLight: '#c8ef9a',
    grassDark: '#4d8f4a',
    soil: '#8a4f2f',
    soilDark: '#5c2f1c',
    brick: '#a4633c',
    accent: '#ffd166',
    accentDark: '#c08a12',
    coin: '#ffe066',
    coinDark: '#d9a400',
    enemy: '#f472b6',
    enemyDark: '#a6256b',
    hazard: '#e2e8f0',
    hazardDark: '#64748b',
  },
  {
    skyTop: '#131a45',
    skyMid: '#4f3379',
    skyLow: '#c96f6a',
    sun: '#ffe3b8',
    sunGlow: 'rgba(255, 190, 150, 0.3)',
    farRidge: '#3a2e63',
    nearRidge: '#241b44',
    cloud: '#b797c9',
    starAlpha: 0.5,
    grass: '#79c2a7',
    grassLight: '#b4f0d4',
    grassDark: '#3b7f6d',
    soil: '#55406a',
    soilDark: '#332546',
    brick: '#6b527f',
    accent: '#a78bfa',
    accentDark: '#6d4ac2',
    coin: '#ffe066',
    coinDark: '#cf9a00',
    enemy: '#fb7185',
    enemyDark: '#a11d3e',
    hazard: '#cbd5e1',
    hazardDark: '#556175',
  },
  {
    skyTop: '#050a20',
    skyMid: '#101a46',
    skyLow: '#2a3374',
    sun: '#e6efff',
    sunGlow: 'rgba(190, 214, 255, 0.28)',
    farRidge: '#1b2452',
    nearRidge: '#11173a',
    cloud: '#4a5a92',
    starAlpha: 1,
    grass: '#4f8a9c',
    grassLight: '#8fd1d8',
    grassDark: '#2a5a68',
    soil: '#26324f',
    soilDark: '#161d33',
    brick: '#33456a',
    accent: '#7dd3fc',
    accentDark: '#0284c7',
    coin: '#ffe066',
    coinDark: '#c99a00',
    enemy: '#f0abfc',
    enemyDark: '#a21caf',
    hazard: '#e2e8f0',
    hazardDark: '#475569',
  },
  {
    skyTop: '#0d3b66',
    skyMid: '#3aa6b9',
    skyLow: '#d9f2ec',
    sun: '#fef9c3',
    sunGlow: 'rgba(255, 245, 180, 0.32)',
    farRidge: '#4a8fa8',
    nearRidge: '#2f6d75',
    cloud: '#f2fbf8',
    starAlpha: 0,
    grass: '#6ee7b7',
    grassLight: '#b8f7d9',
    grassDark: '#2f9e7b',
    soil: '#7c5a44',
    soilDark: '#523927',
    brick: '#946b4f',
    accent: '#fbbf24',
    accentDark: '#b97c00',
    coin: '#ffd23f',
    coinDark: '#d99a00',
    enemy: '#fca5a5',
    enemyDark: '#b91c1c',
    hazard: '#cbd5e1',
    hazardDark: '#5b6b7c',
  },
  {
    skyTop: '#4a1f22',
    skyMid: '#c9553d',
    skyLow: '#f6c177',
    sun: '#ffe8b0',
    sunGlow: 'rgba(255, 196, 120, 0.36)',
    farRidge: '#7a4038',
    nearRidge: '#4a2622',
    cloud: '#f5c9a8',
    starAlpha: 0.14,
    grass: '#b5c95a',
    grassLight: '#e3ec8d',
    grassDark: '#6d7f2e',
    soil: '#8a5a2b',
    soilDark: '#5b3817',
    brick: '#a06a35',
    accent: '#f97316',
    accentDark: '#b94700',
    coin: '#ffd23f',
    coinDark: '#d99a00',
    enemy: '#fbbf24',
    enemyDark: '#b45309',
    hazard: '#d6d3d1',
    hazardDark: '#78716c',
  },
  {
    skyTop: '#0b0618',
    skyMid: '#3b1263',
    skyLow: '#7c1d4f',
    sun: '#f9a8d4',
    sunGlow: 'rgba(244, 114, 182, 0.3)',
    farRidge: '#2c1448',
    nearRidge: '#1a0b2e',
    cloud: '#8b5aa8',
    starAlpha: 0.9,
    grass: '#2dd4bf',
    grassLight: '#99f6e4',
    grassDark: '#0f766e',
    soil: '#2b1440',
    soilDark: '#180b26',
    brick: '#3f2160',
    accent: '#f472b6',
    accentDark: '#be185d',
    coin: '#ffe066',
    coinDark: '#d9a400',
    enemy: '#a78bfa',
    enemyDark: '#6d28d9',
    hazard: '#e2e8f0',
    hazardDark: '#4c1d95',
  },
];

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function hash01(seed: number): number {
  const value = Math.sin(seed * 127.1 + 311.7) * 43758.5453;
  return value - Math.floor(value);
}

function roundRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  radius: number,
): void {
  const r = Math.min(Math.max(0, radius), Math.abs(w) / 2, Math.abs(h) / 2);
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

function fillRect(
  ctx: CanvasRenderingContext2D,
  color: string,
  x: number,
  y: number,
  w: number,
  h: number,
): void {
  ctx.fillStyle = color;
  ctx.fillRect(x, y, w, h);
}

export function computeLayout(width: number, height: number, dpr: number): PixelJumpLayout {
  const safeW = Math.max(1, width);
  const safeH = Math.max(1, height);
  const scale = Math.max(0.01, Math.min(safeH / FIELD_HEIGHT, safeW / VIEW_MIN_WIDTH));
  const fieldHeight = FIELD_HEIGHT * scale;
  const compact = safeW < 560;
  return {
    width: safeW,
    height: safeH,
    dpr: Math.max(0.5, dpr),
    scale,
    fieldX: 0,
    fieldY: Math.max(0, (safeH - fieldHeight) / 2),
    fieldWidth: safeW,
    fieldHeight,
    visibleWorldWidth: safeW / scale,
    compact,
    pad: compact ? 8 : 12,
  };
}

/** Formats milliseconds as `m:ss.d` (tenths), e.g. 63_450 → `1:03.4`. */
export function formatTime(ms: number): string {
  const safe = Number.isFinite(ms) ? Math.max(0, ms) : 0;
  const tenthsTotal = Math.floor(Math.round(safe) / 100);
  const tenths = tenthsTotal % 10;
  const secondsTotal = Math.floor(tenthsTotal / 10);
  const seconds = secondsTotal % 60;
  const minutes = Math.floor(secondsTotal / 60);
  return `${minutes}:${String(seconds).padStart(2, '0')}.${tenths}`;
}

function themeFor(level: LevelRuntime): ThemePalette {
  return THEMES[clamp(level.theme, 0, THEMES.length - 1)]!;
}

export function drawScene(
  ctx: CanvasRenderingContext2D,
  layout: PixelJumpLayout,
  engine: PixelJumpEngine,
  visual: PixelJumpVisual,
): DrawResult {
  const state = engine.state;
  const theme = themeFor(state.level);
  ctx.setTransform(layout.dpr, 0, 0, layout.dpr, 0, 0);
  ctx.clearRect(0, 0, layout.width, layout.height);
  ctx.imageSmoothingEnabled = false;

  drawSky(ctx, layout, theme, visual);
  drawParallax(ctx, layout, theme, state.cameraX, visual);

  ctx.save();
  ctx.beginPath();
  ctx.rect(0, layout.fieldY, layout.width, layout.fieldHeight);
  ctx.clip();
  ctx.translate(visual.shakeX, visual.shakeY);
  ctx.translate(0, layout.fieldY);
  ctx.scale(layout.scale, layout.scale);
  ctx.translate(-state.cameraX, 0);
  drawWorld(ctx, layout, state.level, engine, visual);
  ctx.restore();

  drawHitFlash(ctx, layout, visual);
  drawHud(ctx, layout, engine);
  drawBanner(ctx, layout, visual);

  const primaryAction = drawOverlay(ctx, layout, engine);
  return { primaryAction };
}

function drawSky(
  ctx: CanvasRenderingContext2D,
  layout: PixelJumpLayout,
  theme: ThemePalette,
  visual: PixelJumpVisual,
): void {
  const gradient = ctx.createLinearGradient(0, 0, 0, layout.height);
  gradient.addColorStop(0, theme.skyTop);
  gradient.addColorStop(0.55, theme.skyMid);
  gradient.addColorStop(1, theme.skyLow);
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, layout.width, layout.height);

  if (theme.starAlpha > 0) {
    const count = Math.round((layout.width * layout.height) / 9000);
    for (let index = 0; index < count; index += 1) {
      const x = hash01(index * 3.1 + 1) * layout.width;
      const y = hash01(index * 7.7 + 4) * layout.height * 0.62;
      const twinkle = visual.reducedMotion
        ? 0.7
        : 0.45 + 0.55 * Math.abs(Math.sin(visual.timeMs / 1400 + index));
      ctx.globalAlpha = clamp(theme.starAlpha * twinkle, 0, 1);
      const size = hash01(index * 5.3) > 0.82 ? 3 : 2;
      fillRect(ctx, '#f8fafc', Math.round(x), Math.round(y), size, size);
      if (hash01(index * 2.2) > 0.94) {
        fillRect(ctx, '#f8fafc', Math.round(x) - 2, Math.round(y) + 1, 7, 1);
        fillRect(ctx, '#f8fafc', Math.round(x) + 1, Math.round(y) - 2, 1, 7);
      }
    }
    ctx.globalAlpha = 1;
  }

  const sunX = layout.fieldX + layout.width * 0.8;
  const sunY = layout.fieldY + layout.fieldHeight * 0.17;
  const glowRadius = Math.max(60, layout.fieldHeight * 0.3);
  const glow = ctx.createRadialGradient(sunX, sunY, 0, sunX, sunY, glowRadius);
  glow.addColorStop(0, theme.sunGlow);
  glow.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = glow;
  ctx.fillRect(sunX - glowRadius, sunY - glowRadius, glowRadius * 2, glowRadius * 2);

  const pixel = Math.max(3, Math.round(layout.fieldHeight / 96));
  for (let row = -5; row <= 5; row += 1) {
    for (let col = -5; col <= 5; col += 1) {
      if (Math.hypot(col, row) > 5) continue;
      fillRect(
        ctx,
        theme.sun,
        Math.round(sunX + col * pixel - pixel / 2),
        Math.round(sunY + row * pixel - pixel / 2),
        pixel,
        pixel,
      );
    }
  }
}

function drawParallax(
  ctx: CanvasRenderingContext2D,
  layout: PixelJumpLayout,
  theme: ThemePalette,
  cameraX: number,
  visual: PixelJumpVisual,
): void {
  const bottom = layout.fieldY + layout.fieldHeight;
  const base = bottom - layout.fieldHeight * 0.08;

  drawRidge(
    ctx,
    layout,
    cameraX * 0.14,
    theme.farRidge,
    base - layout.fieldHeight * 0.06,
    layout.fieldHeight * 0.22,
    1.7,
  );
  drawRidge(ctx, layout, cameraX * 0.3, theme.nearRidge, base, layout.fieldHeight * 0.15, 4.1);

  const drift = visual.reducedMotion ? 0 : visual.timeMs / 9000;
  for (let index = 0; index < 4; index += 1) {
    const span = layout.width + 260;
    const raw =
      hash01(index * 9.3 + 2) * span - cameraX * 0.22 - drift * (index % 2 === 0 ? 10 : 16);
    const x = (((raw % span) + span) % span) - 120;
    const y = layout.fieldY + layout.fieldHeight * (0.12 + index * 0.075);
    drawCloud(ctx, theme.cloud, x, y, 0.9 + (index % 3) * 0.22);
  }
}

function drawRidge(
  ctx: CanvasRenderingContext2D,
  layout: PixelJumpLayout,
  shiftWorld: number,
  color: string,
  baseline: number,
  amplitude: number,
  seed: number,
): void {
  const step = Math.max(8, Math.round(layout.width / 64));
  const shift = shiftWorld * layout.scale;
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(0, layout.fieldY + layout.fieldHeight + 2);
  for (let x = 0; x <= layout.width + step; x += step) {
    const wx = (x + shift) / (layout.width / 6);
    const jag = 0.55 + 0.28 * Math.sin(wx * 3.1 + seed) + 0.17 * Math.sin(wx * 7.7 + seed * 2.3);
    const height = clamp(jag, 0.15, 1) * amplitude;
    ctx.lineTo(x, baseline - height);
  }
  ctx.lineTo(layout.width + step, layout.fieldY + layout.fieldHeight + 2);
  ctx.closePath();
  ctx.fill();

  // Sunlit rim on the far side of the ridge.
  ctx.globalAlpha = 0.16;
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, baseline - amplitude - 2, layout.width, 2);
  ctx.globalAlpha = 1;
}

function drawCloud(
  ctx: CanvasRenderingContext2D,
  color: string,
  x: number,
  y: number,
  scale: number,
): void {
  const unit = 6 * scale;
  ctx.globalAlpha = 0.25;
  const rows: readonly [number, number, number][] = [
    [3, 0, 6],
    [2, 1, 8],
    [1, 2, 10],
    [0, 3, 12],
    [1, 4, 10],
  ];
  for (const [col, row, width] of rows) {
    fillRect(ctx, color, x + col * unit, y + row * unit, width * unit, unit);
  }
  ctx.globalAlpha = 1;
}

function drawWorld(
  ctx: CanvasRenderingContext2D,
  layout: PixelJumpLayout,
  level: LevelRuntime,
  engine: PixelJumpEngine,
  visual: PixelJumpVisual,
): void {
  const theme = themeFor(level);
  drawTiles(ctx, level, engine.state.cameraX, layout.visibleWorldWidth, theme);
  for (const spike of level.spikes) drawSpikes(ctx, spike, theme);
  for (const checkpoint of level.checkpoints) drawCheckpoint(ctx, checkpoint, visual, theme);
  drawGoal(ctx, level, visual, theme);
  for (const coin of level.coins) drawCoin(ctx, coin, visual, theme);
  for (const enemy of level.enemies) drawEnemy(ctx, enemy, visual, theme);
  drawPlayer(ctx, engine.state.player, visual, theme);
  drawParticles(ctx, visual.particles);
}

function solidAt(level: LevelRuntime, col: number, row: number): boolean {
  if (col < 0 || col >= level.width || row < 0 || row >= level.height) return false;
  return level.solid[row * level.width + col] === 1;
}

function drawTiles(
  ctx: CanvasRenderingContext2D,
  level: LevelRuntime,
  cameraX: number,
  viewWidth: number,
  theme: ThemePalette,
): void {
  const startCol = Math.max(0, Math.floor(cameraX / TILE) - 1);
  const endCol = Math.min(level.width - 1, Math.ceil((cameraX + viewWidth) / TILE) + 1);
  for (let row = 0; row < level.height; row += 1) {
    for (let col = startCol; col <= endCol; col += 1) {
      if (!solidAt(level, col, row)) continue;
      const exposedTop = !solidAt(level, col, row - 1);
      const exposedLeft = !solidAt(level, col - 1, row);
      const exposedRight = !solidAt(level, col + 1, row);
      drawTileCell(
        ctx,
        col * TILE,
        row * TILE,
        exposedTop,
        exposedLeft,
        exposedRight,
        theme,
        col * 31 + row * 17,
      );
    }
  }
}

function drawTileCell(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  exposedTop: boolean,
  exposedLeft: boolean,
  exposedRight: boolean,
  theme: ThemePalette,
  seed: number,
): void {
  const shade = hash01(seed);
  fillRect(ctx, theme.soil, x, y, TILE, TILE);
  fillRect(ctx, shade > 0.5 ? theme.soilDark : theme.brick, x + 2, y + 14, TILE - 4, 2);
  fillRect(ctx, theme.soilDark, x + (shade > 0.5 ? 10 : 20), y + 16, 2, TILE - 16);
  fillRect(ctx, theme.soilDark, x, y + TILE - 3, TILE, 3);

  if (exposedTop) {
    fillRect(ctx, theme.grass, x, y, TILE, 9);
    fillRect(ctx, theme.grassLight, x, y, TILE, 3);
    fillRect(ctx, theme.grassDark, x, y + 9, TILE, 2);
    for (let blade = 0; blade < 3; blade += 1) {
      const bx = x + 3 + Math.floor(hash01(seed + blade * 7.3) * (TILE - 8));
      const bh = 3 + Math.floor(hash01(seed + blade * 3.9) * 4);
      fillRect(ctx, theme.grassDark, bx, y - bh, 2, bh);
      fillRect(ctx, theme.grassLight, bx - 2, y - bh + 1, 2, 2);
    }
    fillRect(ctx, theme.grassDark, x, y + 11, TILE, 1);
  }
  if (exposedLeft) {
    fillRect(ctx, theme.soilDark, x, y, 2, TILE);
    if (exposedTop) fillRect(ctx, theme.grassDark, x, y, 2, 11);
  }
  if (exposedRight) {
    fillRect(ctx, theme.soilDark, x + TILE - 2, y, 2, TILE);
    if (exposedTop) fillRect(ctx, theme.grassDark, x + TILE - 2, y, 2, 11);
  }
  if (shade > 0.78) {
    fillRect(ctx, 'rgba(255,255,255,0.08)', x + 5, y + 18, 4, 3);
  }
}

function drawSpikes(ctx: CanvasRenderingContext2D, spike: SpikeState, theme: ThemePalette): void {
  fillRect(ctx, 'rgba(15, 23, 42, 0.35)', spike.x + 2, spike.y + spike.h - 4, spike.w - 4, 4);
  fillRect(ctx, theme.hazardDark, spike.x + 2, spike.y + spike.h - 6, spike.w - 4, 4);
  for (let index = 0; index < 3; index += 1) {
    const cx = spike.x + 6 + index * 10;
    const base = spike.y + spike.h - 3;
    const tip = spike.y + 5;
    ctx.fillStyle = theme.hazardDark;
    ctx.beginPath();
    ctx.moveTo(cx - 5, base);
    ctx.lineTo(cx, tip);
    ctx.lineTo(cx + 5, base);
    ctx.closePath();
    ctx.fill();
    fillRect(ctx, theme.hazard, cx - 2, tip + 6, 3, base - tip - 8);
    fillRect(ctx, 'rgba(255,255,255,0.55)', cx - 1, tip + 3, 1, 6);
  }
}

function drawCoin(
  ctx: CanvasRenderingContext2D,
  coin: CoinState,
  visual: PixelJumpVisual,
  theme: ThemePalette,
): void {
  const bob = visual.reducedMotion ? 0 : Math.round(Math.sin(visual.timeMs / 480 + coin.id) * 1.5);
  const spin = visual.reducedMotion
    ? 0.85
    : 0.32 + 0.68 * Math.abs(Math.cos(visual.timeMs / 320 + coin.id * 0.7));
  const cx = coin.x;
  const cy = coin.y + bob;
  ctx.save();
  ctx.translate(cx, cy);
  ctx.scale(spin, 1);
  fillRect(ctx, theme.coinDark, -7, -8, 14, 16);
  fillRect(ctx, theme.coin, -6, -7, 12, 14);
  fillRect(ctx, theme.coinDark, -5, -5, 2, 10);
  fillRect(ctx, 'rgba(255,255,255,0.8)', -3, -5, 3, 3);
  fillRect(ctx, theme.coinDark, 3, 2, 2, 4);
  ctx.restore();
  if (!visual.reducedMotion && Math.sin(visual.timeMs / 260 + coin.id) > 0.96) {
    fillRect(ctx, '#fff7cc', cx + 7, cy - 9, 2, 2);
  }
}

function drawEnemy(
  ctx: CanvasRenderingContext2D,
  enemy: EnemyState,
  visual: PixelJumpVisual,
  theme: ThemePalette,
): void {
  const bob = visual.reducedMotion ? 0 : Math.round(Math.sin(visual.timeMs / 170 + enemy.id) * 1.6);
  const x = Math.round(enemy.x);
  const y = Math.round(enemy.y) + bob;
  ctx.globalAlpha = 0.25;
  fillRect(ctx, '#0b1020', x + 2, Math.round(enemy.y + enemy.h - 3), 22, 4);
  ctx.globalAlpha = 1;

  fillRect(ctx, theme.enemyDark, x + 2, y + 9, 22, 12);
  fillRect(ctx, theme.enemy, x + 4, y + 6, 18, 12);
  fillRect(ctx, theme.enemy, x + 7, y + 3, 12, 6);
  fillRect(ctx, theme.enemyDark, x + 4, y + 18, 18, 3);
  fillRect(ctx, theme.enemyDark, x + 5, y + 20, 6, 3);
  fillRect(ctx, theme.enemyDark, x + 15, y + 20, 6, 3);
  fillRect(ctx, 'rgba(255,255,255,0.22)', x + 7, y + 6, 7, 3);

  const eyeShift = enemy.dir > 0 ? 1 : 0;
  fillRect(ctx, '#f8fafc', x + 7 + eyeShift, y + 10, 4, 5);
  fillRect(ctx, '#f8fafc', x + 15 + eyeShift, y + 10, 4, 5);
  fillRect(ctx, '#111827', x + 8 + eyeShift, y + 11, 2, 3);
  fillRect(ctx, '#111827', x + 16 + eyeShift, y + 11, 2, 3);
  fillRect(ctx, '#111827', x + 9, y + 17, 8, 2);
  fillRect(ctx, theme.enemyDark, x + 4, y + 8, 3, 2);
  fillRect(ctx, theme.enemyDark, x + 19, y + 8, 3, 2);
}

function drawPlayer(
  ctx: CanvasRenderingContext2D,
  player: PlayerState,
  visual: PixelJumpVisual,
  theme: ThemePalette,
): void {
  const blinking = player.invulnerable > 0 && Math.floor(visual.timeMs / 90) % 2 === 0;
  ctx.save();
  ctx.globalAlpha = blinking ? 0.4 : 1;

  const feetY = player.y + player.h;
  ctx.globalAlpha = 0.28;
  fillRect(ctx, '#0b1020', player.x + 2, feetY - 3, player.w - 4, 4);
  ctx.globalAlpha = blinking ? 0.4 : 1;

  const t = visual.timeMs;
  const running = player.onGround && Math.abs(player.vx) > 24 && !visual.reducedMotion;
  const phase = running ? Math.sin(t / 58) : 0;
  const bob = running ? (Math.abs(phase) > 0.72 ? 1 : 0) : 0;
  const airborne = !player.onGround;

  ctx.translate(Math.round(player.x) + player.w / 2, Math.round(player.y) + bob);
  ctx.scale(player.facing, 1);
  ctx.translate(-player.w / 2, 0);

  const cap = '#f4573f';
  const capDark = '#b83223';
  const skin = '#f6c89f';
  const hair = '#6b3f2a';
  const shirt = '#3b82f6';
  const shirtDark = '#1d4ed8';
  const scarf = '#22d3ee';
  const scarfDark = '#0891b2';
  const pants = '#1e3a8a';
  const boot = '#8b5a2b';
  const eye = '#111827';

  // Scarf tail flutters back opposite to the running direction.
  const flutter = running ? Math.round(Math.sin(t / 90) * 2) : airborne ? -2 : 0;
  fillRect(ctx, scarfDark, 14, 13, 6, 3);
  fillRect(ctx, scarf, 17, 14 + flutter, 5, 3);
  fillRect(ctx, scarfDark, 20, 16 - flutter, 3, 2);

  // Legs and boots.
  const legSwing = running ? Math.round(phase * 3) : 0;
  if (airborne) {
    fillRect(ctx, pants, 6, 23, 4, 5);
    fillRect(ctx, pants, 12, 23, 4, 4);
    fillRect(ctx, boot, 5, 27, 5, 3);
    fillRect(ctx, boot, 12, 26, 5, 3);
  } else {
    fillRect(ctx, pants, 7, 23, 4, 5);
    fillRect(ctx, pants, 12, 23, 4, 5);
    fillRect(ctx, boot, 6, 27 - Math.max(0, legSwing), 5, 3);
    fillRect(ctx, boot, 12, 27 + Math.max(0, legSwing), 5, 3);
    if (legSwing !== 0) {
      fillRect(ctx, boot, 6 + legSwing, 27, 5, 2);
      fillRect(ctx, boot, 12 - legSwing, 27, 5, 2);
    }
  }

  // Body, belt and arm.
  fillRect(ctx, shirt, 6, 15, 10, 9);
  fillRect(ctx, shirtDark, 6, 15, 2, 9);
  fillRect(ctx, '#0f172a', 6, 22, 10, 2);
  fillRect(ctx, shirt, 15, 16, 3, 4);
  fillRect(ctx, skin, 15, 19 + (running ? Math.round(phase * 2) : 0), 3, 3);

  // Head and cap.
  fillRect(ctx, skin, 5, 4, 12, 9);
  fillRect(ctx, hair, 5, 7, 2, 5);
  fillRect(ctx, cap, 4, 1, 13, 5);
  fillRect(ctx, capDark, 4, 5, 15, 2);
  fillRect(ctx, capDark, 5, 1, 11, 1);
  fillRect(ctx, eye, 13, 8, 2, 2);
  fillRect(ctx, skin, 13, 11, 3, 2);
  fillRect(ctx, scarf, 6, 12, 10, 2);

  ctx.restore();
  ctx.globalAlpha = 1;

  if (theme.starAlpha > 0.5) {
    ctx.globalAlpha = 0.16;
    fillRect(ctx, '#bae6fd', player.x - 6, player.y - 6, player.w + 12, player.h + 10);
    ctx.globalAlpha = 1;
  }
}

function drawCheckpoint(
  ctx: CanvasRenderingContext2D,
  checkpoint: CheckpointState,
  visual: PixelJumpVisual,
  theme: ThemePalette,
): void {
  const x = Math.round(checkpoint.feetX);
  const y = Math.round(checkpoint.feetY);
  const active = checkpoint.active;
  const pole = active ? theme.accent : '#94a3b8';
  const poleDark = active ? theme.accentDark : '#64748b';
  fillRect(ctx, '#1e293b', x - 9, y - 5, 18, 5);
  fillRect(ctx, poleDark, x - 2, y - 44, 4, 40);
  fillRect(ctx, pole, x - 2, y - 44, 2, 40);
  if (active) {
    const glow = ctx.createRadialGradient(x, y - 40, 0, x, y - 40, 34);
    glow.addColorStop(0, 'rgba(253, 224, 71, 0.4)');
    glow.addColorStop(1, 'rgba(253, 224, 71, 0)');
    ctx.fillStyle = glow;
    ctx.fillRect(x - 34, y - 74, 68, 68);
  }
  const wave = visual.reducedMotion
    ? 0
    : Math.round(Math.sin(visual.timeMs / 210 + checkpoint.id) * 1.5);
  fillRect(ctx, active ? theme.accent : '#64748b', x + 2, y - 43, 15, 10);
  fillRect(ctx, active ? theme.accentDark : '#475569', x + 2, y - 34, 15, 2);
  fillRect(ctx, active ? '#fff7cc' : '#cbd5e1', x + 14, y - 42 + wave, 6, 3);
  fillRect(ctx, active ? theme.accent : '#64748b', x + 2, y - 28, 3, 3);
}

function drawGoal(
  ctx: CanvasRenderingContext2D,
  level: LevelRuntime,
  visual: PixelJumpVisual,
  theme: ThemePalette,
): void {
  const x = Math.round(level.goal.baseX);
  const groundY = Math.round(level.goal.baseY);
  const pulse = visual.reducedMotion ? 0.5 : 0.4 + 0.25 * Math.sin(visual.timeMs / 420);

  const glow = ctx.createRadialGradient(x, groundY - 50, 0, x, groundY - 50, 90);
  glow.addColorStop(0, `rgba(253, 224, 71, ${0.22 + pulse * 0.18})`);
  glow.addColorStop(1, 'rgba(253, 224, 71, 0)');
  ctx.fillStyle = glow;
  ctx.fillRect(x - 90, groundY - 140, 180, 150);

  fillRect(ctx, '#1e293b', x - 15, groundY - 6, 30, 6);
  fillRect(ctx, '#475569', x - 2, groundY - 92, 5, 86);
  fillRect(ctx, '#e2e8f0', x - 2, groundY - 92, 2, 86);
  fillRect(ctx, theme.accentDark, x - 7, groundY - 96, 15, 5);

  const wave = visual.reducedMotion ? 0 : Math.round(Math.sin(visual.timeMs / 260) * 2);
  ctx.save();
  ctx.translate(x + 3, groundY - 134);
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.lineTo(38, 4 + wave);
  ctx.lineTo(32, 12 + wave);
  ctx.lineTo(38, 20 + wave);
  ctx.lineTo(0, 22);
  ctx.closePath();
  ctx.fillStyle = theme.accent;
  ctx.fill();
  ctx.clip();
  fillRect(ctx, theme.accentDark, 0, 14, 40, 4);
  fillRect(ctx, '#fff7cc', 6, 5, 10, 5);
  ctx.restore();

  // Bobbing arrow above the flag so the goal is readable from a distance.
  const arrowBob = visual.reducedMotion ? 0 : Math.round(Math.sin(visual.timeMs / 330) * 3);
  ctx.fillStyle = '#fff7cc';
  ctx.beginPath();
  ctx.moveTo(x - 6, groundY - 160 + arrowBob);
  ctx.lineTo(x + 6, groundY - 160 + arrowBob);
  ctx.lineTo(x, groundY - 150 + arrowBob);
  ctx.closePath();
  ctx.fill();
}

function drawParticles(ctx: CanvasRenderingContext2D, particles: readonly Particle[]): void {
  for (const particle of particles) {
    const alpha = clamp(particle.life / particle.maxLife, 0, 1);
    ctx.globalAlpha = alpha;
    const size = particle.kind === 'confetti' ? particle.size * (0.6 + alpha * 0.6) : particle.size;
    fillRect(
      ctx,
      particle.color,
      Math.round(particle.x - size / 2),
      Math.round(particle.y - size / 2),
      Math.max(1, Math.round(size)),
      Math.max(1, Math.round(size * (particle.kind === 'confetti' ? 0.7 : 1))),
    );
  }
  ctx.globalAlpha = 1;
}

function drawHitFlash(
  ctx: CanvasRenderingContext2D,
  layout: PixelJumpLayout,
  visual: PixelJumpVisual,
): void {
  if (visual.hitFlash <= 0) return;
  ctx.fillStyle = `rgba(248, 113, 113, ${0.24 * clamp(visual.hitFlash, 0, 1)})`;
  ctx.fillRect(0, layout.fieldY, layout.width, layout.fieldHeight);
}

function drawHeart(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  size: number,
  filled: boolean,
): void {
  const unit = size / 8;
  const rows = [
    [0, 1, 1, 0, 0, 1, 1, 0],
    [1, 1, 1, 1, 1, 1, 1, 1],
    [1, 1, 1, 1, 1, 1, 1, 1],
    [1, 1, 1, 1, 1, 1, 1, 1],
    [0, 1, 1, 1, 1, 1, 1, 0],
    [0, 0, 1, 1, 1, 1, 0, 0],
    [0, 0, 0, 1, 1, 0, 0, 0],
  ];
  const color = filled ? '#fb7185' : 'rgba(148, 163, 184, 0.35)';
  const shine = filled ? '#fecdd3' : 'transparent';
  for (let row = 0; row < rows.length; row += 1) {
    const cells = rows[row]!;
    for (let col = 0; col < cells.length; col += 1) {
      if (cells[col] !== 1) continue;
      fillRect(
        ctx,
        filled && row === 1 && (col === 1 || col === 2) ? shine : color,
        Math.round(x + col * unit),
        Math.round(y + row * unit),
        Math.ceil(unit),
        Math.ceil(unit),
      );
    }
  }
}

function drawCoinIcon(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  theme: ThemePalette,
): void {
  fillRect(ctx, theme.coinDark, x, y, 8, 12);
  fillRect(ctx, theme.coin, x + 1, y + 1, 6, 10);
  fillRect(ctx, theme.coinDark, x + 2, y + 3, 1, 6);
  fillRect(ctx, 'rgba(255,255,255,0.75)', x + 3, y + 2, 2, 2);
}

function drawHud(
  ctx: CanvasRenderingContext2D,
  layout: PixelJumpLayout,
  engine: PixelJumpEngine,
): void {
  const state = engine.state;
  const theme = themeFor(state.level);
  const pad = layout.pad;
  const barW = layout.width - pad * 2;
  const barH = layout.compact ? 58 : 44;
  const barX = pad;
  const barY = pad;

  roundRectPath(ctx, barX, barY, barW, barH, 12);
  ctx.fillStyle = 'rgba(6, 10, 24, 0.6)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.1)';
  ctx.lineWidth = 1;
  ctx.stroke();

  const heartSize = layout.compact ? 16 : 17;
  const heartY = layout.compact ? barY + 9 : barY + 13;
  for (let index = 0; index < 3; index += 1) {
    drawHeart(ctx, barX + 12 + index * (heartSize + 5), heartY, heartSize, index < state.lives);
  }

  ctx.textBaseline = 'middle';
  ctx.font = `700 ${layout.compact ? 12 : 13}px ${FONT_UI}`;
  ctx.fillStyle = '#f8fafc';

  const coinX = barX + 12 + 3 * (heartSize + 5) + 10;
  const coinY = layout.compact ? barY + 34 : barY + barH / 2 - 6;
  drawCoinIcon(ctx, coinX, coinY, theme);
  ctx.textAlign = 'left';
  ctx.fillStyle = theme.coin;
  ctx.fillText(`${state.coins}/${state.level.coinTotal}`, coinX + 13, coinY + 6);

  ctx.font = `700 ${layout.compact ? 12 : 14}px ${FONT_MONO}`;
  ctx.fillStyle = '#f8fafc';
  ctx.textAlign = 'right';
  const timeX = barX + barW - 12;
  const timeY = layout.compact ? barY + 18 : barY + 15;
  ctx.fillText(formatTime(state.timeMs), timeX, timeY);

  if (!layout.compact) {
    ctx.font = `600 12px ${FONT_UI}`;
    ctx.fillStyle = 'rgba(226, 232, 240, 0.82)';
    ctx.textAlign = 'center';
    ctx.fillText(
      `第 ${state.levelIndex + 1} / ${engine.levelCount} 关 · ${state.level.name}`,
      layout.width / 2,
      barY + 17,
    );

    const best = engine.bestTimeMs;
    ctx.font = `500 11px ${FONT_MONO}`;
    ctx.fillStyle = 'rgba(203, 213, 225, 0.7)';
    ctx.textAlign = 'right';
    ctx.fillText(best === null ? '最佳 --' : `最佳 ${formatTime(best)}`, timeX, barY + 32);
  } else {
    ctx.font = `600 11px ${FONT_UI}`;
    ctx.fillStyle = 'rgba(226, 232, 240, 0.78)';
    ctx.textAlign = 'right';
    ctx.fillText(
      `第 ${state.levelIndex + 1}/${engine.levelCount} 关 · ${state.level.name}`,
      timeX,
      barY + 40,
    );
  }
}

function drawBanner(
  ctx: CanvasRenderingContext2D,
  layout: PixelJumpLayout,
  visual: PixelJumpVisual,
): void {
  if (!visual.bannerText || visual.bannerTimer <= 0) return;
  const alpha = clamp(visual.bannerTimer * 3, 0, 1);
  ctx.globalAlpha = alpha;
  ctx.font = `700 ${layout.compact ? 12 : 14}px ${FONT_UI}`;
  const textWidth = ctx.measureText(visual.bannerText).width;
  const pillW = textWidth + 28;
  const pillH = layout.compact ? 28 : 32;
  const pillX = layout.width / 2 - pillW / 2;
  const pillY = layout.pad + (layout.compact ? 58 : 44) + 10;
  roundRectPath(ctx, pillX, pillY, pillW, pillH, pillH / 2);
  ctx.fillStyle = 'rgba(8, 12, 24, 0.7)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(253, 224, 71, 0.35)';
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.fillStyle = '#fde68a';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(visual.bannerText, layout.width / 2, pillY + pillH / 2 + 1);
  ctx.globalAlpha = 1;
}

function drawOverlay(
  ctx: CanvasRenderingContext2D,
  layout: PixelJumpLayout,
  engine: PixelJumpEngine,
): OverlayAction | null {
  const state = engine.state;
  const status = state.status;
  if (status === 'playing') return null;

  const theme = themeFor(state.level);
  const compact = layout.compact;
  ctx.fillStyle = 'rgba(4, 8, 18, 0.62)';
  ctx.fillRect(0, 0, layout.width, layout.height);

  const panelW = Math.min(layout.width - 24, compact ? 320 : 400);
  const panelH = Math.min(compact ? 256 : 272, layout.height - 24);
  const panelX = layout.width / 2 - panelW / 2;
  const panelY = Math.max(12, layout.height / 2 - panelH / 2);

  ctx.save();
  ctx.shadowColor = 'rgba(0, 0, 0, 0.5)';
  ctx.shadowBlur = 26;
  ctx.shadowOffsetY = 10;
  roundRectPath(ctx, panelX, panelY, panelW, panelH, 16);
  ctx.fillStyle = '#0b1220';
  ctx.fill();
  ctx.restore();

  roundRectPath(ctx, panelX, panelY, panelW, panelH, 16);
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.28)';
  ctx.lineWidth = 1.5;
  ctx.stroke();

  // Accent top strip.
  ctx.save();
  roundRectPath(ctx, panelX, panelY, panelW, 6, 16);
  ctx.clip();
  ctx.fillStyle = status === 'paused' ? '#64748b' : theme.accent;
  ctx.fillRect(panelX, panelY, panelW, 6);
  ctx.restore();

  const cx = layout.width / 2;
  const title =
    status === 'idle'
      ? '像素跳跳'
      : status === 'paused'
        ? '已暂停'
        : state.summary?.outcome === 'clear'
          ? state.summary.lastLevel
            ? '全部通关！'
            : '过关！'
          : '挑战失败';
  const titleSize = compact ? 22 : 26;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `800 ${titleSize}px ${FONT_UI}`;
  ctx.fillStyle = '#f8fafc';
  ctx.fillText(title, cx, panelY + 42);

  const subtitle =
    status === 'paused'
      ? '点右上角的继续按钮回到游戏'
      : state.summary?.lastLevel && status === 'finished'
        ? '像素世界的全部关卡都被你走完了'
        : `第 ${state.levelIndex + 1} / ${engine.levelCount} 关 · ${state.level.name}`;
  ctx.font = `500 ${compact ? 12 : 13}px ${FONT_UI}`;
  ctx.fillStyle = 'rgba(148, 163, 184, 0.95)';
  ctx.fillText(subtitle, cx, panelY + 68);

  const lineHeight = compact ? 20 : 23;
  let lineY = panelY + 94;
  const labelX = panelX + 30;
  const valueX = panelX + panelW - 30;
  const drawRow = (label: string, value: string, color = '#e2e8f0'): void => {
    ctx.textAlign = 'left';
    ctx.font = `500 ${compact ? 12 : 13}px ${FONT_UI}`;
    ctx.fillStyle = 'rgba(148, 163, 184, 0.95)';
    ctx.fillText(label, labelX, lineY);
    ctx.textAlign = 'right';
    ctx.font = `700 ${compact ? 12 : 13}px ${FONT_MONO}`;
    ctx.fillStyle = color;
    ctx.fillText(value, valueX, lineY);
    lineY += lineHeight;
  };
  const drawHint = (
    text: string,
    color = 'rgba(148, 163, 184, 0.9)',
    size = compact ? 11 : 12,
  ): void => {
    ctx.textAlign = 'center';
    ctx.font = `500 ${size}px ${FONT_UI}`;
    ctx.fillStyle = color;
    ctx.fillText(text, cx, lineY);
    lineY += lineHeight - 2;
  };

  if (status === 'idle') {
    const best = engine.bestTimeMs;
    drawRow('最佳用时', best === null ? '--' : formatTime(best), theme.coin);
    drawRow('当前进度', `已解锁 ${engine.unlockedCount} / ${engine.levelCount} 关`);
    drawHint('← → / A D 移动   空格 / ↑ / W 跳跃');
    drawHint('空中再按一次跳跃 = 二段跳', 'rgba(125, 211, 252, 0.9)');
  } else if (status === 'paused') {
    drawHint('暂停时物理与计时都会冻结');
    drawHint('回到游戏后从原地继续', 'rgba(125, 211, 252, 0.9)');
  } else {
    const summary = state.summary;
    drawRow('用时', summary ? formatTime(summary.timeMs) : formatTime(state.timeMs));
    drawRow(
      '金币',
      summary
        ? `${summary.coins} / ${summary.coinTotal}`
        : `${state.coins} / ${state.level.coinTotal}`,
      theme.coin,
    );
    const best = summary?.bestTimeMs ?? engine.bestTimeMs;
    drawRow('最佳用时', best === null ? '--' : formatTime(best));
    if (summary?.outcome === 'clear' && summary.newBestTime) {
      ctx.textAlign = 'center';
      ctx.font = `700 ${compact ? 11 : 12}px ${FONT_UI}`;
      ctx.fillStyle = '#fde68a';
      ctx.fillText('★ 新纪录！', cx, lineY);
      lineY += lineHeight - 2;
    } else if (summary?.outcome === 'out') {
      drawHint('生命耗尽，再试一次吧', 'rgba(251, 113, 133, 0.95)');
    } else if (summary?.lastLevel) {
      drawHint('七关全部完成，感谢游玩！', 'rgba(253, 224, 71, 0.95)');
    }
  }

  if (status === 'paused') return null;

  const label =
    status === 'idle'
      ? '开始冒险'
      : state.summary?.outcome === 'clear'
        ? state.summary.lastLevel
          ? '再玩一次'
          : '下一关'
        : '重试本关';

  const buttonW = Math.min(compact ? 190 : 210, panelW - 56);
  const buttonH = compact ? 42 : 44;
  const buttonX = cx - buttonW / 2;
  const buttonY = panelY + panelH - buttonH - 38;

  const gradient = ctx.createLinearGradient(buttonX, buttonY, buttonX, buttonY + buttonH);
  gradient.addColorStop(0, theme.accent);
  gradient.addColorStop(1, theme.accentDark);
  ctx.save();
  ctx.shadowColor = 'rgba(0, 0, 0, 0.45)';
  ctx.shadowBlur = 14;
  ctx.shadowOffsetY = 5;
  roundRectPath(ctx, buttonX, buttonY, buttonW, buttonH, 12);
  ctx.fillStyle = gradient;
  ctx.fill();
  ctx.restore();

  roundRectPath(ctx, buttonX, buttonY, buttonW, buttonH, 12);
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.25)';
  ctx.lineWidth = 1;
  ctx.stroke();

  ctx.fillStyle = '#0f172a';
  ctx.textAlign = 'center';
  ctx.font = `800 ${compact ? 14 : 15}px ${FONT_UI}`;
  ctx.fillText(label, cx, buttonY + buttonH / 2 + 1);

  ctx.font = `500 ${compact ? 10 : 11}px ${FONT_UI}`;
  ctx.fillStyle = 'rgba(226, 232, 240, 0.55)';
  ctx.fillText(
    status === 'finished' ? '按空格或点击继续' : '按空格或点击开始',
    cx,
    buttonY + buttonH + 16,
  );

  return { x: buttonX, y: buttonY, w: buttonW, h: buttonH };
}
