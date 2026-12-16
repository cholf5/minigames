import {
  AIM_CENTER,
  AIM_MAX,
  AIM_MIN,
  BALL_RADIUS,
  BALLS_PER_ROUND,
  BOARD_ASPECT,
  BOARD_HEIGHT,
  BOARD_WIDTH,
  BUCKET_BOTTOM,
  BUCKET_COUNT,
  BUCKET_TOP,
  BUCKET_VALUES,
  BUCKET_WIDTH,
  PEG_RADIUS,
  SPAWN_Y,
  clampAim,
  type Peg,
  type PlinkoEngine,
  type PlinkoRecords,
  type RoundSummary,
} from './engine';

export const FONT_FAMILY =
  'system-ui, "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif';

interface BucketPalette {
  main: string;
  light: string;
  deep: string;
  glow: string;
}

/** Symmetric carnival palette: gold edges, violet, teal, and a cool blue centre. */
export const BUCKET_COLORS: readonly BucketPalette[] = [
  { main: '#f59e0b', light: '#fef3c7', deep: '#7c2d12', glow: 'rgba(245, 158, 11, 0.55)' },
  { main: '#a78bfa', light: '#ede9fe', deep: '#3b1d78', glow: 'rgba(167, 139, 250, 0.5)' },
  { main: '#22d3ee', light: '#cffafe', deep: '#0e4e5c', glow: 'rgba(34, 211, 238, 0.5)' },
  { main: '#60a5fa', light: '#dbeafe', deep: '#1e3a8a', glow: 'rgba(96, 165, 250, 0.5)' },
  { main: '#22d3ee', light: '#cffafe', deep: '#0e4e5c', glow: 'rgba(34, 211, 238, 0.5)' },
  { main: '#a78bfa', light: '#ede9fe', deep: '#3b1d78', glow: 'rgba(167, 139, 250, 0.5)' },
  { main: '#f59e0b', light: '#fef3c7', deep: '#7c2d12', glow: 'rgba(245, 158, 11, 0.55)' },
];

export interface PlinkoLayout {
  /** Canvas CSS size. */
  w: number;
  h: number;
  dpr: number;
  toolbarH: number;
  /** True when the HUD sits in a side column (wide, short viewports). */
  sideHud: boolean;
  hudX: number;
  hudY: number;
  hudW: number;
  hudH: number;
  boardX: number;
  boardY: number;
  boardW: number;
  boardH: number;
  /** Screen pixels per logical board unit (uniform on both axes). */
  scale: number;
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
}

export interface ScorePopup {
  x: number;
  y: number;
  text: string;
  color: string;
  life: number;
  maxLife: number;
}

export interface VisualState {
  timeMs: number;
  reducedMotion: boolean;
  /** Remaining flash time per peg id (0..1). */
  pegFlash: readonly number[];
  /** Remaining flash time per bucket index (0..1). */
  bucketFlash: readonly number[];
  particles: readonly Particle[];
  popups: readonly ScorePopup[];
  records: PlinkoRecords;
  summary: RoundSummary | null;
  newBest: boolean;
  auto: boolean;
}

