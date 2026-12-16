/**
 * Canvas renderer for Archery (射箭挑战).
 *
 * Original golden-hour outdoor range: a hazy blue sky with drifting clouds, layered
 * hills and pines, a mown grass field, a straw-backed ten-ring target on a wooden stand,
 * a windsock that answers the current crosswind, and a hooded archer drawn from behind
 * with a working recurve bow. Everything is Canvas 2D primitives plus Chinese system
 * fonts — no images, no remote assets. `prefers-reduced-motion` drops the drifting
 * clouds, flag flutter, pulsing prompts and most of the hit particles.
 */

import {
  TARGET_CENTER_HEIGHT,
  TARGET_DISTANCE,
  TARGET_RADIUS,
  type ArcheryEngine,
  type Vec3,
} from './engine';

export const FONT_FAMILY =
  'system-ui, "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif';

const TAU = Math.PI * 2;

const COLORS = {
  skyTop: '#2b6ba4',
  skyMid: '#7db9e0',
  skyLow: '#d9ebf4',
  haze: '#f6e8cd',
  sun: '#fff3c6',
  hillFar: '#9cb8ac',
  hillNear: '#639078',
  pines: '#3a624c',
  fieldTop: '#78a458',
  fieldBottom: '#2b5b34',
  straw: '#cba869',
  strawDark: '#94713f',
  wood: '#6d4a2c',
  woodLight: '#94663c',
  cream: '#f4eee1',
  charcoal: '#2b3542',
  red: '#dd5b4b',
  blue: '#2f8fca',
  gold: '#f4c95d',
  goldDeep: '#d99a2b',
  skin: '#d7a173',
  hood: '#5a4630',
  jacket: '#3f5b3d',
  jacketLight: '#55744f',
  pants: '#5f4a34',
  ink: '#14202e',
  card: 'rgba(8, 16, 28, 0.74)',
  line: 'rgba(255, 255, 255, 0.16)',
  white: '#f8fafc',
  muted: '#9fb0c4',
  green: '#6ee7b7',
  danger: '#f87171',
} as const;

export interface ArcheryLayout {
  w: number;
  h: number;
  dpr: number;
  toolbarH: number;
  hudX: number;
  hudY: number;
  hudW: number;
  hudH: number;
  contentTop: number;
  horizonY: number;
  targetCx: number;
  targetCy: number;
  targetR: number;
  targetGroundY: number;
  /** Screen pixels per world unit. */
  worldScale: number;
  archerX: number;
  archerFeetY: number;
  archerHeight: number;
  bowX: number;
  bowY: number;
  powerX: number;
  powerY: number;
  powerW: number;
  powerH: number;
}

export interface Particle {
  /** Position in target radii (x right, y up). */
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  maxLife: number;
  size: number;
  color: string;
}

export interface Floater {
  /** Position in target radii. */
  x: number;
  y: number;
  text: string;
  color: string;
  life: number;
  maxLife: number;
}

export interface VisualState {
  /** Current crosswind acceleration (positive = right), mirrored from the engine. */
  wind: number;
  particles: readonly Particle[];
  floaters: readonly Floater[];
  timeMs: number;
  reducedMotion: boolean;
  bestScore: number;
  newRecord: boolean;
  rating: string;
  stars: number;
  bannerText: string;
  bannerMs: number;
  /** 0..1 target flash after a strong hit. */
  flash: number;
}

interface Point {
  x: number;
  y: number;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

/** Deterministic pseudo-random in [0, 1) for static scenery detail. */
function noise(index: number): number {
  const value = Math.sin(index * 127.1 + 311.7) * 43758.5453;
  return value - Math.floor(value);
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
  let fontSize = size;
  ctx.textAlign = align;
  ctx.fillStyle = color;
  ctx.font = `${weight} ${fontSize}px ${FONT_FAMILY}`;
  for (let i = 0; i < 10; i += 1) {
    if (ctx.measureText(text).width <= maxWidth || fontSize <= 7) break;
    fontSize -= 1;
    ctx.font = `${weight} ${fontSize}px ${FONT_FAMILY}`;
  }
  ctx.fillText(text, x, y);
}

/** Responsive scene layout. The target sits upper-right, the archer lower-left. */
export function computeLayout(
  width: number,
  height: number,
  dpr: number,
  toolbarH: number,
): ArcheryLayout {
  const w = Math.max(1, width);
  const h = Math.max(1, height);
  const top = Math.max(0, toolbarH);
  const compact = w < 420;
  const short = h < 470;

  const hudX = compact ? 8 : 12;
  const hudY = top + (short ? 4 : 6);
  const hudH = compact ? (short ? 42 : 48) : short ? 46 : 56;
  const hudW = Math.max(120, w - hudX * 2);
  const contentTop = hudY + hudH + (short ? 8 : 12);

  const targetR = clamp(Math.min(w * 0.25, h * 0.25), 46, 185);
  const worldScale = targetR / TARGET_RADIUS;
  const targetCx = w * (compact ? 0.62 : 0.63);
  const targetCy = contentTop + targetR + (short ? 8 : 10);
  // Short landscape screens cannot fit the full 2.05 m stand; pull the decorative
  // base closer to the face. The arrow projection is anchored on the target centre,
  // so the ballistics stay independent of this visual ground line.
  const targetGroundY = targetCy + (short ? targetR * 1.35 : 2.05 * worldScale);
  const horizonY = targetGroundY - targetR * 0.1;

  const archerHeight = clamp(1.8 * worldScale, 90, 340);
  const archerX = w * (compact ? 0.2 : 0.19);
  const feetCandidate = Math.max(targetGroundY + 16, h * 0.9);
  const archerFeetY = Math.min(h - 10, feetCandidate);
  const bowX = archerX + archerHeight * 0.34;
  const bowY = archerFeetY - 1.55 * worldScale;

  const powerW = compact ? 8 : 10;
  const powerH = clamp(h * 0.3, 108, 210);
  const powerX = compact ? 10 : 14;
  const powerY = clamp((contentTop + h - 26) / 2 - powerH / 2, contentTop + 10, h - powerH - 26);

  return {
    w,
    h,
    dpr,
    toolbarH: top,
    hudX,
    hudY,
    hudW,
    hudH,
    contentTop,
    horizonY,
    targetCx,
    targetCy,
    targetR,
    targetGroundY,
    worldScale,
    archerX,
    archerFeetY,
    archerHeight,
    bowX,
    bowY,
    powerX,
    powerY,
    powerW,
    powerH,
  };
}

/** Maps target-face coordinates (radius units, y up) to canvas CSS pixels. */
export function faceToScreen(layout: ArcheryLayout, x: number, y: number): Point {
  return {
    x: layout.targetCx + x * layout.targetR,
    y: layout.targetCy - y * layout.targetR,
  };
}

/** Converts a pointer position into target-face coordinates; values may fall outside. */
export function pointerToTarget(
  layout: ArcheryLayout,
  rect: { left: number; top: number },
  clientX: number,
  clientY: number,
): Point {
  if (layout.targetR <= 0) return { x: 0, y: 0 };
  return {
    x: (clientX - rect.left - layout.targetCx) / layout.targetR,
    y: (layout.targetCy - (clientY - rect.top)) / layout.targetR,
  };
}

/** Projects a world-space arrow sample onto the stylised perspective field. */
export function worldToScreen(layout: ArcheryLayout, point: Vec3): Point {
  const progress = clamp(point.x / TARGET_DISTANCE, 0, 1);
  const baseX = lerp(layout.bowX, layout.targetCx, progress);
  const baseY = lerp(layout.bowY, layout.targetCy, progress);
  return {
    x: baseX + point.z * layout.worldScale * progress,
    y: baseY - (point.y - TARGET_CENTER_HEIGHT) * layout.worldScale * progress,
  };
}

function drawCloud(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  scale: number,
  alpha: number,
): void {
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.fillStyle = '#ffffff';
  ctx.beginPath();
  ctx.ellipse(x, y, 42 * scale, 16 * scale, 0, 0, TAU);
  ctx.ellipse(x - 26 * scale, y + 4 * scale, 26 * scale, 12 * scale, 0, 0, TAU);
  ctx.ellipse(x + 30 * scale, y + 3 * scale, 30 * scale, 13 * scale, 0, 0, TAU);
  ctx.ellipse(x + 6 * scale, y - 9 * scale, 24 * scale, 14 * scale, 0, 0, TAU);
  ctx.fill();
  ctx.restore();
}

function drawSky(ctx: CanvasRenderingContext2D, layout: ArcheryLayout, visual: VisualState): void {
  const { w, horizonY, contentTop } = layout;
  const sky = ctx.createLinearGradient(0, 0, 0, horizonY);
  sky.addColorStop(0, COLORS.skyTop);
  sky.addColorStop(0.52, COLORS.skyMid);
  sky.addColorStop(0.86, COLORS.skyLow);
  sky.addColorStop(1, COLORS.haze);
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, w, Math.max(1, horizonY));

