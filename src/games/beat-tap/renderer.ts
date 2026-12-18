/**
 * 节奏踏步 — Canvas 2D 场景绘制。
 *
 * 只读取引擎状态与界面层传入的视觉特效（粒子 / 飘字 / 踏板按压 / 命中闪光），
 * 不修改引擎、不访问 DOM。逻辑坐标与 Canvas 的 CSS 像素一致，DPR 缩放由 Game 层处理。
 * 所有图形与配色均为原创的「霓虹舞池 / 星空音轨」风格，不引用任何外部资源。
 */
import {
  BASE_TRAVEL_MS,
  COUNTDOWN_STEP_MS,
  LANE_COUNT,
  beatPulse,
  noteFallProgress,
  type BeatEngine,
  type Judgment,
} from './engine';

export type StageTheme = 'dark' | 'light';

export const LANE_KEYS = ['D', 'F', 'J', 'K'] as const;
export const LANE_ARROWS = ['←', '↓', '↑', '→'] as const;

export const GO_BANNER_MS = 650;
export const HIT_FLASH_MS = 220;

const FONT_STACK =
  "system-ui, 'Segoe UI', 'PingFang SC', 'Hiragino Sans GB', 'Microsoft YaHei', 'Noto Sans SC', sans-serif";

export interface StagePalette {
  bgTop: string;
  bgMid: string;
  bgBottom: string;
  glowA: string;
  glowB: string;
  star: string;
  starAlpha: number;
  floor: string;
  fieldBg: string;
  fieldBorder: string;
  laneColors: readonly [string, string, string, string];
  laneInk: readonly [string, string, string, string];
  laneBgAlpha: number;
  laneLineAlpha: number;
  grid: string;
  beat: string;
  measure: string;
  judgeLine: string;
  judgeGlow: string;
  padBgAlpha: number;
  padBorderAlpha: number;
  noteTint: string;
  noteShade: string;
  text: string;
  muted: string;
  perfect: string;
  good: string;
  miss: string;
  countdown: string;
  veil: string;
  equalizerAlpha: number;
  shadow: string;
}

export const STAGE_PALETTES: Readonly<Record<StageTheme, StagePalette>> = {
  dark: {
    bgTop: '#070a1c',
    bgMid: '#0d1132',
    bgBottom: '#0a0718',
    glowA: '#22d3ee',
    glowB: '#f472b6',
    star: '#dbe4ff',
    starAlpha: 0.75,
    floor: '#8b9cff',
    fieldBg: '#080b20',
    fieldBorder: 'rgba(148, 163, 255, 0.3)',
    laneColors: ['#22d3ee', '#a78bfa', '#fb7185', '#fbbf24'],
    laneInk: ['#cffafe', '#ede9fe', '#ffe4e6', '#fef3c7'],
    laneBgAlpha: 0.065,
    laneLineAlpha: 0.16,
    grid: 'rgba(148, 163, 255, 0.1)',
    beat: 'rgba(148, 163, 255, 0.2)',
    measure: 'rgba(148, 163, 255, 0.36)',
    judgeLine: '#f8fbff',
    judgeGlow: '#a5f3fc',
    padBgAlpha: 0.16,
    padBorderAlpha: 0.42,
    noteTint: '#ffffff',
    noteShade: '#050816',
    text: '#eef4ff',
    muted: '#9aa8d4',
    perfect: '#7df9ff',
    good: '#ffd166',
    miss: '#ff6b81',
    countdown: '#f8fbff',
    veil: 'rgba(4, 7, 20, 0.42)',
    equalizerAlpha: 0.24,
    shadow: 'rgba(0, 0, 0, 0.55)',
  },
  light: {
    bgTop: '#eef3ff',
    bgMid: '#f7f2ff',
    bgBottom: '#e2f3ff',
    glowA: '#38bdf8',
    glowB: '#f472b6',
    star: '#6366f1',
    starAlpha: 0.34,
    floor: '#818cf8',
    fieldBg: '#ffffff',
    fieldBorder: 'rgba(79, 70, 229, 0.26)',
    laneColors: ['#0891b2', '#7c3aed', '#e11d48', '#d97706'],
    laneInk: ['#0e7490', '#6d28d9', '#be123c', '#b45309'],
    laneBgAlpha: 0.075,
    laneLineAlpha: 0.2,
    grid: 'rgba(79, 70, 229, 0.1)',
    beat: 'rgba(79, 70, 229, 0.18)',
    measure: 'rgba(79, 70, 229, 0.32)',
    judgeLine: '#312e81',
    judgeGlow: '#6366f1',
    padBgAlpha: 0.11,
    padBorderAlpha: 0.4,
    noteTint: '#ffffff',
    noteShade: '#1e1b4b',
    text: '#1e1b4b',
    muted: '#555a82',
    perfect: '#0e7490',
    good: '#b45309',
    miss: '#be123c',
    countdown: '#1e1b4b',
    veil: 'rgba(255, 255, 255, 0.5)',
    equalizerAlpha: 0.3,
    shadow: 'rgba(30, 27, 75, 0.18)',
  },
};

