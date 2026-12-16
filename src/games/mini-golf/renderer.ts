/**
 * Canvas renderer for Mini Golf (迷你高尔夫).
 *
 * Original woodland course look: layered mown greens, stone slabs, round boulders,
 * cream sand traps and teal ponds. The field is authored in world units and letterboxed
 * into the stage; on narrow portrait screens the course rotates 90° so the long holes
 * stay readable. Artwork is Canvas 2D plus Chinese system fonts — no images or remote
 * assets. `prefers-reduced-motion` stops the flag flutter, pond shimmer and particles.
 */

import {
  BALL_RADIUS,
  HOLE_COUNT,
  TOTAL_PAR,
  WORLD_HEIGHT,
  WORLD_WIDTH,
  scoreToParLabel,
  type HoleDefinition,
  type MiniGolfSummary,
  type Vec2,
  type Zone,
} from './engine';

export const FONT_FAMILY =
  'system-ui, "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif';

const TAU = Math.PI * 2;

const COLORS = {
  nightTop: '#06130d',
  nightBottom: '#0b2015',
  nightGlow: 'rgba(94, 234, 212, 0.06)',
  grassTop: '#4d8a52',
  grassBottom: '#255c37',
  grassEdge: '#143a24',
  grassFrame: '#1c4a2d',
  stripe: 'rgba(255, 255, 255, 0.045)',
  blade: 'rgba(255, 255, 255, 0.05)',
  bladeDark: 'rgba(9, 40, 23, 0.22)',
  sandLight: '#f0e0b6',
  sandDark: '#cdb37b',
  sandEdge: '#b39760',
  waterLight: '#3b8aa1',
  waterDark: '#16455e',
  waterEdge: 'rgba(186, 232, 246, 0.55)',
  stoneLight: '#7d8894',
  stoneMid: '#58636f',
  stoneDark: '#39434e',
  stoneEdge: '#252d36',
  moss: 'rgba(94, 160, 96, 0.45)',
  cup: '#07120c',
  cupRim: 'rgba(232, 244, 225, 0.75)',
  flag: '#e05a52',
  flagDark: '#a83a36',
  flagCream: '#f7efd9',
  pole: '#f2ead7',
  ball: '#fdfcf4',
  ballShade: '#cdc6ae',
  white: '#f8fafc',
  muted: '#a8bbae',
  card: 'rgba(4, 13, 9, 0.9)',
  cardLine: 'rgba(255, 255, 255, 0.14)',
  accent: '#5eead4',
  accentDeep: '#2dd4bf',
  gold: '#fbbf24',
  danger: '#fb7185',
  good: '#86efac',
} as const;

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface MiniGolfLayout {
  w: number;
  h: number;
  dpr: number;
  scale: number;
  /** True when the course is drawn rotated 90° (portrait stages). */
  rotated: boolean;
  fieldX: number;
  fieldY: number;
  fieldW: number;
  fieldH: number;
  hudHeight: number;
  compact: boolean;
  overlayX: number;
  overlayY: number;
  overlayW: number;
  overlayH: number;
  buttonRect: Rect;
}

export interface MiniGolfAimVisual {
  direction: Vec2;
  power: number;
  dragging: boolean;
  /** Pointer position in world units while dragging (for the slingshot band). */
  pointer: Vec2 | null;
}

export type MiniGolfEffectKind = 'sink' | 'water';

export interface MiniGolfEffect {
  kind: MiniGolfEffectKind;
  x: number;
  y: number;
  life: number;
  maxLife: number;
}

export interface MiniGolfBanner {
  text: string;
  tone: 'info' | 'good' | 'bad';
  ms: number;
  maxMs: number;
}