  // Low sun with a soft halo.
  const sunX = w * 0.79;
  const sunY = Math.max(contentTop + 18, layout.h * 0.09);
  const halo = ctx.createRadialGradient(sunX, sunY, 2, sunX, sunY, Math.max(60, w * 0.22));
  halo.addColorStop(0, 'rgba(255, 244, 201, 0.85)');
  halo.addColorStop(0.28, 'rgba(255, 235, 175, 0.35)');
  halo.addColorStop(1, 'rgba(255, 235, 175, 0)');
  ctx.fillStyle = halo;
  ctx.fillRect(sunX - w * 0.25, sunY - w * 0.25, w * 0.5, w * 0.5);
  ctx.fillStyle = COLORS.sun;
  ctx.beginPath();
  ctx.arc(sunX, sunY, Math.max(12, w * 0.028), 0, TAU);
  ctx.fill();

  // Drifting clouds (static under reduced motion).
  const drift = visual.reducedMotion ? 0 : (visual.timeMs / 1000) * 5;
  const cloudScale = clamp(layout.w / 900, 0.55, 1.35);
  drawCloud(ctx, ((w * 0.18 + drift) % (w + 220)) - 110, contentTop + 54, cloudScale * 0.9, 0.5);
  drawCloud(
    ctx,
    ((w * 0.62 + drift * 0.7) % (w + 260)) - 130,
    contentTop + 108,
    cloudScale * 1.15,
    0.38,
  );
  drawCloud(
    ctx,
    ((w * 0.9 + drift * 0.45) % (w + 240)) - 120,
    contentTop + 160,
    cloudScale * 0.75,
    0.3,
  );

  // Distant hills, two hazy layers.
  ctx.fillStyle = COLORS.hillFar;
  ctx.globalAlpha = 0.72;
  ctx.beginPath();
  ctx.moveTo(0, horizonY);
  ctx.lineTo(0, horizonY - 34);
  ctx.bezierCurveTo(w * 0.16, horizonY - 74, w * 0.3, horizonY - 16, w * 0.46, horizonY - 30);
  ctx.bezierCurveTo(w * 0.6, horizonY - 44, w * 0.7, horizonY - 8, w * 0.84, horizonY - 22);
  ctx.bezierCurveTo(w * 0.92, horizonY - 30, w * 0.97, horizonY - 12, w, horizonY - 18);
  ctx.lineTo(w, horizonY);
  ctx.closePath();
  ctx.fill();
  ctx.globalAlpha = 1;

  ctx.fillStyle = COLORS.hillNear;
  ctx.globalAlpha = 0.8;
  ctx.beginPath();
  ctx.moveTo(0, horizonY);
  ctx.lineTo(0, horizonY - 14);
  ctx.bezierCurveTo(w * 0.18, horizonY - 46, w * 0.34, horizonY - 2, w * 0.5, horizonY - 12);
  ctx.bezierCurveTo(w * 0.66, horizonY - 24, w * 0.8, horizonY + 2, w, horizonY - 8);
  ctx.lineTo(w, horizonY);
  ctx.closePath();
  ctx.fill();
  ctx.globalAlpha = 1;

  // Pine silhouettes along the horizon.
  ctx.fillStyle = COLORS.pines;
  ctx.globalAlpha = 0.75;
  const pines = Math.round(w / 26);
  for (let i = 0; i < pines; i += 1) {
    const x = (i + noise(i + 3) * 0.7) * (w / pines);
    if (x > layout.targetCx - layout.targetR * 1.4 && x < layout.targetCx + layout.targetR * 1.4) {
      continue;
    }
    const height = 10 + noise(i + 11) * 18;
    const base = horizonY + 2;
    ctx.beginPath();
    ctx.moveTo(x, base - height);
    ctx.lineTo(x + 5, base);
    ctx.lineTo(x - 5, base);
    ctx.closePath();
    ctx.fill();
  }
  ctx.globalAlpha = 1;

  // Wind streaks in the sky, only when the crosswind is meaningful.
  const wind = visual.wind;
  if (Math.abs(wind) > 0.25) {
    const dir = wind >= 0 ? 1 : -1;
    const strength = clamp(Math.abs(wind) / 1.9, 0, 1);
    const t = visual.reducedMotion ? 0 : (visual.timeMs / 1000) * (12 + strength * 24) * dir;
    ctx.save();
    ctx.strokeStyle = `rgba(255, 255, 255, ${0.1 + strength * 0.16})`;
    ctx.lineWidth = 1.4;
    ctx.lineCap = 'round';
    for (let i = 0; i < 4; i += 1) {
      const baseX = ((i * w * 0.27 + t) % (w + 160)) - 80;
      const y = contentTop + 34 + i * (26 + strength * 6);
      const length = 42 + strength * 60;
      ctx.beginPath();
      ctx.moveTo(baseX, y);
      ctx.quadraticCurveTo(baseX + length * 0.5, y - 7, baseX + length, y - 1);
      ctx.stroke();
    }
    ctx.restore();
  }
}

function drawField(ctx: CanvasRenderingContext2D, layout: ArcheryLayout): void {
  const { w, h, horizonY } = layout;
  const field = ctx.createLinearGradient(0, horizonY, 0, h);
  field.addColorStop(0, COLORS.fieldTop);
  field.addColorStop(0.55, '#4f8347');
  field.addColorStop(1, COLORS.fieldBottom);
  ctx.fillStyle = field;
  ctx.fillRect(0, horizonY, w, h - horizonY);

  // Kiss of haze on the horizon line.
  const haze = ctx.createLinearGradient(0, horizonY, 0, horizonY + Math.max(26, h * 0.06));
  haze.addColorStop(0, 'rgba(246, 232, 205, 0.5)');
  haze.addColorStop(1, 'rgba(246, 232, 205, 0)');
  ctx.fillStyle = haze;
  ctx.fillRect(0, horizonY, w, Math.max(26, h * 0.06));

  // Mowing stripes radiating towards the vanishing point near the target.
  const vanishX = layout.targetCx;
  const spread = w * 1.7;
  ctx.save();
  ctx.globalAlpha = 0.055;
  ctx.fillStyle = '#ffffff';
  for (let i = 0; i < 11; i += 2) {
    const x0 = -w * 0.35 + (i / 10) * spread;
    const x1 = -w * 0.35 + ((i + 1) / 10) * spread;
    ctx.beginPath();
    ctx.moveTo(vanishX, horizonY);
    ctx.lineTo(x0, h);
    ctx.lineTo(x1, h);
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();

  // A mown lane leading from the archer towards the target.
  ctx.save();
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.16)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(layout.archerX - 46, h);
  ctx.lineTo(layout.targetCx - layout.targetR * 0.55, layout.targetGroundY);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(layout.archerX + 58, h);
  ctx.lineTo(layout.targetCx + layout.targetR * 0.55, layout.targetGroundY);
  ctx.stroke();
  ctx.restore();

  // Grass tufts and tiny flowers along the near edge.
  ctx.save();
  ctx.strokeStyle = 'rgba(24, 58, 30, 0.55)';
  ctx.lineWidth = 1.2;
  ctx.lineCap = 'round';
  const tufts = Math.round(w / 17);
  for (let i = 0; i < tufts; i += 1) {
    const x = noise(i + 1) * w;
    const baseY = h - 4 - noise(i + 41) * Math.max(10, h * 0.05);
    const height = 4 + noise(i + 91) * 9;
    ctx.beginPath();
    ctx.moveTo(x, baseY);
    ctx.lineTo(x - 3, baseY - height);
    ctx.moveTo(x, baseY);
    ctx.lineTo(x + 1, baseY - height * 1.2);
    ctx.moveTo(x, baseY);
    ctx.lineTo(x + 5, baseY - height * 0.7);
    ctx.stroke();
  }
  ctx.fillStyle = 'rgba(255, 248, 214, 0.8)';
  for (let i = 0; i < 6; i += 1) {
    const x = (i / 5) * w * 0.9 + w * 0.03 + noise(i + 7) * 18;
    const y = h - 8 - noise(i + 17) * 16;
    ctx.beginPath();
    ctx.arc(x, y, 1.6, 0, TAU);
    ctx.fill();
  }
  ctx.restore();
}

function markerColor(ring: number): string {
  if (ring >= 10) return COLORS.gold;
  if (ring >= 8) return COLORS.red;
  if (ring >= 6) return COLORS.blue;
  if (ring >= 4) return '#dfe7ef';
  return COLORS.cream;
}

