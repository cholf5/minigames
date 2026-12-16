/**
 * Canvas renderer for Pool (台球挑战).
 *
 * Original top-down table: a dark walnut rail with brass sights, deep green felt, six
 * leather pockets, glossy numbered balls and a tapered cue. The table can rotate to a
 * vertical layout on portrait screens; all logic stays in table coordinates and is mapped
 * through `logicalToScreen`.
 *
 * Everything is Canvas 2D + Chinese system fonts — no images, fonts, CDNs or audio.
 */

import {
  BALL_RADIUS,
  BREAK_SPOT,
  CUE_BALL_ID,
  POCKET_RADIUS,
  POCKETS,
  RACK_APEX,
  TABLE_HEIGHT,
  TABLE_WIDTH,
  previewAim,
  type Ball,
  type PoolStatus,
} from './engine';

export interface PoolLayout {
  w: number;
  h: number;
  dpr: number;
  vertical: boolean;
  hudH: number;
  scale: number;
  /** Screen position of the felt's top-left corner. */
  originX: number;
  originY: number;
  feltW: number;
  feltH: number;
  outerX: number;
  outerY: number;
  outerW: number;
  outerH: number;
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

export interface PoolFloater {
  x: number;
  y: number;
  text: string;
  color: string;
  life: number;
  maxLife: number;
}

export interface PoolVisualState {
  status: PoolStatus;
  balls: readonly Ball[];
  aimAngle: number;
  power: number;
  charging: boolean;
  strokes: number;
  remaining: number;
  targetId: number | null;
  best: number;
  fouls: number;
  newRecord: boolean;
  timeMs: number;
  particles: readonly Particle[];
  floaters: readonly PoolFloater[];
  bannerText: string;
  bannerLife: number;
  bannerMaxLife: number;
  bannerTone: 'info' | 'foul' | 'clear';
  reducedMotion: boolean;
}

const RAIL = 26;
const FONT_FAMILY =
  'system-ui, "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif';

const C = {
  bg0: '#050810',
  bg1: '#0a1220',
  rail0: '#2c1a0f',
  rail1: '#5c3a20',
  rail2: '#8a5c33',
  railDark: '#1a0f08',
  brass: '#d9a441',
  felt0: '#0d6245',
  felt1: '#0a4b34',
  felt2: '#06301f',
  feltEdge: 'rgba(3, 26, 17, 0.85)',
  ink: '#e9effc',
  muted: '#93a4c2',
  dim: 'rgba(147, 164, 194, 0.55)',
  mint: '#5eead4',
  gold: '#fbbf24',
  coral: '#fb7185',
  panel: 'rgba(7, 12, 23, 0.92)',
  panelBorder: 'rgba(94, 234, 212, 0.22)',
} as const;

interface BallColors {
  base: string;
  light: string;
  dark: string;
}

const BALL_COLORS: Record<number, BallColors> = {
  0: { base: '#f5f1e4', light: '#ffffff', dark: '#b7b09c' },
  1: { base: '#f2c319', light: '#ffe88a', dark: '#a87d07' },
  2: { base: '#2f6fe4', light: '#8db8ff', dark: '#123f8f' },
  3: { base: '#e0443b', light: '#ff8b7f', dark: '#8c1d16' },
  4: { base: '#8b5cf6', light: '#c4a7ff', dark: '#4c2a9e' },
  5: { base: '#f28c28', light: '#ffc27a', dark: '#9c4f08' },
  6: { base: '#1f9d63', light: '#69e0a7', dark: '#0c5c36' },
  7: { base: '#9a3b2e', light: '#d97a66', dark: '#5a1a12' },
  8: { base: '#23262e', light: '#59606e', dark: '#0b0d12' },
  9: { base: '#f2c319', light: '#ffe88a', dark: '#a87d07' },
};

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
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

function fillRound(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  radius: number,
  fill: string | CanvasGradient,
): void {
  roundRectPath(ctx, x, y, w, h, radius);
  ctx.fillStyle = fill;
  ctx.fill();
}

function textFont(
  ctx: CanvasRenderingContext2D,
  size: number,
  weight = 600,
): void {
  ctx.font = `${weight} ${Math.max(6, size)}px ${FONT_FAMILY}`;
}

function fitText(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  maxWidth: number,
  size: number,
  weight: number,
  color: string,
  align: CanvasTextAlign = 'center',
): void {
  let current = size;
  textFont(ctx, current, weight);
  while (ctx.measureText(text).width > maxWidth && current > 7) {
    current -= 1;
    textFont(ctx, current, weight);
  }
  ctx.textAlign = align;
  ctx.fillStyle = color;
  ctx.textBaseline = 'middle';
  ctx.fillText(text, x, y);
}

/** Padding, HUD height and table scale for the current host size. */
export function computeLayout(width: number, height: number, dpr: number): PoolLayout {
  const w = Math.max(1, width);
  const h = Math.max(1, height);
  const compact = w < 420;
  const padding = compact ? 6 : Math.max(8, Math.min(16, Math.min(w, h) * 0.02));
  const hudH = compact ? 38 : 44;
  const availW = Math.max(40, w - padding * 2);
  const availH = Math.max(40, h - hudH - padding * 2);
  const vertical = availH > availW * 1.05;
  const logicalW = (vertical ? TABLE_HEIGHT : TABLE_WIDTH) + RAIL * 2;
  const logicalH = (vertical ? TABLE_WIDTH : TABLE_HEIGHT) + RAIL * 2;
  const scale = Math.max(0.05, Math.min(availW / logicalW, availH / logicalH));
  const outerW = logicalW * scale;
  const outerH = logicalH * scale;
  const outerX = (w - outerW) / 2;
  const outerY = hudH + padding + (availH - outerH) / 2;
  return {
    w,
    h,
    dpr,
    vertical,
    hudH,
    scale,
    originX: outerX + RAIL * scale,
    originY: outerY + RAIL * scale,
    feltW: (vertical ? TABLE_HEIGHT : TABLE_WIDTH) * scale,
    feltH: (vertical ? TABLE_WIDTH : TABLE_HEIGHT) * scale,
    outerX,
    outerY,
    outerW,
    outerH,
  };
}

/** Maps logical table coordinates onto the canvas, rotating on portrait screens. */
export function logicalToScreen(layout: PoolLayout, x: number, y: number): { x: number; y: number } {
  if (layout.vertical) {
    return {
      x: layout.originX + y * layout.scale,
      y: layout.originY + (TABLE_WIDTH - x) * layout.scale,
    };
  }
  return {
    x: layout.originX + x * layout.scale,
    y: layout.originY + y * layout.scale,
  };
}

/** Inverse of `logicalToScreen`; used for pointer aiming. */
export function screenToLogical(layout: PoolLayout, x: number, y: number): { x: number; y: number } {
  if (layout.scale <= 0) return { x: TABLE_WIDTH / 2, y: TABLE_HEIGHT / 2 };
  if (layout.vertical) {
    return {
      x: TABLE_WIDTH - (y - layout.originY) / layout.scale,
      y: (x - layout.originX) / layout.scale,
    };
  }
  return {
    x: (x - layout.originX) / layout.scale,
    y: (y - layout.originY) / layout.scale,
  };
}

export function drawScene(
  ctx: CanvasRenderingContext2D,
  layout: PoolLayout,
  state: PoolVisualState,
): void {
  ctx.setTransform(layout.dpr, 0, 0, layout.dpr, 0, 0);
  ctx.clearRect(0, 0, layout.w, layout.h);
  drawBackdrop(ctx, layout, state);
  drawHud(ctx, layout, state);
  drawRail(ctx, layout);
  drawFelt(ctx, layout, state);
  drawPockets(ctx, layout);
  drawParticles(ctx, layout, state);
  drawBalls(ctx, layout, state);
  if (state.status === 'aiming') drawAim(ctx, layout, state);
  drawFloaters(ctx, layout, state);
  drawBanner(ctx, layout, state);
  if (state.status === 'idle') drawStartOverlay(ctx, layout, state);
  if (state.status === 'finished') drawFinishOverlay(ctx, layout, state);
}

function drawBackdrop(
  ctx: CanvasRenderingContext2D,
  layout: PoolLayout,
  state: PoolVisualState,
): void {
  const { w, h } = layout;
  const base = ctx.createLinearGradient(0, 0, 0, h);
  base.addColorStop(0, C.bg0);
  base.addColorStop(0.55, C.bg1);
  base.addColorStop(1, '#03060c');
  ctx.fillStyle = base;
  ctx.fillRect(0, 0, w, h);

  const glow = ctx.createRadialGradient(w * 0.5, layout.outerY + layout.outerH * 0.5, 10, w * 0.5, h * 0.55, Math.max(w, h) * 0.8);
  glow.addColorStop(0, 'rgba(16, 185, 129, 0.08)');
  glow.addColorStop(0.5, 'rgba(16, 185, 129, 0.025)');
  glow.addColorStop(1, 'rgba(3, 6, 12, 0)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, w, h);

  if (!state.reducedMotion) {
    const pulse = 0.5 + 0.5 * Math.sin(state.timeMs / 2200);
    ctx.save();
    ctx.globalAlpha = 0.12 + pulse * 0.08;
    const corner = ctx.createRadialGradient(w - 20, 10, 2, w - 20, 10, 220);
    corner.addColorStop(0, 'rgba(251, 191, 36, 0.35)');
    corner.addColorStop(1, 'rgba(251, 191, 36, 0)');
    ctx.fillStyle = corner;
    ctx.fillRect(0, 0, w, 260);
    ctx.restore();
  }
}

function drawHud(
  ctx: CanvasRenderingContext2D,
  layout: PoolLayout,
  state: PoolVisualState,
): void {
  const { w, hudH } = layout;
  const cy = hudH / 2;
  ctx.save();
  ctx.textBaseline = 'middle';
  const showTitle = w >= 520;
  if (showTitle) {
    ctx.beginPath();
    ctx.arc(20, cy, 4.5, 0, Math.PI * 2);
    ctx.fillStyle = C.gold;
    ctx.fill();
    ctx.beginPath();
    ctx.arc(20, cy, 8, 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(251, 191, 36, 0.28)';
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.textAlign = 'left';
    textFont(ctx, 15, 800);
    ctx.fillStyle = C.ink;
    ctx.fillText('台球挑战', 34, cy + 1);
  }

  const chips: { label: string; value: string }[] = [
    { label: '杆数', value: String(state.strokes) },
    { label: '剩余', value: String(state.remaining) },
  ];
  if (w >= 440) {
    chips.push({ label: '目标', value: state.targetId === null ? '—' : String(state.targetId) });
  }
  chips.push({ label: '最佳', value: state.best > 0 ? String(state.best) : '—' });

  let right = w - 14;
  for (let index = chips.length - 1; index >= 0; index -= 1) {
    const chip = chips[index]!;
    right = drawChip(ctx, chip.label, chip.value, right, cy);
  }
  ctx.restore();
}

/** Draws one HUD chip right-aligned and returns its left edge. */
function drawChip(
  ctx: CanvasRenderingContext2D,
  label: string,
  value: string,
  right: number,
  cy: number,
): number {
  textFont(ctx, 10, 600);
  const labelWidth = ctx.measureText(label).width;
  textFont(ctx, 13, 800);
  const valueWidth = ctx.measureText(value).width;
  const width = labelWidth + 7 + valueWidth + 18;
  const x = right - width;
  fillRound(ctx, x, cy - 13, width, 26, 13, 'rgba(255, 255, 255, 0.055)');
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.08)';
  ctx.lineWidth = 1;
  roundRectPath(ctx, x, cy - 13, width, 26, 13);
  ctx.stroke();
  ctx.textAlign = 'left';
  textFont(ctx, 10, 600);
  ctx.fillStyle = C.muted;
  ctx.fillText(label, x + 9, cy + 1);
  ctx.textAlign = 'right';
  textFont(ctx, 13, 800);
  ctx.fillStyle = C.ink;
  ctx.fillText(value, right - 9, cy + 1);
  return x - 7;
}

function drawRail(ctx: CanvasRenderingContext2D, layout: PoolLayout): void {
  const { outerX: x, outerY: y, outerW: w, outerH: h, scale } = layout;
  const radius = Math.max(8, 12 * scale);

  ctx.save();
  ctx.shadowColor = 'rgba(0, 0, 0, 0.6)';
  ctx.shadowBlur = 26;
  ctx.shadowOffsetY = 10;
  fillRound(ctx, x + 2, y + 3, w - 4, h - 2, radius, C.railDark);
  ctx.restore();

  const wood = ctx.createLinearGradient(x, y, x + w * 0.35, y + h);
  wood.addColorStop(0, C.rail1);
  wood.addColorStop(0.35, C.rail2);
  wood.addColorStop(0.62, C.rail1);
  wood.addColorStop(1, C.rail0);
  fillRound(ctx, x, y, w, h, radius, wood);
  ctx.strokeStyle = 'rgba(0, 0, 0, 0.45)';
  ctx.lineWidth = 1;
  roundRectPath(ctx, x + 0.5, y + 0.5, w - 1, h - 1, radius);
  ctx.stroke();

  // Grain: a few soft contour lines following the rail.
  ctx.save();
  roundRectPath(ctx, x, y, w, h, radius);
  ctx.clip();
  ctx.strokeStyle = 'rgba(255, 222, 170, 0.055)';
  for (let index = 1; index <= 4; index += 1) {
    const inset = (RAIL * scale * index) / 5;
    ctx.lineWidth = Math.max(0.6, 0.8 * scale);
    roundRectPath(ctx, x + inset, y + inset, w - inset * 2, h - inset * 2, radius);
    ctx.stroke();
  }
  ctx.restore();

  // Brass sights set into the rail.
  const sight = Math.max(1.8, 2.6 * scale);
  const inset = (RAIL * scale) / 2;
  const positions: { x: number; y: number }[] = [];
  for (const fraction of [0.25, 0.75]) {
    positions.push({ x: x + w * fraction, y: y + inset });
    positions.push({ x: x + w * fraction, y: y + h - inset });
    positions.push({ x: x + inset, y: y + h * fraction });
    positions.push({ x: x + w - inset, y: y + h * fraction });
  }
  ctx.fillStyle = 'rgba(217, 164, 65, 0.85)';
  for (const point of positions) {
    ctx.save();
    ctx.translate(point.x, point.y);
    ctx.rotate(Math.PI / 4);
    ctx.fillRect(-sight / 2, -sight / 2, sight, sight);
    ctx.restore();
  }

  // Soft inner bevel between rail and cloth.
  ctx.strokeStyle = 'rgba(0, 0, 0, 0.55)';
  ctx.lineWidth = Math.max(2, 3 * scale);
  roundRectPath(
    ctx,
    layout.originX - 2,
    layout.originY - 2,
    layout.feltW + 4,
    layout.feltH + 4,
    Math.max(2, 4 * scale),
  );
  ctx.stroke();
  ctx.strokeStyle = 'rgba(255, 214, 156, 0.12)';
  ctx.lineWidth = 1;
  roundRectPath(ctx, x + 1.5, y + 1.5, w - 3, h - 3, radius - 1);
  ctx.stroke();
}

function drawFelt(
  ctx: CanvasRenderingContext2D,
  layout: PoolLayout,
  state: PoolVisualState,
): void {
  const { originX: x, originY: y, feltW: w, feltH: h, scale } = layout;
  const radius = Math.max(2, 4 * scale);
  ctx.save();
  roundRectPath(ctx, x, y, w, h, radius);
  ctx.clip();

  const cloth = ctx.createLinearGradient(x, y, x + w, y + h);
  cloth.addColorStop(0, C.felt0);
  cloth.addColorStop(0.48, C.felt1);
  cloth.addColorStop(1, C.felt2);
  ctx.fillStyle = cloth;
  ctx.fillRect(x, y, w, h);

  const light = ctx.createRadialGradient(x + w * 0.42, y + h * 0.32, 8, x + w * 0.42, y + h * 0.32, Math.max(w, h) * 0.7);
  light.addColorStop(0, 'rgba(255, 255, 255, 0.075)');
  light.addColorStop(0.55, 'rgba(255, 255, 255, 0.012)');
  light.addColorStop(1, 'rgba(0, 0, 0, 0.16)');
  ctx.fillStyle = light;
  ctx.fillRect(x, y, w, h);

  // Deterministic speckle so the cloth never looks flat.
  ctx.fillStyle = 'rgba(255, 255, 255, 0.032)';
  for (let index = 0; index < 90; index += 1) {
    const fx = (index * 37.7) % 1;
    const fy = (index * 91.3) % 1;
    ctx.fillRect(x + fx * w, y + fy * h, 1, 1);
  }

  // Head string and the two spots.
  const headA = logicalToScreen(layout, BREAK_SPOT.x, 6);
  const headB = logicalToScreen(layout, BREAK_SPOT.x, TABLE_HEIGHT - 6);
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.09)';
  ctx.lineWidth = 1;
  ctx.setLineDash([5, 7]);
  ctx.beginPath();
  ctx.moveTo(headA.x, headA.y);
  ctx.lineTo(headB.x, headB.y);
  ctx.stroke();
  ctx.setLineDash([]);

  const cueSpot = logicalToScreen(layout, BREAK_SPOT.x, BREAK_SPOT.y);
  const footSpot = logicalToScreen(layout, RACK_APEX.x, RACK_APEX.y);
  ctx.fillStyle = 'rgba(255, 255, 255, 0.16)';
  ctx.beginPath();
  ctx.arc(cueSpot.x, cueSpot.y, Math.max(1.2, 2 * scale), 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = 'rgba(255, 255, 255, 0.09)';
  ctx.beginPath();
  ctx.arc(footSpot.x, footSpot.y, Math.max(1.2, 2 * scale), 0, Math.PI * 2);
  ctx.fill();

  // Faint centre mark.
  ctx.save();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `900 ${Math.max(28, 118 * scale)}px ${FONT_FAMILY}`;
  ctx.fillStyle = state.reducedMotion ? 'rgba(94, 234, 212, 0.035)' : 'rgba(94, 234, 212, 0.045)';
  ctx.fillText('9', x + w / 2, y + h / 2 + 2);
  ctx.restore();

  ctx.restore();

  // Inner shadow around the cloth edge.
  ctx.save();
  roundRectPath(ctx, x, y, w, h, radius);
  ctx.strokeStyle = C.feltEdge;
  ctx.lineWidth = Math.max(3, 7 * scale);
  ctx.stroke();
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.05)';
  ctx.lineWidth = 1;
  roundRectPath(ctx, x + 2, y + 2, w - 4, h - 4, Math.max(1, radius - 1));
  ctx.stroke();
  ctx.restore();
}

function drawPockets(ctx: CanvasRenderingContext2D, layout: PoolLayout): void {
  const radius = POCKET_RADIUS * layout.scale * 1.06;
  for (const pocket of POCKETS) {
    const point = logicalToScreen(layout, pocket.x, pocket.y);
    const hole = ctx.createRadialGradient(
      point.x,
      point.y,
      radius * 0.15,
      point.x,
      point.y,
      radius,
    );
    hole.addColorStop(0, '#000000');
    hole.addColorStop(0.7, '#05070a');
    hole.addColorStop(1, '#171009');
    ctx.fillStyle = hole;
    ctx.beginPath();
    ctx.arc(point.x, point.y, radius, 0, Math.PI * 2);
    ctx.fill();

    ctx.strokeStyle = 'rgba(217, 164, 65, 0.4)';
    ctx.lineWidth = Math.max(1, 1.6 * layout.scale);
    ctx.beginPath();
    ctx.arc(point.x, point.y, radius + 1, Math.PI * 0.1, Math.PI * 1.05);
    ctx.stroke();
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.08)';
    ctx.beginPath();
    ctx.arc(point.x, point.y, radius * 0.72, Math.PI * 0.2, Math.PI * 1.1);
    ctx.stroke();
  }
}

