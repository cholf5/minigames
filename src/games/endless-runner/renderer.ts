import {
  COIN_RADIUS,
  FIELD_HEIGHT,
  FIELD_WIDTH,
  GROUND_Y,
  SLIDE_HEIGHT,
  SPEED_MAX,
  SPEED_START,
  STAGE_DISTANCES,
  type Coin,
  type EndlessRunnerEngine,
  type Obstacle,
  type RunSummary,
} from './engine';

export const FONT_FAMILY =
  'system-ui, "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif';

const TAU = Math.PI * 2;

export interface RunnerLayout {
  /** Canvas CSS size. */
  w: number;
  h: number;
  dpr: number;
  toolbarH: number;
  /** Uniform logical-to-CSS scale for the square field. */
  scale: number;
  fieldX: number;
  fieldY: number;
  fieldSize: number;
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
  kind: 'dust' | 'spark';
}

export interface VisualState {
  timeMs: number;
  reducedMotion: boolean;
  particles: readonly Particle[];
  highScore: number;
  bestDistance: number;
  newRecord: boolean;
  summary: RunSummary | null;
  bannerText: string;
  /** 0..1 remaining banner time. */
  bannerTimer: number;
  /** 0..1 impact flash. */
  hitFlash: number;
  shakeX: number;
  shakeY: number;
}

interface SkyPalette {
  top: string;
  mid: string;
  low: string;
  sun: string;
  sunGlow: string;
  ridgeFar: string;
  ridgeNear: string;
  building: string;
  window: string;
  groundTop: string;
  groundBottom: string;
  groundLine: string;
  cloud: string;
  starAlpha: number;
}

const SKY_PALETTES: readonly SkyPalette[] = [
  {
    top: '#1c1440',
    mid: '#7c3f74',
    low: '#f0a06a',
    sun: '#ffe4b5',
    sunGlow: 'rgba(255, 190, 120, 0.34)',
    ridgeFar: '#4a2f6e',
    ridgeNear: '#2c1c4c',
    building: '#1b1236',
    window: '#fcd34d',
    groundTop: '#3a2760',
    groundBottom: '#120c26',
    groundLine: '#c4b5fd',
    cloud: '#f7c6d8',
    starAlpha: 0.16,
  },
  {
    top: '#1d5ea8',
    mid: '#5cb3ea',
    low: '#d4f0fb',
    sun: '#fffbe0',
    sunGlow: 'rgba(255, 250, 205, 0.32)',
    ridgeFar: '#3b7aa8',
    ridgeNear: '#2b5d85',
    building: '#1b3d5e',
    window: '#fde68a',
    groundTop: '#2a5a66',
    groundBottom: '#0d2631',
    groundLine: '#a5f3fc',
    cloud: '#ffffff',
    starAlpha: 0,
  },
  {
    top: '#261a5b',
    mid: '#a34a7c',
    low: '#f6ad63',
    sun: '#ffc978',
    sunGlow: 'rgba(255, 160, 90, 0.4)',
    ridgeFar: '#59316e',
    ridgeNear: '#38204f',
    building: '#211433',
    window: '#fbbf24',
    groundTop: '#3c2453',
    groundBottom: '#150e25',
    groundLine: '#fbcfe8',
    cloud: '#f4b8a0',
    starAlpha: 0.34,
  },
  {
    top: '#050a24',
    mid: '#101a46',
    low: '#2a3374',
    sun: '#dbe7ff',
    sunGlow: 'rgba(190, 210, 255, 0.26)',
    ridgeFar: '#1b2452',
    ridgeNear: '#11173a',
    building: '#0a0f26',
    window: '#93c5fd',
    groundTop: '#161d40',
    groundBottom: '#06081a',
    groundLine: '#a5b4fc',
    cloud: '#5a6aa0',
    starAlpha: 1,
  },
  {
    top: '#031a2a',
    mid: '#0b3d55',
    low: '#1e7a76',
    sun: '#9df5da',
    sunGlow: 'rgba(94, 234, 212, 0.28)',
    ridgeFar: '#0f3d4c',
    ridgeNear: '#082430',
    building: '#05171f',
    window: '#5eead4',
    groundTop: '#0d3037',
    groundBottom: '#041219',
    groundLine: '#99f6e4',
    cloud: '#58c7b7',
    starAlpha: 0.72,
  },
  {
    top: '#0a0418',
    mid: '#240c3b',
    low: '#43124f',
    sun: '#efc2ff',
    sunGlow: 'rgba(216, 180, 254, 0.3)',
    ridgeFar: '#2c1448',
    ridgeNear: '#1a0b2e',
    building: '#0e061c',
    window: '#e9d5ff',
    groundTop: '#240d33',
    groundBottom: '#0a0415',
    groundLine: '#d8b4fe',
    cloud: '#a06ac8',
    starAlpha: 1,
  },
];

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

function hexToRgb(hex: string): [number, number, number] {
  const value = hex.replace('#', '');
  const full =
    value.length === 3
      ? value
          .split('')
          .map((char) => char + char)
          .join('')
      : value;
  const parsed = Number.parseInt(full.slice(0, 6), 16);
  if (!Number.isFinite(parsed)) return [255, 255, 255];
  return [(parsed >> 16) & 255, (parsed >> 8) & 255, parsed & 255];
}

function mixColor(from: string, to: string, t: number): string {
  const a = hexToRgb(from);
  const b = hexToRgb(to);
  const ratio = clamp(t, 0, 1);
  const channel = (index: number): number =>
    Math.round(a[index]! + (b[index]! - a[index]!) * ratio);
  return `rgb(${channel(0)}, ${channel(1)}, ${channel(2)})`;
}