export interface MiniGolfVisualState {
  phase: 'idle' | 'aiming' | 'rolling' | 'paused' | 'finished';
  hole: HoleDefinition;
  holeIndex: number;
  holeCount: number;
  /** Par for every hole, used by the final scorecard. */
  pars: readonly number[];
  ball: Vec2;
  speed: number;
  trail: readonly Vec2[];
  trailOpacity: number;
  strokes: number;
  par: number;
  totalStrokes: number;
  totalPar: number;
  scores: readonly number[];
  best: number;
  newRecord: boolean;
  summary: MiniGolfSummary | null;
  timeMs: number;
  reducedMotion: boolean;
  aim: MiniGolfAimVisual | null;
  banner: MiniGolfBanner | null;
  effects: readonly MiniGolfEffect[];
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function hash(value: number): number {
  const raw = Math.sin(value * 127.1 + 311.7) * 43758.5453;
  return raw - Math.floor(raw);
}

function roundRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  radius: number,
): void {
  const r = Math.min(radius, w / 2, h / 2);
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

function zonePath(ctx: CanvasRenderingContext2D, zone: Zone): void {
  if (zone.kind === 'circle') {
    ctx.beginPath();
    ctx.arc(zone.x, zone.y, zone.r, 0, TAU);
    return;
  }
  roundRectPath(ctx, zone.x, zone.y, zone.w, zone.h, zone.radius);
}

export function computeLayout(w: number, h: number, dpr: number): MiniGolfLayout {
  const width = Math.max(1, Math.floor(w));
  const height = Math.max(1, Math.floor(h));
  const compact = width < 520 || height < 380;
  const hudHeight = compact ? 44 : 50;
  const pad = clamp(width * 0.022, 6, 22);
  const availW = Math.max(1, width - pad * 2);
  const availH = Math.max(1, height - hudHeight - pad * 2);

  const landscapeScale = Math.min(availW / WORLD_WIDTH, availH / WORLD_HEIGHT);
  const portraitScale = Math.min(availW / WORLD_HEIGHT, availH / WORLD_WIDTH);
  const rotated = portraitScale > landscapeScale * 1.08;
  const scale = Math.max(0.01, rotated ? portraitScale : landscapeScale);
  const fieldW = (rotated ? WORLD_HEIGHT : WORLD_WIDTH) * scale;
  const fieldH = (rotated ? WORLD_WIDTH : WORLD_HEIGHT) * scale;
  const fieldX = (width - fieldW) / 2;
  const fieldY = hudHeight + pad + Math.max(0, (availH - fieldH) / 2);

  const overlayW = Math.min(width - 20, 440);
  const overlayH = Math.min(height - hudHeight - 18, compact ? 300 : 340);
  const overlayX = (width - overlayW) / 2;
  const overlayY = hudHeight + (height - hudHeight - overlayH) / 2;
  const buttonW = Math.min(196, overlayW - 64);
  const buttonH = compact ? 38 : 42;

  return {
    w: width,
    h: height,
    dpr: Math.max(1, dpr),
    scale,
    rotated,
    fieldX,
    fieldY,
    fieldW,
    fieldH,
    hudHeight,
    compact,
    overlayX,
    overlayY,
    overlayW,
    overlayH,
    buttonRect: {
      x: (width - buttonW) / 2,
      y: overlayY + overlayH - buttonH - (compact ? 12 : 16),
      w: buttonW,
      h: buttonH,
    },
  };
}

export function worldToScreen(layout: MiniGolfLayout, x: number, y: number): Vec2 {
  if (layout.rotated) {
    return {
      x: layout.fieldX + (WORLD_HEIGHT - y) * layout.scale,
      y: layout.fieldY + x * layout.scale,
    };
  }
  return {
    x: layout.fieldX + x * layout.scale,
    y: layout.fieldY + y * layout.scale,
  };
}

export function screenToWorld(layout: MiniGolfLayout, x: number, y: number): Vec2 {
  const localX = (x - layout.fieldX) / layout.scale;
  const localY = (y - layout.fieldY) / layout.scale;
  if (layout.rotated) {
    return { x: localY, y: WORLD_HEIGHT - localX };
  }
  return { x: localX, y: localY };
}

export function isPointInRect(rect: Rect, x: number, y: number): boolean {
  return x >= rect.x && x <= rect.x + rect.w && y >= rect.y && y <= rect.y + rect.h;
}

function withWorldTransform(
  ctx: CanvasRenderingContext2D,
  layout: MiniGolfLayout,
  draw: () => void,
): void {
  ctx.save();
  if (layout.rotated) {
    ctx.translate(layout.fieldX + WORLD_HEIGHT * layout.scale, layout.fieldY);
    ctx.rotate(Math.PI / 2);
  } else {
    ctx.translate(layout.fieldX, layout.fieldY);
  }
  ctx.scale(layout.scale, layout.scale);
  draw();
  ctx.restore();
}

/** Draws one complete frame. */
export function drawScene(
  ctx: CanvasRenderingContext2D,
  layout: MiniGolfLayout,
  state: MiniGolfVisualState,
): void {
  ctx.setTransform(layout.dpr, 0, 0, layout.dpr, 0, 0);
  ctx.clearRect(0, 0, layout.w, layout.h);

  drawBackdrop(ctx, layout, state);
  withWorldTransform(ctx, layout, () => drawCourse(ctx, state));
  drawHud(ctx, layout, state);
  drawBanner(ctx, layout, state);
  drawOverlays(ctx, layout, state);
}

function drawBackdrop(
  ctx: CanvasRenderingContext2D,
  layout: MiniGolfLayout,
  state: MiniGolfVisualState,
): void {
  const { w, h } = layout;
  const bg = ctx.createLinearGradient(0, 0, 0, h);
  bg.addColorStop(0, COLORS.nightTop);
  bg.addColorStop(1, COLORS.nightBottom);
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);

  const glow = ctx.createRadialGradient(w * 0.5, h * 0.28, 10, w * 0.5, h * 0.28, h * 0.8);
  glow.addColorStop(0, COLORS.nightGlow);
  glow.addColorStop(0.55, 'rgba(94, 234, 212, 0.02)');
  glow.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, w, h);

  if (!state.reducedMotion) {
    ctx.fillStyle = 'rgba(190, 255, 220, 0.045)';
    for (let index = 0; index < 22; index += 1) {
      const x = hash(index * 3.1) * w;
      const y = hash(index * 7.7 + 4) * h;
      const pulse = 0.5 + 0.5 * Math.sin(state.timeMs / 1600 + index);
      const size = 0.8 + pulse * 1.3;
      ctx.beginPath();
      ctx.arc(x, y, size, 0, TAU);
      ctx.fill();
    }
  }
}

function drawCourse(ctx: CanvasRenderingContext2D, state: MiniGolfVisualState): void {
  const hole = state.hole;

  ctx.save();
  roundRectPath(ctx, -6, -6, WORLD_WIDTH + 12, WORLD_HEIGHT + 12, 40);
  ctx.clip();

  ctx.save();
  ctx.shadowColor = 'rgba(0, 0, 0, 0.5)';
  ctx.shadowOffsetY = 26;
  ctx.shadowBlur = 40;
  roundRectPath(ctx, 0, 0, WORLD_WIDTH, WORLD_HEIGHT, 34);
  const base = ctx.createLinearGradient(0, 0, 0, WORLD_HEIGHT);
  base.addColorStop(0, COLORS.grassTop);
  base.addColorStop(1, COLORS.grassBottom);
  ctx.fillStyle = base;
  ctx.fill();
  ctx.restore();

  ctx.save();
  roundRectPath(ctx, 0, 0, WORLD_WIDTH, WORLD_HEIGHT, 34);
  ctx.clip();

  drawMowing(ctx, state);
  drawGrassTexture(ctx);

  for (const zone of hole.sand) drawSand(ctx, zone);
  for (const zone of hole.water) drawWater(ctx, zone, state);

  drawVignette(ctx);

  for (const rect of hole.walls) drawWall(ctx, rect);
  for (const stone of hole.pillars) drawPillar(ctx, stone);
  drawCupAndFlag(ctx, hole, state);

  drawTrail(ctx, state);
  drawAim(ctx, state);
  drawBall(ctx, state);
  drawEffects(ctx, state);

  ctx.restore();
  ctx.restore();
}

