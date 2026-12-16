import {
  BASE_SPEED,
  FIELD_SIZE,
  FOOD_RADIUS,
  GOLD_RADIUS,
  HEAD_RADIUS,
  MAX_SPEED,
  POWERUP_RADIUS,
  SURGE_TIME,
  type DeathCause,
  type Food,
  type Obstacle,
  type Powerup,
  type RunSummary,
  type SnakeArenaEngine,
  type Vec,
} from './engine';

export const FONT_FAMILY =
  'system-ui, "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif';

const COLORS = {
  lime: '#a3e635',
  limeLight: '#ecfccb',
  teal: '#2dd4bf',
  indigo: '#818cf8',
  coral: '#fb7185',
  coralLight: '#fff1f2',
  gold: '#fbbf24',
  goldLight: '#fef3c7',
  shield: '#c084fc',
  shieldLight: '#f3e8ff',
  hazard: '#f43f5e',
  hazardDark: '#7f1d1d',
  ink: '#04060f',
  text: '#e2e8f0',
  muted: 'rgba(148, 163, 184, 0.86)',
} as const;

export interface ArenaLayout {
  /** Canvas CSS size. */
  w: number;
  h: number;
  dpr: number;
  toolbarH: number;
  compact: boolean;
  /** True when the HUD sits in a side column (wide, short viewports). */
  sideHud: boolean;
  hudX: number;
  hudY: number;
  hudW: number;
  hudH: number;
  fieldX: number;
  fieldY: number;
  fieldSize: number;
  /** Screen pixels per logical arena unit (uniform on both axes). */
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

export interface VisualState {
  particles: readonly Particle[];
  /** Monotonic visual clock in milliseconds. */
  timeMs: number;
  reducedMotion: boolean;
  highScore: number;
  newRecord: boolean;
  summary: RunSummary | null;
  deathCause: DeathCause | null;
  /** 0..1 shield activation pulse. */
  shieldPulse: number;
  /** 0..1 fruit-eaten flash on the head. */
  eatFlash: number;
  /** 0..1 fatal-hit flash. */
  deathFlash: number;
  shakeX: number;
  shakeY: number;
  bannerText: string;
  /** 0..1 remaining banner time. */
  bannerTimer: number;
  shield: boolean;
  /** Remaining golden-surge seconds. */
  surge: number;
  speed: number;
  /** True while the game is paused; the overlay is drawn on the frozen frame. */
  paused: boolean;
}

interface Point {
  x: number;
  y: number;
}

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

export function formatScore(score: number): string {
  const safe = Number.isFinite(score) ? Math.max(0, Math.floor(score)) : 0;
  return String(safe).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

/** Speed multiplier shown in the HUD, e.g. ×1.4. */
export function formatSpeed(speed: number): string {
  const safe = Number.isFinite(speed) ? Math.max(0, speed) : BASE_SPEED;
  const ratio = Math.min(MAX_SPEED / BASE_SPEED, Math.max(0.1, safe / BASE_SPEED));
  return `×${ratio.toFixed(1)}`;
}

/**
 * Computes the responsive layout: HUD above a centred square arena in portrait, HUD in
 * a left column on wide short windows (landscape phones, short desktop stages).
 */
export function computeLayout(
  width: number,
  height: number,
  dpr: number,
  toolbarH: number,
): ArenaLayout {
  const w = Math.max(1, width);
  const h = Math.max(1, height);
  const top = Math.max(0, toolbarH);
  const compact = w < 430;
  const pad = compact ? 6 : Math.max(8, Math.min(18, Math.round(Math.min(w, h) * 0.018)));

  const sideHud = w > h * 1.25 && h < 640;
  if (sideHud) {
    const hudW = Math.max(112, Math.min(170, Math.round(w * 0.19)));
    const hudX = pad;
    const hudY = top + pad;
    const availW = Math.max(80, w - hudW - pad * 3);
    const availH = Math.max(80, h - top - pad * 2);
    const fieldSize = Math.max(80, Math.min(availW, availH));
    const fieldX = hudX + hudW + pad + Math.max(0, (availW - fieldSize) / 2);
    const fieldY = top + pad + Math.max(0, (availH - fieldSize) / 2);
    return {
      w,
      h,
      dpr,
      toolbarH: top,
      compact,
      sideHud: true,
      hudX,
      hudY,
      hudW,
      hudH: fieldSize,
      fieldX,
      fieldY,
      fieldSize,
      scale: fieldSize / FIELD_SIZE,
    };
  }

  const hudH = compact ? 46 : 52;
  const hudX = compact ? 8 : 12;
  const hudY = top + 2;
  const hudW = w - hudX * 2;
  const availW = Math.max(80, w - pad * 2);
  const availH = Math.max(80, h - top - hudH - pad * 2);
  const fieldSize = Math.max(80, Math.min(availW, availH));
  const fieldX = (w - fieldSize) / 2;
  const fieldY = top + hudH + pad + Math.max(0, (availH - fieldSize) / 2);

  return {
    w,
    h,
    dpr,
    toolbarH: top,
    compact,
    sideHud: false,
    hudX,
    hudY,
    hudW,
    hudH: hudH - 4,
    fieldX,
    fieldY,
    fieldSize,
    scale: fieldSize / FIELD_SIZE,
  };
}

/** Maps logical arena coordinates to CSS pixels. */
export function fieldToScreen(layout: ArenaLayout, x: number, y: number): Point {
  return {
    x: layout.fieldX + x * layout.scale,
    y: layout.fieldY + y * layout.scale,
  };
}

/** Screen positions for a point near a border, so wrapped artwork continues visually. */
function wrappedPositions(layout: ArenaLayout, x: number, y: number): Point[] {
  const edge = 30;
  const xs = [0];
  if (x < edge) xs.push(FIELD_SIZE);
  else if (x > FIELD_SIZE - edge) xs.push(-FIELD_SIZE);
  const ys = [0];
  if (y < edge) ys.push(FIELD_SIZE);
  else if (y > FIELD_SIZE - edge) ys.push(-FIELD_SIZE);
  const points: Point[] = [];
  for (const ox of xs) {
    for (const oy of ys) points.push(fieldToScreen(layout, x + ox, y + oy));
  }
  return points;
}

function snakeColor(t: number): string {
  const ratio = clamp(t, 0, 1);
  const hue = 82 + ratio * 158;
  const lightness = 70 - ratio * 16;
  return `hsl(${hue} 88% ${lightness}%)`;
}

function fieldRadius(layout: ArenaLayout): number {
  return Math.max(10, Math.min(30, 26 * Math.max(0.5, layout.scale)));
}

export function drawScene(
  ctx: CanvasRenderingContext2D,
  layout: ArenaLayout,
  engine: SnakeArenaEngine,
  visual: VisualState,
): void {
  ctx.setTransform(layout.dpr, 0, 0, layout.dpr, 0, 0);
  ctx.clearRect(0, 0, layout.w, layout.h);
  drawBackdrop(ctx, layout, visual);

  ctx.save();
  ctx.translate(visual.shakeX, visual.shakeY);
  drawField(ctx, layout, engine, visual);
  ctx.restore();

  drawHud(ctx, layout, engine, visual);
  drawBanner(ctx, layout, visual);

  if (engine.status === 'idle') {
    drawStartOverlay(ctx, layout, visual);
  } else if (engine.status === 'finished') {
    drawGameOverOverlay(ctx, layout, engine, visual);
  } else if (engine.status === 'paused' || visual.paused) {
    drawPausedOverlay(ctx, layout);
  }
}

function drawBackdrop(
  ctx: CanvasRenderingContext2D,
  layout: ArenaLayout,
  visual: VisualState,
): void {
  const { w, h } = layout;
  const base = ctx.createLinearGradient(0, 0, w, h);
  base.addColorStop(0, '#03060d');
  base.addColorStop(0.52, '#070a18');
  base.addColorStop(1, '#0b071d');
  ctx.fillStyle = base;
  ctx.fillRect(0, 0, w, h);

  const drift = visual.reducedMotion ? 0 : Math.sin(visual.timeMs / 5200) * 22;
  const lime = ctx.createRadialGradient(
    w * 0.18 + drift,
    h * 0.06,
    0,
    w * 0.18,
    h * 0.06,
    w * 0.62,
  );
  lime.addColorStop(0, 'rgba(163, 230, 53, 0.13)');
  lime.addColorStop(1, 'rgba(163, 230, 53, 0)');
  ctx.fillStyle = lime;
  ctx.fillRect(0, 0, w, h);

  const violet = ctx.createRadialGradient(
    w * 0.86 - drift,
    h * 0.94,
    0,
    w * 0.86,
    h * 0.94,
    w * 0.66,
  );
  violet.addColorStop(0, 'rgba(129, 140, 248, 0.16)');
  violet.addColorStop(1, 'rgba(129, 140, 248, 0)');
  ctx.fillStyle = violet;
  ctx.fillRect(0, 0, w, h);

  ctx.fillStyle = 'rgba(226, 232, 240, 0.05)';
  const step = 32;
  for (let y = 16; y < h; y += step) {
    for (let x = 16; x < w; x += step) {
      ctx.fillRect(x, y, 1, 1);
    }
  }
}

function drawField(
  ctx: CanvasRenderingContext2D,
  layout: ArenaLayout,
  engine: SnakeArenaEngine,
  visual: VisualState,
): void {
  const x = layout.fieldX;
  const y = layout.fieldY;
  const size = layout.fieldSize;
  const radius = fieldRadius(layout);
  const state = engine.state;

  ctx.save();
  roundRectPath(ctx, x, y, size, size, radius);
  ctx.clip();

  const base = ctx.createLinearGradient(x, y, x + size, y + size);
  base.addColorStop(0, '#061017');
  base.addColorStop(0.48, '#070b1e');
  base.addColorStop(1, '#0d0922');
  ctx.fillStyle = base;
  ctx.fillRect(x, y, size, size);

  const pulse = visual.reducedMotion ? 0.5 : 0.5 + 0.5 * Math.sin(visual.timeMs / 1800);
  const glow = ctx.createRadialGradient(
    x + size * 0.5,
    y + size * 0.5,
    0,
    x + size * 0.5,
    y + size * 0.5,
    size * 0.72,
  );
  glow.addColorStop(0, `rgba(163, 230, 53, ${0.045 + pulse * 0.03})`);
  glow.addColorStop(0.55, 'rgba(45, 212, 191, 0.035)');
  glow.addColorStop(1, 'rgba(129, 140, 248, 0)');
  ctx.fillStyle = glow;
  ctx.fillRect(x, y, size, size);

  drawGrid(ctx, layout, visual);
  drawSpectrumBands(ctx, layout, visual);

  if (state.bonus) drawGold(ctx, layout, state.bonus, visual);
  if (state.powerup) drawPowerup(ctx, layout, state.powerup, visual);
  drawFood(ctx, layout, state.food, visual);
  drawObstacles(ctx, layout, state.obstacles, visual);
  drawParticles(ctx, layout, visual);
  drawSnake(ctx, layout, engine, visual);

  if (visual.deathFlash > 0) {
    ctx.fillStyle = `rgba(244, 63, 94, ${visual.deathFlash * 0.2})`;
    ctx.fillRect(x, y, size, size);
  }

  ctx.restore();

  // Neon frame.
  ctx.save();
  roundRectPath(ctx, x, y, size, size, radius);
  ctx.strokeStyle = 'rgba(163, 230, 53, 0.5)';
  ctx.lineWidth = 2;
  ctx.shadowColor = 'rgba(163, 230, 53, 0.55)';
  ctx.shadowBlur = 14;
  ctx.stroke();
  ctx.restore();

  ctx.save();
  roundRectPath(ctx, x + 3, y + 3, size - 6, size - 6, Math.max(4, radius - 3));
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.05)';
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.restore();

  // Corner brackets.
  const arm = Math.max(12, 28 * Math.max(0.5, layout.scale));
  ctx.save();
  ctx.strokeStyle = 'rgba(192, 132, 252, 0.75)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(x + 12, y + arm);
  ctx.lineTo(x + 12, y + 12);
  ctx.lineTo(x + arm, y + 12);
  ctx.moveTo(x + size - arm, y + 12);
  ctx.lineTo(x + size - 12, y + 12);
  ctx.lineTo(x + size - 12, y + arm);
  ctx.moveTo(x + 12, y + size - arm);
  ctx.lineTo(x + 12, y + size - 12);
  ctx.lineTo(x + arm, y + size - 12);
  ctx.moveTo(x + size - arm, y + size - 12);
  ctx.lineTo(x + size - 12, y + size - 12);
  ctx.lineTo(x + size - 12, y + size - arm);
  ctx.stroke();
  ctx.restore();
}

function drawGrid(ctx: CanvasRenderingContext2D, layout: ArenaLayout, visual: VisualState): void {
  const x = layout.fieldX;
  const y = layout.fieldY;
  const size = layout.fieldSize;
  const divisions = 12;
  const step = size / divisions;
  const pulse = visual.reducedMotion ? 0.5 : 0.5 + 0.5 * Math.sin(visual.timeMs / 2400);

  ctx.save();
  ctx.strokeStyle = `rgba(45, 212, 191, ${0.05 + pulse * 0.025})`;
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let index = 1; index < divisions; index += 1) {
    const px = x + index * step;
    const py = y + index * step;
    ctx.moveTo(px, y);
    ctx.lineTo(px, y + size);
    ctx.moveTo(x, py);
    ctx.lineTo(x + size, py);
  }
  ctx.stroke();