function rgba(hex: string, alpha: number): string {
  const [r, g, b] = hexToRgb(hex);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

function blendPalette(from: SkyPalette, to: SkyPalette, t: number): SkyPalette {
  const ratio = clamp(t, 0, 1);
  return {
    top: mixColor(from.top, to.top, ratio),
    mid: mixColor(from.mid, to.mid, ratio),
    low: mixColor(from.low, to.low, ratio),
    sun: mixColor(from.sun, to.sun, ratio),
    sunGlow: ratio < 0.5 ? from.sunGlow : to.sunGlow,
    ridgeFar: mixColor(from.ridgeFar, to.ridgeFar, ratio),
    ridgeNear: mixColor(from.ridgeNear, to.ridgeNear, ratio),
    building: mixColor(from.building, to.building, ratio),
    window: mixColor(from.window, to.window, ratio),
    groundTop: mixColor(from.groundTop, to.groundTop, ratio),
    groundBottom: mixColor(from.groundBottom, to.groundBottom, ratio),
    groundLine: mixColor(from.groundLine, to.groundLine, ratio),
    cloud: mixColor(from.cloud, to.cloud, ratio),
    starAlpha: from.starAlpha + (to.starAlpha - from.starAlpha) * ratio,
  };
}

/** Palette for the current distance, blending into the next stage near its end. */
export function currentPalette(distance: number, stage: number): SkyPalette {
  const index = clamp(Math.floor(stage) - 1, 0, SKY_PALETTES.length - 1);
  const from = SKY_PALETTES[index]!;
  const to = SKY_PALETTES[Math.min(index + 1, SKY_PALETTES.length - 1)]!;
  const start = STAGE_DISTANCES[index] ?? 0;
  const end = STAGE_DISTANCES[index + 1] ?? start + 5000;
  const progress = clamp((distance - start) / Math.max(1, end - start), 0, 1);
  const blend = clamp((progress - 0.68) / 0.32, 0, 1);
  return blendPalette(from, to, blend);
}

export function formatNumber(value: number): string {
  if (!Number.isFinite(value)) return '0';
  const safe = Math.max(0, Math.floor(value));
  return String(safe).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

/** Fits the fixed square field inside the stage without stretching. */
export function computeLayout(
  width: number,
  height: number,
  dpr: number,
  toolbarH: number,
): RunnerLayout {
  const w = Math.max(1, width);
  const h = Math.max(1, height);
  const top = clamp(toolbarH, 0, Math.max(0, h - 1));
  const availW = w;
  const availH = Math.max(1, h - top);
  const scale = Math.max(0.01, Math.min(availW / FIELD_WIDTH, availH / FIELD_HEIGHT));
  const fieldSize = scale * FIELD_WIDTH;
  return {
    w,
    h,
    dpr,
    toolbarH: top,
    scale,
    fieldX: (w - fieldSize) / 2,
    fieldY: top + (availH - fieldSize) / 2,
    fieldSize,
  };
}

function hash01(index: number): number {
  const value = Math.sin(index * 127.1 + 311.7) * 43758.5453;
  return value - Math.floor(value);
}

export function drawScene(
  ctx: CanvasRenderingContext2D,
  layout: RunnerLayout,
  engine: EndlessRunnerEngine,
  visual: VisualState,
): void {
  const palette = currentPalette(engine.state.distance, engine.state.stage);
  ctx.setTransform(layout.dpr, 0, 0, layout.dpr, 0, 0);
  ctx.clearRect(0, 0, layout.w, layout.h);

  drawBackdrop(ctx, layout, palette, visual);

  ctx.save();
  ctx.translate(visual.shakeX, visual.shakeY);
  drawField(ctx, layout, engine, visual, palette);
  ctx.restore();

  drawHud(ctx, layout, engine, visual);
  drawBanner(ctx, layout, visual);
  drawHitFlash(ctx, layout, visual);

  if (engine.status === 'idle') {
    drawStartOverlay(ctx, layout, engine, visual, palette);
  } else if (engine.status === 'finished') {
    drawGameOverOverlay(ctx, layout, engine, visual, palette);
  }
}

function drawBackdrop(
  ctx: CanvasRenderingContext2D,
  layout: RunnerLayout,
  palette: SkyPalette,
  visual: VisualState,
): void {
  const { w, h } = layout;
  const gradient = ctx.createLinearGradient(0, 0, 0, h);
  gradient.addColorStop(0, palette.top);
  gradient.addColorStop(0.55, palette.mid);
  gradient.addColorStop(1, palette.groundBottom);
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, w, h);

  const drift = visual.reducedMotion ? 0 : Math.sin(visual.timeMs / 5200) * 20;
  const glow = ctx.createRadialGradient(w * 0.82 + drift, h * 0.16, 0, w * 0.82, h * 0.16, w * 0.8);
  glow.addColorStop(0, palette.sunGlow);
  glow.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, w, h);

  ctx.fillStyle = 'rgba(3, 4, 14, 0.28)';
  ctx.fillRect(0, 0, w, h);
}

function drawField(
  ctx: CanvasRenderingContext2D,
  layout: RunnerLayout,
  engine: EndlessRunnerEngine,
  visual: VisualState,
  palette: SkyPalette,
): void {
  const { fieldX, fieldY, fieldSize, scale } = layout;
  const radius = Math.min(30, fieldSize * 0.035);

  ctx.save();
  roundRectPath(ctx, fieldX, fieldY, fieldSize, fieldSize, radius);
  ctx.clip();
  ctx.translate(fieldX, fieldY);
  ctx.scale(scale, scale);

  drawSky(ctx, palette, visual);
  drawSkyBodies(ctx, palette, visual, engine.state.distance);
  drawStars(ctx, palette, visual);
  drawSun(ctx, palette, visual);
  drawRidges(ctx, palette, engine.state.distance);
  drawBuildings(ctx, palette, engine.state.distance);
  drawClouds(ctx, palette, engine.state.distance, visual);
  drawGround(ctx, palette, engine.state.distance, visual);
  drawSpeedLines(ctx, engine, visual);

  for (const coin of engine.state.coins) drawCoin(ctx, coin, visual.timeMs);
  for (const obstacle of engine.state.obstacles) drawObstacle(ctx, obstacle, visual.timeMs);
  drawParticles(ctx, visual.particles);
  drawRunner(ctx, engine, visual);

  ctx.restore();

  ctx.save();
  roundRectPath(ctx, fieldX, fieldY, fieldSize, fieldSize, radius);
  ctx.strokeStyle = rgba(palette.groundLine, 0.45);
  ctx.lineWidth = 2;
  ctx.shadowColor = palette.sunGlow;
  ctx.shadowBlur = 18;
  ctx.stroke();
  ctx.restore();
}

function drawSky(ctx: CanvasRenderingContext2D, palette: SkyPalette, visual: VisualState): void {
  void visual;
  const gradient = ctx.createLinearGradient(0, 0, 0, GROUND_Y);
  gradient.addColorStop(0, palette.top);
  gradient.addColorStop(0.52, palette.mid);
  gradient.addColorStop(0.86, palette.low);
  gradient.addColorStop(1, palette.low);
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, FIELD_WIDTH, GROUND_Y);

  const haze = ctx.createRadialGradient(
    FIELD_WIDTH * 0.7,
    GROUND_Y * 0.96,
    0,
    FIELD_WIDTH * 0.7,
    GROUND_Y * 0.96,
    FIELD_WIDTH * 0.62,
  );
  haze.addColorStop(0, rgba(palette.low, 0.3));
  haze.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = haze;
  ctx.fillRect(0, 0, FIELD_WIDTH, GROUND_Y);
}

function drawSkyBodies(
  ctx: CanvasRenderingContext2D,
  palette: SkyPalette,
  visual: VisualState,
  distance: number,
): void {
  void palette;
  const drift = visual.reducedMotion ? 0 : Math.sin(distance / 900) * 8;
  ctx.fillStyle = 'rgba(255, 255, 255, 0.045)';
  for (let index = 0; index < 4; index += 1) {
    const x = ((index * 233 + 120 - distance * 0.05 + drift) % (FIELD_WIDTH + 240)) - 120;
    const y = 90 + index * 74;
    ctx.beginPath();
    ctx.ellipse(x, y, 92 + index * 12, 13 + index * 2, 0, 0, TAU);
    ctx.fill();
  }
}

