import {
  FIELD_HEIGHT,
  FIELD_WIDTH,
  GROUND_Y,
  OBSTACLE_CAP,
  OBSTACLE_WIDTH,
  difficultySpec,
  kiteAngle,
  type CrashReason,
  type DifficultyId,
  type ObstacleState,
  type RunGrade,
  type RunSummary,
  type WingsEngine,
  type WingsState,
} from './engine';

/**
 * Canvas 2D renderer for Wings (振翅飞行).
 *
 * The rules live in a fixed 880×640 logical field. This module scales that field
 * uniformly and centres it inside whatever canvas it is given, then paints an original
 * morning-valley scene: layered sky, sun, clouds, ridges, pines, a string of lantern
 * lights, scrolling grass ground, sandstone pillars with spinning pinwheels, and a
 * clockwork paper kite with a wind-up key, paper wings and trailing ribbons.
 *
 * Overlays (idle card, ready hint, end card, HUD) are drawn in screen-space pixels inside
 * the field clip so text stays crisp and readable on every viewport. Everything uses
 * Canvas geometry and system fonts — no images, fonts or remote assets. The renderer
 * never touches the DOM; the game layer owns the canvas element.
 */

export const FONT_FAMILY =
  'system-ui, "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif';

const FIELD_RADIUS = 18;
const CLOUD_WRAP = 1120;
const GROUND_PATTERN = 64;

export interface WingsLayout {
  /** Canvas CSS size. */
  cssW: number;
  cssH: number;
  dpr: number;
  /** Field rectangle in CSS pixels. */
  fieldX: number;
  fieldY: number;
  fieldW: number;
  fieldH: number;
  /** Screen pixels per logical field unit (uniform on both axes). */
  scale: number;
  /** Height reserved for the game's own toolbar at the top, in CSS pixels. */
  topInset: number;
  /** Uniform UI scale for HUD typography. */
  ui: number;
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
  shape: 'dot' | 'petal' | 'scrap';
  rot: number;
  vrot: number;
}

export interface Floater {
  x: number;
  y: number;
  text: string;
  life: number;
  maxLife: number;
  color: string;
  size: number;
  vy: number;
}

export interface VisualState {
  timeMs: number;
  /** World scroll in logical units, used for parallax and ground texture. */
  scroll: number;
  particles: readonly Particle[];
  floaters: readonly Floater[];
  /** 0..1 flap animation boost, decays after every flap. */
  wingBoost: number;
  /** 0..1 crash flash. */
  flash: number;
  shakeX: number;
  shakeY: number;
  reducedMotion: boolean;
  best: number;
  newRecord: boolean;
  summary: RunSummary | null;
}

interface CloudSpec {
  x: number;
  y: number;
  scale: number;
  alpha: number;
}

interface PineSpec {
  x: number;
  scale: number;
}

const GRADE_LABEL: Readonly<Record<RunGrade, string>> = {
  gold: '金牌',
  silver: '银牌',
  bronze: '铜牌',
  none: '未获奖牌',
};

const GRADE_COLOR: Readonly<Record<RunGrade, string>> = {
  gold: '#f7cb63',
  silver: '#d7e6ee',
  bronze: '#e8a273',
  none: '#8fb6c2',
};

const REASON_LABEL: Readonly<Record<CrashReason, string>> = {
  obstacle: '撞上了风车石柱',
  ground: '落回了草坡',
  ceiling: '冲出了云顶',
};

const PINWHEEL_PALETTES: ReadonlyArray<readonly [string, string]> = [
  ['#ef6f5b', '#fff0d4'],
  ['#f2b84b', '#fff6e2'],
  ['#46b3a3', '#ffedd2'],
];

const FAR_CLOUDS: readonly CloudSpec[] = buildClouds(17, 9, 74, 250, 0.6, 1.0, 0.4, 0.6);
const MID_CLOUDS: readonly CloudSpec[] = buildClouds(53, 7, 180, 350, 0.9, 1.5, 0.62, 0.82);
const PINES: readonly PineSpec[] = buildPines(71, 16);

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function wrap(value: number, period: number): number {
  return ((value % period) + period) % period;
}