function drawMowing(ctx: CanvasRenderingContext2D, state: MiniGolfVisualState): void {
  const stripeWidth = 92;
  ctx.fillStyle = COLORS.stripe;
  for (let x = 0; x < WORLD_WIDTH; x += stripeWidth * 2) {
    ctx.fillRect(x, 0, stripeWidth, WORLD_HEIGHT);
  }
  const glow = ctx.createLinearGradient(0, 0, WORLD_WIDTH, WORLD_HEIGHT);
  glow.addColorStop(0, 'rgba(255, 255, 240, 0.07)');
  glow.addColorStop(0.45, 'rgba(255, 255, 240, 0.015)');
  glow.addColorStop(1, 'rgba(8, 34, 20, 0.12)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, WORLD_WIDTH, WORLD_HEIGHT);

  if (!state.reducedMotion) {
    const sweepX = ((state.phase === 'rolling' ? state.ball.x : state.timeMs / 90) % 1400) - 200;
    const sweep = ctx.createLinearGradient(sweepX, 0, sweepX + 300, 0);
    sweep.addColorStop(0, 'rgba(255, 255, 255, 0)');
    sweep.addColorStop(0.5, 'rgba(255, 255, 255, 0.025)');
    sweep.addColorStop(1, 'rgba(255, 255, 255, 0)');
    ctx.fillStyle = sweep;
    ctx.fillRect(0, 0, WORLD_WIDTH, WORLD_HEIGHT);
  }
}

function drawGrassTexture(ctx: CanvasRenderingContext2D): void {
  ctx.lineWidth = 1.6;
  for (let index = 0; index < 190; index += 1) {
    const x = hash(index * 1.37) * WORLD_WIDTH;
    const y = hash(index * 2.71 + 9) * WORLD_HEIGHT;
    const length = 2.4 + hash(index * 5.13) * 4.2;
    const lean = (hash(index * 8.1) - 0.5) * 3.2;
    ctx.strokeStyle = index % 4 === 0 ? COLORS.bladeDark : COLORS.blade;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + lean, y - length);
    ctx.stroke();
  }
}

function drawVignette(ctx: CanvasRenderingContext2D): void {
  const centreX = WORLD_WIDTH / 2;
  const centreY = WORLD_HEIGHT / 2;
  const vignette = ctx.createRadialGradient(
    centreX,
    centreY,
    WORLD_HEIGHT * 0.3,
    centreX,
    centreY,
    WORLD_WIDTH * 0.72,
  );
  vignette.addColorStop(0, 'rgba(0, 0, 0, 0)');
  vignette.addColorStop(1, 'rgba(3, 18, 10, 0.34)');
  ctx.fillStyle = vignette;
  ctx.fillRect(0, 0, WORLD_WIDTH, WORLD_HEIGHT);
}

function drawSand(ctx: CanvasRenderingContext2D, zone: Zone): void {
  const bounds =
    zone.kind === 'circle'
      ? { x: zone.x - zone.r, y: zone.y - zone.r, w: zone.r * 2, h: zone.r * 2 }
      : { x: zone.x, y: zone.y, w: zone.w, h: zone.h };

  ctx.save();
  zonePath(ctx, zone);
  const gradient = ctx.createLinearGradient(bounds.x, bounds.y, bounds.x, bounds.y + bounds.h);
  gradient.addColorStop(0, COLORS.sandLight);
  gradient.addColorStop(1, COLORS.sandDark);
  ctx.fillStyle = gradient;
  ctx.fill();
  ctx.strokeStyle = COLORS.sandEdge;
  ctx.lineWidth = 3;
  ctx.stroke();

  ctx.clip();
  for (let index = 0; index < 40; index += 1) {
    const x = bounds.x + hash(index * 3.7 + bounds.x) * bounds.w;
    const y = bounds.y + hash(index * 5.9 + bounds.y) * bounds.h;
    ctx.fillStyle = index % 3 === 0 ? 'rgba(255, 251, 235, 0.55)' : 'rgba(126, 96, 50, 0.24)';
    ctx.beginPath();
    ctx.arc(x, y, 0.9 + hash(index * 2.3) * 1.3, 0, TAU);
    ctx.fill();
  }
  ctx.restore();
}

function drawWater(ctx: CanvasRenderingContext2D, zone: Zone, state: MiniGolfVisualState): void {
  const bounds =
    zone.kind === 'circle'
      ? { x: zone.x - zone.r, y: zone.y - zone.r, w: zone.r * 2, h: zone.r * 2 }
      : { x: zone.x, y: zone.y, w: zone.w, h: zone.h };

  ctx.save();
  zonePath(ctx, zone);
  const gradient = ctx.createLinearGradient(bounds.x, bounds.y, bounds.x, bounds.y + bounds.h);
  gradient.addColorStop(0, COLORS.waterLight);
  gradient.addColorStop(1, COLORS.waterDark);
  ctx.fillStyle = gradient;
  ctx.fill();
  ctx.strokeStyle = COLORS.waterEdge;
  ctx.lineWidth = 3;
  ctx.stroke();

  ctx.clip();
  const shift = state.reducedMotion ? 0 : Math.sin(state.timeMs / 1400) * 12;
  ctx.strokeStyle = 'rgba(220, 252, 255, 0.24)';
  ctx.lineWidth = 2;
  for (let row = 0; row < 4; row += 1) {
    const y = bounds.y + bounds.h * (0.2 + row * 0.22);
    ctx.beginPath();
    for (let step = 0; step <= 8; step += 1) {
      const x = bounds.x + (bounds.w / 8) * step;
      const wave = Math.sin(step * 0.9 + row * 1.7 + shift * 0.1) * 3.2;
      if (step === 0) ctx.moveTo(x, y + wave);
      else ctx.lineTo(x, y + wave);
    }
    ctx.stroke();
  }
  ctx.fillStyle = 'rgba(255, 255, 255, 0.18)';
  for (let index = 0; index < 9; index += 1) {
    const x = bounds.x + hash(index * 4.1 + bounds.x) * bounds.w;
    const y = bounds.y + hash(index * 6.7 + bounds.y) * bounds.h;
    ctx.beginPath();
    ctx.arc(x, y, 1.6, 0, TAU);
    ctx.fill();
  }
  ctx.restore();
}