function drawStars(ctx: CanvasRenderingContext2D, palette: SkyPalette, visual: VisualState): void {
  if (palette.starAlpha <= 0.01) return;
  const count = 76;
  for (let index = 0; index < count; index += 1) {
    const x = (index * 149 + 53) % FIELD_WIDTH;
    const y = (index * 71 + 19) % (GROUND_Y - 170);
    const twinkle = visual.reducedMotion
      ? 0.7
      : 0.55 + 0.45 * Math.sin(visual.timeMs / 620 + index * 1.7);
    const size = 0.9 + hash01(index) * 1.5;
    ctx.fillStyle = rgba('#f8fafc', palette.starAlpha * twinkle * (0.4 + hash01(index + 7) * 0.6));
    ctx.beginPath();
    ctx.arc(x, y, size, 0, TAU);
    ctx.fill();
  }
}

function drawSun(ctx: CanvasRenderingContext2D, palette: SkyPalette, visual: VisualState): void {
  const x = FIELD_WIDTH * 0.76;
  const y = GROUND_Y * 0.24;
  const pulse = visual.reducedMotion ? 0.5 : 0.5 + 0.5 * Math.sin(visual.timeMs / 2600);
  const glow = ctx.createRadialGradient(x, y, 0, x, y, 150);
  glow.addColorStop(0, palette.sunGlow);
  glow.addColorStop(0.45, rgba(palette.sun, 0.12 + pulse * 0.05));
  glow.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = glow;
  ctx.fillRect(x - 170, y - 170, 340, 340);

  ctx.save();
  ctx.fillStyle = palette.sun;
  ctx.shadowColor = palette.sun;
  ctx.shadowBlur = 28;
  ctx.beginPath();
  ctx.arc(x, y, 26, 0, TAU);
  ctx.fill();
  ctx.restore();

  if (palette.starAlpha > 0.55) {
    // Crescent bite for the moon phases of later stages.
    ctx.fillStyle = rgba(palette.top, 0.82);
    ctx.beginPath();
    ctx.arc(x + 11, y - 6, 23, 0, TAU);
    ctx.fill();
  }
}

function drawRidges(ctx: CanvasRenderingContext2D, palette: SkyPalette, distance: number): void {
  drawRidge(ctx, GROUND_Y + 6, 52, 20, distance * 0.055, palette.ridgeFar, 0.9);
  drawRidge(ctx, GROUND_Y + 22, 74, 26, distance * 0.1, palette.ridgeNear, 1);
}

function drawRidge(
  ctx: CanvasRenderingContext2D,
  baseY: number,
  amplitude: number,
  detail: number,
  offset: number,
  color: string,
  alpha: number,
): void {
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(0, GROUND_Y + 4);
  for (let x = 0; x <= FIELD_WIDTH; x += 12) {
    const y =
      baseY - Math.sin((x + offset) / 178) * amplitude - Math.sin((x + offset) / 61 + 1.3) * detail;
    ctx.lineTo(x, y);
  }
  ctx.lineTo(FIELD_WIDTH, GROUND_Y + 4);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

function drawBuildings(ctx: CanvasRenderingContext2D, palette: SkyPalette, distance: number): void {
  const tile = 86;
  const offset = distance * 0.2;
  const base = Math.floor(offset / tile);
  const shift = offset - base * tile;
  const columns = Math.ceil(FIELD_WIDTH / tile) + 3;
  for (let index = -1; index < columns; index += 1) {
    const global = base + index;
    const x = index * tile - shift;
    const height = 54 + Math.floor(hash01(global + 11) * 96);
    const width = 52 + Math.floor(hash01(global + 23) * 24);
    const top = GROUND_Y - height;
    ctx.fillStyle = palette.building;
    ctx.fillRect(x, top, width, height + 4);

    const lit = palette.starAlpha > 0.4;
    ctx.fillStyle = rgba(palette.window, lit ? 0.55 : 0.32);
    for (let row = 0; row < Math.floor(height / 22); row += 1) {
      for (let column = 0; column < 2; column += 1) {
        if (hash01(global * 13 + row * 7 + column) < 0.42) continue;
        ctx.fillRect(x + 9 + column * 20, top + 12 + row * 22, 6, 9);
      }
    }
  }
}

function drawClouds(
  ctx: CanvasRenderingContext2D,
  palette: SkyPalette,
  distance: number,
  visual: VisualState,
): void {
  const drift = visual.reducedMotion ? 0 : visual.timeMs * 0.004;
  ctx.save();
  ctx.fillStyle = rgba(palette.cloud, 0.22);
  for (let index = 0; index < 5; index += 1) {
    const span = FIELD_WIDTH + 360;
    const x = ((((index * 233 - distance * 0.16 - drift) % span) + span) % span) - 180;
    const y = 96 + index * 62;
    const s = 0.7 + hash01(index + 31) * 0.7;
    ctx.beginPath();
    ctx.ellipse(x, y, 68 * s, 15 * s, 0, 0, TAU);
    ctx.ellipse(x + 44 * s, y - 9 * s, 42 * s, 13 * s, 0, 0, TAU);
    ctx.ellipse(x - 40 * s, y + 2 * s, 36 * s, 11 * s, 0, 0, TAU);
    ctx.fill();
  }
  ctx.restore();
}

function drawGround(
  ctx: CanvasRenderingContext2D,
  palette: SkyPalette,
  distance: number,
  visual: VisualState,
): void {
  const gradient = ctx.createLinearGradient(0, GROUND_Y, 0, FIELD_HEIGHT);
  gradient.addColorStop(0, palette.groundTop);
  gradient.addColorStop(1, palette.groundBottom);
  ctx.fillStyle = gradient;
  ctx.fillRect(0, GROUND_Y, FIELD_WIDTH, FIELD_HEIGHT - GROUND_Y);

  ctx.strokeStyle = rgba(palette.groundLine, 0.8);
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(0, GROUND_Y + 1);
  ctx.lineTo(FIELD_WIDTH, GROUND_Y + 1);
  ctx.stroke();

  const glow = ctx.createLinearGradient(0, GROUND_Y, 0, GROUND_Y + 46);
  glow.addColorStop(0, rgba(palette.groundLine, 0.24));
  glow.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, GROUND_Y + 2, FIELD_WIDTH, 46);

  const spacing = 74;
  const shift = distance % spacing;
  ctx.save();
  ctx.strokeStyle = rgba(palette.groundLine, 0.16);
  ctx.lineWidth = 2;
  for (let index = -1; index < FIELD_WIDTH / spacing + 2; index += 1) {
    const x = index * spacing - shift;
    ctx.beginPath();
    ctx.moveTo(x, GROUND_Y + 18);
    ctx.lineTo(x + 26, GROUND_Y + 18);
    ctx.moveTo(x + 12, GROUND_Y + 42);
    ctx.lineTo(x + 38, GROUND_Y + 42);
    ctx.stroke();
  }
  ctx.restore();

  const shimmer = visual.reducedMotion ? 0.4 : 0.28 + 0.16 * Math.sin(visual.timeMs / 900);
  ctx.fillStyle = rgba(palette.groundLine, shimmer * 0.25);
  ctx.fillRect(0, GROUND_Y + 2, FIELD_WIDTH, 2);
}