function drawTargetStand(ctx: CanvasRenderingContext2D, layout: ArcheryLayout): void {
  const { targetCx: cx, targetCy: cy, targetR: r, targetGroundY: groundY } = layout;
  ctx.save();
  // Soft shadow on the grass.
  ctx.fillStyle = 'rgba(18, 42, 22, 0.28)';
  ctx.beginPath();
  ctx.ellipse(cx, groundY + r * 0.02, r * 1.22, r * 0.15, 0, 0, TAU);
  ctx.fill();

  // Rear post and two splayed legs.
  ctx.strokeStyle = COLORS.wood;
  ctx.lineWidth = Math.max(3, r * 0.055);
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(cx, cy + r * 0.82);
  ctx.lineTo(cx, groundY);
  ctx.moveTo(cx - r * 0.52, cy + r * 0.8);
  ctx.lineTo(cx - r * 0.7, groundY);
  ctx.moveTo(cx + r * 0.52, cy + r * 0.8);
  ctx.lineTo(cx + r * 0.7, groundY);
  ctx.stroke();

  ctx.strokeStyle = 'rgba(255, 226, 178, 0.28)';
  ctx.lineWidth = Math.max(1, r * 0.018);
  ctx.beginPath();
  ctx.moveTo(cx - r * 0.5, cy + r * 0.84);
  ctx.lineTo(cx - r * 0.68, groundY);
  ctx.moveTo(cx + r * 0.5, cy + r * 0.84);
  ctx.lineTo(cx + r * 0.68, groundY);
  ctx.stroke();

  // Cross brace.
  ctx.strokeStyle = 'rgba(70, 44, 22, 0.85)';
  ctx.lineWidth = Math.max(2, r * 0.035);
  ctx.beginPath();
  ctx.moveTo(cx - r * 0.58, cy + r * 0.98);
  ctx.lineTo(cx + r * 0.58, cy + r * 0.98);
  ctx.stroke();
  ctx.restore();
}

function drawBackstop(ctx: CanvasRenderingContext2D, layout: ArcheryLayout): void {
  const { targetCx: cx, targetCy: cy, targetR: r } = layout;
  const backR = r * 1.1;
  ctx.save();
  const straw = ctx.createRadialGradient(cx - r * 0.25, cy - r * 0.3, r * 0.1, cx, cy, backR);
  straw.addColorStop(0, '#dcc088');
  straw.addColorStop(0.6, COLORS.straw);
  straw.addColorStop(1, '#ac874e');
  ctx.fillStyle = straw;
  ctx.beginPath();
  ctx.arc(cx, cy, backR, 0, TAU);
  ctx.fill();

  ctx.strokeStyle = 'rgba(255, 236, 196, 0.4)';
  ctx.lineWidth = Math.max(1, r * 0.012);
  for (let i = 0; i < 56; i += 1) {
    const angle = (i / 56) * TAU + (noise(i + 5) - 0.5) * 0.04;
    const inner = backR * (0.93 + noise(i + 21) * 0.03);
    const outer = backR * (1.02 + noise(i + 37) * 0.05);
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(angle) * inner, cy + Math.sin(angle) * inner);
    ctx.lineTo(cx + Math.cos(angle) * outer, cy + Math.sin(angle) * outer);
    ctx.stroke();
  }

  ctx.strokeStyle = 'rgba(90, 62, 28, 0.6)';
  ctx.lineWidth = Math.max(1.5, r * 0.02);
  ctx.beginPath();
  ctx.arc(cx, cy, backR, 0, TAU);
  ctx.stroke();
  ctx.restore();
}

function drawFace(ctx: CanvasRenderingContext2D, layout: ArcheryLayout): void {
  const { targetCx: cx, targetCy: cy, targetR: r } = layout;
  ctx.save();

  // Drop shadow under the face.
  ctx.fillStyle = 'rgba(40, 26, 10, 0.22)';
  ctx.beginPath();
  ctx.arc(cx + r * 0.02, cy + r * 0.05, r, 0, TAU);
  ctx.fill();

  const bands = [
    { radius: 1, color: COLORS.cream },
    { radius: 0.8, color: COLORS.charcoal },
    { radius: 0.6, color: COLORS.blue },
    { radius: 0.4, color: COLORS.red },
    { radius: 0.2, color: COLORS.gold },
  ];
  for (const band of bands) {
    ctx.fillStyle = band.color;
    ctx.beginPath();
    ctx.arc(cx, cy, r * band.radius, 0, TAU);
    ctx.fill();
  }

  // Ring separators every tenth of the radius.
  ctx.strokeStyle = 'rgba(22, 28, 34, 0.3)';
  ctx.lineWidth = Math.max(1, r * 0.006);
  for (let i = 1; i < 10; i += 1) {
    ctx.beginPath();
    ctx.arc(cx, cy, (r * i) / 10, 0, TAU);
    ctx.stroke();
  }

  // Bullseye cross.
  ctx.strokeStyle = 'rgba(90, 62, 18, 0.32)';
  ctx.lineWidth = Math.max(1, r * 0.008);
  const bull = r * 0.055;
  ctx.beginPath();
  ctx.moveTo(cx - bull, cy);
  ctx.lineTo(cx + bull, cy);
  ctx.moveTo(cx, cy - bull);
  ctx.lineTo(cx, cy + bull);
  ctx.stroke();

  // Sheen across the upper-left of the face.
  const sheen = ctx.createLinearGradient(cx - r, cy - r, cx + r * 0.4, cy + r * 0.5);
  sheen.addColorStop(0, 'rgba(255, 255, 255, 0.22)');
  sheen.addColorStop(0.55, 'rgba(255, 255, 255, 0.03)');
  sheen.addColorStop(1, 'rgba(255, 255, 255, 0)');
  ctx.fillStyle = sheen;
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, TAU);
  ctx.fill();

  // Cream rim.
  ctx.strokeStyle = 'rgba(255, 250, 235, 0.85)';
  ctx.lineWidth = Math.max(2, r * 0.028);
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, TAU);
  ctx.stroke();
  ctx.strokeStyle = 'rgba(80, 52, 22, 0.35)';
  ctx.lineWidth = Math.max(1, r * 0.01);
  ctx.beginPath();
  ctx.arc(cx, cy, r * 1.028, 0, TAU);
  ctx.stroke();
  ctx.restore();
}

function drawHitMarkers(
  ctx: CanvasRenderingContext2D,
  layout: ArcheryLayout,
  engine: ArcheryEngine,
  visual: VisualState,
): void {
  const { targetR: r } = layout;
  const hits = engine.landedHits;
  ctx.save();
  for (let i = 0; i < hits.length; i += 1) {
    const hit = hits[i]!;
    if (hit.score <= 0) continue;
    const point = faceToScreen(layout, hit.faceX, hit.faceY);
    const last = i === hits.length - 1;
    const shaft = clamp(r * 0.07, 5, 13) * (last ? 1.15 : 1);
    ctx.strokeStyle = 'rgba(24, 20, 16, 0.85)';
    ctx.lineWidth = last ? 2 : 1.5;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(point.x + shaft * 0.75, point.y + shaft * 0.75);
    ctx.lineTo(point.x, point.y);
    ctx.stroke();

    ctx.fillStyle = markerColor(hit.ring);
    ctx.beginPath();
    ctx.moveTo(point.x + shaft * 0.75, point.y + shaft * 0.75);
    ctx.lineTo(point.x + shaft * 0.95, point.y + shaft * 0.5);
    ctx.lineTo(point.x + shaft * 0.55, point.y + shaft * 0.35);
    ctx.closePath();
    ctx.fill();

    ctx.fillStyle = '#fff7e0';
    ctx.beginPath();
    ctx.arc(point.x, point.y, Math.max(1.4, r * 0.014), 0, TAU);
    ctx.fill();
  }

  const lastHit = engine.lastHit;
  if (lastHit && lastHit.score > 0 && visual.flash > 0) {
    const point = faceToScreen(layout, lastHit.faceX, lastHit.faceY);
    const pulse = 1 + (1 - visual.flash) * 2.4;
    ctx.globalAlpha = clamp(visual.flash, 0, 1);
    ctx.strokeStyle = lastHit.ring >= 10 ? COLORS.gold : 'rgba(255, 250, 236, 0.9)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(point.x, point.y, Math.max(6, r * 0.08) * pulse, 0, TAU);
    ctx.stroke();
  }
  ctx.restore();
}

