/**
 * 迷雾迷宫（maze-escape）—— Canvas 2D 渲染层。
 *
 * 原创视觉：深林雾谷色调、提灯照明、已探索区域的黯淡记忆、星星与出口传送门的
 * 呼吸光效，以及开始 / 过关 / 暂停遮罩。渲染器只读取引擎状态，不改动规则。
 */

import type { Direction, LevelRecord, MazeEngine, Point, Rect } from './engine';

const UI_FONT =
  "system-ui, 'Segoe UI', 'PingFang SC', 'Hiragino Sans GB', 'Microsoft YaHei', 'Noto Sans SC', sans-serif";
const MONO_FONT =
  "'SFMono-Regular', 'Cascadia Mono', Consolas, 'PingFang SC', 'Microsoft YaHei', monospace";

export interface MazeLayout {
  width: number;
  height: number;
  dpr: number;
  columns: number;
  rows: number;
  cellSize: number;
  boardX: number;
  boardY: number;
  boardWidth: number;
  boardHeight: number;
  hudHeight: number;
  padding: number;
  compact: boolean;
}

export interface TrailPoint extends Point {
  life: number;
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

export type OverlayKind = 'none' | 'idle' | 'paused' | 'complete';

export interface MazeVisual {
  overlay: OverlayKind;
  timeMs: number;
  reducedMotion: boolean;
  trail: readonly TrailPoint[];
  particles: readonly Particle[];
  facing: Direction;
  bannerText: string;
  bannerTimer: number;
  shakeX: number;
  shakeY: number;
}

export interface DrawResult {
  /** Button hit area in CSS pixels (start / next level). */
  primaryAction: Rect | null;
}

export function computeLayout(
  width: number,
  height: number,
  dpr: number,
  columns: number,
  rows: number,
): MazeLayout {
  const compact = width < 560;
  const padding = compact ? 10 : 16;
  const hudHeight = compact ? 74 : 58;
  const bottomPad = compact ? 8 : 14;
  const availableWidth = Math.max(1, width - padding * 2);
  const availableHeight = Math.max(1, height - hudHeight - bottomPad);
  const cellSize = Math.max(3, Math.min(availableWidth / columns, availableHeight / rows));
  const boardWidth = cellSize * columns;
  const boardHeight = cellSize * rows;
  return {
    width,
    height,
    dpr,
    columns,
    rows,
    cellSize,
    boardX: (width - boardWidth) / 2,
    boardY: hudHeight + (availableHeight - boardHeight) / 2,
    boardWidth,
    boardHeight,
    hudHeight,
    padding,
    compact,
  };
}

export function formatClock(ms: number): string {
  const totalSeconds = Math.max(0, Math.floor(ms / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}

export function formatPrecise(ms: number): string {
  const safe = Math.max(0, ms) / 1000;
  const minutes = Math.floor(safe / 60);
  const seconds = safe - minutes * 60;
  const text = seconds.toFixed(1);
  return `${minutes}:${text.padStart(4, '0')}`;
}

function roundRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
  radius: number,
): void {
  const r = Math.min(radius, width / 2, height / 2);
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + width - r, y);
  ctx.quadraticCurveTo(x + width, y, x + width, y + r);
  ctx.lineTo(x + width, y + height - r);
  ctx.quadraticCurveTo(x + width, y + height, x + width - r, y + height);
  ctx.lineTo(x + r, y + height);
  ctx.quadraticCurveTo(x, y + height, x, y + height - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

function cellIndex(layout: MazeLayout, x: number, y: number): number {
  return y * layout.columns + x;
}

function pixelCenter(layout: MazeLayout, point: Point): Point {
  return {
    x: layout.boardX + (point.x + 0.5) * layout.cellSize,
    y: layout.boardY + (point.y + 0.5) * layout.cellSize,
  };
}

function hashNoise(x: number, y: number): number {
  let value = Math.imul(x + 17, 73856093) ^ Math.imul(y + 31, 19349663);
  value = Math.imul(value ^ (value >>> 13), 1274126177);
  return ((value ^ (value >>> 16)) >>> 0) / 4294967296;
}

function drawStarShape(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  radius: number,
  rotation: number,
): void {
  ctx.beginPath();
  for (let index = 0; index < 10; index += 1) {
    const angle = rotation + (Math.PI / 5) * index - Math.PI / 2;
    const length = index % 2 === 0 ? radius : radius * 0.44;
    const x = cx + Math.cos(angle) * length;
    const y = cy + Math.sin(angle) * length;
    if (index === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.closePath();
}

export function drawScene(
  ctx: CanvasRenderingContext2D,
  layout: MazeLayout,
  engine: MazeEngine,
  visual: MazeVisual,
): DrawResult {
  const { width, height, dpr } = layout;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, width, height);

  drawBackdrop(ctx, layout, visual);
  drawHud(ctx, layout, engine);
  drawBoard(ctx, layout, engine, visual);
  drawFooterHint(ctx, layout, engine, visual);
  const primaryAction = drawOverlay(ctx, layout, engine, visual);
  return { primaryAction };
}

function drawBackdrop(ctx: CanvasRenderingContext2D, layout: MazeLayout, visual: MazeVisual): void {
  const gradient = ctx.createLinearGradient(0, 0, layout.width, layout.height);
  gradient.addColorStop(0, '#05100f');
  gradient.addColorStop(0.52, '#071613');
  gradient.addColorStop(1, '#040b0c');
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, layout.width, layout.height);

  const glow = ctx.createRadialGradient(
    layout.width * 0.18,
    layout.height * 0.08,
    0,
    layout.width * 0.18,
    layout.height * 0.08,
    Math.max(layout.width, layout.height) * 0.75,
  );
  glow.addColorStop(0, 'rgba(45, 212, 191, 0.10)');
  glow.addColorStop(0.55, 'rgba(16, 92, 78, 0.05)');
  glow.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, layout.width, layout.height);

  // Sparse floating spores; drift only when motion is allowed.
  ctx.fillStyle = 'rgba(190, 242, 220, 0.28)';
  for (let index = 0; index < 18; index += 1) {
    const baseX = hashNoise(index, 3) * layout.width;
    const baseY = hashNoise(index, 9) * layout.height;
    const drift = visual.reducedMotion ? 0 : Math.sin(visual.timeMs / 2600 + index) * 8;
    const x = (baseX + drift + layout.width) % layout.width;
    const radius = 0.8 + hashNoise(index, 21) * 1.4;
    ctx.globalAlpha = 0.12 + hashNoise(index, 5) * 0.2;
    ctx.beginPath();
    ctx.arc(x, baseY, radius, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;

  // Mist band near the bottom.
  const mist = ctx.createLinearGradient(0, layout.height * 0.72, 0, layout.height);
  mist.addColorStop(0, 'rgba(13, 60, 52, 0)');
  mist.addColorStop(1, 'rgba(14, 70, 60, 0.22)');
  ctx.fillStyle = mist;
  ctx.fillRect(0, layout.height * 0.7, layout.width, layout.height * 0.3);
}

interface ChipStyle {
  background?: string;
  border?: string;
  color?: string;
  height?: number;
  fontSize?: number;
}

function drawChip(
  ctx: CanvasRenderingContext2D,
  right: number,
  centerY: number,
  text: string,
  style: ChipStyle = {},
): number {
  const fontSize = style.fontSize ?? 11.5;
  const height = style.height ?? 24;
  ctx.font = `600 ${fontSize}px ${UI_FONT}`;
  const textWidth = ctx.measureText(text).width;
  const paddingX = 9;
  const width = textWidth + paddingX * 2;
  const x = right - width;
  const y = centerY - height / 2;
  roundRectPath(ctx, x, y, width, height, height * 0.42);
  ctx.fillStyle = style.background ?? 'rgba(7, 24, 21, 0.74)';
  ctx.fill();
  ctx.strokeStyle = style.border ?? 'rgba(94, 234, 212, 0.18)';
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.fillStyle = style.color ?? '#d6f5ea';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, x + width / 2, centerY + 0.5);
  return width;
}

function drawHud(ctx: CanvasRenderingContext2D, layout: MazeLayout, engine: MazeEngine): void {
  const { padding, hudHeight, compact } = layout;

  // Lantern mark.
  const markX = padding + 10;
  const markY = compact ? padding + 12 : hudHeight / 2;
  const markGlow = ctx.createRadialGradient(markX, markY, 0, markX, markY, 14);
  markGlow.addColorStop(0, 'rgba(253, 230, 138, 0.55)');
  markGlow.addColorStop(1, 'rgba(253, 230, 138, 0)');
  ctx.fillStyle = markGlow;
  ctx.beginPath();
  ctx.arc(markX, markY, 14, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#fcd34d';
  ctx.beginPath();
  ctx.arc(markX, markY, 3.4, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = 'rgba(252, 211, 77, 0.55)';
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  ctx.arc(markX, markY, 6.2, 0, Math.PI * 2);
  ctx.stroke();

  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.font = `800 ${compact ? 16 : 17}px ${UI_FONT}`;
  ctx.fillStyle = '#f2fbf6';
  ctx.fillText('迷雾迷宫', markX + 14, compact ? markY + 5 : markY + 6);

  const starsText = `★ ${engine.collectedStars}/${engine.totalStars}`;
  const chips: { text: string; color?: string; border?: string }[] = [
    { text: `第 ${engine.level} 层` },
    { text: `时间 ${formatClock(engine.elapsedMs)}` },
    { text: `步数 ${engine.steps}` },
    {
      text: starsText,
      color: '#fde68a',
      border: 'rgba(251, 191, 36, 0.30)',
    },
  ];

  if (compact) {
    let right = layout.width - padding;
    const centerY = hudHeight - 16;
    for (let index = chips.length - 1; index >= 0; index -= 1) {
      const chip = chips[index];
      const width = drawChip(ctx, right, centerY, chip.text, {
        height: 22,
        fontSize: 10.5,
        color: chip.color,
        border: chip.border,
      });
      right -= width + 5;
    }
  } else {
    let right = layout.width - padding;
    const centerY = markY;
    for (let index = chips.length - 1; index >= 0; index -= 1) {
      const chip = chips[index];
      const width = drawChip(ctx, right, centerY, chip.text, {
        height: 24,
        fontSize: 11.5,
        color: chip.color,
        border: chip.border,
      });
      right -= width + 6;
    }
  }
}

function drawBoard(
  ctx: CanvasRenderingContext2D,
  layout: MazeLayout,
  engine: MazeEngine,
  visual: MazeVisual,
): void {
  const { boardX, boardY, boardWidth, boardHeight, cellSize } = layout;
  const maze = engine.maze;
  const { columns, rows } = maze;

  ctx.save();
  ctx.translate(visual.shakeX, visual.shakeY);
  roundRectPath(ctx, boardX, boardY, boardWidth, boardHeight, 14);
  ctx.save();
  ctx.clip();

  ctx.fillStyle = '#040b0a';
  ctx.fillRect(boardX, boardY, boardWidth, boardHeight);

  // Explored tiles: visible ones at full brightness, remembered ones dim.
  for (let y = 0; y < rows; y += 1) {
    for (let x = 0; x < columns; x += 1) {
      const index = cellIndex(layout, x, y);
      if (engine.explored[index] !== 1) continue;
      const lit = engine.visible[index] === 1;
      const px = boardX + x * cellSize;
      const py = boardY + y * cellSize;
      ctx.globalAlpha = lit ? 1 : 0.42;
      if (maze.cells[index] === 0) {
        ctx.fillStyle = '#244b3e';
        ctx.fillRect(px, py, cellSize + 0.5, cellSize + 0.5);
        if (lit && cellSize > 7) {
          ctx.fillStyle = 'rgba(125, 211, 190, 0.18)';
          ctx.fillRect(px, py, cellSize + 0.5, Math.max(1, cellSize * 0.14));
        }
      } else {
        ctx.fillStyle = '#0e241d';
        ctx.fillRect(px, py, cellSize + 0.5, cellSize + 0.5);
        if (lit && cellSize > 7 && hashNoise(x, y) > 0.68) {
          ctx.fillStyle = 'rgba(167, 243, 208, 0.10)';
          const dotSize = Math.max(1, cellSize * 0.1);
          ctx.beginPath();
          ctx.arc(
            px + cellSize * (0.3 + hashNoise(x, y + 7) * 0.4),
            py + cellSize * (0.3 + hashNoise(x + 3, y) * 0.4),
            dotSize,
            0,
            Math.PI * 2,
          );
          ctx.fill();
        }
      }
    }
  }
  ctx.globalAlpha = 1;

  const entrancePixel = pixelCenter(layout, engine.entrance);
  const exitPixel = pixelCenter(layout, engine.exit);
  const exitIndex = cellIndex(layout, engine.exit.x, engine.exit.y);
  const entranceIndex = cellIndex(layout, engine.entrance.x, engine.entrance.y);
  const time = visual.reducedMotion ? 0 : visual.timeMs;

  // Entrance sigil.
  if (engine.explored[entranceIndex] === 1) {
    ctx.globalAlpha = 0.42;
    ctx.strokeStyle = '#6ee7b7';
    ctx.lineWidth = 1.4;
    const size = cellSize * 0.24;
    ctx.beginPath();
    ctx.moveTo(entrancePixel.x, entrancePixel.y - size);
    ctx.lineTo(entrancePixel.x + size, entrancePixel.y);
    ctx.lineTo(entrancePixel.x, entrancePixel.y + size);
    ctx.lineTo(entrancePixel.x - size, entrancePixel.y);
    ctx.closePath();
    ctx.stroke();
    ctx.globalAlpha = 1;
  }

  // Exit portal.
  if (engine.explored[exitIndex] === 1) {
    const lit = engine.visible[exitIndex] === 1;
    const pulse = 0.5 + 0.5 * Math.sin(time / 340);
    const radius = cellSize * (0.3 + 0.05 * pulse);
    ctx.globalAlpha = lit ? 1 : 0.4;
    const halo = ctx.createRadialGradient(
      exitPixel.x,
      exitPixel.y,
      0,
      exitPixel.x,
      exitPixel.y,
      cellSize * 1.5,
    );
    halo.addColorStop(0, `rgba(45, 212, 191, ${0.26 + 0.12 * pulse})`);
    halo.addColorStop(1, 'rgba(45, 212, 191, 0)');
    ctx.fillStyle = halo;
    ctx.beginPath();
    ctx.arc(exitPixel.x, exitPixel.y, cellSize * 1.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#5eead4';
    ctx.lineWidth = Math.max(1.2, cellSize * 0.08);
    ctx.beginPath();
    ctx.arc(exitPixel.x, exitPixel.y, radius, 0, Math.PI * 2);
    ctx.stroke();
    ctx.strokeStyle = 'rgba(153, 246, 228, 0.65)';
    ctx.lineWidth = Math.max(1, cellSize * 0.05);
    ctx.beginPath();
    ctx.arc(exitPixel.x, exitPixel.y, radius * 1.55, time / 900, time / 900 + Math.PI * 1.25);
    ctx.stroke();
    ctx.fillStyle = '#0b3b35';
    ctx.beginPath();
    ctx.arc(exitPixel.x, exitPixel.y, radius * 0.58, 0, Math.PI * 2);
    ctx.fill();
    ctx.globalAlpha = 1;
  }

  // Stars: bright when lit, a faint memory once explored.
  for (let index = 0; index < engine.stars.length; index += 1) {
    if (engine.collected[index]) continue;
    const star = engine.stars[index];
    const starIndex = cellIndex(layout, star.x, star.y);
    if (engine.explored[starIndex] !== 1) continue;
    const lit = engine.visible[starIndex] === 1;
    const center = pixelCenter(layout, star);
    const pulse = 0.5 + 0.5 * Math.sin(time / 320 + index);
    const radius = cellSize * (lit ? 0.24 + 0.03 * pulse : 0.14);
    ctx.globalAlpha = lit ? 1 : 0.28;
    if (lit) {
      const glow = ctx.createRadialGradient(
        center.x,
        center.y,
        0,
        center.x,
        center.y,
        cellSize * 1.05,
      );
      glow.addColorStop(0, 'rgba(251, 191, 36, 0.30)');
      glow.addColorStop(1, 'rgba(251, 191, 36, 0)');
      ctx.fillStyle = glow;
      ctx.beginPath();
      ctx.arc(center.x, center.y, cellSize * 1.05, 0, Math.PI * 2);
      ctx.fill();
    }
    drawStarShape(ctx, center.x, center.y, radius, time / 2400 + index);
    ctx.fillStyle = lit ? '#fcd34d' : '#8a6a2b';
    ctx.fill();
    if (lit) {
      ctx.strokeStyle = 'rgba(254, 243, 199, 0.75)';
      ctx.lineWidth = Math.max(0.8, cellSize * 0.04);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
  }

  // Trail behind the lantern.
  if (visual.trail.length > 1) {
    ctx.lineCap = 'round';
    for (let index = 1; index < visual.trail.length; index += 1) {
      const previous = pixelCenter(layout, visual.trail[index - 1]);
      const current = pixelCenter(layout, visual.trail[index]);
      ctx.globalAlpha = Math.max(0, visual.trail[index].life) * 0.24;
      ctx.strokeStyle = '#fbbf24';
      ctx.lineWidth = cellSize * 0.09;
      ctx.beginPath();
      ctx.moveTo(previous.x, previous.y);
      ctx.lineTo(current.x, current.y);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
  }

  // Lantern halo over the visible pocket.
  const playerPixel = pixelCenter(layout, engine.player);
  const haloRadius = (maze.visionRadius + 0.9) * cellSize;
  const halo = ctx.createRadialGradient(
    playerPixel.x,
    playerPixel.y,
    cellSize * 0.2,
    playerPixel.x,
    playerPixel.y,
    haloRadius,
  );
  halo.addColorStop(0, 'rgba(253, 230, 138, 0.13)');
  halo.addColorStop(0.55, 'rgba(253, 230, 138, 0.05)');
  halo.addColorStop(1, 'rgba(253, 230, 138, 0)');
  ctx.fillStyle = halo;
  ctx.beginPath();
  ctx.arc(playerPixel.x, playerPixel.y, haloRadius, 0, Math.PI * 2);
  ctx.fill();

  // Player lantern bearer.
  const playerGlow = ctx.createRadialGradient(
    playerPixel.x,
    playerPixel.y,
    0,
    playerPixel.x,
    playerPixel.y,
    cellSize * 1.1,
  );
  playerGlow.addColorStop(0, 'rgba(254, 243, 199, 0.55)');
  playerGlow.addColorStop(1, 'rgba(254, 243, 199, 0)');
  ctx.fillStyle = playerGlow;
  ctx.beginPath();
  ctx.arc(playerPixel.x, playerPixel.y, cellSize * 1.1, 0, Math.PI * 2);
  ctx.fill();

  const bodyRadius = Math.max(2.4, cellSize * 0.27);
  const body = ctx.createRadialGradient(
    playerPixel.x - bodyRadius * 0.3,
    playerPixel.y - bodyRadius * 0.4,
    0,
    playerPixel.x,
    playerPixel.y,
    bodyRadius,
  );
  body.addColorStop(0, '#fffbeb');
  body.addColorStop(0.55, '#fcd34d');
  body.addColorStop(1, '#d97706');
  ctx.fillStyle = body;
  ctx.beginPath();
  ctx.arc(playerPixel.x, playerPixel.y, bodyRadius, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = 'rgba(255, 247, 237, 0.8)';
  ctx.lineWidth = Math.max(0.8, cellSize * 0.04);
  ctx.stroke();

  const facingAngle =
    visual.facing === 'up'
      ? -Math.PI / 2
      : visual.facing === 'down'
        ? Math.PI / 2
        : visual.facing === 'left'
          ? Math.PI
          : 0;
  ctx.fillStyle = 'rgba(69, 26, 3, 0.85)';
  ctx.beginPath();
  ctx.arc(
    playerPixel.x + Math.cos(facingAngle) * bodyRadius * 0.42,
    playerPixel.y + Math.sin(facingAngle) * bodyRadius * 0.42,
    Math.max(1, bodyRadius * 0.22),
    0,
    Math.PI * 2,
  );
  ctx.fill();

  // Particles.
  for (const particle of visual.particles) {
    const x = boardX + (particle.x + 0.5) * cellSize;
    const y = boardY + (particle.y + 0.5) * cellSize;
    ctx.globalAlpha = Math.max(0, particle.life / particle.maxLife) * 0.9;
    ctx.fillStyle = particle.color;
    ctx.beginPath();
    ctx.arc(x, y, Math.max(0.8, particle.size * cellSize), 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;

  // Inner vignette.
  const vignette = ctx.createRadialGradient(
    boardX + boardWidth / 2,
    boardY + boardHeight / 2,
    Math.min(boardWidth, boardHeight) * 0.32,
    boardX + boardWidth / 2,
    boardY + boardHeight / 2,
    Math.max(boardWidth, boardHeight) * 0.72,
  );
  vignette.addColorStop(0, 'rgba(2, 8, 7, 0)');
  vignette.addColorStop(1, 'rgba(2, 8, 7, 0.5)');
  ctx.fillStyle = vignette;
  ctx.fillRect(boardX, boardY, boardWidth, boardHeight);

  ctx.restore();

  // Frame.
  roundRectPath(ctx, boardX, boardY, boardWidth, boardHeight, 14);
  ctx.strokeStyle = 'rgba(94, 234, 212, 0.18)';
  ctx.lineWidth = 1.2;
  ctx.stroke();

  // Corner brackets.
  const bracket = Math.min(18, boardWidth * 0.08);
  ctx.strokeStyle = 'rgba(251, 191, 36, 0.35)';
  ctx.lineWidth = 1.6;
  const corners: { x: number; y: number; dx: number; dy: number }[] = [
    { x: boardX, y: boardY, dx: 1, dy: 1 },
    { x: boardX + boardWidth, y: boardY, dx: -1, dy: 1 },
    { x: boardX, y: boardY + boardHeight, dx: 1, dy: -1 },
    { x: boardX + boardWidth, y: boardY + boardHeight, dx: -1, dy: -1 },
  ];
  for (const corner of corners) {
    ctx.beginPath();
    ctx.moveTo(corner.x + corner.dx * bracket, corner.y);
    ctx.lineTo(corner.x, corner.y);
    ctx.lineTo(corner.x, corner.y + corner.dy * bracket);
    ctx.stroke();
  }

  // Banner (level intro).
  if (visual.bannerText && visual.bannerTimer > 0) {
    const alpha = Math.min(1, visual.bannerTimer / 260);
    ctx.globalAlpha = alpha;
    ctx.font = `700 12px ${UI_FONT}`;
    const textWidth = ctx.measureText(visual.bannerText).width;
    const width = textWidth + 28;
    const x = boardX + (boardWidth - width) / 2;
    const y = boardY + 10;
    roundRectPath(ctx, x, y, width, 28, 14);
    ctx.fillStyle = 'rgba(5, 20, 17, 0.86)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(94, 234, 212, 0.28)';
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.fillStyle = '#d1fae5';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(visual.bannerText, x + width / 2, y + 14.5);
    ctx.globalAlpha = 1;
  }

  ctx.restore();
}

function drawButton(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
  label: string,
): Rect {
  const gradient = ctx.createLinearGradient(x, y, x, y + height);
  gradient.addColorStop(0, '#fcd34d');
  gradient.addColorStop(1, '#f59e0b');
  roundRectPath(ctx, x, y, width, height, 12);
  ctx.fillStyle = gradient;
  ctx.fill();
  ctx.strokeStyle = 'rgba(255, 251, 235, 0.45)';
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.fillStyle = '#451a03';
  ctx.font = `800 14px ${UI_FONT}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(label, x + width / 2, y + height / 2 + 0.5);
  return { x, y, width, height };
}

function drawFooterHint(
  ctx: CanvasRenderingContext2D,
  layout: MazeLayout,
  engine: MazeEngine,
  visual: MazeVisual,
): void {
  if (visual.overlay !== 'none') return;
  const top = layout.boardY + layout.boardHeight;
  if (top + 54 > layout.height) return;
  const centerX = layout.width / 2;
  const best = engine.bestForCurrentLevel;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `600 11px ${UI_FONT}`;
  ctx.fillStyle = 'rgba(253, 230, 138, 0.72)';
  ctx.fillText(
    best ? `本层最佳 ${formatPrecise(best.timeMs)} · ${best.steps} 步` : '本层还没有留下记录',
    centerX,
    top + 22,
  );
  ctx.font = `500 10.5px ${UI_FONT}`;
  ctx.fillStyle = 'rgba(143, 184, 171, 0.62)';
  ctx.fillText('滑动屏幕 · 虚拟方向键 · 方向键 / WASD', centerX, top + 42);
}

function drawOverlay(
  ctx: CanvasRenderingContext2D,
  layout: MazeLayout,
  engine: MazeEngine,
  visual: MazeVisual,
): Rect | null {
  if (visual.overlay === 'none') return null;

  const { boardX, boardY, boardWidth, boardHeight } = layout;
  ctx.save();
  roundRectPath(ctx, boardX, boardY, boardWidth, boardHeight, 14);
  ctx.clip();
  ctx.fillStyle = 'rgba(3, 10, 9, 0.72)';
  ctx.fillRect(boardX, boardY, boardWidth, boardHeight);
  // The scrim is the only clipped part: always restore so panel text and the
  // next frame's HUD are never trapped inside a stale clip region.
  ctx.restore();

  const panelWidth = Math.min(layout.compact ? 296 : 348, boardWidth - 24);
  const compact = layout.compact;
  const panelHeight =
    visual.overlay === 'idle' ? (compact ? 248 : 258) : visual.overlay === 'paused' ? 150 : 262;
  const panelX = boardX + (boardWidth - panelWidth) / 2;
  const panelY = boardY + (boardHeight - panelHeight) / 2;

  roundRectPath(ctx, panelX, panelY, panelWidth, panelHeight, 18);
  const panelFill = ctx.createLinearGradient(panelX, panelY, panelX, panelY + panelHeight);
  panelFill.addColorStop(0, 'rgba(8, 28, 24, 0.97)');
  panelFill.addColorStop(1, 'rgba(5, 18, 17, 0.97)');
  ctx.fillStyle = panelFill;
  ctx.fill();
  ctx.strokeStyle = 'rgba(94, 234, 212, 0.26)';
  ctx.lineWidth = 1.2;
  ctx.stroke();

  const centerX = panelX + panelWidth / 2;
  let cursorY = panelY + 28;

  if (visual.overlay === 'idle') {
    // Lantern emblem.
    const emblemY = cursorY + 10;
    const glow = ctx.createRadialGradient(centerX, emblemY, 0, centerX, emblemY, 26);
    glow.addColorStop(0, 'rgba(253, 230, 138, 0.5)');
    glow.addColorStop(1, 'rgba(253, 230, 138, 0)');
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.arc(centerX, emblemY, 26, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#fcd34d';
    ctx.beginPath();
    ctx.arc(centerX, emblemY, 4.2, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = 'rgba(252, 211, 77, 0.6)';
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.arc(centerX, emblemY, 9, 0, Math.PI * 2);
    ctx.stroke();

    cursorY = emblemY + 28;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'alphabetic';
    ctx.font = `800 ${compact ? 21 : 23}px ${UI_FONT}`;
    ctx.fillStyle = '#f2fbf6';
    ctx.fillText('迷雾迷宫', centerX, cursorY);
    cursorY += 20;
    ctx.font = `500 11.5px ${UI_FONT}`;
    ctx.fillStyle = 'rgba(167, 243, 208, 0.75)';
    ctx.fillText('提灯穿过雾中回廊，找到发光的出口', centerX, cursorY);
    cursorY += 18;
    ctx.fillStyle = 'rgba(214, 245, 234, 0.62)';
    ctx.font = `500 11px ${UI_FONT}`;
    ctx.fillText('方向键 / WASD 移动 · 手机可直接滑动', centerX, cursorY);
    cursorY += 20;

    const best = engine.bestForCurrentLevel;
    if (best) {
      ctx.fillStyle = 'rgba(253, 230, 138, 0.9)';
      ctx.font = `600 11.5px ${UI_FONT}`;
      ctx.fillText(
        `第 ${engine.level} 层最佳 ${formatPrecise(best.timeMs)} · ${best.steps} 步`,
        centerX,
        cursorY,
      );
    } else {
      ctx.fillStyle = 'rgba(148, 163, 184, 0.75)';
      ctx.font = `500 11px ${UI_FONT}`;
      ctx.fillText(`从第 ${engine.level} 层出发`, centerX, cursorY);
    }

    const buttonWidth = Math.min(210, panelWidth - 56);
    const buttonHeight = 42;
    const buttonX = centerX - buttonWidth / 2;
    const buttonY = panelY + panelHeight - buttonHeight - 22;
    return drawButton(ctx, buttonX, buttonY, buttonWidth, buttonHeight, '开始探索');
  }

  if (visual.overlay === 'paused') {
    ctx.textAlign = 'center';
    ctx.textBaseline = 'alphabetic';
    ctx.font = `800 ${compact ? 20 : 22}px ${UI_FONT}`;
    ctx.fillStyle = '#f2fbf6';
    ctx.fillText('已暂停', centerX, panelY + 58);
    ctx.font = `500 12px ${UI_FONT}`;
    ctx.fillStyle = 'rgba(167, 243, 208, 0.75)';
    ctx.fillText('计时与迷雾都已冻结', centerX, panelY + 84);
    ctx.fillStyle = 'rgba(214, 245, 234, 0.6)';
    ctx.fillText('从工具栏点击继续', centerX, panelY + 106);
    return null;
  }

  const result = engine.lastResult;
  if (!result) return null;

  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';
  ctx.font = `800 ${compact ? 20 : 22}px ${UI_FONT}`;
  ctx.fillStyle = '#f2fbf6';
  ctx.fillText(`第 ${result.level} 层 · 已贯通`, centerX, cursorY + 4);
  cursorY += 26;

  ctx.font = `600 12px ${MONO_FONT}`;
  ctx.fillStyle = result.isBest ? '#fde68a' : '#a7f3d0';
  ctx.fillText(
    `${result.isBest ? '新纪录！ ' : ''}用时 ${formatPrecise(result.timeMs)}`,
    centerX,
    cursorY,
  );
  cursorY += 22;
  ctx.font = `500 12px ${UI_FONT}`;
  ctx.fillStyle = 'rgba(214, 245, 234, 0.82)';
  ctx.fillText(
    `步数 ${result.steps} · 星星 ${result.stars}/${result.totalStars}`,
    centerX,
    cursorY,
  );
  cursorY += 20;
  ctx.fillStyle = 'rgba(148, 163, 184, 0.78)';
  ctx.fillText(
    `本层最佳 ${formatPrecise(result.bestTimeMs)} · ${result.bestSteps} 步`,
    centerX,
    cursorY,
  );
  cursorY += 18;
  ctx.fillStyle = 'rgba(148, 163, 184, 0.6)';
  ctx.font = `500 10.5px ${UI_FONT}`;
  ctx.fillText('按 Enter 或点击按钮继续深入', centerX, cursorY);

  const buttonWidth = Math.min(210, panelWidth - 56);
  const buttonHeight = 42;
  const buttonX = centerX - buttonWidth / 2;
  const buttonY = panelY + panelHeight - buttonHeight - 22;
  return drawButton(ctx, buttonX, buttonY, buttonWidth, buttonHeight, '进入下一层');
}

export function levelRecordLabel(record: LevelRecord | null): string {
  if (!record) return '—';
  return `${formatPrecise(record.timeMs)} · ${record.steps} 步`;
}
