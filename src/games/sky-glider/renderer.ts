import {
  BRONZE_SCORE,
  FIELD_HEIGHT,
  FIELD_WIDTH,
  GROUND_Y,
  PIPE_CAP,
  PIPE_WIDTH,
  birdAngle,
  rateRun,
  type RunGrade,
  type RunSummary,
  type SkyGliderEngine,
  type SkyState,
} from './engine';

/**
 * Canvas 2D renderer for Sky Glider (云间穿行).
 *
 * The rules live in a fixed 480×720 portrait field. This module scales that field
 * uniformly and centres it inside whatever canvas it is given, then paints an original
 * dusk-sky scene: layered clouds with parallax, mountain ridges, floating stone pillars
 * with warm lantern light, a scarf-wearing glider and feather-medal end cards.
 *
 * Everything is drawn with Canvas geometry and system fonts — no images, fonts or remote
 * assets. The renderer never touches the DOM; the game layer owns the canvas element.
 */

export const FONT_FAMILY =
  'system-ui, "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif';

const FIELD_RADIUS = 22;
const CLOUD_WRAP = 960;
const MAX_CLOUD_WRAP = CLOUD_WRAP;

export interface SkyLayout {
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
  /** Height of the game's own toolbar in CSS pixels. */
  topInset: number;
  /** Uniform UI scale for HUD / overlay typography. */
  ui: number;
}

export interface Puff {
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
  timeMs: number;
  /** Distance the world has scrolled, in logical units. */
  scroll: number;
  particles: readonly Puff[];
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
  size: number;
  alpha: number;
}

interface CloudLayerSpec {
  specs: readonly CloudSpec[];
  /** Parallax relative to the world scroll. */
  factor: number;
  color: string;
}

interface RidgeSpec {
  peaks: readonly number[];
  baseY: number;
  amplitude: number;
  step: number;
  factor: number;
  color: string;
  alpha: number;
}

const CLOUD_LAYERS: readonly CloudLayerSpec[] = [
  {
    specs: buildClouds(17, 10, 90, 300, 0.55, 1.05, 0.1, 0.22),
    factor: 0.16,
    color: '#d9eef5',
  },
  {
    specs: buildClouds(43, 8, 280, 470, 0.9, 1.55, 0.16, 0.3),
    factor: 0.34,
    color: '#f7efe2',
  },
  {
    specs: buildClouds(91, 7, 470, 610, 1.2, 2.0, 0.18, 0.34),
    factor: 0.62,
    color: '#fff6e8',
  },
];

const RIDGES: readonly RidgeSpec[] = [
  {
    peaks: [0.42, 0.78, 0.5, 0.92, 0.38, 0.7, 0.58, 0.84],
    baseY: 540,
    amplitude: 132,
    step: 132,
    factor: 0.08,
    color: '#2b6478',
    alpha: 0.5,
  },
  {
    peaks: [0.34, 0.62, 0.48, 0.75, 0.4, 0.68, 0.52, 0.58],
    baseY: 590,
    amplitude: 96,
    step: 104,
    factor: 0.16,
    color: '#19465a',
    alpha: 0.72,
  },
];

const GRADE_LABEL: Record<RunGrade, string> = {
  gold: '金羽',
  silver: '银羽',
  bronze: '铜羽',
  none: '羽章未成',
};

const GRADE_COLOR: Record<RunGrade, string> = {
  gold: '#f7cb63',
  silver: '#d7e6ee',
  bronze: '#e2a06b',
  none: '#8fb3c4',
};