function drawPennant(
  ctx: CanvasRenderingContext2D,
  layout: ArcheryLayout,
  visual: VisualState,
): void {
  const { targetCx: cx, targetR: r, targetGroundY: groundY } = layout;
  let poleX = cx - r * 1.42;
  if (poleX < 18) poleX = cx + r * 1.42;
  if (poleX > layout.w - 14) return;
  const poleTop = groundY - r * 2.15;
  const strength = clamp(Math.abs(visual.wind) / 1.9, 0, 1);
  const dir = visual.wind >= 0 ? 1 : -1;
  const wave = visual.reducedMotion ? 0 : Math.sin(visual.timeMs / 190) * 6;

  ctx.save();
  ctx.strokeStyle = '#6d4b2c';
  ctx.lineWidth = Math.max(1.6, r * 0.024);
  ctx.beginPath();
  ctx.moveTo(poleX, groundY);
  ctx.lineTo(poleX, poleTop);
  ctx.stroke();
  ctx.fillStyle = COLORS.gold;
  ctx.beginPath();
  ctx.arc(poleX, poleTop - 2, Math.max(2, r * 0.03), 0, TAU);
  ctx.fill();

  const length = r * (0.34 + strength * 0.34);
  ctx.fillStyle = strength > 0.66 ? '#e2574a' : strength > 0.33 ? '#f0a53a' : '#f2d27a';
  ctx.beginPath();
  ctx.moveTo(poleX, poleTop + 2);
  ctx.quadraticCurveTo(
    poleX + dir * length * 0.55,
    poleTop + 5 + wave,
    poleX + dir * length,
    poleTop + 6 + wave * 1.3,
  );
  ctx.lineTo(poleX + dir * length * 0.7, poleTop + 15 + wave * 0.7);
  ctx.quadraticCurveTo(poleX + dir * length * 0.3, poleTop + 14, poleX, poleTop + 17);
  ctx.closePath();
  ctx.fill();

  ctx.fillStyle = 'rgba(255, 255, 255, 0.22)';
  ctx.beginPath();
  ctx.arc(poleX, groundY, r * 0.05, 0, TAU);
  ctx.fill();
  ctx.restore();
}

function drawTarget(
  ctx: CanvasRenderingContext2D,
  layout: ArcheryLayout,
  engine: ArcheryEngine,
  visual: VisualState,
): void {
  drawTargetStand(ctx, layout);
  drawBackstop(ctx, layout);
  drawFace(ctx, layout);
  drawHitMarkers(ctx, layout, engine, visual);
  drawPennant(ctx, layout, visual);

  if (visual.flash > 0) {
    const { targetCx: cx, targetCy: cy, targetR: r } = layout;
    const glow = ctx.createRadialGradient(cx, cy, r * 0.2, cx, cy, r * 1.6);
    glow.addColorStop(0, `rgba(255, 231, 154, ${0.32 * visual.flash})`);
    glow.addColorStop(0.6, `rgba(255, 231, 154, ${0.12 * visual.flash})`);
    glow.addColorStop(1, 'rgba(255, 231, 154, 0)');
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.arc(cx, cy, r * 1.6, 0, TAU);
    ctx.fill();
  }
}

const ARCHER_HEIGHT_UNITS = 180;
const BOW_HAND_X = 61.2;
const BOW_HAND_Y = -155;