function drawBalls(
  ctx: CanvasRenderingContext2D,
  layout: PoolLayout,
  state: PoolVisualState,
): void {
  const active = state.balls.filter((ball) => !ball.pocketed);
  const ordered = active.filter((ball) => ball.id !== CUE_BALL_ID);
  const cue = active.find((ball) => ball.id === CUE_BALL_ID);
  for (const ball of ordered) drawBall(ctx, layout, state, ball);
  if (cue) drawBall(ctx, layout, state, cue);
}

function drawBall(
  ctx: CanvasRenderingContext2D,
  layout: PoolLayout,
  state: PoolVisualState,
  ball: Ball,
): void {
  const point = logicalToScreen(layout, ball.x, ball.y);
  const radius = BALL_RADIUS * layout.scale;
  if (radius < 0.8) return;
  const colors = BALL_COLORS[ball.id] ?? BALL_COLORS[1]!;
  const speed = Math.hypot(ball.vx, ball.vy);

  if (!state.reducedMotion && speed > 90) {
    const streak = clamp(speed * 0.028, 3, 26);
    const dirX = ball.vx / speed;
    const dirY = ball.vy / speed;
    const end = logicalToScreen(layout, ball.x - dirX * streak, ball.y - dirY * streak);
    ctx.save();
    ctx.globalAlpha = 0.16;
    ctx.strokeStyle = colors.base;
    ctx.lineWidth = radius * 1.7;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(end.x, end.y);
    ctx.lineTo(point.x, point.y);
    ctx.stroke();
    ctx.restore();
  }

  // Contact shadow.
  ctx.save();
  ctx.fillStyle = 'rgba(0, 0, 0, 0.38)';
  ctx.beginPath();
  ctx.ellipse(
    point.x + radius * 0.22,
    point.y + radius * 0.32,
    radius * 0.98,
    radius * 0.82,
    0,
    0,
    Math.PI * 2,
  );
  ctx.fill();
  ctx.restore();

  ctx.save();
  ctx.beginPath();
  ctx.arc(point.x, point.y, radius, 0, Math.PI * 2);
  ctx.clip();

  if (ball.id === 9) {
    ctx.fillStyle = '#f7f3e5';
    ctx.fillRect(point.x - radius, point.y - radius, radius * 2, radius * 2);
    const band = ctx.createLinearGradient(0, point.y - radius * 0.62, 0, point.y + radius * 0.62);
    band.addColorStop(0, colors.light);
    band.addColorStop(0.5, colors.base);
    band.addColorStop(1, colors.dark);
    ctx.fillStyle = band;
    ctx.fillRect(point.x - radius, point.y - radius * 0.62, radius * 2, radius * 1.24);
  } else {
    const body = ctx.createRadialGradient(
      point.x - radius * 0.38,
      point.y - radius * 0.42,
      radius * 0.12,
      point.x,
      point.y,
      radius * 1.08,
    );
    body.addColorStop(0, colors.light);
    body.addColorStop(0.42, colors.base);
    body.addColorStop(1, colors.dark);
    ctx.fillStyle = body;
    ctx.fillRect(point.x - radius, point.y - radius, radius * 2, radius * 2);
  }

  // Shading pass gives the sphere volume even on flat fills.
  const shade = ctx.createRadialGradient(
    point.x - radius * 0.3,
    point.y - radius * 0.34,
    radius * 0.1,
    point.x,
    point.y,
    radius * 1.1,
  );
  shade.addColorStop(0, 'rgba(255, 255, 255, 0)');
  shade.addColorStop(0.62, 'rgba(0, 0, 0, 0.02)');
  shade.addColorStop(1, 'rgba(0, 0, 0, 0.42)');
  ctx.fillStyle = shade;
  ctx.fillRect(point.x - radius, point.y - radius, radius * 2, radius * 2);

  // Specular highlight.
  const glint = ctx.createRadialGradient(
    point.x - radius * 0.36,
    point.y - radius * 0.42,
    0,
    point.x - radius * 0.36,
    point.y - radius * 0.42,
    radius * 0.55,
  );
  glint.addColorStop(0, 'rgba(255, 255, 255, 0.72)');
  glint.addColorStop(0.45, 'rgba(255, 255, 255, 0.16)');
  glint.addColorStop(1, 'rgba(255, 255, 255, 0)');
  ctx.fillStyle = glint;
  ctx.fillRect(point.x - radius, point.y - radius, radius * 2, radius * 2);
  ctx.restore();

  if (ball.id > 0 && radius >= 4.6) {
    const disc = radius * 0.46;
    ctx.beginPath();
    ctx.arc(point.x, point.y, disc, 0, Math.PI * 2);
    ctx.fillStyle = '#f8f5ea';
    ctx.fill();
    ctx.strokeStyle = 'rgba(0, 0, 0, 0.16)';
    ctx.lineWidth = Math.max(0.5, radius * 0.06);
    ctx.stroke();
    ctx.save();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    textFont(ctx, Math.max(5.2, radius * 0.8), 800);
    ctx.fillStyle = '#11151c';
    ctx.fillText(String(ball.id), point.x, point.y + radius * 0.06);
    ctx.restore();
  }

  if (state.targetId === ball.id) {
    const pulse = state.reducedMotion ? 0.55 : 0.4 + 0.3 * Math.sin(state.timeMs / 420);
    ctx.save();
    ctx.strokeStyle = `rgba(251, 191, 36, ${pulse.toFixed(3)})`;
    ctx.lineWidth = Math.max(1, 1.8 * layout.scale);
    ctx.setLineDash([Math.max(2, radius * 0.42), Math.max(2, radius * 0.3)]);
    ctx.beginPath();
    ctx.arc(point.x, point.y, radius + Math.max(2.5, radius * 0.35), 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }
}

function drawAim(
  ctx: CanvasRenderingContext2D,
  layout: PoolLayout,
  state: PoolVisualState,
): void {
  const cue = state.balls.find((ball) => ball.id === CUE_BALL_ID && !ball.pocketed);
  if (!cue) return;
  const preview = previewAim(state.balls, state.aimAngle);
  if (!preview) return;
  const cuePoint = logicalToScreen(layout, cue.x, cue.y);
  const endPoint = logicalToScreen(layout, preview.end.x, preview.end.y);
  const radius = BALL_RADIUS * layout.scale;

  ctx.save();
  ctx.setLineDash([Math.max(5, 9 * layout.scale), Math.max(4, 7 * layout.scale)]);
  ctx.strokeStyle = 'rgba(248, 250, 252, 0.58)';
  ctx.lineWidth = Math.max(1, 1.4 * layout.scale);
  ctx.beginPath();
  ctx.moveTo(cuePoint.x, cuePoint.y);
  ctx.lineTo(endPoint.x, endPoint.y);
  ctx.stroke();
  ctx.setLineDash([]);

  if (preview.bounce) {
    const bouncePoint = logicalToScreen(layout, preview.bounce.to.x, preview.bounce.to.y);
    ctx.setLineDash([Math.max(3, 5 * layout.scale), Math.max(4, 7 * layout.scale)]);
    ctx.strokeStyle = 'rgba(94, 234, 212, 0.3)';
    ctx.beginPath();
    ctx.moveTo(endPoint.x, endPoint.y);
    ctx.lineTo(bouncePoint.x, bouncePoint.y);
    ctx.stroke();
    ctx.setLineDash([]);
  }

  if (preview.hitBallId !== null) {
    ctx.strokeStyle = 'rgba(251, 191, 36, 0.7)';
    ctx.lineWidth = Math.max(1, 1.5 * layout.scale);
    ctx.beginPath();
    ctx.arc(endPoint.x, endPoint.y, radius, 0, Math.PI * 2);
    ctx.stroke();
  } else {
    ctx.fillStyle = 'rgba(248, 250, 252, 0.5)';
    ctx.beginPath();
    ctx.arc(endPoint.x, endPoint.y, Math.max(1.2, 2 * layout.scale), 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();

  drawCueStick(ctx, layout, state, cue);

  if (state.charging) {
    const ringRadius = radius + Math.max(5, 7 * layout.scale);
    const start = -Math.PI / 2;
    ctx.save();
    ctx.lineWidth = Math.max(2, 3 * layout.scale);
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.14)';
    ctx.beginPath();
    ctx.arc(cuePoint.x, cuePoint.y, ringRadius, 0, Math.PI * 2);
    ctx.stroke();
    const power = clamp(state.power, 0, 1);
    const color = power < 0.42 ? C.mint : power < 0.76 ? C.gold : C.coral;
    ctx.strokeStyle = color;
    ctx.lineCap = 'round';
    ctx.shadowColor = color;
    ctx.shadowBlur = state.reducedMotion ? 0 : 8;
    ctx.beginPath();
    ctx.arc(cuePoint.x, cuePoint.y, ringRadius, start, start + Math.PI * 2 * power);
    ctx.stroke();
    ctx.restore();
  }

  if (state.strokes === 0 && !state.charging && layout.feltW > 220) {
    ctx.save();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    textFont(ctx, 10, 600);
    ctx.fillStyle = 'rgba(233, 239, 252, 0.5)';
    ctx.fillText('拖动瞄准 · 按住蓄力', cuePoint.x, cuePoint.y - radius - 14);
    ctx.restore();
  }
}

function drawCueStick(
  ctx: CanvasRenderingContext2D,
  layout: PoolLayout,
  state: PoolVisualState,
  cue: Ball,
): void {
  const angle = state.aimAngle;
  const dirX = Math.cos(angle);
  const dirY = Math.sin(angle);
  const pull = state.charging ? 14 + state.power * 30 : 11;
  const tipLogical = {
    x: cue.x - dirX * (BALL_RADIUS + 5 + pull),
    y: cue.y - dirY * (BALL_RADIUS + 5 + pull),
  };
  // The cue extends behind the aim direction in table units.
  const buttLogical = {
    x: tipLogical.x - dirX * 210,
    y: tipLogical.y - dirY * 210,
  };
  const tip = logicalToScreen(layout, tipLogical.x, tipLogical.y);
  const butt = logicalToScreen(layout, buttLogical.x, buttLogical.y);
  const dx = butt.x - tip.x;
  const dy = butt.y - tip.y;
  const length = Math.hypot(dx, dy);
  if (length < 1) return;
  const ux = dx / length;
  const uy = dy / length;
  const px = -uy;
  const py = ux;
  const tipHalf = Math.max(1.2, 1.5 * layout.scale);
  const buttHalf = Math.max(2.4, 3.8 * layout.scale);

  ctx.save();
  // Cue shadow.
  ctx.globalAlpha = 0.2;
  ctx.fillStyle = '#000000';
  ctx.beginPath();
  ctx.moveTo(tip.x + px * tipHalf + 2, tip.y + py * tipHalf + 3);
  ctx.lineTo(butt.x + px * buttHalf + 2, butt.y + py * buttHalf + 3);
  ctx.lineTo(butt.x - px * buttHalf + 2, butt.y - py * buttHalf + 3);
  ctx.lineTo(tip.x - px * tipHalf + 2, tip.y - py * tipHalf + 3);
  ctx.closePath();
  ctx.fill();
  ctx.globalAlpha = 1;

  const wood = ctx.createLinearGradient(tip.x, tip.y, butt.x, butt.y);
  wood.addColorStop(0, '#f0d3a2');
  wood.addColorStop(0.22, '#c99a5e');
  wood.addColorStop(0.62, '#8a5a2c');
  wood.addColorStop(1, '#3a2413');
  ctx.fillStyle = wood;
  ctx.beginPath();
  ctx.moveTo(tip.x + px * tipHalf, tip.y + py * tipHalf);
  ctx.lineTo(butt.x + px * buttHalf, butt.y + py * buttHalf);
  ctx.lineTo(butt.x - px * buttHalf, butt.y - py * buttHalf);
  ctx.lineTo(tip.x - px * tipHalf, tip.y - py * tipHalf);
  ctx.closePath();
  ctx.fill();

  ctx.strokeStyle = 'rgba(255, 238, 205, 0.35)';
  ctx.lineWidth = Math.max(0.5, 0.7 * layout.scale);
  ctx.beginPath();
  ctx.moveTo(tip.x + px * tipHalf * 0.2, tip.y + py * tipHalf * 0.2);
  ctx.lineTo(butt.x + px * buttHalf * 0.2, butt.y + py * buttHalf * 0.2);
  ctx.stroke();

  // Brass collar near the butt.
  const collar = 0.82;
  const collarHalf = tipHalf + (buttHalf - tipHalf) * collar;
  ctx.strokeStyle = 'rgba(217, 164, 65, 0.75)';
  ctx.lineWidth = Math.max(1, 1.4 * layout.scale);
  ctx.beginPath();
  ctx.moveTo(
    tip.x + ux * length * collar + px * collarHalf,
    tip.y + uy * length * collar + py * collarHalf,
  );
  ctx.lineTo(
    tip.x + ux * length * collar - px * collarHalf,
    tip.y + uy * length * collar - py * collarHalf,
  );
  ctx.stroke();

  // Chalked tip.
  ctx.strokeStyle = '#9fd6ff';
  ctx.lineWidth = Math.max(1.4, 2 * layout.scale);
  ctx.beginPath();
  ctx.moveTo(tip.x + px * tipHalf * 1.1, tip.y + py * tipHalf * 1.1);
  ctx.lineTo(tip.x - px * tipHalf * 1.1, tip.y - py * tipHalf * 1.1);
  ctx.stroke();
  ctx.restore();
}

function drawParticles(
  ctx: CanvasRenderingContext2D,
  layout: PoolLayout,
  state: PoolVisualState,
): void {
  for (const particle of state.particles) {
    const alpha = clamp(particle.life / particle.maxLife, 0, 1);
    if (alpha <= 0) continue;
    const point = logicalToScreen(layout, particle.x, particle.y);
    ctx.globalAlpha = alpha * 0.9;
    ctx.fillStyle = particle.color;
    ctx.beginPath();
    ctx.arc(point.x, point.y, Math.max(0.6, particle.size * layout.scale), 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;
}

function drawFloaters(
  ctx: CanvasRenderingContext2D,
  layout: PoolLayout,
  state: PoolVisualState,
): void {
  for (const floater of state.floaters) {
    const ratio = clamp(floater.life / floater.maxLife, 0, 1);
    if (ratio <= 0) continue;
    const point = logicalToScreen(layout, floater.x, floater.y);
    ctx.save();
    ctx.globalAlpha = Math.min(1, ratio * 1.4);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    textFont(ctx, 13, 800);
    ctx.fillStyle = floater.color;
    ctx.shadowColor = 'rgba(0, 0, 0, 0.65)';
    ctx.shadowBlur = 6;
    ctx.fillText(floater.text, point.x, point.y - (1 - ratio) * 28);
    ctx.restore();
  }
}

function drawBanner(
  ctx: CanvasRenderingContext2D,
  layout: PoolLayout,
  state: PoolVisualState,
): void {
  if (state.bannerLife <= 0 || state.bannerMaxLife <= 0) return;
  const ratio = clamp(state.bannerLife / state.bannerMaxLife, 0, 1);
  const alpha = Math.min(1, ratio * 2.2);
  const color =
    state.bannerTone === 'foul' ? C.coral : state.bannerTone === 'clear' ? C.gold : C.mint;
  const width = Math.min(layout.w - 28, Math.max(190, layout.outerW * 0.5));
  const height = 34;
  const x = (layout.w - width) / 2;
  const y = layout.outerY + 10;
  ctx.save();
  ctx.globalAlpha = alpha;
  fillRound(ctx, x, y, width, height, 17, 'rgba(5, 10, 19, 0.86)');
  ctx.strokeStyle = color;
  ctx.globalAlpha = alpha * 0.4;
  roundRectPath(ctx, x, y, width, height, 17);
  ctx.stroke();
  ctx.globalAlpha = alpha;
  fitText(ctx, state.bannerText, layout.w / 2, y + height / 2 + 1, width - 24, 13, 700, color);
  ctx.restore();
}

function drawStartOverlay(
  ctx: CanvasRenderingContext2D,
  layout: PoolLayout,
  state: PoolVisualState,
): void {
  const { w, h } = layout;
  ctx.save();
  ctx.fillStyle = 'rgba(3, 6, 12, 0.78)';
  ctx.fillRect(0, 0, w, h);

  const panelW = Math.min(380, w - 28);
  const panelH = Math.min(h - 28, w < 420 ? 292 : 316);
  const x = (w - panelW) / 2;
  const y = (h - panelH) / 2;
  drawPanel(ctx, x, y, panelW, panelH);

  const cx = w / 2;
  let cursor = y + (panelH < 300 ? 30 : 38);
  fitText(ctx, 'POOL · CLEAR THE TABLE', cx, cursor, panelW - 40, 10, 700, C.mint);

  cursor += panelH < 300 ? 34 : 42;
  fitText(ctx, '台球挑战', cx, cursor, panelW - 30, panelH < 300 ? 26 : 32, 900, C.gold);

  // Three little balls as a visual anchor.
  cursor += panelH < 300 ? 26 : 32;
  const ballY = cursor;
  const ballRadius = 8;
  const ids = [1, 2, 9];
  ids.forEach((id, index) => {
    const bx = cx + (index - 1) * 24;
    const colors = BALL_COLORS[id]!;
    const body = ctx.createRadialGradient(bx - 3, ballY - 3, 1, bx, ballY, ballRadius);
    body.addColorStop(0, colors.light);
    body.addColorStop(0.55, colors.base);
    body.addColorStop(1, colors.dark);
    ctx.beginPath();
    ctx.arc(bx, ballY, ballRadius, 0, Math.PI * 2);
    ctx.fillStyle = body;
    ctx.fill();
    ctx.beginPath();
    ctx.arc(bx, ballY, ballRadius * 0.46, 0, Math.PI * 2);
    ctx.fillStyle = '#f8f5ea';
    ctx.fill();
    textFont(ctx, 6.2, 800);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#11151c';
    ctx.fillText(String(id), bx, ballY + 0.4);
  });

  cursor += 26;
  fitText(
    ctx,
    '9 颗目标球 · 用最少的杆数清台',
    cx,
    cursor,
    panelW - 36,
    12,
    600,
    '#c7d4ea',
  );

  cursor += 22;
  fitText(
    ctx,
    state.best > 0 ? `历史最佳：${state.best} 杆` : '首次挑战：清空整张球台',
    cx,
    cursor,
    panelW - 36,
    11.5,
    600,
    state.best > 0 ? C.gold : C.muted,
  );

  const buttonW = Math.min(190, panelW - 80);
  const buttonH = 38;
  const buttonY = y + panelH - (panelH < 300 ? 72 : 84);
  const buttonX = (w - buttonW) / 2;
  const button = ctx.createLinearGradient(buttonX, buttonY, buttonX, buttonY + buttonH);
  button.addColorStop(0, '#fcd34d');
  button.addColorStop(1, '#f59e0b');
  fillRound(ctx, buttonX, buttonY, buttonW, buttonH, 19, button);
  ctx.fillStyle = 'rgba(0, 0, 0, 0.2)';
  ctx.fillRect(buttonX + 10, buttonY + buttonH - 1, buttonW - 20, 1);
  fitText(ctx, '开始挑战', cx, buttonY + buttonH / 2 + 1, buttonW - 20, 15, 800, '#231503');

  fitText(
    ctx,
    '点击 / 空格开始 · 拖动瞄准 · 按住蓄力',
    cx,
    buttonY + buttonH + 18,
    panelW - 28,
    10.5,
    600,
    C.muted,
  );
  ctx.restore();
}

function drawFinishOverlay(
  ctx: CanvasRenderingContext2D,
  layout: PoolLayout,
  state: PoolVisualState,
): void {
  const { w, h } = layout;
  ctx.save();
  ctx.fillStyle = 'rgba(3, 6, 12, 0.8)';
  ctx.fillRect(0, 0, w, h);
  const panelW = Math.min(360, w - 28);
  const panelH = Math.min(h - 28, 300);
  const x = (w - panelW) / 2;
  const y = (h - panelH) / 2;
  drawPanel(ctx, x, y, panelW, panelH);

  const cx = w / 2;
  let cursor = y + 38;
  fitText(ctx, 'TABLE CLEARED', cx, cursor, panelW - 40, 10, 700, C.mint);
  cursor += 42;
  fitText(ctx, '清台成功！', cx, cursor, panelW - 30, 30, 900, C.gold);

  cursor += 32;
  const stats: { label: string; value: string }[] = [
    { label: '总杆数', value: String(state.strokes) },
    { label: '犯规', value: String(state.fouls) },
    { label: '最佳', value: state.best > 0 ? String(state.best) : '—' },
  ];
  const statsWidth = Math.min(panelW - 36, 286);
  const startX = (w - statsWidth) / 2;
  const cellWidth = statsWidth / stats.length;
  for (let index = 0; index < stats.length; index += 1) {
    const item = stats[index]!;
    const cellX = startX + cellWidth * index + cellWidth / 2;
    textFont(ctx, 10, 600);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = C.muted;
    ctx.fillText(item.label, cellX, cursor);
    textFont(ctx, 20, 800);
    ctx.fillStyle = index === 2 && state.newRecord ? C.gold : C.ink;
    ctx.fillText(item.value, cellX, cursor + 21);
  }

  cursor += 44;
  if (state.newRecord) {
    const badgeW = 78;
    const badgeH = 24;
    const badgeX = cx - badgeW / 2;
    const badgeY = cursor;
    const badge = ctx.createLinearGradient(badgeX, badgeY, badgeX + badgeW, badgeY);
    badge.addColorStop(0, 'rgba(251, 191, 36, 0.24)');
    badge.addColorStop(1, 'rgba(251, 191, 36, 0.1)');
    fillRound(ctx, badgeX, badgeY, badgeW, badgeH, 12, badge);
    ctx.strokeStyle = 'rgba(251, 191, 36, 0.55)';
    ctx.lineWidth = 1;
    roundRectPath(ctx, badgeX, badgeY, badgeW, badgeH, 12);
    ctx.stroke();
    fitText(ctx, '新纪录', cx, badgeY + badgeH / 2 + 1, badgeW - 12, 12, 800, C.gold);
    cursor += badgeH + 10;
  } else {
    cursor += 4;
  }

  const buttonW = Math.min(190, panelW - 80);
  const buttonH = 38;
  const buttonY = y + panelH - 64;
  const buttonX = (w - buttonW) / 2;
  const button = ctx.createLinearGradient(buttonX, buttonY, buttonX, buttonY + buttonH);
  button.addColorStop(0, '#fcd34d');
  button.addColorStop(1, '#f59e0b');
  fillRound(ctx, buttonX, buttonY, buttonW, buttonH, 19, button);
  fitText(ctx, '再来一局', cx, buttonY + buttonH / 2 + 1, buttonW - 20, 15, 800, '#231503');
  fitText(ctx, '点击任意处 / 空格 再来一局', cx, buttonY + buttonH + 16, panelW - 28, 10.5, 600, C.muted);
  ctx.restore();
}

function drawPanel(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
): void {
  ctx.save();
  ctx.shadowColor = 'rgba(0, 0, 0, 0.65)';
  ctx.shadowBlur = 30;
  ctx.shadowOffsetY = 12;
  fillRound(ctx, x, y, w, h, 20, C.panel);
  ctx.restore();

  const rim = ctx.createLinearGradient(x, y, x + w, y + h);
  rim.addColorStop(0, 'rgba(94, 234, 212, 0.36)');
  rim.addColorStop(0.5, 'rgba(255, 255, 255, 0.08)');
  rim.addColorStop(1, 'rgba(251, 191, 36, 0.3)');
  ctx.strokeStyle = rim;
  ctx.lineWidth = 1.2;
  roundRectPath(ctx, x, y, w, h, 20);
  ctx.stroke();

  ctx.strokeStyle = 'rgba(255, 255, 255, 0.05)';
  ctx.lineWidth = 1;
  roundRectPath(ctx, x + 5, y + 5, w - 10, h - 10, 16);
  ctx.stroke();
}
