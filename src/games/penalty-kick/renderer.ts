/**
 * Canvas renderer for Penalty Kick (点球大战).
 *
 * An original night-stadium presentation: floodlit stands with a crowd, a striped
 * pitch drawn in perspective, a framed goal with a sagging net, a diving keeper and
 * a shooter seen from behind. Everything is Canvas 2D plus system fonts — no images,
 * assets or remote resources. The renderer is a pure view over the layout and the
 * visual state supplied by the game layer.
 */

import {
  POWER_LEVELS,
  REGULATION_ROUNDS,
  type Difficulty,
  type DifficultyConfig,
  type GoalCell,
  type KickOutcome,
  type Phase,
  type ShotView,
  type Stage,
} from './engine';
import type { PenaltyKickStats } from './stats';

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface Vec2 {
  x: number;
  y: number;
}

export interface PenaltyLayout {
  w: number;
  h: number;
  dpr: number;
  unit: number;
  portrait: boolean;
  compact: boolean;
  /** Inside of the goal (the net area). */
  goal: Rect;
  goalFrame: Rect;
  postWidth: number;
  ballSpot: Vec2;
  shooterSpot: Vec2;
  keeperHome: Vec2;
  ballRadius: number;
  hud: Rect;
  pipsY: number;
  controlBar: Rect;
  powerRects: Rect[];
  panel: Rect;
  /** True when the stage is too short for the full-height start/finish panels. */
  compactPanel: boolean;
  difficultyRects: Rect[];
  startRect: Rect;
  againRect: Rect;
  changeDifficultyRect: Rect;
  cells: Rect[];
}

export interface BannerVisual {
  text: string;
  tone: 'good' | 'bad' | 'info' | 'gold';
  life: number;
  maxLife: number;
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
  gravity: number;
}

export interface FinishedView {
  summary: {
    result: 'win' | 'lose';
    playerScore: number;
    aiScore: number;
    shots: number;
    faced: number;
    saves: number;
    suddenDeath: boolean;
    rounds: number;
  };
  newStreakRecord: boolean;
  stats: PenaltyKickStats;
}

export interface PenaltyVisualState {
  phase: Phase;
  stage: Stage;
  roundLabel: string;
  suddenDeath: boolean;
  playerScore: number;
  aiScore: number;
  playerKicks: readonly KickOutcome[];
  aiKicks: readonly KickOutcome[];
  difficulty: DifficultyConfig;
  selectedDifficulty: Difficulty;
  powerIndex: number;
  cursor: GoalCell | null;
  hover: GoalCell | null;
  shot: ShotView | null;
  shotProgress: number;
  banner: BannerVisual | null;
  timeMs: number;
  paused: boolean;
  reducedMotion: boolean;
  particles: readonly Particle[];
  flash: number;
  shake: number;
  netKick: number;
  stats: PenaltyKickStats;
  finished: FinishedView | null;
}

const FONT_FAMILY =
  'system-ui, "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif';

const C = {
  ink: '#040a12',
  sky0: '#04101d',
  sky1: '#071a2c',
  sky2: '#0a2439',
  stand0: '#081523',
  stand1: '#0b1f31',
  stand2: '#0e2639',
  crowdA: '#1c3448',
  crowdB: '#244157',
  crowdC: '#31566f',
  crowdD: '#3c657e',
  crowdWarm: '#7e8a7a',
  turf0: '#0b2e22',
  turf1: '#0f4030',
  turf2: '#12603f',
  turfEdge: '#0a2a1f',
  line: 'rgba(226, 246, 255, 0.42)',
  lineBright: 'rgba(238, 250, 255, 0.7)',
  white: '#eef6ff',
  ivory: '#f4faff',
  muted: '#93a9bf',
  dim: 'rgba(147, 169, 191, 0.5)',
  mint: '#5eead4',
  mintDeep: '#14b8a6',
  gold: '#fbbf24',
  amber: '#f59e0b',
  coral: '#fb7185',
  crimson: '#f43f5e',
  green: '#4ade80',
  blue: '#7dd3fc',
  panel: 'rgba(4, 12, 22, 0.8)',
  panelDeep: 'rgba(3, 9, 17, 0.92)',
  border: 'rgba(148, 196, 220, 0.24)',
  borderStrong: 'rgba(180, 216, 238, 0.42)',
  buttonInk: '#06232a',
  shadow: 'rgba(0, 0, 0, 0.35)',
} as const;

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function easeOutCubic(t: number): number {
  return 1 - Math.pow(1 - clamp(t, 0, 1), 3);
}

function easeInOutCubic(t: number): number {
  const value = clamp(t, 0, 1);
  return value < 0.5 ? 4 * value * value * value : 1 - Math.pow(-2 * value + 2, 3) / 2;
}

function fontSans(size: number, weight = 600): string {
  return `${weight} ${Math.max(8, Math.round(size * 10) / 10)}px ${FONT_FAMILY}`;
}

function setFont(
  ctx: CanvasRenderingContext2D,
  size: number,
  weight = 600,
  maxWidth?: number,
  text?: string,
): number {
  let current = Math.max(8, size);
  if (maxWidth && text) {
    ctx.font = fontSans(current, weight);
    while (current > 8 && ctx.measureText(text).width > maxWidth) {
      current -= 0.5;
      ctx.font = fontSans(current, weight);
    }
    return current;
  }
  ctx.font = fontSans(current, weight);
  return current;
}

function roundedPath(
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

function fillRoundRect(
  ctx: CanvasRenderingContext2D,
  rect: Rect,
  radius: number,
  fill: string | CanvasGradient,
): void {
  roundedPath(ctx, rect.x, rect.y, rect.w, rect.h, radius);
  ctx.fillStyle = fill;
  ctx.fill();
}

function strokeRoundRect(
  ctx: CanvasRenderingContext2D,
  rect: Rect,
  radius: number,
  stroke: string,
  width = 1,
): void {
  roundedPath(ctx, rect.x, rect.y, rect.w, rect.h, radius);
  ctx.strokeStyle = stroke;
  ctx.lineWidth = width;
  ctx.stroke();
}

function hash2(x: number, y: number): number {
  const value = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
  return value - Math.floor(value);
}

export function pointInRect(rect: Rect, x: number, y: number): boolean {
  return x >= rect.x && x <= rect.x + rect.w && y >= rect.y && y <= rect.y + rect.h;
}

export function cellAt(layout: PenaltyLayout, x: number, y: number): GoalCell | null {
  for (let index = 0; index < layout.cells.length; index += 1) {
    const rect = layout.cells[index];
    if (!rect) continue;
    if (pointInRect(rect, x, y)) {
      return { row: Math.floor(index / 3), col: index % 3 };
    }
  }
  return null;
}

export function cellRect(layout: PenaltyLayout, cell: GoalCell): Rect {
  return (
    layout.cells[cell.row * 3 + cell.col] ?? {
      x: layout.goal.x + layout.goal.w / 2,
      y: layout.goal.y + layout.goal.h / 2,
      w: layout.goal.w / 3,
      h: layout.goal.h / 3,
    }
  );
}

export function cellCenter(layout: PenaltyLayout, cell: GoalCell): Vec2 {
  const rect = cellRect(layout, cell);
  return { x: rect.x + rect.w / 2, y: rect.y + rect.h / 2 };
}

export function computeLayout(width: number, height: number, dpr: number): PenaltyLayout {
  const w = Math.max(1, width);
  const h = Math.max(1, height);
  const portrait = h >= w * 1.02;
  const compact = w < 560 || h < 430;
  const unit = clamp(Math.min(w, h) / 420, 0.62, 2.1);

  const hudH = clamp(h * 0.095, 40, 54);
  const hud: Rect = {
    x: Math.max(8, (w - Math.min(w - 16, 460)) / 2),
    y: 6,
    w: Math.min(w - 16, 460),
    h: hudH,
  };
  const pipsY = hud.y + hud.h + 6;
  const pipsH = 10;
  const goalTop = pipsY + pipsH + (portrait ? 12 : 8);
  const controlH = clamp(h * 0.115, 44, 62);
  const controlBar: Rect = { x: 0, y: h - controlH, w, h: controlH };

  let goalW = portrait ? Math.min(w * 0.9, h * 0.36 * 1.6) : Math.min(w * 0.52, h * 0.4 * 1.6);
  let goalH = goalW / 1.6;
  const reserved = clamp(h * 0.18, 60, 130);
  const available = h - controlH - goalTop - reserved;
  if (goalH > available && available > 40) {
    goalH = available;
    goalW = goalH * 1.6;
  }
  const goal: Rect = {
    x: (w - goalW) / 2,
    y: goalTop,
    w: goalW,
    h: goalH,
  };
  const postWidth = clamp(goalW * 0.021, 3.5, 9);
  const goalFrame: Rect = {
    x: goal.x - postWidth,
    y: goal.y - postWidth,
    w: goal.w + postWidth * 2,
    h: goal.h + postWidth,
  };

  const ballRadius = clamp(Math.min(w, h) * 0.026, 7, 14);
  const topLimit = goal.y + goal.h;
  const bottomLimit = controlBar.y - ballRadius * 1.6;
  const ballY = clamp(
    topLimit + (bottomLimit - topLimit) * 0.58,
    topLimit + Math.min(46, (bottomLimit - topLimit) * 0.5),
    bottomLimit,
  );
  const ballSpot: Vec2 = { x: goal.x + goal.w * 0.5, y: ballY };
  const shooterHeight = clamp(goal.h * 0.44, 52, 112);
  const shooterSpot: Vec2 = {
    x: ballSpot.x + ballRadius * 2.3,
    y: Math.min(controlBar.y - shooterHeight * 0.22, ballSpot.y + shooterHeight * 0.4),
  };
  const keeperHome: Vec2 = { x: goal.x + goal.w * 0.5, y: goal.y + goal.h + 3 };

  const cells: Rect[] = [];
  for (let row = 0; row < 3; row += 1) {
    for (let col = 0; col < 3; col += 1) {
      cells.push({
        x: goal.x + (goal.w / 3) * col,
        y: goal.y + (goal.h / 3) * row,
        w: goal.w / 3,
        h: goal.h / 3,
      });
    }
  }

  const powerButtonW = Math.min(112, (w - 32 - 16) / 3);
  const powerButtonH = clamp(controlH - 14, 32, 40);
  const powerRects: Rect[] = [];
  const groupWidth = powerButtonW * 3 + 16;
  const groupX = (w - groupWidth) / 2;
  for (let index = 0; index < 3; index += 1) {
    powerRects.push({
      x: groupX + index * (powerButtonW + 8),
      y: controlBar.y + (controlH - powerButtonH) / 2,
      w: powerButtonW,
      h: powerButtonH,
    });
  }

  const panelW = Math.min(w - 24, 440);
  const panelH = Math.min(h - 24, portrait ? 372 : 344);
  const panel: Rect = {
    x: (w - panelW) / 2,
    y: (h - panelH) / 2,
    w: panelW,
    h: panelH,
  };
  const compactPanel = panel.h < 340;

  const difficultyRects: Rect[] = [];
  const diffGap = 8;
  const diffW = (panel.w - 44 - diffGap * 2) / 3;
  const diffY = panel.y + (compactPanel ? 90 : 108);
  const diffH = compactPanel ? 40 : 44;
  for (let index = 0; index < 3; index += 1) {
    difficultyRects.push({
      x: panel.x + 22 + index * (diffW + diffGap),
      y: diffY,
      w: diffW,
      h: diffH,
    });
  }

  const buttonX = panel.x + 22;
  const buttonW = panel.w - 44;
  return {
    w,
    h,
    dpr,
    unit,
    portrait,
    compact,
    goal,
    goalFrame,
    postWidth,
    ballSpot,
    shooterSpot,
    keeperHome,
    ballRadius,
    hud,
    pipsY,
    controlBar,
    powerRects,
    panel,
    compactPanel,
    difficultyRects,
    startRect: compactPanel
      ? { x: buttonX, y: panel.y + panel.h - 52, w: buttonW, h: 42 }
      : { x: buttonX, y: panel.y + panel.h - 56, w: buttonW, h: 46 },
    againRect: compactPanel
      ? { x: buttonX, y: panel.y + panel.h - 96, w: buttonW, h: 42 }
      : { x: buttonX, y: panel.y + panel.h - 102, w: buttonW, h: 46 },
    changeDifficultyRect: compactPanel
      ? { x: buttonX, y: panel.y + panel.h - 48, w: buttonW, h: 40 }
      : { x: buttonX, y: panel.y + panel.h - 50, w: buttonW, h: 38 },
    cells,
  };
}

/* -------------------------------------------------------------------------- */
/* Stadium                                                                    */
/* -------------------------------------------------------------------------- */

function drawSky(ctx: CanvasRenderingContext2D, layout: PenaltyLayout): void {
  const { w, h } = layout;
  const sky = ctx.createLinearGradient(0, 0, 0, h);
  sky.addColorStop(0, C.sky0);
  sky.addColorStop(0.42, C.sky1);
  sky.addColorStop(1, C.sky2);
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, w, h);

  const haze = ctx.createRadialGradient(w * 0.5, h * 0.1, 0, w * 0.5, h * 0.1, w * 0.75);
  haze.addColorStop(0, 'rgba(120, 176, 210, 0.12)');
  haze.addColorStop(0.55, 'rgba(80, 140, 180, 0.045)');
  haze.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = haze;
  ctx.fillRect(0, 0, w, h);
}