function drawArcher(
  ctx: CanvasRenderingContext2D,
  layout: ArcheryLayout,
  engine: ArcheryEngine,
  visual: VisualState,
): void {
  const s = layout.archerHeight / ARCHER_HEIGHT_UNITS;
  if (s <= 0) return;
  const power = engine.power;
  const drawing = engine.drawing;
  const shooting = engine.status === 'shooting' && engine.flight !== null;
  const pull = drawing ? 8 + power * 30 : 3;
  const nockX = BOW_HAND_X - pull;
  const bob = visual.reducedMotion ? 0 : Math.sin(visual.timeMs / 820) * 1.1;

  ctx.save();
  ctx.translate(layout.archerX, layout.archerFeetY);
  ctx.scale(s, s);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  // Ground shadow.
  ctx.fillStyle = 'rgba(14, 32, 16, 0.3)';
  ctx.beginPath();
  ctx.ellipse(0, 2, 36, 6.5, 0, 0, TAU);
  ctx.fill();

  // Legs and boots.
  ctx.strokeStyle = COLORS.pants;
  ctx.lineWidth = 14;
  ctx.beginPath();
  ctx.moveTo(-6, -82);
  ctx.lineTo(-13, -46);
  ctx.lineTo(-19, -6);
  ctx.moveTo(9, -82);
  ctx.lineTo(18, -44);
  ctx.lineTo(17, -6);
  ctx.stroke();
  ctx.fillStyle = '#3b2c1e';
  roundRectPath(ctx, -27, -9, 18, 9, 4);
  ctx.fill();
  roundRectPath(ctx, 9, -9, 18, 9, 4);
  ctx.fill();

  ctx.save();
  ctx.translate(0, bob);

  // Quiver behind the shoulder.
  ctx.save();
  ctx.translate(-30, -118);
  ctx.rotate(-0.32);
  ctx.fillStyle = '#79512d';
  roundRectPath(ctx, -9, -30, 18, 58, 7);
  ctx.fill();
  ctx.strokeStyle = '#51341c';
  ctx.lineWidth = 2;
  ctx.stroke();
  for (let i = 0; i < 3; i += 1) {
    const ax = -5 + i * 5;
    ctx.strokeStyle = '#4a3520';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(ax, -30);
    ctx.lineTo(ax + 2, -52);
    ctx.stroke();
    ctx.fillStyle = i === 1 ? COLORS.red : '#f0e6cf';
    ctx.beginPath();
    ctx.moveTo(ax + 2, -52);
    ctx.lineTo(ax + 8, -48);
    ctx.lineTo(ax + 2, -44);
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();

  // Torso: layered green jacket with a leather belt.
  ctx.fillStyle = COLORS.jacket;
  roundRectPath(ctx, -23, -148, 46, 72, 16);
  ctx.fill();
  ctx.fillStyle = COLORS.jacketLight;
  ctx.beginPath();
  ctx.moveTo(4, -145);
  ctx.quadraticCurveTo(24, -132, 20, -80);
  ctx.lineTo(6, -80);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = '#2f472f';
  ctx.lineWidth = 1.4;
  ctx.beginPath();
  ctx.moveTo(0, -146);
  ctx.lineTo(2, -82);
  ctx.stroke();
  ctx.fillStyle = '#7c512c';
  roundRectPath(ctx, -23, -92, 46, 11, 4);
  ctx.fill();
  ctx.fillStyle = COLORS.gold;
  roundRectPath(ctx, 2, -91, 7, 9, 2);
  ctx.fill();
  // Quiver strap over the shoulder.
  ctx.strokeStyle = 'rgba(74, 50, 28, 0.85)';
  ctx.lineWidth = 5;
  ctx.beginPath();
  ctx.moveTo(-18, -140);
  ctx.lineTo(18, -96);
  ctx.stroke();
  ctx.strokeStyle = 'rgba(214, 176, 112, 0.35)';
  ctx.lineWidth = 1.4;
  ctx.beginPath();
  ctx.moveTo(-16, -139);
  ctx.lineTo(16, -99);
  ctx.stroke();
  // Hood collar.
  ctx.fillStyle = '#4b3a26';
  ctx.beginPath();
  ctx.moveTo(-20, -145);
  ctx.quadraticCurveTo(-4, -160, 16, -146);
  ctx.quadraticCurveTo(4, -138, -20, -145);
  ctx.closePath();
  ctx.fill();

  // Head with a leather hood.
  ctx.fillStyle = COLORS.hood;
  ctx.beginPath();
  ctx.arc(3, -166, 18, 0, TAU);
  ctx.fill();
  ctx.beginPath();
  ctx.moveTo(-13, -160);
  ctx.quadraticCurveTo(-4, -186, 16, -180);
  ctx.quadraticCurveTo(26, -170, 18, -156);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = COLORS.skin;
  ctx.beginPath();
  ctx.ellipse(12, -164, 8.5, 10.5, -0.2, 0, TAU);
  ctx.fill();
  ctx.fillStyle = '#3a2a1c';
  ctx.beginPath();
  ctx.arc(16, -168, 1.4, 0, TAU);
  ctx.fill();
  ctx.fillStyle = '#b98658';
  ctx.beginPath();
  ctx.moveTo(20, -164);
  ctx.lineTo(24, -161);
  ctx.lineTo(19, -159);
  ctx.closePath();
  ctx.fill();

  // Drawing arm: shoulder → elbow → string hand.
  ctx.strokeStyle = COLORS.jacketLight;
  ctx.lineWidth = 10;
  ctx.beginPath();
  ctx.moveTo(-6, -136);
  ctx.quadraticCurveTo(nockX + 22, -132, nockX, -155);
  ctx.stroke();
  ctx.strokeStyle = COLORS.skin;
  ctx.lineWidth = 7;
  ctx.beginPath();
  ctx.moveTo(nockX + 7, -148);
  ctx.lineTo(nockX, -155);
  ctx.stroke();

  // Bow arm reaching forward.
  ctx.strokeStyle = COLORS.jacket;
  ctx.lineWidth = 11;
  ctx.beginPath();
  ctx.moveTo(14, -137);
  ctx.quadraticCurveTo(42, -146, BOW_HAND_X - 2, -155);
  ctx.stroke();
  ctx.strokeStyle = '#2f472f';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(28, -139);
  ctx.lineTo(44, -149);
  ctx.stroke();

  // Recurve bow.
  const topTipY = BOW_HAND_Y - 78;
  const bottomTipY = BOW_HAND_Y + 78;
  ctx.strokeStyle = '#412a16';
  ctx.lineWidth = 5.4;
  ctx.beginPath();
  ctx.moveTo(BOW_HAND_X - 2, topTipY);
  ctx.quadraticCurveTo(BOW_HAND_X + 17, BOW_HAND_Y - 42, BOW_HAND_X + 2, BOW_HAND_Y);
  ctx.quadraticCurveTo(BOW_HAND_X + 17, BOW_HAND_Y + 42, BOW_HAND_X - 2, bottomTipY);
  ctx.stroke();
  ctx.strokeStyle = '#9a672f';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(BOW_HAND_X - 2, topTipY);
  ctx.quadraticCurveTo(BOW_HAND_X + 13, BOW_HAND_Y - 42, BOW_HAND_X + 1, BOW_HAND_Y);
  ctx.quadraticCurveTo(BOW_HAND_X + 13, BOW_HAND_Y + 42, BOW_HAND_X - 2, bottomTipY);
  ctx.stroke();
  ctx.fillStyle = '#4b3320';
  roundRectPath(ctx, BOW_HAND_X - 4, BOW_HAND_Y - 10, 8, 20, 3);
  ctx.fill();

  // Bowstring.
  ctx.strokeStyle = 'rgba(248, 244, 232, 0.88)';
  ctx.lineWidth = 1.3;
  ctx.beginPath();
  ctx.moveTo(BOW_HAND_X - 2, topTipY);
  ctx.lineTo(nockX, BOW_HAND_Y);
  ctx.lineTo(BOW_HAND_X - 2, bottomTipY);
  ctx.stroke();

  // Nocked arrow while aiming.
  if (engine.status === 'aiming') {
    const tipX = BOW_HAND_X + 44;
    ctx.strokeStyle = '#3a2a18';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(nockX, BOW_HAND_Y);
    ctx.lineTo(tipX, BOW_HAND_Y);
    ctx.stroke();
    ctx.fillStyle = '#cdd6df';
    ctx.beginPath();
    ctx.moveTo(tipX, BOW_HAND_Y);
    ctx.lineTo(tipX - 9, BOW_HAND_Y - 4.2);
    ctx.lineTo(tipX - 9, BOW_HAND_Y + 4.2);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = COLORS.red;
    ctx.beginPath();
    ctx.moveTo(nockX + 4, BOW_HAND_Y);
    ctx.lineTo(nockX + 13, BOW_HAND_Y - 5);
    ctx.lineTo(nockX + 13, BOW_HAND_Y);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = COLORS.cream;
    ctx.beginPath();
    ctx.moveTo(nockX + 4, BOW_HAND_Y);
    ctx.lineTo(nockX + 13, BOW_HAND_Y + 5);
    ctx.lineTo(nockX + 13, BOW_HAND_Y);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = COLORS.skin;
    ctx.beginPath();
    ctx.arc(nockX - 1, BOW_HAND_Y, 4, 0, TAU);
    ctx.fill();
  }

  // Bow hand on the grip.
  ctx.fillStyle = COLORS.skin;
  ctx.beginPath();
  ctx.arc(BOW_HAND_X, BOW_HAND_Y, 5, 0, TAU);
  ctx.fill();
  ctx.strokeStyle = '#7c512c';
  ctx.lineWidth = 1.4;
  ctx.beginPath();
  ctx.arc(BOW_HAND_X, BOW_HAND_Y, 5, 0, TAU);
  ctx.stroke();

  if (drawing) {
    ctx.globalAlpha = 0.5 + power * 0.4;
    ctx.strokeStyle = COLORS.gold;
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.arc(nockX, BOW_HAND_Y, 13 + power * 5, -0.9, 0.9);
    ctx.stroke();
    ctx.globalAlpha = 1;
  }
  if (shooting) {
    ctx.strokeStyle = 'rgba(255, 241, 200, 0.5)';
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.arc(BOW_HAND_X + 8, BOW_HAND_Y, 10, -1.1, 0.4);
    ctx.stroke();
  }

  ctx.restore();
  ctx.restore();
}

function drawFlight(
  ctx: CanvasRenderingContext2D,
  layout: ArcheryLayout,
  engine: ArcheryEngine,
): void {
  const flight = engine.flight;
  if (!flight || flight.points.length < 2) return;
  const points = flight.points;
  const screen = points.map((point) => worldToScreen(layout, point));

  ctx.save();
  // Wide glow under the trail.
  ctx.strokeStyle = 'rgba(255, 239, 195, 0.22)';
  ctx.lineWidth = 4;
  ctx.lineJoin = 'round';
  ctx.beginPath();
  ctx.moveTo(screen[0]!.x, screen[0]!.y);
  for (let i = 1; i < screen.length; i += 1) ctx.lineTo(screen[i]!.x, screen[i]!.y);
  ctx.stroke();

  // Tapered trail: fade older segments.
  const start = Math.max(0, screen.length - 70);
  for (let i = start + 1; i < screen.length; i += 1) {
    const alpha = ((i - start) / (screen.length - start)) * 0.5;
    ctx.strokeStyle = `rgba(255, 248, 226, ${alpha})`;
    ctx.lineWidth = 1.3;
    ctx.beginPath();
    ctx.moveTo(screen[i - 1]!.x, screen[i - 1]!.y);
    ctx.lineTo(screen[i]!.x, screen[i]!.y);
    ctx.stroke();
  }

  const tip = screen[screen.length - 1]!;
  const before = screen[Math.max(0, screen.length - 5)]!;
  const angle = Math.atan2(tip.y - before.y, tip.x - before.x);
  const size = clamp(layout.targetR * 0.12, 9, 20);
  ctx.translate(tip.x, tip.y);
  ctx.rotate(angle);
  ctx.strokeStyle = '#3a2a18';
  ctx.lineWidth = Math.max(1.4, size * 0.1);
  ctx.beginPath();
  ctx.moveTo(-size, 0);
  ctx.lineTo(size * 0.55, 0);
  ctx.stroke();
  ctx.fillStyle = '#d7e0e8';
  ctx.beginPath();
  ctx.moveTo(size * 0.55, 0);
  ctx.lineTo(size * 0.24, -size * 0.18);
  ctx.lineTo(size * 0.24, size * 0.18);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = COLORS.red;
  ctx.beginPath();
  ctx.moveTo(-size, 0);
  ctx.lineTo(-size * (1 - 0.3), -size * 0.2);
  ctx.lineTo(-size * 0.42, 0);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = COLORS.cream;
  ctx.beginPath();
  ctx.moveTo(-size, 0);
  ctx.lineTo(-size * (1 - 0.3), size * 0.2);
  ctx.lineTo(-size * 0.42, 0);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

function drawAim(
  ctx: CanvasRenderingContext2D,
  layout: ArcheryLayout,
  engine: ArcheryEngine,
  visual: VisualState,
): void {
  if (engine.status !== 'aiming') return;
  const point = faceToScreen(layout, engine.aim.x, engine.aim.y);
  const radius = clamp(layout.targetR * 0.08, 5, 15);
  const drawing = engine.drawing;
  const power = engine.power;
  const shaky = drawing && engine.stability < 0.62;
  const outside = Math.hypot(engine.aim.x, engine.aim.y) >= 1;

  ctx.save();
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.24)';
  ctx.lineWidth = 1;
  ctx.setLineDash([3, 6]);
  ctx.beginPath();
  ctx.moveTo(layout.bowX, layout.bowY);
  ctx.lineTo(point.x, point.y);
  ctx.stroke();
  ctx.setLineDash([]);

  const accent = outside ? COLORS.danger : shaky ? '#fbbf24' : COLORS.gold;

  // Draw power ring.
  if (drawing) {
    ctx.strokeStyle = 'rgba(8, 16, 28, 0.55)';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(point.x, point.y, radius + 5, 0, TAU);
    ctx.stroke();
    ctx.strokeStyle = accent;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(point.x, point.y, radius + 5, -Math.PI / 2, -Math.PI / 2 + power * TAU);
    ctx.stroke();
  }

  ctx.strokeStyle = 'rgba(10, 18, 28, 0.85)';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.arc(point.x, point.y, radius, 0, TAU);
  ctx.stroke();
  ctx.strokeStyle = 'rgba(255, 250, 238, 0.92)';
  ctx.lineWidth = 1.4;
  ctx.beginPath();
  ctx.arc(point.x, point.y, radius, 0, TAU);
  ctx.stroke();

  ctx.strokeStyle = accent;
  ctx.lineWidth = 1.6;
  const tick = radius + 4;
  for (let i = 0; i < 4; i += 1) {
    const angle = (i / 4) * TAU + Math.PI / 4;
    ctx.beginPath();
    ctx.moveTo(point.x + Math.cos(angle) * tick, point.y + Math.sin(angle) * tick);
    ctx.lineTo(point.x + Math.cos(angle) * (tick + 4), point.y + Math.sin(angle) * (tick + 4));
    ctx.stroke();
  }
  ctx.fillStyle = accent;
  ctx.beginPath();
  ctx.arc(point.x, point.y, 1.8, 0, TAU);
  ctx.fill();

  if (drawing) {
    const label = shaky ? '手抖了' : power >= 0.98 ? '满弓' : `力度 ${Math.round(power * 100)}%`;
    fitText(
      ctx,
      label,
      point.x,
      point.y - radius - 12,
      layout.targetR * 1.2,
      Math.max(9, Math.min(12, layout.targetR * 0.11)),
      700,
      shaky ? '#fca5a5' : COLORS.gold,
    );
  }

  if (visual.flash > 0.5) {
    ctx.globalAlpha = (visual.flash - 0.5) * 2;
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.6)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.arc(point.x, point.y, radius + 9, 0, TAU);
    ctx.stroke();
  }
  ctx.restore();
}