  ctx.fillStyle = `rgba(163, 230, 53, ${0.16 + pulse * 0.08})`;
  const dot = Math.max(1, 1.4 * Math.max(0.6, layout.scale));
  for (let row = 1; row < divisions; row += 1) {
    for (let column = 1; column < divisions; column += 1) {
      ctx.fillRect(x + column * step - dot / 2, y + row * step - dot / 2, dot, dot);
    }
  }

  if (!visual.reducedMotion) {
    const scanY = y + ((visual.timeMs * 0.05) % (size + 90)) - 45;
    const scan = ctx.createLinearGradient(0, scanY - 26, 0, scanY + 26);
    scan.addColorStop(0, 'rgba(163, 230, 53, 0)');
    scan.addColorStop(0.5, 'rgba(163, 230, 53, 0.05)');
    scan.addColorStop(1, 'rgba(163, 230, 53, 0)');
    ctx.fillStyle = scan;
    ctx.fillRect(x, scanY - 26, size, 52);
  }
  ctx.restore();
}

/** Faint diagonal "circuit" bands that give the arena its own texture. */
function drawSpectrumBands(
  ctx: CanvasRenderingContext2D,
  layout: ArenaLayout,
  visual: VisualState,
): void {
  const { fieldX: x, fieldY: y, fieldSize: size, scale } = layout;
  const drift = visual.reducedMotion ? 0 : Math.sin(visual.timeMs / 6000) * 14 * scale;
  ctx.save();
  ctx.lineWidth = Math.max(1, 2 * scale);
  const bands = [
    { color: 'rgba(45, 212, 191, 0.12)', offset: size * 0.24 },
    { color: 'rgba(129, 140, 248, 0.1)', offset: size * 0.62 },
  ];
  for (const band of bands) {
    ctx.strokeStyle = band.color;
    ctx.beginPath();
    ctx.moveTo(x, y + band.offset + drift);
    ctx.lineTo(x + size, y + band.offset - size * 0.22 + drift);
    ctx.stroke();
  }
  ctx.strokeStyle = 'rgba(251, 113, 133, 0.09)';
  ctx.beginPath();
  ctx.moveTo(x + size * 0.1, y + size);
  ctx.lineTo(x + size, y + size * 0.36);
  ctx.stroke();
  ctx.restore();
}

