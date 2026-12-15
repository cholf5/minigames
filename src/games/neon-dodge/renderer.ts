import {
  FIELD_SIZE,
  comboMultiplier,
  type NeonDodgeEngine,
  type Obstacle,
  type Pickup,
  type RunSummary,
} from './engine';

export const FONT_FAMILY =
  'system-ui, "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif';

const COLORS = {
  player: '#22d3ee',
  playerLight: '#a5f3fc',
  shield: '#c084fc',
  rain: '#fb7185',
  rainLight: '#fecdd3',
  seeker: '#fbbf24',
  seekerLight: '#fef3c7',
  laser: '#f43f5e',
  rotor: '#818cf8',
  ring: '#34d399',
  energy: '#22d3ee',
  energyLight: '#cffafe',
  shieldPickup: '#c084fc',
} as const;

export interface FieldLayout {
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
  fieldX: number;
  fieldY: number;
  fieldSize: number;
  /** Screen pixels per logical arena unit (uniform on both axes). */
  scale: number;
}

export interface TrailPoint {
  x: number;
  y: number;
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
  trail: readonly TrailPoint[];
  particles: readonly Particle[];
  /** Direction the player's arrow points at, in radians. */
  facing: number;
  /** 0..1 damage flash. */
  hitFlash: number;
  /** 0..1 shield activation pulse. */
  shieldPulse: number;
  shakeX: number;
  shakeY: number;
  bannerText: string;
  /** 0..1 remaining banner time. */
  bannerTimer: number;
  timeMs: number;
  reducedMotion: boolean;
  highScore: number;
  newRecord: boolean;
  summary: RunSummary | null;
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

export function formatDuration(seconds: number): string {
  const safe = Number.isFinite(seconds) ? Math.max(0, seconds) : 0;
  const total = Math.floor(safe);
  const minutes = Math.floor(total / 60);
  const rest = total % 60;
  return `${String(minutes).padStart(2, '0')}:${String(rest).padStart(2, '0')}`;
}

/** Computes the responsive layout: top HUD in portrait, side HUD in wide / short windows. */
export function computeLayout(
  width: number,
  height: number,
  dpr: number,
  toolbarH: number,
): FieldLayout {
  const w = Math.max(1, width);
  const h = Math.max(1, height);
  const top = Math.max(0, toolbarH);
  const compact = w < 430;
  const pad = compact ? 6 : Math.max(8, Math.min(18, Math.round(Math.min(w, h) * 0.018)));

  // A wide, short stage (landscape phones, narrow desktop windows) fits a much larger
  // square arena if the HUD moves into a left column instead of stealing height.
  const sideHud = w > h * 1.25 && h < 620;
  if (sideHud) {
    const hudW = Math.max(118, Math.min(176, Math.round(w * 0.19)));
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

  const hudH = compact ? 46 : 50;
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
export function fieldToScreen(layout: FieldLayout, x: number, y: number): Point {
  return {
    x: layout.fieldX + x * layout.scale,
    y: layout.fieldY + y * layout.scale,
  };
}

/** Converts a client pointer position into logical arena coordinates (unclamped). */
export function pointerToField(
  layout: FieldLayout,
  rect: { left: number; top: number },
  clientX: number,
  clientY: number,
): Point {
  if (layout.scale <= 0) return { x: FIELD_SIZE / 2, y: FIELD_SIZE / 2 };
  return {
    x: (clientX - rect.left - layout.fieldX) / layout.scale,
    y: (clientY - rect.top - layout.fieldY) / layout.scale,
  };
}

export function drawScene(
  ctx: CanvasRenderingContext2D,
  layout: FieldLayout,
  engine: NeonDodgeEngine,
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
  drawHitFlash(ctx, layout, visual);
  drawBanner(ctx, layout, visual);

  if (engine.status === 'idle') {
    drawStartOverlay(ctx, layout, engine, visual);
  } else if (engine.status === 'finished') {
    drawGameOverOverlay(ctx, layout, engine, visual);
  }
}

function drawBackdrop(
  ctx: CanvasRenderingContext2D,
  layout: FieldLayout,
  visual: VisualState,
): void {
  const { w, h } = layout;
  const base = ctx.createLinearGradient(0, 0, w, h);
  base.addColorStop(0, '#04050e');
  base.addColorStop(0.5, '#080919');
  base.addColorStop(1, '#0c0820');
  ctx.fillStyle = base;
  ctx.fillRect(0, 0, w, h);

  const drift = visual.reducedMotion ? 0 : Math.sin(visual.timeMs / 4200) * 18;
  const cyan = ctx.createRadialGradient(w * 0.12 + drift, h * 0.08, 0, w * 0.12, h * 0.08, w * 0.6);
  cyan.addColorStop(0, 'rgba(34, 211, 238, 0.16)');
  cyan.addColorStop(1, 'rgba(34, 211, 238, 0)');
  ctx.fillStyle = cyan;
  ctx.fillRect(0, 0, w, h);

  const pink = ctx.createRadialGradient(w * 0.9 - drift, h * 0.92, 0, w * 0.9, h * 0.92, w * 0.65);
  pink.addColorStop(0, 'rgba(192, 132, 252, 0.14)');
  pink.addColorStop(1, 'rgba(192, 132, 252, 0)');
  ctx.fillStyle = pink;
  ctx.fillRect(0, 0, w, h);

  ctx.fillStyle = 'rgba(226, 232, 240, 0.05)';
  const step = 34;
  for (let y = 18; y < h; y += step) {
    for (let x = 18; x < w; x += step) {
      ctx.fillRect(x, y, 1, 1);
    }
  }
}

function fieldRadius(layout: FieldLayout): number {
  return Math.max(10, Math.min(30, 26 * Math.max(0.5, layout.scale)));
}

function drawField(
  ctx: CanvasRenderingContext2D,
  layout: FieldLayout,
  engine: NeonDodgeEngine,
  visual: VisualState,
): void {
  const x = layout.fieldX;
  const y = layout.fieldY;
  const size = layout.fieldSize;
  const scale = layout.scale;
  const radius = fieldRadius(layout);

  ctx.save();
  roundRectPath(ctx, x, y, size, size, radius);
  ctx.clip();

  const base = ctx.createLinearGradient(x, y, x + size, y + size);
  base.addColorStop(0, '#070b18');
  base.addColorStop(0.5, '#0a0d22');
  base.addColorStop(1, '#120a24');
  ctx.fillStyle = base;
  ctx.fillRect(x, y, size, size);

  const pulse = visual.reducedMotion ? 0.5 : 0.5 + 0.5 * Math.sin(visual.timeMs / 1600);
  const glow = ctx.createRadialGradient(
    x + size / 2,
    y + size * 0.42,
    0,
    x + size / 2,
    y + size * 0.42,
    size * 0.72,
  );
  glow.addColorStop(0, `rgba(34, 211, 238, ${0.07 + pulse * 0.035})`);
  glow.addColorStop(0.55, 'rgba(99, 102, 241, 0.05)');
  glow.addColorStop(1, 'rgba(192, 132, 252, 0)');
  ctx.fillStyle = glow;
  ctx.fillRect(x, y, size, size);

  drawFieldGrid(ctx, layout, visual);
  drawPickups(ctx, layout, engine.state.pickups, visual);
  drawObstacles(ctx, layout, engine.state.obstacles, visual);
  drawParticles(ctx, layout, visual);
  drawTrail(ctx, layout, visual);
  drawPlayer(ctx, layout, engine, visual);
  ctx.restore();

  // Outer neon frame.
  ctx.save();
  roundRectPath(ctx, x, y, size, size, radius);
  ctx.strokeStyle = 'rgba(103, 232, 249, 0.55)';
  ctx.lineWidth = 2;
  ctx.shadowColor = 'rgba(34, 211, 238, 0.7)';
  ctx.shadowBlur = 16;
  ctx.stroke();
  ctx.restore();

  ctx.save();
  roundRectPath(ctx, x + 3, y + 3, size - 6, size - 6, Math.max(4, radius - 3));
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.06)';
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.restore();

  // Corner brackets.
  const arm = Math.max(12, 30 * Math.max(0.5, scale));
  ctx.save();
  ctx.strokeStyle = 'rgba(192, 132, 252, 0.7)';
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

function drawFieldGrid(
  ctx: CanvasRenderingContext2D,
  layout: FieldLayout,
  visual: VisualState,
): void {
  const x = layout.fieldX;
  const y = layout.fieldY;
  const size = layout.fieldSize;
  const divisions = 9;
  const step = size / divisions;
  const pulse = visual.reducedMotion ? 0.5 : 0.5 + 0.5 * Math.sin(visual.timeMs / 2100);

  ctx.save();
  roundRectPath(ctx, x, y, size, size, fieldRadius(layout));
  ctx.clip();
  ctx.strokeStyle = `rgba(129, 140, 248, ${0.055 + pulse * 0.03})`;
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

  // Centre sigil: concentric rings and a crosshair.
  const cx = x + size / 2;
  const cy = y + size / 2;
  ctx.strokeStyle = 'rgba(103, 232, 249, 0.09)';
  ctx.beginPath();
  ctx.arc(cx, cy, size * 0.16, 0, Math.PI * 2);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(cx, cy, size * 0.3, 0, Math.PI * 2);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(cx - size * 0.36, cy);
  ctx.lineTo(cx + size * 0.36, cy);
  ctx.moveTo(cx, cy - size * 0.36);
  ctx.lineTo(cx, cy + size * 0.36);
  ctx.stroke();

  if (!visual.reducedMotion) {
    // Slow scanline.
    const scanY = y + ((visual.timeMs * 0.045) % (size + 80)) - 40;
    const scan = ctx.createLinearGradient(0, scanY - 24, 0, scanY + 24);
    scan.addColorStop(0, 'rgba(103, 232, 249, 0)');
    scan.addColorStop(0.5, 'rgba(103, 232, 249, 0.055)');
    scan.addColorStop(1, 'rgba(103, 232, 249, 0)');
    ctx.fillStyle = scan;
    ctx.fillRect(x, scanY - 24, size, 48);
  }
  ctx.restore();
}

function drawPickups(
  ctx: CanvasRenderingContext2D,
  layout: FieldLayout,
  pickups: readonly Pickup[],
  visual: VisualState,
): void {
  for (const pickup of pickups) {
    const screen = fieldToScreen(layout, pickup.x, pickup.y);
    const scale = layout.scale;
    const fade = clamp(pickup.life / 2, 0, 1);
    const bob = visual.reducedMotion ? 0 : Math.sin(pickup.age * 2.6 + pickup.id) * 3 * scale;
    const radius = pickup.radius * scale;
    const color = pickup.kind === 'energy' ? COLORS.energy : COLORS.shieldPickup;
    const light = pickup.kind === 'energy' ? COLORS.energyLight : '#f3e8ff';

    ctx.save();
    ctx.globalAlpha = fade;
    ctx.translate(screen.x, screen.y + bob);

    const halo = ctx.createRadialGradient(0, 0, 0, 0, 0, radius * 2.6);
    halo.addColorStop(
      0,
      pickup.kind === 'energy' ? 'rgba(34, 211, 238, 0.45)' : 'rgba(192, 132, 252, 0.45)',
    );
    halo.addColorStop(1, 'rgba(34, 211, 238, 0)');
    ctx.fillStyle = halo;
    ctx.beginPath();
    ctx.arc(0, 0, radius * 2.6, 0, Math.PI * 2);
    ctx.fill();

    const spin = pickup.age * (pickup.kind === 'energy' ? 1.7 : -1.2);
    ctx.rotate(spin);
    if (pickup.kind === 'energy') {
      ctx.fillStyle = color;
      ctx.strokeStyle = light;
      ctx.lineWidth = Math.max(1.2, 1.6 * scale);
      ctx.beginPath();
      ctx.moveTo(0, -radius);
      ctx.lineTo(radius, 0);
      ctx.lineTo(0, radius);
      ctx.lineTo(-radius, 0);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(0, 0, radius * 0.34, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(255, 255, 255, 0.9)';
      ctx.fill();
    } else {
      ctx.strokeStyle = color;
      ctx.lineWidth = Math.max(2, 3 * scale);
      ctx.beginPath();
      ctx.arc(0, 0, radius, 0, Math.PI * 2);
      ctx.stroke();
      ctx.strokeStyle = light;
      ctx.lineWidth = Math.max(1.4, 2 * scale);
      ctx.beginPath();
      ctx.arc(0, 0, radius * 0.55, 0.4, Math.PI * 1.4);
      ctx.stroke();
      ctx.fillStyle = light;
      ctx.beginPath();
      ctx.arc(radius, 0, Math.max(1.5, 2.4 * scale), 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }
}

function drawObstacles(
  ctx: CanvasRenderingContext2D,
  layout: FieldLayout,
  obstacles: readonly Obstacle[],
  visual: VisualState,
): void {
  for (const obstacle of obstacles) {
    if (obstacle.kind === 'ring') {
      drawRing(ctx, layout, obstacle, visual);
    } else if (obstacle.kind === 'laser') {
      drawBar(ctx, layout, obstacle, visual);
    } else {
      drawOrb(ctx, layout, obstacle, visual);
    }
  }
}

function drawOrb(
  ctx: CanvasRenderingContext2D,
  layout: FieldLayout,
  obstacle: Obstacle,
  visual: VisualState,
): void {
  const screen = fieldToScreen(layout, obstacle.x, obstacle.y);
  const radius = Math.max(2.5, obstacle.radius * layout.scale);
  const seeker = obstacle.pattern === 'seeker';
  const color = seeker ? COLORS.seeker : COLORS.rain;
  const light = seeker ? COLORS.seekerLight : COLORS.rainLight;

  if (seeker && !visual.reducedMotion) {
    const tailX = screen.x - obstacle.vx * 0.03 * layout.scale;
    const tailY = screen.y - obstacle.vy * 0.03 * layout.scale;
    ctx.strokeStyle = 'rgba(251, 191, 36, 0.35)';
    ctx.lineWidth = radius * 1.3;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(tailX, tailY);
    ctx.lineTo(screen.x, screen.y);
    ctx.stroke();
  }

  const halo = ctx.createRadialGradient(
    screen.x,
    screen.y,
    radius * 0.2,
    screen.x,
    screen.y,
    radius * 2.2,
  );
  halo.addColorStop(0, seeker ? 'rgba(251, 191, 36, 0.55)' : 'rgba(251, 113, 133, 0.55)');
  halo.addColorStop(1, 'rgba(251, 113, 133, 0)');
  ctx.fillStyle = halo;
  ctx.beginPath();
  ctx.arc(screen.x, screen.y, radius * 2.2, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.arc(screen.x, screen.y, radius, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = light;
  ctx.beginPath();
  ctx.arc(screen.x - radius * 0.25, screen.y - radius * 0.25, radius * 0.42, 0, Math.PI * 2);
  ctx.fill();

  if (seeker) {
    ctx.strokeStyle = 'rgba(254, 243, 199, 0.85)';
    ctx.lineWidth = Math.max(1, layout.scale);
    ctx.beginPath();
    ctx.arc(screen.x, screen.y, radius * 1.42, 0, Math.PI * 2);
    ctx.stroke();
  }
}

function drawBar(
  ctx: CanvasRenderingContext2D,
  layout: FieldLayout,
  obstacle: Obstacle,
  visual: VisualState,
): void {
  const screen = fieldToScreen(layout, obstacle.x, obstacle.y);
  const half = (obstacle.length / 2) * layout.scale;
  const width = Math.max(2, obstacle.thickness * layout.scale);
  const dx = Math.cos(obstacle.angle) * half;
  const dy = Math.sin(obstacle.angle) * half;
  const color = obstacle.pattern === 'rotor' ? COLORS.rotor : COLORS.laser;
  const warning = obstacle.telegraph > 0;

  ctx.save();
  ctx.lineCap = 'butt';

  if (warning) {
    const blink = visual.reducedMotion ? 0.5 : 0.35 + 0.35 * Math.sin(visual.timeMs / 90);
    ctx.globalAlpha = 0.35 + blink * 0.35;
    ctx.strokeStyle = 'rgba(244, 63, 94, 0.85)';
    ctx.lineWidth = Math.max(1.5, 2 * layout.scale);
    ctx.setLineDash([Math.max(5, 12 * layout.scale), Math.max(4, 9 * layout.scale)]);
    ctx.beginPath();
    ctx.moveTo(screen.x - dx, screen.y - dy);
    ctx.lineTo(screen.x + dx, screen.y + dy);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.globalAlpha = 1;

    // Ghost of the incoming blade.
    ctx.strokeStyle = 'rgba(244, 63, 94, 0.14)';
    ctx.lineWidth = width;
    ctx.beginPath();
    ctx.moveTo(screen.x - dx, screen.y - dy);
    ctx.lineTo(screen.x + dx, screen.y + dy);
    ctx.stroke();
  } else {
    ctx.shadowColor =
      obstacle.pattern === 'rotor' ? 'rgba(129, 140, 248, 0.9)' : 'rgba(244, 63, 94, 0.9)';
    ctx.shadowBlur = 14;
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.beginPath();
    ctx.moveTo(screen.x - dx, screen.y - dy);
    ctx.lineTo(screen.x + dx, screen.y + dy);
    ctx.stroke();
    ctx.shadowBlur = 0;
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.55)';
    ctx.lineWidth = Math.max(1, width * 0.24);
    ctx.beginPath();
    ctx.moveTo(screen.x - dx * 0.92, screen.y - dy * 0.92);
    ctx.lineTo(screen.x + dx * 0.92, screen.y + dy * 0.92);
    ctx.stroke();
  }

  if (obstacle.pattern === 'rotor') {
    const core = Math.max(4, 12 * layout.scale);
    ctx.fillStyle = warning ? 'rgba(129, 140, 248, 0.5)' : COLORS.rotor;
    ctx.beginPath();
    ctx.arc(screen.x, screen.y, core, 0, Math.PI * 2);
    ctx.fill();
    if (!warning) {
      ctx.fillStyle = '#eef2ff';
      ctx.beginPath();
      ctx.arc(screen.x, screen.y, core * 0.36, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  ctx.restore();
}

function drawRing(
  ctx: CanvasRenderingContext2D,
  layout: FieldLayout,
  obstacle: Obstacle,
  visual: VisualState,
): void {
  const screen = fieldToScreen(layout, obstacle.x, obstacle.y);
  const radius = Math.max(1, obstacle.radius * layout.scale);
  const width = Math.max(1.5, obstacle.thickness * layout.scale);
  const start = obstacle.angle + obstacle.gapHalf;
  const end = obstacle.angle - obstacle.gapHalf + Math.PI * 2;

  ctx.save();
  if (obstacle.telegraph > 0) {
    const blink = visual.reducedMotion ? 0.5 : 0.4 + 0.4 * Math.sin(visual.timeMs / 100);
    ctx.strokeStyle = `rgba(52, 211, 153, ${0.25 + blink * 0.3})`;
    ctx.lineWidth = Math.max(1.2, 2 * layout.scale);
    ctx.setLineDash([Math.max(4, 9 * layout.scale), Math.max(4, 8 * layout.scale)]);
    ctx.beginPath();
    ctx.arc(screen.x, screen.y, Math.max(radius, 16 * layout.scale), start, end);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = `rgba(52, 211, 153, ${0.12 + blink * 0.12})`;
    ctx.beginPath();
    ctx.arc(screen.x, screen.y, Math.max(radius, 16 * layout.scale), 0, Math.PI * 2);
    ctx.fill();
  } else {
    ctx.shadowColor = 'rgba(52, 211, 153, 0.9)';
    ctx.shadowBlur = 16;
    ctx.strokeStyle = COLORS.ring;
    ctx.lineWidth = width;
    ctx.beginPath();
    ctx.arc(screen.x, screen.y, radius, start, end);
    ctx.stroke();
    ctx.shadowBlur = 0;
    ctx.strokeStyle = 'rgba(209, 250, 229, 0.5)';
    ctx.lineWidth = Math.max(1, width * 0.22);
    ctx.beginPath();
    ctx.arc(screen.x, screen.y, radius, start, end);
    ctx.stroke();
  }
  ctx.restore();
}

function drawParticles(
  ctx: CanvasRenderingContext2D,
  layout: FieldLayout,
  visual: VisualState,
): void {
  for (const particle of visual.particles) {
    const alpha = clamp(particle.life / particle.maxLife, 0, 1);
    if (alpha <= 0) continue;
    const screen = fieldToScreen(layout, particle.x, particle.y);
    const radius = Math.max(0.7, particle.size * layout.scale * (0.4 + 0.6 * alpha));
    ctx.globalAlpha = alpha * 0.92;
    ctx.fillStyle = particle.color;
    ctx.beginPath();
    ctx.arc(screen.x, screen.y, radius, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;
}

function drawTrail(ctx: CanvasRenderingContext2D, layout: FieldLayout, visual: VisualState): void {
  const trail = visual.trail;
  if (trail.length === 0) return;
  const baseRadius = 7 * layout.scale;
  for (let index = 0; index < trail.length; index += 1) {
    const point = trail[index]!;
    const ratio = (index + 1) / trail.length;
    const screen = fieldToScreen(layout, point.x, point.y);
    ctx.beginPath();
    ctx.arc(screen.x, screen.y, baseRadius * (0.2 + ratio * 0.65), 0, Math.PI * 2);
    ctx.fillStyle = `rgba(34, 211, 238, ${0.03 + ratio * 0.2})`;
    ctx.fill();
  }
}

function drawPlayer(
  ctx: CanvasRenderingContext2D,
  layout: FieldLayout,
  engine: NeonDodgeEngine,
  visual: VisualState,
): void {
  const state = engine.state;
  const screen = fieldToScreen(layout, state.player.x, state.player.y);
  const scale = layout.scale;

  if (state.invulnerable > 0 && !visual.reducedMotion) {
    const blink = Math.sin(visual.timeMs / 42) > 0.1;
    if (!blink) return;
  } else if (state.invulnerable > 0 && visual.reducedMotion) {
    ctx.globalAlpha = 0.55;
  }

  ctx.save();
  ctx.translate(screen.x, screen.y);

  if (state.shieldTimer > 0) {
    const pulse = 1 + (visual.reducedMotion ? 0 : Math.sin(visual.timeMs / 170) * 0.05);
    const bubble = 30 * scale * pulse + visual.shieldPulse * 10 * scale;
    const glow = ctx.createRadialGradient(0, 0, bubble * 0.2, 0, 0, bubble * 1.5);
    glow.addColorStop(0, 'rgba(192, 132, 252, 0.26)');
    glow.addColorStop(1, 'rgba(192, 132, 252, 0)');
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.arc(0, 0, bubble * 1.5, 0, Math.PI * 2);
    ctx.fill();

    ctx.strokeStyle = 'rgba(216, 180, 254, 0.92)';
    ctx.lineWidth = Math.max(1.5, 2.4 * scale);
    ctx.beginPath();
    ctx.arc(0, 0, bubble, 0, Math.PI * 2);
    ctx.stroke();

    const spin = visual.timeMs / 520;
    ctx.strokeStyle = 'rgba(243, 232, 255, 0.75)';
    ctx.lineWidth = Math.max(1, 1.6 * scale);
    ctx.beginPath();
    ctx.arc(0, 0, bubble * 0.82, spin, spin + Math.PI * 0.55);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(0, 0, bubble * 0.82, spin + Math.PI, spin + Math.PI * 1.55);
    ctx.stroke();
  }

  // Engine glow.
  const halo = ctx.createRadialGradient(0, 0, 0, 0, 0, 34 * scale);
  halo.addColorStop(0, 'rgba(34, 211, 238, 0.45)');
  halo.addColorStop(1, 'rgba(34, 211, 238, 0)');
  ctx.fillStyle = halo;
  ctx.beginPath();
  ctx.arc(0, 0, 34 * scale, 0, Math.PI * 2);
  ctx.fill();

  ctx.rotate(visual.facing);
  const body = 16 * scale;
  const gradient = ctx.createLinearGradient(0, -body, 0, body);
  gradient.addColorStop(0, '#f0fdff');
  gradient.addColorStop(0.42, COLORS.playerLight);
  gradient.addColorStop(1, '#0891b2');
  ctx.shadowColor = 'rgba(34, 211, 238, 0.95)';
  ctx.shadowBlur = 18;
  ctx.fillStyle = gradient;
  ctx.strokeStyle = 'rgba(236, 254, 255, 0.9)';
  ctx.lineWidth = Math.max(1, 1.4 * scale);
  ctx.beginPath();
  ctx.moveTo(0, -body);
  ctx.lineTo(body * 0.74, body * 0.62);
  ctx.lineTo(0, body * 0.34);
  ctx.lineTo(-body * 0.74, body * 0.62);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  ctx.shadowBlur = 0;

  ctx.fillStyle = '#ffffff';
  ctx.beginPath();
  ctx.arc(0, -body * 0.18, body * 0.2, 0, Math.PI * 2);
  ctx.fill();

  if (!visual.reducedMotion) {
    ctx.fillStyle = 'rgba(165, 243, 252, 0.5)';
    ctx.beginPath();
    ctx.moveTo(-body * 0.34, body * 0.62);
    ctx.lineTo(0, body * (1.05 + Math.random() * 0.16));
    ctx.lineTo(body * 0.34, body * 0.62);
    ctx.closePath();
    ctx.fill();
  }

  ctx.restore();
  ctx.globalAlpha = 1;
}

function drawHud(
  ctx: CanvasRenderingContext2D,
  layout: FieldLayout,
  engine: NeonDodgeEngine,
  visual: VisualState,
): void {
  if (layout.sideHud) {
    drawSideHud(ctx, layout, engine, visual);
    return;
  }
  const state = engine.state;
  const x = layout.hudX;
  const width = layout.hudW;
  const top = layout.hudY;
  const compact = layout.w < 430;
  const row1 = top + (compact ? 12 : 13);
  const row2 = top + (compact ? 29 : 33);
  const barY = top + layout.hudH - 5;

  ctx.save();
  ctx.textBaseline = 'middle';

  // Score.
  ctx.textAlign = 'left';
  ctx.font = `700 ${compact ? 9 : 10}px ${FONT_FAMILY}`;
  ctx.fillStyle = 'rgba(148, 163, 184, 0.95)';
  ctx.fillText('分数', x, row1);
  const labelWidth = ctx.measureText('分数').width + 6;
  ctx.font = `900 ${compact ? 17 : 19}px ${FONT_FAMILY}`;
  ctx.fillStyle = '#f8fafc';
  ctx.fillText(String(engine.score), x + labelWidth, row1);

  // Time.
  ctx.textAlign = 'center';
  ctx.font = `700 ${compact ? 11 : 12}px ${FONT_FAMILY}`;
  ctx.fillStyle = 'rgba(203, 213, 225, 0.95)';
  ctx.fillText(formatDuration(state.time), x + width / 2, row1);

  // Wave.
  ctx.textAlign = 'right';
  ctx.font = `800 ${compact ? 11 : 12}px ${FONT_FAMILY}`;
  ctx.fillStyle = '#c4b5fd';
  ctx.fillText(`第 ${state.stage} 波`, x + width, row1);

  // Lives.
  const lifeSize = compact ? 4.4 : 5;
  for (let index = 0; index < 3; index += 1) {
    const cx = x + lifeSize + 2 + index * (lifeSize * 2 + 5);
    const alive = index < state.lives;
    ctx.save();
    ctx.translate(cx, row2);
    ctx.rotate(Math.PI / 4);
    if (alive) {
      ctx.fillStyle = '#f472b6';
      ctx.shadowColor = 'rgba(244, 114, 182, 0.8)';
      ctx.shadowBlur = 6;
      ctx.fillRect(-lifeSize, -lifeSize, lifeSize * 2, lifeSize * 2);
    } else {
      ctx.strokeStyle = 'rgba(244, 114, 182, 0.35)';
      ctx.lineWidth = 1;
      ctx.strokeRect(-lifeSize, -lifeSize, lifeSize * 2, lifeSize * 2);
    }
    ctx.restore();
  }

  // Combo badge.
  if (state.combo > 0) {
    const multiplier = comboMultiplier(state.combo);
    ctx.textAlign = 'left';
    ctx.font = `800 ${compact ? 10 : 11}px ${FONT_FAMILY}`;
    ctx.fillStyle = multiplier > 1 ? '#fcd34d' : 'rgba(253, 230, 138, 0.85)';
    ctx.fillText(`连击 ×${multiplier}`, x + (compact ? 46 : 54), row2);
  }

  if (state.shieldTimer > 0) {
    const pulse = visual.reducedMotion ? 0.8 : 0.6 + 0.4 * Math.sin(visual.timeMs / 140);
    ctx.textAlign = 'left';
    ctx.font = `800 ${compact ? 10 : 11}px ${FONT_FAMILY}`;
    ctx.fillStyle = `rgba(216, 180, 254, ${pulse})`;
    ctx.fillText('护盾', x + (compact ? 102 : 120), row2);
  }

  // Energy.
  ctx.textAlign = 'right';
  ctx.font = `700 ${compact ? 10 : 11}px ${FONT_FAMILY}`;
  ctx.fillStyle = state.energy >= 75 ? '#a5f3fc' : 'rgba(148, 163, 184, 0.95)';
  ctx.fillText(`能量 ${Math.round(state.energy)}%`, x + width, row2);

  // Energy bar.
  const barH = compact ? 3 : 4;
  ctx.fillStyle = 'rgba(148, 163, 184, 0.18)';
  roundRectPath(ctx, x, barY - barH / 2, width, barH, barH / 2);
  ctx.fill();
  const fill = clamp(state.energy / 100, 0, 1);
  if (fill > 0) {
    const gradient = ctx.createLinearGradient(x, 0, x + width, 0);
    gradient.addColorStop(0, '#22d3ee');
    gradient.addColorStop(1, '#c084fc');
    ctx.fillStyle = gradient;
    roundRectPath(ctx, x, barY - barH / 2, Math.max(barH, width * fill), barH, barH / 2);
    ctx.fill();
  }
  ctx.restore();
}

/** Vertical HUD used when the stage is wide and short (landscape phones). */
function drawSideHud(
  ctx: CanvasRenderingContext2D,
  layout: FieldLayout,
  engine: NeonDodgeEngine,
  visual: VisualState,
): void {
  const state = engine.state;
  const panelX = layout.hudX - 4;
  const panelY = layout.hudY;
  const panelW = layout.hudW + 8;
  const panelH = layout.hudH;
  const x = layout.hudX + 12;
  const innerW = layout.hudW - 24;
  const offset = Math.max(0, (panelH - 296) / 2);
  const top = panelY + offset;

  ctx.save();
  roundRectPath(ctx, panelX, panelY, panelW, panelH, 14);
  ctx.fillStyle = 'rgba(8, 10, 26, 0.62)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.14)';
  ctx.lineWidth = 1;
  ctx.stroke();

  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';

  ctx.font = `700 9px ${FONT_FAMILY}`;
  ctx.fillStyle = 'rgba(148, 163, 184, 0.95)';
  ctx.fillText('分数', x, top + 14);
  ctx.font = `900 26px ${FONT_FAMILY}`;
  ctx.fillStyle = '#f8fafc';
  ctx.fillText(String(engine.score), x, top + 38);

  ctx.strokeStyle = 'rgba(148, 163, 184, 0.16)';
  ctx.beginPath();
  ctx.moveTo(x, top + 56);
  ctx.lineTo(x + innerW, top + 56);
  ctx.stroke();

  ctx.font = `700 9px ${FONT_FAMILY}`;
  ctx.fillStyle = 'rgba(148, 163, 184, 0.95)';
  ctx.fillText('时间', x, top + 72);
  ctx.font = `800 15px ${FONT_FAMILY}`;
  ctx.fillStyle = '#cbd5e1';
  ctx.fillText(formatDuration(state.time), x, top + 90);

  ctx.font = `700 9px ${FONT_FAMILY}`;
  ctx.fillStyle = 'rgba(148, 163, 184, 0.95)';
  ctx.fillText('波次', x, top + 112);
  ctx.font = `800 15px ${FONT_FAMILY}`;
  ctx.fillStyle = '#c4b5fd';
  ctx.fillText(`第 ${state.stage} 波`, x, top + 130);

  ctx.strokeStyle = 'rgba(148, 163, 184, 0.16)';
  ctx.beginPath();
  ctx.moveTo(x, top + 148);
  ctx.lineTo(x + innerW, top + 148);
  ctx.stroke();

  ctx.font = `700 9px ${FONT_FAMILY}`;
  ctx.fillStyle = 'rgba(148, 163, 184, 0.95)';
  ctx.fillText('生命', x, top + 164);
  const lifeSize = 5;
  for (let index = 0; index < 3; index += 1) {
    const cx = x + lifeSize + index * (lifeSize * 2 + 7);
    ctx.save();
    ctx.translate(cx, top + 184);
    ctx.rotate(Math.PI / 4);
    if (index < state.lives) {
      ctx.fillStyle = '#f472b6';
      ctx.shadowColor = 'rgba(244, 114, 182, 0.8)';
      ctx.shadowBlur = 6;
      ctx.fillRect(-lifeSize, -lifeSize, lifeSize * 2, lifeSize * 2);
    } else {
      ctx.strokeStyle = 'rgba(244, 114, 182, 0.35)';
      ctx.lineWidth = 1;
      ctx.strokeRect(-lifeSize, -lifeSize, lifeSize * 2, lifeSize * 2);
    }
    ctx.restore();
  }

  ctx.font = `700 9px ${FONT_FAMILY}`;
  ctx.fillStyle = 'rgba(148, 163, 184, 0.95)';
  ctx.fillText('能量', x, top + 206);
  ctx.textAlign = 'right';
  ctx.font = `800 12px ${FONT_FAMILY}`;
  ctx.fillStyle = state.energy >= 75 ? '#a5f3fc' : '#cbd5e1';
  ctx.fillText(`${Math.round(state.energy)}%`, x + innerW, top + 206);
  ctx.textAlign = 'left';

  const barY = top + 220;
  const barH = 5;
  ctx.fillStyle = 'rgba(148, 163, 184, 0.18)';
  roundRectPath(ctx, x, barY - barH / 2, innerW, barH, barH / 2);
  ctx.fill();
  const fill = clamp(state.energy / 100, 0, 1);
  if (fill > 0) {
    const gradient = ctx.createLinearGradient(x, 0, x + innerW, 0);
    gradient.addColorStop(0, '#22d3ee');
    gradient.addColorStop(1, '#c084fc');
    ctx.fillStyle = gradient;
    roundRectPath(ctx, x, barY - barH / 2, Math.max(barH, innerW * fill), barH, barH / 2);
    ctx.fill();
  }

  if (state.combo > 0) {
    const multiplier = comboMultiplier(state.combo);
    ctx.font = `800 11px ${FONT_FAMILY}`;
    ctx.fillStyle = multiplier > 1 ? '#fcd34d' : 'rgba(253, 230, 138, 0.85)';
    ctx.fillText(`连击 ×${multiplier}`, x, top + 244);
  }

  if (state.shieldTimer > 0) {
    const pulse = visual.reducedMotion ? 0.8 : 0.6 + 0.4 * Math.sin(visual.timeMs / 140);
    ctx.font = `800 11px ${FONT_FAMILY}`;
    ctx.fillStyle = `rgba(216, 180, 254, ${pulse})`;
    ctx.fillText('护盾生效', x, top + 266);
  }
  ctx.restore();
}

function drawHitFlash(
  ctx: CanvasRenderingContext2D,
  layout: FieldLayout,
  visual: VisualState,
): void {
  if (visual.hitFlash <= 0.01) return;
  const alpha = clamp(visual.hitFlash, 0, 1);
  const gradient = ctx.createRadialGradient(
    layout.w / 2,
    layout.h / 2,
    Math.min(layout.w, layout.h) * 0.25,
    layout.w / 2,
    layout.h / 2,
    Math.max(layout.w, layout.h) * 0.72,
  );
  gradient.addColorStop(0, 'rgba(244, 63, 94, 0)');
  gradient.addColorStop(1, `rgba(244, 63, 94, ${0.42 * alpha})`);
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, layout.w, layout.h);
}

function drawBanner(ctx: CanvasRenderingContext2D, layout: FieldLayout, visual: VisualState): void {
  if (visual.bannerTimer <= 0 || visual.bannerText === '') return;
  const alpha = clamp(visual.bannerTimer / 0.3, 0, 1);
  const x = layout.fieldX + layout.fieldSize / 2;
  const y = layout.fieldY + layout.fieldSize * 0.24;
  const size = Math.max(16, Math.min(34, 30 * Math.max(0.65, layout.scale)));
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `900 ${size}px ${FONT_FAMILY}`;
  ctx.fillStyle = '#f0fdfa';
  ctx.shadowColor = 'rgba(192, 132, 252, 0.95)';
  ctx.shadowBlur = 20;
  ctx.fillText(visual.bannerText, x, y);
  ctx.shadowBlur = 0;
  ctx.font = `700 ${Math.max(9, size * 0.34)}px ${FONT_FAMILY}`;
  ctx.fillStyle = 'rgba(196, 181, 253, 0.9)';
  ctx.fillText('更密的弹幕来袭', x, y + size * 0.95);
  ctx.restore();
}

function boardUi(layout: FieldLayout): number {
  return clamp(layout.fieldSize / 720, 0.58, 1.25);
}

function drawStartOverlay(
  ctx: CanvasRenderingContext2D,
  layout: FieldLayout,
  engine: NeonDodgeEngine,
  visual: VisualState,
): void {
  const x = layout.fieldX;
  const y = layout.fieldY;
  const size = layout.fieldSize;
  const ui = boardUi(layout);
  const cx = x + size / 2;
  const cy = y + size / 2;

  ctx.save();
  roundRectPath(ctx, x, y, size, size, fieldRadius(layout));
  ctx.clip();
  ctx.fillStyle = 'rgba(4, 6, 16, 0.74)';
  ctx.fillRect(x, y, size, size);

  const panelW = Math.min(size * 0.86, 430);
  const panelH = Math.min(size * 0.72, 330);
  const px = cx - panelW / 2;
  const py = cy - panelH / 2;
  roundRectPath(ctx, px, py, panelW, panelH, 18);
  ctx.fillStyle = 'rgba(8, 10, 26, 0.82)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(103, 232, 249, 0.5)';
  ctx.lineWidth = 1.5;
  ctx.shadowColor = 'rgba(34, 211, 238, 0.5)';
  ctx.shadowBlur = 18;
  ctx.stroke();
  ctx.shadowBlur = 0;

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  const titleSize = Math.max(20, 40 * ui);
  const titleGradient = ctx.createLinearGradient(cx - 120, py, cx + 120, py + 60);
  titleGradient.addColorStop(0, '#67e8f9');
  titleGradient.addColorStop(0.55, '#f5f3ff');
  titleGradient.addColorStop(1, '#e879f9');
  ctx.font = `900 ${titleSize}px ${FONT_FAMILY}`;
  ctx.fillStyle = titleGradient;
  ctx.shadowColor = 'rgba(34, 211, 238, 0.55)';
  ctx.shadowBlur = 22;
  ctx.fillText('霓虹躲避', cx, py + panelH * 0.19);
  ctx.shadowBlur = 0;

  ctx.font = `800 ${Math.max(8, 10 * ui)}px ${FONT_FAMILY}`;
  ctx.fillStyle = 'rgba(196, 181, 253, 0.85)';
  ctx.fillText('N E O N   D O D G E', cx, py + panelH * 0.3);

  ctx.font = `600 ${Math.max(10, 12 * ui)}px ${FONT_FAMILY}`;
  ctx.fillStyle = 'rgba(203, 213, 225, 0.92)';
  ctx.fillText('在霓虹弹幕中生存下去', cx, py + panelH * 0.39);

  ctx.font = `600 ${Math.max(9, 10.5 * ui)}px ${FONT_FAMILY}`;
  ctx.fillStyle = 'rgba(148, 163, 184, 0.95)';
  ctx.fillText('键盘 ↑↓←→ / WASD 移动', cx, py + panelH * 0.49);
  ctx.fillText('鼠标移动 · 触摸拖动 · 跟手不跳', cx, py + panelH * 0.56);

  const pips: readonly { color: string; label: string }[] = [
    { color: '#fb7185', label: '弹幕' },
    { color: '#fbbf24', label: '追踪' },
    { color: '#a78bfa', label: '刀轮' },
    { color: '#34d399', label: '冲击环' },
  ];
  const pipY = py + panelH * 0.64;
  const pipSize = Math.max(8, 10 * ui);
  const gap = Math.max(46, 58 * ui);
  const startX = cx - ((pips.length - 1) * gap) / 2;
  for (let index = 0; index < pips.length; index += 1) {
    const pip = pips[index]!;
    const px2 = startX + index * gap;
    ctx.fillStyle = pip.color;
    ctx.beginPath();
    ctx.arc(px2 - 12, pipY, pipSize * 0.32, 0, Math.PI * 2);
    ctx.fill();
    ctx.font = `700 ${Math.max(8, 9 * ui)}px ${FONT_FAMILY}`;
    ctx.fillStyle = 'rgba(203, 213, 225, 0.9)';
    ctx.textAlign = 'left';
    ctx.fillText(pip.label, px2 - 6, pipY);
    ctx.textAlign = 'center';
  }

  const ctaW = Math.min(panelW * 0.72, 240);
  const ctaH = Math.max(30, 40 * ui);
  const ctaY = py + panelH * 0.78;
  const ctaPulse = visual.reducedMotion ? 0.7 : 0.55 + 0.3 * Math.sin(visual.timeMs / 260);
  roundRectPath(ctx, cx - ctaW / 2, ctaY - ctaH / 2, ctaW, ctaH, ctaH / 2);
  const ctaGradient = ctx.createLinearGradient(cx - ctaW / 2, 0, cx + ctaW / 2, 0);
  ctaGradient.addColorStop(0, `rgba(34, 211, 238, ${0.22 + ctaPulse * 0.16})`);
  ctaGradient.addColorStop(1, `rgba(192, 132, 252, ${0.22 + ctaPulse * 0.16})`);
  ctx.fillStyle = ctaGradient;
  ctx.fill();
  ctx.strokeStyle = `rgba(165, 243, 252, ${0.55 + ctaPulse * 0.35})`;
  ctx.lineWidth = 1.4;
  ctx.stroke();
  ctx.font = `800 ${Math.max(10, 12 * ui)}px ${FONT_FAMILY}`;
  ctx.fillStyle = '#f0fdff';
  ctx.fillText('点击 / 空格开始', cx, ctaY);

  ctx.font = `700 ${Math.max(8, 9.5 * ui)}px ${FONT_FAMILY}`;
  ctx.fillStyle = 'rgba(250, 204, 21, 0.95)';
  const highScore = Math.max(visual.highScore, engine.score);
  ctx.fillText(`最高分 ${highScore}`, cx, py + panelH * 0.9);
  ctx.restore();
}

function drawGameOverOverlay(
  ctx: CanvasRenderingContext2D,
  layout: FieldLayout,
  engine: NeonDodgeEngine,
  visual: VisualState,
): void {
  const x = layout.fieldX;
  const y = layout.fieldY;
  const size = layout.fieldSize;
  const ui = boardUi(layout);
  const cx = x + size / 2;
  const cy = y + size / 2;
  const summary = visual.summary;

  ctx.save();
  roundRectPath(ctx, x, y, size, size, fieldRadius(layout));
  ctx.clip();
  ctx.fillStyle = 'rgba(4, 6, 16, 0.78)';
  ctx.fillRect(x, y, size, size);

  const panelW = Math.min(size * 0.88, 440);
  const panelH = Math.min(size * 0.78, 360);
  const px = cx - panelW / 2;
  const py = cy - panelH / 2;
  roundRectPath(ctx, px, py, panelW, panelH, 18);
  ctx.fillStyle = 'rgba(10, 8, 22, 0.88)';
  ctx.fill();
  ctx.strokeStyle = visual.newRecord ? 'rgba(250, 204, 21, 0.65)' : 'rgba(244, 114, 182, 0.5)';
  ctx.lineWidth = 1.5;
  ctx.shadowColor = visual.newRecord ? 'rgba(250, 204, 21, 0.45)' : 'rgba(244, 114, 182, 0.45)';
  ctx.shadowBlur = 20;
  ctx.stroke();
  ctx.shadowBlur = 0;

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  ctx.font = `900 ${Math.max(18, 30 * ui)}px ${FONT_FAMILY}`;
  ctx.fillStyle = '#fecdd3';
  ctx.shadowColor = 'rgba(244, 63, 94, 0.55)';
  ctx.shadowBlur = 16;
  ctx.fillText('游戏结束', cx, py + panelH * 0.13);
  ctx.shadowBlur = 0;

  const score = summary?.score ?? engine.score;
  const time = summary?.time ?? engine.state.time;
  const stage = summary?.stage ?? engine.state.stage;
  ctx.font = `700 ${Math.max(8.5, 10 * ui)}px ${FONT_FAMILY}`;
  ctx.fillStyle = 'rgba(148, 163, 184, 0.95)';
  ctx.fillText('本局得分', cx, py + panelH * 0.26);
  ctx.font = `900 ${Math.max(28, 44 * ui)}px ${FONT_FAMILY}`;
  ctx.fillStyle = '#f8fafc';
  ctx.fillText(String(score), cx, py + panelH * 0.37);

  ctx.font = `700 ${Math.max(9, 11 * ui)}px ${FONT_FAMILY}`;
  ctx.fillStyle = 'rgba(203, 213, 225, 0.95)';
  ctx.fillText(`存活 ${formatDuration(time)} · 第 ${stage} 波`, cx, py + panelH * 0.48);

  ctx.font = `600 ${Math.max(8.5, 9.5 * ui)}px ${FONT_FAMILY}`;
  ctx.fillStyle = 'rgba(148, 163, 184, 0.95)';
  ctx.fillText(
    `擦弹 ${summary?.grazes ?? 0} · 最大连击 ${summary?.maxCombo ?? 0}`,
    cx,
    py + panelH * 0.56,
  );
  ctx.fillText(
    `能量球 ${summary?.energyCollected ?? 0} · 护盾 ${summary?.shieldsCollected ?? 0}`,
    cx,
    py + panelH * 0.62,
  );

  ctx.font = `800 ${Math.max(9.5, 11 * ui)}px ${FONT_FAMILY}`;
  if (visual.newRecord) {
    ctx.fillStyle = '#fcd34d';
    ctx.fillText(`新纪录！最高分 ${Math.max(visual.highScore, score)}`, cx, py + panelH * 0.72);
  } else {
    ctx.fillStyle = 'rgba(196, 181, 253, 0.95)';
    ctx.fillText(`最高分 ${Math.max(visual.highScore, score)}`, cx, py + panelH * 0.72);
  }

  const ctaW = Math.min(panelW * 0.72, 250);
  const ctaH = Math.max(28, 38 * ui);
  const ctaY = py + panelH * 0.84;
  const pulse = visual.reducedMotion ? 0.7 : 0.55 + 0.3 * Math.sin(visual.timeMs / 250);
  roundRectPath(ctx, cx - ctaW / 2, ctaY - ctaH / 2, ctaW, ctaH, ctaH / 2);
  ctx.fillStyle = visual.newRecord
    ? `rgba(250, 204, 21, ${0.18 + pulse * 0.14})`
    : `rgba(192, 132, 252, ${0.18 + pulse * 0.14})`;
  ctx.fill();
  ctx.strokeStyle = visual.newRecord
    ? `rgba(253, 230, 138, ${0.55 + pulse * 0.35})`
    : `rgba(216, 180, 254, ${0.55 + pulse * 0.35})`;
  ctx.lineWidth = 1.4;
  ctx.stroke();
  ctx.font = `800 ${Math.max(9.5, 11.5 * ui)}px ${FONT_FAMILY}`;
  ctx.fillStyle = '#f8fafc';
  ctx.fillText('点击 / 空格再来一局', cx, ctaY);

  ctx.font = `600 ${Math.max(7.5, 8.5 * ui)}px ${FONT_FAMILY}`;
  ctx.fillStyle = 'rgba(148, 163, 184, 0.8)';
  ctx.fillText('按 R 或 ↻ 重开', cx, py + panelH * 0.93);
  ctx.restore();
}