function drawSpeedLines(
  ctx: CanvasRenderingContext2D,
  engine: EndlessRunnerEngine,
  visual: VisualState,
): void {
  if (visual.reducedMotion) return;
  const intensity = clamp((engine.state.speed - SPEED_START) / (SPEED_MAX - SPEED_START), 0, 1);
  if (intensity <= 0.02) return;
  const count = Math.round(3 + intensity * 9);
  ctx.save();
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.16)';
  ctx.lineCap = 'round';
  for (let index = 0; index < count; index += 1) {
    const y = 120 + hash01(index + 3) * (GROUND_Y - 150);
    const span = FIELD_WIDTH + 260;
    const x = FIELD_WIDTH - ((visual.timeMs * (0.5 + intensity * 0.6) + index * 173) % span);
    const length = 30 + hash01(index + 17) * 90;
    ctx.globalAlpha = (0.06 + hash01(index + 41) * 0.1) * intensity;
    ctx.lineWidth = 1 + hash01(index + 53) * 2;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + length, y);
    ctx.stroke();
  }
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
    const radius = index % 2 === 0 ? outer : inner;
    const angle = (index * Math.PI) / points - Math.PI / 2;
    const x = Math.cos(angle) * radius;
    const y = Math.sin(angle) * radius;
    if (index === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.closePath();
}

function drawCoin(ctx: CanvasRenderingContext2D, coin: Coin, timeMs: number): void {
  const spin = Math.cos(timeMs / 260 + coin.id * 1.31);
  const scaleX = 0.28 + 0.72 * Math.abs(spin);
  ctx.save();
  ctx.translate(coin.x, coin.y);

  const glow = ctx.createRadialGradient(0, 0, 0, 0, 0, COIN_RADIUS * 2.1);
  glow.addColorStop(0, 'rgba(253, 224, 71, 0.32)');
  glow.addColorStop(1, 'rgba(253, 224, 71, 0)');
  ctx.fillStyle = glow;
  ctx.beginPath();
  ctx.arc(0, 0, COIN_RADIUS * 2.1, 0, TAU);
  ctx.fill();

  ctx.scale(scaleX, 1);
  ctx.fillStyle = '#fbbf24';
  ctx.strokeStyle = '#fef3c7';
  ctx.lineWidth = 1.6;
  starPath(ctx, COIN_RADIUS, COIN_RADIUS * 0.42, 5);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = 'rgba(255, 251, 235, 0.9)';
  ctx.beginPath();
  ctx.arc(-3, -3, 2.1, 0, TAU);
  ctx.fill();
  ctx.restore();
}

function drawObstacle(ctx: CanvasRenderingContext2D, obstacle: Obstacle, timeMs: number): void {
  switch (obstacle.kind) {
    case 'crate':
      drawCrate(ctx, obstacle);
      break;
    case 'spike':
      drawSpike(ctx, obstacle);
      break;
    case 'beam':
      drawBeam(ctx, obstacle, timeMs);
      break;
    case 'drone':
      drawDrone(ctx, obstacle, timeMs);
      break;
    case 'wall':
      drawWall(ctx, obstacle, timeMs);
      break;
  }
}

function drawCrate(ctx: CanvasRenderingContext2D, obstacle: Obstacle): void {
  const { x, y, w, h } = obstacle;
  const gradient = ctx.createLinearGradient(x, y, x, y + h);
  gradient.addColorStop(0, '#7c5bb0');
  gradient.addColorStop(1, '#3d2a62');
  ctx.save();
  ctx.fillStyle = gradient;
  roundRectPath(ctx, x, y, w, h, 8);
  ctx.fill();
  ctx.strokeStyle = 'rgba(216, 180, 254, 0.6)';
  ctx.lineWidth = 2;
  ctx.stroke();

  ctx.strokeStyle = 'rgba(233, 213, 255, 0.45)';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(x + 9, y + 10);
  ctx.lineTo(x + w - 9, y + 10);
  ctx.moveTo(x + 9, y + h - 10);
  ctx.lineTo(x + w - 9, y + h - 10);
  ctx.stroke();

  ctx.fillStyle = 'rgba(251, 191, 36, 0.8)';
  roundRectPath(ctx, x + w / 2 - 4, y + 20, 8, h - 40, 4);
  ctx.fill();
  ctx.restore();
}

function drawSpike(ctx: CanvasRenderingContext2D, obstacle: Obstacle): void {
  const { x, y, w, h } = obstacle;
  ctx.save();
  ctx.fillStyle = '#3f1d3b';
  roundRectPath(ctx, x, y + h - 8, w, 8, 4);
  ctx.fill();

  const count = 5;
  const step = w / count;
  for (let index = 0; index < count; index += 1) {
    const baseX = x + index * step;
    const tipX = baseX + step / 2;
    const height = h * (0.72 + hash01(index + obstacle.id) * 0.28);
    const gradient = ctx.createLinearGradient(0, y + h - height, 0, y + h);
    gradient.addColorStop(0, '#fda4af');
    gradient.addColorStop(1, '#9f1239');
    ctx.fillStyle = gradient;
    ctx.beginPath();
    ctx.moveTo(baseX + 2, y + h);
    ctx.lineTo(tipX, y + h - height);
    ctx.lineTo(baseX + step - 2, y + h);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = 'rgba(255, 228, 230, 0.5)';
    ctx.lineWidth = 1.2;
    ctx.stroke();
  }
  ctx.restore();
}