function drawWall(
  ctx: CanvasRenderingContext2D,
  rect: { x: number; y: number; w: number; h: number },
): void {
  ctx.save();
  ctx.shadowColor = 'rgba(0, 0, 0, 0.35)';
  ctx.shadowOffsetY = 8;
  ctx.shadowBlur = 12;
  roundRectPath(ctx, rect.x, rect.y, rect.w, rect.h, 7);
  ctx.fillStyle = COLORS.stoneDark;
  ctx.fill();
  ctx.restore();

  ctx.save();
  roundRectPath(ctx, rect.x, rect.y, rect.w, rect.h, 7);
  ctx.clip();
  const gradient = ctx.createLinearGradient(rect.x, rect.y, rect.x + rect.w, rect.y + rect.h);
  gradient.addColorStop(0, COLORS.stoneLight);
  gradient.addColorStop(0.5, COLORS.stoneMid);
  gradient.addColorStop(1, COLORS.stoneDark);
  ctx.fillStyle = gradient;
  ctx.fillRect(rect.x, rect.y, rect.w, rect.h);

  ctx.strokeStyle = 'rgba(18, 24, 30, 0.35)';
  ctx.lineWidth = 2;
  const horizontal = rect.w >= rect.h;
  if (horizontal) {
    for (let x = rect.x + 34; x < rect.x + rect.w; x += 34) {
      ctx.beginPath();
      ctx.moveTo(x, rect.y);
      ctx.lineTo(x, rect.y + rect.h);
      ctx.stroke();
    }
    ctx.beginPath();
    ctx.moveTo(rect.x, rect.y + rect.h / 2);
    ctx.lineTo(rect.x + rect.w, rect.y + rect.h / 2);
    ctx.stroke();
  } else {
    for (let y = rect.y + 34; y < rect.y + rect.h; y += 34) {
      ctx.beginPath();
      ctx.moveTo(rect.x, y);
      ctx.lineTo(rect.x + rect.w, y);
      ctx.stroke();
    }
    ctx.beginPath();
    ctx.moveTo(rect.x + rect.w / 2, rect.y);
    ctx.lineTo(rect.x + rect.w / 2, rect.y + rect.h);
    ctx.stroke();
  }

  ctx.fillStyle = 'rgba(255, 255, 255, 0.16)';
  ctx.fillRect(rect.x + 3, rect.y + 2, rect.w - 6, 3);
  ctx.fillStyle = COLORS.moss;
  for (let index = 0; index < 4; index += 1) {
    const x = rect.x + hash(index + rect.x) * rect.w;
    const y = rect.y + rect.h - hash(index + rect.y) * 10;
    ctx.beginPath();
    ctx.arc(x, y, 2.4, 0, TAU);
    ctx.fill();
  }
  ctx.restore();

  roundRectPath(ctx, rect.x, rect.y, rect.w, rect.h, 7);
  ctx.strokeStyle = 'rgba(12, 18, 24, 0.55)';
  ctx.lineWidth = 2;
  ctx.stroke();
}

function drawPillar(
  ctx: CanvasRenderingContext2D,
  stone: { x: number; y: number; r: number },
): void {
  ctx.save();
  ctx.shadowColor = 'rgba(0, 0, 0, 0.4)';
  ctx.shadowOffsetY = 7;
  ctx.shadowBlur = 10;
  ctx.beginPath();
  ctx.arc(stone.x, stone.y, stone.r, 0, TAU);
  ctx.fillStyle = COLORS.stoneDark;
  ctx.fill();
  ctx.restore();

  const gradient = ctx.createRadialGradient(
    stone.x - stone.r * 0.35,
    stone.y - stone.r * 0.4,
    stone.r * 0.2,
    stone.x,
    stone.y,
    stone.r,
  );
  gradient.addColorStop(0, COLORS.stoneLight);
  gradient.addColorStop(0.6, COLORS.stoneMid);
  gradient.addColorStop(1, COLORS.stoneDark);
  ctx.beginPath();
  ctx.arc(stone.x, stone.y, stone.r, 0, TAU);
  ctx.fillStyle = gradient;
  ctx.fill();
  ctx.strokeStyle = 'rgba(16, 22, 28, 0.6)';
  ctx.lineWidth = 2;
  ctx.stroke();

  ctx.beginPath();
  ctx.arc(stone.x, stone.y, stone.r * 0.62, 0, TAU);
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.13)';
  ctx.lineWidth = 2;
  ctx.stroke();

  ctx.beginPath();
  ctx.arc(stone.x - stone.r * 0.3, stone.y - stone.r * 0.35, stone.r * 0.18, 0, TAU);
  ctx.fillStyle = 'rgba(255, 255, 255, 0.22)';
  ctx.fill();
}