function drawParticles(
  ctx: CanvasRenderingContext2D,
  layout: ArcheryLayout,
  visual: VisualState,
): void {
  if (visual.particles.length === 0) return;
  ctx.save();
  for (const particle of visual.particles) {
    const alpha = clamp(particle.life / particle.maxLife, 0, 1);
    const point = faceToScreen(layout, particle.x, particle.y);
    ctx.globalAlpha = alpha;
    ctx.fillStyle = particle.color;
    ctx.beginPath();
    ctx.arc(point.x, point.y, Math.max(1, particle.size * layout.targetR), 0, TAU);
    ctx.fill();
  }
  ctx.restore();
}

function drawFloaters(
  ctx: CanvasRenderingContext2D,
  layout: ArcheryLayout,
  visual: VisualState,
): void {
  if (visual.floaters.length === 0) return;
  ctx.save();
  for (const floater of visual.floaters) {
    const alpha = clamp(floater.life / floater.maxLife, 0, 1);
    const point = faceToScreen(layout, floater.x, floater.y);
    const size = Math.max(12, Math.min(22, layout.targetR * 0.17));
    ctx.globalAlpha = alpha;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = `800 ${size}px ${FONT_FAMILY}`;
    ctx.lineWidth = 3;
    ctx.strokeStyle = 'rgba(8, 16, 28, 0.8)';
    ctx.strokeText(floater.text, point.x, point.y);
    ctx.fillStyle = floater.color;
    ctx.fillText(floater.text, point.x, point.y);
  }
  ctx.restore();
}

function drawHudCard(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
): void {
  const radius = Math.min(12, h * 0.3);
  roundRectPath(ctx, x, y, w, h, radius);
  ctx.fillStyle = COLORS.card;
  ctx.fill();
  ctx.strokeStyle = COLORS.line;
  ctx.lineWidth = 1;
  ctx.stroke();
}

function drawArrowPip(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  size: number,
  filled: boolean,
): void {
  ctx.save();
  const color = filled ? COLORS.gold : 'rgba(159, 176, 196, 0.32)';
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = Math.max(1.4, size * 0.34);
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(x - size, y);
  ctx.lineTo(x + size * 0.35, y);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(x + size * 1.15, y);
  ctx.lineTo(x + size * 0.25, y - size * 0.62);
  ctx.lineTo(x + size * 0.25, y + size * 0.62);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

function drawWindChevron(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  size: number,
  direction: number,
  alpha: number,
): void {
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.strokeStyle = COLORS.gold;
  ctx.lineWidth = Math.max(1.6, size * 0.17);
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(x - direction * size * 0.45, y - size);
  ctx.lineTo(x + direction * size * 0.45, y);
  ctx.lineTo(x - direction * size * 0.45, y + size);
  ctx.stroke();
  ctx.restore();
}

function drawHud(
  ctx: CanvasRenderingContext2D,
  layout: ArcheryLayout,
  engine: ArcheryEngine,
  visual: VisualState,
): void {
  const { hudX, hudY, hudW, hudH } = layout;
  const compact = layout.w < 420;
  const inset = compact ? 7 : 9;
  const gap = compact ? 5 : 7;
  const innerW = hudW - inset * 2;
  const w1 = Math.round(innerW * 0.3);
  const w3 = Math.round(innerW * 0.3);
  const w2 = innerW - w1 - w3 - gap * 2;
  const x1 = hudX + inset;
  const x2 = x1 + w1 + gap;
  const x3 = x2 + w2 + gap;

  drawHudCard(ctx, x1, hudY, w1, hudH);
  drawHudCard(ctx, x2, hudY, w2, hudH);
  drawHudCard(ctx, x3, hudY, w3, hudH);

  const small = Math.max(9, Math.min(10.5, hudH * 0.19));
  const big = Math.max(17, Math.min(27, hudH * 0.46));

  ctx.save();
  ctx.textBaseline = 'middle';

  // Score.
  fitText(ctx, '总分', x1 + 9, hudY + small + 3, w1 - 18, small, 600, COLORS.muted, 'left');
  fitText(
    ctx,
    String(engine.totalScore),
    x1 + 9,
    hudY + hudH - big * 0.52,
    w1 - 18,
    big,
    900,
    COLORS.white,
    'left',
  );
  fitText(
    ctx,
    `最高 ${visual.bestScore}`,
    x1 + w1 - 9,
    hudY + small + 3,
    w1 * 0.55,
    Math.max(8, small - 1),
    600,
    'rgba(244, 201, 93, 0.82)',
    'right',
  );

  // Quiver pips.
  fitText(
    ctx,
    `第 ${engine.arrowNumber} 箭`,
    x2 + 9,
    hudY + small + 3,
    w2 - 18,
    small,
    600,
    COLORS.muted,
    'left',
  );
  fitText(
    ctx,
    `${engine.arrowsRemaining}/${engine.arrowsPerRound}`,
    x2 + w2 - 9,
    hudY + small + 3,
    w2 * 0.5,
    small,
    800,
    COLORS.white,
    'right',
  );
  const pips = engine.arrowsPerRound;
  const pipArea = w2 - 18;
  const step = Math.min(17, pipArea / Math.max(1, pips));
  const pipSize = Math.min(6.4, step * 0.38);
  const pipStart = x2 + 9 + step / 2;
  const pipY = hudY + hudH - Math.max(11, hudH * 0.22);
  for (let i = 0; i < pips; i += 1) {
    drawArrowPip(ctx, pipStart + i * step, pipY, pipSize, i < engine.arrowsRemaining);
  }

  // Wind.
  const wind = engine.wind;
  const strength = Math.abs(wind);
  const direction = wind >= 0 ? 1 : -1;
  fitText(
    ctx,
    strength < 0.05 ? '无风' : '侧风',
    x3 + 9,
    hudY + small + 3,
    w3 - 18,
    small,
    600,
    COLORS.muted,
    'left',
  );
  fitText(
    ctx,
    strength.toFixed(1),
    x3 + 9,
    hudY + hudH - big * 0.5,
    w3 * 0.52,
    Math.max(15, big * 0.85),
    900,
    strength > 1.3 ? '#fca5a5' : COLORS.white,
    'left',
  );
  if (strength >= 0.05) {
    const level = clamp(Math.ceil(strength / 0.7), 1, 3);
    const chevronSize = Math.max(4, Math.min(7, hudH * 0.12));
    const baseX = x3 + w3 - 12;
    for (let i = 0; i < 3; i += 1) {
      drawWindChevron(
        ctx,
        baseX - i * chevronSize * 1.5,
        hudY + hudH * 0.62,
        chevronSize,
        direction,
        i < level ? 0.95 : 0.22,
      );
    }
  }
  ctx.restore();
}

function drawPowerGauge(
  ctx: CanvasRenderingContext2D,
  layout: ArcheryLayout,
  engine: ArcheryEngine,
): void {
  const { powerX: x, powerY: y, powerW: w, powerH: h } = layout;
  const power = engine.power;
  const drawing = engine.drawing;
  const shaky = drawing && engine.stability < 0.62;

  ctx.save();
  ctx.textBaseline = 'middle';
  fitText(
    ctx,
    '拉弓',
    x + w / 2,
    y - 12,
    w + 22,
    Math.max(8, Math.min(10, h * 0.06)),
    700,
    'rgba(240, 246, 255, 0.7)',
  );

  const radius = w / 2;
  roundRectPath(ctx, x, y, w, h, radius);
  ctx.fillStyle = 'rgba(6, 14, 24, 0.55)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.2)';
  ctx.lineWidth = 1;
  ctx.stroke();

  // Steady band.
  const bandTop = y + h * (1 - 0.92);
  const bandBottom = y + h * (1 - 0.55);
  ctx.fillStyle = 'rgba(110, 231, 183, 0.22)';
  roundRectPath(ctx, x + 2, bandTop, w - 4, bandBottom - bandTop, radius * 0.6);
  ctx.fill();
  ctx.strokeStyle = 'rgba(110, 231, 183, 0.4)';
  ctx.lineWidth = 1;
  ctx.stroke();

  if (power > 0) {
    const fillTop = y + h * (1 - power);
    const fill = ctx.createLinearGradient(0, y + h, 0, y);
    fill.addColorStop(0, shaky ? '#f87171' : '#eab308');
    fill.addColorStop(0.6, shaky ? '#fca5a5' : COLORS.gold);
    fill.addColorStop(1, shaky ? '#fecaca' : '#fde68a');
    ctx.fillStyle = fill;
    roundRectPath(ctx, x + 2, fillTop, w - 4, y + h - fillTop - 2, radius * 0.6);
    ctx.fill();
    ctx.strokeStyle = shaky ? COLORS.danger : 'rgba(20, 32, 46, 0.55)';
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(x - 3, fillTop);
    ctx.lineTo(x + w + 3, fillTop);
    ctx.stroke();
  }

  // Ticks at 25 / 50 / 75 / 100 percent.
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.22)';
  ctx.lineWidth = 1;
  for (let i = 0; i < 4; i += 1) {
    const ty = y + h * (1 - (i + 1) / 4);
    ctx.beginPath();
    ctx.moveTo(x + w - 1, ty);
    ctx.lineTo(x + w + 3, ty);
    ctx.stroke();
  }

  if (drawing) {
    const label = shaky ? '手抖' : `${Math.round(power * 100)}%`;
    fitText(
      ctx,
      label,
      x + w / 2,
      y + h + 13,
      w + 30,
      Math.max(8, Math.min(10, h * 0.055)),
      800,
      shaky ? COLORS.danger : COLORS.gold,
    );
  } else {
    fitText(
      ctx,
      '按住',
      x + w / 2,
      y + h + 13,
      w + 30,
      Math.max(8, Math.min(9.5, h * 0.052)),
      600,
      'rgba(207, 220, 235, 0.6)',
    );
  }
  ctx.restore();
}