interface Point {
  x: number;
  y: number;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function formatScore(value: number): string {
  const safe = Number.isFinite(value) ? Math.max(0, Math.floor(value)) : 0;
  return String(safe).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

function roundRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  radius: number,
): void {
  const r = Math.min(Math.max(0, radius), w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function starPath(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  outer: number,
  inner: number,
): void {
  ctx.beginPath();
  for (let index = 0; index < 10; index += 1) {
    const radius = index % 2 === 0 ? outer : inner;
    const angle = -Math.PI / 2 + (index * Math.PI) / 5;
    const x = cx + Math.cos(angle) * radius;
    const y = cy + Math.sin(angle) * radius;
    if (index === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.closePath();
}

/** Computes a responsive layout: top HUD in portrait, side HUD on wide, short stages. */
export function computeLayout(
  width: number,
  height: number,
  dpr: number,
  toolbarH: number,
): PlinkoLayout {
  const w = Math.max(1, width);
  const h = Math.max(1, height);
  const top = clamp(toolbarH, 0, h * 0.25);
  const compact = w < 430;
  const pad = clamp(Math.min(w, h) * 0.022, 5, 16);

  const sideHud = w > h * 1.24 && h - top < 640;
  if (sideHud) {
    const hudW = clamp(Math.round(w * 0.16), 108, 168);
    const hudX = pad;
    const availW = Math.max(60, w - hudW - pad * 3);
    const availH = Math.max(80, h - top - pad * 2);
    const boardH = Math.max(60, Math.min(availH, availW / BOARD_ASPECT));
    const boardW = boardH * BOARD_ASPECT;
    const boardX = hudX + hudW + pad + Math.max(0, (availW - boardW) / 2);
    const boardY = top + pad + Math.max(0, (availH - boardH) / 2);
    return {
      w,
      h,
      dpr,
      toolbarH: top,
      sideHud: true,
      hudX,
      hudY: boardY,
      hudW,
      hudH: boardH,
      boardX,
      boardY,
      boardW,
      boardH,
      scale: boardW / BOARD_WIDTH,
    };
  }

  const hudH = compact ? 50 : 56;
  const hudX = pad;
  const hudY = top + pad * 0.5;
  const hudW = Math.max(60, w - pad * 2);
  const availW = Math.max(80, w - pad * 2);
  const availH = Math.max(80, h - hudY - hudH - pad * 2);
  const boardH = Math.max(60, Math.min(availH, availW / BOARD_ASPECT));
  const boardW = boardH * BOARD_ASPECT;
  const boardX = (w - boardW) / 2;
  const boardY = hudY + hudH + pad + Math.max(0, (availH - boardH) / 2);
  return {
    w,
    h,
    dpr,
    toolbarH: top,
    sideHud: false,
    hudX,
    hudY,
    hudW,
    hudH,
    boardX,
    boardY,
    boardW,
    boardH,
    scale: boardW / BOARD_WIDTH,
  };
}

/** Maps logical board coordinates into canvas CSS pixels. */
export function boardToScreen(layout: PlinkoLayout, x: number, y: number): Point {
  return { x: layout.boardX + x * layout.scale, y: layout.boardY + y * layout.scale };
}

/** Converts a client pointer position into logical board coordinates (unclamped). */
export function pointerToBoard(
  layout: PlinkoLayout,
  rect: { left: number; top: number },
  clientX: number,
  clientY: number,
): Point {
  if (layout.scale <= 0) return { x: BOARD_WIDTH / 2, y: BOARD_HEIGHT / 2 };
  return {
    x: (clientX - rect.left - layout.boardX) / layout.scale,
    y: (clientY - rect.top - layout.boardY) / layout.scale,
  };
}

/** Horizontal aim lane under a client pointer position. */
export function pointerToAim(
  layout: PlinkoLayout,
  rect: { left: number; top: number },
  clientX: number,
): number {
  if (layout.scale <= 0) return AIM_CENTER;
  return clampAim((clientX - rect.left - layout.boardX) / layout.scale);
}

/** Screen font size expressed in the board's scaled units. */
function fontOf(scale: number, screenSize: number, weight: number | string): string {
  return `${weight} ${Math.max(6, screenSize / Math.max(scale, 0.001))}px ${FONT_FAMILY}`;
}

function drawBackdrop(
  ctx: CanvasRenderingContext2D,
  layout: PlinkoLayout,
  visual: VisualState,
): void {
  const { w, h } = layout;
  const base = ctx.createLinearGradient(0, 0, w * 0.35, h);
  base.addColorStop(0, '#08060f');
  base.addColorStop(0.48, '#0b0718');
  base.addColorStop(1, '#050b12');
  ctx.fillStyle = base;
  ctx.fillRect(0, 0, w, h);

  const drift = visual.reducedMotion ? 0 : Math.sin(visual.timeMs / 5200) * 22;
  const gold = ctx.createRadialGradient(
    w * 0.16 + drift,
    h * 0.06,
    0,
    w * 0.16,
    h * 0.06,
    w * 0.62,
  );
  gold.addColorStop(0, 'rgba(245, 158, 11, 0.14)');
  gold.addColorStop(1, 'rgba(245, 158, 11, 0)');
  ctx.fillStyle = gold;
  ctx.fillRect(0, 0, w, h);

  const violet = ctx.createRadialGradient(
    w * 0.88 - drift,
    h * 0.5,
    0,
    w * 0.88,
    h * 0.5,
    w * 0.58,
  );
  violet.addColorStop(0, 'rgba(167, 139, 250, 0.12)');
  violet.addColorStop(1, 'rgba(167, 139, 250, 0)');
  ctx.fillStyle = violet;
  ctx.fillRect(0, 0, w, h);

  const teal = ctx.createRadialGradient(w * 0.5, h * 1.05, 0, w * 0.5, h * 1.05, w * 0.7);
  teal.addColorStop(0, 'rgba(34, 211, 238, 0.1)');
  teal.addColorStop(1, 'rgba(34, 211, 238, 0)');
  ctx.fillStyle = teal;
  ctx.fillRect(0, 0, w, h);

  ctx.fillStyle = 'rgba(226, 232, 240, 0.045)';
  const step = 30;
  for (let y = 14; y < h; y += step) {
    for (let x = 14; x < w; x += step) {
      ctx.fillRect(x, y, 1, 1);
    }
  }

  const vignette = ctx.createRadialGradient(
    w / 2,
    h / 2,
    Math.min(w, h) * 0.35,
    w / 2,
    h / 2,
    Math.max(w, h) * 0.75,
  );
  vignette.addColorStop(0, 'rgba(0, 0, 0, 0)');
  vignette.addColorStop(1, 'rgba(0, 0, 0, 0.5)');
  ctx.fillStyle = vignette;
  ctx.fillRect(0, 0, w, h);
}

function drawTopHud(
  ctx: CanvasRenderingContext2D,
  layout: PlinkoLayout,
  engine: PlinkoEngine,
  visual: VisualState,
): void {
  const { hudX: x, hudY: y, hudW: w, hudH: h } = layout;
  const compact = layout.w < 430;
  const state = engine.state;
  const radius = compact ? 12 : 14;

  ctx.save();
  roundRectPath(ctx, x, y, w, h, radius);
  const panel = ctx.createLinearGradient(x, y, x, y + h);
  panel.addColorStop(0, 'rgba(19, 13, 34, 0.86)');
  panel.addColorStop(1, 'rgba(10, 8, 20, 0.78)');
  ctx.fillStyle = panel;
  ctx.fill();
  ctx.strokeStyle = 'rgba(251, 191, 36, 0.2)';
  ctx.lineWidth = 1;
  ctx.stroke();

  const labelSize = compact ? 8.5 : 9.5;
  const valueSize = compact ? 17 : 20;
  const smallSize = compact ? 12 : 14;
  const leftX = x + (compact ? 10 : 14);
  const centerX = x + w / 2;
  const rightX = x + w - (compact ? 10 : 14);

  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  ctx.font = `800 ${labelSize}px ${FONT_FAMILY}`;
  ctx.fillStyle = 'rgba(148, 163, 184, 0.95)';
  ctx.fillText('剩余球', leftX, y + h * 0.26);
  ctx.font = `900 ${valueSize}px ${FONT_FAMILY}`;
  ctx.fillStyle = state.ballsLeft > 0 ? '#fde68a' : 'rgba(148, 163, 184, 0.7)';
  ctx.fillText(`${state.ballsLeft}/${BALLS_PER_ROUND}`, leftX, y + h * 0.56);

  const pipY = y + h - (compact ? 9 : 10);
  const pipGap = compact ? 5.4 : 6.2;
  ctx.fillStyle = 'rgba(245, 158, 11, 0.9)';
  for (let index = 0; index < BALLS_PER_ROUND; index += 1) {
    const filled = index < state.ballsLeft;
    ctx.globalAlpha = filled ? 0.95 : 0.22;
    ctx.beginPath();
    ctx.arc(leftX + 2 + index * pipGap, pipY, compact ? 1.6 : 1.9, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;

  ctx.textAlign = 'center';
  ctx.font = `800 ${labelSize}px ${FONT_FAMILY}`;
  ctx.fillStyle = visual.auto ? '#fcd34d' : 'rgba(148, 163, 184, 0.95)';
  ctx.fillText(visual.auto ? '本回合 · 连投' : '本回合', centerX, y + h * 0.26);
  ctx.font = `900 ${valueSize + 4}px ${FONT_FAMILY}`;
  ctx.fillStyle = '#f8fafc';
  ctx.fillText(formatScore(state.roundScore), centerX, y + h * 0.6);

  ctx.textAlign = 'right';
  ctx.font = `800 ${labelSize}px ${FONT_FAMILY}`;
  ctx.fillStyle = 'rgba(148, 163, 184, 0.95)';
  ctx.fillText('最高回合', rightX, y + h * 0.24);
  ctx.font = `900 ${smallSize}px ${FONT_FAMILY}`;
  ctx.fillStyle = '#c4b5fd';
  ctx.fillText(
    formatScore(Math.max(visual.records.bestRound, engine.state.roundScore)),
    rightX,
    y + h * 0.52,
  );
  ctx.font = `700 ${compact ? 7.5 : 8.5}px ${FONT_FAMILY}`;
  ctx.fillStyle = 'rgba(148, 163, 184, 0.85)';
  ctx.fillText(`第 ${visual.records.rounds + 1} 回合`, rightX, y + h * 0.8);
  ctx.restore();
}

function drawSideHud(
  ctx: CanvasRenderingContext2D,
  layout: PlinkoLayout,
  engine: PlinkoEngine,
  visual: VisualState,
): void {
  const { hudX: x, hudY: y, hudW: w, hudH: h } = layout;
  const state = engine.state;
  const inner = 10;
  const contentX = x + inner;
  const contentW = w - inner * 2;
  const compact = h < 260;

  ctx.save();
  roundRectPath(ctx, x, y, w, h, 14);
  ctx.fillStyle = 'rgba(12, 9, 24, 0.8)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(251, 191, 36, 0.2)';
  ctx.lineWidth = 1;
  ctx.stroke();

  const step = clamp(h / 6.4, 24, 46);
  let cursor = y + Math.max(14, h * 0.08);
  ctx.textBaseline = 'middle';

  ctx.textAlign = 'left';
  ctx.font = `800 ${compact ? 8 : 9}px ${FONT_FAMILY}`;
  ctx.fillStyle = 'rgba(148, 163, 184, 0.95)';
  ctx.fillText('本回合', contentX, cursor);
  ctx.font = `900 ${compact ? 18 : 23}px ${FONT_FAMILY}`;
  ctx.fillStyle = '#f8fafc';
  ctx.fillText(formatScore(state.roundScore), contentX, cursor + step * 0.55);
  cursor += step;

  ctx.strokeStyle = 'rgba(148, 163, 184, 0.14)';
  ctx.beginPath();
  ctx.moveTo(contentX, cursor - step * 0.2);
  ctx.lineTo(contentX + contentW, cursor - step * 0.2);
  ctx.stroke();

  ctx.font = `800 ${compact ? 8 : 9}px ${FONT_FAMILY}`;
  ctx.fillStyle = 'rgba(148, 163, 184, 0.95)';
  ctx.fillText('剩余球', contentX, cursor);
  ctx.textAlign = 'right';
  ctx.font = `900 ${compact ? 11 : 13}px ${FONT_FAMILY}`;
  ctx.fillStyle = state.ballsLeft > 0 ? '#fde68a' : 'rgba(148, 163, 184, 0.7)';
  ctx.fillText(`${state.ballsLeft}/${BALLS_PER_ROUND}`, contentX + contentW, cursor);
  const pipGap = Math.min(7, contentW / BALLS_PER_ROUND);
  ctx.fillStyle = 'rgba(245, 158, 11, 0.9)';
  for (let index = 0; index < BALLS_PER_ROUND; index += 1) {
    ctx.globalAlpha = index < state.ballsLeft ? 0.95 : 0.22;
    ctx.beginPath();
    ctx.arc(contentX + 2 + index * pipGap, cursor + (compact ? 11 : 13), 1.7, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;
  cursor += step;

  ctx.textAlign = 'left';
  ctx.font = `800 ${compact ? 8 : 9}px ${FONT_FAMILY}`;
  ctx.fillStyle = 'rgba(148, 163, 184, 0.95)';
  ctx.fillText('最高回合', contentX, cursor);
  ctx.textAlign = 'right';
  ctx.font = `900 ${compact ? 11 : 13}px ${FONT_FAMILY}`;
  ctx.fillStyle = '#c4b5fd';
  ctx.fillText(
    formatScore(Math.max(visual.records.bestRound, state.roundScore)),
    contentX + contentW,
    cursor,
  );
  cursor += step * 0.82;

  ctx.textAlign = 'left';
  ctx.font = `800 ${compact ? 8 : 9}px ${FONT_FAMILY}`;
  ctx.fillStyle = 'rgba(148, 163, 184, 0.95)';
  ctx.fillText('最高单球', contentX, cursor);
  ctx.textAlign = 'right';
  ctx.font = `900 ${compact ? 11 : 13}px ${FONT_FAMILY}`;
  ctx.fillStyle = '#fcd34d';
  ctx.fillText(
    formatScore(Math.max(visual.records.bestBall, state.bestBall)),
    contentX + contentW,
    cursor,
  );
  cursor += step * 0.82;

  ctx.textAlign = 'left';
  ctx.font = `700 ${compact ? 8 : 9}px ${FONT_FAMILY}`;
  ctx.fillStyle = 'rgba(148, 163, 184, 0.85)';
  ctx.fillText(`已完成 ${visual.records.rounds} 回合`, contentX, cursor);

  if (visual.auto) {
    const badgeH = compact ? 16 : 18;
    roundRectPath(ctx, contentX, y + h - badgeH - 8, contentW, badgeH, badgeH / 2);
    ctx.fillStyle = 'rgba(245, 158, 11, 0.18)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(253, 230, 138, 0.5)';
    ctx.stroke();
    ctx.textAlign = 'center';
    ctx.font = `800 ${compact ? 8.5 : 9.5}px ${FONT_FAMILY}`;
    ctx.fillStyle = '#fcd34d';
    ctx.fillText('连投中', x + w / 2, y + h - badgeH / 2 - 8);
  }
  ctx.restore();
}

function drawHud(
  ctx: CanvasRenderingContext2D,
  layout: PlinkoLayout,
  engine: PlinkoEngine,
  visual: VisualState,
): void {
  if (layout.sideHud) drawSideHud(ctx, layout, engine, visual);
  else drawTopHud(ctx, layout, engine, visual);
}

function drawBoardInterior(
  ctx: CanvasRenderingContext2D,
  layout: PlinkoLayout,
  visual: VisualState,
): void {
  const scale = layout.scale;
  const base = ctx.createLinearGradient(0, 0, 0, BOARD_HEIGHT);
  base.addColorStop(0, '#0d0820');
  base.addColorStop(0.55, '#150c29');
  base.addColorStop(1, '#070f18');
  ctx.fillStyle = base;
  ctx.fillRect(0, 0, BOARD_WIDTH, BOARD_HEIGHT);

  const topGlow = ctx.createRadialGradient(
    BOARD_WIDTH / 2,
    150,
    0,
    BOARD_WIDTH / 2,
    150,
    BOARD_WIDTH * 0.7,
  );
  topGlow.addColorStop(0, 'rgba(34, 211, 238, 0.09)');
  topGlow.addColorStop(1, 'rgba(34, 211, 238, 0)');
  ctx.fillStyle = topGlow;
  ctx.fillRect(0, 0, BOARD_WIDTH, BOARD_HEIGHT);

  const bottomGlow = ctx.createRadialGradient(
    BOARD_WIDTH / 2,
    BUCKET_TOP + 40,
    0,
    BOARD_WIDTH / 2,
    BUCKET_TOP + 40,
    BOARD_WIDTH * 0.55,
  );
  bottomGlow.addColorStop(0, 'rgba(245, 158, 11, 0.14)');
  bottomGlow.addColorStop(1, 'rgba(245, 158, 11, 0)');
  ctx.fillStyle = bottomGlow;
  ctx.fillRect(0, 0, BOARD_WIDTH, BOARD_HEIGHT);

  // Carnival tent beams.
  const beam = ctx.createLinearGradient(0, 0, 0, BUCKET_TOP);
  beam.addColorStop(0, 'rgba(248, 250, 252, 0.045)');
  beam.addColorStop(1, 'rgba(248, 250, 252, 0)');
  ctx.fillStyle = beam;
  for (let index = 0; index < 7; index += 1) {
    const startX = 30 + index * 112;
    ctx.beginPath();
    ctx.moveTo(startX, 0);
    ctx.lineTo(startX + 50, 0);
    ctx.lineTo(startX + 150, BUCKET_TOP);
    ctx.lineTo(startX + 40, BUCKET_TOP);
    ctx.closePath();
    ctx.fill();
  }

  ctx.fillStyle = 'rgba(226, 232, 240, 0.05)';
  for (let y = 24; y < BOARD_HEIGHT; y += 38) {
    for (let x = 24; x < BOARD_WIDTH; x += 38) {
      ctx.fillRect(x, y, 1.2, 1.2);
    }
  }

  // Soft vertical light behind the lattice.
  const halo = ctx.createRadialGradient(
    BOARD_WIDTH / 2,
    430,
    0,
    BOARD_WIDTH / 2,
    430,
    BOARD_WIDTH * 0.52,
  );
  halo.addColorStop(0, 'rgba(167, 139, 250, 0.08)');
  halo.addColorStop(1, 'rgba(167, 139, 250, 0)');
  ctx.fillStyle = halo;
  ctx.fillRect(0, 0, BOARD_WIDTH, BOARD_HEIGHT);

  const pulse = visual.reducedMotion ? 0.5 : 0.5 + 0.5 * Math.sin(visual.timeMs / 1800);
  ctx.strokeStyle = `rgba(251, 191, 36, ${0.045 + pulse * 0.03})`;
  ctx.lineWidth = 1;
  for (let row = 0; row < 5; row += 1) {
    const y = 140 + row * 150;
    ctx.beginPath();
    ctx.moveTo(60, y);
    ctx.lineTo(BOARD_WIDTH - 60, y);
    ctx.stroke();
  }

  const corner = 18 / Math.max(scale, 0.001);
  ctx.strokeStyle = 'rgba(251, 191, 36, 0.22)';
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  ctx.moveTo(0, corner);
  ctx.lineTo(0, 0);
  ctx.lineTo(corner, 0);
  ctx.moveTo(BOARD_WIDTH - corner, 0);
  ctx.lineTo(BOARD_WIDTH, 0);
  ctx.lineTo(BOARD_WIDTH, corner);
  ctx.moveTo(0, BOARD_HEIGHT - corner);
  ctx.lineTo(0, BOARD_HEIGHT);
  ctx.lineTo(corner, BOARD_HEIGHT);
  ctx.moveTo(BOARD_WIDTH - corner, BOARD_HEIGHT);
  ctx.lineTo(BOARD_WIDTH, BOARD_HEIGHT);
  ctx.lineTo(BOARD_WIDTH, BOARD_HEIGHT - corner);
  ctx.stroke();
}

function drawStringLights(ctx: CanvasRenderingContext2D, visual: VisualState): void {
  const colors = ['#fbbf24', '#f472b6', '#22d3ee'];
  ctx.save();
  ctx.strokeStyle = 'rgba(226, 232, 240, 0.16)';
  ctx.lineWidth = 1.4;
  ctx.beginPath();
  ctx.moveTo(26, 26);
  ctx.quadraticCurveTo(BOARD_WIDTH / 2, 54, BOARD_WIDTH - 26, 26);
  ctx.stroke();

  for (let index = 0; index < 19; index += 1) {
    const t = (index + 1) / 20;
    const x = 26 + (BOARD_WIDTH - 52) * t;
    const y = 26 + 4 * 14 * t * (1 - t);
    const color = colors[index % colors.length] ?? '#fbbf24';
    const twinkle = visual.reducedMotion
      ? 0.75
      : 0.5 + 0.5 * Math.sin(visual.timeMs / 640 + index * 1.7);
    ctx.globalAlpha = 0.5 + twinkle * 0.5;
    const glow = ctx.createRadialGradient(x, y, 0, x, y, 15);
    glow.addColorStop(0, color);
    glow.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.globalAlpha *= 0.45;
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.arc(x, y, 15, 0, Math.PI * 2);
    ctx.fill();
    ctx.globalAlpha = 0.55 + twinkle * 0.45;
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(x, y, 4.2, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = 'rgba(255, 255, 255, 0.8)';
    ctx.beginPath();
    ctx.arc(x - 1.1, y - 1.2, 1.4, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;
  ctx.restore();
}

function drawAim(
  ctx: CanvasRenderingContext2D,
  layout: PlinkoLayout,
  engine: PlinkoEngine,
  visual: VisualState,
): void {
  const scale = visual.reducedMotion ? 0.5 : 0.5 + 0.5 * Math.sin(visual.timeMs / 420);
  const x = engine.state.aimX;
  const trackY = 88;
  const active = engine.status === 'aiming' || engine.status === 'dropping';

  ctx.save();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = fontOf(layout.scale, 9.5, 800);
  ctx.fillStyle = active ? 'rgba(253, 230, 138, 0.9)' : 'rgba(148, 163, 184, 0.7)';
  ctx.fillText('瞄  准', BOARD_WIDTH / 2, 62);

  roundRectPath(ctx, AIM_MIN - 16, trackY - 5, AIM_MAX - AIM_MIN + 32, 10, 5);
  ctx.fillStyle = 'rgba(8, 6, 16, 0.7)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(251, 191, 36, 0.22)';
  ctx.lineWidth = 1;
  ctx.stroke();

  ctx.strokeStyle = 'rgba(251, 191, 36, 0.55)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(AIM_MIN, trackY);
  ctx.lineTo(AIM_MAX, trackY);
  ctx.stroke();

  ctx.fillStyle = 'rgba(253, 230, 138, 0.85)';
  for (const arrowX of [AIM_MIN - 22, AIM_MAX + 22]) {
    const direction = arrowX < AIM_CENTER ? -1 : 1;
    ctx.beginPath();
    ctx.moveTo(arrowX + direction * 3, trackY);
    ctx.lineTo(arrowX - direction * 4, trackY - 5);
    ctx.lineTo(arrowX - direction * 4, trackY + 5);
    ctx.closePath();
    ctx.fill();
  }

  const glow = ctx.createRadialGradient(x, trackY, 0, x, trackY, 42);
  glow.addColorStop(0, `rgba(251, 191, 36, ${0.34 + scale * 0.2})`);
  glow.addColorStop(1, 'rgba(251, 191, 36, 0)');
  ctx.fillStyle = glow;
  ctx.beginPath();
  ctx.arc(x, trackY, 42, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = '#fcd34d';
  ctx.strokeStyle = '#fef3c7';
  ctx.lineWidth = 1.4;
  ctx.beginPath();
  ctx.moveTo(x, trackY + 16);
  ctx.lineTo(x - 10, trackY + 2);
  ctx.lineTo(x + 10, trackY + 2);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  // Ghost preview of the next ball.
  const ghostY = SPAWN_Y;
  const ghostGlow = ctx.createRadialGradient(x, ghostY, 0, x, ghostY, 24);
  ghostGlow.addColorStop(0, `rgba(253, 230, 138, ${0.28 + scale * 0.16})`);
  ghostGlow.addColorStop(1, 'rgba(253, 230, 138, 0)');
  ctx.fillStyle = ghostGlow;
  ctx.beginPath();
  ctx.arc(x, ghostY, 24, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = 'rgba(254, 243, 199, 0.5)';
  ctx.beginPath();
  ctx.arc(x, ghostY, BALL_RADIUS, 0, Math.PI * 2);
  ctx.fill();

  ctx.strokeStyle = 'rgba(253, 230, 138, 0.28)';
  ctx.lineWidth = 1.4;
  ctx.setLineDash([7, 11]);
  ctx.beginPath();
  ctx.moveTo(x, ghostY + 16);
  ctx.lineTo(x, 188);
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.restore();
}

function drawBuckets(
  ctx: CanvasRenderingContext2D,
  layout: PlinkoLayout,
  visual: VisualState,
): void {
  const gap = 7;
  const top = BUCKET_TOP;
  const bottom = BUCKET_BOTTOM - 14;
  const height = bottom - top;
  const valueSize = clamp(layout.boardW * 0.034, 10, 19);
  const unitSize = clamp(layout.boardW * 0.018, 7, 10);

  ctx.save();
  for (let index = 0; index < BUCKET_COUNT; index += 1) {
    const palette = BUCKET_COLORS[index] ?? BUCKET_COLORS[3]!;
    const value = BUCKET_VALUES[index] ?? 0;
    const flash = clamp(visual.bucketFlash[index] ?? 0, 0, 1);
    const x = index * BUCKET_WIDTH + gap / 2;
    const w = BUCKET_WIDTH - gap;

    ctx.save();
    roundRectPath(ctx, x, top, w, height, 11);
    ctx.clip();

    const fill = ctx.createLinearGradient(0, top, 0, bottom);
    fill.addColorStop(0, `${palette.main}55`);
    fill.addColorStop(0.55, `${palette.main}26`);
    fill.addColorStop(1, `${palette.deep}66`);
    ctx.fillStyle = fill;
    ctx.fillRect(x, top, w, height);

    if (flash > 0.01) {
      const burst = ctx.createRadialGradient(
        x + w / 2,
        top + height * 0.35,
        0,
        x + w / 2,
        top + height * 0.35,
        w * 0.95,
      );
      burst.addColorStop(0, `rgba(255, 251, 235, ${0.55 * flash})`);
      burst.addColorStop(1, 'rgba(255, 251, 235, 0)');
      ctx.fillStyle = burst;
      ctx.fillRect(x, top, w, height);
    }

    ctx.fillStyle = 'rgba(3, 4, 10, 0.36)';
    ctx.fillRect(x, top + 12, w, height);

    const shine = ctx.createLinearGradient(x, 0, x + w, 0);
    shine.addColorStop(0, 'rgba(255, 255, 255, 0.09)');
    shine.addColorStop(0.3, 'rgba(255, 255, 255, 0)');
    shine.addColorStop(0.75, 'rgba(255, 255, 255, 0.03)');
    shine.addColorStop(1, 'rgba(255, 255, 255, 0.1)');
    ctx.fillStyle = shine;
    ctx.fillRect(x, top, w, height);

    const valueColor = flash > 0.3 ? '#fffdf5' : palette.light;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = fontOf(layout.scale, valueSize, 900);
    ctx.fillStyle = valueColor;
    if (flash > 0.2) {
      ctx.shadowColor = palette.glow;
      ctx.shadowBlur = 16 * flash;
    }
    ctx.fillText(formatScore(value), x + w / 2, top + height * 0.48);
    ctx.shadowBlur = 0;
    ctx.font = fontOf(layout.scale, unitSize, 700);
    ctx.fillStyle = flash > 0.3 ? 'rgba(255, 253, 245, 0.92)' : 'rgba(226, 232, 240, 0.55)';
    ctx.fillText('分', x + w / 2, top + height * 0.7);

    if (value >= 500) {
      ctx.strokeStyle = flash > 0.3 ? 'rgba(255, 253, 245, 0.95)' : 'rgba(253, 230, 138, 0.7)';
      ctx.lineWidth = 1.3;
      starPath(ctx, x + w / 2, top + height * 0.24, 8, 3.6);
      ctx.stroke();
    }
    ctx.restore();

    roundRectPath(ctx, x, top, w, height, 11);
    ctx.lineWidth = 1.2;
    ctx.strokeStyle = flash > 0.05 ? palette.light : `${palette.main}66`;
    if (flash > 0.05) {
      ctx.shadowColor = palette.glow;
      ctx.shadowBlur = 22 * flash;
    }
    ctx.stroke();
    ctx.shadowBlur = 0;

    roundRectPath(ctx, x + 2, top + 2, w - 4, height - 4, 9);
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.06)';
    ctx.lineWidth = 1;
    ctx.stroke();
  }
  ctx.restore();
}

function drawPegs(
  ctx: CanvasRenderingContext2D,
  layout: PlinkoLayout,
  engine: PlinkoEngine,
  visual: VisualState,
): void {
  for (const peg of engine.pegs) {
    drawPeg(ctx, layout, peg, visual.pegFlash[peg.id] ?? 0);
  }
}

function drawPeg(
  ctx: CanvasRenderingContext2D,
  layout: PlinkoLayout,
  peg: Peg,
  flash: number,
): void {
  const hot = clamp(flash, 0, 1);
  const radius = PEG_RADIUS * (1 + hot * 0.18);

  const halo = ctx.createRadialGradient(peg.x, peg.y, 0, peg.x, peg.y, radius * (3 + hot * 1.6));
  halo.addColorStop(
    0,
    hot > 0.05 ? `rgba(253, 230, 138, ${0.3 + hot * 0.4})` : 'rgba(148, 163, 184, 0.18)',
  );
  halo.addColorStop(1, 'rgba(148, 163, 184, 0)');
  ctx.fillStyle = halo;
  ctx.beginPath();
  ctx.arc(peg.x, peg.y, radius * (3 + hot * 1.6), 0, Math.PI * 2);
  ctx.fill();

  const body = ctx.createRadialGradient(
    peg.x - radius * 0.35,
    peg.y - radius * 0.45,
    radius * 0.1,
    peg.x,
    peg.y,
    radius,
  );
  if (hot > 0.05) {
    body.addColorStop(0, '#fffdf5');
    body.addColorStop(0.45, '#fde68a');
    body.addColorStop(1, '#b45309');
  } else {
    body.addColorStop(0, '#f8fafc');
    body.addColorStop(0.5, '#cbd5e1');
    body.addColorStop(1, '#64748b');
  }
  ctx.fillStyle = body;
  ctx.beginPath();
  ctx.arc(peg.x, peg.y, radius, 0, Math.PI * 2);
  ctx.fill();

  ctx.strokeStyle = hot > 0.05 ? 'rgba(255, 251, 235, 0.95)' : 'rgba(103, 232, 249, 0.32)';
  ctx.lineWidth = 1.2;
  ctx.stroke();

  ctx.fillStyle = 'rgba(255, 255, 255, 0.75)';
  ctx.beginPath();
  ctx.arc(peg.x - radius * 0.3, peg.y - radius * 0.34, radius * 0.26, 0, Math.PI * 2);
  ctx.fill();

  if (hot > 0.35 && layout.scale > 0) {
    ctx.strokeStyle = `rgba(253, 230, 138, ${(hot - 0.35) * 0.7})`;
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.arc(peg.x, peg.y, radius * (1.8 + (1 - hot) * 0.8), 0, Math.PI * 2);
    ctx.stroke();
  }
}

function drawBalls(ctx: CanvasRenderingContext2D, engine: PlinkoEngine, visual: VisualState): void {
  for (const ball of engine.state.balls) {
    if (!visual.reducedMotion) {
      const tailX = ball.x - ball.vx * 0.045;
      const tailY = ball.y - ball.vy * 0.045;
      const streak = ctx.createLinearGradient(tailX, tailY, ball.x, ball.y);
      streak.addColorStop(0, 'rgba(251, 191, 36, 0)');
      streak.addColorStop(1, 'rgba(253, 230, 138, 0.55)');
      ctx.strokeStyle = streak;
      ctx.lineWidth = BALL_RADIUS * 1.5;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(tailX, tailY);
      ctx.lineTo(ball.x, ball.y);
      ctx.stroke();
    }

    const halo = ctx.createRadialGradient(ball.x, ball.y, 0, ball.x, ball.y, BALL_RADIUS * 3.4);
    halo.addColorStop(0, 'rgba(251, 191, 36, 0.55)');
    halo.addColorStop(1, 'rgba(251, 191, 36, 0)');
    ctx.fillStyle = halo;
    ctx.beginPath();
    ctx.arc(ball.x, ball.y, BALL_RADIUS * 3.4, 0, Math.PI * 2);
    ctx.fill();

    const body = ctx.createRadialGradient(
      ball.x - BALL_RADIUS * 0.35,
      ball.y - BALL_RADIUS * 0.4,
      BALL_RADIUS * 0.1,
      ball.x,
      ball.y,
      BALL_RADIUS,
    );
    body.addColorStop(0, '#fffdf5');
    body.addColorStop(0.45, '#fde68a');
    body.addColorStop(1, '#f59e0b');
    ctx.fillStyle = body;
    ctx.beginPath();
    ctx.arc(ball.x, ball.y, BALL_RADIUS, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = 'rgba(255, 251, 235, 0.9)';
    ctx.lineWidth = 1.1;
    ctx.stroke();

    ctx.fillStyle = 'rgba(255, 255, 255, 0.95)';
    ctx.beginPath();
    ctx.arc(
      ball.x - BALL_RADIUS * 0.32,
      ball.y - BALL_RADIUS * 0.36,
      BALL_RADIUS * 0.26,
      0,
      Math.PI * 2,
    );
    ctx.fill();
  }
}

function drawParticles(ctx: CanvasRenderingContext2D, visual: VisualState): void {
  for (const particle of visual.particles) {
    const ratio = clamp(particle.life / particle.maxLife, 0, 1);
    if (ratio <= 0) continue;
    ctx.globalAlpha = ratio * 0.95;
    ctx.fillStyle = particle.color;
    ctx.beginPath();
    ctx.arc(
      particle.x,
      particle.y,
      Math.max(0.8, particle.size * (0.4 + ratio * 0.6)),
      0,
      Math.PI * 2,
    );
    ctx.fill();
  }
  ctx.globalAlpha = 1;
}

function drawPopups(
  ctx: CanvasRenderingContext2D,
  layout: PlinkoLayout,
  visual: VisualState,
): void {
  for (const popup of visual.popups) {
    const ratio = clamp(popup.life / popup.maxLife, 0, 1);
    if (ratio <= 0) continue;
    const rise = (1 - ratio) * 46;
    ctx.save();
    ctx.globalAlpha = ratio;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = fontOf(layout.scale, clamp(layout.boardW * 0.032, 12, 18), 900);
    ctx.fillStyle = popup.color;
    ctx.shadowColor = 'rgba(0, 0, 0, 0.7)';
    ctx.shadowBlur = 6;
    ctx.fillText(popup.text, popup.x, popup.y - rise);
    ctx.restore();
  }
}

function drawIdleOverlay(
  ctx: CanvasRenderingContext2D,
  layout: PlinkoLayout,
  visual: VisualState,
): void {
  const panelW = Math.min(BOARD_WIDTH - 72, 610);
  const panelH = Math.min(BOARD_HEIGHT - 300, 540);
  const panelX = (BOARD_WIDTH - panelW) / 2;
  const panelY = (BOARD_HEIGHT - panelH) / 2 - 26;
  const cx = BOARD_WIDTH / 2;
  const ui = layout.boardW;

  ctx.fillStyle = 'rgba(4, 3, 12, 0.76)';
  ctx.fillRect(0, 0, BOARD_WIDTH, BOARD_HEIGHT);

  ctx.save();
  roundRectPath(ctx, panelX, panelY, panelW, panelH, 24);
  const panel = ctx.createLinearGradient(panelX, panelY, panelX, panelY + panelH);
  panel.addColorStop(0, 'rgba(24, 15, 42, 0.95)');
  panel.addColorStop(1, 'rgba(10, 7, 20, 0.95)');
  ctx.fillStyle = panel;
  ctx.fill();
  ctx.strokeStyle = 'rgba(251, 191, 36, 0.45)';
  ctx.lineWidth = 1.6;
  ctx.shadowColor = 'rgba(245, 158, 11, 0.35)';
  ctx.shadowBlur = 22;
  ctx.stroke();
  ctx.shadowBlur = 0;

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  ctx.font = fontOf(layout.scale, clamp(ui * 0.021, 8, 10.5), 800);
  ctx.fillStyle = 'rgba(251, 191, 36, 0.9)';
  ctx.fillText('C A R N I V A L   ·   P L I N K O', cx, panelY + panelH * 0.1);

  const titleSize = clamp(ui * 0.086, 22, 46);
  const titleGradient = ctx.createLinearGradient(cx - 150, 0, cx + 150, 0);
  titleGradient.addColorStop(0, '#fcd34d');
  titleGradient.addColorStop(0.5, '#fff7ed');
  titleGradient.addColorStop(1, '#f472b6');
  ctx.font = fontOf(layout.scale, titleSize, 900);
  ctx.fillStyle = titleGradient;
  ctx.shadowColor = 'rgba(251, 191, 36, 0.45)';
  ctx.shadowBlur = 20;
  ctx.fillText('落球挑战', cx, panelY + panelH * 0.23);
  ctx.shadowBlur = 0;

  ctx.font = fontOf(layout.scale, clamp(ui * 0.026, 10, 14), 700);
  ctx.fillStyle = 'rgba(203, 213, 225, 0.92)';
  ctx.fillText('十球一回合，落桶拿分', cx, panelY + panelH * 0.33);

  ctx.font = fontOf(layout.scale, clamp(ui * 0.024, 9.5, 13), 600);
  ctx.fillStyle = 'rgba(148, 163, 184, 0.95)';
  ctx.fillText('← → 移动瞄准 · 点击 / 空格放球', cx, panelY + panelH * 0.43);
  ctx.fillText('同桶连中 ×2 / ×3 · 边缘奖桶 500 分', cx, panelY + panelH * 0.49);

  const chips = ['10 球 / 回合', '7 个奖桶', '最高 500 分'];
  const chipW = (panelW - 52) / 3;
  const chipH = clamp(ui * 0.062, 20, 30);
  const chipY = panelY + panelH * 0.56;
  for (let index = 0; index < chips.length; index += 1) {
    const chipX = panelX + 18 + index * (chipW + 8);
    roundRectPath(ctx, chipX, chipY, chipW, chipH, chipH / 2);
    ctx.fillStyle = 'rgba(251, 191, 36, 0.09)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(251, 191, 36, 0.24)';
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.font = fontOf(layout.scale, clamp(ui * 0.019, 7.5, 9.5), 800);
    ctx.fillStyle = 'rgba(253, 230, 138, 0.9)';
    ctx.fillText(chips[index] ?? '', chipX + chipW / 2, chipY + chipH / 2 + 0.5);
  }

  const ctaW = Math.min(panelW * 0.7, 330);
  const ctaH = clamp(ui * 0.074, 26, 42);
  const ctaY = panelY + panelH * 0.73;
  const pulse = visual.reducedMotion ? 0.7 : 0.55 + 0.3 * Math.sin(visual.timeMs / 320);
  roundRectPath(ctx, cx - ctaW / 2, ctaY - ctaH / 2, ctaW, ctaH, ctaH / 2);
  const cta = ctx.createLinearGradient(cx - ctaW / 2, 0, cx + ctaW / 2, 0);
  cta.addColorStop(0, `rgba(245, 158, 11, ${0.24 + pulse * 0.14})`);
  cta.addColorStop(1, `rgba(244, 114, 182, ${0.24 + pulse * 0.14})`);
  ctx.fillStyle = cta;
  ctx.fill();
  ctx.strokeStyle = `rgba(253, 230, 138, ${0.5 + pulse * 0.4})`;
  ctx.lineWidth = 1.5;
  ctx.stroke();
  ctx.font = fontOf(layout.scale, clamp(ui * 0.028, 11, 15), 800);
  ctx.fillStyle = '#fff7ed';
  ctx.fillText('点击 / 空格开始', cx, ctaY);

  ctx.font = fontOf(layout.scale, clamp(ui * 0.022, 9, 11.5), 700);
  ctx.fillStyle = 'rgba(253, 230, 138, 0.88)';
  ctx.fillText(
    `最高回合 ${formatScore(visual.records.bestRound)} · 已玩 ${visual.records.rounds} 回合`,
    cx,
    panelY + panelH * 0.86,
  );
  ctx.restore();
}

function drawFinishedOverlay(
  ctx: CanvasRenderingContext2D,
  layout: PlinkoLayout,
  visual: VisualState,
): void {
  const summary = visual.summary;
  const panelW = Math.min(BOARD_WIDTH - 72, 600);
  const panelH = Math.min(BOARD_HEIGHT - 290, 560);
  const panelX = (BOARD_WIDTH - panelW) / 2;
  const panelY = (BOARD_HEIGHT - panelH) / 2 - 22;
  const cx = BOARD_WIDTH / 2;
  const ui = layout.boardW;

  ctx.fillStyle = 'rgba(4, 3, 12, 0.8)';
  ctx.fillRect(0, 0, BOARD_WIDTH, BOARD_HEIGHT);

  ctx.save();
  roundRectPath(ctx, panelX, panelY, panelW, panelH, 24);
  const panel = ctx.createLinearGradient(panelX, panelY, panelX, panelY + panelH);
  panel.addColorStop(0, 'rgba(26, 16, 44, 0.96)');
  panel.addColorStop(1, 'rgba(10, 7, 20, 0.96)');
  ctx.fillStyle = panel;
  ctx.fill();
  ctx.strokeStyle = visual.newBest ? 'rgba(253, 230, 138, 0.7)' : 'rgba(244, 114, 182, 0.45)';
  ctx.lineWidth = 1.6;
  ctx.shadowColor = visual.newBest ? 'rgba(250, 204, 21, 0.45)' : 'rgba(244, 114, 182, 0.35)';
  ctx.shadowBlur = 24;
  ctx.stroke();
  ctx.shadowBlur = 0;

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  ctx.font = fontOf(layout.scale, clamp(ui * 0.021, 8, 10.5), 800);
  ctx.fillStyle = visual.newBest ? '#fcd34d' : 'rgba(216, 180, 254, 0.85)';
  ctx.fillText(
    visual.newBest ? '★  N E W   B E S T  ★' : 'R O U N D   C O M P L E T E',
    cx,
    panelY + panelH * 0.09,
  );

  const titleSize = clamp(ui * 0.06, 19, 32);
  ctx.font = fontOf(layout.scale, titleSize, 900);
  ctx.fillStyle = '#f8fafc';
  ctx.fillText('回合结束', cx, panelY + panelH * 0.19);

  ctx.font = fontOf(layout.scale, clamp(ui * 0.021, 8.5, 10.5), 700);
  ctx.fillStyle = 'rgba(148, 163, 184, 0.95)';
  ctx.fillText('本回合总分', cx, panelY + panelH * 0.29);

  const scoreSize = clamp(ui * 0.1, 28, 54);
  const scoreGradient = ctx.createLinearGradient(cx - 120, 0, cx + 120, 0);
  scoreGradient.addColorStop(0, '#fcd34d');
  scoreGradient.addColorStop(0.55, '#fff7ed');
  scoreGradient.addColorStop(1, '#f9a8d4');
  ctx.font = fontOf(layout.scale, scoreSize, 900);
  ctx.fillStyle = scoreGradient;
  ctx.shadowColor = 'rgba(251, 191, 36, 0.4)';
  ctx.shadowBlur = 18;
  ctx.fillText(formatScore(summary?.score ?? 0), cx, panelY + panelH * 0.4);
  ctx.shadowBlur = 0;

  const stats = [
    `最佳单球 ${formatScore(summary?.bestBall ?? 0)}`,
    `高分区 ${summary?.highHits ?? 0} 球`,
    `最长同桶 ×${Math.min(3, Math.max(1, summary?.maxStreak ?? 1))}`,
  ];
  ctx.font = fontOf(layout.scale, clamp(ui * 0.023, 9, 12), 700);
  ctx.fillStyle = 'rgba(203, 213, 225, 0.94)';
  ctx.fillText(stats.join('   ·   '), cx, panelY + panelH * 0.52);

  ctx.font = fontOf(layout.scale, clamp(ui * 0.021, 8.5, 10.5), 600);
  ctx.fillStyle = 'rgba(148, 163, 184, 0.92)';
  ctx.fillText(
    `10 球 · 最佳奖桶 ${formatScore(summary?.bestBucket ?? 0)} 分 · 已玩 ${visual.records.rounds} 回合`,
    cx,
    panelY + panelH * 0.6,
  );

  ctx.font = fontOf(layout.scale, clamp(ui * 0.026, 10, 14), 800);
  ctx.fillStyle = visual.newBest ? '#fcd34d' : 'rgba(196, 181, 253, 0.95)';
  ctx.fillText(
    visual.newBest
      ? `新纪录！最高回合 ${formatScore(visual.records.bestRound)}`
      : `最高回合 ${formatScore(visual.records.bestRound)}`,
    cx,
    panelY + panelH * 0.7,
  );

  const ctaW = Math.min(panelW * 0.72, 340);
  const ctaH = clamp(ui * 0.072, 25, 40);
  const ctaY = panelY + panelH * 0.84;
  const pulse = visual.reducedMotion ? 0.7 : 0.55 + 0.3 * Math.sin(visual.timeMs / 300);
  roundRectPath(ctx, cx - ctaW / 2, ctaY - ctaH / 2, ctaW, ctaH, ctaH / 2);
  ctx.fillStyle = visual.newBest
    ? `rgba(250, 204, 21, ${0.2 + pulse * 0.14})`
    : `rgba(167, 139, 250, ${0.2 + pulse * 0.14})`;
  ctx.fill();
  ctx.strokeStyle = visual.newBest
    ? `rgba(253, 230, 138, ${0.5 + pulse * 0.4})`
    : `rgba(216, 180, 254, ${0.5 + pulse * 0.4})`;
  ctx.lineWidth = 1.5;
  ctx.stroke();
  ctx.font = fontOf(layout.scale, clamp(ui * 0.027, 10.5, 14), 800);
  ctx.fillStyle = '#f8fafc';
  ctx.fillText('点击 / 空格再来一局', cx, ctaY);

  ctx.font = fontOf(layout.scale, clamp(ui * 0.019, 8, 10), 600);
  ctx.fillStyle = 'rgba(148, 163, 184, 0.8)';
  ctx.fillText('R 或 ↻ 重开 · A 连续投放', cx, panelY + panelH * 0.93);
  ctx.restore();
}

export function drawScene(
  ctx: CanvasRenderingContext2D,
  layout: PlinkoLayout,
  engine: PlinkoEngine,
  visual: VisualState,
): void {
  ctx.setTransform(layout.dpr, 0, 0, layout.dpr, 0, 0);
  ctx.clearRect(0, 0, layout.w, layout.h);
  drawBackdrop(ctx, layout, visual);
  drawHud(ctx, layout, engine, visual);

  const { boardX, boardY, boardW, boardH, scale } = layout;

  ctx.save();
  ctx.translate(boardX, boardY);
  ctx.scale(scale, scale);
  roundRectPath(ctx, 0, 0, BOARD_WIDTH, BOARD_HEIGHT, 26);
  ctx.clip();
  drawBoardInterior(ctx, layout, visual);
  drawStringLights(ctx, visual);
  drawAim(ctx, layout, engine, visual);
  drawBuckets(ctx, layout, visual);
  drawPegs(ctx, layout, engine, visual);
  drawBalls(ctx, engine, visual);
  drawParticles(ctx, visual);
  drawPopups(ctx, layout, visual);

  if (engine.status === 'idle') drawIdleOverlay(ctx, layout, visual);
  else if (engine.status === 'finished') drawFinishedOverlay(ctx, layout, visual);
  ctx.restore();

  // Outer frame in screen space.
  ctx.save();
  roundRectPath(ctx, boardX, boardY, boardW, boardH, boardW * 0.035);
  ctx.strokeStyle = 'rgba(251, 191, 36, 0.5)';
  ctx.lineWidth = 1.5;
  ctx.shadowColor = 'rgba(245, 158, 11, 0.5)';
  ctx.shadowBlur = 18;
  ctx.stroke();
  ctx.shadowBlur = 0;
  roundRectPath(ctx, boardX + 3, boardY + 3, boardW - 6, boardH - 6, boardW * 0.03);
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.07)';
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.restore();
}