function drawStands(
  ctx: CanvasRenderingContext2D,
  layout: PenaltyLayout,
  state: PenaltyVisualState,
): void {
  const { w } = layout;
  const baseY = layout.goal.y + layout.goal.h + 2;
  const stand = ctx.createLinearGradient(0, 0, 0, baseY);
  stand.addColorStop(0, C.stand0);
  stand.addColorStop(0.55, C.stand1);
  stand.addColorStop(1, C.stand2);
  ctx.fillStyle = stand;
  ctx.fillRect(0, 0, w, baseY);

  // Tier separators and concrete steps.
  const tiers = 4;
  for (let tier = 1; tier < tiers; tier += 1) {
    const y = (baseY * tier) / tiers;
    ctx.fillStyle = 'rgba(2, 7, 13, 0.55)';
    ctx.fillRect(0, y - 2, w, 4);
    ctx.fillStyle = 'rgba(160, 198, 220, 0.07)';
    ctx.fillRect(0, y + 2, w, 1);
  }

  // Sparse crowd dots with a few warm highlights.
  const top = baseY * 0.16;
  const bottom = baseY - 26;
  const stepX = layout.compact ? 8 : 10;
  const stepY = layout.compact ? 7 : 8;
  const time = state.reducedMotion ? 0 : state.timeMs / 900;
  for (let y = top; y < bottom; y += stepY) {
    for (let x = 6 + ((y / stepY) % 2) * (stepX / 2); x < w - 4; x += stepX) {
      const noise = hash2(x, y);
      if (noise < 0.18) continue;
      const bob = state.reducedMotion ? 0 : Math.sin(time + noise * 7) * 0.7;
      const radius = 1.3 + noise * 1.5;
      const pick = hash2(y, x * 1.7);
      ctx.fillStyle =
        pick > 0.93 ? C.crowdWarm : pick > 0.76 ? C.crowdB : pick > 0.52 ? C.crowdC : C.crowdA;
      ctx.beginPath();
      ctx.arc(x, y + bob, radius, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // Banner strips in club colours.
  const bannerY = baseY * 0.34;
  const bannerH = clamp(baseY * 0.07, 10, 22);
  ctx.save();
  ctx.globalAlpha = 0.7;
  const bannerWidths = [w * 0.24, w * 0.18, w * 0.3, w * 0.2];
  let bannerX = -w * 0.02;
  const bannerColors = [
    'rgba(94, 234, 212, 0.2)',
    'rgba(251, 191, 36, 0.16)',
    'rgba(244, 63, 94, 0.15)',
  ];
  for (let index = 0; index < bannerWidths.length; index += 1) {
    const bw = bannerWidths[index] ?? w * 0.2;
    ctx.fillStyle = bannerColors[index % bannerColors.length] ?? bannerColors[0] ?? C.mint;
    ctx.fillRect(bannerX, bannerY, bw, bannerH);
    ctx.fillStyle = 'rgba(3, 8, 14, 0.4)';
    for (let stripe = bannerX + 4; stripe < bannerX + bw; stripe += 12) {
      ctx.fillRect(stripe, bannerY + bannerH * 0.35, 4, bannerH * 0.3);
    }
    bannerX += bw + w * 0.04;
  }
  ctx.restore();

  // Advertising boards along the goal line.
  const boardH = clamp(baseY * 0.05, 9, 16);
  const boardY = baseY - boardH;
  const boardColors = ['#0d3b3a', '#3a2a0e', '#3a1420', '#0c2a42'];
  const boardCount = Math.max(4, Math.ceil(w / 150));
  for (let index = 0; index < boardCount; index += 1) {
    const bx = (w / boardCount) * index;
    ctx.fillStyle = boardColors[index % boardColors.length] ?? boardColors[0] ?? C.panel;
    ctx.fillRect(bx, boardY, w / boardCount + 1, boardH);
    ctx.fillStyle = 'rgba(220, 240, 255, 0.18)';
    ctx.fillRect(bx + 8, boardY + boardH * 0.32, (w / boardCount) * 0.44, 2);
    ctx.fillStyle = 'rgba(220, 240, 255, 0.1)';
    ctx.fillRect(bx + 8, boardY + boardH * 0.58, (w / boardCount) * 0.3, 2);
  }
  ctx.fillStyle = 'rgba(160, 210, 235, 0.12)';
  ctx.fillRect(0, boardY, w, 1);
}

function drawFloodlights(ctx: CanvasRenderingContext2D, layout: PenaltyLayout): void {
  const { w } = layout;
  const baseY = layout.goal.y + layout.goal.h + 2;
  const posts = [
    { x: w * 0.07, mirror: 1 },
    { x: w * 0.93, mirror: -1 },
  ];
  for (const post of posts) {
    const mastTop = baseY * 0.12;
    const mastBottom = baseY * 0.9;
    // Light glow.
    const glow = ctx.createRadialGradient(post.x, mastTop, 0, post.x, mastTop, w * 0.24);
    glow.addColorStop(0, 'rgba(255, 244, 214, 0.2)');
    glow.addColorStop(0.4, 'rgba(220, 236, 255, 0.06)');
    glow.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, w, baseY);

    // Beam toward the goal.
    ctx.save();
    ctx.globalAlpha = 0.05;
    ctx.fillStyle = '#fff6d8';
    ctx.beginPath();
    ctx.moveTo(post.x, mastTop + 6);
    ctx.lineTo(
      layout.goal.x + layout.goal.w * 0.5 - layout.goal.w * 0.12,
      layout.goal.y + layout.goal.h,
    );
    ctx.lineTo(
      layout.goal.x + layout.goal.w * 0.5 + layout.goal.w * 0.12,
      layout.goal.y + layout.goal.h,
    );
    ctx.closePath();
    ctx.fill();
    ctx.restore();

    ctx.strokeStyle = 'rgba(9, 20, 30, 0.9)';
    ctx.lineWidth = Math.max(3, w * 0.005);
    ctx.beginPath();
    ctx.moveTo(post.x - post.mirror * 10, mastBottom);
    ctx.lineTo(post.x, mastTop + 8);
    ctx.lineTo(post.x + post.mirror * 10, mastBottom);
    ctx.stroke();

    // Lamp bar.
    const lampW = clamp(w * 0.075, 38, 84);
    const lampH = clamp(baseY * 0.032, 8, 16);
    const lamp: Rect = { x: post.x - lampW / 2, y: mastTop - lampH, w: lampW, h: lampH };
    fillRoundRect(ctx, lamp, 2, '#101d2a');
    for (let index = 0; index < 4; index += 1) {
      const lx = lamp.x + 4 + (index * (lamp.w - 8)) / 3;
      ctx.fillStyle = 'rgba(255, 249, 226, 0.92)';
      ctx.beginPath();
      ctx.arc(lx, lamp.y + lamp.h / 2, Math.max(1.5, lamp.h * 0.22), 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.strokeStyle = 'rgba(255, 245, 220, 0.28)';
    ctx.lineWidth = 1;
    ctx.strokeRect(lamp.x, lamp.y, lamp.w, lamp.h);
  }
}

function drawPitch(
  ctx: CanvasRenderingContext2D,
  layout: PenaltyLayout,
  state: PenaltyVisualState,
): void {
  const { w, h } = layout;
  const top = layout.goal.y + layout.goal.h;
  const turf = ctx.createLinearGradient(0, top, 0, h);
  turf.addColorStop(0, C.turf0);
  turf.addColorStop(0.45, C.turf1);
  turf.addColorStop(1, C.turf2);
  ctx.fillStyle = turf;
  ctx.fillRect(0, top, w, h - top);

  // Mowing stripes in perspective.
  const bands = 8;
  for (let index = 0; index < bands; index += 1) {
    if (index % 2 === 0) continue;
    const t0 = index / bands;
    const t1 = (index + 1) / bands;
    const y0 = top + (h - top) * Math.pow(t0, 1.55);
    const y1 = top + (h - top) * Math.pow(t1, 1.55);
    ctx.fillStyle = 'rgba(196, 255, 220, 0.045)';
    ctx.fillRect(0, y0, w, Math.max(1, y1 - y0));
  }

  // Soft spotlight on the penalty area.
  const light = ctx.createRadialGradient(
    layout.goal.x + layout.goal.w / 2,
    top,
    0,
    layout.goal.x + layout.goal.w / 2,
    top,
    layout.goal.w * 1.5,
  );
  light.addColorStop(0, 'rgba(255, 248, 214, 0.13)');
  light.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = light;
  ctx.fillRect(0, top, w, layout.ballSpot.y - top + layout.goal.h * 0.4);

  // Grass texture: short deterministic blades in the middle ground.
  if (!state.reducedMotion) {
    ctx.strokeStyle = 'rgba(215, 255, 230, 0.07)';
    ctx.lineWidth = 1;
    const startY = top + (h - top) * 0.18;
    for (let index = 0; index < 90; index += 1) {
      const gx = hash2(index, 3.1) * w;
      const gy = startY + hash2(index, 7.7) * (h - startY);
      const length = 2 + hash2(index, 9.4) * 4;
      ctx.beginPath();
      ctx.moveTo(gx, gy);
      ctx.lineTo(gx + (hash2(index, 1.2) - 0.5) * 3, gy - length);
      ctx.stroke();
    }
  }

  // White markings in perspective.
  const goalCx = layout.goal.x + layout.goal.w / 2;
  const goalLine = top;
  const goalW = layout.goal.w;
  const boxBottomY = Math.min(layout.ballSpot.y - layout.ballRadius * 1.4, top + (h - top) * 0.62);
  const penaltyBottomY = Math.min(
    top + (h - top) * 0.82,
    layout.ballSpot.y + (h - layout.ballSpot.y) * 0.5,
  );

  ctx.strokeStyle = C.line;
  ctx.lineWidth = Math.max(1.4, w * 0.002);
  ctx.beginPath();
  ctx.moveTo(0, goalLine);
  ctx.lineTo(w, goalLine);
  ctx.stroke();

  // Goal area.
  ctx.beginPath();
  ctx.moveTo(goalCx - goalW * 0.72, goalLine);
  ctx.lineTo(goalCx - goalW * 0.95, boxBottomY);
  ctx.lineTo(goalCx + goalW * 0.95, boxBottomY);
  ctx.lineTo(goalCx + goalW * 0.72, goalLine);
  ctx.stroke();

  // Penalty area.
  ctx.beginPath();
  ctx.moveTo(Math.max(0, goalCx - goalW * 1.32), goalLine);
  ctx.lineTo(Math.max(0, goalCx - goalW * 1.86), penaltyBottomY);
  ctx.lineTo(Math.min(w, goalCx + goalW * 1.86), penaltyBottomY);
  ctx.lineTo(Math.min(w, goalCx + goalW * 1.32), goalLine);
  ctx.stroke();

  // Penalty spot.
  ctx.fillStyle = 'rgba(238, 250, 255, 0.6)';
  ctx.beginPath();
  ctx.ellipse(
    layout.ballSpot.x,
    layout.ballSpot.y,
    Math.max(4, layout.ballRadius * 0.9),
    Math.max(1.4, layout.ballRadius * 0.28),
    0,
    0,
    Math.PI * 2,
  );
  ctx.fill();

  // Penalty arc behind the spot.
  ctx.strokeStyle = 'rgba(238, 250, 255, 0.24)';
  ctx.lineWidth = 1.2;
  ctx.setLineDash([4, 6]);
  ctx.beginPath();
  ctx.ellipse(
    layout.ballSpot.x,
    layout.ballSpot.y,
    goalW * 0.52,
    goalW * 0.15,
    0,
    Math.PI,
    Math.PI * 2,
  );
  ctx.stroke();
  ctx.setLineDash([]);

  // Goal shadow on the turf.
  const shadow = ctx.createRadialGradient(
    goalCx,
    goalLine,
    goalW * 0.1,
    goalCx,
    goalLine,
    goalW * 0.7,
  );
  shadow.addColorStop(0, 'rgba(0, 0, 0, 0.32)');
  shadow.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = shadow;
  ctx.fillRect(goalCx - goalW * 0.75, goalLine - 2, goalW * 1.5, goalW * 0.34);
}

function drawGoalNet(
  ctx: CanvasRenderingContext2D,
  layout: PenaltyLayout,
  state: PenaltyVisualState,
): void {
  const goal = layout.goal;
  ctx.save();

  // Dark depth inside the goal.
  const depth = ctx.createLinearGradient(0, goal.y, 0, goal.y + goal.h);
  depth.addColorStop(0, 'rgba(3, 10, 18, 0.5)');
  depth.addColorStop(0.65, 'rgba(4, 14, 24, 0.34)');
  depth.addColorStop(1, 'rgba(6, 20, 30, 0.2)');
  ctx.fillStyle = depth;
  ctx.fillRect(goal.x, goal.y, goal.w, goal.h);

  // Net mesh.
  const verticals = Math.max(12, Math.round(goal.w / 22));
  const horizontals = Math.max(7, Math.round(goal.h / 20));
  const rippleX =
    state.shot && state.shot.outcome === 'goal'
      ? goal.x + state.shot.aim.x * goal.w
      : goal.x + goal.w / 2;
  const rippleY =
    state.shot && state.shot.outcome === 'goal'
      ? goal.y + state.shot.aim.y * goal.h
      : goal.y + goal.h / 2;
  const ripple = clamp(state.netKick, 0, 1);
  const time = state.reducedMotion ? 0 : state.timeMs / 240;

  ctx.strokeStyle = 'rgba(214, 238, 255, 0.16)';
  ctx.lineWidth = 1;
  for (let index = 0; index <= verticals; index += 1) {
    const x = goal.x + (goal.w / verticals) * index;
    ctx.beginPath();
    for (let step = 0; step <= horizontals; step += 1) {
      const y = goal.y + (goal.h / horizontals) * step;
      const dx =
        ripple > 0.01
          ? Math.sin(time * 0.8 + step * 0.9) *
            ripple *
            5 *
            Math.max(0, 1 - Math.abs(x - rippleX) / (goal.w * 0.35))
          : 0;
      if (step === 0) ctx.moveTo(x + dx, y);
      else ctx.lineTo(x + dx, y);
    }
    ctx.stroke();
  }
  for (let index = 0; index <= horizontals; index += 1) {
    const baseY = goal.y + (goal.h / horizontals) * index;
    const sag = Math.sin((index / horizontals) * Math.PI) * goal.h * 0.022;
    ctx.beginPath();
    ctx.moveTo(goal.x, baseY);
    ctx.quadraticCurveTo(goal.x + goal.w / 2, baseY + sag * 2 + ripple * 3, goal.x + goal.w, baseY);
    ctx.stroke();
  }

  // Impact ring when the net is hit.
  if (ripple > 0.02 && state.shot?.outcome === 'goal') {
    ctx.strokeStyle = `rgba(251, 191, 36, ${0.45 * ripple})`;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(rippleX, rippleY, goal.w * 0.02 + (1 - ripple) * goal.w * 0.14, 0, Math.PI * 2);
    ctx.stroke();
  }

  // Side net panels give the goal a little depth.
  ctx.strokeStyle = 'rgba(214, 238, 255, 0.1)';
  for (const side of [-1, 1]) {
    const x = side < 0 ? goal.x : goal.x + goal.w;
    const backX = x - side * goal.w * 0.06;
    ctx.beginPath();
    ctx.moveTo(x, goal.y);
    ctx.lineTo(backX, goal.y + goal.h * 0.12);
    ctx.lineTo(backX, goal.y + goal.h * 0.94);
    ctx.lineTo(x, goal.y + goal.h);
    ctx.stroke();
  }

  ctx.restore();
}

function drawGoalFrame(ctx: CanvasRenderingContext2D, layout: PenaltyLayout): void {
  const { goal, postWidth } = layout;
  const post = ctx.createLinearGradient(goal.x, 0, goal.x + goal.w, 0);
  post.addColorStop(0, '#dceaf5');
  post.addColorStop(0.5, '#ffffff');
  post.addColorStop(1, '#b8ccda');
  ctx.fillStyle = post;
  ctx.fillRect(goal.x - postWidth, goal.y - postWidth, postWidth, goal.h + postWidth);
  ctx.fillRect(goal.x + goal.w, goal.y - postWidth, postWidth, goal.h + postWidth);
  ctx.fillRect(goal.x - postWidth, goal.y - postWidth, goal.w + postWidth * 2, postWidth);

  ctx.fillStyle = 'rgba(6, 18, 28, 0.24)';
  ctx.fillRect(goal.x + goal.w, goal.y, postWidth * 0.4, goal.h);
  ctx.fillRect(goal.x - postWidth, goal.y, postWidth * 0.3, goal.h);

  // Little peg shadows where the posts meet the turf.
  ctx.fillStyle = 'rgba(0, 0, 0, 0.28)';
  ctx.beginPath();
  ctx.ellipse(goal.x, goal.y + goal.h + 1, postWidth * 1.4, postWidth * 0.5, 0, 0, Math.PI * 2);
  ctx.ellipse(
    goal.x + goal.w,
    goal.y + goal.h + 1,
    postWidth * 1.4,
    postWidth * 0.5,
    0,
    0,
    Math.PI * 2,
  );
  ctx.fill();
}

/* -------------------------------------------------------------------------- */
/* Players and ball                                                           */
/* -------------------------------------------------------------------------- */

function shooterSideOf(state: PenaltyVisualState): 'player' | 'ai' {
  if (state.shot) return state.shot.shooter;
  return state.stage === 'defend' ? 'ai' : 'player';
}

function drawKeeper(
  ctx: CanvasRenderingContext2D,
  layout: PenaltyLayout,
  state: PenaltyVisualState,
): void {
  const goal = layout.goal;
  const home = layout.keeperHome;
  const kh = goal.h * (state.phase === 'idle' ? 0.7 : 0.74);
  const kw = goal.w * 0.115;
  const isPlayerKeeper = shooterSideOf(state) === 'ai';
  const kit = isPlayerKeeper ? C.mint : C.crimson;
  const kitDark = isPlayerKeeper ? '#0f766e' : '#9f1239';
  const shorts = isPlayerKeeper ? '#0b3b3a' : '#4c0519';
  const time = state.timeMs / 1000;

  let feetX = home.x;
  let feetY = home.y;
  let angle = 0;
  let reach = 0;
  let lift = 0;

  const shot = state.shot;
  if (shot) {
    const center = cellCenter(layout, shot.keeper);
    const progress = clamp(state.shotProgress, 0, 1);
    const t = easeOutCubic(clamp((progress - 0.12) / 0.76, 0, 1));
    const dirX = center.x - home.x;
    const dirY = center.y - (home.y - kh * 0.66);
    const horizontal = clamp(dirX / (goal.w / 2), -1, 1);
    angle = horizontal * t * (1.06 + (center.y < goal.y + goal.h * 0.45 ? 0.08 : 0));
    lift =
      t *
      (center.y < goal.y + goal.h * 0.42
        ? kh * 0.34
        : center.y < goal.y + goal.h * 0.74
          ? kh * 0.1
          : 0);
    feetX = home.x + dirX * t * 0.82;
    feetY = home.y - lift;
    reach = t;
    if (dirY > kh * 0.3) reach *= 0.55;
  } else if (state.phase !== 'idle') {
    const sway = state.reducedMotion ? 0 : Math.sin(time * 1.7) * goal.w * 0.012;
    feetX = home.x + sway;
    angle = state.reducedMotion ? 0 : Math.sin(time * 1.1) * 0.025;
  }

  // Ground shadow.
  ctx.fillStyle = 'rgba(0, 0, 0, 0.32)';
  ctx.beginPath();
  ctx.ellipse(feetX, home.y + 2, kw * 0.9, kw * 0.22, 0, 0, Math.PI * 2);
  ctx.fill();

  ctx.save();
  ctx.translate(feetX, feetY);
  ctx.rotate(angle);

  const hipY = -kh * 0.43;
  const shoulderY = -kh * 0.73;
  const headY = -kh * 0.9;
  const bob = state.reducedMotion ? 0 : Math.sin(time * 2.1) * kh * 0.008;

  // Legs.
  ctx.strokeStyle = shorts;
  ctx.lineWidth = kw * 0.3;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(-kw * 0.16, hipY);
  ctx.lineTo(-kw * 0.2 + (reach > 0 ? kw * 0.12 : 0), -kh * 0.08);
  ctx.lineTo(-kw * 0.22, -kh * 0.01);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(kw * 0.16, hipY);
  ctx.lineTo(kw * 0.2, -kh * 0.08);
  ctx.lineTo(kw * 0.24, -kh * 0.01);
  ctx.stroke();

  // Socks and boots.
  ctx.strokeStyle = kit;
  ctx.lineWidth = kw * 0.22;
  ctx.beginPath();
  ctx.moveTo(-kw * 0.2, -kh * 0.22);
  ctx.lineTo(-kw * 0.22, -kh * 0.04);
  ctx.moveTo(kw * 0.2, -kh * 0.22);
  ctx.lineTo(kw * 0.23, -kh * 0.04);
  ctx.stroke();
  ctx.fillStyle = '#0a1520';
  ctx.beginPath();
  ctx.ellipse(-kw * 0.24, 0, kw * 0.2, kw * 0.09, -0.1, 0, Math.PI * 2);
  ctx.ellipse(kw * 0.25, 0, kw * 0.2, kw * 0.09, 0.1, 0, Math.PI * 2);
  ctx.fill();

  // Shorts.
  fillRoundRect(
    ctx,
    { x: -kw * 0.34, y: hipY - kh * 0.08, w: kw * 0.68, h: kh * 0.16 },
    kw * 0.1,
    shorts,
  );

  // Torso.
  const torso = ctx.createLinearGradient(-kw * 0.4, shoulderY, kw * 0.4, hipY);
  torso.addColorStop(0, kit);
  torso.addColorStop(1, kitDark);
  roundedPath(ctx, -kw * 0.31, shoulderY + bob, kw * 0.62, kh * 0.33, kw * 0.16);
  ctx.fillStyle = torso;
  ctx.fill();
  ctx.strokeStyle = 'rgba(5, 16, 24, 0.28)';
  ctx.lineWidth = 1;
  ctx.stroke();

  // Number on the jersey.
  ctx.fillStyle = 'rgba(5, 20, 26, 0.75)';
  setFont(ctx, kh * 0.12, 800);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('1', 0, shoulderY + kh * 0.18 + bob);

  // Arms and gloves.
  const handY = lerp(hipY + kh * 0.05, headY - kh * 0.1, reach);
  const handSpread = lerp(0.62, 0.32, reach);
  ctx.strokeStyle = kit;
  ctx.lineWidth = kw * 0.2;
  ctx.beginPath();
  ctx.moveTo(-kw * 0.28, shoulderY + kh * 0.03 + bob);
  ctx.quadraticCurveTo(-kw * handSpread * 0.9, shoulderY - kh * 0.05, -kw * handSpread, handY);
  ctx.moveTo(kw * 0.28, shoulderY + kh * 0.03 + bob);
  ctx.quadraticCurveTo(kw * handSpread * 0.9, shoulderY - kh * 0.05, kw * handSpread, handY);
  ctx.stroke();

  ctx.fillStyle = '#f8fafc';
  ctx.beginPath();
  ctx.arc(-kw * handSpread, handY, kw * 0.13, 0, Math.PI * 2);
  ctx.arc(kw * handSpread, handY, kw * 0.13, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = kit;
  ctx.beginPath();
  ctx.arc(-kw * handSpread, handY, kw * 0.07, 0, Math.PI * 2);
  ctx.arc(kw * handSpread, handY, kw * 0.07, 0, Math.PI * 2);
  ctx.fill();

  // Head, hair and a simple face looking at the shooter.
  ctx.fillStyle = '#e7b28b';
  ctx.beginPath();
  ctx.arc(0, headY + bob, kh * 0.105, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#1c2530';
  ctx.beginPath();
  ctx.arc(0, headY - kh * 0.018 + bob, kh * 0.105, Math.PI * 1.04, Math.PI * 1.96);
  ctx.fill();
  ctx.fillStyle = '#15202b';
  ctx.beginPath();
  ctx.arc(-kh * 0.038, headY + kh * 0.006 + bob, kh * 0.014, 0, Math.PI * 2);
  ctx.arc(kh * 0.038, headY + kh * 0.006 + bob, kh * 0.014, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = 'rgba(21, 32, 43, 0.72)';
  ctx.lineWidth = Math.max(1, kh * 0.012);
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.arc(0, headY + kh * 0.03 + bob, kh * 0.034, 0.15 * Math.PI, 0.85 * Math.PI);
  ctx.stroke();

  ctx.restore();
}

function drawShooter(
  ctx: CanvasRenderingContext2D,
  layout: PenaltyLayout,
  state: PenaltyVisualState,
): void {
  const goal = layout.goal;
  const sh = clamp(goal.h * 0.44, 52, 112);
  const isPlayer = shooterSideOf(state) === 'player';
  const kit = isPlayer ? C.mint : C.crimson;
  const kitDark = isPlayer ? '#0f766e' : '#9f1239';
  const shorts = isPlayer ? '#0b3b3a' : '#4c0519';
  const skin = isPlayer ? '#e7b28b' : '#c98f66';
  const spot = layout.shooterSpot;
  const active = state.shot !== null && state.shot.shooter === (isPlayer ? 'player' : 'ai');
  const kickProgress = active ? clamp(state.shotProgress, 0, 1) : 0;
  const follow = active ? easeOutCubic(clamp(state.shotProgress / 0.45, 0, 1)) : 0;
  ctx.save();
  ctx.translate(spot.x, spot.y);
  ctx.rotate(isPlayer ? -0.04 : 0.04);

  // Shadow.
  ctx.fillStyle = 'rgba(0, 0, 0, 0.3)';
  ctx.beginPath();
  ctx.ellipse(0, 1, sh * 0.2, sh * 0.045, 0, 0, Math.PI * 2);
  ctx.fill();

  const hipY = -sh * 0.47;
  const shoulderY = -sh * 0.8;
  const headY = -sh * 0.92;
  const lean = follow * 0.08;

  // Legs with a follow-through toward the ball.
  const kickFootX = lerp(-sh * 0.11, -sh * 0.3, follow);
  const kickFootY = lerp(0, -sh * 0.07, follow);
  const standFootX = sh * 0.09;

  ctx.strokeStyle = shorts;
  ctx.lineWidth = sh * 0.085;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(-sh * 0.07, hipY);
  ctx.lineTo(kickFootX, kickFootY);
  ctx.moveTo(sh * 0.07, hipY);
  ctx.lineTo(standFootX, 0);
  ctx.stroke();

  ctx.strokeStyle = kit;
  ctx.lineWidth = sh * 0.06;
  ctx.beginPath();
  ctx.moveTo(lerp(-sh * 0.06, -sh * 0.22, follow), lerp(-sh * 0.24, -sh * 0.03, follow));
  ctx.lineTo(kickFootX, kickFootY);
  ctx.moveTo(sh * 0.07, -sh * 0.24);
  ctx.lineTo(standFootX, 0);
  ctx.stroke();

  ctx.fillStyle = '#0a1520';
  ctx.beginPath();
  ctx.ellipse(kickFootX - sh * 0.02, kickFootY, sh * 0.06, sh * 0.03, -0.15, 0, Math.PI * 2);
  ctx.ellipse(standFootX, 0, sh * 0.055, sh * 0.03, 0.05, 0, Math.PI * 2);
  ctx.fill();

  // Shorts.
  fillRoundRect(
    ctx,
    { x: -sh * 0.12, y: hipY - sh * 0.06, w: sh * 0.24, h: sh * 0.13 },
    sh * 0.035,
    shorts,
  );

  // Back-view jersey.
  const torso = ctx.createLinearGradient(-sh * 0.18, shoulderY, sh * 0.18, hipY);
  torso.addColorStop(0, kit);
  torso.addColorStop(1, kitDark);
  ctx.beginPath();
  ctx.moveTo(-sh * 0.17, shoulderY + lean * sh);
  ctx.quadraticCurveTo(-sh * 0.2, hipY, -sh * 0.13, hipY + sh * 0.01);
  ctx.lineTo(sh * 0.13, hipY + sh * 0.01);
  ctx.quadraticCurveTo(sh * 0.2, hipY, sh * 0.17, shoulderY + lean * sh);
  ctx.quadraticCurveTo(0, shoulderY - sh * 0.05, -sh * 0.17, shoulderY + lean * sh);
  ctx.closePath();
  ctx.fillStyle = torso;
  ctx.fill();
  ctx.strokeStyle = 'rgba(5, 16, 24, 0.25)';
  ctx.lineWidth = 1;
  ctx.stroke();

  // Back number.
  ctx.fillStyle = 'rgba(5, 22, 28, 0.78)';
  setFont(ctx, sh * 0.13, 800);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(isPlayer ? '9' : '10', 0, hipY - sh * 0.16);

  // Arms.
  ctx.strokeStyle = kit;
  ctx.lineWidth = sh * 0.055;
  ctx.lineCap = 'round';
  const swing = follow * sh * 0.04;
  ctx.beginPath();
  ctx.moveTo(-sh * 0.15, shoulderY + sh * 0.03);
  ctx.lineTo(-sh * 0.2, hipY + swing);
  ctx.moveTo(sh * 0.15, shoulderY + sh * 0.03);
  ctx.lineTo(sh * 0.2, hipY - swing);
  ctx.stroke();

  // Head and hair.
  ctx.fillStyle = skin;
  ctx.beginPath();
  ctx.arc(0, headY, sh * 0.075, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#151d27';
  ctx.beginPath();
  ctx.arc(0, headY + sh * 0.012, sh * 0.075, Math.PI * 1.02, Math.PI * 1.98);
  ctx.fill();
  ctx.fillRect(-sh * 0.075, headY + sh * 0.005, sh * 0.15, sh * 0.03);

  ctx.restore();

  // When the shot is live, a faint motion line hints at the strike.
  if (active && kickProgress > 0 && kickProgress < 0.4) {
    ctx.strokeStyle = 'rgba(244, 250, 255, 0.18)';
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.arc(spot.x - sh * 0.22, spot.y - sh * 0.05, sh * 0.12, -0.9, 0.5);
    ctx.stroke();
  }
}

interface BallPose {
  x: number;
  y: number;
  scale: number;
  spin: number;
}

function ballPose(layout: PenaltyLayout, state: PenaltyVisualState): BallPose {
  const spot = layout.ballSpot;
  const shot = state.shot;
  if (!shot || state.phase === 'idle') {
    return {
      x: spot.x,
      y: spot.y - layout.ballRadius * 0.2,
      scale: 1,
      spin: state.reducedMotion ? 0 : (state.timeMs / 2400) % (Math.PI * 2),
    };
  }
  const t = easeInOutCubic(clamp(state.shotProgress, 0, 1));
  const goal = layout.goal;
  let targetX = goal.x + shot.aim.x * goal.w;
  let targetY = goal.y + shot.aim.y * goal.h;
  if (shot.outcome === 'saved') {
    const keeperPoint = cellCenter(layout, shot.keeper);
    targetX = keeperPoint.x;
    targetY = keeperPoint.y + goal.h * 0.04;
  }
  const startX = spot.x;
  const startY = spot.y - layout.ballRadius * 0.2;
  const arc = clamp(Math.hypot(targetX - startX, targetY - startY) * 0.12, 4, 26);
  const x = lerp(startX, targetX, t);
  const y = lerp(startY, targetY, t) - Math.sin(Math.PI * t) * arc;
  const scale = lerp(1, 0.52, t);
  const spin =
    (state.reducedMotion ? 0 : state.timeMs / 260) + (shot.outcome === 'wide' ? 4 : 0) + t * 9;
  return { x, y, scale, spin };
}

function drawBall(
  ctx: CanvasRenderingContext2D,
  layout: PenaltyLayout,
  state: PenaltyVisualState,
): void {
  const pose = ballPose(layout, state);
  const r = layout.ballRadius * pose.scale;
  const spot = layout.ballSpot;

  // Contact shadow on the turf, shrinking as the ball flies away.
  const shadowAlpha = 0.3 * pose.scale;
  ctx.fillStyle = `rgba(0, 0, 0, ${shadowAlpha})`;
  ctx.beginPath();
  ctx.ellipse(pose.x, spot.y + layout.ballRadius * 0.55, r * 0.95, r * 0.3, 0, 0, Math.PI * 2);
  ctx.fill();

  // Flight trail.
  if (
    state.shot &&
    (state.phase === 'shooting' || state.phase === 'saving' || state.phase === 'result')
  ) {
    const progress = state.shotProgress;
    if (progress > 0.05) {
      for (let index = 4; index >= 1; index -= 1) {
        const ghost = ballPose(layout, {
          ...state,
          shotProgress: Math.max(0, progress - index * 0.045),
        });
        const ghostR = r * lerp(1, 0.6, (index / 5) * 0.5);
        ctx.fillStyle = `rgba(238, 250, 255, ${0.03 + index * 0.012})`;
        ctx.beginPath();
        ctx.arc(ghost.x, ghost.y, ghostR * 0.8, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }

  ctx.save();
  ctx.translate(pose.x, pose.y);
  ctx.scale(pose.scale, pose.scale);
  ctx.rotate(pose.spin);

  // Base ball.
  const ball = ctx.createRadialGradient(-r * 0.3, -r * 0.35, r * 0.1, 0, 0, r * 1.05);
  ball.addColorStop(0, '#ffffff');
  ball.addColorStop(0.6, '#eef4f8');
  ball.addColorStop(1, '#c8d7e2');
  ctx.fillStyle = ball;
  ctx.beginPath();
  ctx.arc(0, 0, r, 0, Math.PI * 2);
  ctx.fill();

  ctx.save();
  ctx.beginPath();
  ctx.arc(0, 0, r, 0, Math.PI * 2);
  ctx.clip();

  // Dark panels.
  ctx.fillStyle = '#16222e';
  const drawPanel = (angle: number, distance: number, size: number, rotation: number): void => {
    const px = Math.cos(angle) * distance;
    const py = Math.sin(angle) * distance;
    ctx.save();
    ctx.translate(px, py);
    ctx.rotate(rotation);
    ctx.beginPath();
    for (let point = 0; point < 5; point += 1) {
      const a = (Math.PI * 2 * point) / 5 - Math.PI / 2;
      const pointX = Math.cos(a) * size;
      const pointY = Math.sin(a) * size;
      if (point === 0) ctx.moveTo(pointX, pointY);
      else ctx.lineTo(pointX, pointY);
    }
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  };
  drawPanel(-Math.PI / 2, r * 0.28, r * 0.29, 0.2);
  for (let index = 0; index < 5; index += 1) {
    const angle = (Math.PI * 2 * index) / 5;
    drawPanel(angle, r * 0.8, r * 0.24, angle);
  }

  // Stitching.
  ctx.strokeStyle = 'rgba(22, 34, 46, 0.35)';
  ctx.lineWidth = Math.max(0.7, r * 0.045);
  ctx.beginPath();
  ctx.arc(0, 0, r * 0.55, 0.2, 1.4);
  ctx.arc(0, 0, r * 0.55, 2.4, 3.6);
  ctx.stroke();
  ctx.restore();

  ctx.strokeStyle = 'rgba(12, 24, 34, 0.32)';
  ctx.lineWidth = Math.max(0.7, r * 0.05);
  ctx.beginPath();
  ctx.arc(0, 0, r * 0.985, 0, Math.PI * 2);
  ctx.stroke();

  // Highlight.
  ctx.fillStyle = 'rgba(255, 255, 255, 0.55)';
  ctx.beginPath();
  ctx.ellipse(-r * 0.38, -r * 0.42, r * 0.22, r * 0.13, -0.6, 0, Math.PI * 2);
  ctx.fill();

  ctx.restore();
}

function drawAimPreview(
  ctx: CanvasRenderingContext2D,
  layout: PenaltyLayout,
  state: PenaltyVisualState,
): void {
  if (state.phase !== 'aiming' || !state.cursor) return;
  const target = cellCenter(layout, state.hover ?? state.cursor);
  const start = layout.ballSpot;
  const color = state.powerIndex === 2 ? C.gold : state.powerIndex === 0 ? C.blue : C.mint;

  ctx.save();
  ctx.strokeStyle = color;
  ctx.globalAlpha = 0.36;
  ctx.lineWidth = 1.6;
  ctx.setLineDash([5, 7]);
  ctx.beginPath();
  ctx.moveTo(start.x, start.y - layout.ballRadius);
  ctx.quadraticCurveTo(
    (start.x + target.x) / 2,
    Math.min(start.y, target.y) - layout.goal.h * 0.22,
    target.x,
    target.y,
  );
  ctx.stroke();
  ctx.setLineDash([]);

  // Little aiming brackets at the target.
  const size = Math.min(layout.goal.w / 12, 20);
  ctx.globalAlpha = 0.8;
  ctx.lineWidth = 2;
  for (const [sx, sy] of [
    [-1, -1],
    [1, -1],
    [-1, 1],
    [1, 1],
  ] as const) {
    ctx.beginPath();
    ctx.moveTo(target.x + sx * size, target.y + sy * size * 0.55);
    ctx.lineTo(target.x + sx * size, target.y + sy * (size * 0.55 - size * 0.35));
    ctx.moveTo(target.x + sx * size, target.y + sy * size * 0.55);
    ctx.lineTo(target.x + sx * (size - size * 0.35), target.y + sy * size * 0.55);
    ctx.stroke();
  }
  ctx.restore();
}

function drawAimGrid(
  ctx: CanvasRenderingContext2D,
  layout: PenaltyLayout,
  state: PenaltyVisualState,
): void {
  if (state.phase !== 'aiming' && state.phase !== 'defending') return;
  const goal = layout.goal;
  const accent = state.phase === 'aiming' ? C.gold : C.mint;
  const hover = state.hover;
  const cursor = state.cursor;

  ctx.save();
  ctx.lineWidth = 1.2;
  ctx.strokeStyle = 'rgba(226, 246, 255, 0.3)';
  for (let col = 1; col < 3; col += 1) {
    ctx.beginPath();
    ctx.moveTo(goal.x + (goal.w / 3) * col, goal.y);
    ctx.lineTo(goal.x + (goal.w / 3) * col, goal.y + goal.h);
    ctx.stroke();
  }
  for (let row = 1; row < 3; row += 1) {
    ctx.beginPath();
    ctx.moveTo(goal.x, goal.y + (goal.h / 3) * row);
    ctx.lineTo(goal.x + goal.w, goal.y + (goal.h / 3) * row);
    ctx.stroke();
  }

  if (hover) {
    const rect = cellRect(layout, hover);
    ctx.fillStyle =
      state.phase === 'aiming' ? 'rgba(251, 191, 36, 0.14)' : 'rgba(94, 234, 212, 0.14)';
    ctx.fillRect(rect.x + 1, rect.y + 1, rect.w - 2, rect.h - 2);
  }

  if (cursor) {
    const rect = cellRect(layout, cursor);
    const inset = 3;
    ctx.fillStyle = accent;
    ctx.globalAlpha = 0.1;
    ctx.fillRect(rect.x + inset, rect.y + inset, rect.w - inset * 2, rect.h - inset * 2);
    ctx.strokeStyle = accent;
    ctx.lineWidth = 2.5;
    ctx.globalAlpha = 0.92;
    ctx.strokeRect(rect.x + inset, rect.y + inset, rect.w - inset * 2, rect.h - inset * 2);
    ctx.globalAlpha = 0.4;
    ctx.beginPath();
    ctx.arc(
      rect.x + rect.w / 2,
      rect.y + rect.h / 2,
      Math.min(rect.w, rect.h) * 0.1,
      0,
      Math.PI * 2,
    );
    ctx.fill();
  }
  ctx.restore();
}

function drawParticles(ctx: CanvasRenderingContext2D, state: PenaltyVisualState): void {
  for (const particle of state.particles) {
    const alpha = clamp(particle.life / particle.maxLife, 0, 1);
    ctx.fillStyle = particle.color;
    ctx.globalAlpha = alpha;
    ctx.beginPath();
    ctx.arc(particle.x, particle.y, particle.size, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;
}

/* -------------------------------------------------------------------------- */
/* HUD and controls                                                           */
/* -------------------------------------------------------------------------- */

function pipColor(outcome: KickOutcome | undefined, side: 'player' | 'ai'): string {
  if (!outcome) return 'rgba(8, 22, 34, 0.85)';
  if (outcome === 'wide') return 'rgba(118, 138, 156, 0.65)';
  if (outcome === 'goal') return side === 'player' ? C.mint : C.coral;
  return side === 'player' ? C.amber : C.mint;
}

function drawPips(
  ctx: CanvasRenderingContext2D,
  layout: PenaltyLayout,
  state: PenaltyVisualState,
): void {
  const count = clamp(Math.max(5, state.playerKicks.length, state.aiKicks.length), 5, 9);
  const gap = clamp(layout.hud.w * 0.022, 8, 11);
  const radius = clamp(layout.hud.w * 0.007, 2.6, 3.8);
  const y = layout.pipsY + 5;
  const playerStart = layout.hud.x + 16;
  const aiEnd = layout.hud.x + layout.hud.w - 16;

  for (let index = 0; index < count; index += 1) {
    const px = playerStart + index * gap;
    const ax = aiEnd - index * gap;
    for (const [x, side, kicks] of [
      [px, 'player', state.playerKicks],
      [ax, 'ai', state.aiKicks],
    ] as const) {
      const outcome = kicks[index];
      ctx.beginPath();
      ctx.arc(x, y, radius, 0, Math.PI * 2);
      ctx.fillStyle = pipColor(outcome, side);
      ctx.fill();
      if (!outcome) {
        ctx.strokeStyle = 'rgba(147, 169, 191, 0.4)';
        ctx.lineWidth = 1;
        ctx.stroke();
      }
    }
  }
}

function drawHud(
  ctx: CanvasRenderingContext2D,
  layout: PenaltyLayout,
  state: PenaltyVisualState,
): void {
  const hud = layout.hud;
  const panel = ctx.createLinearGradient(0, hud.y, 0, hud.y + hud.h);
  panel.addColorStop(0, 'rgba(6, 16, 28, 0.86)');
  panel.addColorStop(1, 'rgba(4, 11, 20, 0.72)');
  fillRoundRect(ctx, hud, 12, panel);
  strokeRoundRect(ctx, hud, 12, C.border, 1);

  // Difficulty chip.
  const chip: Rect = { x: hud.x + 8, y: hud.y + 5, w: 46, h: 17 };
  fillRoundRect(ctx, chip, 8, 'rgba(94, 234, 212, 0.12)');
  strokeRoundRect(ctx, chip, 8, 'rgba(94, 234, 212, 0.3)', 1);
  ctx.fillStyle = C.mint;
  setFont(ctx, 10.5, 700);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(state.difficulty.label, chip.x + chip.w / 2, chip.y + chip.h / 2 + 0.5);

  // Round label.
  ctx.fillStyle = state.suddenDeath ? C.gold : C.muted;
  setFont(ctx, 10.5, 600);
  ctx.textAlign = 'right';
  ctx.fillText(state.roundLabel, hud.x + hud.w - 10, hud.y + 14);

  // Teams and score.
  const scoreY = hud.y + hud.h * 0.66;
  ctx.textBaseline = 'middle';
  setFont(ctx, 11, 700);
  ctx.textAlign = 'left';
  ctx.fillStyle = C.mint;
  ctx.fillText('你', hud.x + 16, scoreY);
  ctx.textAlign = 'right';
  ctx.fillStyle = C.coral;
  ctx.fillText('对手', hud.x + hud.w - 16, scoreY);

  setFont(ctx, clamp(hud.h * 0.42, 16, 22), 800);
  ctx.textAlign = 'center';
  ctx.fillStyle = C.white;
  ctx.fillText(`${state.playerScore} : ${state.aiScore}`, hud.x + hud.w / 2, scoreY + 0.5);

  drawPips(ctx, layout, state);
}

function drawControls(
  ctx: CanvasRenderingContext2D,
  layout: PenaltyLayout,
  state: PenaltyVisualState,
): void {
  if (state.phase === 'idle' || state.phase === 'finished' || state.paused) return;
  const bar = layout.controlBar;
  const fade = ctx.createLinearGradient(0, bar.y, 0, layout.h);
  fade.addColorStop(0, 'rgba(3, 9, 16, 0)');
  fade.addColorStop(0.45, 'rgba(3, 9, 16, 0.62)');
  fade.addColorStop(1, 'rgba(3, 9, 16, 0.86)');
  ctx.fillStyle = fade;
  ctx.fillRect(0, bar.y, layout.w, bar.h);

  if (state.phase === 'aiming') {
    layout.powerRects.forEach((rect, index) => {
      const level = POWER_LEVELS[index];
      if (!level) return;
      const selected = index === state.powerIndex;
      fillRoundRect(
        ctx,
        rect,
        10,
        selected ? 'rgba(251, 191, 36, 0.16)' : 'rgba(236, 246, 255, 0.05)',
      );
      strokeRoundRect(
        ctx,
        rect,
        10,
        selected ? 'rgba(251, 191, 36, 0.85)' : 'rgba(148, 196, 220, 0.18)',
        selected ? 1.6 : 1,
      );
      // Small power bars.
      setFont(ctx, clamp(rect.h * 0.36, 11, 14), 700);
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = selected ? C.gold : C.muted;
      ctx.fillText(level.label, rect.x + rect.w / 2 + 7, rect.y + rect.h / 2 + 0.5);
      const barX = rect.x + rect.w * 0.16;
      const barBase = rect.y + rect.h * 0.66;
      for (let step = 0; step < 3; step += 1) {
        const hFactor = 0.1 + step * 0.08;
        ctx.fillStyle =
          step <= index
            ? selected
              ? 'rgba(251, 191, 36, 0.9)'
              : 'rgba(226, 246, 255, 0.65)'
            : 'rgba(226, 246, 255, 0.18)';
        ctx.fillRect(barX + step * 3.4, barBase - rect.h * hFactor, 2.4, rect.h * hFactor);
      }
    });

    if (layout.w >= 560) {
      const first = layout.powerRects[0];
      const last = layout.powerRects[2];
      ctx.fillStyle = C.muted;
      setFont(ctx, 11.5, 600);
      ctx.textAlign = 'right';
      ctx.textBaseline = 'middle';
      if (first) ctx.fillText('射门力量', first.x - 14, bar.y + bar.h / 2);
      if (last) {
        ctx.textAlign = 'left';
        ctx.fillText('点击球门格射门 · 1 / 2 / 3 换力量', last.x + last.w + 14, bar.y + bar.h / 2);
      }
    }
    return;
  }

  if (state.phase === 'defending') {
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = C.white;
    setFont(ctx, clamp(bar.h * 0.34, 13, 17), 700);
    ctx.fillText('点击球门方向扑救', layout.w / 2, bar.y + bar.h * 0.42);
    ctx.fillStyle = C.muted;
    setFont(ctx, clamp(bar.h * 0.22, 10, 12), 500);
    ctx.fillText('猜对方向或相邻方向才能扑出点球', layout.w / 2, bar.y + bar.h * 0.74);
    return;
  }

  if (state.phase === 'shooting' || state.phase === 'saving') {
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = C.muted;
    setFont(ctx, 12, 600);
    ctx.fillText(
      state.phase === 'shooting' ? '球在飞向球门…' : '对手起脚…',
      layout.w / 2,
      bar.y + bar.h / 2,
    );
  }
}

function bannerPlacement(layout: PenaltyLayout): {
  mode: 'mid' | 'bar';
  fontSize: number;
  pillHeight: number;
  y: number;
} {
  const goalBottom = layout.goal.y + layout.goal.h;
  const shooterHeight = clamp(layout.goal.h * 0.44, 52, 112);
  const shooterHead = layout.shooterSpot.y - shooterHeight * 0.92;
  const fontSize = clamp(Math.min(layout.w, layout.h) * 0.034, 15, 26);
  const pillHeight = fontSize * 2.1;
  const gap = shooterHead - goalBottom;
  if (gap < pillHeight + 10) {
    // Short landscape stages have no room between the goal and the shooter, so the
    // outcome banner docks into the control bar instead of covering the action.
    return {
      mode: 'bar',
      fontSize: clamp(layout.controlBar.h * 0.4, 14, 20),
      pillHeight: clamp(layout.controlBar.h - 12, 26, 36),
      y: layout.controlBar.y + layout.controlBar.h / 2,
    };
  }
  return { mode: 'mid', fontSize, pillHeight, y: goalBottom + gap / 2 };
}

function drawBanner(
  ctx: CanvasRenderingContext2D,
  layout: PenaltyLayout,
  state: PenaltyVisualState,
): void {
  const banner = state.banner;
  if (!banner || state.phase === 'idle' || state.phase === 'finished' || state.paused) return;
  const place = bannerPlacement(layout);
  if (place.mode === 'bar' && state.phase !== 'result') return;
  const alpha = clamp(banner.life / 180, 0, 1);
  const age = banner.maxLife - banner.life;
  const pop = 0.88 + easeOutCubic(clamp(age / 160, 0, 1)) * 0.12;
  const color =
    banner.tone === 'good'
      ? C.mint
      : banner.tone === 'bad'
        ? C.coral
        : banner.tone === 'gold'
          ? C.gold
          : C.white;
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.translate(layout.w / 2, place.y);
  ctx.scale(pop, pop);
  setFont(ctx, place.fontSize, 800, layout.w - 56, banner.text);
  const textWidth = ctx.measureText(banner.text).width;
  const pill: Rect = {
    x: -textWidth / 2 - 20,
    y: -place.pillHeight / 2,
    w: textWidth + 40,
    h: place.pillHeight,
  };
  fillRoundRect(ctx, pill, pill.h / 2, 'rgba(3, 9, 16, 0.82)');
  strokeRoundRect(ctx, pill, pill.h / 2, `${color}66`, 1.2);
  ctx.fillStyle = color;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(banner.text, 0, 1);
  ctx.restore();
}

/* -------------------------------------------------------------------------- */
/* Overlays                                                                   */
/* -------------------------------------------------------------------------- */

function drawButton(
  ctx: CanvasRenderingContext2D,
  rect: Rect,
  label: string,
  primary: boolean,
  fontSize: number,
): void {
  if (primary) {
    const fill = ctx.createLinearGradient(rect.x, rect.y, rect.x, rect.y + rect.h);
    fill.addColorStop(0, '#fcd34d');
    fill.addColorStop(1, '#f59e0b');
    fillRoundRect(ctx, rect, 11, fill);
    strokeRoundRect(ctx, rect, 11, 'rgba(255, 244, 214, 0.75)', 1);
  } else {
    fillRoundRect(ctx, rect, 11, 'rgba(236, 246, 255, 0.06)');
    strokeRoundRect(ctx, rect, 11, 'rgba(148, 196, 220, 0.3)', 1);
  }
  ctx.fillStyle = primary ? C.buttonInk : C.white;
  setFont(ctx, fontSize, 700, rect.w - 20, label);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(label, rect.x + rect.w / 2, rect.y + rect.h / 2 + 0.5);
}

function drawPanel(ctx: CanvasRenderingContext2D, layout: PenaltyLayout): void {
  const panel = layout.panel;
  const fill = ctx.createLinearGradient(panel.x, panel.y, panel.x, panel.y + panel.h);
  fill.addColorStop(0, 'rgba(7, 19, 32, 0.96)');
  fill.addColorStop(1, 'rgba(3, 10, 18, 0.94)');
  fillRoundRect(ctx, panel, 18, fill);
  strokeRoundRect(ctx, panel, 18, C.borderStrong, 1);

  const glow = ctx.createLinearGradient(panel.x, panel.y, panel.x + panel.w, panel.y);
  glow.addColorStop(0, 'rgba(94, 234, 212, 0)');
  glow.addColorStop(0.5, 'rgba(94, 234, 212, 0.55)');
  glow.addColorStop(1, 'rgba(251, 191, 36, 0)');
  ctx.fillStyle = glow;
  ctx.fillRect(panel.x + 20, panel.y + 1, panel.w - 40, 2);
}

function drawStartOverlay(
  ctx: CanvasRenderingContext2D,
  layout: PenaltyLayout,
  state: PenaltyVisualState,
): void {
  const panel = layout.panel;
  const compactPanel = layout.compactPanel;
  ctx.fillStyle = 'rgba(2, 7, 13, 0.6)';
  ctx.fillRect(0, 0, layout.w, layout.h);
  drawPanel(ctx, layout);

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = C.white;
  setFont(ctx, compactPanel ? 22 : clamp(layout.w * 0.062, 22, 30), 800, panel.w - 40, '点球大战');
  ctx.fillText('点球大战', panel.x + panel.w / 2, panel.y + (compactPanel ? 30 : 40));

  ctx.fillStyle = C.muted;
  setFont(ctx, compactPanel ? 11 : 12, 500, panel.w - 44, '五轮互射 · 平局进入突然死亡');
  ctx.fillText(
    '五轮互射 · 平局进入突然死亡',
    panel.x + panel.w / 2,
    panel.y + (compactPanel ? 54 : 66),
  );

  ctx.fillStyle = C.dim;
  setFont(ctx, 10.5, 600);
  ctx.fillText('选择难度', panel.x + panel.w / 2, panel.y + (compactPanel ? 74 : 92));

  layout.difficultyRects.forEach((rect, index) => {
    const id = (['easy', 'normal', 'hard'] as const)[index];
    if (!id) return;
    const selected = state.selectedDifficulty === id;
    const label = id === 'easy' ? '简单' : id === 'normal' ? '普通' : '困难';
    fillRoundRect(
      ctx,
      rect,
      10,
      selected ? 'rgba(251, 191, 36, 0.92)' : 'rgba(236, 246, 255, 0.05)',
    );
    strokeRoundRect(
      ctx,
      rect,
      10,
      selected ? 'rgba(255, 240, 190, 0.9)' : 'rgba(148, 196, 220, 0.22)',
      selected ? 1.4 : 1,
    );
    ctx.fillStyle = selected ? C.buttonInk : C.white;
    setFont(ctx, 14.5, 700);
    ctx.textAlign = 'center';
    ctx.fillText(label, rect.x + rect.w / 2, rect.y + rect.h / 2 + 0.5);
  });

  const selectedConfig =
    state.selectedDifficulty === 'easy'
      ? '门将反应慢，对手容易失准'
      : state.selectedDifficulty === 'normal'
        ? '门将会读脚法，射手也懂找角度'
        : '门将预判精准，射手专攻死角';
  ctx.fillStyle = C.muted;
  setFont(ctx, compactPanel ? 11 : 11.5, 500, panel.w - 44, selectedConfig);
  ctx.fillText(selectedConfig, panel.x + panel.w / 2, panel.y + (compactPanel ? 144 : 170));

  ctx.fillStyle = C.white;
  const statsText = `生涯 ${state.stats.wins} 胜 · ${state.stats.losses} 负 · 最佳连胜 ${state.stats.bestStreak}`;
  setFont(ctx, compactPanel ? 11 : 11.5, 600, panel.w - 44, statsText);
  ctx.fillText(statsText, panel.x + panel.w / 2, panel.y + (compactPanel ? 164 : 194));

  ctx.fillStyle = C.dim;
  const bestText = `最佳表现：最大分差 ${state.stats.bestMargin} 球`;
  setFont(ctx, 10.5, 500, panel.w - 44, bestText);
  if (compactPanel) {
    ctx.fillText(bestText, panel.x + panel.w / 2, panel.y + 182);
    ctx.fillStyle = C.muted;
    setFont(ctx, 10.5, 500, panel.w - 44, '点击球门九宫格射门或扑救 · 方向键 + 空格也可');
    ctx.fillText(
      '点击球门九宫格射门或扑救 · 方向键 + 空格也可',
      panel.x + panel.w / 2,
      panel.y + 201,
    );
  } else {
    ctx.fillStyle = C.dim;
    setFont(ctx, 10.8, 500, panel.w - 44, '点击球门九宫格射门或扑救');
    ctx.fillText('点击球门九宫格射门或扑救', panel.x + panel.w / 2, panel.y + 220);
    ctx.fillText('方向键 + 空格同样可行', panel.x + panel.w / 2, panel.y + 240);
    ctx.fillText(bestText, panel.x + panel.w / 2, panel.y + 259);
  }

  drawButton(ctx, layout.startRect, '开始比赛', true, compactPanel ? 15 : 16);
}

function drawFinishedOverlay(
  ctx: CanvasRenderingContext2D,
  layout: PenaltyLayout,
  state: PenaltyVisualState,
): void {
  const finished = state.finished;
  if (!finished) return;
  const panel = layout.panel;
  const summary = finished.summary;
  const won = summary.result === 'win';
  const compactPanel = layout.compactPanel;

  ctx.fillStyle = 'rgba(2, 7, 13, 0.68)';
  ctx.fillRect(0, 0, layout.w, layout.h);
  drawPanel(ctx, layout);

  const titleY = panel.y + (compactPanel ? 28 : 42);
  const scoreY = panel.y + (compactPanel ? 58 : 82);
  const verdictY = panel.y + (compactPanel ? 82 : 108);
  const rowY = panel.y + (compactPanel ? 104 : 138);
  const recordY = panel.y + (compactPanel ? 126 : 182);
  const careerY = panel.y + (compactPanel ? 146 : 208);
  const hintY = panel.y + (compactPanel ? 166 : 230);

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = won ? C.gold : C.coral;
  setFont(
    ctx,
    compactPanel ? 20 : clamp(layout.w * 0.055, 20, 27),
    800,
    panel.w - 40,
    won ? '胜利！' : '惜败',
  );
  ctx.fillText(won ? '胜利！' : '惜败', panel.x + panel.w / 2, titleY);

  ctx.fillStyle = C.white;
  setFont(ctx, compactPanel ? 28 : 36, 800);
  ctx.fillText(`${summary.playerScore} : ${summary.aiScore}`, panel.x + panel.w / 2, scoreY);

  ctx.fillStyle = C.muted;
  setFont(ctx, compactPanel ? 10.5 : 11.5, 600);
  const context = summary.suddenDeath
    ? `突然死亡 · 第 ${Math.max(1, summary.rounds - REGULATION_ROUNDS)} 轮决出胜负`
    : summary.rounds < REGULATION_ROUNDS
      ? `五轮点球 · 第 ${summary.rounds} 轮提前锁定胜局`
      : `五轮点球 · 鏖战 ${summary.rounds} 轮`;
  ctx.fillText(context, panel.x + panel.w / 2, verdictY);

  const leftX = panel.x + 30;
  const rightX = panel.x + panel.w - 30;
  const rowSize = compactPanel ? 11 : 12;
  ctx.textAlign = 'left';
  ctx.fillStyle = C.muted;
  setFont(ctx, rowSize, 500);
  ctx.fillText(`进球 ${summary.playerScore} / 射门 ${summary.shots}`, leftX, rowY);
  ctx.fillStyle = C.muted;
  setFont(ctx, compactPanel ? 10.5 : 12, 500);
  ctx.fillText(`生涯 ${finished.stats.wins} 胜 · ${finished.stats.losses} 负`, leftX, careerY);
  ctx.textAlign = 'right';
  setFont(ctx, rowSize, 500);
  ctx.fillText(`扑救 ${summary.saves} / 面对 ${summary.faced}`, rightX, rowY);
  setFont(ctx, compactPanel ? 10.5 : 12, 500);
  ctx.fillText(
    compactPanel
      ? `最佳连胜 ${finished.stats.bestStreak} · 分差 ${finished.stats.bestMargin}`
      : `最佳连胜 ${finished.stats.bestStreak}`,
    rightX,
    careerY,
  );

  ctx.textAlign = 'center';
  if (finished.newStreakRecord) {
    ctx.fillStyle = C.gold;
    setFont(ctx, compactPanel ? 11.5 : 12.5, 700, panel.w - 44, '');
    ctx.fillText(
      `新纪录：连续 ${finished.stats.bestStreak} 场胜利！`,
      panel.x + panel.w / 2,
      recordY,
    );
  } else {
    ctx.fillStyle = C.dim;
    setFont(ctx, compactPanel ? 10.5 : 11.5, 500, panel.w - 44, '');
    ctx.fillText(
      summary.result === 'win' ? '保持连胜，继续挑战更高难度' : '再试一次，读准对手的脚法',
      panel.x + panel.w / 2,
      recordY,
    );
  }

  ctx.fillStyle = C.dim;
  setFont(ctx, 10.2, 500);
  ctx.fillText('空格 / 回车 再来一局', panel.x + panel.w / 2, hintY);

  drawButton(ctx, layout.againRect, '再来一局', true, compactPanel ? 15 : 16);
  drawButton(ctx, layout.changeDifficultyRect, '更换难度', false, compactPanel ? 12.5 : 13.5);
}

function drawPausedOverlay(ctx: CanvasRenderingContext2D, layout: PenaltyLayout): void {
  // The platform stage draws the pause dialog (icon, copy and resume button) above
  // the canvas, so the renderer only dims the frozen frame to complete the mask.
  ctx.fillStyle = 'rgba(2, 7, 13, 0.5)';
  ctx.fillRect(0, 0, layout.w, layout.h);
}

export function drawScene(
  ctx: CanvasRenderingContext2D,
  layout: PenaltyLayout,
  state: PenaltyVisualState,
): void {
  const { w, h } = layout;
  ctx.clearRect(0, 0, w, h);

  ctx.save();
  if (!state.reducedMotion && state.shake > 0.01) {
    const time = state.timeMs / 1000;
    ctx.translate(Math.sin(time * 47) * state.shake * 4, Math.cos(time * 39) * state.shake * 3);
  }

  drawSky(ctx, layout);
  drawStands(ctx, layout, state);
  drawFloodlights(ctx, layout);
  drawPitch(ctx, layout, state);
  drawGoalNet(ctx, layout, state);
  drawKeeper(ctx, layout, state);
  drawShooter(ctx, layout, state);
  drawAimPreview(ctx, layout, state);
  drawBall(ctx, layout, state);
  drawGoalFrame(ctx, layout);
  drawAimGrid(ctx, layout, state);
  drawParticles(ctx, state);

  if (state.flash > 0.01) {
    ctx.fillStyle = `rgba(255, 240, 190, ${0.22 * state.flash})`;
    ctx.fillRect(0, 0, w, h);
  }
  ctx.restore();

  drawHud(ctx, layout, state);
  drawControls(ctx, layout, state);
  drawBanner(ctx, layout, state);

  if (state.phase === 'idle') drawStartOverlay(ctx, layout, state);
  else if (state.phase === 'finished') drawFinishedOverlay(ctx, layout, state);
  if (state.paused) drawPausedOverlay(ctx, layout);
}