function drawCupAndFlag(
  ctx: CanvasRenderingContext2D,
  hole: HoleDefinition,
  state: MiniGolfVisualState,
): void {
  const { x, y } = hole.cup;
  const flagHeight = 116;

  ctx.save();
  ctx.fillStyle = 'rgba(0, 0, 0, 0.3)';
  ctx.beginPath();
  ctx.ellipse(x + 4, y + 5, 22, 13, 0, 0, TAU);
  ctx.fill();

  const holeGradient = ctx.createRadialGradient(x, y, 1, x, y, 17);
  holeGradient.addColorStop(0, '#020805');
  holeGradient.addColorStop(0.7, COLORS.cup);
  holeGradient.addColorStop(1, '#10251a');
  ctx.beginPath();
  ctx.arc(x, y, 17, 0, TAU);
  ctx.fillStyle = holeGradient;
  ctx.fill();
  ctx.strokeStyle = COLORS.cupRim;
  ctx.lineWidth = 2.4;
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(x, y, 21, 0, TAU);
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.1)';
  ctx.lineWidth = 1.4;
  ctx.stroke();

  // Flag pole and pennant (top-down: the pole lies "up" the screen).
  ctx.save();
  ctx.strokeStyle = 'rgba(0, 0, 0, 0.28)';
  ctx.lineWidth = 5;
  ctx.beginPath();
  ctx.moveTo(x + 3, y + 2);
  ctx.lineTo(x + 3 + 6, y - flagHeight + 4);
  ctx.stroke();
  ctx.restore();

  ctx.strokeStyle = COLORS.pole;
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(x, y - 2);
  ctx.lineTo(x, y - flagHeight);
  ctx.stroke();

  const wave = state.reducedMotion ? 0 : Math.sin(state.timeMs / 380 + hole.id) * 5;
  const tipX = x + 52 + wave;
  const tipY = y - flagHeight + 14;
  ctx.beginPath();
  ctx.moveTo(x + 1, y - flagHeight + 1);
  ctx.lineTo(tipX, tipY + wave * 0.4);
  ctx.lineTo(x + 1, y - flagHeight + 30);
  ctx.closePath();
  const flagGradient = ctx.createLinearGradient(x, y - flagHeight, tipX, y - flagHeight + 30);
  flagGradient.addColorStop(0, COLORS.flag);
  flagGradient.addColorStop(1, COLORS.flagDark);
  ctx.fillStyle = flagGradient;
  ctx.fill();
  ctx.strokeStyle = 'rgba(70, 20, 18, 0.55)';
  ctx.lineWidth = 1.4;
  ctx.stroke();

  ctx.beginPath();
  ctx.arc(x + 17, y - flagHeight + 14 + wave * 0.2, 4.2, 0, TAU);
  ctx.fillStyle = COLORS.flagCream;
  ctx.fill();

  ctx.beginPath();
  ctx.arc(x, y - flagHeight, 3.2, 0, TAU);
  ctx.fillStyle = COLORS.gold;
  ctx.fill();
  ctx.restore();
}

function drawTrail(ctx: CanvasRenderingContext2D, state: MiniGolfVisualState): void {
  const trail = state.trail;
  const opacity = state.trailOpacity;
  if (trail.length < 2 || opacity <= 0.01) return;
  ctx.save();
  for (let index = 0; index < trail.length; index += 1) {
    const point = trail[index]!;
    const t = index / trail.length;
    ctx.beginPath();
    ctx.arc(point.x, point.y, BALL_RADIUS * (0.32 + t * 0.3), 0, TAU);
    ctx.fillStyle = `rgba(255, 252, 238, ${(0.05 + t * 0.18) * opacity})`;
    ctx.fill();
  }
  ctx.restore();
}

function drawAim(ctx: CanvasRenderingContext2D, state: MiniGolfVisualState): void {
  const aim = state.aim;
  if (!aim || state.phase !== 'aiming') return;
  if (aim.power <= 0.01) return;

  const ball = state.ball;
  const length = 60 + aim.power * 250;
  const end = {
    x: ball.x + aim.direction.x * length,
    y: ball.y + aim.direction.y * length,
  };
  const powerColor =
    aim.power < 0.45 ? COLORS.good : aim.power < 0.75 ? COLORS.gold : COLORS.danger;

  ctx.save();
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.58)';
  ctx.lineWidth = 2.4;
  ctx.setLineDash([13, 10]);
  ctx.beginPath();
  ctx.moveTo(ball.x + aim.direction.x * 16, ball.y + aim.direction.y * 16);
  ctx.lineTo(end.x, end.y);
  ctx.stroke();
  ctx.setLineDash([]);

  const angle = Math.atan2(aim.direction.y, aim.direction.x);
  const head = 14;
  ctx.beginPath();
  ctx.moveTo(end.x, end.y);
  ctx.lineTo(end.x - Math.cos(angle - 0.42) * head, end.y - Math.sin(angle - 0.42) * head);
  ctx.lineTo(end.x - Math.cos(angle + 0.42) * head, end.y - Math.sin(angle + 0.42) * head);
  ctx.closePath();
  ctx.fillStyle = 'rgba(255, 255, 255, 0.78)';
  ctx.fill();

  // Power ring around the ball.
  const radius = 35;
  ctx.lineWidth = 6;
  ctx.strokeStyle = 'rgba(4, 16, 10, 0.38)';
  ctx.beginPath();
  ctx.arc(ball.x, ball.y, radius, 0, TAU);
  ctx.stroke();
  ctx.strokeStyle = powerColor;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.arc(ball.x, ball.y, radius, -Math.PI / 2, -Math.PI / 2 + aim.power * TAU);
  ctx.stroke();
  ctx.lineCap = 'butt';

  // Slingshot band back to the pointer.
  if (aim.dragging && aim.pointer) {
    ctx.strokeStyle = 'rgba(251, 191, 36, 0.6)';
    ctx.lineWidth = 2.2;
    ctx.setLineDash([6, 7]);
    ctx.beginPath();
    ctx.moveTo(ball.x, ball.y);
    ctx.lineTo(aim.pointer.x, aim.pointer.y);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.beginPath();
    ctx.arc(aim.pointer.x, aim.pointer.y, 7, 0, TAU);
    ctx.fillStyle = 'rgba(251, 191, 36, 0.28)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(251, 191, 36, 0.85)';
    ctx.lineWidth = 2;
    ctx.stroke();
  }
  ctx.restore();
}