function drawBeam(ctx: CanvasRenderingContext2D, obstacle: Obstacle, timeMs: number): void {
  const { x, y, w, h } = obstacle;
  ctx.save();
  const gradient = ctx.createLinearGradient(x, y, x, y + h);
  gradient.addColorStop(0, '#2c2547');
  gradient.addColorStop(0.45, '#453a6a');
  gradient.addColorStop(1, '#211a38');
  ctx.fillStyle = gradient;
  roundRectPath(ctx, x, y, w, h, 10);
  ctx.fill();
  ctx.strokeStyle = 'rgba(251, 191, 36, 0.55)';
  ctx.lineWidth = 2;
  ctx.stroke();

  ctx.save();
  roundRectPath(ctx, x, y, w, h, 10);
  ctx.clip();
  ctx.fillStyle = 'rgba(251, 191, 36, 0.22)';
  for (let stripe = -h; stripe < w; stripe += 34) {
    ctx.beginPath();
    ctx.moveTo(x + stripe, y + h);
    ctx.lineTo(x + stripe + 16, y + h);
    ctx.lineTo(x + stripe + 16 + h, y);
    ctx.lineTo(x + stripe + h, y);
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();

  const pulse = 0.5 + 0.5 * Math.sin(timeMs / 260);
  for (const emitter of [x + 12, x + w - 12]) {
    ctx.fillStyle = `rgba(251, 191, 36, ${0.45 + pulse * 0.4})`;
    ctx.beginPath();
    ctx.arc(emitter, y + h - 4, 5, 0, TAU);
    ctx.fill();
    const cone = ctx.createLinearGradient(0, y + h, 0, y + h + 26);
    cone.addColorStop(0, `rgba(251, 191, 36, ${0.18 + pulse * 0.1})`);
    cone.addColorStop(1, 'rgba(251, 191, 36, 0)');
    ctx.fillStyle = cone;
    ctx.beginPath();
    ctx.moveTo(emitter - 7, y + h - 2);
    ctx.lineTo(emitter + 7, y + h - 2);
    ctx.lineTo(emitter + 20, y + h + 26);
    ctx.lineTo(emitter - 20, y + h + 26);
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();
}

function drawDrone(ctx: CanvasRenderingContext2D, obstacle: Obstacle, timeMs: number): void {
  const bob = Math.sin(timeMs / 190 + obstacle.id) * 5;
  const cx = obstacle.x + obstacle.w / 2;
  const cy = obstacle.y + obstacle.h / 2 + bob;
  ctx.save();

  const glow = ctx.createRadialGradient(cx, cy, 0, cx, cy, obstacle.w * 0.8);
  glow.addColorStop(0, 'rgba(248, 113, 113, 0.22)');
  glow.addColorStop(1, 'rgba(248, 113, 113, 0)');
  ctx.fillStyle = glow;
  ctx.fillRect(cx - obstacle.w, cy - obstacle.w, obstacle.w * 2, obstacle.w * 2);

  ctx.strokeStyle = 'rgba(148, 163, 184, 0.5)';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(cx - obstacle.w / 2 + 6, cy - 10);
  ctx.lineTo(cx + obstacle.w / 2 - 6, cy - 10);
  ctx.stroke();

  const rotor = Math.sin(timeMs / 60 + obstacle.id) * 8;
  ctx.strokeStyle = 'rgba(226, 232, 240, 0.6)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.ellipse(cx - obstacle.w / 2 + 10, cy - 12, 14 + rotor, 4, 0, 0, TAU);
  ctx.ellipse(cx + obstacle.w / 2 - 10, cy - 12, 14 - rotor, 4, 0, 0, TAU);
  ctx.stroke();

  const body = ctx.createLinearGradient(0, cy - 24, 0, cy + 24);
  body.addColorStop(0, '#fca5a5');
  body.addColorStop(1, '#7f1d1d');
  ctx.fillStyle = body;
  roundRectPath(ctx, cx - 32, cy - 22, 64, 44, 18);
  ctx.fill();
  ctx.strokeStyle = 'rgba(254, 202, 202, 0.5)';
  ctx.lineWidth = 1.5;
  ctx.stroke();

  const eye = 0.55 + 0.45 * Math.sin(timeMs / 210 + obstacle.id);
  ctx.fillStyle = `rgba(254, 240, 138, ${0.6 + eye * 0.4})`;
  ctx.shadowColor = 'rgba(254, 240, 138, 0.9)';
  ctx.shadowBlur = 10;
  ctx.beginPath();
  ctx.arc(cx + 12, cy - 2, 5.5, 0, TAU);
  ctx.fill();
  ctx.restore();
}

function drawWall(ctx: CanvasRenderingContext2D, obstacle: Obstacle, timeMs: number): void {
  const { x, y, w, h } = obstacle;
  const cx = x + w / 2;
  ctx.save();
  const glow = ctx.createLinearGradient(cx, y, cx, y + h);
  glow.addColorStop(0, 'rgba(129, 140, 248, 0.34)');
  glow.addColorStop(1, 'rgba(49, 46, 129, 0.08)');
  ctx.fillStyle = glow;
  roundRectPath(ctx, x - 5, y - 4, w + 10, h + 8, 14);
  ctx.fill();

  const gradient = ctx.createLinearGradient(x, y, x + w, y + h);
  gradient.addColorStop(0, '#a5b4fc');
  gradient.addColorStop(0.45, '#6366f1');
  gradient.addColorStop(1, '#312e81');
  ctx.fillStyle = gradient;
  ctx.beginPath();
  ctx.moveTo(x + 6, y + h);
  ctx.lineTo(x + 2, y + 22);
  ctx.lineTo(cx, y);
  ctx.lineTo(x + w - 2, y + 22);
  ctx.lineTo(x + w - 6, y + h);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = 'rgba(224, 231, 255, 0.55)';
  ctx.lineWidth = 1.6;
  ctx.stroke();

  ctx.strokeStyle = 'rgba(224, 231, 255, 0.28)';
  ctx.lineWidth = 1.4;
  ctx.beginPath();
  ctx.moveTo(cx, y + 14);
  ctx.lineTo(cx + 8, y + h * 0.4);
  ctx.lineTo(cx - 5, y + h * 0.62);
  ctx.lineTo(cx + 4, y + h - 8);
  ctx.stroke();

  const shine = 0.4 + 0.35 * Math.sin(timeMs / 480 + obstacle.id);
  ctx.fillStyle = `rgba(224, 231, 255, ${shine * 0.5})`;
  ctx.beginPath();
  ctx.arc(cx, y + 26, 4, 0, TAU);
  ctx.fill();
  ctx.restore();
}

function drawParticles(ctx: CanvasRenderingContext2D, particles: readonly Particle[]): void {
  for (const particle of particles) {
    const alpha = clamp(particle.life / particle.maxLife, 0, 1);
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.fillStyle = particle.color;
    if (particle.kind === 'spark') {
      ctx.translate(particle.x, particle.y);
      ctx.rotate(alpha * 3);
      ctx.fillRect(-particle.size / 2, -particle.size / 2, particle.size, particle.size);
    } else {
      ctx.beginPath();
      ctx.arc(particle.x, particle.y, particle.size, 0, TAU);
      ctx.fill();
    }
    ctx.restore();
  }
}

function drawRunner(
  ctx: CanvasRenderingContext2D,
  engine: EndlessRunnerEngine,
  visual: VisualState,
): void {
  const player = engine.player;
  const sliding = player.sliding;
  const airborne = !player.onGround;
  const phase = engine.state.distance / 27;
  const bob = player.onGround && !sliding ? Math.abs(Math.sin(phase)) * 2.2 : 0;

  const shadowScale = clamp(1 - (GROUND_Y - player.footY) / 420, 0.32, 1);
  ctx.save();
  ctx.fillStyle = 'rgba(4, 3, 13, 0.42)';
  ctx.beginPath();
  ctx.ellipse(player.x, GROUND_Y + 7, 30 * shadowScale, 7 * shadowScale, 0, 0, TAU);
  ctx.fill();
  ctx.restore();

  const centerY = player.footY - (sliding ? SLIDE_HEIGHT / 2 : 96 / 2) - bob;

  ctx.save();
  ctx.translate(player.x, centerY);
  if (airborne && player.jumpsUsed >= 2) {
    const spin = visual.reducedMotion ? 0.3 : (visual.timeMs / 130) % TAU;
    ctx.rotate(spin);
  }

  if (sliding) {
    drawSlidingRunner(ctx, visual.timeMs);
  } else {
    drawStandingRunner(ctx, phase, airborne, player.jumpsUsed, visual.timeMs);
  }
  ctx.restore();
}

function drawStandingRunner(
  ctx: CanvasRenderingContext2D,
  phase: number,
  airborne: boolean,
  jumpsUsed: number,
  timeMs: number,
): void {
  const swing = Math.sin(phase);
  const bodyGradient = ctx.createLinearGradient(-20, -50, 20, 46);
  bodyGradient.addColorStop(0, '#f0fdff');
  bodyGradient.addColorStop(0.45, '#a5f3fc');
  bodyGradient.addColorStop(1, '#0891b2');

  // scarf trail
  const flutter = Math.sin(timeMs / 150) * 5;
  const scarf = ctx.createLinearGradient(-76, -36, -8, 0);
  scarf.addColorStop(0, 'rgba(251, 113, 133, 0.15)');
  scarf.addColorStop(1, 'rgba(251, 113, 133, 0.85)');
  ctx.fillStyle = scarf;
  ctx.beginPath();
  ctx.moveTo(-8, -26);
  ctx.bezierCurveTo(-34, -34 + flutter, -58, -16 - flutter, -80, -30 + flutter);
  ctx.bezierCurveTo(-58, -6 + flutter, -30, -4, -8, -12);
  ctx.closePath();
  ctx.fill();

  // legs
  ctx.strokeStyle = '#67e8f9';
  ctx.lineWidth = 8;
  ctx.lineCap = 'round';
  if (airborne) {
    const tuck = jumpsUsed >= 2 ? 1 : 0.6;
    ctx.beginPath();
    ctx.moveTo(-8, 28);
    ctx.lineTo(-18 - tuck * 6, 38 + tuck * 4);
    ctx.moveTo(10, 28);
    ctx.lineTo(20 + tuck * 4, 40 + tuck * 2);
    ctx.stroke();
  } else {
    ctx.beginPath();
    ctx.moveTo(-7, 28);
    ctx.lineTo(-12 + swing * 15, 48);
    ctx.moveTo(9, 28);
    ctx.lineTo(14 - swing * 15, 48);
    ctx.stroke();
  }

  // body
  ctx.fillStyle = bodyGradient;
  roundRectPath(ctx, -20, -8, 40, 44, 18);
  ctx.fill();
  ctx.fillStyle = 'rgba(236, 254, 255, 0.55)';
  roundRectPath(ctx, -13, 0, 22, 18, 9);
  ctx.fill();

  // arms
  ctx.strokeStyle = '#a5f3fc';
  ctx.lineWidth = 7;
  if (airborne) {
    ctx.beginPath();
    ctx.moveTo(-14, 4);
    ctx.lineTo(-28, -10);
    ctx.moveTo(15, 4);
    ctx.lineTo(27, -12);
    ctx.stroke();
  } else {
    ctx.beginPath();
    ctx.moveTo(-13, 4);
    ctx.lineTo(-24 - swing * 8, 18 + swing * 5);
    ctx.moveTo(14, 4);
    ctx.lineTo(24 + swing * 8, 16 - swing * 6);
    ctx.stroke();
  }

  // head
  ctx.save();
  ctx.shadowColor = 'rgba(103, 232, 249, 0.8)';
  ctx.shadowBlur = 14;
  ctx.fillStyle = bodyGradient;
  ctx.beginPath();
  ctx.arc(3, -32, 19, 0, TAU);
  ctx.fill();
  ctx.restore();

  ctx.fillStyle = '#0e7490';
  ctx.beginPath();
  ctx.arc(6, -32, 12.5, -0.5, Math.PI + 0.5);
  ctx.fill();
  ctx.fillStyle = '#ecfeff';
  ctx.beginPath();
  ctx.arc(1, -35, 3.2, 0, TAU);
  ctx.fill();

  // little antenna spark
  ctx.strokeStyle = '#fde68a';
  ctx.lineWidth = 2.4;
  ctx.beginPath();
  ctx.moveTo(2, -50);
  ctx.lineTo(-2, -60);
  ctx.stroke();
  ctx.fillStyle = '#fef3c7';
  ctx.beginPath();
  ctx.arc(-2, -61, 3, 0, TAU);
  ctx.fill();
}

function drawSlidingRunner(ctx: CanvasRenderingContext2D, timeMs: number): void {
  const flutter = Math.sin(timeMs / 110) * 4;
  // scarf
  ctx.fillStyle = 'rgba(251, 113, 133, 0.8)';
  ctx.beginPath();
  ctx.moveTo(-18, -6);
  ctx.bezierCurveTo(-40, -14 + flutter, -60, 2 - flutter, -78, -4 + flutter);
  ctx.bezierCurveTo(-58, 14 + flutter, -36, 12, -18, 8);
  ctx.closePath();
  ctx.fill();

  // trailing legs
  ctx.strokeStyle = '#67e8f9';
  ctx.lineWidth = 8;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(8, 8);
  ctx.lineTo(26, 12);
  ctx.moveTo(6, 2);
  ctx.lineTo(24, 2);
  ctx.stroke();

  // low body
  const gradient = ctx.createLinearGradient(-28, -20, 22, 20);
  gradient.addColorStop(0, '#f0fdff');
  gradient.addColorStop(0.5, '#a5f3fc');
  gradient.addColorStop(1, '#0891b2');
  ctx.fillStyle = gradient;
  roundRectPath(ctx, -26, -16, 46, 32, 16);
  ctx.fill();
  ctx.fillStyle = 'rgba(236, 254, 255, 0.5)';
  roundRectPath(ctx, -18, -8, 22, 12, 6);
  ctx.fill();

  // head at the leading edge
  ctx.save();
  ctx.shadowColor = 'rgba(103, 232, 249, 0.8)';
  ctx.shadowBlur = 12;
  ctx.fillStyle = gradient;
  ctx.beginPath();
  ctx.arc(24, -6, 15, 0, TAU);
  ctx.fill();
  ctx.restore();
  ctx.fillStyle = '#0e7490';
  ctx.beginPath();
  ctx.arc(27, -6, 10, -0.6, Math.PI + 0.6);
  ctx.fill();
  ctx.fillStyle = '#ecfeff';
  ctx.beginPath();
  ctx.arc(23, -9, 2.6, 0, TAU);
  ctx.fill();

  // dust behind
  ctx.fillStyle = 'rgba(255, 255, 255, 0.12)';
  ctx.beginPath();
  ctx.ellipse(-34, 12, 18, 4, 0, 0, TAU);
  ctx.fill();
}

function drawHud(
  ctx: CanvasRenderingContext2D,
  layout: RunnerLayout,
  engine: EndlessRunnerEngine,
  visual: VisualState,
): void {
  const size = layout.fieldSize;
  const pad = clamp(size * 0.028, 8, 20);
  const left = layout.fieldX + pad;
  const top = layout.fieldY + pad;
  const right = layout.fieldX + size - pad;
  const small = clamp(size * 0.026, 9, 14);
  const scoreSize = clamp(size * 0.052, 17, 34);

  ctx.save();
  ctx.textBaseline = 'top';

  // Score panel.
  const panelW = clamp(size * 0.34, 110, 250);
  const panelH = clamp(size * 0.135, 52, 96);
  ctx.fillStyle = 'rgba(7, 8, 22, 0.52)';
  roundRectPath(ctx, left, top, panelW, panelH, 12);
  ctx.fill();
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.12)';
  ctx.lineWidth = 1;
  ctx.stroke();

  ctx.fillStyle = 'rgba(226, 232, 240, 0.72)';
  ctx.font = `700 ${small}px ${FONT_FAMILY}`;
  ctx.fillText('分数', left + 12, top + 8);

  ctx.fillStyle = '#f8fafc';
  ctx.font = `800 ${scoreSize}px ${FONT_FAMILY}`;
  ctx.fillText(formatNumber(engine.score), left + 12, top + 8 + small + 2);

  // Coin + distance line under the score panel.
  const infoY = top + panelH + 8;
  ctx.font = `700 ${small}px ${FONT_FAMILY}`;
  ctx.fillStyle = 'rgba(7, 8, 22, 0.42)';
  const chipW = clamp(size * 0.17, 62, 130);
  roundRectPath(ctx, left, infoY, chipW, small + 12, (small + 12) / 2);
  ctx.fill();
  ctx.fillStyle = '#fde047';
  const starSize = small * 0.62;
  ctx.save();
  ctx.translate(left + 6 + starSize, infoY + (small + 12) / 2);
  starPath(ctx, starSize, starSize * 0.45, 5);
  ctx.fill();
  ctx.restore();
  ctx.fillStyle = '#fef3c7';
  ctx.fillText(`× ${engine.state.coinCount}`, left + 12 + starSize * 2, infoY + 6);

  ctx.fillStyle = 'rgba(226, 232, 240, 0.75)';
  ctx.fillText(`${formatNumber(engine.distanceMeters)} m`, left + chipW + 10, infoY + 6);

  // Best panel on the right.
  ctx.textAlign = 'right';
  ctx.font = `600 ${small}px ${FONT_FAMILY}`;
  ctx.fillStyle = 'rgba(226, 232, 240, 0.7)';
  ctx.fillText(`最佳 ${formatNumber(visual.highScore)}`, right, top + 4);
  ctx.fillText(`最远 ${formatNumber(visual.bestDistance)} m`, right, top + 6 + small * 1.5);

  // Stage chip.
  const stageText = `阶段 ${engine.state.stage}`;
  ctx.font = `700 ${small}px ${FONT_FAMILY}`;
  const stageW = ctx.measureText(stageText).width + 20;
  const stageY = top + 12 + small * 3;
  ctx.fillStyle = 'rgba(7, 8, 22, 0.46)';
  roundRectPath(ctx, right - stageW, stageY, stageW, small + 12, (small + 12) / 2);
  ctx.fill();
  ctx.fillStyle = '#c4b5fd';
  ctx.fillText(stageText, right - 10, stageY + 6);

  ctx.textAlign = 'left';
  ctx.restore();
}

function drawBanner(
  ctx: CanvasRenderingContext2D,
  layout: RunnerLayout,
  visual: VisualState,
): void {
  if (visual.bannerTimer <= 0 || !visual.bannerText) return;
  const size = layout.fieldSize;
  const alpha = clamp(visual.bannerTimer * 1.6, 0, 1);
  const fontSize = clamp(size * 0.04, 13, 22);
  const cx = layout.fieldX + size / 2;
  const y = layout.fieldY + size * 0.2;

  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.font = `800 ${fontSize}px ${FONT_FAMILY}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const width = ctx.measureText(visual.bannerText).width + 34;
  ctx.fillStyle = 'rgba(8, 9, 26, 0.66)';
  roundRectPath(ctx, cx - width / 2, y - fontSize, width, fontSize * 2, fontSize);
  ctx.fill();
  ctx.strokeStyle = 'rgba(196, 181, 253, 0.5)';
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.fillStyle = '#f5f3ff';
  ctx.fillText(visual.bannerText, cx, y + 1);
  ctx.restore();
}

function drawHitFlash(
  ctx: CanvasRenderingContext2D,
  layout: RunnerLayout,
  visual: VisualState,
): void {
  if (visual.hitFlash <= 0) return;
  ctx.save();
  ctx.globalAlpha = visual.hitFlash * 0.42;
  ctx.fillStyle = '#fb7185';
  roundRectPath(
    ctx,
    layout.fieldX,
    layout.fieldY,
    layout.fieldSize,
    layout.fieldSize,
    Math.min(30, layout.fieldSize * 0.035),
  );
  ctx.fill();
  ctx.restore();
}

interface OverlayPanel {
  x: number;
  y: number;
  w: number;
  h: number;
}

function overlayPanel(layout: RunnerLayout, height: number): OverlayPanel {
  const size = layout.fieldSize;
  const w = Math.min(size - Math.max(20, size * 0.08), 520);
  const h = Math.min(height, size - Math.max(16, size * 0.06));
  return {
    x: layout.fieldX + (size - w) / 2,
    y: layout.fieldY + (size - h) / 2,
    w,
    h,
  };
}

function drawOverlayBackdrop(
  ctx: CanvasRenderingContext2D,
  layout: RunnerLayout,
  panel: OverlayPanel,
  palette: SkyPalette,
): void {
  ctx.save();
  ctx.fillStyle = 'rgba(5, 5, 16, 0.55)';
  roundRectPath(
    ctx,
    layout.fieldX,
    layout.fieldY,
    layout.fieldSize,
    layout.fieldSize,
    Math.min(30, layout.fieldSize * 0.035),
  );
  ctx.fill();

  const gradient = ctx.createLinearGradient(panel.x, panel.y, panel.x, panel.y + panel.h);
  gradient.addColorStop(0, 'rgba(15, 15, 38, 0.94)');
  gradient.addColorStop(1, 'rgba(9, 8, 24, 0.94)');
  ctx.fillStyle = gradient;
  roundRectPath(ctx, panel.x, panel.y, panel.w, panel.h, 20);
  ctx.fill();
  ctx.strokeStyle = rgba(palette.groundLine, 0.4);
  ctx.lineWidth = 1.5;
  ctx.stroke();
  ctx.restore();
}

function drawStartOverlay(
  ctx: CanvasRenderingContext2D,
  layout: RunnerLayout,
  engine: EndlessRunnerEngine,
  visual: VisualState,
  palette: SkyPalette,
): void {
  void engine;
  const size = layout.fieldSize;
  const titleSize = clamp(size * 0.072, 24, 46);
  const subtitleSize = clamp(size * 0.028, 10, 15);
  const bodySize = clamp(size * 0.029, 10, 15);
  const lineHeight = bodySize * 1.75;

  const panel = overlayPanel(layout, titleSize * 2.9 + lineHeight * 4 + subtitleSize * 3 + 60);
  drawOverlayBackdrop(ctx, layout, panel, palette);

  const cx = panel.x + panel.w / 2;
  let y = panel.y + Math.max(16, panel.h * 0.07);

  ctx.save();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';

  const titleGradient = ctx.createLinearGradient(cx - panel.w * 0.3, 0, cx + panel.w * 0.3, 0);
  titleGradient.addColorStop(0, '#fef3c7');
  titleGradient.addColorStop(0.5, '#fbbf24');
  titleGradient.addColorStop(1, '#fb7185');
  ctx.fillStyle = titleGradient;
  ctx.font = `800 ${titleSize}px ${FONT_FAMILY}`;
  ctx.fillText('星尘快跑', cx, y);
  y += titleSize + 6;

  ctx.fillStyle = 'rgba(226, 232, 240, 0.72)';
  ctx.font = `600 ${subtitleSize}px ${FONT_FAMILY}`;
  ctx.fillText('在星尘带上奔跑 · 收集星币 · 别撞上障碍', cx, y);
  y += subtitleSize + lineHeight;

  const lines = [
    '空格 / ↑ / W 跳跃 · 空中再按一次二段跳',
    '↓ / S 滑铲 · 空中按下快速落地',
    '点按跳跃 · 向下滑动或点「滑铲」按钮',
  ];
  ctx.fillStyle = 'rgba(241, 245, 249, 0.9)';
  ctx.font = `600 ${bodySize}px ${FONT_FAMILY}`;
  for (const line of lines) {
    ctx.fillText(line, cx, y);
    y += lineHeight;
  }

  y += bodySize * 0.4;
  ctx.fillStyle = '#fbbf24';
  ctx.font = `700 ${bodySize}px ${FONT_FAMILY}`;
  ctx.fillText(
    `最高分 ${formatNumber(visual.highScore)} · 最远 ${formatNumber(visual.bestDistance)} m`,
    cx,
    y,
  );
  y += lineHeight * 1.15;

  const pulse = visual.reducedMotion ? 0.85 : 0.65 + 0.35 * Math.sin(visual.timeMs / 420);
  ctx.globalAlpha = pulse;
  ctx.fillStyle = '#f5f3ff';
  ctx.font = `800 ${bodySize * 1.12}px ${FONT_FAMILY}`;
  ctx.fillText('点按 / 空格 开始', cx, y);
  ctx.restore();
}

function drawGameOverOverlay(
  ctx: CanvasRenderingContext2D,
  layout: RunnerLayout,
  engine: EndlessRunnerEngine,
  visual: VisualState,
  palette: SkyPalette,
): void {
  const size = layout.fieldSize;
  const summary = visual.summary ?? engine.summary();
  const titleSize = clamp(size * 0.045, 16, 30);
  const scoreSize = clamp(size * 0.1, 32, 66);
  const bodySize = clamp(size * 0.028, 10, 15);
  const lineHeight = bodySize * 1.7;

  const panel = overlayPanel(layout, titleSize * 2 + scoreSize * 1.5 + lineHeight * 3.4 + 54);
  drawOverlayBackdrop(ctx, layout, panel, palette);

  const cx = panel.x + panel.w / 2;
  let y = panel.y + Math.max(14, panel.h * 0.06);

  ctx.save();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';

  ctx.fillStyle = 'rgba(226, 232, 240, 0.8)';
  ctx.font = `700 ${titleSize}px ${FONT_FAMILY}`;
  ctx.fillText('本次奔跑结束', cx, y);
  y += titleSize + 4;

  const scoreGradient = ctx.createLinearGradient(cx - 90, y, cx + 90, y + scoreSize);
  scoreGradient.addColorStop(0, '#fef3c7');
  scoreGradient.addColorStop(1, '#fbbf24');
  ctx.fillStyle = scoreGradient;
  ctx.font = `800 ${scoreSize}px ${FONT_FAMILY}`;
  ctx.fillText(formatNumber(summary.score), cx, y);
  y += scoreSize * 1.05;

  ctx.fillStyle = 'rgba(196, 181, 253, 0.85)';
  ctx.font = `700 ${bodySize}px ${FONT_FAMILY}`;
  ctx.fillText('分', cx, y);
  y += lineHeight;

  ctx.fillStyle = 'rgba(241, 245, 249, 0.9)';
  ctx.font = `600 ${bodySize}px ${FONT_FAMILY}`;
  ctx.fillText(`距离 ${formatNumber(summary.distance)} m · 星币 ${summary.coins} 枚`, cx, y);
  y += lineHeight;

  const recordText = visual.newRecord ? '★ 新纪录！' : `最高分 ${formatNumber(visual.highScore)}`;
  ctx.fillStyle = visual.newRecord ? '#fbbf24' : 'rgba(226, 232, 240, 0.78)';
  ctx.font = `700 ${bodySize}px ${FONT_FAMILY}`;
  ctx.fillText(`${recordText} · 最远 ${formatNumber(visual.bestDistance)} m`, cx, y);
  y += lineHeight * 1.25;

  const pulse = visual.reducedMotion ? 0.85 : 0.65 + 0.35 * Math.sin(visual.timeMs / 420);
  ctx.globalAlpha = pulse;
  ctx.fillStyle = '#f5f3ff';
  ctx.font = `800 ${bodySize * 1.1}px ${FONT_FAMILY}`;
  ctx.fillText('点按 / 空格 / R 再来一局', cx, y);
  ctx.restore();
}
