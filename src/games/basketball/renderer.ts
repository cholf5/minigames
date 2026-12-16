/**
 * Canvas renderer for Basketball (投篮挑战).
 *
 * Original night-street presentation: painted concrete wall, mint neon accents, an
 * orange rim with a swaying net and a worn leather ball. Everything is drawn with
 * Canvas 2D and system fonts — no images, no external assets. The renderer is a pure
 * function of the layout plus the `VisualState` supplied by the game layer.
 */

import { createCourt, type Court, type CourtSpot, type EnginePhase, type Vec2 } from './engine';

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface BasketballLayout {
  w: number;
  h: number;
  dpr: number;
  unit: number;
  court: Court;
  portrait: boolean;
  compact: boolean;
  hudHeight: number;
  startRect: Rect;
  againRect: Rect;
  /** Pointer distance that maps to full power. */
  dragDistance: number;
}

export interface AimVisual {
  velocity: Vec2;
  /** 0..1 display power. */
  power: number;
  valid: boolean;
  /** Current pointer position in canvas space (null for keyboard aiming). */
  pointer: Vec2 | null;
  source: 'pointer' | 'keyboard';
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

export interface Floater {
  x: number;
  y: number;
  text: string;
  color: string;
  life: number;
  maxLife: number;
  big: boolean;
}

export interface BannerVisual {
  text: string;
  tone: 'info' | 'good' | 'swish' | 'record' | 'miss';
  life: number;
  maxLife: number;
}

export interface FinishedSummary {
  score: number;
  made: number;
  taken: number;
  bestCombo: number;
  best: number;
  newRecord: boolean;
}

export interface VisualState {
  phase: EnginePhase;
  timeRemaining: number;
  roundSeconds: number;
  score: number;
  combo: number;
  bestCombo: number;
  made: number;
  taken: number;
  best: number;
  ball: Vec2;
  ballSpin: number;
  spot: CourtSpot;
  aim: AimVisual | null;
  preview: readonly Vec2[];
  trail: readonly Vec2[];
  particles: readonly Particle[];
  floaters: readonly Floater[];
  banner: BannerVisual | null;
  flash: number;
  netKick: number;
  timeMs: number;
  reducedMotion: boolean;
  finished: FinishedSummary | null;
}

const FONT_FAMILY =
  'system-ui, "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif';

const C = {
  ink: '#050b13',
  wall0: '#050b13',
  wall1: '#081a28',
  wall2: '#0b2230',
  floor0: '#0b2c37',
  floor1: '#061018',
  mint: '#5eead4',
  mintDeep: '#14b8a6',
  // Alias used by the ball glow.
  teal: '#5eead4',
  gold: '#fbbf24',
  coral: '#fb7185',
  orange: '#f97316',
  orangeLight: '#ffc078',
  orangeDark: '#9a3412',
  ivory: '#f2f7ff',
  muted: '#8ea6bf',
  dim: 'rgba(142, 166, 191, 0.45)',
  panel: 'rgba(4, 10, 18, 0.62)',
  border: 'rgba(148, 196, 220, 0.2)',
  buttonInk: '#06232a',
} as const;

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function easeOutCubic(t: number): number {
  const value = clamp(t, 0, 1);
  return 1 - Math.pow(1 - value, 3);
}

function font(size: number, weight = 600): string {
  return `${weight} ${Math.max(1, Math.round(size))}px ${FONT_FAMILY}`;
}

function roundRect(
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

export function pointInRect(rect: Rect, x: number, y: number): boolean {
  return x >= rect.x && x <= rect.x + rect.w && y >= rect.y && y <= rect.y + rect.h;
}

export function computeLayout(width: number, height: number, dpr: number): BasketballLayout {
  const w = Math.max(1, width);
  const h = Math.max(1, height);
  const court = createCourt(w, h);
  const unit = court.unit;
  const portrait = w < h;
  const compact = h < 470;

  const buttonW = clamp(w * 0.56, 176, 320);
  const buttonH = clamp(56 * unit, 46, 62);
  const buttonY = Math.max(118, Math.min(h * 0.63, court.floorY - buttonH - 24));
  const buttonRect: Rect = {
    x: (w - buttonW) / 2,
    y: buttonY,
    w: buttonW,
    h: buttonH,
  };

  return {
    w,
    h,
    dpr,
    unit,
    court,
    portrait,
    compact,
    hudHeight: clamp(64 * unit, 58, 72),
    startRect: { ...buttonRect },
    againRect: { ...buttonRect },
    dragDistance: clamp(270 * unit, 140, 330),
  };
}

export function drawScene(
  ctx: CanvasRenderingContext2D,
  layout: BasketballLayout,
  state: VisualState,
): void {
  ctx.clearRect(0, 0, layout.w, layout.h);
  ctx.save();
  drawBackground(ctx, layout, state);
  drawFloor(ctx, layout, state);
  drawHoop(ctx, layout, state);
  drawPlayer(ctx, layout, state);
  drawAim(ctx, layout, state);
  drawTrail(ctx, layout, state);
  drawBall(ctx, layout, state);
  drawEffects(ctx, layout, state);
  drawHud(ctx, layout, state);
  drawBanner(ctx, layout, state);
  if (state.phase === 'idle' || state.phase === 'finished') drawOverlay(ctx, layout, state);
  ctx.restore();
}

/* ------------------------------------------------------------------ background */

function drawBackground(
  ctx: CanvasRenderingContext2D,
  layout: BasketballLayout,
  state: VisualState,
): void {
  const { court, w, h, unit } = layout;
  const floorY = court.floorY;

  const sky = ctx.createLinearGradient(0, 0, 0, floorY + 1);
  sky.addColorStop(0, C.wall0);
  sky.addColorStop(0.62, C.wall1);
  sky.addColorStop(1, C.wall2);
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, w, floorY + 1);

  const glow = ctx.createRadialGradient(
    court.hoop.x,
    court.hoop.y,
    0,
    court.hoop.x,
    court.hoop.y,
    Math.max(w, h) * 0.55,
  );
  glow.addColorStop(0, 'rgba(94, 234, 212, 0.13)');
  glow.addColorStop(0.55, 'rgba(94, 234, 212, 0.04)');
  glow.addColorStop(1, 'rgba(94, 234, 212, 0)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, w, floorY);

  ctx.save();
  ctx.beginPath();
  ctx.rect(0, 0, w, floorY);
  ctx.clip();

  // Light beams from the top.
  const beam = ctx.createLinearGradient(0, 0, 0, floorY);
  beam.addColorStop(0, 'rgba(180, 230, 255, 0.05)');
  beam.addColorStop(1, 'rgba(180, 230, 255, 0)');
  ctx.fillStyle = beam;
  ctx.beginPath();
  ctx.moveTo(w * 0.32, 0);
  ctx.lineTo(w * 0.46, 0);
  ctx.lineTo(w * 0.6, floorY);
  ctx.lineTo(w * 0.18, floorY);
  ctx.closePath();
  ctx.fill();

  // Large painted graffiti shapes.
  const lx = w * 0.12;
  const ly = h * 0.16;
  ctx.strokeStyle = 'rgba(94, 234, 212, 0.12)';
  ctx.lineWidth = 14 * unit;
  ctx.beginPath();
  ctx.arc(lx, ly, Math.min(w, h) * 0.16, 0, Math.PI * 2);
  ctx.stroke();
  ctx.strokeStyle = 'rgba(94, 234, 212, 0.08)';
  ctx.lineWidth = 2 * unit;
  ctx.beginPath();
  ctx.arc(lx, ly, Math.min(w, h) * 0.24, 0, Math.PI * 2);
  ctx.stroke();

  ctx.strokeStyle = 'rgba(251, 113, 133, 0.18)';
  ctx.lineWidth = 16 * unit;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(-20 * unit, h * 0.46);
  ctx.bezierCurveTo(w * 0.09, h * 0.36, w * 0.18, h * 0.53, w * 0.3, h * 0.43);
  ctx.stroke();

  ctx.fillStyle = 'rgba(251, 191, 36, 0.05)';
  ctx.beginPath();
  ctx.moveTo(w * 0.03, h * 0.5);
  ctx.lineTo(w * 0.16, h * 0.12);
  ctx.lineTo(w * 0.22, h * 0.12);
  ctx.lineTo(w * 0.09, h * 0.5);
  ctx.closePath();
  ctx.fill();

  // Concrete panel seams.
  ctx.strokeStyle = 'rgba(160, 200, 225, 0.045)';
  ctx.lineWidth = Math.max(1, unit);
  const gap = 96 * unit;
  for (let x = gap; x < w; x += gap) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, floorY);
    ctx.stroke();
  }
  for (let y = gap; y < floorY; y += gap) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(w, y);
    ctx.stroke();
  }

  // A few painted stars / dashes.
  ctx.fillStyle = 'rgba(242, 247, 255, 0.1)';
  for (let index = 0; index < 7; index += 1) {
    const x = w * (0.08 + index * 0.13);
    const y = h * (0.09 + (index % 3) * 0.035);
    ctx.beginPath();
    ctx.arc(x, y, (1.4 + (index % 3)) * unit, 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.restore();

  // Dark vignette around the wall corners.
  const vignette = ctx.createRadialGradient(
    w * 0.5,
    h * 0.42,
    Math.min(w, h) * 0.2,
    w * 0.5,
    h * 0.42,
    Math.max(w, h) * 0.78,
  );
  vignette.addColorStop(0, 'rgba(2, 6, 12, 0)');
  vignette.addColorStop(1, 'rgba(2, 6, 12, 0.62)');
  ctx.fillStyle = vignette;
  ctx.fillRect(0, 0, w, h);

  // A gentle flash on a made basket.
  if (state.flash > 0 && !state.reducedMotion) {
    const flash = ctx.createRadialGradient(
      court.hoop.x,
      court.hoop.y,
      0,
      court.hoop.x,
      court.hoop.y,
      Math.max(w, h) * 0.5,
    );
    flash.addColorStop(0, `rgba(251, 191, 36, ${0.22 * state.flash})`);
    flash.addColorStop(1, 'rgba(251, 191, 36, 0)');
    ctx.fillStyle = flash;
    ctx.fillRect(0, 0, w, h);
  }
}

function drawFloor(
  ctx: CanvasRenderingContext2D,
  layout: BasketballLayout,
  state: VisualState,
): void {
  const { court, w, h, unit } = layout;
  const floorY = court.floorY;

  const floor = ctx.createLinearGradient(0, floorY, 0, h);
  floor.addColorStop(0, C.floor0);
  floor.addColorStop(1, C.floor1);
  ctx.fillStyle = floor;
  ctx.fillRect(0, floorY, w, h - floorY);

  ctx.fillStyle = 'rgba(94, 234, 212, 0.1)';
  ctx.fillRect(0, floorY, w, 2 * unit);
  ctx.fillStyle = 'rgba(2, 8, 14, 0.55)';
  ctx.fillRect(0, floorY + 4 * unit, w, 8 * unit);

  // A soft pool of light under the hoop.
  const light = ctx.createRadialGradient(
    court.hoop.x,
    floorY + 18 * unit,
    0,
    court.hoop.x,
    floorY + 18 * unit,
    w * 0.34,
  );
  light.addColorStop(0, `rgba(94, 234, 212, ${state.reducedMotion ? 0.08 : 0.12})`);
  light.addColorStop(1, 'rgba(94, 234, 212, 0)');
  ctx.fillStyle = light;
  ctx.fillRect(0, floorY, w, h - floorY);

  // Three-point marker.
  const lineX = court.hoop.x - court.threePointDistance;
  if (lineX > 0 && lineX < w) {
    ctx.strokeStyle = 'rgba(94, 234, 212, 0.34)';
    ctx.lineWidth = Math.max(1.5, 2 * unit);
    ctx.beginPath();
    ctx.moveTo(lineX, floorY + 8 * unit);
    ctx.lineTo(lineX, h);
    ctx.stroke();
    ctx.fillStyle = 'rgba(94, 234, 212, 0.5)';
    ctx.font = font(clamp(10 * unit, 9, 12), 700);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('3', lineX + 10 * unit, floorY + 18 * unit);
  }

  // Floor depth streaks.
  ctx.strokeStyle = 'rgba(180, 220, 235, 0.07)';
  ctx.lineWidth = Math.max(1, unit);
  for (let index = 0; index < 5; index += 1) {
    const x = w * (0.08 + index * 0.2);
    ctx.beginPath();
    ctx.moveTo(x, floorY + 10 * unit);
    ctx.lineTo(x - 24 * unit, h);
    ctx.stroke();
  }
}

/* ----------------------------------------------------------------------- hoop */

function drawHoop(
  ctx: CanvasRenderingContext2D,
  layout: BasketballLayout,
  state: VisualState,
): void {
  const { court, unit } = layout;
  const hoop = court.hoop;
  const floorY = court.floorY;
  const poleX = Math.min(court.width - 12 * unit, hoop.boardX + 64 * unit);
  const poleTop = hoop.boardTop + 30 * unit;

  // Support pole and base.
  ctx.strokeStyle = '#12222f';
  ctx.lineWidth = 11 * unit;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(poleX, floorY - 2);
  ctx.lineTo(poleX, poleTop);
  ctx.stroke();

  ctx.strokeStyle = 'rgba(94, 234, 212, 0.18)';
  ctx.lineWidth = 2 * unit;
  ctx.beginPath();
  ctx.moveTo(poleX - 4 * unit, floorY - 8 * unit);
  ctx.lineTo(poleX - 4 * unit, poleTop + 4 * unit);
  ctx.stroke();

  ctx.fillStyle = '#0d1c28';
  ctx.beginPath();
  ctx.moveTo(poleX - 18 * unit, floorY);
  ctx.lineTo(poleX + 18 * unit, floorY);
  ctx.lineTo(poleX + 11 * unit, floorY - 30 * unit);
  ctx.lineTo(poleX - 11 * unit, floorY - 30 * unit);
  ctx.closePath();
  ctx.fill();

  // Support arm toward the board.
  ctx.strokeStyle = '#162b3a';
  ctx.lineWidth = 7 * unit;
  ctx.beginPath();
  ctx.moveTo(poleX, poleTop);
  ctx.lineTo(hoop.boardX + hoop.boardThickness / 2, poleTop);
  ctx.stroke();

  // Backboard (seen edge-on, with a bright frame).
  const boardGrad = ctx.createLinearGradient(
    hoop.boardX,
    hoop.boardTop,
    hoop.boardX + hoop.boardThickness,
    hoop.boardBottom,
  );
  boardGrad.addColorStop(0, 'rgba(214, 246, 255, 0.32)');
  boardGrad.addColorStop(0.5, 'rgba(120, 200, 220, 0.12)');
  boardGrad.addColorStop(1, 'rgba(94, 234, 212, 0.06)');
  roundRect(
    ctx,
    hoop.boardX,
    hoop.boardTop,
    hoop.boardThickness,
    hoop.boardBottom - hoop.boardTop,
    hoop.boardThickness / 2,
  );
  ctx.fillStyle = boardGrad;
  ctx.fill();
  ctx.strokeStyle = 'rgba(200, 240, 255, 0.6)';
  ctx.lineWidth = Math.max(1.2, 1.5 * unit);
  ctx.stroke();

  ctx.strokeStyle = 'rgba(94, 234, 212, 0.5)';
  ctx.lineWidth = 2 * unit;
  ctx.beginPath();
  ctx.moveTo(hoop.boardX + 1 * unit, hoop.boardTop + 6 * unit);
  ctx.lineTo(hoop.boardX + 1 * unit, hoop.boardBottom - 6 * unit);
  ctx.stroke();

  // Mounting bracket between board and rim.
  ctx.strokeStyle = 'rgba(190, 232, 250, 0.4)';
  ctx.lineWidth = 3 * unit;
  ctx.beginPath();
  ctx.moveTo(hoop.boardX, hoop.y - 22 * unit);
  ctx.lineTo(hoop.boardX - 10 * unit, hoop.y);
  ctx.stroke();

  // Net, swaying after a make.
  drawNet(ctx, layout, state);

  // Rim.
  const half = hoop.rimWidth / 2;
  ctx.save();
  if (state.netKick > 0.03 && !state.reducedMotion) {
    ctx.shadowColor = 'rgba(251, 191, 36, 0.65)';
    ctx.shadowBlur = 20 * unit * state.netKick;
  }
  ctx.strokeStyle = C.orange;
  ctx.lineWidth = Math.max(3, 6 * unit);
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(hoop.x - half, hoop.y);
  ctx.lineTo(hoop.x + half, hoop.y);
  ctx.stroke();
  ctx.strokeStyle = 'rgba(255, 192, 120, 0.8)';
  ctx.lineWidth = Math.max(1, 1.8 * unit);
  ctx.beginPath();
  ctx.moveTo(hoop.x - half + 2 * unit, hoop.y - 2 * unit);
  ctx.lineTo(hoop.x + half - 2 * unit, hoop.y - 2 * unit);
  ctx.stroke();
  ctx.fillStyle = '#fb923c';
  ctx.beginPath();
  ctx.arc(hoop.x - half, hoop.y, Math.max(2, 3.2 * unit), 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function drawNet(
  ctx: CanvasRenderingContext2D,
  layout: BasketballLayout,
  state: VisualState,
): void {
  const { court, unit } = layout;
  const hoop = court.hoop;
  const half = hoop.rimWidth / 2;
  const bottomY = hoop.y + hoop.netLength;
  const swayAmount = state.reducedMotion ? 0 : Math.sin(state.timeMs / 62) * state.netKick;
  const sway = swayAmount * 9 * unit;

  ctx.strokeStyle = 'rgba(230, 245, 255, 0.52)';
  ctx.lineWidth = Math.max(0.8, 1.3 * unit);

  const columns = 6;
  const topXs: number[] = [];
  const bottomXs: number[] = [];
  for (let index = 0; index <= columns; index += 1) {
    const t = index / columns;
    const topX = hoop.x - half + hoop.rimWidth * t;
    topXs.push(topX);
    bottomXs.push(lerp(hoop.x - half * 0.62, hoop.x + half * 0.62, t));
  }

  for (let index = 0; index <= columns; index += 1) {
    const topX = topXs[index] ?? hoop.x;
    const bottomX = bottomXs[index] ?? hoop.x;
    ctx.beginPath();
    ctx.moveTo(topX, hoop.y);
    ctx.quadraticCurveTo(
      lerp(topX, bottomX, 0.5) + sway * 0.4,
      lerp(hoop.y, bottomY, 0.55),
      bottomX + sway,
      bottomY,
    );
    ctx.stroke();
  }

  for (let row = 1; row <= 3; row += 1) {
    const t = row / 4;
    const y = lerp(hoop.y, bottomY, t);
    const rowSway = sway * t;
    ctx.beginPath();
    for (let index = 0; index <= columns; index += 1) {
      const topX = topXs[index] ?? hoop.x;
      const bottomX = bottomXs[index] ?? hoop.x;
      const x = lerp(topX, bottomX, t) + rowSway;
      if (index === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();
  }
}

/* --------------------------------------------------------------------- player */

function drawPlayer(
  ctx: CanvasRenderingContext2D,
  layout: BasketballLayout,
  state: VisualState,
): void {
  const { court, unit } = layout;
  const spot = state.spot;
  const feetY = court.floorY - 2 * unit;
  const height = clamp((feetY - spot.y) * 1.95, 70 * unit, court.height * 0.36);
  const x = spot.x;
  const headR = height * 0.085;
  const headY = feetY - height + headR;
  const shoulderY = feetY - height * 0.8;
  const hipY = feetY - height * 0.46;

  // Shadow.
  ctx.fillStyle = 'rgba(2, 7, 12, 0.55)';
  ctx.beginPath();
  ctx.ellipse(x + 4 * unit, feetY + 1 * unit, height * 0.26, height * 0.055, 0, 0, Math.PI * 2);
  ctx.fill();

  ctx.save();
  ctx.strokeStyle = 'rgba(8, 16, 26, 0.96)';
  ctx.fillStyle = 'rgba(8, 16, 26, 0.96)';
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  // Legs.
  ctx.lineWidth = Math.max(3, 9 * unit);
  ctx.beginPath();
  ctx.moveTo(x, hipY);
  ctx.lineTo(x - 10 * unit, feetY);
  ctx.moveTo(x, hipY);
  ctx.lineTo(x + 11 * unit, feetY);
  ctx.stroke();

  // Torso.
  ctx.lineWidth = Math.max(4, 16 * unit);
  ctx.beginPath();
  ctx.moveTo(x, shoulderY);
  ctx.lineTo(x, hipY);
  ctx.stroke();

  // Head.
  ctx.beginPath();
  ctx.arc(x, headY, headR, 0, Math.PI * 2);
  ctx.fill();

  // Raised shooting arm toward the ball.
  ctx.lineWidth = Math.max(2, 6 * unit);
  ctx.beginPath();
  ctx.moveTo(x + 2 * unit, shoulderY + 2 * unit);
  ctx.quadraticCurveTo(
    x + 20 * unit,
    shoulderY - height * 0.06,
    spot.x + 3 * unit,
    Math.max(spot.y + 2 * unit, shoulderY),
  );
  ctx.stroke();

  // Off arm.
  ctx.lineWidth = Math.max(2, 5 * unit);
  ctx.beginPath();
  ctx.moveTo(x - 2 * unit, shoulderY + 3 * unit);
  ctx.quadraticCurveTo(x - 16 * unit, hipY - height * 0.05, x - 9 * unit, hipY + 2 * unit);
  ctx.stroke();

  // Neon rim light along the shoulder.
  ctx.strokeStyle = 'rgba(94, 234, 212, 0.3)';
  ctx.lineWidth = Math.max(1, 1.6 * unit);
  ctx.beginPath();
  ctx.moveTo(x - 4 * unit, shoulderY + 4 * unit);
  ctx.lineTo(x - 5 * unit, hipY);
  ctx.stroke();

  ctx.restore();
}

/* ------------------------------------------------------------------- shooting */

function powerColor(power: number): string {
  if (power < 0.45) return C.mint;
  if (power < 0.78) return C.gold;
  return C.coral;
}

function drawAim(
  ctx: CanvasRenderingContext2D,
  layout: BasketballLayout,
  state: VisualState,
): void {
  if (state.phase !== 'aiming' || !state.aim) return;
  const { court, unit } = layout;
  const aim = state.aim;
  const ball = state.ball;
  const radius = court.ballRadius;
  const color = powerColor(aim.power);

  // Drag guide to the pointer.
  if (aim.pointer) {
    ctx.save();
    ctx.strokeStyle = 'rgba(180, 215, 235, 0.28)';
    ctx.lineWidth = Math.max(1, 1.2 * unit);
    ctx.setLineDash([3 * unit, 6 * unit]);
    ctx.beginPath();
    ctx.moveTo(ball.x, ball.y);
    ctx.lineTo(aim.pointer.x, aim.pointer.y);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.strokeStyle = 'rgba(180, 215, 235, 0.5)';
    ctx.lineWidth = Math.max(1, 1.4 * unit);
    ctx.beginPath();
    ctx.arc(aim.pointer.x, aim.pointer.y, 4 * unit, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }

  if (!aim.valid || state.preview.length < 2) {
    ctx.strokeStyle = 'rgba(251, 113, 133, 0.55)';
    ctx.lineWidth = Math.max(1, 1.6 * unit);
    ctx.setLineDash([4 * unit, 5 * unit]);
    ctx.beginPath();
    ctx.arc(ball.x, ball.y, radius + 10 * unit, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);
    return;
  }

  // Dotted parabola.
  ctx.save();
  ctx.strokeStyle = color;
  ctx.globalAlpha = 0.72;
  ctx.lineWidth = Math.max(1.2, 2 * unit);
  ctx.setLineDash([2 * unit, 7 * unit]);
  ctx.beginPath();
  const points = state.preview;
  ctx.moveTo(points[0]?.x ?? ball.x, points[0]?.y ?? ball.y);
  for (let index = 1; index < points.length; index += 1) {
    const point = points[index];
    if (point) ctx.lineTo(point.x, point.y);
  }
  ctx.stroke();
  ctx.setLineDash([]);

  // Spark at the predicted landing point.
  const last = points[points.length - 1];
  if (last) {
    ctx.globalAlpha = 0.5;
    const markerY = Math.min(last.y, court.floorY - 2 * unit);
    ctx.strokeStyle = color;
    ctx.lineWidth = Math.max(1, 1.4 * unit);
    ctx.beginPath();
    ctx.ellipse(last.x, markerY, 10 * unit, 4 * unit, 0, 0, Math.PI * 2);
    ctx.stroke();
  }
  ctx.restore();

  // Power ring around the ball.
  const ringRadius = radius + 10 * unit;
  ctx.save();
  ctx.strokeStyle = 'rgba(242, 247, 255, 0.2)';
  ctx.lineWidth = Math.max(2, 3.4 * unit);
  ctx.beginPath();
  ctx.arc(ball.x, ball.y, ringRadius, 0, Math.PI * 2);
  ctx.stroke();

  const start = -Math.PI / 2;
  const end = start + Math.PI * 2 * clamp(aim.power, 0, 1);
  ctx.strokeStyle = color;
  ctx.lineWidth = Math.max(2, 3.4 * unit);
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.arc(ball.x, ball.y, ringRadius, start, end);
  ctx.stroke();
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.arc(
    ball.x + Math.cos(end) * ringRadius,
    ball.y + Math.sin(end) * ringRadius,
    Math.max(1.5, 2.4 * unit),
    0,
    Math.PI * 2,
  );
  ctx.fill();

  ctx.fillStyle = color;
  ctx.font = font(clamp(11 * unit, 10, 14), 700);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(`${Math.round(aim.power * 100)}%`, ball.x, ball.y - ringRadius - 10 * unit);
  ctx.restore();
}

function drawTrail(
  ctx: CanvasRenderingContext2D,
  layout: BasketballLayout,
  state: VisualState,
): void {
  if (state.trail.length === 0 || state.reducedMotion) return;
  const radius = layout.court.ballRadius;
  ctx.save();
  for (let index = 0; index < state.trail.length; index += 1) {
    const point = state.trail[index];
    if (!point) continue;
    const t = (index + 1) / state.trail.length;
    ctx.globalAlpha = 0.12 * t;
    ctx.fillStyle = C.orangeLight;
    ctx.beginPath();
    ctx.arc(point.x, point.y, radius * (0.32 + 0.52 * t), 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

function drawBall(
  ctx: CanvasRenderingContext2D,
  layout: BasketballLayout,
  state: VisualState,
): void {
  const { court, unit } = layout;
  const ball = state.ball;
  const radius = court.ballRadius;

  // Shadow on the floor.
  const heightAbove = Math.max(0, court.floorY - ball.y);
  const shadowT = clamp(1 - heightAbove / (court.height * 0.7), 0.18, 1);
  ctx.fillStyle = `rgba(2, 7, 12, ${0.4 * shadowT})`;
  ctx.beginPath();
  ctx.ellipse(
    ball.x,
    court.floorY - 1 * unit,
    radius * (0.7 + 0.9 * shadowT),
    radius * 0.22 * shadowT,
    0,
    0,
    Math.PI * 2,
  );
  ctx.fill();

  ctx.save();
  ctx.translate(ball.x, ball.y);
  ctx.rotate(state.ballSpin);

  const sphere = ctx.createRadialGradient(
    -radius * 0.36,
    -radius * 0.42,
    radius * 0.15,
    0,
    0,
    radius * 1.08,
  );
  sphere.addColorStop(0, '#ffd2a1');
  sphere.addColorStop(0.38, C.orangeLight);
  sphere.addColorStop(0.7, C.orange);
  sphere.addColorStop(1, C.orangeDark);
  ctx.fillStyle = sphere;
  ctx.beginPath();
  ctx.arc(0, 0, radius, 0, Math.PI * 2);
  ctx.fill();

  // Seams.
  ctx.save();
  ctx.beginPath();
  ctx.arc(0, 0, radius * 0.985, 0, Math.PI * 2);
  ctx.clip();
  ctx.strokeStyle = 'rgba(92, 30, 10, 0.85)';
  ctx.lineWidth = Math.max(1, radius * 0.075);
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(-radius, 0);
  ctx.quadraticCurveTo(0, -radius * 0.12, radius, 0);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(0, -radius);
  ctx.quadraticCurveTo(radius * 0.16, 0, 0, radius);
  ctx.stroke();
  ctx.beginPath();
  ctx.ellipse(-radius * 0.44, 0, radius * 0.34, radius, 0, 0, Math.PI * 2);
  ctx.stroke();
  ctx.beginPath();
  ctx.ellipse(radius * 0.44, 0, radius * 0.34, radius, 0, 0, Math.PI * 2);
  ctx.stroke();
  ctx.restore();

  // Highlight.
  ctx.fillStyle = 'rgba(255, 238, 214, 0.35)';
  ctx.beginPath();
  ctx.ellipse(-radius * 0.34, -radius * 0.4, radius * 0.26, radius * 0.15, -0.7, 0, Math.PI * 2);
  ctx.fill();

  ctx.restore();

  // Glow while the ball is in the air.
  if (state.phase === 'shooting' && !state.reducedMotion) {
    ctx.save();
    ctx.strokeStyle = 'rgba(251, 191, 36, 0.12)';
    ctx.lineWidth = 3 * unit;
    ctx.beginPath();
    ctx.arc(ball.x, ball.y, radius + 4 * unit, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }
}

/* -------------------------------------------------------------------- effects */

function drawEffects(
  ctx: CanvasRenderingContext2D,
  layout: BasketballLayout,
  state: VisualState,
): void {
  const { unit } = layout;
  for (const particle of state.particles) {
    const alpha = clamp(particle.life / particle.maxLife, 0, 1);
    ctx.globalAlpha = alpha;
    ctx.fillStyle = particle.color;
    ctx.beginPath();
    ctx.arc(particle.x, particle.y, particle.size * (0.5 + alpha * 0.6), 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  for (const floater of state.floaters) {
    const progress = 1 - floater.life / floater.maxLife;
    const alpha = clamp(floater.life / (floater.maxLife * 0.4), 0, 1);
    ctx.globalAlpha = alpha;
    ctx.fillStyle = floater.color;
    ctx.font = font(floater.big ? clamp(24 * unit, 19, 30) : clamp(15 * unit, 11, 18), 800);
    ctx.shadowColor = 'rgba(0, 0, 0, 0.45)';
    ctx.shadowBlur = 6 * unit;
    ctx.fillText(floater.text, floater.x, floater.y - progress * 34 * unit);
    ctx.shadowBlur = 0;
  }
  ctx.globalAlpha = 1;
}

/* ------------------------------------------------------------------------ hud */

function drawHud(
  ctx: CanvasRenderingContext2D,
  layout: BasketballLayout,
  state: VisualState,
): void {
  const { w, unit } = layout;
  const barH = layout.hudHeight;
  const lowTime = state.phase === 'aiming' || state.phase === 'shooting';

  const scrim = ctx.createLinearGradient(0, 0, 0, barH + 18 * unit);
  scrim.addColorStop(0, 'rgba(3, 8, 15, 0.82)');
  scrim.addColorStop(0.7, 'rgba(3, 8, 15, 0.45)');
  scrim.addColorStop(1, 'rgba(3, 8, 15, 0)');
  ctx.fillStyle = scrim;
  ctx.fillRect(0, 0, w, barH + 18 * unit);

  ctx.strokeStyle = 'rgba(148, 196, 220, 0.14)';
  ctx.lineWidth = Math.max(1, unit);
  ctx.beginPath();
  ctx.moveTo(12, barH - 2);
  ctx.lineTo(w - 12, barH - 2);
  ctx.stroke();

  const labelSize = clamp(10 * unit, 9, 12);
  const valueSize = clamp(25 * unit, 19, 30);
  const pad = clamp(16 * unit, 12, 22);
  const labelY = clamp(14 * unit, 12, 18);
  const valueY = labelY + valueSize * 0.98;
  const timeLeft = Math.max(0, state.timeRemaining);
  const urgent = timeLeft <= 10 && lowTime;
  const pulse = urgent && !state.reducedMotion ? 0.72 + Math.sin(state.timeMs / 160) * 0.28 : 1;

  ctx.textBaseline = 'alphabetic';

  // Time.
  ctx.textAlign = 'left';
  ctx.fillStyle = C.muted;
  ctx.font = font(labelSize, 600);
  ctx.fillText('剩余', pad, labelY);
  ctx.fillStyle = urgent ? C.coral : C.ivory;
  ctx.globalAlpha = pulse;
  ctx.font = font(valueSize, 800);
  ctx.fillText(timeLeft.toFixed(1), pad, valueY);
  ctx.globalAlpha = 1;
  const timeWidth = ctx.measureText(timeLeft.toFixed(1)).width;
  ctx.fillStyle = C.muted;
  ctx.font = font(labelSize, 600);
  ctx.fillText('s', pad + timeWidth + 3 * unit, valueY);

  const timerBarW = clamp(w * 0.26, 66, 180);
  const timerBarY = barH - 8 * unit;
  const fraction = clamp(timeLeft / Math.max(0.001, state.roundSeconds), 0, 1);
  roundRect(ctx, pad, timerBarY, timerBarW, 4 * unit, 2 * unit);
  ctx.fillStyle = 'rgba(242, 247, 255, 0.14)';
  ctx.fill();
  roundRect(ctx, pad, timerBarY, Math.max(2, timerBarW * fraction), 4 * unit, 2 * unit);
  ctx.fillStyle = urgent ? C.coral : fraction < 0.35 ? C.gold : C.mint;
  ctx.fill();

  // Score.
  const cx = w * 0.5;
  ctx.textAlign = 'center';
  ctx.fillStyle = C.muted;
  ctx.font = font(labelSize, 600);
  ctx.fillText('得分', cx, labelY);
  ctx.fillStyle = C.ivory;
  ctx.font = font(valueSize + 2 * unit, 800);
  ctx.fillText(String(state.score), cx, valueY);

  // Best.
  ctx.textAlign = 'right';
  ctx.fillStyle = C.muted;
  ctx.font = font(labelSize, 600);
  ctx.fillText('最高', w - pad, labelY);
  ctx.fillStyle = state.best > 0 ? C.gold : C.ivory;
  ctx.font = font(valueSize - 4 * unit, 700);
  ctx.fillText(String(state.best), w - pad, valueY);

  // Combo pill.
  if (state.combo >= 2) {
    const text = `连击 ×${state.combo}`;
    const comboSize = clamp(13 * unit, 11, 16);
    ctx.font = font(comboSize, 800);
    const textW = ctx.measureText(text).width;
    const pillW = textW + 22 * unit;
    const pillH = clamp(24 * unit, 22, 30);
    const pillX = cx - pillW / 2;
    const pillY = barH + 8 * unit;
    roundRect(ctx, pillX, pillY, pillW, pillH, pillH / 2);
    ctx.fillStyle = 'rgba(20, 184, 166, 0.18)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(94, 234, 212, 0.5)';
    ctx.lineWidth = Math.max(1, unit);
    ctx.stroke();
    ctx.fillStyle = C.mint;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = font(comboSize, 800);
    ctx.fillText(text, cx, pillY + pillH / 2 + 0.5 * unit);
    ctx.textBaseline = 'alphabetic';
  }
}

/* --------------------------------------------------------------------- banner */

function drawBanner(
  ctx: CanvasRenderingContext2D,
  layout: BasketballLayout,
  state: VisualState,
): void {
  const banner = state.banner;
  if (!banner || banner.life <= 0) return;
  const { w, h, unit } = layout;
  const progress = 1 - banner.life / banner.maxLife;
  const appear = Math.min(1, progress / 0.16);
  const fade = Math.min(1, banner.life / (banner.maxLife * 0.3));
  const scale = 0.82 + easeOutCubic(appear) * 0.18;
  const alpha = Math.min(appear, fade);

  const toneColor =
    banner.tone === 'swish'
      ? C.mint
      : banner.tone === 'record'
        ? C.gold
        : banner.tone === 'good'
          ? C.gold
          : banner.tone === 'miss'
            ? C.coral
            : C.ivory;

  const y = Math.max(layout.hudHeight + 54 * unit, h * 0.28);
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.translate(w / 2, y);
  ctx.scale(scale, scale);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = font(clamp(30 * unit, 24, 46), 900);
  ctx.fillStyle = toneColor;
  ctx.shadowColor = toneColor;
  ctx.shadowBlur = state.reducedMotion ? 0 : 18 * unit;
  ctx.fillText(banner.text, 0, 0);
  ctx.restore();
}

/* -------------------------------------------------------------------- overlay */

function drawOverlay(
  ctx: CanvasRenderingContext2D,
  layout: BasketballLayout,
  state: VisualState,
): void {
  const { w, h, unit } = layout;
  const finished = state.phase === 'finished';
  const summary = state.finished;

  ctx.save();
  const veil = ctx.createLinearGradient(0, 0, 0, h);
  veil.addColorStop(0, 'rgba(3, 7, 13, 0.62)');
  veil.addColorStop(0.55, 'rgba(3, 7, 13, 0.72)');
  veil.addColorStop(1, 'rgba(3, 7, 13, 0.55)');
  ctx.fillStyle = veil;
  ctx.fillRect(0, 0, w, h);

  const cx = w / 2;
  const titleY = h * (finished ? (layout.compact ? 0.22 : 0.26) : layout.compact ? 0.26 : 0.31);
  const titleSize = clamp(38 * unit, 30, 54);

  if (!finished && !layout.compact) {
    // Floating ball mark above the title.
    const iconY = titleY - 54 * unit;
    const iconR = 20 * unit;
    const spin = state.reducedMotion ? -0.3 : state.timeMs / 2400;
    ctx.save();
    ctx.translate(cx, iconY);
    ctx.rotate(spin);
    const mark = ctx.createRadialGradient(-iconR * 0.3, -iconR * 0.4, iconR * 0.2, 0, 0, iconR);
    mark.addColorStop(0, '#ffd2a1');
    mark.addColorStop(0.6, C.orange);
    mark.addColorStop(1, C.orangeDark);
    ctx.fillStyle = mark;
    ctx.beginPath();
    ctx.arc(0, 0, iconR, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = 'rgba(92, 30, 10, 0.8)';
    ctx.lineWidth = Math.max(1, iconR * 0.09);
    ctx.beginPath();
    ctx.moveTo(-iconR, 0);
    ctx.quadraticCurveTo(0, -iconR * 0.16, iconR, 0);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(0, -iconR);
    ctx.quadraticCurveTo(iconR * 0.18, 0, 0, iconR);
    ctx.stroke();
    ctx.restore();
  }

  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = C.ivory;
  ctx.font = font(titleSize, 900);
  ctx.fillText(finished ? '时间到' : '投篮挑战', cx, titleY);

  if (!finished) {
    ctx.fillStyle = C.mint;
    ctx.font = font(clamp(15 * unit, 12, 18), 700);
    ctx.fillText('60 秒街球三分雨', cx, titleY + 30 * unit);

    if (state.best > 0) {
      ctx.fillStyle = C.gold;
      ctx.font = font(clamp(13 * unit, 11, 16), 700);
      ctx.fillText(`历史最高 ${state.best} 分`, cx, titleY + 56 * unit);
    }

    ctx.fillStyle = C.muted;
    ctx.font = font(clamp(12.5 * unit, 11, 15), 500);
    ctx.fillText('按住球场，朝篮筐拖动后松手', cx, titleY + 88 * unit);
    ctx.fillText('拖得越远力量越大 · 空心入网额外加分', cx, titleY + 108 * unit);

    drawButton(ctx, layout.startRect, '开始比赛', layout.unit);

    ctx.fillStyle = C.dim;
    ctx.font = font(clamp(11 * unit, 9.5, 13), 500);
    ctx.fillText(
      '空格开始 · 方向键瞄准 · Enter 投篮',
      cx,
      layout.startRect.y + layout.startRect.h + 26 * unit,
    );
  } else if (summary) {
    const scoreY = titleY + 46 * unit;
    ctx.fillStyle = C.gold;
    ctx.font = font(clamp(44 * unit, 34, 62), 900);
    ctx.fillText(String(summary.score), cx, scoreY);
    ctx.fillStyle = C.muted;
    ctx.font = font(clamp(12 * unit, 10, 14), 600);
    ctx.fillText('分', cx, scoreY + 20 * unit);

    if (summary.newRecord) {
      const badgeW = 78 * unit;
      const badgeH = 22 * unit;
      const badgeY = scoreY + 32 * unit;
      roundRect(ctx, cx - badgeW / 2, badgeY, badgeW, badgeH, badgeH / 2);
      ctx.fillStyle = 'rgba(251, 191, 36, 0.16)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(251, 191, 36, 0.6)';
      ctx.lineWidth = Math.max(1, unit);
      ctx.stroke();
      ctx.fillStyle = C.gold;
      ctx.font = font(clamp(11 * unit, 9.5, 13), 800);
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('新纪录！', cx, badgeY + badgeH / 2 + 0.5 * unit);
      ctx.textBaseline = 'alphabetic';
    }

    const statY = scoreY + (summary.newRecord ? 88 : 66) * unit;
    ctx.fillStyle = C.ivory;
    ctx.font = font(clamp(13 * unit, 11, 16), 600);
    ctx.fillText(
      `命中 ${summary.made} / ${summary.taken}    最佳连击 ×${summary.bestCombo}`,
      cx,
      statY,
    );
    ctx.fillStyle = C.muted;
    ctx.font = font(clamp(12 * unit, 10, 14), 500);
    ctx.fillText(
      summary.newRecord ? `刷新历史最高分 ${summary.best}` : `历史最高 ${summary.best} 分`,
      cx,
      statY + 24 * unit,
    );

    const verdict =
      summary.score >= 24
        ? '手感火热，街球之王！'
        : summary.score >= 15
          ? '漂亮的连击表现！'
          : summary.score >= 8
            ? '再稳一点就能破纪录'
            : '多试几次，找准出手角度';
    ctx.fillStyle = summary.score >= 15 ? C.mint : C.muted;
    ctx.font = font(clamp(13 * unit, 11, 16), 700);
    ctx.fillText(verdict, cx, statY + 50 * unit);

    drawButton(ctx, layout.againRect, '再来一局', layout.unit);

    ctx.fillStyle = C.dim;
    ctx.font = font(clamp(11 * unit, 9.5, 13), 500);
    ctx.fillText('空格再来一局', cx, layout.againRect.y + layout.againRect.h + 26 * unit);
  }

  ctx.restore();
}

function drawButton(ctx: CanvasRenderingContext2D, rect: Rect, label: string, unit: number): void {
  ctx.save();
  roundRect(ctx, rect.x, rect.y, rect.w, rect.h, Math.min(16 * unit, rect.h / 2));
  const fill = ctx.createLinearGradient(rect.x, rect.y, rect.x, rect.y + rect.h);
  fill.addColorStop(0, '#7ff2df');
  fill.addColorStop(1, '#2bc4ad');
  ctx.fillStyle = fill;
  ctx.shadowColor = 'rgba(94, 234, 212, 0.45)';
  ctx.shadowBlur = 18 * unit;
  ctx.fill();
  ctx.shadowBlur = 0;

  roundRect(ctx, rect.x, rect.y, rect.w, rect.h, Math.min(16 * unit, rect.h / 2));
  ctx.strokeStyle = 'rgba(216, 255, 250, 0.65)';
  ctx.lineWidth = Math.max(1, unit);
  ctx.stroke();

  ctx.fillStyle = C.buttonInk;
  ctx.font = font(clamp(17 * unit, 14, 20), 800);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(label, rect.x + rect.w / 2, rect.y + rect.h / 2 + 0.5 * unit);
  ctx.textBaseline = 'alphabetic';
  ctx.restore();
}