function drawBanner(
  ctx: CanvasRenderingContext2D,
  layout: ArcheryLayout,
  visual: VisualState,
): void {
  if (visual.bannerMs <= 0 || !visual.bannerText) return;
  const alpha = clamp(visual.bannerMs / 260, 0, 1);
  const size = Math.max(11, Math.min(16, layout.targetR * 0.15));
  const y = layout.hudY + layout.hudH + Math.max(14, layout.targetR * 0.16);
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.font = `800 ${size}px ${FONT_FAMILY}`;
  const textWidth = ctx.measureText(visual.bannerText).width;
  const pillW = Math.min(layout.w - 24, textWidth + 30);
  const pillH = size + 16;
  roundRectPath(ctx, layout.w / 2 - pillW / 2, y - pillH / 2, pillW, pillH, pillH / 2);
  ctx.fillStyle = 'rgba(8, 16, 28, 0.78)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(244, 201, 93, 0.42)';
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = COLORS.gold;
  ctx.fillText(visual.bannerText, layout.w / 2, y + 1);
  ctx.restore();
}

function drawCard(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  accent: string,
): void {
  const radius = Math.min(22, w * 0.07);
  const background = ctx.createLinearGradient(x, y, x, y + h);
  background.addColorStop(0, '#1a2434');
  background.addColorStop(0.55, '#111a27');
  background.addColorStop(1, '#0b111b');
  ctx.save();
  ctx.shadowColor = 'rgba(0, 0, 0, 0.55)';
  ctx.shadowBlur = 28;
  ctx.shadowOffsetY = 14;
  roundRectPath(ctx, x, y, w, h, radius);
  ctx.fillStyle = background;
  ctx.fill();
  ctx.restore();
  ctx.strokeStyle = accent;
  ctx.lineWidth = 1.4;
  roundRectPath(ctx, x, y, w, h, radius);
  ctx.stroke();
}

function drawMiniTarget(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  radius: number,
): void {
  ctx.save();
  const rings = [
    { r: 1, color: COLORS.cream },
    { r: 0.74, color: COLORS.charcoal },
    { r: 0.5, color: COLORS.blue },
    { r: 0.28, color: COLORS.red },
    { r: 0.12, color: COLORS.gold },
  ];
  for (const ring of rings) {
    ctx.fillStyle = ring.color;
    ctx.beginPath();
    ctx.arc(cx, cy, radius * ring.r, 0, TAU);
    ctx.fill();
  }
  ctx.strokeStyle = 'rgba(244, 201, 93, 0.55)';
  ctx.lineWidth = 1.4;
  ctx.beginPath();
  ctx.arc(cx, cy, radius * 1.18, 0, TAU);
  ctx.stroke();
  ctx.restore();
}

function drawStartOverlay(
  ctx: CanvasRenderingContext2D,
  layout: ArcheryLayout,
  visual: VisualState,
): void {
  const { w, h, toolbarH } = layout;
  const compact = w < 420;
  const short = h < 470;
  ctx.fillStyle = 'rgba(5, 12, 20, 0.58)';
  ctx.fillRect(0, 0, w, h);

  const cardW = Math.min(w - 24, 390);
  const cardH = Math.min(short ? 256 : compact ? 274 : 300, h - toolbarH - 16);
  const cardX = (w - cardW) / 2;
  const cardY = toolbarH + Math.max(4, (h - toolbarH - cardH) / 2);
  drawCard(ctx, cardX, cardY, cardW, cardH, 'rgba(244, 201, 93, 0.42)');

  const cx = w / 2;
  const emblemR = compact ? 15 : 17;
  drawMiniTarget(ctx, cx, cardY + (short ? 26 : compact ? 30 : 36), emblemR);

  ctx.textBaseline = 'middle';
  fitText(
    ctx,
    '射箭挑战',
    cx,
    cardY + (short ? 62 : compact ? 70 : 82),
    cardW - 40,
    compact ? 25 : 30,
    900,
    COLORS.white,
  );
  fitText(
    ctx,
    '10 箭 · 40 米靶 · 侧风博弈',
    cx,
    cardY + (short ? 88 : compact ? 98 : 112),
    cardW - 44,
    compact ? 11 : 12.5,
    600,
    '#d5e3f2',
  );
  const bestLine =
    visual.bestScore > 0 ? `历史最佳 ${visual.bestScore} 分` : '还没有纪录，射出第一轮吧';
  fitText(
    ctx,
    bestLine,
    cx,
    cardY + (short ? 110 : compact ? 122 : 136),
    cardW - 48,
    compact ? 10.5 : 11.5,
    700,
    'rgba(244, 201, 93, 0.92)',
  );
  fitText(
    ctx,
    '按住拉弓 · 松手射箭',
    cx,
    cardY + (short ? 132 : compact ? 146 : 162),
    cardW - 44,
    compact ? 10.5 : 11.5,
    600,
    '#cbd8e8',
  );
  fitText(
    ctx,
    '风向会吹偏箭矢，瞄准时往迎风侧带一点',
    cx,
    cardY + (short ? 152 : compact ? 166 : 184),
    cardW - 36,
    compact ? 9.5 : 10.5,
    500,
    COLORS.muted,
  );
  if (!short) {
    fitText(
      ctx,
      '方向键瞄准 · 空格拉弓 · R 重开',
      cx,
      cardY + (compact ? 186 : 206),
      cardW - 40,
      compact ? 9.5 : 10.5,
      500,
      'rgba(159, 176, 196, 0.78)',
    );
  }

  const pillW = Math.min(cardW - 44, compact ? 232 : 260);
  const pillH = compact ? 32 : 36;
  const pillY = cardY + cardH - (compact ? 27 : 31);
  const pulse = visual.reducedMotion ? 0 : 0.5 + 0.5 * Math.sin(visual.timeMs / 330);
  const pill = ctx.createLinearGradient(cx - pillW / 2, 0, cx + pillW / 2, 0);
  pill.addColorStop(0, 'rgba(244, 201, 93, 0.34)');
  pill.addColorStop(1, 'rgba(217, 154, 43, 0.36)');
  roundRectPath(ctx, cx - pillW / 2, pillY - pillH / 2, pillW, pillH, pillH / 2);
  ctx.fillStyle = pill;
  ctx.fill();
  ctx.strokeStyle = `rgba(253, 230, 138, ${0.45 + pulse * 0.3})`;
  ctx.lineWidth = 1.2;
  ctx.stroke();
  fitText(
    ctx,
    '点击 / 空格 开始挑战',
    cx,
    pillY + 1,
    pillW - 18,
    compact ? 12 : 13,
    800,
    '#fff8e1',
  );
}