const REASON_LABEL: Record<string, string> = {
  pipe: '撞上了浮空石柱',
  ground: '落回了草坡',
  ceiling: '冲出了云顶',
};

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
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
  sizeMin: number,
  sizeMax: number,
  alphaMin: number,
  alphaMax: number,
): CloudSpec[] {
  const rand = lcg(seed);
  const specs: CloudSpec[] = [];
  for (let index = 0; index < count; index += 1) {
    const lane = CLOUD_WRAP / count;
    specs.push({
      x: lane * index + rand() * lane * 0.55,
      y: yMin + rand() * (yMax - yMin),
      size: sizeMin + rand() * (sizeMax - sizeMin),
      alpha: alphaMin + rand() * (alphaMax - alphaMin),
    });
  }
  return specs;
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

/** Fits the fixed portrait field into the canvas and centres it. */
export function computeLayout(
  cssWidth: number,
  cssHeight: number,
  dpr: number,
  topInset: number,
): SkyLayout {
  const cssW = Math.max(1, cssWidth);
  const cssH = Math.max(1, cssHeight);
  const scale = Math.max(0.05, Math.min(cssW / FIELD_WIDTH, cssH / FIELD_HEIGHT));
  const fieldW = FIELD_WIDTH * scale;
  const fieldH = FIELD_HEIGHT * scale;
  return {
    cssW,
    cssH,
    dpr: Math.max(0.5, dpr),
    fieldX: (cssW - fieldW) / 2,
    fieldY: (cssH - fieldH) / 2,
    fieldW,
    fieldH,
    scale,
    topInset: Math.max(0, topInset),
    ui: clamp(fieldW / FIELD_WIDTH, 0.8, 1.2),
  };
}

/** The main entry point: paints one frame of the whole scene. */
export function drawScene(
  ctx: CanvasRenderingContext2D,
  layout: SkyLayout,
  engine: SkyGliderEngine,
  visual: VisualState,
): void {
  const state = engine.state;
  ctx.setTransform(layout.dpr, 0, 0, layout.dpr, 0, 0);
  ctx.clearRect(0, 0, layout.cssW, layout.cssH);

  drawOuterSky(ctx, layout, visual);
  drawFieldBackdrop(ctx, layout);

  ctx.save();
  roundRectPath(ctx, layout.fieldX, layout.fieldY, layout.fieldW, layout.fieldH, FIELD_RADIUS);
  ctx.clip();

  ctx.save();
  const shake = visual.reducedMotion ? 0 : 1;
  ctx.translate(layout.fieldX + visual.shakeX * shake, layout.fieldY + visual.shakeY * shake);
  ctx.scale(layout.scale, layout.scale);

  drawSky(ctx, visual);
  drawStars(ctx, visual);
  drawSun(ctx, visual);
  drawRidges(ctx, visual);
  drawCloudLayer(ctx, CLOUD_LAYERS[0]!, visual, 0.45);
  drawDistantBirds(ctx, visual);
  drawCloudLayer(ctx, CLOUD_LAYERS[1]!, visual, 1);
  drawCloudLayer(ctx, CLOUD_LAYERS[2]!, visual, 1);

  drawPipes(ctx, state, visual);
  drawGround(ctx, visual);
  drawBird(ctx, state, visual);
  drawParticles(ctx, visual);

  if (visual.flash > 0) {
    ctx.fillStyle = `rgba(255, 132, 96, ${0.26 * visual.flash})`;
    ctx.fillRect(0, 0, FIELD_WIDTH, FIELD_HEIGHT);
  }

  drawFieldVignette(ctx);
  ctx.restore();

  // HUD and cards use screen-space coordinates, still clipped to the field.
  drawHud(ctx, layout, state, visual);

  if (state.status === 'idle') drawIdleCard(ctx, layout, visual);
  else if (state.status === 'finished') drawFinishedCard(ctx, layout, visual);

  ctx.restore();

  drawFieldBorder(ctx, layout);
}

/** Background behind and around the portrait field (letterbox area). */
function drawOuterSky(ctx: CanvasRenderingContext2D, layout: SkyLayout, visual: VisualState): void {
  const gradient = ctx.createLinearGradient(0, 0, 0, layout.cssH);
  gradient.addColorStop(0, '#071726');
  gradient.addColorStop(0.45, '#0c2a3e');
  gradient.addColorStop(1, '#0a1a28');
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, layout.cssW, layout.cssH);

  const sideSpace = layout.fieldX > 34;
  if (!sideSpace) return;

  ctx.save();
  ctx.globalAlpha = 0.5;
  const drift = visual.reducedMotion ? 0 : visual.timeMs * 0.004;
  const blobs = [
    { x: layout.fieldX * 0.5, y: layout.cssH * 0.22, r: layout.fieldX * 0.7 },
    { x: layout.cssW - layout.fieldX * 0.5, y: layout.cssH * 0.68, r: layout.fieldX * 0.78 },
    { x: layout.fieldX * 0.34, y: layout.cssH * 0.92, r: layout.fieldX * 0.5 },
  ];
  for (let index = 0; index < blobs.length; index += 1) {
    const blob = blobs[index]!;
    const x = blob.x + Math.sin(drift + index * 1.7) * 14;
    const glow = ctx.createRadialGradient(x, blob.y, 0, x, blob.y, Math.max(1, blob.r));
    glow.addColorStop(0, 'rgba(120, 196, 208, 0.22)');
    glow.addColorStop(0.55, 'rgba(70, 134, 158, 0.12)');
    glow.addColorStop(1, 'rgba(8, 26, 40, 0)');
    ctx.fillStyle = glow;
    ctx.fillRect(x - blob.r, blob.y - blob.r, blob.r * 2, blob.r * 2);
  }

  // Sparse stars in the letterbox area.
  const rand = lcg(5);
  ctx.fillStyle = '#dff4ff';
  for (let index = 0; index < 26; index += 1) {
    const x = rand() * layout.cssW;
    const y = rand() * layout.cssH * 0.55;
    if (x > layout.fieldX - 8 && x < layout.fieldX + layout.fieldW + 8) continue;
    const size = 0.7 + rand() * 1.4;
    ctx.globalAlpha = 0.18 + rand() * 0.35;
    ctx.beginPath();
    ctx.arc(x, y, size, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();

  // Soft side labels when there is plenty of room on desktop.
  if (layout.fieldX > 120 && layout.fieldW > 380) {
    ctx.save();
    ctx.fillStyle = 'rgba(178, 224, 232, 0.28)';
    ctx.font = `600 11px ${FONT_FAMILY}`;
    ctx.textAlign = 'center';
    const leftX = layout.fieldX * 0.5;
    const rightX = layout.cssW - layout.fieldX * 0.5;
    ctx.translate(leftX, layout.cssH * 0.5);
    ctx.rotate(-Math.PI / 2);
    ctx.letterSpacing = '5px';
    ctx.fillText('SKY GLIDER', 0, 0);
    ctx.restore();
    ctx.save();
    ctx.fillStyle = 'rgba(178, 224, 232, 0.24)';
    ctx.font = `600 12px ${FONT_FAMILY}`;
    ctx.textAlign = 'center';
    ctx.translate(rightX, layout.cssH * 0.5);
    ctx.rotate(Math.PI / 2);
    ctx.letterSpacing = '7px';
    ctx.fillText('云间穿行', 0, 0);
    ctx.restore();
  }
}

function drawFieldBackdrop(ctx: CanvasRenderingContext2D, layout: SkyLayout): void {
  ctx.save();
  ctx.shadowColor = 'rgba(0, 0, 0, 0.55)';
  ctx.shadowBlur = Math.max(12, layout.fieldW * 0.05);
  ctx.shadowOffsetY = 10;
  roundRectPath(ctx, layout.fieldX, layout.fieldY, layout.fieldW, layout.fieldH, FIELD_RADIUS);
  ctx.fillStyle = '#0d3145';
  ctx.fill();
  ctx.restore();
}

function drawFieldBorder(ctx: CanvasRenderingContext2D, layout: SkyLayout): void {
  ctx.save();
  roundRectPath(
    ctx,
    layout.fieldX + 0.75,
    layout.fieldY + 0.75,
    layout.fieldW - 1.5,
    layout.fieldH - 1.5,
    FIELD_RADIUS,
  );
  ctx.strokeStyle = 'rgba(210, 244, 250, 0.22)';
  ctx.lineWidth = 1.5;
  ctx.stroke();
  ctx.restore();
}

function drawSky(ctx: CanvasRenderingContext2D, visual: VisualState): void {
  const gradient = ctx.createLinearGradient(0, 0, 0, GROUND_Y);
  gradient.addColorStop(0, '#0d2b47');
  gradient.addColorStop(0.34, '#255d7c');
  gradient.addColorStop(0.58, '#5f9aa9');
  gradient.addColorStop(0.78, '#a8c9bd');
  gradient.addColorStop(0.92, '#f0c489');
  gradient.addColorStop(1, '#f8dfae');
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, FIELD_WIDTH, FIELD_HEIGHT);

  // Warm horizon haze that breathes very gently.
  const breathe = visual.reducedMotion ? 0 : Math.sin(visual.timeMs / 2600) * 0.03;
  const haze = ctx.createLinearGradient(0, 430, 0, GROUND_Y);
  haze.addColorStop(0, 'rgba(255, 212, 150, 0)');
  haze.addColorStop(0.7, `rgba(255, 206, 140, ${0.2 + breathe})`);
  haze.addColorStop(1, 'rgba(255, 226, 176, 0.34)');
  ctx.fillStyle = haze;
  ctx.fillRect(0, 380, FIELD_WIDTH, GROUND_Y - 380);
}

function drawStars(ctx: CanvasRenderingContext2D, visual: VisualState): void {
  ctx.save();
  ctx.fillStyle = '#ecfaff';
  const specs = [
    [34, 52, 1.4, 0.5],
    [86, 96, 1.0, 0.34],
    [148, 44, 1.2, 0.42],
    [206, 88, 0.9, 0.3],
    [272, 38, 1.3, 0.46],
    [330, 74, 1.0, 0.32],
    [398, 48, 1.5, 0.52],
    [448, 118, 0.9, 0.3],
    [64, 150, 1.0, 0.26],
    [250, 142, 0.8, 0.24],
    [430, 178, 1.1, 0.3],
  ] as const;
  for (let index = 0; index < specs.length; index += 1) {
    const [x, y, size, alpha] = specs[index]!;
    const twinkle = visual.reducedMotion
      ? 1
      : 0.7 + 0.3 * Math.sin(visual.timeMs / 900 + index * 1.9);
    ctx.globalAlpha = alpha * twinkle;
    ctx.beginPath();
    ctx.arc(x, y, size, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

function drawSun(ctx: CanvasRenderingContext2D, visual: VisualState): void {
  const x = 360;
  const y = 262;
  const halo = ctx.createRadialGradient(x, y, 8, x, y, 150);
  halo.addColorStop(0, 'rgba(255, 233, 184, 0.5)');
  halo.addColorStop(0.35, 'rgba(255, 213, 150, 0.18)');
  halo.addColorStop(1, 'rgba(255, 205, 140, 0)');
  ctx.fillStyle = halo;
  ctx.fillRect(x - 160, y - 160, 320, 320);

  ctx.save();
  ctx.globalAlpha = 0.92;
  const disc = ctx.createLinearGradient(0, y - 34, 0, y + 34);
  disc.addColorStop(0, '#fff5d8');
  disc.addColorStop(1, '#ffd795');
  ctx.fillStyle = disc;
  ctx.beginPath();
  ctx.arc(x, y, 34, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  // A ring of tiny drifting sparks around the sun.
  if (!visual.reducedMotion) {
    ctx.save();
    ctx.strokeStyle = 'rgba(255, 236, 190, 0.3)';
    ctx.lineWidth = 1.2;
    ctx.setLineDash([2, 12]);
    ctx.beginPath();
    ctx.arc(x, y, 48 + Math.sin(visual.timeMs / 1400) * 3, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }
}

function drawRidges(ctx: CanvasRenderingContext2D, visual: VisualState): void {
  for (const ridge of RIDGES) {
    const offset = visual.scroll * ridge.factor;
    drawRidge(ctx, ridge, offset);
  }
}

function drawRidge(ctx: CanvasRenderingContext2D, ridge: RidgeSpec, offset: number): void {
  const period = ridge.step * ridge.peaks.length;
  const shift = ((offset % period) + period) % period;
  ctx.save();
  ctx.globalAlpha = ridge.alpha;
  ctx.fillStyle = ridge.color;
  ctx.beginPath();
  ctx.moveTo(-40, GROUND_Y + 4);
  let index = 0;
  for (let x = -40 - shift; x < FIELD_WIDTH + ridge.step; x += ridge.step) {
    const peak =
      ridge.peaks[((index % ridge.peaks.length) + ridge.peaks.length) % ridge.peaks.length]!;
    const height = peak * ridge.amplitude;
    ctx.lineTo(x, ridge.baseY - height);
    ctx.lineTo(x + ridge.step * 0.5, ridge.baseY - height * 0.42);
    index += 1;
  }
  ctx.lineTo(FIELD_WIDTH + ridge.step, GROUND_Y + 4);
  ctx.closePath();
  ctx.fill();

  // Rim light on the crest.
  ctx.globalAlpha = ridge.alpha * 0.4;
  ctx.strokeStyle = 'rgba(255, 236, 198, 0.55)';
  ctx.lineWidth = 1.4;
  ctx.beginPath();
  index = 0;
  for (let x = -40 - shift; x < FIELD_WIDTH + ridge.step; x += ridge.step) {
    const peak =
      ridge.peaks[((index % ridge.peaks.length) + ridge.peaks.length) % ridge.peaks.length]!;
    const height = peak * ridge.amplitude;
    if (index === 0) ctx.moveTo(x, ridge.baseY - height);
    else ctx.lineTo(x, ridge.baseY - height);
    ctx.lineTo(x + ridge.step * 0.5, ridge.baseY - height * 0.42);
    index += 1;
  }
  ctx.stroke();
  ctx.restore();
}

function drawCloudLayer(
  ctx: CanvasRenderingContext2D,
  layer: CloudLayerSpec,
  visual: VisualState,
  opacity: number,
): void {
  const motion = visual.reducedMotion ? 0 : 1;
  for (const cloud of layer.specs) {
    const x =
      ((((cloud.x - visual.scroll * layer.factor * motion) % MAX_CLOUD_WRAP) + MAX_CLOUD_WRAP) %
        MAX_CLOUD_WRAP) -
      200;
    if (x < -150 || x > FIELD_WIDTH + 170) continue;
    drawCloud(ctx, x, cloud.y, cloud.size, cloud.alpha * opacity, layer.color);
  }
}

function drawCloud(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  size: number,
  alpha: number,
  color: string,
): void {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(size, size * 0.82);
  ctx.globalAlpha = alpha;
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.arc(-30, 2, 15, 0, Math.PI * 2);
  ctx.arc(-10, -7, 21, 0, Math.PI * 2);
  ctx.arc(16, -5, 17, 0, Math.PI * 2);
  ctx.arc(36, 4, 11, 0, Math.PI * 2);
  ctx.ellipse(2, 10, 38, 11, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.globalAlpha = alpha * 0.5;
  ctx.fillStyle = '#ffffff';
  ctx.beginPath();
  ctx.ellipse(-8, -16, 17, 8, -0.25, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function drawDistantBirds(ctx: CanvasRenderingContext2D, visual: VisualState): void {
  const drift = visual.scroll * 0.05;
  ctx.save();
  ctx.strokeStyle = 'rgba(18, 48, 62, 0.42)';
  ctx.lineWidth = 1.6;
  ctx.lineCap = 'round';
  for (let index = 0; index < 3; index += 1) {
    const baseX = ((index * 190 - drift * (1 + index * 0.2)) % 640) - 80;
    const x = baseX < -80 ? baseX + 640 : baseX;
    const y = 176 + index * 26 + Math.sin(visual.timeMs / 1200 + index) * 4;
    const flap = Math.sin(visual.timeMs / 220 + index * 1.6) * 3;
    ctx.beginPath();
    ctx.moveTo(x - 7, y + flap);
    ctx.quadraticCurveTo(x - 2, y - 4, x, y + 1);
    ctx.quadraticCurveTo(x + 2, y - 4, x + 7, y + flap);
    ctx.stroke();
  }
  ctx.restore();
}

function drawPipes(ctx: CanvasRenderingContext2D, state: SkyState, visual: VisualState): void {
  for (const pipe of state.pipes) {
    drawPillar(ctx, pipe.x, pipe.gapY, true, visual);
    drawPillar(ctx, pipe.x, pipe.gapY + pipe.gapHeight, false, visual);
    drawGapLight(ctx, pipe.x, pipe.gapY, pipe.gapHeight, visual);
  }
}

function drawPillar(
  ctx: CanvasRenderingContext2D,
  x: number,
  edgeY: number,
  upper: boolean,
  visual: VisualState,
): void {
  const capH = 26;
  const bodyX = x;
  const bodyW = PIPE_WIDTH;

  // Body rectangle: from the field border to the cap edge.
  const bodyTop = upper ? -34 : edgeY + capH;
  const bodyBottom = upper ? edgeY - capH : GROUND_Y + 30;
  const bodyH = Math.max(1, bodyBottom - bodyTop);

  ctx.save();
  // Soft drop shadow towards the right.
  ctx.globalAlpha = 0.22;
  ctx.fillStyle = '#071d28';
  roundRectPath(ctx, bodyX + 8, bodyTop + 6, bodyW, bodyH, 12);
  ctx.fill();
  ctx.restore();

  ctx.save();
  const bodyGradient = ctx.createLinearGradient(bodyX, 0, bodyX + bodyW, 0);
  bodyGradient.addColorStop(0, '#102f3d');
  bodyGradient.addColorStop(0.22, '#235869');
  bodyGradient.addColorStop(0.52, '#3f8291');
  bodyGradient.addColorStop(0.78, '#255d6d');
  bodyGradient.addColorStop(1, '#0d2836');
  ctx.fillStyle = bodyGradient;
  roundRectPath(ctx, bodyX, bodyTop, bodyW, bodyH, 12);
  ctx.fill();

  // Stone seams.
  ctx.save();
  roundRectPath(ctx, bodyX, bodyTop, bodyW, bodyH, 12);
  ctx.clip();
  ctx.strokeStyle = 'rgba(5, 22, 30, 0.32)';
  ctx.lineWidth = 2;
  const seamStart = upper ? bodyTop + 26 : bodyTop + 18;
  for (let y = seamStart; y < bodyBottom; y += 52) {
    ctx.beginPath();
    ctx.moveTo(bodyX + 6, y);
    ctx.lineTo(bodyX + bodyW - 6, y + 3);
    ctx.stroke();
  }
  // Moss highlights near the gap-facing end.
  const mossY = upper ? edgeY - capH - 26 : edgeY + capH + 4;
  ctx.fillStyle = 'rgba(116, 196, 164, 0.35)';
  roundRectPath(ctx, bodyX + 8, mossY, bodyW - 16, 7, 3.5);
  ctx.fill();

  // Warm lantern rune just behind the cap.
  const runeY = upper ? edgeY - capH - 46 : edgeY + capH + 18;
  const pulse = visual.reducedMotion ? 0.6 : 0.45 + Math.sin(visual.timeMs / 700) * 0.18;
  ctx.globalAlpha = pulse;
  ctx.fillStyle = '#ffd58a';
  roundRectPath(ctx, bodyX + bodyW / 2 - 9, runeY, 18, 24, 6);
  ctx.fill();
  ctx.globalAlpha = 1;
  ctx.restore();
  ctx.restore();

  // Cap slab on the gap-facing end.
  const capY = upper ? edgeY - capH : edgeY;
  ctx.save();
  ctx.shadowColor = 'rgba(255, 203, 128, 0.5)';
  ctx.shadowBlur = 16;
  const capGradient = ctx.createLinearGradient(0, capY, 0, capY + capH);
  capGradient.addColorStop(0, '#fbf0d5');
  capGradient.addColorStop(0.55, '#ecd6ad');
  capGradient.addColorStop(1, '#c9a374');
  ctx.fillStyle = capGradient;
  roundRectPath(ctx, x - PIPE_CAP, capY, bodyW + PIPE_CAP * 2, capH, 9);
  ctx.fill();
  ctx.restore();

  ctx.save();
  roundRectPath(ctx, x - PIPE_CAP, capY, bodyW + PIPE_CAP * 2, capH, 9);
  ctx.strokeStyle = 'rgba(120, 88, 54, 0.6)';
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.globalAlpha = 0.65;
  ctx.strokeStyle = '#fff7e2';
  ctx.lineWidth = 1.4;
  ctx.beginPath();
  ctx.moveTo(x - PIPE_CAP + 8, capY + 5);
  ctx.lineTo(x + bodyW + PIPE_CAP - 8, capY + 5);
  ctx.stroke();
  ctx.restore();

  // Tiny hanging lantern under the upper cap.
  if (upper) {
    const lanternY = capY + capH + 6;
    ctx.save();
    ctx.strokeStyle = 'rgba(63, 44, 26, 0.5)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(x + bodyW - 20, capY + capH);
    ctx.lineTo(x + bodyW - 20, lanternY + 4);
    ctx.stroke();
    ctx.fillStyle = 'rgba(255, 214, 138, 0.85)';
    ctx.beginPath();
    ctx.arc(x + bodyW - 20, lanternY + 9, 4, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
}

function drawGapLight(
  ctx: CanvasRenderingContext2D,
  x: number,
  gapY: number,
  gapHeight: number,
  visual: VisualState,
): void {
  const shimmer = visual.reducedMotion ? 0.6 : 0.5 + Math.sin(visual.timeMs / 620 + x * 0.02) * 0.2;
  const gradient = ctx.createLinearGradient(x, gapY, x + PIPE_WIDTH, gapY);
  gradient.addColorStop(0, 'rgba(255, 214, 146, 0)');
  gradient.addColorStop(0.5, `rgba(255, 220, 158, ${0.16 * shimmer})`);
  gradient.addColorStop(1, 'rgba(255, 214, 146, 0)');
  ctx.fillStyle = gradient;
  ctx.fillRect(x, gapY + 26, PIPE_WIDTH, Math.max(0, gapHeight - 52));

  // Two drifting motes at the gap centre.
  if (!visual.reducedMotion) {
    const t = visual.timeMs / 1100;
    ctx.save();
    ctx.fillStyle = `rgba(255, 240, 202, ${0.5 + Math.sin(t) * 0.2})`;
    ctx.beginPath();
    ctx.arc(x + PIPE_WIDTH / 2, gapY + gapHeight / 2 + Math.sin(t) * 8, 2.2, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.arc(
      x + PIPE_WIDTH / 2 + 16,
      gapY + gapHeight / 2 - 14 + Math.cos(t * 1.3) * 7,
      1.6,
      0,
      Math.PI * 2,
    );
    ctx.fill();
    ctx.restore();
  }
}

function drawGround(ctx: CanvasRenderingContext2D, visual: VisualState): void {
  const motion = visual.reducedMotion ? 0.3 : 1;
  const scroll = visual.scroll * motion;

  // Soft glow where the sun touches the grass line.
  const glow = ctx.createLinearGradient(0, GROUND_Y - 26, 0, GROUND_Y + 18);
  glow.addColorStop(0, 'rgba(255, 226, 174, 0)');
  glow.addColorStop(0.55, 'rgba(255, 216, 156, 0.3)');
  glow.addColorStop(1, 'rgba(255, 226, 174, 0)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, GROUND_Y - 26, FIELD_WIDTH, 44);

  // Wavy grass silhouette.
  ctx.beginPath();
  ctx.moveTo(0, GROUND_Y + 2);
  for (let x = 0; x <= FIELD_WIDTH; x += 16) {
    const wave = Math.sin((x + scroll) * 0.045) * 3 + Math.sin((x + scroll) * 0.11) * 1.4;
    ctx.lineTo(x, GROUND_Y - 2 + wave);
  }
  ctx.lineTo(FIELD_WIDTH, FIELD_HEIGHT);
  ctx.lineTo(0, FIELD_HEIGHT);
  ctx.closePath();
  const groundGradient = ctx.createLinearGradient(0, GROUND_Y - 6, 0, FIELD_HEIGHT);
  groundGradient.addColorStop(0, '#2f7768');
  groundGradient.addColorStop(0.2, '#1d5754');
  groundGradient.addColorStop(1, '#0d2f38');
  ctx.fillStyle = groundGradient;
  ctx.fill();

  // Bright grass edge.
  ctx.strokeStyle = 'rgba(150, 226, 190, 0.6)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  for (let x = 0; x <= FIELD_WIDTH; x += 16) {
    const wave = Math.sin((x + scroll) * 0.045) * 3 + Math.sin((x + scroll) * 0.11) * 1.4;
    if (x === 0) ctx.moveTo(x, GROUND_Y - 2 + wave);
    else ctx.lineTo(x, GROUND_Y - 2 + wave);
  }
  ctx.stroke();

  // Scrolling grass tufts and tiny warm flowers.
  const rand = lcg(29);
  for (let index = 0; index < 26; index += 1) {
    const lane = 34;
    const base = index * lane + rand() * 12;
    const x = ((((base - scroll * 0.9) % 560) + 560) % 560) - 40;
    const depth = index % 3;
    const y = GROUND_Y + 18 + depth * 12;
    if (x < -30 || x > FIELD_WIDTH + 30) continue;
    ctx.save();
    ctx.globalAlpha = 0.55 - depth * 0.1;
    ctx.strokeStyle = '#7ed3ad';
    ctx.lineWidth = 2;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(x, y + 10);
    ctx.quadraticCurveTo(x - 3, y, x - 8, y - 6);
    ctx.moveTo(x, y + 10);
    ctx.quadraticCurveTo(x + 2, y - 1, x + 5, y - 8);
    ctx.stroke();
    if (index % 5 === 0) {
      ctx.fillStyle = '#ffd98a';
      ctx.beginPath();
      ctx.arc(x - 8, y - 8, 2.4, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  // Foreground dark reeds anchored to the bottom corners.
  ctx.save();
  ctx.fillStyle = 'rgba(7, 28, 36, 0.55)';
  ctx.beginPath();
  ctx.moveTo(0, FIELD_HEIGHT);
  ctx.quadraticCurveTo(40, FIELD_HEIGHT - 34, 92, FIELD_HEIGHT);
  ctx.closePath();
  ctx.fill();
  ctx.beginPath();
  ctx.moveTo(FIELD_WIDTH, FIELD_HEIGHT);
  ctx.quadraticCurveTo(FIELD_WIDTH - 38, FIELD_HEIGHT - 30, FIELD_WIDTH - 86, FIELD_HEIGHT);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

function drawBird(ctx: CanvasRenderingContext2D, state: SkyState, visual: VisualState): void {
  const bird = state.bird;
  const idle = state.status === 'idle';
  const bob = idle ? Math.sin(visual.timeMs / 420) * 7 : 0;
  const angle = idle ? Math.sin(visual.timeMs / 620) * 0.06 : birdAngle(bird.vy);
  const flap = Math.sin(visual.timeMs / 115) * 0.5 + visual.wingBoost * 0.9 + (idle ? 0.18 : 0);

  ctx.save();
  ctx.translate(bird.x, bird.y + bob);
  ctx.rotate(angle);

  // Soft shadow on the sky.
  ctx.save();
  ctx.globalAlpha = 0.16;
  ctx.fillStyle = '#0a2531';
  ctx.beginPath();
  ctx.ellipse(-4, 26, 24, 8, 0.06, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  // Scarf trailing behind the glider.
  ctx.save();
  ctx.strokeStyle = '#2fb5a3';
  ctx.lineCap = 'round';
  ctx.lineWidth = 6;
  ctx.beginPath();
  ctx.moveTo(-8, 6);
  ctx.bezierCurveTo(
    -26,
    4 + Math.sin(visual.timeMs / 130) * 3,
    -38,
    12 + Math.cos(visual.timeMs / 160) * 4,
    -54,
    8 + Math.sin(visual.timeMs / 170) * 5,
  );
  ctx.stroke();
  ctx.strokeStyle = '#7be0cf';
  ctx.lineWidth = 2.2;
  ctx.beginPath();
  ctx.moveTo(-8, 8);
  ctx.bezierCurveTo(
    -26,
    7 + Math.sin(visual.timeMs / 130) * 3,
    -38,
    15 + Math.cos(visual.timeMs / 160) * 4,
    -54,
    11 + Math.sin(visual.timeMs / 170) * 5,
  );
  ctx.stroke();
  ctx.restore();

  // Tail feathers.
  ctx.save();
  ctx.fillStyle = '#e2673f';
  ctx.beginPath();
  ctx.moveTo(-12, -2);
  ctx.quadraticCurveTo(-30, -14, -38, -6);
  ctx.quadraticCurveTo(-30, 2, -12, 4);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = '#ffb27c';
  ctx.beginPath();
  ctx.moveTo(-12, 1);
  ctx.quadraticCurveTo(-27, 8, -34, 12);
  ctx.quadraticCurveTo(-24, 12, -12, 6);
  ctx.closePath();
  ctx.fill();
  ctx.restore();

  // Wing (behind the body).
  ctx.save();
  ctx.translate(-2, -6);
  ctx.rotate(-0.55 + flap * 0.55);
  const wingGradient = ctx.createLinearGradient(0, -26, 0, 6);
  wingGradient.addColorStop(0, '#ffd0a2');
  wingGradient.addColorStop(0.5, '#f08a58');
  wingGradient.addColorStop(1, '#cf5c3a');
  ctx.fillStyle = wingGradient;
  ctx.beginPath();
  ctx.moveTo(0, 2);
  ctx.quadraticCurveTo(-6, -26, -26, -30);
  ctx.quadraticCurveTo(-30, -14, -16, -2);
  ctx.quadraticCurveTo(-8, 3, 0, 2);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = 'rgba(120, 56, 34, 0.55)';
  ctx.lineWidth = 1.4;
  ctx.stroke();
  ctx.restore();

  // Body.
  const bodyGradient = ctx.createLinearGradient(0, -14, 0, 14);
  bodyGradient.addColorStop(0, '#fff8e9');
  bodyGradient.addColorStop(0.6, '#ffe9c4');
  bodyGradient.addColorStop(1, '#f2c68f');
  ctx.fillStyle = bodyGradient;
  ctx.strokeStyle = '#8a5636';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.ellipse(-2, 1, 17, 13, -0.08, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  // Head.
  ctx.fillStyle = '#fff6e2';
  ctx.beginPath();
  ctx.arc(10, -7, 10, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  // Beak.
  ctx.fillStyle = '#f08a4b';
  ctx.beginPath();
  ctx.moveTo(18, -8);
  ctx.lineTo(27, -4);
  ctx.lineTo(18, -1);
  ctx.closePath();
  ctx.fill();

  // Eye.
  const dead = state.status === 'finished';
  ctx.strokeStyle = '#2b1d18';
  ctx.fillStyle = '#2b1d18';
  ctx.lineWidth = 1.8;
  if (dead) {
    ctx.beginPath();
    ctx.moveTo(11, -12);
    ctx.lineTo(15, -8);
    ctx.moveTo(15, -12);
    ctx.lineTo(11, -8);
    ctx.stroke();
  } else {
    ctx.beginPath();
    ctx.arc(13, -10, 2.6, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(14, -11, 0.9, 0, Math.PI * 2);
    ctx.fill();
  }

  // Cheek blush.
  ctx.save();
  ctx.globalAlpha = 0.5;
  ctx.fillStyle = '#ff9d86';
  ctx.beginPath();
  ctx.ellipse(14, -3.5, 3.4, 2.2, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  // Tiny scarf knot.
  ctx.fillStyle = '#2fb5a3';
  ctx.beginPath();
  ctx.ellipse(0, 7, 7, 4.5, 0.2, 0, Math.PI * 2);
  ctx.fill();

  ctx.restore();
}

function drawParticles(ctx: CanvasRenderingContext2D, visual: VisualState): void {
  if (visual.particles.length === 0) return;
  ctx.save();
  for (const particle of visual.particles) {
    const alpha = clamp(particle.life / particle.maxLife, 0, 1);
    if (alpha <= 0) continue;
    ctx.globalAlpha = alpha * 0.85;
    ctx.fillStyle = particle.color;
    ctx.beginPath();
    ctx.arc(particle.x, particle.y, Math.max(0.6, particle.size * alpha), 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

function drawFieldVignette(ctx: CanvasRenderingContext2D): void {
  const vignette = ctx.createRadialGradient(
    FIELD_WIDTH / 2,
    FIELD_HEIGHT * 0.46,
    FIELD_WIDTH * 0.42,
    FIELD_WIDTH / 2,
    FIELD_HEIGHT * 0.5,
    FIELD_HEIGHT * 0.78,
  );
  vignette.addColorStop(0, 'rgba(4, 20, 30, 0)');
  vignette.addColorStop(1, 'rgba(4, 20, 30, 0.42)');
  ctx.fillStyle = vignette;
  ctx.fillRect(0, 0, FIELD_WIDTH, FIELD_HEIGHT);
}

function drawHud(
  ctx: CanvasRenderingContext2D,
  layout: SkyLayout,
  state: SkyState,
  visual: VisualState,
): void {
  const ui = layout.ui;
  const compact = layout.fieldW < 360;
  const topY = layout.fieldY + layout.topInset + 12 * ui;
  const centerX = layout.fieldX + layout.fieldW / 2;

  // Central score plate.
  const scoreW = (compact ? 132 : 142) * ui;
  const scoreH = (compact ? 58 : 66) * ui;
  drawPlate(ctx, centerX - scoreW / 2, topY, scoreW, scoreH, 18 * ui, 0.52);

  ctx.save();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#f8fdff';
  ctx.font = `800 ${(compact ? 33 : 39) * ui}px ${FONT_FAMILY}`;
  ctx.shadowColor = 'rgba(0, 20, 30, 0.6)';
  ctx.shadowBlur = 8;
  ctx.shadowOffsetY = 2;
  ctx.fillText(String(state.score), centerX, topY + scoreH * 0.4);
  ctx.shadowColor = 'transparent';
  ctx.fillStyle = 'rgba(214, 243, 248, 0.82)';
  ctx.font = `600 ${11 * ui}px ${FONT_FAMILY}`;
  const bestShown = Math.max(visual.best, state.score);
  const subline = compact ? `阶段 ${state.stage} · 最高 ${bestShown}` : `最高分 ${bestShown}`;
  ctx.fillText(subline, centerX, topY + scoreH - 13 * ui);
  ctx.restore();

  if (compact) return;

  // Stage chip on the left.
  const chipH = 26 * ui;
  const stageW = 92 * ui;
  const chipY = topY + (scoreH - chipH) / 2;
  drawPlate(ctx, layout.fieldX + 12 * ui, chipY, stageW, chipH, 10 * ui, 0.46);
  ctx.save();
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.font = `700 ${11.5 * ui}px ${FONT_FAMILY}`;
  ctx.fillStyle = 'rgba(255, 229, 178, 0.95)';
  ctx.fillText(`阶段 ${state.stage}`, layout.fieldX + 24 * ui, chipY + chipH / 2 + 0.5);
  ctx.fillStyle = 'rgba(255, 214, 138, 0.7)';
  ctx.beginPath();
  ctx.arc(layout.fieldX + 19 * ui, chipY + chipH / 2, 2.4 * ui, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  // Grade chip on the right.
  const grade =
    state.status === 'finished' && visual.summary ? visual.summary.grade : rateRun(state.score);
  const gradeW = 92 * ui;
  const gradeX = layout.fieldX + layout.fieldW - 12 * ui - gradeW;
  drawPlate(ctx, gradeX, chipY, gradeW, chipH, 10 * ui, 0.46);
  ctx.save();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `700 ${11.5 * ui}px ${FONT_FAMILY}`;
  ctx.fillStyle = GRADE_COLOR[grade];
  const gradeText = grade === 'none' ? `目标 ${BRONZE_SCORE} 分` : GRADE_LABEL[grade];
  ctx.fillText(gradeText, gradeX + gradeW / 2, chipY + chipH / 2 + 0.5);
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
  ctx.fillStyle = `rgba(7, 26, 38, ${alpha})`;
  ctx.fill();
  ctx.strokeStyle = 'rgba(214, 244, 250, 0.18)';
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.restore();
}

function drawIdleCard(ctx: CanvasRenderingContext2D, layout: SkyLayout, visual: VisualState): void {
  const ui = layout.ui;
  const compact = layout.fieldW < 360;
  const tight = layout.fieldW < 300;
  const width = Math.min(
    layout.fieldW - (tight ? 16 : 30) * ui,
    (tight ? 236 : compact ? 274 : 344) * ui,
  );
  const height = (tight ? 124 : compact ? 166 : 186) * ui;
  const x = layout.fieldX + (layout.fieldW - width) / 2;
  const centerY = layout.fieldY + layout.fieldH * 0.62;
  const y = tight
    ? layout.fieldY + layout.fieldH * 0.52
    : clamp(
        centerY - height / 2,
        layout.fieldY + layout.topInset + 84 * ui,
        layout.fieldY + layout.fieldH - height - 14 * ui,
      );

  drawCardBackdrop(ctx, x, y, width, height, (tight ? 18 : 22) * ui);
  const centerX = x + width / 2;

  ctx.save();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  const titleY = y + (tight ? 28 : 42) * ui;
  ctx.font = `900 ${(tight ? 24 : compact ? 28 : 33) * ui}px ${FONT_FAMILY}`;
  ctx.fillStyle = '#fff8e8';
  ctx.shadowColor = 'rgba(255, 190, 110, 0.45)';
  ctx.shadowBlur = 18;
  ctx.fillText('云间穿行', centerX, titleY);
  ctx.shadowColor = 'transparent';

  ctx.font = `700 ${(tight ? 8.5 : 9.5) * ui}px ${FONT_FAMILY}`;
  ctx.fillStyle = 'rgba(255, 211, 146, 0.9)';
  ctx.letterSpacing = `${(tight ? 2 : 3) * ui}px`;
  ctx.fillText('SKY GLIDER', centerX, titleY + (tight ? 19 : 24) * ui);
  ctx.letterSpacing = '0px';

  // Pulsing hint chip.
  const hintW = Math.min(width - (tight ? 24 : 32) * ui, (tight ? 200 : compact ? 208 : 244) * ui);
  const hintH = (tight ? 27 : 31) * ui;
  const hintX = x + (width - hintW) / 2;
  const hintY = y + (tight ? 54 : 78) * ui;
  const pulse = visual.reducedMotion ? 0.7 : 0.55 + Math.sin(visual.timeMs / 520) * 0.25;
  ctx.save();
  roundRectPath(ctx, hintX, hintY, hintW, hintH, hintH / 2);
  ctx.fillStyle = `rgba(255, 205, 128, ${0.16 + pulse * 0.14})`;
  ctx.fill();
  ctx.strokeStyle = `rgba(255, 219, 156, ${0.5 + pulse * 0.35})`;
  ctx.lineWidth = 1.4;
  ctx.stroke();
  ctx.restore();
  ctx.font = `700 ${(tight ? 11 : 12.5) * ui}px ${FONT_FAMILY}`;
  ctx.fillStyle = '#fff6e4';
  ctx.fillText('点击 / 空格 / ↑ 拍翼起飞', centerX, hintY + hintH / 2 + 0.5);

  ctx.font = `600 ${11.5 * ui}px ${FONT_FAMILY}`;
  ctx.fillStyle = 'rgba(207, 238, 244, 0.86)';
  ctx.fillText(`最高分 ${visual.best}`, centerX, y + (tight ? 92 : 126) * ui);

  if (!tight) {
    ctx.beginPath();
    ctx.moveTo(centerX - 42 * ui, y + 139 * ui);
    ctx.lineTo(centerX + 42 * ui, y + 139 * ui);
    ctx.lineWidth = 1;
    ctx.strokeStyle = 'rgba(203, 236, 243, 0.18)';
    ctx.stroke();
    ctx.fillStyle = 'rgba(198, 230, 238, 0.7)';
    ctx.font = `500 ${10.5 * ui}px ${FONT_FAMILY}`;
    ctx.fillText('穿过浮空石柱 · 每根 +1 分', centerX, y + 154 * ui);
  }
  ctx.restore();
}

function drawFinishedCard(
  ctx: CanvasRenderingContext2D,
  layout: SkyLayout,
  visual: VisualState,
): void {
  const summary = visual.summary;
  if (!summary) return;
  const ui = layout.ui;
  const compact = layout.fieldW < 360;
  const tight = layout.fieldW < 300;
  const width = Math.min(
    layout.fieldW - (tight ? 16 : 30) * ui,
    (tight ? 260 : compact ? 274 : 344) * ui,
  );
  const height = (tight ? 194 : compact ? 248 : 280) * ui;
  const x = layout.fieldX + (layout.fieldW - width) / 2;
  const y = clamp(
    layout.fieldY + layout.fieldH * 0.5 - height / 2,
    layout.fieldY + layout.topInset + (tight ? 20 : 76) * ui,
    layout.fieldY + layout.fieldH - height - (tight ? 8 : 14) * ui,
  );

  drawCardBackdrop(ctx, x, y, width, height, (tight ? 18 : 22) * ui);
  const centerX = x + width / 2;

  // Feather medal above the card content.
  const medalY = y + (tight ? 26 : 40) * ui;
  drawMedal(
    ctx,
    centerX,
    medalY,
    (tight ? 18 : 23) * ui,
    summary.grade,
    visual.timeMs,
    visual.reducedMotion,
  );

  ctx.save();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  ctx.font = `700 ${(tight ? 9 : 10) * ui}px ${FONT_FAMILY}`;
  ctx.fillStyle = 'rgba(255, 216, 152, 0.92)';
  ctx.letterSpacing = `${(tight ? 1.6 : 2.4) * ui}px`;
  ctx.fillText('本次飞行结束', centerX, medalY + (tight ? 26 : 34) * ui);
  ctx.letterSpacing = '0px';

  ctx.font = `900 ${(tight ? 32 : compact ? 38 : 44) * ui}px ${FONT_FAMILY}`;
  ctx.fillStyle = '#fff9ec';
  ctx.shadowColor = 'rgba(255, 196, 120, 0.4)';
  ctx.shadowBlur = 16;
  ctx.fillText(String(summary.score), centerX, medalY + (tight ? 50 : 66) * ui);
  ctx.shadowColor = 'transparent';

  ctx.font = `700 ${(tight ? 10 : 11) * ui}px ${FONT_FAMILY}`;
  ctx.fillStyle = GRADE_COLOR[summary.grade];
  ctx.fillText(
    `${GRADE_LABEL[summary.grade]} · ${REASON_LABEL[summary.reason ?? 'pipe'] ?? '飞行结束'}`,
    centerX,
    medalY + (tight ? 74 : 92) * ui,
  );

  ctx.font = `600 ${(tight ? 10 : 11.5) * ui}px ${FONT_FAMILY}`;
  const bestY = medalY + (tight ? 92 : 112) * ui;
  if (visual.newRecord) {
    const newBestPulse = visual.reducedMotion ? 1 : 0.7 + Math.sin(visual.timeMs / 260) * 0.3;
    ctx.fillStyle = `rgba(255, 214, 120, ${0.7 + newBestPulse * 0.3})`;
    ctx.font = `800 ${(tight ? 10.5 : 12.5) * ui}px ${FONT_FAMILY}`;
    ctx.fillText(`新纪录！最高分 ${visual.best}`, centerX, bestY);
  } else {
    ctx.fillStyle = 'rgba(209, 239, 245, 0.82)';
    ctx.fillText(`最高分 ${visual.best}`, centerX, bestY);
  }

  ctx.fillStyle = 'rgba(198, 230, 238, 0.66)';
  ctx.font = `500 ${(tight ? 9.5 : 10.5) * ui}px ${FONT_FAMILY}`;
  const stats = tight
    ? `拍翼 ${summary.flaps} 次 · ${formatDuration(summary.time)}`
    : `拍翼 ${summary.flaps} 次 · ${formatDuration(summary.time)} · 阶段 ${summary.stage}`;
  ctx.fillText(stats, centerX, medalY + (tight ? 110 : 132) * ui);

  // Restart hint chip.
  const hintW = Math.min(width - (tight ? 24 : 32) * ui, (tight ? 196 : compact ? 196 : 224) * ui);
  const hintH = (tight ? 30 : 32) * ui;
  const hintX = centerX - hintW / 2;
  const hintY = y + height - hintH - (tight ? 12 : 16) * ui;
  ctx.save();
  roundRectPath(ctx, hintX, hintY, hintW, hintH, hintH / 2);
  ctx.fillStyle = 'rgba(255, 205, 128, 0.18)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(255, 219, 156, 0.6)';
  ctx.lineWidth = 1.3;
  ctx.stroke();
  ctx.restore();
  ctx.font = `700 ${(tight ? 11.5 : 12) * ui}px ${FONT_FAMILY}`;
  ctx.fillStyle = '#fff6e4';
  ctx.fillText('点击 / 空格 再来一次', centerX, hintY + hintH / 2 + 0.5);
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
  ctx.shadowColor = 'rgba(3, 16, 24, 0.55)';
  ctx.shadowBlur = 26;
  ctx.shadowOffsetY = 12;
  roundRectPath(ctx, x, y, w, h, radius);
  const gradient = ctx.createLinearGradient(0, y, 0, y + h);
  gradient.addColorStop(0, 'rgba(10, 32, 46, 0.86)');
  gradient.addColorStop(1, 'rgba(7, 22, 34, 0.92)');
  ctx.fillStyle = gradient;
  ctx.fill();
  ctx.restore();
  ctx.save();
  roundRectPath(ctx, x, y, w, h, radius);
  ctx.strokeStyle = 'rgba(226, 247, 251, 0.2)';
  ctx.lineWidth = 1.3;
  ctx.stroke();
  ctx.restore();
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

  const glow = ctx.createRadialGradient(0, 0, 2, 0, 0, radius * 1.9);
  glow.addColorStop(0, `${color}55`);
  glow.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = glow;
  ctx.beginPath();
  ctx.arc(0, 0, radius * 1.9, 0, Math.PI * 2);
  ctx.fill();

  const body = ctx.createLinearGradient(0, -radius, 0, radius);
  body.addColorStop(0, '#1b4252');
  body.addColorStop(1, '#0c2634');
  ctx.fillStyle = body;
  ctx.beginPath();
  ctx.arc(0, 0, radius, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = color;
  ctx.lineWidth = 2.2;
  ctx.stroke();

  // Feather emblem.
  const sway = reducedMotion ? 0 : Math.sin(timeMs / 900) * 0.06;
  ctx.save();
  ctx.rotate(-0.35 + sway);
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(0, radius * 0.62);
  ctx.quadraticCurveTo(-radius * 0.5, 0, 0, -radius * 0.68);
  ctx.quadraticCurveTo(radius * 0.5, 0, 0, radius * 0.62);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = 'rgba(8, 28, 38, 0.55)';
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  ctx.moveTo(0, radius * 0.55);
  ctx.lineTo(0, -radius * 0.5);
  ctx.stroke();
  ctx.restore();
  ctx.restore();
}

function formatDuration(seconds: number): string {
  const safe = Number.isFinite(seconds) ? Math.max(0, seconds) : 0;
  const total = Math.floor(safe);
  const minutes = Math.floor(total / 60);
  const rest = total % 60;
  return `${String(minutes).padStart(2, '0')}:${String(rest).padStart(2, '0')}`;
}

/** Exported for tests and for the game layer's accessibility text. */
export function describeRun(summary: RunSummary | null): string {
  if (!summary) return '尚未开始';
  return `得分 ${summary.score}，${GRADE_LABEL[summary.grade]}，拍翼 ${summary.flaps} 次`;
}