function drawBall(ctx: CanvasRenderingContext2D, state: MiniGolfVisualState): void {
  const ball = state.ball;
  const radius = BALL_RADIUS + 0.6;

  ctx.save();
  ctx.fillStyle = 'rgba(0, 0, 0, 0.32)';
  ctx.beginPath();
  ctx.ellipse(ball.x + 4, ball.y + 5, radius * 1.05, radius * 0.8, 0, 0, TAU);
  ctx.fill();

  const gradient = ctx.createRadialGradient(
    ball.x - radius * 0.36,
    ball.y - radius * 0.42,
    radius * 0.15,
    ball.x,
    ball.y,
    radius * 1.1,
  );
  gradient.addColorStop(0, '#ffffff');
  gradient.addColorStop(0.45, COLORS.ball);
  gradient.addColorStop(1, COLORS.ballShade);
  ctx.beginPath();
  ctx.arc(ball.x, ball.y, radius, 0, TAU);
  ctx.fillStyle = gradient;
  ctx.fill();
  ctx.strokeStyle = 'rgba(120, 112, 88, 0.55)';
  ctx.lineWidth = 1.2;
  ctx.stroke();

  ctx.beginPath();
  ctx.arc(ball.x - radius * 0.34, ball.y - radius * 0.38, radius * 0.26, 0, TAU);
  ctx.fillStyle = 'rgba(255, 255, 255, 0.85)';
  ctx.fill();

  ctx.fillStyle = 'rgba(70, 66, 50, 0.1)';
  for (let index = 0; index < 3; index += 1) {
    const angle = 0.7 + index * 1.9;
    ctx.beginPath();
    ctx.arc(
      ball.x + Math.cos(angle) * radius * 0.42,
      ball.y + Math.sin(angle) * radius * 0.42,
      radius * 0.11,
      0,
      TAU,
    );
    ctx.fill();
  }
  ctx.restore();
}

function drawEffects(ctx: CanvasRenderingContext2D, state: MiniGolfVisualState): void {
  for (const effect of state.effects) {
    const progress = clamp(1 - effect.life / effect.maxLife, 0, 1);
    const alpha = 1 - progress;
    ctx.save();
    if (effect.kind === 'sink') {
      ctx.strokeStyle = `rgba(251, 191, 36, ${alpha * 0.8})`;
      ctx.lineWidth = 3;
      for (let ring = 0; ring < 3; ring += 1) {
        const radius = 18 + progress * (44 + ring * 16) + ring * 6;
        ctx.beginPath();
        ctx.arc(effect.x, effect.y, radius, 0, TAU);
        ctx.stroke();
      }
      if (!state.reducedMotion) {
        for (let index = 0; index < 10; index += 1) {
          const angle = hash(index * 2.3 + effect.x) * TAU;
          const distance = progress * (36 + hash(index * 3.1) * 48);
          const x = effect.x + Math.cos(angle) * distance;
          const y = effect.y + Math.sin(angle) * distance;
          ctx.beginPath();
          ctx.arc(x, y, 2.4 * alpha, 0, TAU);
          ctx.fillStyle = index % 2 === 0 ? COLORS.gold : COLORS.flagCream;
          ctx.fill();
        }
      }
    } else {
      ctx.strokeStyle = `rgba(186, 232, 246, ${alpha * 0.8})`;
      ctx.lineWidth = 2.6;
      for (let ring = 0; ring < 3; ring += 1) {
        const radius = 10 + progress * (42 + ring * 18);
        ctx.beginPath();
        ctx.arc(effect.x, effect.y, radius, 0, TAU);
        ctx.stroke();
      }
      if (!state.reducedMotion) {
        ctx.fillStyle = `rgba(186, 232, 246, ${alpha * 0.7})`;
        for (let index = 0; index < 8; index += 1) {
          const angle = -Math.PI / 2 + (index / 7) * Math.PI + hash(index) * 0.4;
          const distance = progress * (24 + hash(index * 4.9) * 30);
          ctx.beginPath();
          ctx.arc(
            effect.x + Math.cos(angle) * distance,
            effect.y + Math.sin(angle) * distance,
            2,
            0,
            TAU,
          );
          ctx.fill();
        }
      }
    }
    ctx.restore();
  }
}

function drawHud(
  ctx: CanvasRenderingContext2D,
  layout: MiniGolfLayout,
  state: MiniGolfVisualState,
): void {
  const { w, hudHeight, compact } = layout;
  const background = ctx.createLinearGradient(0, 0, 0, hudHeight);
  background.addColorStop(0, 'rgba(4, 12, 8, 0.94)');
  background.addColorStop(1, 'rgba(4, 12, 8, 0.68)');
  ctx.fillStyle = background;
  ctx.fillRect(0, 0, w, hudHeight);
  ctx.fillStyle = 'rgba(255, 255, 255, 0.08)';
  ctx.fillRect(0, hudHeight - 1, w, 1);

  const bestValue = state.best > 0 ? `${state.best} 杆` : '—';
  const chips = [
    `洞 ${state.holeIndex + 1}/${state.holeCount}`,
    `标准 ${state.par}`,
    `本洞 ${state.strokes}`,
    `总计 ${state.totalStrokes}`,
    `最佳 ${bestValue}`,
  ];

  let fontSize = compact ? 10 : 11.5;
  ctx.font = `600 ${fontSize}px ${FONT_FAMILY}`;
  let gap = compact ? 4 : 6;
  let padX = compact ? 6 : 8;
  let widths = chips.map((text) => ctx.measureText(text).width + padX * 2);
  let total = widths.reduce((sum, value) => sum + value, 0) + gap * (chips.length - 1);
  const maxWidth = w - 16;
  while (total > maxWidth && fontSize > 8) {
    fontSize -= 0.5;
    padX = Math.max(4, padX - 0.4);
    gap = Math.max(3, gap - 0.3);
    ctx.font = `600 ${fontSize}px ${FONT_FAMILY}`;
    widths = chips.map((text) => ctx.measureText(text).width + padX * 2);
    total = widths.reduce((sum, value) => sum + value, 0) + gap * (chips.length - 1);
  }

  const chipH = Math.min(hudHeight - 16, compact ? 24 : 27);
  let x = (w - total) / 2;
  const y = (hudHeight - chipH) / 2;
  for (let index = 0; index < chips.length; index += 1) {
    const chipW = widths[index]!;
    roundRectPath(ctx, x, y, chipW, chipH, chipH / 2);
    ctx.fillStyle =
      index === 4 && state.newRecord ? 'rgba(251, 191, 36, 0.18)' : 'rgba(255, 255, 255, 0.07)';
    ctx.fill();
    ctx.strokeStyle =
      index === 4 && state.newRecord ? 'rgba(251, 191, 36, 0.55)' : 'rgba(255, 255, 255, 0.12)';
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.fillStyle =
      index === 0
        ? COLORS.accent
        : index === 4 && state.newRecord
          ? COLORS.gold
          : index === 4
            ? COLORS.muted
            : COLORS.white;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(chips[index]!, x + chipW / 2, y + chipH / 2 + 0.5);
    x += chipW + gap;
  }
}