function lcg(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

function buildClouds(
  seed: number,
  count: number,
  yMin: number,
  yMax: number,
  scaleMin: number,
  scaleMax: number,
  alphaMin: number,
  alphaMax: number,
): CloudSpec[] {
  const rand = lcg(seed);
  const specs: CloudSpec[] = [];
  for (let index = 0; index < count; index += 1) {
    const lane = CLOUD_WRAP / count;
    specs.push({
      x: lane * index + rand() * lane * 0.6,
      y: yMin + rand() * (yMax - yMin),
      scale: scaleMin + rand() * (scaleMax - scaleMin),
      alpha: alphaMin + rand() * (alphaMax - alphaMin),
    });
  }
  return specs;
}

function buildPines(seed: number, count: number): PineSpec[] {
  const rand = lcg(seed);
  const pines: PineSpec[] = [];
  for (let index = 0; index < count; index += 1) {
    pines.push({
      x: (index / count) * FIELD_WIDTH + rand() * 28,
      scale: 0.7 + rand() * 0.7,
    });
  }
  return pines;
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

function roundRectCorners(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  tl: number,
  tr: number,
  br: number,
  bl: number,
): void {
  ctx.beginPath();
  ctx.moveTo(x + tl, y);
  ctx.lineTo(x + w - tr, y);
  if (tr > 0) ctx.arcTo(x + w, y, x + w, y + tr, tr);
  ctx.lineTo(x + w, y + h - br);
  if (br > 0) ctx.arcTo(x + w, y + h, x + w - br, y + h, br);
  ctx.lineTo(x + bl, y + h);
  if (bl > 0) ctx.arcTo(x, y + h, x, y + h - bl, bl);
  ctx.lineTo(x, y + tl);
  if (tl > 0) ctx.arcTo(x, y, x + tl, y, tl);
  ctx.closePath();
}

function fieldRadius(layout: WingsLayout): number {
  return clamp(FIELD_RADIUS * layout.scale, 9, 22);
}

/** Fits the fixed 880×640 field into the canvas below the toolbar and centres it. */
export function computeLayout(
  cssWidth: number,
  cssHeight: number,
  dpr: number,
  topInset: number,
): WingsLayout {
  const cssW = Math.max(1, cssWidth);
  const cssH = Math.max(1, cssHeight);
  const top = clamp(topInset, 0, Math.max(0, cssH - 1));
  const availH = Math.max(1, cssH - top);
  const scale = Math.max(0.05, Math.min(cssW / FIELD_WIDTH, availH / FIELD_HEIGHT));
  const fieldW = FIELD_WIDTH * scale;
  const fieldH = FIELD_HEIGHT * scale;
  return {
    cssW,
    cssH,
    dpr: Math.max(0.5, dpr),
    fieldX: (cssW - fieldW) / 2,
    fieldY: top + (availH - fieldH) / 2,
    fieldW,
    fieldH,
    scale,
    topInset: top,
    ui: clamp(Math.min(fieldW / 520, fieldH / 400), 0.7, 1.3),
  };
}

export function formatDuration(seconds: number): string {
  const safe = Number.isFinite(seconds) ? Math.max(0, seconds) : 0;
  const total = Math.floor(safe);
  const minutes = Math.floor(total / 60);
  const rest = total % 60;
  return `${String(minutes).padStart(2, '0')}:${String(rest).padStart(2, '0')}`;
}

export function gradeLabel(grade: RunGrade): string {
  return GRADE_LABEL[grade] ?? GRADE_LABEL.none;
}

export function reasonLabel(reason: CrashReason | null): string {
  return reason ? (REASON_LABEL[reason] ?? '飞行结束') : '飞行结束';
}

export function difficultyLabel(difficulty: DifficultyId): string {
  return difficultySpec(difficulty).label;
}

/** Exported for tests and for the game layer's accessibility text. */
export function describeRun(summary: RunSummary | null): string {
  if (!summary) return '尚未开始';
  return `得分 ${summary.score}，${gradeLabel(summary.grade)}，振翅 ${summary.flaps} 次，${difficultyLabel(summary.difficulty)}难度`;
}

/** The main entry point: paints one frame of the whole scene. */
export function drawScene(
  ctx: CanvasRenderingContext2D,
  layout: WingsLayout,
  engine: WingsEngine,
  visual: VisualState,
): void {
  const state = engine.state;
  ctx.setTransform(layout.dpr, 0, 0, layout.dpr, 0, 0);
  ctx.clearRect(0, 0, layout.cssW, layout.cssH);

  drawOuterBackdrop(ctx, layout, visual);
  drawFieldShadow(ctx, layout);

  const radius = fieldRadius(layout);
  ctx.save();
  roundRectPath(ctx, layout.fieldX, layout.fieldY, layout.fieldW, layout.fieldH, radius);
  ctx.clip();

  const shake = visual.reducedMotion ? 0 : 1;
  ctx.save();
  ctx.translate(layout.fieldX + visual.shakeX * shake, layout.fieldY + visual.shakeY * shake);
  ctx.scale(layout.scale, layout.scale);
  drawFieldScene(ctx, state, visual);
  ctx.restore();

  drawHud(ctx, layout, state, visual);
  if (state.status === 'idle') drawIdleCard(ctx, layout, state, visual);
  else if (state.status === 'ready') drawReadyHint(ctx, layout, visual);
  else if (state.status === 'over') drawOverCard(ctx, layout, visual);
  ctx.restore();

  drawFieldBorder(ctx, layout, radius);
}

function drawFieldScene(
  ctx: CanvasRenderingContext2D,
  state: WingsState,
  visual: VisualState,
): void {
  const backdropScroll = visual.reducedMotion ? 0 : visual.scroll;
  drawSky(ctx);
  drawSun(ctx, visual);
  drawCloudLayer(ctx, FAR_CLOUDS, backdropScroll, 0.07, '#fff6e4');
  drawRidge(ctx, backdropScroll * 0.06, 466, 120, 0.4, '#8dc0bb', 0.72, true);
  drawCloudLayer(ctx, MID_CLOUDS, backdropScroll, 0.15, '#fffaf0');
  drawRidge(ctx, backdropScroll * 0.16, 512, 88, 2.1, '#5da29a', 0.9, true);
  drawRidge(ctx, backdropScroll * 0.34, 556, 44, 1.15, '#357a70', 1, false);
  drawPines(ctx, backdropScroll * 0.34);
  drawLanternString(ctx, backdropScroll, visual);
  drawGround(ctx, visual.scroll, visual);
  drawObstacles(ctx, state.obstacles, visual);
  drawKite(ctx, state, visual);
  drawParticles(ctx, visual);
  drawFloaters(ctx, visual);

  if (visual.flash > 0) {
    ctx.fillStyle = `rgba(255, 240, 210, ${0.34 * visual.flash})`;
    ctx.fillRect(0, 0, FIELD_WIDTH, FIELD_HEIGHT);
  }

  const vignette = ctx.createRadialGradient(
    FIELD_WIDTH / 2,
    FIELD_HEIGHT * 0.46,
    FIELD_WIDTH * 0.44,
    FIELD_WIDTH / 2,
    FIELD_HEIGHT * 0.5,
    FIELD_HEIGHT * 0.84,
  );
  vignette.addColorStop(0, 'rgba(8, 40, 48, 0)');
  vignette.addColorStop(1, 'rgba(8, 40, 48, 0.34)');
  ctx.fillStyle = vignette;
  ctx.fillRect(0, 0, FIELD_WIDTH, FIELD_HEIGHT);
}

/* ------------------------------------------------------------------ */
/* Backdrop and frame                                                  */
/* ------------------------------------------------------------------ */

function drawOuterBackdrop(
  ctx: CanvasRenderingContext2D,
  layout: WingsLayout,
  visual: VisualState,
): void {
  const gradient = ctx.createLinearGradient(0, 0, 0, layout.cssH);
  gradient.addColorStop(0, '#0a2d3a');
  gradient.addColorStop(0.52, '#0f404c');
  gradient.addColorStop(1, '#092531');
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, layout.cssW, layout.cssH);

  const drift = visual.reducedMotion ? 0 : visual.timeMs * 0.0002;
  const blobs = [
    {
      x: layout.cssW * 0.1,
      y: layout.cssH * 0.16,
      r: Math.max(120, layout.cssW * 0.24),
      color: 'rgba(255, 198, 124, 0.16)',
    },
    {
      x: layout.cssW * 0.92,
      y: layout.cssH * 0.84,
      r: Math.max(140, layout.cssW * 0.28),
      color: 'rgba(79, 183, 168, 0.18)',
    },
  ];
  for (let index = 0; index < blobs.length; index += 1) {
    const blob = blobs[index]!;
    const bx = blob.x + Math.sin(drift + index * 1.9) * 18;
    const glow = ctx.createRadialGradient(bx, blob.y, 0, bx, blob.y, blob.r);
    glow.addColorStop(0, blob.color);
    glow.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = glow;
    ctx.fillRect(bx - blob.r, blob.y - blob.r, blob.r * 2, blob.r * 2);
  }

  const rand = lcg(11);
  ctx.save();
  ctx.fillStyle = '#d8f1ea';
  for (let index = 0; index < 30; index += 1) {
    const x = rand() * layout.cssW;
    const y = rand() * layout.cssH;
    const size = 0.8 + rand() * 1.6;
    const alpha = 0.12 + rand() * 0.22;
    const insideField =
      x > layout.fieldX - 10 &&
      x < layout.fieldX + layout.fieldW + 10 &&
      y > layout.fieldY - 10 &&
      y < layout.fieldY + layout.fieldH + 10;
    if (insideField) continue;
    ctx.globalAlpha = alpha;
    ctx.beginPath();
    ctx.arc(x, y, size, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();

  if (layout.fieldX > 110 && layout.fieldW > 420) {
    ctx.save();
    ctx.fillStyle = 'rgba(190, 228, 224, 0.26)';
    ctx.font = `700 11px ${FONT_FAMILY}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.translate(layout.fieldX * 0.5, layout.cssH * 0.5);
    ctx.rotate(-Math.PI / 2);
    ctx.letterSpacing = '6px';
    ctx.fillText('WINGS · CLOCKWORK KITE', 0, 0);
    ctx.restore();
    ctx.save();
    ctx.fillStyle = 'rgba(190, 228, 224, 0.22)';
    ctx.font = `700 12px ${FONT_FAMILY}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.translate(layout.cssW - layout.fieldX * 0.5, layout.cssH * 0.5);
    ctx.rotate(Math.PI / 2);
    ctx.letterSpacing = '8px';
    ctx.fillText('振翅飞行', 0, 0);
    ctx.restore();
  }
}

function drawFieldShadow(ctx: CanvasRenderingContext2D, layout: WingsLayout): void {
  ctx.save();
  ctx.shadowColor = 'rgba(0, 0, 0, 0.5)';
  ctx.shadowBlur = Math.max(14, layout.fieldW * 0.045);
  ctx.shadowOffsetY = 10;
  roundRectPath(
    ctx,
    layout.fieldX,
    layout.fieldY,
    layout.fieldW,
    layout.fieldH,
    fieldRadius(layout),
  );
  ctx.fillStyle = '#0d3b48';
  ctx.fill();
  ctx.restore();
}

function drawFieldBorder(ctx: CanvasRenderingContext2D, layout: WingsLayout, radius: number): void {
  ctx.save();
  roundRectPath(
    ctx,
    layout.fieldX + 0.75,
    layout.fieldY + 0.75,
    layout.fieldW - 1.5,
    layout.fieldH - 1.5,
    radius,
  );
  ctx.strokeStyle = 'rgba(255, 240, 214, 0.26)';
  ctx.lineWidth = 1.5;
  ctx.stroke();
  ctx.restore();
}

/* ------------------------------------------------------------------ */
/* Sky layers                                                          */
/* ------------------------------------------------------------------ */

function drawSky(ctx: CanvasRenderingContext2D): void {
  const gradient = ctx.createLinearGradient(0, 0, 0, FIELD_HEIGHT);
  gradient.addColorStop(0, '#257a9c');
  gradient.addColorStop(0.3, '#57aebb');
  gradient.addColorStop(0.56, '#a5d7cb');
  gradient.addColorStop(0.78, '#ffe0b0');
  gradient.addColorStop(1, '#ffcf9a');
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, FIELD_WIDTH, FIELD_HEIGHT);
}

function drawSun(ctx: CanvasRenderingContext2D, visual: VisualState): void {
  const cx = 704;
  const cy = 122;
  const glow = ctx.createRadialGradient(cx, cy, 8, cx, cy, 224);
  glow.addColorStop(0, 'rgba(255, 244, 204, 0.85)');
  glow.addColorStop(0.3, 'rgba(255, 226, 160, 0.38)');
  glow.addColorStop(1, 'rgba(255, 220, 160, 0)');
  ctx.fillStyle = glow;
  ctx.fillRect(cx - 232, cy - 232, 464, 464);

  if (!visual.reducedMotion) {
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(visual.timeMs * 0.00005);
    ctx.strokeStyle = 'rgba(255, 246, 214, 0.22)';
    ctx.lineWidth = 2;
    ctx.setLineDash([14, 22]);
    ctx.beginPath();
    ctx.arc(0, 0, 84, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.restore();
  }

  const disc = ctx.createRadialGradient(cx - 14, cy - 14, 4, cx, cy, 54);
  disc.addColorStop(0, '#fffbe8');
  disc.addColorStop(0.65, '#ffe6a8');
  disc.addColorStop(1, '#ffc97e');
  ctx.fillStyle = disc;
  ctx.beginPath();
  ctx.arc(cx, cy, 50, 0, Math.PI * 2);
  ctx.fill();
}

function drawCloud(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  scale: number,
  color: string,
  alpha: number,
): void {
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.ellipse(x, y, 46 * scale, 16 * scale, 0, 0, Math.PI * 2);
  ctx.ellipse(x - 24 * scale, y - 6 * scale, 24 * scale, 16 * scale, 0, 0, Math.PI * 2);
  ctx.ellipse(x + 4 * scale, y - 14 * scale, 28 * scale, 22 * scale, 0, 0, Math.PI * 2);
  ctx.ellipse(x + 34 * scale, y - 4 * scale, 22 * scale, 14 * scale, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function drawCloudLayer(
  ctx: CanvasRenderingContext2D,
  specs: readonly CloudSpec[],
  scroll: number,
  factor: number,
  color: string,
): void {
  for (const cloud of specs) {
    const sx = wrap(cloud.x - scroll * factor, CLOUD_WRAP) - 120;
    if (sx < -150 || sx > FIELD_WIDTH + 150) continue;
    drawCloud(ctx, sx, cloud.y, cloud.scale, color, cloud.alpha);
  }
}

function ridgeHeight(worldX: number, baseY: number, amp: number, phase: number): number {
  const t = (wrap(worldX, FIELD_WIDTH) / FIELD_WIDTH) * Math.PI * 2;
  return baseY - amp * (0.52 + 0.3 * Math.sin(t + phase) + 0.18 * Math.sin(2 * t + phase * 1.7));
}

function drawRidge(
  ctx: CanvasRenderingContext2D,
  offset: number,
  baseY: number,
  amp: number,
  phase: number,
  color: string,
  alpha: number,
  highlight: boolean,
): void {
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(-6, FIELD_HEIGHT);
  for (let x = -6; x <= FIELD_WIDTH + 6; x += 11) {
    ctx.lineTo(x, ridgeHeight(x + offset, baseY, amp, phase));
  }
  ctx.lineTo(FIELD_WIDTH + 6, FIELD_HEIGHT);
  ctx.closePath();
  ctx.fill();
  if (highlight) {
    ctx.globalAlpha = alpha * 0.35;
    ctx.strokeStyle = 'rgba(255, 244, 214, 0.9)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    for (let x = -6; x <= FIELD_WIDTH + 6; x += 11) {
      const y = ridgeHeight(x + offset, baseY, amp, phase);
      if (x === -6) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();
  }
  ctx.restore();
}

function drawPines(ctx: CanvasRenderingContext2D, offset: number): void {
  ctx.save();
  for (const pine of PINES) {
    const sx = wrap(pine.x - offset, FIELD_WIDTH) - 20;
    if (sx < -40 || sx > FIELD_WIDTH + 40) continue;
    const baseY = ridgeHeight(pine.x, 556, 44, 1.15) + 8;
    const h = 34 * pine.scale;
    const w = 13 * pine.scale;
    ctx.fillStyle = '#2a655d';
    ctx.beginPath();
    ctx.moveTo(sx, baseY - h);
    ctx.lineTo(sx + w, baseY);
    ctx.lineTo(sx - w, baseY);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = '#234f4b';
    ctx.beginPath();
    ctx.moveTo(sx, baseY - h * 0.72);
    ctx.lineTo(sx + w * 1.2, baseY + 3);
    ctx.lineTo(sx - w * 1.2, baseY + 3);
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();
}

function drawLanternString(
  ctx: CanvasRenderingContext2D,
  scroll: number,
  visual: VisualState,
): void {
  const offset = scroll * 0.5;
  const period = 110;
  const yAt = (worldX: number): number => {
    const w = wrap(worldX, period) / period;
    return 508 + 12 * (0.5 - 0.5 * Math.cos(w * Math.PI * 2));
  };
  ctx.save();
  ctx.strokeStyle = 'rgba(52, 80, 70, 0.55)';
  ctx.lineWidth = 1.8;
  ctx.beginPath();
  for (let x = -10; x <= FIELD_WIDTH + 10; x += 10) {
    const y = yAt(x + offset);
    if (x === -10) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.stroke();

  const spacing = 55;
  const firstIndex = Math.floor((offset - 30) / spacing);
  for (let k = firstIndex; k * spacing - offset < FIELD_WIDTH + 30; k += 1) {
    const sx = k * spacing - offset;
    const sy = yAt(k * spacing) + 5.5;
    const twinkle = visual.reducedMotion
      ? 0.8
      : 0.62 + 0.3 * Math.sin(visual.timeMs / 460 + k * 1.37);
    const paletteIndex = ((k % 3) + 3) % 3;
    const warm = paletteIndex === 0 ? '#ffcf7d' : paletteIndex === 1 ? '#ffb27d' : '#fff0c2';
    ctx.globalAlpha = 0.2 * twinkle;
    ctx.fillStyle = warm;
    ctx.beginPath();
    ctx.arc(sx, sy, 8.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.globalAlpha = 0.95;
    ctx.beginPath();
    ctx.arc(sx, sy, 3.3, 0, Math.PI * 2);
    ctx.fill();
    ctx.globalAlpha = 1;
    ctx.fillStyle = 'rgba(255, 255, 255, 0.75)';
    ctx.beginPath();
    ctx.arc(sx - 1, sy - 1, 1, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

function drawGround(ctx: CanvasRenderingContext2D, scroll: number, visual: VisualState): void {
  const soil = ctx.createLinearGradient(0, GROUND_Y, 0, FIELD_HEIGHT);
  soil.addColorStop(0, '#8d6a4a');
  soil.addColorStop(0.55, '#735540');
  soil.addColorStop(1, '#523b2d');
  ctx.fillStyle = soil;
  ctx.fillRect(0, GROUND_Y + 12, FIELD_WIDTH, FIELD_HEIGHT - GROUND_Y - 12);

  const base = Math.floor(scroll / GROUND_PATTERN);
  const off = scroll - base * GROUND_PATTERN;
  const tiles = Math.ceil(FIELD_WIDTH / GROUND_PATTERN) + 2;

  // Scrolling soil details.
  ctx.save();
  for (let k = -1; k <= tiles; k += 1) {
    const worldIndex = k + base;
    const style = ((worldIndex % 5) + 5) % 5;
    const x = k * GROUND_PATTERN - off;
    ctx.fillStyle = 'rgba(255, 232, 202, 0.16)';
    ctx.beginPath();
    ctx.ellipse(x + 18 + style * 3, GROUND_Y + 36 + (style % 3) * 8, 6.5, 3.6, 0.2, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = 'rgba(40, 24, 16, 0.2)';
    ctx.beginPath();
    ctx.ellipse(x + 48, GROUND_Y + 46 + ((style + 1) % 3) * 5, 5, 2.8, -0.15, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = 'rgba(50, 32, 22, 0.25)';
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(x + 8, GROUND_Y + 28 + (style % 2) * 4);
    ctx.lineTo(x + 52, GROUND_Y + 31 + (style % 2) * 4);
    ctx.stroke();
  }
  ctx.restore();

  // Grass lip.
  const grass = ctx.createLinearGradient(0, GROUND_Y, 0, GROUND_Y + 16);
  grass.addColorStop(0, '#7cc47a');
  grass.addColorStop(0.45, '#5da868');
  grass.addColorStop(1, '#3f8457');
  ctx.fillStyle = grass;
  ctx.fillRect(0, GROUND_Y, FIELD_WIDTH, 16);
  ctx.fillStyle = 'rgba(30, 70, 48, 0.55)';
  ctx.fillRect(0, GROUND_Y + 15, FIELD_WIDTH, 2.5);

  // Grass tufts and tiny flowers.
  ctx.save();
  for (let k = -1; k <= tiles; k += 1) {
    const worldIndex = k + base;
    const style = ((worldIndex % 7) + 7) % 7;
    const x = k * GROUND_PATTERN - off;
    const sway = visual.reducedMotion ? 0 : Math.sin(visual.timeMs / 700 + worldIndex * 0.9) * 2;
    ctx.strokeStyle = style % 2 === 0 ? '#8bd086' : '#6cb877';
    ctx.lineWidth = 2.2;
    ctx.lineCap = 'round';
    const bx = x + 14 + style * 4;
    ctx.beginPath();
    ctx.moveTo(bx, GROUND_Y + 5);
    ctx.quadraticCurveTo(bx - 2 + sway, GROUND_Y - 1, bx - 5 + sway, GROUND_Y - 4);
    ctx.moveTo(bx + 3, GROUND_Y + 5);
    ctx.quadraticCurveTo(bx + 4 + sway, GROUND_Y - 2, bx + 6 + sway, GROUND_Y - 5);
    ctx.stroke();
    ctx.lineCap = 'butt';
    if (style % 3 === 1) {
      ctx.fillStyle = style % 2 === 0 ? '#fff2d0' : '#ff8d7c';
      ctx.beginPath();
      ctx.arc(bx + 24, GROUND_Y + 4, 3, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#ffd76a';
      ctx.beginPath();
      ctx.arc(bx + 24, GROUND_Y + 4, 1.3, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  ctx.restore();
}

/* ------------------------------------------------------------------ */
/* Obstacles                                                           */
/* ------------------------------------------------------------------ */

function drawStoneBody(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  seed: number,
): void {
  if (h <= 0) return;
  const gradient = ctx.createLinearGradient(x, 0, x + w, 0);
  gradient.addColorStop(0, '#a87754');
  gradient.addColorStop(0.16, '#cb986d');
  gradient.addColorStop(0.5, '#e6bb90');
  gradient.addColorStop(0.82, '#c58f65');
  gradient.addColorStop(1, '#976746');
  ctx.fillStyle = gradient;
  ctx.fillRect(x, y, w, h);

  ctx.fillStyle = 'rgba(255, 240, 214, 0.2)';
  ctx.fillRect(x + 5, y, 3, h);
  ctx.fillStyle = 'rgba(72, 44, 30, 0.2)';
  ctx.fillRect(x + w - 8, y, 5, h);

  const rand = lcg(seed * 977 + 13);
  const bandCount = Math.max(2, Math.min(5, Math.floor(h / 42)));
  for (let index = 0; index < bandCount; index += 1) {
    const by = y + 12 + rand() * Math.max(1, h - 24);
    const bh = 3 + rand() * 5;
    const inset = 6 + rand() * 10;
    const width = w - inset - 6 - rand() * 8;
    ctx.fillStyle = index % 2 === 0 ? 'rgba(255, 240, 214, 0.18)' : 'rgba(96, 60, 40, 0.16)';
    roundRectPath(ctx, x + inset, by, Math.max(4, width), bh, bh / 2);
    ctx.fill();
  }

  ctx.strokeStyle = 'rgba(92, 58, 38, 0.24)';
  ctx.lineWidth = 1.3;
  ctx.beginPath();
  const cx = x + 18 + rand() * (w - 36);
  const cy = y + 10 + rand() * Math.max(1, h - 30);
  ctx.moveTo(cx, cy);
  ctx.lineTo(cx + 5, cy + 7);
  ctx.lineTo(cx + 1, cy + 14);
  ctx.stroke();
}

function drawCap(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  side: 'top' | 'bottom',
  variant: number,
  seed: number,
): void {
  const r = 8;
  const tl = side === 'top' ? r : 2;
  const tr = side === 'top' ? r : 2;
  const br = side === 'bottom' ? r : 2;
  const bl = side === 'bottom' ? r : 2;
  roundRectCorners(ctx, x, y, w, h, tl, tr, br, bl);
  const gradient = ctx.createLinearGradient(x, 0, x + w, 0);
  gradient.addColorStop(0, '#d9ad84');
  gradient.addColorStop(0.3, '#f6d6ae');
  gradient.addColorStop(0.62, '#ecc49a');
  gradient.addColorStop(1, '#c08f66');
  ctx.fillStyle = gradient;
  ctx.fill();
  ctx.strokeStyle = 'rgba(96, 58, 38, 0.4)';
  ctx.lineWidth = 1.6;
  ctx.stroke();

  ctx.save();
  roundRectCorners(ctx, x, y, w, h, tl, tr, br, bl);
  ctx.clip();
  const mossTop = side === 'top' ? y : y + h - 6;
  ctx.fillStyle = '#64b56e';
  ctx.fillRect(x, mossTop, w, 6);
  const rand = lcg(seed * 53 + 29);
  ctx.fillStyle = '#79c67e';
  for (let index = 0; index < 6; index += 1) {
    const mx = x + 8 + (index / 5) * (w - 16) + (rand() - 0.5) * 6;
    const my = side === 'top' ? y + 2 + rand() * 3 : y + h - 2 - rand() * 3;
    ctx.beginPath();
    ctx.arc(mx, my, 3.2 + rand() * 2.2, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();

  if (side === 'top') {
    const flowers = ['#fff3d8', '#ffd76a', '#ff9d8a'];
    ctx.fillStyle = flowers[variant % flowers.length]!;
    const fx1 = x + 16 + variant * 8;
    const fx2 = x + w - 20 - variant * 6;
    for (const fx of [fx1, fx2]) {
      ctx.beginPath();
      ctx.arc(fx, y + 7.5, 2.4, 0, Math.PI * 2);
      ctx.fill();
    }
  }
}

function drawPinwheel(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  radius: number,
  angle: number,
  variant: number,
): void {
  const palette = PINWHEEL_PALETTES[variant % PINWHEEL_PALETTES.length]!;
  ctx.save();
  ctx.translate(cx, cy);
  ctx.fillStyle = 'rgba(70, 42, 28, 0.25)';
  ctx.beginPath();
  ctx.arc(2, 3, radius * 0.28, 0, Math.PI * 2);
  ctx.fill();
  ctx.rotate(angle);
  for (let index = 0; index < 4; index += 1) {
    ctx.save();
    ctx.rotate((index * Math.PI) / 2);
    ctx.fillStyle = index % 2 === 0 ? palette[0] : palette[1];
    ctx.strokeStyle = 'rgba(92, 52, 34, 0.32)';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.quadraticCurveTo(radius * 0.3, -radius * 0.82, radius, -radius * 0.42);
    ctx.quadraticCurveTo(radius * 0.92, radius * 0.12, 0, 0);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }
  ctx.fillStyle = '#f8d47a';
  ctx.strokeStyle = '#9b7426';
  ctx.lineWidth = 1.6;
  ctx.beginPath();
  ctx.arc(0, 0, radius * 0.22, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = '#c99a3f';
  ctx.beginPath();
  ctx.arc(0, 0, radius * 0.08, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function drawObstacle(
  ctx: CanvasRenderingContext2D,
  obstacle: ObstacleState,
  visual: VisualState,
): void {
  const { x, gapTop, gapHeight, id, variant } = obstacle;
  const w = OBSTACLE_WIDTH;
  const gapBottom = gapTop + gapHeight;

  const upperBodyH = Math.max(0, gapTop - OBSTACLE_CAP);
  if (upperBodyH > 0) drawStoneBody(ctx, x, 0, w, upperBodyH, id * 3 + 1);
  const lowerY = gapBottom + OBSTACLE_CAP;
  const lowerBodyH = Math.max(0, GROUND_Y - lowerY);
  if (lowerBodyH > 0) drawStoneBody(ctx, x, lowerY, w, lowerBodyH, id * 5 + 2);

  drawCap(ctx, x, gapTop - OBSTACLE_CAP, w, OBSTACLE_CAP, 'bottom', variant, id);
  drawCap(ctx, x, gapBottom, w, OBSTACLE_CAP, 'top', variant, id + 11);

  const pinwheelY = gapTop - OBSTACLE_CAP - 32;
  const spin = visual.reducedMotion ? 0.4 + variant * 0.6 : visual.timeMs * 0.0024 + variant * 0.7;
  drawPinwheel(ctx, x + w / 2, pinwheelY, 21, spin, variant);

  // Short hanging vines from the upper cap, kept inside the pillar's collision edge.
  ctx.save();
  ctx.strokeStyle = '#4f9c62';
  ctx.lineWidth = 3;
  ctx.lineCap = 'round';
  const rand = lcg(id * 131 + 17);
  for (let index = 0; index < 2; index += 1) {
    const vx = x + 16 + rand() * (w - 32);
    const len = 8 + rand() * 4;
    ctx.beginPath();
    ctx.moveTo(vx, gapTop - len);
    ctx.quadraticCurveTo(vx + 3, gapTop - len * 0.4, vx, gapTop - 1);
    ctx.stroke();
    ctx.fillStyle = '#6cba72';
    ctx.beginPath();
    ctx.ellipse(vx + 3, gapTop - 5, 3.6, 2.2, -0.7, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

function drawObstacles(
  ctx: CanvasRenderingContext2D,
  obstacles: readonly ObstacleState[],
  visual: VisualState,
): void {
  for (const obstacle of obstacles) {
    if (obstacle.x > FIELD_WIDTH + 24 || obstacle.x + OBSTACLE_WIDTH < -24) continue;
    drawObstacle(ctx, obstacle, visual);
  }
}

/* ------------------------------------------------------------------ */
/* Clockwork paper kite                                                */
/* ------------------------------------------------------------------ */

function drawRibbons(ctx: CanvasRenderingContext2D, visual: VisualState): void {
  const t = visual.reducedMotion ? 0 : visual.timeMs / 130;
  ctx.save();
  ctx.lineCap = 'round';
  for (let index = 0; index < 2; index += 1) {
    ctx.strokeStyle = index === 0 ? '#f47a5f' : '#ffe3bd';
    ctx.lineWidth = index === 0 ? 4 : 3;
    ctx.beginPath();
    const baseX = -26;
    const baseY = index === 0 ? 3 : 8;
    ctx.moveTo(baseX, baseY);
    for (let k = 1; k <= 4; k += 1) {
      const px = baseX - k * 9;
      const py =
        baseY + Math.sin(t + k * 1.1 + index * 1.6) * 5 * (k / 4) + k * (index === 0 ? 1.4 : 2.4);
      ctx.lineTo(px, py);
    }
    ctx.stroke();
  }
  ctx.restore();
}

function drawWing(
  ctx: CanvasRenderingContext2D,
  px: number,
  py: number,
  angle: number,
  scale: number,
  baseColor: string,
  tipColor: string,
  far: boolean,
): void {
  ctx.save();
  ctx.translate(px, py);
  ctx.rotate(angle);
  ctx.scale(scale, scale);
  ctx.beginPath();
  ctx.moveTo(4, 2);
  ctx.quadraticCurveTo(-10, -24, -38, -27);
  ctx.quadraticCurveTo(-39, -12, -29, -5);
  ctx.quadraticCurveTo(-14, 1, 4, 2);
  ctx.closePath();
  const gradient = ctx.createLinearGradient(0, 0, -38, -27);
  gradient.addColorStop(0, baseColor);
  gradient.addColorStop(0.62, baseColor);
  gradient.addColorStop(1, tipColor);
  ctx.fillStyle = gradient;
  ctx.fill();
  ctx.strokeStyle = 'rgba(130, 58, 42, 0.45)';
  ctx.lineWidth = 1.6;
  ctx.stroke();
  if (!far) {
    ctx.strokeStyle = 'rgba(170, 74, 56, 0.35)';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(-4, -4);
    ctx.quadraticCurveTo(-16, -14, -30, -20);
    ctx.moveTo(-6, -1);
    ctx.quadraticCurveTo(-16, -8, -26, -12);
    ctx.stroke();
  }
  ctx.restore();
}

function drawKey(ctx: CanvasRenderingContext2D, px: number, py: number, angle: number): void {
  ctx.save();
  ctx.translate(px, py);
  ctx.rotate(angle);
  ctx.lineCap = 'round';
  ctx.strokeStyle = '#a97c2c';
  ctx.lineWidth = 5.4;
  ctx.beginPath();
  ctx.arc(-6, -14, 5.6, 0, Math.PI * 2);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(6, -14, 5.6, 0, Math.PI * 2);
  ctx.stroke();
  ctx.strokeStyle = '#f6cf68';
  ctx.lineWidth = 2.8;
  ctx.beginPath();
  ctx.arc(-6, -14, 5.6, 0, Math.PI * 2);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(6, -14, 5.6, 0, Math.PI * 2);
  ctx.stroke();
  ctx.strokeStyle = '#a97c2c';
  ctx.lineWidth = 4.4;
  ctx.beginPath();
  ctx.moveTo(0, 6);
  ctx.lineTo(0, -9);
  ctx.stroke();
  ctx.strokeStyle = '#f6cf68';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(0, 5);
  ctx.lineTo(0, -9);
  ctx.stroke();
  ctx.fillStyle = '#f8d67a';
  ctx.strokeStyle = '#a97c2c';
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  ctx.arc(0, -8, 3, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
  ctx.restore();
}

function drawKiteBody(ctx: CanvasRenderingContext2D, over: boolean): void {
  const body = ctx.createLinearGradient(-26, -20, 28, 20);
  body.addColorStop(0, '#ff8a68');
  body.addColorStop(0.55, '#ef6a55');
  body.addColorStop(1, '#cf4a47');
  ctx.fillStyle = body;
  ctx.strokeStyle = 'rgba(120, 42, 36, 0.55)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(-28, 2);
  ctx.quadraticCurveTo(-14, -16, -2, -20);
  ctx.quadraticCurveTo(14, -16, 28, 0);
  ctx.quadraticCurveTo(16, 14, 0, 19);
  ctx.quadraticCurveTo(-16, 14, -28, 2);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  // Paper belly.
  ctx.fillStyle = '#ffe8c8';
  ctx.beginPath();
  ctx.ellipse(2, 7, 15, 8, -0.08, 0, Math.PI * 2);
  ctx.fill();

  // Fold line.
  ctx.strokeStyle = 'rgba(150, 58, 44, 0.35)';
  ctx.lineWidth = 1.4;
  ctx.beginPath();
  ctx.moveTo(-24, 2);
  ctx.quadraticCurveTo(0, -2, 25, 0);
  ctx.stroke();

  // Crest feathers.
  ctx.fillStyle = '#ffd98a';
  ctx.beginPath();
  ctx.moveTo(-8, -18);
  ctx.lineTo(-12, -30);
  ctx.lineTo(-2, -21);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = '#f47a5f';
  ctx.beginPath();
  ctx.moveTo(-3, -19);
  ctx.lineTo(0, -31);
  ctx.lineTo(6, -17);
  ctx.closePath();
  ctx.fill();

  // Beak.
  ctx.fillStyle = '#f7a53b';
  ctx.strokeStyle = 'rgba(120, 60, 20, 0.5)';
  ctx.lineWidth = 1.4;
  ctx.beginPath();
  ctx.moveTo(22, -3);
  ctx.lineTo(37, 2);
  ctx.lineTo(22, 8);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  // Eye.
  if (over) {
    ctx.strokeStyle = '#3a211c';
    ctx.lineWidth = 2.4;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(8, -9);
    ctx.lineTo(16, -3);
    ctx.moveTo(16, -9);
    ctx.lineTo(8, -3);
    ctx.stroke();
    ctx.lineCap = 'butt';
  } else {
    ctx.fillStyle = '#fffaf0';
    ctx.beginPath();
    ctx.arc(12, -6, 6.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#33211d';
    ctx.beginPath();
    ctx.arc(14, -6, 3.2, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(15.2, -7.2, 1.1, 0, Math.PI * 2);
    ctx.fill();
  }

  // Cheek blush.
  ctx.save();
  ctx.globalAlpha = 0.45;
  ctx.fillStyle = '#ffb199';
  ctx.beginPath();
  ctx.ellipse(8, 4, 4, 2.4, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function drawKite(ctx: CanvasRenderingContext2D, state: WingsState, visual: VisualState): void {
  const kite = state.kite;
  const resting = state.status === 'idle' || state.status === 'ready';
  const over = state.status === 'over';
  const bob = resting && !visual.reducedMotion ? Math.sin(visual.timeMs / 430) * 7 : 0;
  const x = kite.x;
  const y = kite.y + bob;
  const angle = resting
    ? visual.reducedMotion
      ? -0.06
      : Math.sin(visual.timeMs / 640) * 0.07 - 0.05
    : kiteAngle(kite.vy);
  const flutter = visual.reducedMotion ? 0 : Math.sin(visual.timeMs / 150) * 0.07;
  const wingT = resting ? 0.55 + flutter * 3 : clamp(visual.wingBoost + flutter * 0.8, 0, 1);
  const nearWingAngle = 0.3 - 0.95 * wingT;
  const farWingAngle = 0.42 - 0.82 * wingT;
  const keyAngle = visual.reducedMotion ? 0.35 : visual.timeMs * 0.0032 + visual.wingBoost * 1.5;

  ctx.save();
  ctx.translate(x, y);

  // Soft shadow on the ground beneath the kite.
  ctx.save();
  ctx.globalAlpha = 0.14;
  ctx.fillStyle = '#143c36';
  ctx.beginPath();
  ctx.ellipse(0, GROUND_Y + 10 - y, 34, 7, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  ctx.rotate(angle);
  drawRibbons(ctx, visual);
  drawWing(ctx, -2, -4, farWingAngle, 0.82, '#f0d7b0', '#c95a4f', true);
  drawKey(ctx, -8, -15, keyAngle);
  drawKiteBody(ctx, over);
  drawWing(ctx, -4, -2, nearWingAngle, 1, '#fff3dc', '#f47a5f', false);
  ctx.restore();
}

/* ------------------------------------------------------------------ */
/* Particles, floaters, HUD                                            */
/* ------------------------------------------------------------------ */

function drawParticles(ctx: CanvasRenderingContext2D, visual: VisualState): void {
  if (visual.reducedMotion || visual.particles.length === 0) return;
  ctx.save();
  for (const particle of visual.particles) {
    const alpha = clamp(particle.life / particle.maxLife, 0, 1);
    if (alpha <= 0) continue;
    ctx.globalAlpha = alpha;
    ctx.fillStyle = particle.color;
    if (particle.shape === 'scrap' || particle.shape === 'petal') {
      ctx.save();
      ctx.translate(particle.x, particle.y);
      ctx.rotate(particle.rot);
      if (particle.shape === 'scrap') {
        ctx.fillRect(-particle.size, -particle.size * 0.7, particle.size * 2, particle.size * 1.4);
      } else {
        ctx.beginPath();
        ctx.ellipse(0, 0, particle.size * 1.5, particle.size * 0.8, 0, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    } else {
      ctx.beginPath();
      ctx.arc(
        particle.x,
        particle.y,
        Math.max(0.6, particle.size * (0.5 + alpha * 0.5)),
        0,
        Math.PI * 2,
      );
      ctx.fill();
    }
  }
  ctx.restore();
}

function drawFloaters(ctx: CanvasRenderingContext2D, visual: VisualState): void {
  if (visual.floaters.length === 0) return;
  ctx.save();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  for (const floater of visual.floaters) {
    const k = clamp(floater.life / floater.maxLife, 0, 1);
    ctx.globalAlpha = k > 0.35 ? 1 : k / 0.35;
    ctx.font = `800 ${floater.size}px ${FONT_FAMILY}`;
    ctx.lineWidth = 5;
    ctx.strokeStyle = 'rgba(24, 62, 68, 0.72)';
    ctx.strokeText(floater.text, floater.x, floater.y);
    ctx.fillStyle = floater.color;
    ctx.fillText(floater.text, floater.x, floater.y);
  }
  ctx.restore();
}

function drawPlate(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  radius: number,
  alpha: number,
): void {
  ctx.save();
  roundRectPath(ctx, x, y, w, h, radius);
  ctx.fillStyle = `rgba(8, 40, 50, ${alpha})`;
  ctx.fill();
  ctx.strokeStyle = 'rgba(255, 240, 214, 0.22)';
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.restore();
}

function drawCardBackdrop(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  radius: number,
): void {
  ctx.save();
  ctx.shadowColor = 'rgba(4, 26, 34, 0.55)';
  ctx.shadowBlur = 26;
  ctx.shadowOffsetY = 12;
  roundRectPath(ctx, x, y, w, h, radius);
  const gradient = ctx.createLinearGradient(0, y, 0, y + h);
  gradient.addColorStop(0, 'rgba(15, 56, 66, 0.88)');
  gradient.addColorStop(1, 'rgba(8, 34, 44, 0.94)');
  ctx.fillStyle = gradient;
  ctx.fill();
  ctx.restore();
  ctx.save();
  roundRectPath(ctx, x, y, w, h, radius);
  ctx.strokeStyle = 'rgba(255, 240, 214, 0.26)';
  ctx.lineWidth = 1.4;
  ctx.stroke();
  ctx.restore();
}

function drawHintChip(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  u: number,
  visual: VisualState,
  text: string,
): void {
  const pulse = visual.reducedMotion ? 0.7 : 0.5 + Math.sin(visual.timeMs / 520) * 0.25;
  ctx.save();
  roundRectPath(ctx, x, y, w, h, h / 2);
  ctx.fillStyle = `rgba(255, 198, 120, ${0.16 + pulse * 0.14})`;
  ctx.fill();
  ctx.strokeStyle = `rgba(255, 222, 162, ${0.5 + pulse * 0.35})`;
  ctx.lineWidth = Math.max(1, 1.4 * u);
  ctx.stroke();
  ctx.fillStyle = '#fff6e4';
  ctx.font = `700 ${12.5 * u}px ${FONT_FAMILY}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, x + w / 2, y + h / 2 + 0.5, w - 16 * u);
  ctx.restore();
}

function drawHud(
  ctx: CanvasRenderingContext2D,
  layout: WingsLayout,
  state: WingsState,
  visual: VisualState,
): void {
  if (state.status === 'idle' || state.status === 'over') return;
  const ui = layout.ui;
  const compact = layout.fieldW < 430;
  const centerX = layout.fieldX + layout.fieldW / 2;
  const top = layout.fieldY + 10 * ui;
  const plateW = (compact ? 118 : 150) * ui;
  const plateH = (compact ? 52 : 62) * ui;
  drawPlate(ctx, centerX - plateW / 2, top, plateW, plateH, 16 * ui, 0.46);
  const spec = difficultySpec(state.difficulty);
  const bestShown = Math.max(visual.best, state.score);
  ctx.save();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#fff8e9';
  ctx.font = `800 ${(compact ? 30 : 37) * ui}px ${FONT_FAMILY}`;
  ctx.shadowColor = 'rgba(4, 30, 36, 0.55)';
  ctx.shadowBlur = 8;
  ctx.shadowOffsetY = 2;
  ctx.fillText(String(state.score), centerX, top + plateH * 0.4);
  ctx.shadowColor = 'transparent';
  ctx.fillStyle = 'rgba(255, 234, 198, 0.85)';
  ctx.font = `600 ${10.5 * ui}px ${FONT_FAMILY}`;
  ctx.fillText(`最高 ${bestShown} · ${spec.label}`, centerX, top + plateH - 11 * ui);
  ctx.restore();
}

function cardMetrics(layout: WingsLayout): { width: number; u: number } {
  const margin = layout.fieldW < 340 ? 10 : 22;
  const width = Math.min(layout.fieldW - margin * 2, 420);
  const u = clamp(Math.min(width / 250, (layout.fieldH - 16) / 206), 0.58, 1.45);
  return { width: Math.min(width, 250 * u + 40), u };
}

function pinwheelShape(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  radius: number,
  colorA: string,
  colorB: string,
): void {
  for (let index = 0; index < 4; index += 1) {
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate((index * Math.PI) / 2);
    ctx.fillStyle = index % 2 === 0 ? colorA : colorB;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.quadraticCurveTo(radius * 0.25, -radius * 0.8, radius, -radius * 0.4);
    ctx.quadraticCurveTo(radius * 0.85, radius * 0.12, 0, 0);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }
}

function drawMedal(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  radius: number,
  grade: RunGrade,
  timeMs: number,
  reducedMotion: boolean,
): void {
  const color = GRADE_COLOR[grade];
  ctx.save();
  ctx.translate(x, y);
  if (grade !== 'none') {
    ctx.fillStyle = grade === 'gold' ? '#e98a4a' : grade === 'silver' ? '#8fb2c4' : '#b9784c';
    ctx.beginPath();
    ctx.moveTo(-radius * 0.5, radius * 0.5);
    ctx.lineTo(-radius * 0.82, radius * 1.36);
    ctx.lineTo(-radius * 0.28, radius * 1.2);
    ctx.lineTo(-radius * 0.04, radius * 0.66);
    ctx.closePath();
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(radius * 0.5, radius * 0.5);
    ctx.lineTo(radius * 0.82, radius * 1.36);
    ctx.lineTo(radius * 0.28, radius * 1.2);
    ctx.lineTo(radius * 0.04, radius * 0.66);
    ctx.closePath();
    ctx.fill();
  }
  const glow = ctx.createRadialGradient(0, 0, 2, 0, 0, radius * 1.9);
  glow.addColorStop(0, `${color}66`);
  glow.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = glow;
  ctx.beginPath();
  ctx.arc(0, 0, radius * 1.9, 0, Math.PI * 2);
  ctx.fill();

  const body = ctx.createLinearGradient(0, -radius, 0, radius);
  body.addColorStop(0, grade === 'none' ? '#24525e' : '#1f4b56');
  body.addColorStop(1, grade === 'none' ? '#123742' : '#0e2e39');
  ctx.fillStyle = body;
  ctx.beginPath();
  ctx.arc(0, 0, radius, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = color;
  ctx.lineWidth = Math.max(1.6, radius * 0.14);
  ctx.stroke();

  const sway = reducedMotion ? 0 : Math.sin(timeMs / 900) * 0.12;
  ctx.rotate(sway);
  pinwheelShape(
    ctx,
    0,
    0,
    radius * 0.6,
    grade === 'none' ? 'rgba(160, 200, 210, 0.65)' : color,
    grade === 'none' ? 'rgba(200, 228, 232, 0.55)' : '#fff8e8',
  );
  ctx.fillStyle = grade === 'none' ? '#2c5d69' : '#f8d47a';
  ctx.beginPath();
  ctx.arc(0, 0, radius * 0.13, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function drawIdleCard(
  ctx: CanvasRenderingContext2D,
  layout: WingsLayout,
  state: WingsState,
  visual: VisualState,
): void {
  const { width, u } = cardMetrics(layout);
  const height = 180 * u;
  const x = layout.fieldX + (layout.fieldW - width) / 2;
  const y = clamp(
    layout.fieldY + layout.fieldH * 0.58 - height / 2,
    layout.fieldY + 8,
    layout.fieldY + layout.fieldH - height - 8,
  );
  drawCardBackdrop(ctx, x, y, width, height, 20 * u);
  const cx = x + width / 2;
  const spec = difficultySpec(state.difficulty);
  ctx.save();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  ctx.font = `900 ${31 * u}px ${FONT_FAMILY}`;
  ctx.fillStyle = '#fff8e8';
  ctx.shadowColor = 'rgba(255, 176, 104, 0.5)';
  ctx.shadowBlur = 16;
  ctx.fillText('振翅飞行', cx, y + 34 * u, width - 24 * u);
  ctx.shadowColor = 'transparent';

  ctx.font = `700 ${8.5 * u}px ${FONT_FAMILY}`;
  ctx.fillStyle = 'rgba(255, 214, 150, 0.92)';
  ctx.letterSpacing = `${2.4 * u}px`;
  ctx.fillText('CLOCKWORK KITE', cx, y + 59 * u, width - 24 * u);
  ctx.letterSpacing = '0px';

  const hintW = Math.min(width - 28 * u, 212 * u);
  const hintH = 30 * u;
  drawHintChip(ctx, cx - hintW / 2, y + 75 * u, hintW, hintH, u, visual, '点击 / 空格 开始');

  ctx.font = `700 ${11.5 * u}px ${FONT_FAMILY}`;
  ctx.fillStyle = '#ffe7b8';
  ctx.fillText(`${spec.label}难度 · 最高分 ${visual.best}`, cx, y + 126 * u, width - 24 * u);

  ctx.font = `500 ${10 * u}px ${FONT_FAMILY}`;
  ctx.fillStyle = 'rgba(214, 240, 236, 0.78)';
  ctx.fillText('穿过石柱间隙 +1 分 · 撞柱或落地即止', cx, y + 151 * u, width - 24 * u);
  ctx.restore();
}

function drawReadyHint(
  ctx: CanvasRenderingContext2D,
  layout: WingsLayout,
  visual: VisualState,
): void {
  const ui = layout.ui;
  const cx = layout.fieldX + layout.fieldW / 2;
  const chipH = 32 * ui;
  const chipW = Math.min(layout.fieldW - 28, 290 * ui);
  const cy = layout.fieldY + layout.fieldH * 0.69;
  drawHintChip(
    ctx,
    cx - chipW / 2,
    cy - chipH / 2,
    chipW,
    chipH,
    ui,
    visual,
    '点击 / 空格 / ↑ / W 振翅起飞',
  );
  ctx.save();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `600 ${10.5 * ui}px ${FONT_FAMILY}`;
  ctx.fillStyle = 'rgba(255, 246, 228, 0.88)';
  ctx.shadowColor = 'rgba(14, 48, 56, 0.65)';
  ctx.shadowBlur = 6;
  ctx.fillText(
    '穿过石柱间隙 +1 分 · 别碰石柱、地面与云顶',
    cx,
    cy + chipH * 0.5 + 15 * ui,
    layout.fieldW - 28,
  );
  ctx.restore();
}

function drawOverCard(
  ctx: CanvasRenderingContext2D,
  layout: WingsLayout,
  visual: VisualState,
): void {
  const summary = visual.summary;
  if (!summary) return;
  const { width, u } = cardMetrics(layout);
  const height = 202 * u;
  const x = layout.fieldX + (layout.fieldW - width) / 2;
  const y = clamp(
    layout.fieldY + (layout.fieldH - height) / 2,
    layout.fieldY + 8,
    layout.fieldY + layout.fieldH - height - 8,
  );
  drawCardBackdrop(ctx, x, y, width, height, 20 * u);
  const cx = x + width / 2;

  drawMedal(ctx, cx, y + 28 * u, 15 * u, summary.grade, visual.timeMs, visual.reducedMotion);

  ctx.save();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  ctx.font = `700 ${10.5 * u}px ${FONT_FAMILY}`;
  ctx.fillStyle = 'rgba(255, 216, 152, 0.92)';
  ctx.letterSpacing = `${1.8 * u}px`;
  ctx.fillText('本次飞行结束', cx, y + 54 * u);
  ctx.letterSpacing = '0px';

  ctx.font = `900 ${42 * u}px ${FONT_FAMILY}`;
  ctx.fillStyle = '#fff9ec';
  ctx.shadowColor = 'rgba(255, 190, 112, 0.42)';
  ctx.shadowBlur = 16;
  ctx.fillText(String(summary.score), cx, y + 86 * u);
  ctx.shadowColor = 'transparent';

  ctx.font = `700 ${11 * u}px ${FONT_FAMILY}`;
  ctx.fillStyle = GRADE_COLOR[summary.grade];
  ctx.fillText(
    `${gradeLabel(summary.grade)} · ${reasonLabel(summary.reason)}`,
    cx,
    y + 117 * u,
    width - 20 * u,
  );

  if (visual.newRecord) {
    const pulse = visual.reducedMotion ? 1 : 0.72 + Math.sin(visual.timeMs / 260) * 0.28;
    ctx.fillStyle = `rgba(255, 216, 122, ${0.72 + pulse * 0.28})`;
    ctx.font = `800 ${12.5 * u}px ${FONT_FAMILY}`;
    ctx.fillText(`★ 新纪录！最高分 ${visual.best}`, cx, y + 137 * u, width - 20 * u);
  } else {
    ctx.fillStyle = 'rgba(216, 242, 238, 0.86)';
    ctx.font = `600 ${11.5 * u}px ${FONT_FAMILY}`;
    ctx.fillText(`最高分 ${visual.best}`, cx, y + 137 * u);
  }

  ctx.fillStyle = 'rgba(200, 232, 228, 0.7)';
  ctx.font = `500 ${10 * u}px ${FONT_FAMILY}`;
  ctx.fillText(
    `振翅 ${summary.flaps} 次 · 用时 ${formatDuration(summary.time)} · 第 ${summary.stage} 阶段`,
    cx,
    y + 155 * u,
    width - 20 * u,
  );

  const hintW = Math.min(width - 28 * u, 200 * u);
  const hintH = 30 * u;
  drawHintChip(
    ctx,
    cx - hintW / 2,
    y + height - hintH - 11 * u,
    hintW,
    hintH,
    u,
    visual,
    '点击 / 空格 再来一局',
  );
  ctx.restore();
}