export function getStagePalette(theme: StageTheme): StagePalette {
  return theme === 'light' ? STAGE_PALETTES.light : STAGE_PALETTES.dark;
}

export interface FieldLayout {
  viewWidth: number;
  viewHeight: number;
  x: number;
  y: number;
  width: number;
  height: number;
  laneWidth: number;
  topY: number;
  judgeY: number;
  padTop: number;
  padBottom: number;
  padHeight: number;
  noteHeight: number;
  travelDistance: number;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/**
 * Computes the centered 4-lane field for any stage size. Pure and testable.
 * Portrait phones get a tall field; short landscape screens widen the lanes but keep
 * them capped so the field never becomes a thin strip.
 */
export function computeFieldLayout(width: number, height: number): FieldLayout {
  const viewWidth = Number.isFinite(width) ? Math.max(0, width) : 0;
  const viewHeight = Number.isFinite(height) ? Math.max(0, height) : 0;
  const marginX = viewWidth < 360 ? 8 : 12;
  const marginY = 6;
  const availW = Math.max(0, viewWidth - marginX * 2);
  const availH = Math.max(0, viewHeight - marginY * 2);

  let fieldWidth = Math.min(availW, 432);
  const aspectCap = availH * 1.65;
  if (fieldWidth > aspectCap) {
    fieldWidth = Math.min(availW, Math.max(Math.min(availW, 260), aspectCap));
  }
  fieldWidth = Math.max(0, fieldWidth);
  const fieldHeight = availH;

  const x = (viewWidth - fieldWidth) / 2;
  const y = (viewHeight - fieldHeight) / 2;
  const laneWidth = fieldWidth / LANE_COUNT;
  const padHeight =
    fieldHeight > 0 ? Math.min(116, Math.max(44, fieldHeight * 0.2), fieldHeight * 0.34) : 0;
  const padBottom = y + fieldHeight - 10;
  const padTop = padBottom - padHeight;
  const judgeY = padTop - 8;
  const topY = y + 14;
  const noteHeight = clamp(laneWidth * 0.24, 16, 30);
  const travelDistance = Math.max(0, judgeY - topY);

  return {
    viewWidth,
    viewHeight,
    x,
    y,
    width: fieldWidth,
    height: fieldHeight,
    laneWidth,
    topY,
    judgeY,
    padTop,
    padBottom,
    padHeight,
    noteHeight,
    travelDistance,
  };
}

export function laneCenterX(layout: FieldLayout, lane: number): number {
  return layout.x + (lane + 0.5) * layout.laneWidth;
}

/**
 * Maps a pointer to a lane pad. Returns null outside the field or above the pad zone
 * (the hit area starts a little above the judgment line for generous touch targets).
 */
export function hitTestLane(layout: FieldLayout, x: number, y: number): number | null {
  if (layout.width <= 0 || layout.laneWidth <= 0) return null;
  if (x < layout.x || x >= layout.x + layout.width) return null;
  if (y < layout.judgeY - 22) return null;
  if (y > layout.y + layout.height + 12) return null;
  const lane = Math.floor((x - layout.x) / layout.laneWidth);
  return clamp(lane, 0, LANE_COUNT - 1);
}

/** Converts a pointer's client coordinates into canvas CSS-pixel coordinates. */
export function mapPointerToCanvas(
  rect: { left: number; top: number; width: number; height: number },
  clientX: number,
  clientY: number,
): { x: number; y: number } {
  return { x: clientX - rect.left, y: clientY - rect.top };
}

// ---------------------------------------------------------------------------
// Colour helpers
// ---------------------------------------------------------------------------

function parseHex(hex: string): [number, number, number] | null {
  const match = /^#([0-9a-f]{6})$/i.exec(hex.trim());
  if (!match) return null;
  const value = Number.parseInt(match[1]!, 16);
  return [(value >> 16) & 255, (value >> 8) & 255, value & 255];
}

/** `rgba()` string for a hex colour with the given alpha (falls back to the input). */
export function hexToRgba(hex: string, alpha: number): string {
  const rgb = parseHex(hex);
  if (!rgb) return hex;
  const a = Number.isFinite(alpha) ? clamp(alpha, 0, 1) : 1;
  return `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, ${a})`;
}

/** Linear blend between two hex colours; t = 0 returns a, t = 1 returns b. */
export function mixHex(a: string, b: string, t: number): string {
  const ca = parseHex(a);
  const cb = parseHex(b);
  if (!ca || !cb) return a;
  const k = Number.isFinite(t) ? clamp(t, 0, 1) : 0;
  const toHex = (value: number): string =>
    Math.round(clamp(value, 0, 255))
      .toString(16)
      .padStart(2, '0');
  return `#${toHex(ca[0] + (cb[0] - ca[0]) * k)}${toHex(ca[1] + (cb[1] - ca[1]) * k)}${toHex(ca[2] + (cb[2] - ca[2]) * k)}`;
}

// ---------------------------------------------------------------------------
// Visual effects
// ---------------------------------------------------------------------------

export interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  maxLife: number;
  size: number;
  color: string;
  kind: 'spark' | 'dot' | 'ring';
  gravity: number;
}