function drawBanner(
  ctx: CanvasRenderingContext2D,
  layout: MiniGolfLayout,
  state: MiniGolfVisualState,
): void {
  const banner = state.banner;
  if (!banner || banner.ms <= 0) return;
  const fade = clamp(banner.ms / Math.min(320, banner.maxMs), 0, 1);
  const toneColor =
    banner.tone === 'good' ? COLORS.good : banner.tone === 'bad' ? COLORS.danger : COLORS.accent;

  const baseSize = layout.compact ? 11 : 13;
  ctx.font = `600 ${baseSize}px ${FONT_FAMILY}`;
  let textWidth = ctx.measureText(banner.text).width;
  const maxWidth = layout.w - 36;
  let fontSize = baseSize;
  while (textWidth > maxWidth && fontSize > 8.5) {
    fontSize -= 0.5;
    ctx.font = `600 ${fontSize}px ${FONT_FAMILY}`;
    textWidth = ctx.measureText(banner.text).width;
  }
  const padX = 13;
  const height = fontSize + 14;
  const width = textWidth + padX * 2;
  const x = (layout.w - width) / 2;
  const y = layout.hudHeight + 10;

  ctx.save();
  ctx.globalAlpha = fade;
  roundRectPath(ctx, x, y, width, height, height / 2);
  ctx.fillStyle = 'rgba(3, 12, 8, 0.82)';
  ctx.fill();
  ctx.strokeStyle = toneColor;
  ctx.globalAlpha = fade * 0.45;
  ctx.lineWidth = 1.2;
  ctx.stroke();
  ctx.globalAlpha = fade;
  ctx.fillStyle = toneColor;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(banner.text, layout.w / 2, y + height / 2 + 0.5);
  ctx.restore();
}

function drawOverlays(
  ctx: CanvasRenderingContext2D,
  layout: MiniGolfLayout,
  state: MiniGolfVisualState,
): void {
  if (state.phase === 'idle') {
    drawStartOverlay(ctx, layout, state);
  } else if (state.phase === 'finished') {
    drawFinishedOverlay(ctx, layout, state);
  } else if (state.phase === 'paused') {
    drawPausedOverlay(ctx, layout);
  }
}

function drawPanel(ctx: CanvasRenderingContext2D, layout: MiniGolfLayout): void {
  const { overlayX, overlayY, overlayW, overlayH } = layout;
  ctx.save();
  ctx.fillStyle = 'rgba(2, 8, 5, 0.55)';
  ctx.fillRect(0, layout.hudHeight, layout.w, layout.h - layout.hudHeight);
  ctx.shadowColor = 'rgba(0, 0, 0, 0.55)';
  ctx.shadowOffsetY = 20;
  ctx.shadowBlur = 40;
  roundRectPath(ctx, overlayX, overlayY, overlayW, overlayH, 20);
  const gradient = ctx.createLinearGradient(overlayX, overlayY, overlayX, overlayY + overlayH);
  gradient.addColorStop(0, 'rgba(9, 28, 18, 0.96)');
  gradient.addColorStop(1, 'rgba(4, 16, 10, 0.96)');
  ctx.fillStyle = gradient;
  ctx.fill();
  ctx.restore();
  roundRectPath(ctx, overlayX, overlayY, overlayW, overlayH, 20);
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.12)';
  ctx.lineWidth = 1.2;
  ctx.stroke();
}