function drawResultOverlay(
  ctx: CanvasRenderingContext2D,
  layout: ArcheryLayout,
  engine: ArcheryEngine,
  visual: VisualState,
): void {
  const { w, h, toolbarH } = layout;
  const compact = w < 420;
  const short = h < 470;
  const summary = engine.getSummary();
  ctx.fillStyle = 'rgba(5, 12, 20, 0.66)';
  ctx.fillRect(0, 0, w, h);

  const cardW = Math.min(w - 20, 412);
  const cardH = Math.min(short ? 300 : compact ? 310 : 340, h - toolbarH - 12);
  const cardX = (w - cardW) / 2;
  const cardY = toolbarH + Math.max(3, (h - toolbarH - cardH) / 2);
  drawCard(
    ctx,
    cardX,
    cardY,
    cardW,
    cardH,
    visual.newRecord ? 'rgba(244, 201, 93, 0.55)' : 'rgba(125, 185, 224, 0.38)',
  );

  const cx = w / 2;
  ctx.textBaseline = 'middle';
  fitText(ctx, '挑战完成', cx, cardY + 22, cardW - 40, 10.5, 700, COLORS.muted);

  const totalText = String(summary.totalScore);
  const totalSize = compact ? 40 : 48;
  const unitSize = Math.max(12, totalSize * 0.3);
  ctx.save();
  ctx.font = `900 ${totalSize}px ${FONT_FAMILY}`;
  const totalWidth = ctx.measureText(totalText).width;
  ctx.font = `700 ${unitSize}px ${FONT_FAMILY}`;
  const unitWidth = ctx.measureText('分').width;
  const groupLeft = cx - (totalWidth + unitWidth + 5) / 2;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.font = `900 ${totalSize}px ${FONT_FAMILY}`;
  ctx.fillStyle = visual.newRecord ? COLORS.gold : COLORS.white;
  if (visual.newRecord) {
    ctx.shadowColor = 'rgba(244, 201, 93, 0.55)';
    ctx.shadowBlur = 16;
  }
  ctx.fillText(totalText, groupLeft, cardY + 60);
  ctx.shadowBlur = 0;
  ctx.font = `700 ${unitSize}px ${FONT_FAMILY}`;
  ctx.fillStyle = 'rgba(226, 232, 240, 0.7)';
  ctx.fillText('分', groupLeft + totalWidth + 5, cardY + 68);
  ctx.restore();

  if (visual.newRecord) {
    const badgeW = Math.min(cardW - 80, 148);
    const badgeH = 23;
    roundRectPath(ctx, cx - badgeW / 2, cardY + 84, badgeW, badgeH, badgeH / 2);
    ctx.fillStyle = 'rgba(244, 201, 93, 0.16)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(244, 201, 93, 0.6)';
    ctx.lineWidth = 1;
    ctx.stroke();
    fitText(ctx, '新纪录！', cx, cardY + 96, badgeW - 14, 11.5, 800, COLORS.gold);
  } else {
    fitText(
      ctx,
      `历史最佳 ${visual.bestScore} 分`,
      cx,
      cardY + 96,
      cardW - 60,
      11,
      600,
      'rgba(244, 201, 93, 0.8)',
    );
  }

  // Stars and rating.
  const earnedStars = clamp(Math.round(visual.stars), 1, 5);
  const starSize = compact ? 12 : 13;
  const starGap = 6;
  ctx.save();
  ctx.font = `700 ${starSize}px ${FONT_FAMILY}`;
  ctx.textBaseline = 'middle';
  const starWidth = ctx.measureText('★').width;
  const ratingWidth = ctx.measureText(visual.rating).width;
  let starX = cx - (starWidth * 5 + starGap + ratingWidth) / 2;
  ctx.textAlign = 'center';
  for (let i = 0; i < 5; i += 1) {
    ctx.fillStyle = i < earnedStars ? COLORS.gold : 'rgba(159, 176, 196, 0.3)';
    ctx.fillText('★', starX + starWidth / 2, cardY + 122);
    starX += starWidth;
  }
  ctx.textAlign = 'left';
  ctx.fillStyle = COLORS.gold;
  ctx.fillText(visual.rating, starX + starGap, cardY + 122);
  ctx.restore();

  fitText(
    ctx,
    `最佳单箭 ${summary.bestArrow} 分 · 靶心 ${summary.bullseyes} 次`,
    cx,
    cardY + 148,
    cardW - 40,
    compact ? 10.5 : 11.5,
    600,
    '#e2e8f0',
  );
  fitText(
    ctx,
    `命中 ${summary.hits} / ${summary.thrown} · 命中率 ${Math.round(summary.accuracy * 100)}%`,
    cx,
    cardY + 170,
    cardW - 40,
    compact ? 10 : 11,
    500,
    COLORS.muted,
  );

  if (!short && cardW >= 330) {
    fitText(ctx, '每箭得分', cx, cardY + 194, cardW - 40, 9.5, 600, COLORS.muted);
    const scores = engine.landedHits.map((hit) => hit.score);
    const gap = 3;
    const chipW = Math.min(30, (cardW - 56 - gap * (scores.length - 1)) / scores.length);
    const chipH = 22;
    const rowW = scores.length * chipW + (scores.length - 1) * gap;
    let chipX = cx - rowW / 2;
    const chipY = cardY + 206;
    for (const score of scores) {
      roundRectPath(ctx, chipX, chipY, chipW, chipH, 6);
      ctx.fillStyle = score >= 10 ? 'rgba(244, 201, 93, 0.2)' : 'rgba(255, 255, 255, 0.06)';
      ctx.fill();
      ctx.strokeStyle = score >= 10 ? 'rgba(244, 201, 93, 0.45)' : 'rgba(125, 185, 224, 0.2)';
      ctx.lineWidth = 1;
      ctx.stroke();
      fitText(
        ctx,
        score > 0 ? String(score) : '×',
        chipX + chipW / 2,
        chipY + chipH / 2 + 1,
        chipW - 4,
        10,
        700,
        score >= 10 ? COLORS.gold : score > 0 ? '#e2e8f0' : 'rgba(248, 113, 113, 0.85)',
      );
      chipX += chipW + gap;
    }
  }

  const pillW = Math.min(cardW - 44, compact ? 226 : 252);
  const pillH = compact ? 31 : 35;
  const pillY = cardY + cardH - (compact ? 27 : 31);
  roundRectPath(ctx, cx - pillW / 2, pillY - pillH / 2, pillW, pillH, pillH / 2);
  ctx.fillStyle = 'rgba(244, 201, 93, 0.16)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(244, 201, 93, 0.52)';
  ctx.lineWidth = 1;
  ctx.stroke();
  fitText(
    ctx,
    '再来一局 · 点击 / 空格',
    cx,
    pillY + 1,
    pillW - 16,
    compact ? 11.5 : 12.5,
    800,
    '#fff8e1',
  );
}

/** Draws one full frame. The caller clears the canvas and resets the transform. */
export function drawScene(
  ctx: CanvasRenderingContext2D,
  layout: ArcheryLayout,
  engine: ArcheryEngine,
  visual: VisualState,
): void {
  ctx.save();
  ctx.setTransform(layout.dpr, 0, 0, layout.dpr, 0, 0);

  drawSky(ctx, layout, visual);
  drawField(ctx, layout);
  drawTarget(ctx, layout, engine, visual);
  drawArcher(ctx, layout, engine, visual);
  drawFlight(ctx, layout, engine);
  drawAim(ctx, layout, engine, visual);
  drawParticles(ctx, layout, visual);
  drawFloaters(ctx, layout, visual);
  drawPowerGauge(ctx, layout, engine);
  drawHud(ctx, layout, engine, visual);
  drawBanner(ctx, layout, visual);

  if (engine.status === 'idle') drawStartOverlay(ctx, layout, visual);
  else if (engine.status === 'finished') drawResultOverlay(ctx, layout, engine, visual);

  ctx.restore();
}