function drawFood(
  ctx: CanvasRenderingContext2D,
  layout: ArenaLayout,
  food: Food,
  visual: VisualState,
): void {
  const screen = fieldToScreen(layout, food.x, food.y);
  const radius = Math.max(3, FOOD_RADIUS * layout.scale);
  const bob = visual.reducedMotion ? 0 : Math.sin(visual.timeMs / 380 + 1.2) * 1.6 * layout.scale;

  ctx.save();
  ctx.translate(screen.x, screen.y + bob);

  const halo = ctx.createRadialGradient(0, 0, 0, 0, 0, radius * 2.8);
  halo.addColorStop(0, 'rgba(251, 113, 133, 0.42)');
  halo.addColorStop(1, 'rgba(251, 113, 133, 0)');
  ctx.fillStyle = halo;
  ctx.beginPath();
  ctx.arc(0, 0, radius * 2.8, 0, Math.PI * 2);
  ctx.fill();

  if (!visual.reducedMotion) {
    ctx.save();
    ctx.rotate(visual.timeMs / 900);
    ctx.strokeStyle = 'rgba(251, 113, 133, 0.6)';
    ctx.lineWidth = Math.max(1, 1.4 * layout.scale);
    ctx.setLineDash([radius * 1.1, radius * 0.9]);
    ctx.beginPath();
    ctx.arc(0, 0, radius * 1.6, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }

  const core = ctx.createRadialGradient(-radius * 0.3, -radius * 0.35, 0, 0, 0, radius);
  core.addColorStop(0, COLORS.coralLight);
  core.addColorStop(0.5, COLORS.coral);
  core.addColorStop(1, '#9f1239');
  ctx.fillStyle = core;
  ctx.beginPath();
  ctx.arc(0, 0, radius, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = 'rgba(255, 255, 255, 0.9)';
  ctx.beginPath();
  ctx.arc(-radius * 0.3, -radius * 0.35, Math.max(1, radius * 0.22), 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function starPath(
  ctx: CanvasRenderingContext2D,
  outer: number,
  inner: number,
  points: number,
): void {
  ctx.beginPath();
  for (let index = 0; index < points * 2; index += 1) {
    const angle = (index * Math.PI) / points - Math.PI / 2;
    const radius = index % 2 === 0 ? outer : inner;
    const x = Math.cos(angle) * radius;
    const y = Math.sin(angle) * radius;
    if (index === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.closePath();
}

function drawGold(
  ctx: CanvasRenderingContext2D,
  layout: ArenaLayout,
  gold: Food,
  visual: VisualState,
): void {
  const screen = fieldToScreen(layout, gold.x, gold.y);
  const radius = Math.max(4, GOLD_RADIUS * layout.scale);
  const spin = visual.reducedMotion ? 0 : (visual.timeMs / 1000) * 1.4;
  const fade = clamp(gold.life / 1.6, 0, 1);

  ctx.save();
  ctx.globalAlpha = fade;
  ctx.translate(screen.x, screen.y);

  const halo = ctx.createRadialGradient(0, 0, 0, 0, 0, radius * 3);
  halo.addColorStop(0, 'rgba(251, 191, 36, 0.46)');
  halo.addColorStop(1, 'rgba(251, 191, 36, 0)');
  ctx.fillStyle = halo;
  ctx.beginPath();
  ctx.arc(0, 0, radius * 3, 0, Math.PI * 2);
  ctx.fill();

  ctx.save();
  ctx.rotate(spin);
  const body = ctx.createLinearGradient(0, -radius, 0, radius);
  body.addColorStop(0, COLORS.goldLight);
  body.addColorStop(0.55, COLORS.gold);
  body.addColorStop(1, '#b45309');
  ctx.fillStyle = body;
  ctx.shadowColor = 'rgba(251, 191, 36, 0.7)';
  ctx.shadowBlur = 12 * Math.max(0.6, layout.scale);
  starPath(ctx, radius * 1.5, radius * 0.68, 5);
  ctx.fill();
  ctx.shadowBlur = 0;
  ctx.strokeStyle = 'rgba(255, 251, 235, 0.75)';
  ctx.lineWidth = Math.max(1, layout.scale);
  ctx.stroke();
  ctx.restore();

  const remaining = gold.life / gold.maxLife;
  if (remaining < 0.5) {
    ctx.strokeStyle = 'rgba(251, 191, 36, 0.75)';
    ctx.lineWidth = Math.max(1.2, 2 * layout.scale);
    ctx.beginPath();
    ctx.arc(0, 0, radius * 2, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * remaining);
    ctx.stroke();
  }
  ctx.restore();
}

function drawPowerup(
  ctx: CanvasRenderingContext2D,
  layout: ArenaLayout,
  powerup: Powerup,
  visual: VisualState,
): void {
  const screen = fieldToScreen(layout, powerup.x, powerup.y);
  const radius = Math.max(4, POWERUP_RADIUS * layout.scale);
  const spin = visual.reducedMotion ? 0 : -(visual.timeMs / 1400);
  const pulse = visual.reducedMotion ? 0.5 : 0.5 + 0.5 * Math.sin(visual.timeMs / 460);
  const fade = clamp(powerup.life / 1.6, 0, 1);

  ctx.save();
  ctx.globalAlpha = fade;
  ctx.translate(screen.x, screen.y);

  const halo = ctx.createRadialGradient(0, 0, 0, 0, 0, radius * 2.9);
  halo.addColorStop(0, `rgba(192, 132, 252, ${0.34 + pulse * 0.14})`);
  halo.addColorStop(1, 'rgba(192, 132, 252, 0)');
  ctx.fillStyle = halo;
  ctx.beginPath();
  ctx.arc(0, 0, radius * 2.9, 0, Math.PI * 2);
  ctx.fill();

  ctx.rotate(spin);
  ctx.beginPath();
  for (let index = 0; index < 6; index += 1) {
    const angle = (index * Math.PI) / 3;
    const x = Math.cos(angle) * radius * 1.35;
    const y = Math.sin(angle) * radius * 1.35;
    if (index === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.closePath();
  ctx.fillStyle = 'rgba(49, 18, 82, 0.85)';
  ctx.fill();
  ctx.strokeStyle = COLORS.shield;
  ctx.lineWidth = Math.max(1.4, 2 * layout.scale);
  ctx.shadowColor = 'rgba(192, 132, 252, 0.8)';
  ctx.shadowBlur = 10 * Math.max(0.6, layout.scale);
  ctx.stroke();
  ctx.shadowBlur = 0;

  ctx.rotate(-spin);
  ctx.fillStyle = COLORS.shieldLight;
  ctx.beginPath();
  ctx.moveTo(0, -radius * 0.72);
  ctx.lineTo(radius * 0.62, -radius * 0.3);
  ctx.lineTo(radius * 0.62, radius * 0.2);
  ctx.quadraticCurveTo(0, radius * 0.85, -radius * 0.62, radius * 0.2);
  ctx.lineTo(-radius * 0.62, -radius * 0.3);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

function drawObstacles(
  ctx: CanvasRenderingContext2D,
  layout: ArenaLayout,
  obstacles: readonly Obstacle[],
  visual: VisualState,
): void {
  const pulse = visual.reducedMotion ? 0.5 : 0.5 + 0.5 * Math.sin(visual.timeMs / 720);
  for (const obstacle of obstacles) {
    const half = (obstacle.size / 2) * layout.scale;
    const positions = wrappedPositions(layout, obstacle.x, obstacle.y);
    for (const screen of positions) {
      const x = screen.x - half;
      const y = screen.y - half;
      const size = half * 2;
      const radius = Math.max(3, 5 * layout.scale);

      ctx.save();
      const body = ctx.createLinearGradient(x, y, x + size, y + size);
      body.addColorStop(0, 'rgba(127, 29, 29, 0.95)');
      body.addColorStop(0.55, 'rgba(76, 5, 25, 0.95)');
      body.addColorStop(1, 'rgba(49, 18, 82, 0.95)');
      ctx.fillStyle = body;
      roundRectPath(ctx, x, y, size, size, radius);
      ctx.fill();

      ctx.save();
      roundRectPath(ctx, x, y, size, size, radius);
      ctx.clip();
      ctx.strokeStyle = `rgba(244, 63, 94, ${0.16 + pulse * 0.12})`;
      ctx.lineWidth = Math.max(1, 1.6 * layout.scale);
      const stripe = Math.max(5, 7 * layout.scale);
      ctx.beginPath();
      for (let offset = -size; offset < size * 2; offset += stripe) {
        ctx.moveTo(x + offset, y + size);
        ctx.lineTo(x + offset + size, y);
      }
      ctx.stroke();
      ctx.restore();

      roundRectPath(ctx, x, y, size, size, radius);
      ctx.strokeStyle = 'rgba(251, 113, 133, 0.85)';
      ctx.lineWidth = Math.max(1.2, 1.8 * layout.scale);
      ctx.shadowColor = 'rgba(244, 63, 94, 0.6)';
      ctx.shadowBlur = 8 * Math.max(0.6, layout.scale);
      ctx.stroke();
      ctx.restore();
    }
  }
}

function drawParticles(
  ctx: CanvasRenderingContext2D,
  layout: ArenaLayout,
  visual: VisualState,
): void {
  if (visual.particles.length === 0) return;
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  for (const particle of visual.particles) {
    const screen = fieldToScreen(layout, particle.x, particle.y);
    const alpha = clamp(particle.life / particle.maxLife, 0, 1);
    ctx.globalAlpha = alpha * 0.9;
    ctx.fillStyle = particle.color;
    ctx.beginPath();
    ctx.arc(screen.x, screen.y, Math.max(0.6, particle.size * layout.scale), 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

function drawSnake(
  ctx: CanvasRenderingContext2D,
  layout: ArenaLayout,
  engine: SnakeArenaEngine,
  visual: VisualState,
): void {
  const body = engine.state.body;
  if (body.length === 0) return;
  const scale = layout.scale;
  const bodyRadius = Math.max(2.4, 7.5 * scale);
  const count = Math.max(1, body.length - 1);

  // Glow pass (tail first, so the head stays on top).
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  for (let index = body.length - 1; index >= 0; index -= 1) {
    const point = body[index]!;
    const t = index / count;
    ctx.globalAlpha = 0.11 + (1 - t) * 0.05;
    ctx.fillStyle = snakeColor(t);
    for (const screen of wrappedPositions(layout, point.x, point.y)) {
      ctx.beginPath();
      ctx.arc(screen.x, screen.y, bodyRadius * 2.1, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  ctx.restore();

  for (let index = body.length - 1; index >= 0; index -= 1) {
    const point = body[index]!;
    const t = index / count;
    ctx.fillStyle = snakeColor(t);
    ctx.globalAlpha = t > 0.82 ? 1 - (t - 0.82) * 2.2 : 1;
    for (const screen of wrappedPositions(layout, point.x, point.y)) {
      ctx.beginPath();
      ctx.arc(screen.x, screen.y, bodyRadius, 0, Math.PI * 2);
      ctx.fill();
    }
    if (index % 2 === 0 && layout.scale > 0.5) {
      ctx.fillStyle = 'rgba(255, 255, 255, 0.16)';
      for (const screen of wrappedPositions(layout, point.x, point.y)) {
        ctx.beginPath();
        ctx.arc(
          screen.x - bodyRadius * 0.28,
          screen.y - bodyRadius * 0.3,
          bodyRadius * 0.3,
          0,
          Math.PI * 2,
        );
        ctx.fill();
      }
    }
  }
  ctx.globalAlpha = 1;

  const head = body[0];
  if (!head) return;
  const heading = engine.state.heading;
  const forwardX = Math.cos(heading);
  const forwardY = Math.sin(heading);
  const sideX = -forwardY;
  const sideY = forwardX;

  for (const screen of wrappedPositions(layout, head.x, head.y)) {
    ctx.save();
    ctx.translate(screen.x, screen.y);

    if (visual.shield) {
      const shieldPulse = visual.reducedMotion ? 0.6 : 0.6 + 0.4 * Math.sin(visual.timeMs / 240);
      ctx.strokeStyle = `rgba(192, 132, 252, ${0.55 + shieldPulse * 0.25})`;
      ctx.lineWidth = Math.max(1.4, 2 * scale);
      ctx.shadowColor = 'rgba(192, 132, 252, 0.8)';
      ctx.shadowBlur = 12 * Math.max(0.6, scale);
      ctx.beginPath();
      ctx.arc(0, 0, HEAD_RADIUS * 1.9 * scale, 0, Math.PI * 2);
      ctx.stroke();
      ctx.shadowBlur = 0;
    }

    const headGlow = ctx.createRadialGradient(0, 0, 0, 0, 0, HEAD_RADIUS * 3 * scale);
    headGlow.addColorStop(
      0,
      `rgba(236, 252, 203, ${0.34 + visual.eatFlash * 0.3 + visual.shieldPulse * 0.2})`,
    );
    headGlow.addColorStop(1, 'rgba(163, 230, 53, 0)');
    ctx.fillStyle = headGlow;
    ctx.beginPath();
    ctx.arc(0, 0, HEAD_RADIUS * 3 * scale, 0, Math.PI * 2);
    ctx.fill();

    const headBody = ctx.createRadialGradient(
      -HEAD_RADIUS * 0.3 * scale,
      -HEAD_RADIUS * 0.35 * scale,
      0,
      0,
      0,
      HEAD_RADIUS * 1.05 * scale,
    );
    headBody.addColorStop(0, '#ffffff');
    headBody.addColorStop(0.5, COLORS.limeLight);
    headBody.addColorStop(1, COLORS.lime);
    ctx.fillStyle = headBody;
    ctx.beginPath();
    ctx.arc(0, 0, HEAD_RADIUS * 1.05 * scale, 0, Math.PI * 2);
    ctx.fill();

    // Eyes face the direction of travel.
    const eyeForward = HEAD_RADIUS * 0.36 * scale;
    const eyeSide = HEAD_RADIUS * 0.46 * scale;
    for (const sign of [-1, 1]) {
      const ex = forwardX * eyeForward + sideX * eyeSide * sign;
      const ey = forwardY * eyeForward + sideY * eyeSide * sign;
      ctx.fillStyle = '#f8fafc';
      ctx.beginPath();
      ctx.arc(ex, ey, Math.max(1.2, HEAD_RADIUS * 0.27 * scale), 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#0b1120';
      ctx.beginPath();
      ctx.arc(
        ex + forwardX * scale,
        ey + forwardY * scale,
        Math.max(0.7, HEAD_RADIUS * 0.13 * scale),
        0,
        Math.PI * 2,
      );
      ctx.fill();
    }

    // Flicking tongue.
    const flicker =
      visual.reducedMotion || visual.timeMs % 1800 > 1250
        ? 0
        : Math.sin(visual.timeMs / 90) * 0.5 + 0.5;
    if (flicker > 0.15) {
      const start = HEAD_RADIUS * 1.02 * scale;
      const end = HEAD_RADIUS * (1.45 + flicker * 0.5) * scale;
      ctx.strokeStyle = COLORS.coral;
      ctx.lineWidth = Math.max(1, 1.5 * scale);
      ctx.beginPath();
      ctx.moveTo(forwardX * start, forwardY * start);
      ctx.lineTo(forwardX * end, forwardY * end);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(forwardX * end, forwardY * end);
      ctx.lineTo(
        forwardX * (end - 2 * scale) + sideX * 2.4 * scale,
        forwardY * (end - 2 * scale) + sideY * 2.4 * scale,
      );
      ctx.moveTo(forwardX * end, forwardY * end);
      ctx.lineTo(
        forwardX * (end - 2 * scale) - sideX * 2.4 * scale,
        forwardY * (end - 2 * scale) - sideY * 2.4 * scale,
      );
      ctx.stroke();
    }

    ctx.restore();
  }

  if (!visual.reducedMotion && (visual.surge > 0 || engine.status === 'playing')) {
    drawSpeedLines(ctx, layout, head, heading, visual);
  }
}

function drawSpeedLines(
  ctx: CanvasRenderingContext2D,
  layout: ArenaLayout,
  head: Vec,
  heading: number,
  visual: VisualState,
): void {
  const surge = visual.surge > 0;
  const intensity = surge
    ? 1
    : clamp((visual.speed - BASE_SPEED) / (MAX_SPEED - BASE_SPEED), 0, 0.45);
  if (intensity <= 0.02) return;
  const screen = fieldToScreen(layout, head.x, head.y);
  const backX = -Math.cos(heading);
  const backY = -Math.sin(heading);
  const sideX = -Math.sin(heading);
  const sideY = Math.cos(heading);
  const length = (surge ? 46 : 26) * layout.scale * (0.7 + intensity * 0.6);
  const time = visual.timeMs / 110;

  ctx.save();
  ctx.lineCap = 'round';
  ctx.strokeStyle = surge ? 'rgba(251, 191, 36, 0.55)' : 'rgba(45, 212, 191, 0.35)';
  ctx.lineWidth = Math.max(1, 1.6 * layout.scale);
  for (let index = 0; index < 3; index += 1) {
    const offset = Math.sin(time + index * 2.1) * 8 * layout.scale;
    const spread = (index - 1) * 7 * layout.scale;
    const startX =
      screen.x + backX * (HEAD_RADIUS * 1.6 * layout.scale) + sideX * (spread + offset);
    const startY =
      screen.y + backY * (HEAD_RADIUS * 1.6 * layout.scale) + sideY * (spread + offset);
    ctx.beginPath();
    ctx.moveTo(startX, startY);
    ctx.lineTo(startX + backX * length, startY + backY * length);
    ctx.stroke();
  }
  ctx.restore();
}

function drawHud(
  ctx: CanvasRenderingContext2D,
  layout: ArenaLayout,
  engine: SnakeArenaEngine,
  visual: VisualState,
): void {
  const { hudX, hudY, hudW, hudH } = layout;
  const state = engine.state;

  ctx.save();
  roundRectPath(ctx, hudX, hudY, hudW, hudH, 10);
  ctx.fillStyle = 'rgba(5, 9, 20, 0.72)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(163, 230, 53, 0.22)';
  ctx.lineWidth = 1;
  ctx.stroke();

  const entries = [
    { label: '得分', value: formatScore(state.score), accent: COLORS.lime },
    { label: '长度', value: String(state.body.length), accent: COLORS.teal },
    { label: '最高', value: formatScore(visual.highScore), accent: COLORS.gold },
    { label: '速度', value: formatSpeed(visual.speed), accent: COLORS.indigo },
  ];

  ctx.textBaseline = 'middle';
  if (layout.sideHud) {
    const gap = 6;
    const tileH = (hudH - gap * 3 - 8) / 4;
    entries.forEach((entry, index) => {
      const tileY = hudY + 4 + index * (tileH + gap);
      drawHudTile(
        ctx,
        hudX + 6,
        tileY,
        hudW - 12,
        tileH,
        entry.label,
        entry.value,
        entry.accent,
        layout,
        true,
      );
    });
  } else {
    const gap = 5;
    const inset = layout.compact ? 4 : 6;
    const tileW = (hudW - inset * 2 - gap * 3) / 4;
    entries.forEach((entry, index) => {
      const tileX = hudX + inset + index * (tileW + gap);
      drawHudTile(
        ctx,
        tileX,
        hudY + 4,
        tileW,
        hudH - 8,
        entry.label,
        entry.value,
        entry.accent,
        layout,
        false,
      );
    });
  }

  if (visual.surge > 0) {
    const ratio = clamp(visual.surge / SURGE_TIME, 0, 1);
    const barX = hudX + 10;
    const barY = hudY + hudH + 3;
    const barW = hudW - 20;
    ctx.fillStyle = 'rgba(251, 191, 36, 0.18)';
    roundRectPath(ctx, barX, barY, barW, 3, 1.5);
    ctx.fill();
    ctx.fillStyle = 'rgba(251, 191, 36, 0.9)';
    roundRectPath(ctx, barX, barY, barW * ratio, 3, 1.5);
    ctx.fill();
  }
  ctx.restore();
}

function drawHudTile(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  label: string,
  value: string,
  accent: string,
  layout: ArenaLayout,
  side: boolean,
): void {
  ctx.save();
  roundRectPath(ctx, x, y, w, h, 6);
  ctx.fillStyle = 'rgba(255, 255, 255, 0.035)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.12)';
  ctx.lineWidth = 1;
  ctx.stroke();

  ctx.textAlign = 'left';
  const padding = side ? 6 : 7;
  const labelSize = side ? 9 : layout.compact ? 8 : 9;
  const valueSize = side
    ? Math.min(18, Math.max(13, layout.fieldSize * 0.032))
    : layout.compact
      ? 14
      : 16;

  ctx.font = `600 ${labelSize}px ${FONT_FAMILY}`;
  ctx.fillStyle = COLORS.muted;
  if (side) {
    ctx.textBaseline = 'top';
    ctx.fillText(label, x + padding, y + padding);
  } else {
    ctx.textBaseline = 'middle';
    ctx.fillText(label, x + padding, y + h * 0.34);
  }

  ctx.font = `800 ${valueSize}px ${FONT_FAMILY}`;
  ctx.fillStyle = accent;
  if (side) {
    ctx.textBaseline = 'bottom';
    ctx.fillText(value, x + padding, y + h - padding);
  } else {
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(value, x + padding, y + h * 0.68);
  }
  ctx.restore();
}

function drawBanner(ctx: CanvasRenderingContext2D, layout: ArenaLayout, visual: VisualState): void {
  if (visual.bannerTimer <= 0 || visual.bannerText.length === 0) return;
  const { fieldX: x, fieldY: y, fieldSize: size } = layout;
  const alpha = clamp(visual.bannerTimer * 2, 0, 1);
  const fontSize = Math.max(10, Math.min(15, size * 0.036));
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.font = `700 ${fontSize}px ${FONT_FAMILY}`;
  const width = ctx.measureText(visual.bannerText).width + fontSize * 2;
  const height = fontSize * 2;
  const bx = x + (size - width) / 2;
  const by = y + size * 0.07;
  roundRectPath(ctx, bx, by, width, height, height / 2);
  ctx.fillStyle = 'rgba(6, 12, 26, 0.82)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(251, 191, 36, 0.55)';
  ctx.lineWidth = 1.4;
  ctx.stroke();
  ctx.fillStyle = COLORS.goldLight;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(visual.bannerText, x + size / 2, by + height / 2);
  ctx.restore();
}

function overlayPanel(
  ctx: CanvasRenderingContext2D,
  layout: ArenaLayout,
  widthRatio: number,
  height: number,
): { x: number; y: number; w: number; h: number } {
  const { fieldX: fx, fieldY: fy, fieldSize: size } = layout;
  const w = Math.min(size * widthRatio, 400);
  const h = height;
  const x = fx + (size - w) / 2;
  const y = fy + (size - h) / 2;
  ctx.save();
  roundRectPath(ctx, x, y, w, h, 16);
  ctx.fillStyle = 'rgba(4, 8, 18, 0.86)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(163, 230, 53, 0.32)';
  ctx.lineWidth = 1.4;
  ctx.stroke();
  ctx.restore();
  return { x, y, w, h };
}

function drawStartOverlay(
  ctx: CanvasRenderingContext2D,
  layout: ArenaLayout,
  visual: VisualState,
): void {
  const { fieldX: fx, fieldY: fy, fieldSize: size } = layout;
  ctx.save();
  ctx.fillStyle = 'rgba(3, 6, 14, 0.55)';
  ctx.fillRect(fx, fy, size, size);

  const height = Math.min(size * 0.72, 300);
  const panel = overlayPanel(ctx, layout, 0.86, height);
  const centerX = panel.x + panel.w / 2;
  const titleSize = Math.max(16, Math.min(30, size * 0.078));
  const small = Math.max(8, Math.min(12, size * 0.031));
  const line = Math.max(11, Math.min(16, size * 0.043));

  let cursorY = panel.y + height * 0.19;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  const titleGradient = ctx.createLinearGradient(panel.x, cursorY, panel.x + panel.w, cursorY);
  titleGradient.addColorStop(0, COLORS.lime);
  titleGradient.addColorStop(0.55, '#f8fafc');
  titleGradient.addColorStop(1, COLORS.indigo);
  ctx.font = `900 ${titleSize}px ${FONT_FAMILY}`;
  ctx.fillStyle = titleGradient;
  ctx.fillText('霓虹蛇王', centerX, cursorY);

  cursorY += titleSize * 0.95;
  ctx.font = `700 ${small}px ${FONT_FAMILY}`;
  ctx.fillStyle = 'rgba(148, 163, 184, 0.85)';
  ctx.fillText('NEON SNAKE ARENA', centerX, cursorY);

  cursorY += titleSize * 0.85;
  ctx.font = `600 ${line}px ${FONT_FAMILY}`;
  ctx.fillStyle = COLORS.text;
  ctx.fillText('方向键 / WASD 转向 · 滑动屏幕', centerX, cursorY);

  cursorY += line * 1.55;
  ctx.fillStyle = COLORS.muted;
  ctx.font = `500 ${line * 0.86}px ${FONT_FAMILY}`;
  ctx.fillText('穿屏环绕 · 吃果实变长 · 躲开障碍', centerX, cursorY);
  ctx.fillText('金色果实加分并冲刺，护盾可挡一次撞击', centerX, cursorY + line * 1.25);

  const hintSize = Math.max(10, Math.min(14, size * 0.038));
  const hintW = Math.max(120, panel.w * 0.62);
  const hintH = hintSize * 2.4;
  const hintX = centerX - hintW / 2;
  const hintY = panel.y + height - hintH - height * 0.08;
  roundRectPath(ctx, hintX, hintY, hintW, hintH, hintH / 2);
  ctx.fillStyle = 'rgba(163, 230, 53, 0.12)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(163, 230, 53, 0.6)';
  ctx.lineWidth = 1.2;
  ctx.stroke();
  ctx.font = `700 ${hintSize}px ${FONT_FAMILY}`;
  ctx.fillStyle = COLORS.limeLight;
  const blink = visual.reducedMotion ? 1 : 0.75 + 0.25 * Math.sin(visual.timeMs / 420);
  ctx.globalAlpha = blink;
  ctx.fillText('按 空格 / 点击 开始', centerX, hintY + hintH / 2);
  ctx.globalAlpha = 1;

  ctx.font = `600 ${small}px ${FONT_FAMILY}`;
  ctx.fillStyle = 'rgba(148, 163, 184, 0.8)';
  ctx.fillText(`最高分 ${formatScore(visual.highScore)}`, centerX, panel.y + height * 0.62);
  ctx.restore();
}

function drawGameOverOverlay(
  ctx: CanvasRenderingContext2D,
  layout: ArenaLayout,
  engine: SnakeArenaEngine,
  visual: VisualState,
): void {
  const { fieldX: fx, fieldY: fy, fieldSize: size } = layout;
  ctx.save();
  ctx.fillStyle = 'rgba(3, 6, 14, 0.58)';
  ctx.fillRect(fx, fy, size, size);

  const height = Math.min(size * 0.76, 330);
  const panel = overlayPanel(ctx, layout, 0.88, height);
  const centerX = panel.x + panel.w / 2;
  const titleSize = Math.max(15, Math.min(26, size * 0.068));
  const valueSize = Math.max(14, Math.min(24, size * 0.062));
  const labelSize = Math.max(8, Math.min(11, size * 0.029));
  const line = Math.max(10, Math.min(14, size * 0.038));

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  let cursorY = panel.y + height * 0.15;

  ctx.font = `900 ${titleSize}px ${FONT_FAMILY}`;
  ctx.fillStyle = '#f8fafc';
  ctx.fillText('本局结束', centerX, cursorY);

  cursorY += titleSize * 0.9;
  ctx.font = `600 ${line}px ${FONT_FAMILY}`;
  ctx.fillStyle = COLORS.muted;
  const cause =
    visual.deathCause === 'self'
      ? '撞上了自己的身体'
      : visual.deathCause === 'obstacle'
        ? '撞上了霓虹障碍'
        : '运行结束';
  ctx.fillText(cause, centerX, cursorY);

  const summary = visual.summary;
  const score = summary?.score ?? engine.state.score;
  const length = summary?.length ?? engine.state.body.length;
  const statY = panel.y + height * 0.4;
  const statWidth = panel.w * 0.28;
  const stats = [
    { label: '得分', value: formatScore(score), color: COLORS.lime },
    { label: '长度', value: String(length), color: COLORS.teal },
    { label: '最高分', value: formatScore(visual.highScore), color: COLORS.gold },
  ];
  stats.forEach((stat, index) => {
    const cx = centerX + (index - 1) * statWidth;
    ctx.font = `600 ${labelSize}px ${FONT_FAMILY}`;
    ctx.fillStyle = COLORS.muted;
    ctx.fillText(stat.label, cx, statY);
    ctx.font = `800 ${valueSize}px ${FONT_FAMILY}`;
    ctx.fillStyle = stat.color;
    ctx.fillText(stat.value, cx, statY + valueSize * 0.95);
  });

  let hintY = panel.y + height * 0.63;
  if (visual.newRecord) {
    const badgeW = Math.max(90, panel.w * 0.42);
    const badgeH = Math.max(20, line * 1.9);
    roundRectPath(ctx, centerX - badgeW / 2, hintY - badgeH / 2, badgeW, badgeH, badgeH / 2);
    ctx.fillStyle = 'rgba(251, 191, 36, 0.16)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(251, 191, 36, 0.75)';
    ctx.lineWidth = 1.2;
    ctx.stroke();
    ctx.font = `800 ${line}px ${FONT_FAMILY}`;
    ctx.fillStyle = COLORS.goldLight;
    ctx.fillText('新纪录！', centerX, hintY);
    hintY += badgeH * 0.9;
  }

  const hintSize = Math.max(10, Math.min(14, size * 0.038));
  ctx.font = `700 ${hintSize}px ${FONT_FAMILY}`;
  ctx.fillStyle = COLORS.text;
  ctx.fillText(
    '按 空格 再来一局 · R 重开',
    centerX,
    Math.min(hintY + line * 1.4, panel.y + height * 0.84),
  );

  ctx.font = `600 ${labelSize}px ${FONT_FAMILY}`;
  ctx.fillStyle = 'rgba(148, 163, 184, 0.8)';
  ctx.fillText(
    `果实 ${summary?.foods ?? engine.state.foodsEaten} · 金色 ${
      summary?.golds ?? engine.state.goldsEaten
    } · 护盾 ${summary?.shields ?? engine.state.shieldsTaken}`,
    centerX,
    panel.y + height * 0.91,
  );
  ctx.restore();
}

function drawPausedOverlay(ctx: CanvasRenderingContext2D, layout: ArenaLayout): void {
  const { fieldX: fx, fieldY: fy, fieldSize: size } = layout;
  ctx.save();
  ctx.fillStyle = 'rgba(3, 6, 14, 0.52)';
  ctx.fillRect(fx, fy, size, size);

  const height = Math.min(size * 0.36, 150);
  const panel = overlayPanel(ctx, layout, 0.7, height);
  const centerX = panel.x + panel.w / 2;
  const titleSize = Math.max(15, Math.min(24, size * 0.062));
  const hintSize = Math.max(9, Math.min(12, size * 0.032));

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `900 ${titleSize}px ${FONT_FAMILY}`;
  ctx.fillStyle = '#f8fafc';
  ctx.fillText('已暂停', centerX, panel.y + height * 0.38);
  ctx.font = `600 ${hintSize}px ${FONT_FAMILY}`;
  ctx.fillStyle = COLORS.muted;
  ctx.fillText('点击工具栏的「继续」回到赛场', centerX, panel.y + height * 0.68);
  ctx.restore();
}