function drawButton(ctx: CanvasRenderingContext2D, layout: MiniGolfLayout, label: string): void {
  const rect = layout.buttonRect;
  ctx.save();
  const gradient = ctx.createLinearGradient(rect.x, rect.y, rect.x, rect.y + rect.h);
  gradient.addColorStop(0, '#6ee7b7');
  gradient.addColorStop(1, '#2dd4bf');
  roundRectPath(ctx, rect.x, rect.y, rect.w, rect.h, rect.h / 2);
  ctx.fillStyle = gradient;
  ctx.fill();
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.35)';
  ctx.lineWidth = 1;
  ctx.stroke();

  const fontSize = layout.compact ? 13 : 14;
  ctx.fillStyle = '#04241a';
  ctx.font = `800 ${fontSize}px ${FONT_FAMILY}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(label, rect.x + rect.w / 2, rect.y + rect.h / 2 + 0.5);
  ctx.restore();
}

function drawStartOverlay(
  ctx: CanvasRenderingContext2D,
  layout: MiniGolfLayout,
  state: MiniGolfVisualState,
): void {
  drawPanel(ctx, layout);
  const { overlayX, overlayY, overlayW, compact } = layout;
  const centreX = overlayX + overlayW / 2;
  let y = overlayY + (compact ? 26 : 32);

  ctx.save();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  const titleSize = compact ? 22 : 27;
  const titleGradient = ctx.createLinearGradient(centreX - 110, y, centreX + 110, y);
  titleGradient.addColorStop(0, '#f7f5e8');
  titleGradient.addColorStop(0.6, '#b7f7d8');
  titleGradient.addColorStop(1, '#5eead4');
  ctx.fillStyle = titleGradient;
  ctx.font = `900 ${titleSize}px ${FONT_FAMILY}`;
  ctx.fillText('迷你高尔夫', centreX, y);
  y += titleSize * 0.85;

  ctx.font = `600 ${compact ? 10.5 : 12}px ${FONT_FAMILY}`;
  ctx.fillStyle = COLORS.accent;
  ctx.fillText(`${HOLE_COUNT} 洞 · 标准杆 ${TOTAL_PAR} · 林间球场`, centreX, y);
  y += compact ? 20 : 26;

  const lines = [
    '拖拽球后方拉杆瞄准，松手推杆',
    '沙地减速 · 落水 +1 罚杆 · 撞墙反弹',
    '键盘：← → 转向，↑ ↓ 调力度，空格推杆',
  ];
  ctx.font = `500 ${compact ? 10.5 : 12}px ${FONT_FAMILY}`;
  ctx.fillStyle = 'rgba(232, 244, 236, 0.82)';
  for (const line of lines) {
    ctx.fillText(line, centreX, y);
    y += compact ? 16 : 20;
  }

  y += compact ? 4 : 6;
  ctx.font = `600 ${compact ? 10.5 : 12}px ${FONT_FAMILY}`;
  ctx.fillStyle = state.best > 0 ? COLORS.gold : COLORS.muted;
  ctx.fillText(
    state.best > 0 ? `历史最佳：${state.best} 杆` : '还没有记录，第一场从这里开始',
    centreX,
    y,
  );
  ctx.restore();

  drawButton(ctx, layout, '开始比赛');
}

function drawFinishedOverlay(
  ctx: CanvasRenderingContext2D,
  layout: MiniGolfLayout,
  state: MiniGolfVisualState,
): void {
  drawPanel(ctx, layout);
  const summary = state.summary ?? {
    total: state.totalStrokes,
    totalPar: state.totalPar,
    scores: state.scores,
    holeCount: state.holeCount,
    diff: state.totalStrokes - state.totalPar,
  };
  const { overlayX, overlayY, overlayW, compact } = layout;
  const centreX = overlayX + overlayW / 2;
  let y = overlayY + (compact ? 20 : 26);

  ctx.save();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  ctx.font = `900 ${compact ? 18 : 23}px ${FONT_FAMILY}`;
  ctx.fillStyle = state.newRecord ? COLORS.gold : '#f7f5e8';
  ctx.fillText(state.newRecord ? '新纪录！' : '比赛结束', centreX, y);
  y += compact ? 24 : 32;

  ctx.font = `900 ${compact ? 30 : 40}px ${FONT_FAMILY}`;
  ctx.fillStyle = '#ffffff';
  ctx.fillText(String(summary.total), centreX, y);
  const totalWidth = ctx.measureText(String(summary.total)).width;
  ctx.font = `700 ${compact ? 12 : 14}px ${FONT_FAMILY}`;
  ctx.fillStyle = COLORS.muted;
  ctx.fillText('杆', centreX + totalWidth / 2 + 16, y + (compact ? 4 : 6));
  y += compact ? 22 : 28;

  const diff = summary.diff;
  ctx.font = `700 ${compact ? 11 : 13}px ${FONT_FAMILY}`;
  ctx.fillStyle = diff < 0 ? COLORS.good : diff === 0 ? COLORS.accent : COLORS.gold;
  ctx.fillText(`标准杆 ${summary.totalPar} · ${scoreToParLabel(diff)}`, centreX, y);
  y += compact ? 18 : 24;

  // Per-hole scorecard.
  const count = Math.max(summary.scores.length, summary.holeCount);
  const chipGap = 3;
  const maxChipW = 34;
  const chipW = Math.min(maxChipW, (overlayW - 44 - chipGap * (count - 1)) / count);
  const chipH = compact ? 26 : 30;
  const rowWidth = count * chipW + (count - 1) * chipGap;
  let chipX = centreX - rowWidth / 2;
  const chipY = y;
  for (let index = 0; index < count; index += 1) {
    const value = summary.scores[index];
    const par = state.pars[index] ?? 0;
    const chipColor =
      value === undefined
        ? 'rgba(255, 255, 255, 0.06)'
        : value < par
          ? 'rgba(134, 239, 172, 0.18)'
          : value > par
            ? 'rgba(251, 113, 133, 0.16)'
            : 'rgba(255, 255, 255, 0.08)';
    roundRectPath(ctx, chipX, chipY, chipW, chipH, 7);
    ctx.fillStyle = chipColor;
    ctx.fill();
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.1)';
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.font = `700 ${compact ? 9 : 10}px ${FONT_FAMILY}`;
    ctx.fillStyle = COLORS.muted;
    ctx.fillText(String(index + 1), chipX + chipW / 2, chipY + chipH * 0.32);
    ctx.font = `800 ${compact ? 11 : 13}px ${FONT_FAMILY}`;
    ctx.fillStyle = COLORS.white;
    ctx.fillText(value === undefined ? '—' : String(value), chipX + chipW / 2, chipY + chipH * 0.7);
    chipX += chipW + chipGap;
  }
  y += chipH + (compact ? 10 : 14);

  ctx.font = `600 ${compact ? 10.5 : 12}px ${FONT_FAMILY}`;
  ctx.fillStyle = state.newRecord ? COLORS.gold : COLORS.muted;
  ctx.fillText(
    state.best > 0
      ? `${state.newRecord ? '刷新' : '历史'}最佳：${state.best} 杆`
      : '完成一场 9 洞比赛',
    centreX,
    y,
  );
  ctx.restore();

  drawButton(ctx, layout, '再来一局');
}

function drawPausedOverlay(ctx: CanvasRenderingContext2D, layout: MiniGolfLayout): void {
  ctx.save();
  ctx.fillStyle = 'rgba(2, 8, 5, 0.45)';
  ctx.fillRect(0, layout.hudHeight, layout.w, layout.h - layout.hudHeight);
  const centreX = layout.w / 2;
  const centreY = layout.hudHeight + (layout.h - layout.hudHeight) / 2;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = 'rgba(248, 250, 252, 0.9)';
  ctx.font = `800 ${layout.compact ? 16 : 19}px ${FONT_FAMILY}`;
  ctx.fillText('已暂停', centreX, centreY - 8);
  ctx.fillStyle = COLORS.muted;
  ctx.font = `500 ${layout.compact ? 10.5 : 12}px ${FONT_FAMILY}`;
  ctx.fillText('使用工具栏继续比赛', centreX, centreY + 14);
  ctx.restore();
}