export interface Floater {
  x: number;
  y: number;
  text: string;
  color: string;
  size: number;
  life: number;
  maxLife: number;
  rise: number;
}

export interface VisualState {
  timeMs: number;
  reducedMotion: boolean;
  theme: StageTheme;
  particles: readonly Particle[];
  floaters: readonly Floater[];
  pressedLanes: readonly boolean[];
  hitFlashMs: readonly number[];
  goBannerMs: number;
}

// ---------------------------------------------------------------------------
// Scene
// ---------------------------------------------------------------------------

export function drawStage(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  engine: BeatEngine,
  visual: VisualState,
): void {
  const palette = getStagePalette(visual.theme);
  const layout = computeFieldLayout(width, height);
  if (layout.width <= 0 || layout.height <= 0) return;

  const pulse = visual.reducedMotion ? 0 : currentPulse(engine, visual.timeMs);
  drawBackground(ctx, width, height, layout, palette, visual, pulse);
  drawField(ctx, layout, palette, engine, visual, pulse);
  drawEffects(ctx, layout, visual);
  drawCountdown(ctx, layout, palette, engine, visual);
  drawGoBanner(ctx, layout, palette, visual);
}

function currentPulse(engine: BeatEngine, visualTimeMs: number): number {
  const bpm = engine.chart.bpm;
  if (engine.phase === 'playing' || engine.phase === 'paused') {
    return beatPulse(engine.judgeNowMs, bpm);
  }
  if (engine.phase === 'countdown') {
    return beatPulse(engine.countdownLeftMs, bpm);
  }
  return beatPulse(visualTimeMs, bpm);
}

function roundRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
  radius: number,
): void {
  const r = Math.max(0, Math.min(radius, width / 2, height / 2));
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

function hash01(index: number, salt: number): number {
  const value = Math.sin(index * 12.9898 + salt * 78.233) * 43758.5453;
  return value - Math.floor(value);
}

function drawBackground(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  layout: FieldLayout,
  palette: StagePalette,
  visual: VisualState,
  pulse: number,
): void {
  const base = ctx.createLinearGradient(0, 0, width * 0.3, height);
  base.addColorStop(0, palette.bgTop);
  base.addColorStop(0.55, palette.bgMid);
  base.addColorStop(1, palette.bgBottom);
  ctx.fillStyle = base;
  ctx.fillRect(0, 0, width, height);

  drawRadialGlow(
    ctx,
    width * 0.12,
    height * 0.04,
    Math.max(width, height) * 0.62,
    palette.glowA,
    0.16 + pulse * 0.1,
  );
  drawRadialGlow(
    ctx,
    width * 0.92,
    height * 0.98,
    Math.max(width, height) * 0.62,
    palette.glowB,
    0.14 + pulse * 0.08,
  );

  drawDanceFloor(ctx, width, height, palette, visual, pulse);
  drawStars(ctx, width, height, palette, visual);
  drawEqualizer(ctx, height, layout, palette, visual, pulse);
}

function drawRadialGlow(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  radius: number,
  color: string,
  alpha: number,
): void {
  if (radius <= 0) return;
  const glow = ctx.createRadialGradient(cx, cy, 0, cx, cy, radius);
  glow.addColorStop(0, hexToRgba(color, alpha));
  glow.addColorStop(1, hexToRgba(color, 0));
  ctx.fillStyle = glow;
  ctx.fillRect(cx - radius, cy - radius, radius * 2, radius * 2);
}

function drawDanceFloor(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  palette: StagePalette,
  visual: VisualState,
  pulse: number,
): void {
  const horizon = height * 0.58;
  ctx.save();
  ctx.lineWidth = 1;

  // Converging light beams from a vanishing point behind the stage.
  ctx.strokeStyle = hexToRgba(palette.floor, 0.11 + pulse * 0.05);
  for (let index = -7; index <= 7; index += 1) {
    const bottomX = width / 2 + index * width * 0.15;
    ctx.beginPath();
    ctx.moveTo(width / 2, horizon);
    ctx.lineTo(bottomX, height);
    ctx.stroke();
  }

  // Horizontal floor lines spaced with perspective.
  for (let index = 1; index <= 6; index += 1) {
    const t = index / 6;
    const y = horizon + (height - horizon) * t * t;
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(width, y);
    ctx.stroke();
  }

  // Horizon glow.
  const horizonGradient = ctx.createLinearGradient(0, 0, width, 0);
  horizonGradient.addColorStop(0, hexToRgba(palette.glowA, 0));
  horizonGradient.addColorStop(
    0.5,
    hexToRgba(palette.glowA, visual.reducedMotion ? 0.16 : 0.16 + pulse * 0.16),
  );
  horizonGradient.addColorStop(1, hexToRgba(palette.glowB, 0));
  ctx.strokeStyle = horizonGradient;
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(0, horizon);
  ctx.lineTo(width, horizon);
  ctx.stroke();
  ctx.restore();
}

function drawStars(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  palette: StagePalette,
  visual: VisualState,
): void {
  const count = visual.reducedMotion ? 30 : 58;
  for (let index = 0; index < count; index += 1) {
    const x = hash01(index, 1) * width;
    const y = hash01(index, 2) * height * 0.86;
    const size = 0.8 + hash01(index, 3) * 1.7;
    const twinkle = visual.reducedMotion
      ? 0.8
      : 0.5 + 0.5 * Math.sin(visual.timeMs * 0.0022 * (1 + (index % 4)) + index * 1.7);
    ctx.fillStyle = hexToRgba(palette.star, palette.starAlpha * twinkle);
    ctx.beginPath();
    ctx.arc(x, y, size, 0, Math.PI * 2);
    ctx.fill();
  }
}

function drawEqualizer(
  ctx: CanvasRenderingContext2D,
  height: number,
  layout: FieldLayout,
  palette: StagePalette,
  visual: VisualState,
  pulse: number,
): void {
  const sideSpace = layout.x;
  if (sideSpace < 54) return;
  const bars = Math.min(6, Math.floor((sideSpace - 24) / 12));
  const bottom = height - 18;
  const barWidth = 6;

  for (let index = 0; index < bars; index += 1) {
    const laneColor = palette.laneColors[index % LANE_COUNT]!;
    const wave = visual.reducedMotion
      ? 0.5
      : 0.5 + 0.5 * Math.sin(visual.timeMs * 0.003 * (index + 1) + index * 2.1);
    const barHeight = 12 + wave * 22 + pulse * (22 - index * 2.4);
    const alpha = palette.equalizerAlpha * (0.65 + pulse * 0.35);
    const leftX = layout.x - 18 - index * 12 - barWidth;
    const rightX = layout.x + layout.width + 18 + index * 12;

    ctx.fillStyle = hexToRgba(laneColor, alpha);
    roundRectPath(ctx, leftX, bottom - barHeight, barWidth, barHeight, 3);
    ctx.fill();
    roundRectPath(ctx, rightX, bottom - barHeight, barWidth, barHeight, 3);
    ctx.fill();
  }
}

function drawField(
  ctx: CanvasRenderingContext2D,
  layout: FieldLayout,
  palette: StagePalette,
  engine: BeatEngine,
  visual: VisualState,
  pulse: number,
): void {
  const { x, y, width, height, laneWidth, padBottom } = layout;
  const radius = clamp(laneWidth * 0.26, 14, 24);

  // Soft halo behind the field.
  if (!visual.reducedMotion) {
    ctx.save();
    ctx.shadowColor = hexToRgba(palette.glowA, 0.25 + pulse * 0.18);
    ctx.shadowBlur = 28 + pulse * 16;
    roundRectPath(ctx, x, y, width, height, radius);
    ctx.fillStyle = palette.fieldBg;
    ctx.fill();
    ctx.restore();
  }

  ctx.save();
  roundRectPath(ctx, x, y, width, height, radius);
  ctx.fillStyle = palette.fieldBg;
  ctx.fill();
  ctx.clip();

  // Lane columns.
  for (let lane = 0; lane < LANE_COUNT; lane += 1) {
    const laneX = x + lane * laneWidth;
    const color = palette.laneColors[lane]!;
    const pressed = visual.pressedLanes[lane] === true;
    const flash = clamp((visual.hitFlashMs[lane] ?? 0) / HIT_FLASH_MS, 0, 1);
    ctx.fillStyle = hexToRgba(
      color,
      palette.laneBgAlpha + pulse * 0.015 + (pressed ? 0.05 : 0) + flash * 0.08,
    );
    ctx.fillRect(laneX, y, laneWidth, height);
    if (lane > 0) {
      ctx.strokeStyle = hexToRgba(color, palette.laneLineAlpha);
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(laneX, y);
      ctx.lineTo(laneX, y + height);
      ctx.stroke();
    }
  }

  // Inner top/bottom vignette for depth.
  const bottomShade = ctx.createLinearGradient(0, padBottom, 0, y + height);
  bottomShade.addColorStop(0, hexToRgba(palette.noteShade, 0));
  bottomShade.addColorStop(1, hexToRgba(palette.noteShade, 0.22));
  ctx.fillStyle = bottomShade;
  ctx.fillRect(x, padBottom, width, y + height - padBottom);

  drawBeatLines(ctx, layout, palette, engine);
  drawNotes(ctx, layout, palette, engine, visual);

  // Fade notes in smoothly at the top edge.
  const fadeHeight = Math.min(64, height * 0.16);
  const fade = ctx.createLinearGradient(0, y, 0, y + fadeHeight);
  fade.addColorStop(0, palette.fieldBg);
  fade.addColorStop(1, hexToRgba(palette.fieldBg, 0));
  ctx.fillStyle = fade;
  ctx.fillRect(x, y, width, fadeHeight);

  drawJudgeAndPads(ctx, layout, palette, visual, pulse);
  ctx.restore();

  // Field border.
  roundRectPath(ctx, x, y, width, height, radius);
  ctx.strokeStyle = palette.fieldBorder;
  ctx.lineWidth = 1.5;
  ctx.stroke();

  // Subtle inner highlight along the top edge.
  ctx.save();
  roundRectPath(ctx, x + 1, y + 1, width - 2, height - 2, Math.max(0, radius - 1));
  ctx.strokeStyle = hexToRgba(palette.noteTint, visual.theme === 'light' ? 0.6 : 0.06);
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.restore();
}

function drawBeatLines(
  ctx: CanvasRenderingContext2D,
  layout: FieldLayout,
  palette: StagePalette,
  engine: BeatEngine,
): void {
  const { x, width, topY, travelDistance } = layout;
  const judgeNow = engine.judgeNowMs;
  const travelMs = engine.travelMs || BASE_TRAVEL_MS;
  const beatMs = engine.chart.beatMs;
  const firstBeat = Math.max(0, Math.floor(judgeNow / beatMs) - 1);
  const lastBeat = Math.ceil((judgeNow + travelMs) / beatMs) + 1;

  for (let beat = firstBeat; beat <= lastBeat; beat += 1) {
    const hitAt = beat * beatMs;
    const progress = noteFallProgress(hitAt, judgeNow, travelMs);
    if (progress < 0 || progress > 1) continue;
    const y = topY + progress * travelDistance;
    const isMeasure = beat % 4 === 0;
    ctx.strokeStyle = isMeasure ? palette.measure : palette.beat;
    ctx.lineWidth = isMeasure ? 1.5 : 1;
    ctx.beginPath();
    ctx.moveTo(x + 4, y);
    ctx.lineTo(x + width - 4, y);
    ctx.stroke();
  }
}

function drawNotes(
  ctx: CanvasRenderingContext2D,
  layout: FieldLayout,
  palette: StagePalette,
  engine: BeatEngine,
  visual: VisualState,
): void {
  const { x, laneWidth, topY, travelDistance, noteHeight } = layout;
  const judgeNow = engine.judgeNowMs;
  const travelMs = engine.travelMs || BASE_TRAVEL_MS;
  const sideMargin = clamp(laneWidth * 0.1, 5, 12);
  const noteWidth = Math.max(0, laneWidth - sideMargin * 2);
  const radius = noteHeight * 0.42;

  for (const note of engine.notes) {
    if (note.status !== 'pending') continue;
    const progress = noteFallProgress(note.hitAt, judgeNow, travelMs);
    if (progress < -0.05 || progress > 1.12) continue;
    const centerY = topY + progress * travelDistance;
    const noteX = x + note.lane * laneWidth + sideMargin;
    const noteY = centerY - noteHeight / 2;
    const color = palette.laneColors[note.lane]!;
    const nearLine = progress > 0.82;

    ctx.save();
    if (!visual.reducedMotion) {
      ctx.shadowColor = hexToRgba(color, 0.75);
      ctx.shadowBlur = nearLine ? 16 : 10;
    }
    const fill = ctx.createLinearGradient(0, noteY, 0, noteY + noteHeight);
    fill.addColorStop(0, mixHex(color, palette.noteTint, 0.55));
    fill.addColorStop(0.45, color);
    fill.addColorStop(1, mixHex(color, palette.noteShade, 0.3));
    ctx.fillStyle = fill;
    roundRectPath(ctx, noteX, noteY, noteWidth, noteHeight, radius);
    ctx.fill();
    ctx.shadowBlur = 0;

    // Glass highlight and inner beat bar.
    ctx.strokeStyle = hexToRgba(palette.noteTint, visual.theme === 'light' ? 0.75 : 0.5);
    ctx.lineWidth = 1.25;
    roundRectPath(
      ctx,
      noteX + 0.75,
      noteY + 0.75,
      noteWidth - 1.5,
      noteHeight - 1.5,
      Math.max(0, radius - 0.75),
    );
    ctx.stroke();

    const barWidth = noteWidth * 0.42;
    const barHeight = Math.max(2, noteHeight * 0.13);
    ctx.fillStyle = hexToRgba(palette.noteTint, 0.62);
    roundRectPath(
      ctx,
      noteX + (noteWidth - barWidth) / 2,
      noteY + noteHeight * 0.24,
      barWidth,
      barHeight,
      barHeight / 2,
    );
    ctx.fill();
    ctx.restore();
  }
}

function drawJudgeAndPads(
  ctx: CanvasRenderingContext2D,
  layout: FieldLayout,
  palette: StagePalette,
  visual: VisualState,
  pulse: number,
): void {
  const { x, width, laneWidth, judgeY, padTop, padHeight } = layout;
  const lineInset = 4;

  // Judgment line with a soft glow that breathes with the beat.
  ctx.save();
  if (!visual.reducedMotion) {
    ctx.shadowColor = palette.judgeGlow;
    ctx.shadowBlur = 10 + pulse * 12;
  }
  ctx.strokeStyle = palette.judgeLine;
  ctx.lineWidth = 2.25;
  ctx.beginPath();
  ctx.moveTo(x + lineInset, judgeY);
  ctx.lineTo(x + width - lineInset, judgeY);
  ctx.stroke();
  ctx.restore();

  // Bright ticks where each lane crosses the line.
  for (let lane = 0; lane < LANE_COUNT; lane += 1) {
    const centerX = laneCenterX(layout, lane);
    const color = palette.laneColors[lane]!;
    const flash = clamp((visual.hitFlashMs[lane] ?? 0) / HIT_FLASH_MS, 0, 1);
    const pressed = visual.pressedLanes[lane] === true;
    const active = pressed || flash > 0;
    ctx.fillStyle = hexToRgba(color, active ? 1 : 0.85);
    roundRectPath(ctx, centerX - laneWidth * 0.22, judgeY - 2.5, laneWidth * 0.44, 5, 2.5);
    ctx.fill();
  }

  // Glowing foot pads below the line.
  const padMargin = clamp(laneWidth * 0.08, 4, 9);
  const padWidth = Math.max(0, laneWidth - padMargin * 2);
  const padRadius = clamp(padHeight * 0.26, 10, 18);

  for (let lane = 0; lane < LANE_COUNT; lane += 1) {
    const padX = x + lane * laneWidth + padMargin;
    const centerX = laneCenterX(layout, lane);
    const color = palette.laneColors[lane]!;
    const flash = clamp((visual.hitFlashMs[lane] ?? 0) / HIT_FLASH_MS, 0, 1);
    const pressed = visual.pressedLanes[lane] === true;
    const glow = Math.max(flash, pressed ? 0.55 : 0);

    ctx.save();
    if (!visual.reducedMotion && glow > 0) {
      ctx.shadowColor = hexToRgba(color, 0.85);
      ctx.shadowBlur = 12 + glow * 14;
    }
    const padGradient = ctx.createLinearGradient(0, padTop, 0, padTop + padHeight);
    padGradient.addColorStop(0, hexToRgba(color, palette.padBgAlpha + glow * 0.26 + pulse * 0.02));
    padGradient.addColorStop(1, hexToRgba(color, palette.padBgAlpha * 0.55 + glow * 0.18));
    ctx.fillStyle = padGradient;
    roundRectPath(ctx, padX, padTop, padWidth, padHeight, padRadius);
    ctx.fill();
    ctx.shadowBlur = 0;

    ctx.strokeStyle = hexToRgba(color, palette.padBorderAlpha + glow * 0.45);
    ctx.lineWidth = 1.5 + glow * 1.5;
    roundRectPath(
      ctx,
      padX + 0.75,
      padTop + 0.75,
      padWidth - 1.5,
      padHeight - 1.5,
      Math.max(0, padRadius - 0.75),
    );
    ctx.stroke();

    // Key cap letter + arrow hint.
    const keySize = clamp(padHeight * 0.34, 13, 24);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = `900 ${keySize}px ${FONT_STACK}`;
    ctx.fillStyle = palette.laneInk[lane]!;
    ctx.fillText(LANE_KEYS[lane]!, centerX, padTop + padHeight * 0.4);

    ctx.font = `700 ${Math.max(10, keySize * 0.62)}px ${FONT_STACK}`;
    ctx.fillStyle = hexToRgba(palette.muted, 0.95);
    ctx.fillText(LANE_ARROWS[lane]!, centerX, padTop + padHeight * 0.74);

    // Active pad ring at the judgment line.
    if (glow > 0.02) {
      ctx.strokeStyle = hexToRgba(color, glow * 0.85);
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(centerX, judgeY, laneWidth * (0.2 + (1 - glow) * 0.12), 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.restore();
  }
}

function drawEffects(
  ctx: CanvasRenderingContext2D,
  layout: FieldLayout,
  visual: VisualState,
): void {
  const { x, y, width, height } = layout;
  ctx.save();
  roundRectPath(ctx, x, y, width, height, clamp(layout.laneWidth * 0.26, 14, 24));
  ctx.clip();

  for (const particle of visual.particles) {
    const ratio = clamp(particle.life / particle.maxLife, 0, 1);
    ctx.globalAlpha = ratio;
    if (particle.kind === 'ring') {
      const radius = particle.size + (1 - ratio) * particle.size * 2.2;
      ctx.strokeStyle = particle.color;
      ctx.lineWidth = 2.5 * ratio + 0.5;
      ctx.beginPath();
      ctx.arc(particle.x, particle.y, radius, 0, Math.PI * 2);
      ctx.stroke();
    } else if (particle.kind === 'spark') {
      ctx.strokeStyle = particle.color;
      ctx.lineWidth = Math.max(1.5, particle.size * 0.6);
      ctx.beginPath();
      ctx.moveTo(particle.x, particle.y);
      ctx.lineTo(particle.x - particle.vx * 0.035, particle.y - particle.vy * 0.035);
      ctx.stroke();
    } else {
      ctx.fillStyle = particle.color;
      ctx.beginPath();
      ctx.arc(particle.x, particle.y, Math.max(0.6, particle.size * ratio), 0, Math.PI * 2);
      ctx.fill();
    }
  }
  ctx.globalAlpha = 1;

  for (const floater of visual.floaters) {
    const alpha = clamp(floater.life / (floater.maxLife * 0.35), 0, 1);
    if (alpha <= 0) continue;
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.font = `900 ${floater.size}px ${FONT_STACK}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    if (!visual.reducedMotion) {
      ctx.shadowColor = floater.color;
      ctx.shadowBlur = 10;
    }
    ctx.lineWidth = 3;
    ctx.strokeStyle =
      visual.theme === 'light' ? 'rgba(255, 255, 255, 0.85)' : 'rgba(5, 8, 22, 0.75)';
    ctx.strokeText(floater.text, floater.x, floater.y);
    ctx.fillStyle = floater.color;
    ctx.fillText(floater.text, floater.x, floater.y);
    ctx.restore();
  }

  ctx.restore();
}

function drawCountdown(
  ctx: CanvasRenderingContext2D,
  layout: FieldLayout,
  palette: StagePalette,
  engine: BeatEngine,
  visual: VisualState,
): void {
  const step = engine.countdownStep;
  if (step <= 0 || engine.phase === 'finished') return;

  const { x, y, width, height } = layout;
  ctx.save();
  roundRectPath(ctx, x, y, width, height, clamp(layout.laneWidth * 0.26, 14, 24));
  ctx.clip();

  ctx.fillStyle = palette.veil;
  ctx.fillRect(x, y, width, height);

  const centerX = x + width / 2;
  const centerY = y + height * 0.38;
  const radius = clamp(Math.min(width, height) * 0.14, 30, 54);
  const elapsed = COUNTDOWN_STEP_MS - (engine.countdownLeftMs - (step - 1) * COUNTDOWN_STEP_MS);
  const progress = clamp(elapsed / COUNTDOWN_STEP_MS, 0, 1);

  // Ring track + sweep.
  ctx.lineWidth = 5;
  ctx.strokeStyle = hexToRgba(palette.muted, 0.28);
  ctx.beginPath();
  ctx.arc(centerX, centerY, radius, 0, Math.PI * 2);
  ctx.stroke();

  ctx.strokeStyle = palette.judgeGlow;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.arc(centerX, centerY, radius, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * progress);
  ctx.stroke();

  // Number.
  const numberSize = clamp(radius * 1.15, 34, 60);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `900 ${numberSize}px ${FONT_STACK}`;
  ctx.fillStyle = palette.countdown;
  if (!visual.reducedMotion) {
    ctx.shadowColor = palette.judgeGlow;
    ctx.shadowBlur = 16;
  }
  ctx.fillText(String(step), centerX, centerY + 2);
  ctx.shadowBlur = 0;

  ctx.font = `700 ${clamp(width * 0.045, 12, 16)}px ${FONT_STACK}`;
  ctx.fillStyle = palette.text;
  ctx.fillText('准备踏步', centerX, centerY + radius + 26);

  // Compact key legend under the ring.
  ctx.font = `700 ${clamp(width * 0.036, 10, 13)}px ${FONT_STACK}`;
  ctx.fillStyle = palette.muted;
  ctx.fillText('D  F  J  K   /   ←  ↓  ↑  →', centerX, centerY + radius + 50);
  ctx.restore();
}

function drawGoBanner(
  ctx: CanvasRenderingContext2D,
  layout: FieldLayout,
  palette: StagePalette,
  visual: VisualState,
): void {
  if (visual.goBannerMs <= 0) return;
  const ratio = clamp(visual.goBannerMs / GO_BANNER_MS, 0, 1);
  const { x, y, width, height } = layout;
  const centerX = x + width / 2;
  const centerY = y + height * 0.38;
  const size = clamp(Math.min(width, height) * 0.16, 34, 64);

  ctx.save();
  ctx.globalAlpha = clamp(ratio * 1.6, 0, 1);
  ctx.translate(centerX, centerY);
  if (!visual.reducedMotion) {
    const scale = 1 + (1 - ratio) * 0.16;
    ctx.scale(scale, scale);
  }
  ctx.font = `900 ${size}px ${FONT_STACK}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  if (!visual.reducedMotion) {
    ctx.shadowColor = palette.judgeGlow;
    ctx.shadowBlur = 22;
  }
  ctx.fillStyle = palette.countdown;
  ctx.fillText('GO!', 0, 0);
  ctx.restore();
}

/** Colour for a judgment floater, shared by the Game layer. */
export function judgmentColor(judgment: Judgment | 'miss', palette: StagePalette): string {
  if (judgment === 'perfect') return palette.perfect;
  if (judgment === 'good') return palette.good;
  return palette.miss;
}

export function judgmentLabel(judgment: Judgment | 'miss'): string {
  if (judgment === 'perfect') return 'PERFECT';
  if (judgment === 'good') return 'GOOD';
  return 'MISS';
}
