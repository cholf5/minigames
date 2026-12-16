/**
 * Canvas renderer for Baseball (棒球打击).
 *
 * Two original camera setups share one palette: a sunset batter view behind home plate
 * (field house, crowd, light towers, pitcher's windup, the batter's back, a broadcast
 * strike-zone overlay and a timing meter) and a wide bird's-eye field view used for the
 * ball's flight after contact (mowing rings, infield diamond, fence arc, landing marker).
 * Everything is Canvas 2D primitives plus Chinese system fonts — no images, no remote
 * assets. `prefers-reduced-motion` drops the twinkle, pulses and most of the trail.
 */

import {
  FENCE_DISTANCE,
  PITCHES_PER_ROUND,
  STRIKE_ZONE,
  TIMING_WINDOWS,
  pitchPosition,
  timingLabel,
  type BaseballEngine,
  type BaseballStatus,
  type PlayResult,
  type Vec3,
} from './engine';

export const FONT_FAMILY =
  'system-ui, "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif';

const TAU = Math.PI * 2;

const COLORS = {
  skyTop: '#140f2e',
  skyMid: '#33224f',
  skyLow: '#7b3f5c',
  skyHorizon: '#e2865a',
  sun: '#ffd9a0',
  cloud: '#f6c6a8',
  stand: '#0e1324',
  standLight: '#1b2440',
  crowd: ['#f2b544', '#e46a58', '#7fb7d8', '#f4e6c8', '#9a86c8'],
  grassFar: '#1f5a3a',
  grassNear: '#0d2a1c',
  stripeA: '#256a44',
  stripeB: '#1b5134',
  warning: '#7a4a2a',
  dirt: '#8d5b36',
  dirtLight: '#a9724a',
  line: '#f4ead8',
  fence: '#dfe6ee',
  wall: '#1d2a3e',
  cream: '#f8f1e2',
  muted: '#a9b8cc',
  gold: '#ffc861',
  goldDeep: '#e09b2d',
  ink: '#0a1020',
  card: 'rgba(8, 13, 24, 0.93)',
  cardSolid: '#101a2c',
  border: 'rgba(255, 255, 255, 0.16)',
  green: '#7ee2a8',
  amber: '#ffc861',
  red: '#ff7a6b',
  blue: '#7cc4ff',
  navy: '#1d2b46',
  jersey: '#243450',
  jerseyTrim: '#f0d9a8',
  skin: '#c98a63',
  skinLight: '#e0a077',
  helmet: '#182338',
  wood: '#c99058',
  woodDark: '#8a5a32',
  ball: '#f7f4ea',
  stitch: '#cf4a3c',
} as const;

export interface Point {
  x: number;
  y: number;
}

export interface BaseballLayout {
  w: number;
  h: number;
  dpr: number;
  toolbarH: number;
  controlsH: number;
  compact: boolean;
  short: boolean;
  contentTop: number;
  contentBottom: number;
  cx: number;
  horizonY: number;
  camBack: number;
  camHeight: number;
  focal: number;
  plateY: number;
  zone: { left: number; right: number; top: number; bottom: number };
  hud: { x: number; y: number; w: number; h: number };
  timing: { x: number; y: number; w: number; h: number };
  batter: { x: number; feetY: number; height: number };
  flight: { cx: number; plateY: number; fenceY: number; halfW: number; fieldH: number };
}

export interface VisualState {
  timeMs: number;
  reducedMotion: boolean;
  bestScore: number;
  longestHit: number;
  newRecord: boolean;
  rating: string;
  stars: number;
  bannerText: string;
  bannerMs: number;
  /** Milliseconds since the last contact, or -1. */
  contactAgeMs: number;
  /** Milliseconds since the last swing, or -1. */
  swingAgeMs: number;
  /** Milliseconds since the last resolved play, or -1. */
  resultAgeMs: number;
  /** 0..1 white camera-cut flash. */
  flash: number;
}

interface Camera {
  back: number;
  height: number;
  focal: number;
  horizon: number;
  cx: number;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function easeOutCubic(t: number): number {
  const p = clamp(t, 0, 1);
  return 1 - Math.pow(1 - p, 3);
}

function easeInOutCubic(t: number): number {
  const p = clamp(t, 0, 1);
  return p < 0.5 ? 4 * p * p * p : 1 - Math.pow(-2 * p + 2, 3) / 2;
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
  align: CanvasTextAlign = 'left',
): number {
  let fontSize = size;
  ctx.textAlign = align;
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = color;
  ctx.font = `${weight} ${fontSize}px ${FONT_FAMILY}`;
  for (let i = 0; i < 12; i += 1) {
    if (ctx.measureText(text).width <= maxWidth || fontSize <= 7) break;
    fontSize -= 0.5;
    ctx.font = `${weight} ${fontSize}px ${FONT_FAMILY}`;
  }
  ctx.fillText(text, x, y);
  return fontSize;
}

function text(
  ctx: CanvasRenderingContext2D,
  value: string,
  x: number,
  y: number,
  size: number,
  weight: number,
  color: string,
  align: CanvasTextAlign = 'left',
): void {
  ctx.textAlign = align;
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = color;
  ctx.font = `${weight} ${size}px ${FONT_FAMILY}`;
  ctx.fillText(value, x, y);
}

function starPath(ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number): void {
  ctx.beginPath();
  for (let i = 0; i < 10; i += 1) {
    const radius = i % 2 === 0 ? r : r * 0.45;
    const angle = -Math.PI / 2 + (i * Math.PI) / 5;
    const x = cx + Math.cos(angle) * radius;
    const y = cy + Math.sin(angle) * radius;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.closePath();
}

function playTone(kind: PlayResult['kind']): string {
  if (kind === 'homerun' || kind === 'triple') return COLORS.gold;
  if (kind === 'double' || kind === 'single') return COLORS.green;
  if (kind === 'out' || kind === 'strikeout' || kind === 'miss') return COLORS.red;
  if (kind === 'foul') return COLORS.amber;
  return COLORS.blue;
}

/** Responsive layout shared by both camera views. */
export function computeLayout(
  width: number,
  height: number,
  dpr: number,
  toolbarH: number,
  controlsH: number,
): BaseballLayout {
  const w = Math.max(1, width);
  const h = Math.max(1, height);
  const compact = w < 460;
  const short = h < 470;
  const top = Math.max(0, Math.min(h * 0.2, toolbarH));
  const controls = Math.max(0, Math.min(h * 0.3, controlsH));
  const bottom = h - controls;
  const cx = w / 2;
  const horizonY = top + Math.max(short ? 40 : 90, (bottom - top) * (short ? 0.22 : 0.3));
  const plateY = bottom - (compact || short ? 10 : 16);
  const camBack = 4.4;
  const camHeight = 1.85;
  const focal = Math.max(140, ((plateY - horizonY) * camBack) / camHeight);

  const zonePoint = (y: number, z: number): Point => ({
    x: cx + (z * focal) / (0.25 + camBack),
    y: horizonY - ((y - camHeight) * focal) / (0.25 + camBack),
  });
  const topLeft = zonePoint(STRIKE_ZONE.top, -STRIKE_ZONE.halfWidth);
  const bottomRight = zonePoint(STRIKE_ZONE.bottom, STRIKE_ZONE.halfWidth);

  const hud = {
    x: compact ? 8 : 14,
    y: top + (short ? 4 : 6),
    w: compact ? w - 16 : Math.min(w - 28, 460),
    h: short ? 46 : compact ? 64 : 70,
  };
  const timingW = Math.min(w * 0.56, 430);
  const timing = {
    x: cx - timingW / 2,
    y: bottom - (compact ? 24 : 30),
    w: timingW,
    h: compact ? 8 : 10,
  };

  const flightPlateY = bottom - 6;
  const flightFenceY = top + (flightPlateY - top) * (short ? 0.24 : 0.28);

  return {
    w,
    h,
    dpr,
    toolbarH: top,
    controlsH: controls,
    compact,
    short,
    contentTop: top,
    contentBottom: bottom,
    cx,
    horizonY,
    camBack,
    camHeight,
    focal,
    plateY,
    zone: {
      left: topLeft.x,
      right: bottomRight.x,
      top: topLeft.y,
      bottom: bottomRight.y,
    },
    hud,
    timing,
    batter: {
      x: cx - Math.min(w * 0.22, 190),
      feetY: plateY + 8,
      height: clamp(
        Math.min(h * 0.46, w * 0.6, plateY + 8 - (hud.y + hud.h) - (short ? 6 : 14)),
        96,
        330,
      ),
    },
    flight: {
      cx,
      plateY: flightPlateY,
      fenceY: flightFenceY,
      halfW: w * 0.47,
      fieldH: flightPlateY - flightFenceY,
    },
  };
}

/** Projects a world point into the batter-view camera. */
export function project(
  layout: BaseballLayout,
  point: Vec3,
  camera: Camera = {
    back: layout.camBack,
    height: layout.camHeight,
    focal: layout.focal,
    horizon: layout.horizonY,
    cx: layout.cx,
  },
): Point {
  const depth = point.x + camera.back;
  const scale = camera.focal / Math.max(0.6, depth);
  return {
    x: camera.cx + point.z * scale,
    y: camera.horizon - (point.y - camera.height) * scale,
  };
}

function flightGroundPoint(layout: BaseballLayout, x: number, z: number): Point {
  const { cx, plateY, halfW, fieldH } = layout.flight;
  const radius = Math.hypot(x, z);
  const angle = Math.atan2(z, x);
  const u = clamp(radius / FENCE_DISTANCE, 0, 1.9);
  const p = Math.pow(u, 0.72);
  return {
    x: cx + Math.sin(angle) * halfW * p,
    y: plateY - Math.cos(angle) * fieldH * p,
  };
}

/** Height compression for fly balls in the overhead view. */
function flightHeightScale(layout: BaseballLayout, distance: number): number {
  const base = (layout.flight.fieldH / FENCE_DISTANCE) * 0.92;
  return base * (0.72 + 0.28 * clamp(distance / FENCE_DISTANCE, 0, 1));
}

export function flightPoint(layout: BaseballLayout, point: Vec3): Point {
  const ground = flightGroundPoint(layout, point.x, point.z);
  const distance = Math.hypot(point.x, point.z);
  return {
    x: ground.x,
    y: ground.y - point.y * flightHeightScale(layout, distance),
  };
}

function drawSky(ctx: CanvasRenderingContext2D, layout: BaseballLayout, visual: VisualState): void {
  const { w, horizonY } = layout;
  const sky = ctx.createLinearGradient(0, 0, 0, horizonY + 40);
  sky.addColorStop(0, COLORS.skyTop);
  sky.addColorStop(0.52, COLORS.skyMid);
  sky.addColorStop(0.84, COLORS.skyLow);
  sky.addColorStop(1, COLORS.skyHorizon);
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, w, Math.max(1, horizonY + 40));

  // Dusk stars, still visible above the glow.
  for (let i = 0; i < 26; i += 1) {
    const x = noise(i * 3.1) * w;
    const y = noise(i * 7.7 + 4) * horizonY * 0.52;
    const twinkle = visual.reducedMotion
      ? 0.5
      : 0.3 + 0.4 * Math.abs(Math.sin(visual.timeMs / 1600 + i));
    ctx.globalAlpha = twinkle * (1 - y / (horizonY * 0.7));
    ctx.fillStyle = '#fff3d0';
    ctx.beginPath();
    ctx.arc(x, y, 1.1 + noise(i) * 0.8, 0, TAU);
    ctx.fill();
  }
  ctx.globalAlpha = 1;

  // Warm sun bloom behind the right-field stands.
  const sunX = w * 0.72;
  const sunY = horizonY - 8;
  const halo = ctx.createRadialGradient(sunX, sunY, 4, sunX, sunY, Math.max(110, w * 0.28));
  halo.addColorStop(0, 'rgba(255, 214, 150, 0.75)');
  halo.addColorStop(0.35, 'rgba(255, 160, 110, 0.28)');
  halo.addColorStop(1, 'rgba(255, 140, 100, 0)');
  ctx.fillStyle = halo;
  ctx.fillRect(sunX - w * 0.35, sunY - w * 0.35, w * 0.7, w * 0.7);

  // Low dusk clouds with warm undersides.
  for (let i = 0; i < 5; i += 1) {
    const x =
      ((noise(i * 5.3) * 1.2 - 0.1) * w + visual.timeMs / (visual.reducedMotion ? 1e9 : 260)) %
      (w * 1.3);
    const y = horizonY * (0.3 + noise(i * 2.7) * 0.42);
    const scale = (layout.compact ? 0.7 : 1) * (0.6 + noise(i * 9.1) * 0.7);
    ctx.globalAlpha = 0.16;
    ctx.fillStyle = COLORS.cloud;
    ctx.beginPath();
    ctx.ellipse(x, y, 64 * scale, 12 * scale, 0, 0, TAU);
    ctx.ellipse(x - 40 * scale, y + 4 * scale, 34 * scale, 9 * scale, 0, 0, TAU);
    ctx.ellipse(x + 44 * scale, y + 3 * scale, 40 * scale, 10 * scale, 0, 0, TAU);
    ctx.fill();
  }
  ctx.globalAlpha = 1;
}

/** The crowd band, light towers and scoreboard that sit above the outfield wall. */
function drawStands(
  ctx: CanvasRenderingContext2D,
  layout: BaseballLayout,
  visual: VisualState,
): void {
  const { w, horizonY } = layout;
  const bandTop = Math.max(layout.contentTop + 4, horizonY - Math.min(118, layout.h * 0.2));
  const band = ctx.createLinearGradient(0, bandTop, 0, horizonY + 10);
  band.addColorStop(0, COLORS.stand);
  band.addColorStop(1, COLORS.standLight);
  ctx.fillStyle = band;
  ctx.fillRect(0, bandTop, w, horizonY + 10 - bandTop);

  // Deck rail.
  ctx.strokeStyle = 'rgba(255, 220, 170, 0.20)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(0, bandTop + 12);
  ctx.lineTo(w, bandTop + 12);
  ctx.stroke();

  // Crowd specks.
  const rows = Math.max(2, Math.floor((horizonY - bandTop) / 11));
  for (let row = 0; row < rows; row += 1) {
    const y = bandTop + 18 + row * 11;
    const step = layout.compact ? 11 : 13;
    const offset = (row % 2) * (step / 2);
    for (let x = offset; x < w; x += step) {
      const seed = row * 91 + Math.floor(x * 0.7);
      const bob = visual.reducedMotion ? 0 : Math.sin(visual.timeMs / 900 + seed) * 0.6;
      ctx.globalAlpha = 0.35 + noise(seed) * 0.45;
      ctx.fillStyle =
        COLORS.crowd[Math.floor(noise(seed * 1.7) * COLORS.crowd.length) % COLORS.crowd.length]!;
      ctx.beginPath();
      ctx.arc(x + noise(seed + 3) * 4, y + bob, 1.7 + noise(seed + 9) * 1.4, 0, TAU);
      ctx.fill();
    }
  }
  ctx.globalAlpha = 1;

  drawScoreboard(ctx, layout, visual);
  drawLightTower(ctx, layout, w * 0.17, horizonY, visual);
  drawLightTower(ctx, layout, w * 0.83, horizonY, visual);
}

function drawLightTower(
  ctx: CanvasRenderingContext2D,
  layout: BaseballLayout,
  x: number,
  baseY: number,
  visual: VisualState,
): void {
  const height = clamp(layout.h * 0.17, 60, 140);
  const top = baseY - height;
  ctx.strokeStyle = 'rgba(16, 22, 38, 0.95)';
  ctx.lineWidth = Math.max(3, layout.w * 0.0038);
  ctx.beginPath();
  ctx.moveTo(x, baseY);
  ctx.lineTo(x, top);
  ctx.moveTo(x - 20, top + 4);
  ctx.lineTo(x + 20, top + 4);
  ctx.stroke();

  const bankW = Math.min(64, layout.w * 0.09);
  const bankH = Math.max(18, bankW * 0.4);
  roundRectPath(ctx, x - bankW / 2, top - bankH - 4, bankW, bankH, 4);
  ctx.fillStyle = '#0b1120';
  ctx.fill();
  ctx.strokeStyle = 'rgba(255, 210, 150, 0.35)';
  ctx.lineWidth = 1;
  ctx.stroke();

  const glow = ctx.createRadialGradient(x, top - bankH / 2, 2, x, top - bankH / 2, bankW);
  glow.addColorStop(0, 'rgba(255, 240, 200, 0.55)');
  glow.addColorStop(0.4, 'rgba(255, 220, 160, 0.18)');
  glow.addColorStop(1, 'rgba(255, 220, 160, 0)');
  ctx.fillStyle = glow;
  ctx.fillRect(x - bankW * 1.4, top - bankH * 3, bankW * 2.8, bankH * 4);

  for (let row = 0; row < 2; row += 1) {
    for (let col = 0; col < 4; col += 1) {
      const lx = x - bankW / 2 + 8 + col * ((bankW - 16) / 3);
      const ly = top - bankH + 5 + row * (bankH / 2);
      const flicker = visual.reducedMotion
        ? 1
        : 0.8 + 0.2 * Math.sin(visual.timeMs / 400 + col + row);
      ctx.globalAlpha = flicker;
      ctx.fillStyle = '#fff6d6';
      ctx.beginPath();
      ctx.arc(lx, ly, 1.9, 0, TAU);
      ctx.fill();
    }
  }
  ctx.globalAlpha = 1;
}

function drawScoreboard(
  ctx: CanvasRenderingContext2D,
  layout: BaseballLayout,
  visual: VisualState,
): void {
  const { w, horizonY } = layout;
  const bw = Math.min(layout.compact ? 108 : 150, w * 0.28);
  const bh = Math.max(26, bw * 0.3);
  const x = layout.cx - bw / 2;
  const y = horizonY - 12 - bh;
  const hudBottom = layout.hud.y + layout.hud.h;
  if (y < hudBottom + (layout.compact || layout.short ? 34 : 6)) return;
  roundRectPath(ctx, x, y, bw, bh, 5);
  ctx.fillStyle = '#070c17';
  ctx.fill();
  ctx.strokeStyle = 'rgba(255, 200, 130, 0.35)';
  ctx.lineWidth = 1;
  ctx.stroke();

  ctx.fillStyle = 'rgba(255, 214, 150, 0.12)';
  ctx.fillRect(x + 5, y + 5, bw - 10, bh - 10);
  text(
    ctx,
    'SUNSET PARK',
    x + bw / 2,
    y + bh * 0.44,
    Math.max(7, bw * 0.075),
    800,
    COLORS.gold,
    'center',
  );
  const lampCount = 7;
  for (let i = 0; i < lampCount; i += 1) {
    const lx = x + 12 + (i * (bw - 24)) / (lampCount - 1);
    const on = visual.reducedMotion ? i % 3 !== 0 : Math.sin(visual.timeMs / 700 + i) > -0.2;
    ctx.fillStyle = on ? '#ffd277' : 'rgba(255, 210, 119, 0.15)';
    ctx.beginPath();
    ctx.arc(lx, y + bh - 9, 1.8, 0, TAU);
    ctx.fill();
  }
}

/** Perspective field behind the batter: grass wedges, infield dirt, foul lines, fence. */
function drawBatterField(ctx: CanvasRenderingContext2D, layout: BaseballLayout): void {
  const { w, horizonY } = layout;
  const bottom = layout.contentBottom;

  const grass = ctx.createLinearGradient(0, horizonY, 0, bottom);
  grass.addColorStop(0, COLORS.grassFar);
  grass.addColorStop(1, COLORS.grassNear);
  ctx.fillStyle = grass;
  ctx.fillRect(0, horizonY, w, Math.max(1, bottom - horizonY + 40));

  // Radial mowing wedges from home plate.
  const segments = 16;
  for (let i = 0; i < segments; i += 1) {
    const a0 = (-64 + (i * 128) / segments) * (Math.PI / 180);
    const a1 = (-64 + ((i + 1) * 128) / segments) * (Math.PI / 180);
    const far = FENCE_DISTANCE * 1.08;
    const p0 = project(layout, { x: Math.cos(a0) * far, y: 0, z: Math.sin(a0) * far });
    const p1 = project(layout, { x: Math.cos(a1) * far, y: 0, z: Math.sin(a1) * far });
    ctx.fillStyle = i % 2 === 0 ? COLORS.stripeA : COLORS.stripeB;
    ctx.globalAlpha = 0.55;
    ctx.beginPath();
    ctx.moveTo(layout.cx, layout.plateY);
    ctx.lineTo(p0.x, p0.y);
    ctx.lineTo(p1.x, p1.y);
    ctx.closePath();
    ctx.fill();
  }
  ctx.globalAlpha = 1;

  // Dirt circle around home plate and the base paths.
  const base1 = project(layout, { x: 19.4, y: 0, z: 19.4 });
  const base2 = project(layout, { x: 38.8, y: 0, z: 0 });
  const base3 = project(layout, { x: 19.4, y: 0, z: -19.4 });
  ctx.beginPath();
  ctx.moveTo(layout.cx, layout.plateY + 2);
  for (let angle = -78; angle <= 78; angle += 4) {
    const rad = (angle * Math.PI) / 180;
    const point = project(layout, {
      x: Math.cos(rad) * 5.4,
      y: 0,
      z: Math.sin(rad) * 5.4,
    });
    ctx.lineTo(point.x, point.y);
  }
  ctx.closePath();
  ctx.fillStyle = COLORS.dirt;
  ctx.fill();
  // Base paths as dirt strips.
  ctx.strokeStyle = 'rgba(141, 91, 54, 0.85)';
  ctx.lineCap = 'round';
  ctx.lineWidth = Math.max(2, layout.w * 0.012);
  ctx.beginPath();
  ctx.moveTo(layout.cx, layout.plateY);
  ctx.lineTo(base1.x, base1.y);
  ctx.lineTo(base2.x, base2.y);
  ctx.lineTo(base3.x, base3.y);
  ctx.closePath();
  ctx.stroke();

  // Grass cut-out around the mound.
  const mound = project(layout, { x: 18.4, y: 0, z: 0 });
  const moundW = Math.max(10, (Math.abs(base1.x - layout.cx) / 19.4) * 4.6);
  ctx.fillStyle = COLORS.dirtLight;
  ctx.beginPath();
  ctx.ellipse(mound.x, mound.y, moundW, moundW * 0.34, 0, 0, TAU);
  ctx.fill();

  // Foul lines out to the poles.
  const poleRight = project(layout, {
    x: FENCE_DISTANCE * Math.cos(Math.PI / 4),
    y: 0,
    z: FENCE_DISTANCE * Math.sin(Math.PI / 4),
  });
  const poleLeft = project(layout, {
    x: FENCE_DISTANCE * Math.cos(Math.PI / 4),
    y: 0,
    z: -FENCE_DISTANCE * Math.sin(Math.PI / 4),
  });
  ctx.strokeStyle = 'rgba(244, 234, 216, 0.55)';
  ctx.lineWidth = Math.max(1, layout.w * 0.0016);
  ctx.beginPath();
  ctx.moveTo(layout.cx, layout.plateY);
  ctx.lineTo(poleLeft.x, poleLeft.y);
  ctx.moveTo(layout.cx, layout.plateY);
  ctx.lineTo(poleRight.x, poleRight.y);
  ctx.stroke();

  // Bases.
  drawBase(ctx, base1, 3.2);
  drawBase(ctx, base2, 3.2);
  drawBase(ctx, base3, 3.2);
  drawHomePlate(ctx, layout);
}

function drawBase(ctx: CanvasRenderingContext2D, point: Point, size: number): void {
  ctx.save();
  ctx.translate(point.x, point.y);
  ctx.rotate(Math.PI / 4);
  ctx.fillStyle = COLORS.line;
  ctx.fillRect(-size / 2, -size / 2, size, size);
  ctx.restore();
}

function drawHomePlate(ctx: CanvasRenderingContext2D, layout: BaseballLayout): void {
  const s = Math.max(5, layout.w * 0.008);
  const x = layout.cx;
  const y = layout.plateY - 2;
  ctx.fillStyle = COLORS.line;
  ctx.beginPath();
  ctx.moveTo(x - s * 0.7, y - s * 0.6);
  ctx.lineTo(x + s * 0.7, y - s * 0.6);
  ctx.lineTo(x + s * 0.7, y);
  ctx.lineTo(x, y + s * 0.55);
  ctx.lineTo(x - s * 0.7, y);
  ctx.closePath();
  ctx.fill();
}

/** The outfield wall and its crowd, drawn in the batter-view perspective. */
function drawOutfieldWall(ctx: CanvasRenderingContext2D, layout: BaseballLayout): void {
  const wallHeight = 3.2;
  const step = 4;
  const points: Point[] = [];
  for (let angle = -56; angle <= 56; angle += step) {
    const rad = (angle * Math.PI) / 180;
    const ground = project(layout, {
      x: FENCE_DISTANCE * Math.cos(rad),
      y: 0,
      z: FENCE_DISTANCE * Math.sin(rad),
    });
    const top = project(layout, {
      x: FENCE_DISTANCE * Math.cos(rad),
      y: wallHeight,
      z: FENCE_DISTANCE * Math.sin(rad),
    });
    points.push({ x: ground.x, y: ground.y });
    points.push({ x: top.x, y: top.y });
  }
  // Wall band.
  ctx.beginPath();
  for (let i = 0; i < points.length; i += 2) {
    const ground = points[i]!;
    const top = points[i + 1]!;
    if (i === 0) {
      ctx.moveTo(ground.x, ground.y);
      ctx.lineTo(top.x, top.y);
    } else {
      ctx.lineTo(ground.x, ground.y);
      ctx.lineTo(top.x, top.y);
    }
  }
  ctx.closePath();
  ctx.fillStyle = COLORS.wall;
  ctx.fill();
  ctx.strokeStyle = 'rgba(240, 226, 200, 0.35)';
  ctx.lineWidth = 1;
  ctx.stroke();

  // Foul poles at the corners.
  const pole = project(layout, {
    x: FENCE_DISTANCE * Math.cos(Math.PI / 4),
    y: 9,
    z: FENCE_DISTANCE * Math.sin(Math.PI / 4),
  });
  const poleBase = project(layout, {
    x: FENCE_DISTANCE * Math.cos(Math.PI / 4),
    y: 0,
    z: FENCE_DISTANCE * Math.sin(Math.PI / 4),
  });
  ctx.strokeStyle = '#f6e6a8';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(pole.x, pole.y);
  ctx.lineTo(poleBase.x, poleBase.y);
  ctx.stroke();
}

function drawPitcher(
  ctx: CanvasRenderingContext2D,
  layout: BaseballLayout,
  engine: BaseballEngine,
  visual: VisualState,
): void {
  const mound = project(layout, { x: 18.4, y: 0, z: 0 });
  const scale = layout.focal / (18.4 + layout.camBack);
  const height = 1.85 * scale;
  if (height < 12) return;

  const t = engine.status === 'pitching' ? clamp(engine.currentT, 0, 1) : 0.15;
  const time = visual.timeMs / 1000;
  const idle = visual.reducedMotion ? 0 : Math.sin(time * 2.4) * height * 0.012;
  const feet = mound.y + height * 0.02;
  const headY = feet - height + idle;
  const shoulderY = headY + height * 0.17;
  const hipY = headY + height * 0.52;

  ctx.save();
  ctx.translate(mound.x, 0);

  // Shadow.
  ctx.globalAlpha = 0.3;
  ctx.fillStyle = '#07110c';
  ctx.beginPath();
  ctx.ellipse(0, feet, height * 0.24, height * 0.06, 0, 0, TAU);
  ctx.fill();
  ctx.globalAlpha = 1;

  // Legs.
  const stride =
    height * (0.06 + 0.12 * (engine.status === 'pitching' ? Math.sin(t * Math.PI) : 0));
  ctx.strokeStyle = '#26364f';
  ctx.lineWidth = Math.max(1.4, height * 0.075);
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(-stride, hipY);
  ctx.lineTo(-stride * 1.6, feet);
  ctx.moveTo(stride * 0.7, hipY);
  ctx.lineTo(stride * 1.4, feet);
  ctx.stroke();

  // Torso.
  ctx.fillStyle = '#e8e1d0';
  ctx.beginPath();
  ctx.moveTo(-height * 0.1, shoulderY);
  ctx.lineTo(height * 0.1, shoulderY);
  ctx.lineTo(height * 0.085, hipY);
  ctx.lineTo(-height * 0.085, hipY);
  ctx.closePath();
  ctx.fill();

  // Head and cap.
  ctx.fillStyle = COLORS.skin;
  ctx.beginPath();
  ctx.arc(0, headY + height * 0.055, height * 0.052, 0, TAU);
  ctx.fill();
  ctx.fillStyle = '#8d2f3a';
  ctx.beginPath();
  ctx.arc(0, headY + height * 0.04, height * 0.055, Math.PI, TAU);
  ctx.fill();
  ctx.fillRect(-height * 0.055, headY + height * 0.036, height * 0.11, height * 0.018);

  // Glove and throwing arm: winds up as the ball leaves.
  const armSwing = engine.status === 'pitching' ? Math.sin(clamp(t * 1.6, 0, 1) * Math.PI) : 0.2;
  const gloveX = -height * 0.16;
  const gloveY = shoulderY + height * 0.13;
  ctx.fillStyle = '#5c3a24';
  ctx.beginPath();
  ctx.arc(gloveX, gloveY, height * 0.07, 0, TAU);
  ctx.fill();

  ctx.strokeStyle = COLORS.skin;
  ctx.lineWidth = Math.max(1.2, height * 0.055);
  ctx.beginPath();
  ctx.moveTo(height * 0.06, shoulderY + height * 0.02);
  const throwX = height * (0.16 + 0.22 * armSwing);
  const throwY = shoulderY - height * (0.05 + 0.12 * armSwing);
  ctx.lineTo(throwX, throwY);
  ctx.stroke();
  ctx.fillStyle = COLORS.skin;
  ctx.beginPath();
  ctx.arc(throwX, throwY, height * 0.035, 0, TAU);
  ctx.fill();

  ctx.restore();
}

/** A back view of the batter with a working bat. */
function drawBatter(
  ctx: CanvasRenderingContext2D,
  layout: BaseballLayout,
  visual: VisualState,
): void {
  const { x: bx, feetY, height } = layout.batter;
  const idleBob = visual.reducedMotion ? 0 : Math.sin(visual.timeMs / 700) * height * 0.008;

  let swingAngle = -72;
  let swingActive = false;
  if (visual.swingAgeMs >= 0) {
    const age = visual.swingAgeMs;
    if (age < 230) {
      swingAngle = lerp(-72, 142, easeOutCubic(age / 230));
      swingActive = true;
    } else if (age < 520) {
      swingAngle = 142;
      swingActive = true;
    } else if (age < 900) {
      swingAngle = lerp(142, -72, easeInOutCubic((age - 520) / 380));
    }
  }

  ctx.save();
  ctx.translate(bx, feetY + idleBob);

  // Ground shadow.
  ctx.globalAlpha = 0.32;
  ctx.fillStyle = '#07110c';
  ctx.beginPath();
  ctx.ellipse(0, 4, height * 0.3, height * 0.055, 0, 0, TAU);
  ctx.fill();
  ctx.globalAlpha = 1;

  const shoulderY = -height * 0.74;
  const hipY = -height * 0.46;

  // Legs.
  ctx.strokeStyle = '#d9cdb6';
  ctx.lineCap = 'round';
  ctx.lineWidth = height * 0.085;
  ctx.beginPath();
  ctx.moveTo(-height * 0.075, hipY);
  ctx.lineTo(-height * 0.095, -height * 0.02);
  ctx.moveTo(height * 0.075, hipY);
  ctx.lineTo(height * 0.06, -height * 0.02);
  ctx.stroke();
  // Shoes.
  ctx.fillStyle = '#121722';
  ctx.beginPath();
  ctx.ellipse(-height * 0.1, -height * 0.01, height * 0.065, height * 0.026, 0, 0, TAU);
  ctx.ellipse(height * 0.055, -height * 0.01, height * 0.065, height * 0.026, 0, 0, TAU);
  ctx.fill();

  // Torso (back).
  const torso = ctx.createLinearGradient(-height * 0.2, 0, height * 0.2, 0);
  torso.addColorStop(0, '#16233a');
  torso.addColorStop(0.55, COLORS.jersey);
  torso.addColorStop(1, '#2e4266');
  ctx.fillStyle = torso;
  ctx.beginPath();
  ctx.moveTo(-height * 0.19, shoulderY + height * 0.03);
  ctx.quadraticCurveTo(-height * 0.22, shoulderY + height * 0.16, -height * 0.15, hipY);
  ctx.lineTo(height * 0.15, hipY);
  ctx.quadraticCurveTo(
    height * 0.22,
    shoulderY + height * 0.16,
    height * 0.19,
    shoulderY + height * 0.03,
  );
  ctx.quadraticCurveTo(0, shoulderY - height * 0.055, -height * 0.19, shoulderY + height * 0.03);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = 'rgba(240, 217, 168, 0.22)';
  ctx.lineWidth = 1;
  ctx.stroke();

  // Number on the back.
  text(ctx, '9', 0, hipY - height * 0.13, height * 0.13, 900, COLORS.jerseyTrim, 'center');

  // Belt.
  ctx.fillStyle = '#0d1320';
  ctx.fillRect(-height * 0.155, hipY - height * 0.03, height * 0.31, height * 0.035);

  // Shoulders / arms.
  ctx.fillStyle = COLORS.jersey;
  ctx.beginPath();
  ctx.ellipse(
    -height * 0.17,
    shoulderY + height * 0.05,
    height * 0.055,
    height * 0.09,
    0.25,
    0,
    TAU,
  );
  ctx.fill();
  ctx.beginPath();
  ctx.ellipse(
    height * 0.17,
    shoulderY + height * 0.05,
    height * 0.055,
    height * 0.09,
    -0.25,
    0,
    TAU,
  );
  ctx.fill();

  // Helmet.
  const headY = -height * 0.88;
  ctx.fillStyle = COLORS.helmet;
  ctx.beginPath();
  ctx.arc(0, headY, height * 0.085, 0, TAU);
  ctx.fill();
  ctx.fillStyle = '#2a3d5e';
  ctx.beginPath();
  ctx.arc(0, headY, height * 0.085, Math.PI * 0.95, Math.PI * 1.75);
  ctx.fill();
  ctx.fillStyle = COLORS.jerseyTrim;
  ctx.fillRect(-height * 0.086, headY + height * 0.055, height * 0.172, height * 0.012);
  // Ear flap on the pitcher side.
  ctx.fillStyle = '#121a2a';
  ctx.beginPath();
  ctx.ellipse(height * 0.085, headY + height * 0.03, height * 0.028, height * 0.042, 0.2, 0, TAU);
  ctx.fill();

  // Bat pivot: right shoulder, reaching toward the plate.
  const handX = height * 0.26;
  const handY = -height * 0.66;
  const batLength = height * 0.5;
  const angle = (swingAngle * Math.PI) / 180;

  if (swingActive) {
    // Motion arc behind the bat.
    ctx.strokeStyle = 'rgba(255, 220, 150, 0.18)';
    ctx.lineWidth = Math.max(1.5, height * 0.012);
    ctx.beginPath();
    ctx.arc(handX, handY, batLength * 0.82, (-72 * Math.PI) / 180, angle, false);
    ctx.stroke();
  }

  // Arms to the hands.
  ctx.strokeStyle = COLORS.jersey;
  ctx.lineCap = 'round';
  ctx.lineWidth = height * 0.062;
  ctx.beginPath();
  ctx.moveTo(-height * 0.16, shoulderY + height * 0.07);
  ctx.lineTo(handX, handY + height * 0.05);
  ctx.moveTo(height * 0.16, shoulderY + height * 0.06);
  ctx.lineTo(handX, handY + height * 0.02);
  ctx.stroke();

  ctx.save();
  ctx.translate(handX, handY);
  ctx.rotate(angle);
  // Bat: handle → barrel.
  const handle = -batLength * 0.32;
  const tip = batLength * 0.68;
  const grip = ctx.createLinearGradient(0, 0, tip, 0);
  grip.addColorStop(0, COLORS.woodDark);
  grip.addColorStop(0.55, COLORS.wood);
  grip.addColorStop(1, '#e2b37c');
  ctx.strokeStyle = grip;
  ctx.lineCap = 'round';
  ctx.lineWidth = Math.max(2, height * 0.026);
  ctx.beginPath();
  ctx.moveTo(handle - batLength * 0.12, 0);
  ctx.lineTo(tip, 0);
  ctx.stroke();
  ctx.lineWidth = Math.max(1.4, height * 0.017);
  ctx.strokeStyle = '#5c3a20';
  ctx.beginPath();
  ctx.moveTo(handle - batLength * 0.15, 0);
  ctx.lineTo(handle, 0);
  ctx.stroke();
  ctx.restore();

  // Hands / gloves.
  ctx.fillStyle = '#e8e2d2';
  ctx.beginPath();
  ctx.arc(handX, handY, height * 0.032, 0, TAU);
  ctx.fill();
  ctx.fillStyle = '#16351f';
  ctx.beginPath();
  ctx.arc(handX - height * 0.012, handY - height * 0.012, height * 0.022, 0, TAU);
  ctx.fill();

  ctx.restore();
}

/** Broadcast-style strike zone with a 3×3 grid. */
function drawStrikeZone(
  ctx: CanvasRenderingContext2D,
  layout: BaseballLayout,
  engine: BaseballEngine,
  visual: VisualState,
): void {
  const zone = layout.zone;
  const w = zone.right - zone.left;
  const h = zone.bottom - zone.top;
  if (w <= 2 || h <= 4) return;
  const active = engine.status === 'pitching';
  const alpha = active ? 1 : 0.55;

  ctx.save();
  ctx.globalAlpha = alpha;
  const fill = ctx.createLinearGradient(zone.left, zone.top, zone.left, zone.bottom);
  fill.addColorStop(0, 'rgba(124, 196, 255, 0.10)');
  fill.addColorStop(1, 'rgba(124, 196, 255, 0.02)');
  ctx.fillStyle = fill;
  ctx.fillRect(zone.left, zone.top, w, h);

  ctx.strokeStyle = 'rgba(150, 214, 255, 0.55)';
  ctx.lineWidth = 1.4;
  ctx.strokeRect(zone.left, zone.top, w, h);
  ctx.lineWidth = 0.8;
  ctx.strokeStyle = 'rgba(150, 214, 255, 0.24)';
  ctx.beginPath();
  for (let i = 1; i < 3; i += 1) {
    const x = zone.left + (w * i) / 3;
    ctx.moveTo(x, zone.top);
    ctx.lineTo(x, zone.bottom);
    const y = zone.top + (h * i) / 3;
    ctx.moveTo(zone.left, y);
    ctx.lineTo(zone.right, y);
  }
  ctx.stroke();

  // Corner ticks.
  const tick = Math.min(10, w * 0.12);
  ctx.strokeStyle = 'rgba(180, 230, 255, 0.85)';
  ctx.lineWidth = 1.6;
  ctx.beginPath();
  ctx.moveTo(zone.left, zone.top + tick);
  ctx.lineTo(zone.left, zone.top);
  ctx.lineTo(zone.left + tick, zone.top);
  ctx.moveTo(zone.right - tick, zone.top);
  ctx.lineTo(zone.right, zone.top);
  ctx.lineTo(zone.right, zone.top + tick);
  ctx.moveTo(zone.left, zone.bottom - tick);
  ctx.lineTo(zone.left, zone.bottom);
  ctx.lineTo(zone.left + tick, zone.bottom);
  ctx.moveTo(zone.right - tick, zone.bottom);
  ctx.lineTo(zone.right, zone.bottom);
  ctx.lineTo(zone.right, zone.bottom - tick);
  ctx.stroke();

  if (active && !visual.reducedMotion) {
    const pulse = 0.35 + 0.25 * Math.sin(visual.timeMs / 260);
    ctx.globalAlpha = pulse;
    ctx.strokeStyle = 'rgba(160, 220, 255, 0.6)';
    ctx.lineWidth = 3;
    ctx.strokeRect(zone.left - 2, zone.top - 2, w + 4, h + 4);
  }
  ctx.restore();
}

function ballRadius(layout: BaseballLayout, distance: number): number {
  const scale = layout.focal / Math.max(0.6, distance + layout.camBack);
  return clamp(0.115 * scale, 2.2, 24);
}

function drawBall(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  radius: number,
  rotation: number,
): void {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(rotation);
  const body = ctx.createRadialGradient(-radius * 0.3, -radius * 0.35, radius * 0.12, 0, 0, radius);
  body.addColorStop(0, '#fffdf5');
  body.addColorStop(0.7, COLORS.ball);
  body.addColorStop(1, '#cfc8b6');
  ctx.fillStyle = body;
  ctx.beginPath();
  ctx.arc(0, 0, radius, 0, TAU);
  ctx.fill();
  if (radius > 4) {
    ctx.strokeStyle = COLORS.stitch;
    ctx.lineWidth = Math.max(0.8, radius * 0.14);
    ctx.beginPath();
    ctx.arc(-radius * 0.45, 0, radius * 0.7, -0.9, 0.9);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(radius * 0.45, 0, radius * 0.7, Math.PI - 0.9, Math.PI + 0.9);
    ctx.stroke();
  }
  ctx.restore();
}

function drawPitchBall(
  ctx: CanvasRenderingContext2D,
  layout: BaseballLayout,
  engine: BaseballEngine,
  visual: VisualState,
): void {
  if (engine.status !== 'pitching' || !engine.pitch) return;
  const pitch = engine.pitch;
  const t = clamp(engine.currentT, 0, 1.02);
  if (t > 1.005) return;
  const position = pitchPosition(pitch, t);
  const point = project(layout, position);
  const distance = Math.max(0, position.x);
  const radius = ballRadius(layout, distance);
  const rotation = visual.reducedMotion ? 0 : visual.timeMs / 120;

  // Trail.
  const ghosts = visual.reducedMotion ? 2 : 5;
  for (let i = ghosts; i >= 1; i -= 1) {
    const ghostT = Math.max(0, t - i * 0.035);
    if (ghostT === 0) continue;
    const ghost = project(layout, pitchPosition(pitch, ghostT));
    ctx.globalAlpha = 0.06 + (i === 1 ? 0.1 : 0);
    ctx.fillStyle = '#fff3d6';
    ctx.beginPath();
    ctx.arc(ghost.x, ghost.y, Math.max(1.4, radius * (1 - i * 0.09)), 0, TAU);
    ctx.fill();
  }
  ctx.globalAlpha = 1;

  // Ground shadow.
  const shadow = project(layout, { x: position.x, y: 0, z: position.z });
  ctx.globalAlpha = 0.28;
  ctx.fillStyle = '#07110c';
  ctx.beginPath();
  ctx.ellipse(shadow.x, shadow.y, radius * 1.1, radius * 0.34, 0, 0, TAU);
  ctx.fill();
  ctx.globalAlpha = 1;

  drawBall(ctx, point.x, point.y, radius, rotation);

  if (radius < 6) {
    // Halo so a distant ball stays visible.
    ctx.globalAlpha = 0.4;
    ctx.strokeStyle = '#ffe9b0';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.arc(point.x, point.y, radius + 3, 0, TAU);
    ctx.stroke();
    ctx.globalAlpha = 1;
  }
}

/** Letters the swing timing on the plate after a non-contact swing. */
function drawSwingFeedback(
  ctx: CanvasRenderingContext2D,
  layout: BaseballLayout,
  engine: BaseballEngine,
  visual: VisualState,
): void {
  const play = engine.lastPlay;
  if (!play || play.distance > 0) return;
  if (visual.resultAgeMs < 0 || visual.resultAgeMs > 900) return;
  const fade = clamp(1 - visual.resultAgeMs / 900, 0, 1);
  const color = playTone(play.kind);
  ctx.globalAlpha = fade;
  const y = layout.zone.top - (layout.compact ? 26 : 34);
  text(ctx, play.label, layout.cx, y, layout.compact ? 15 : 18, 900, color, 'center');
  if (play.detail) {
    text(
      ctx,
      play.detail,
      layout.cx,
      y + (layout.compact ? 15 : 18),
      layout.compact ? 10 : 11.5,
      600,
      'rgba(248, 241, 226, 0.78)',
      'center',
    );
  }
  ctx.globalAlpha = 1;
}

/** Horizontal timing metre above the controls. */
function drawTimingBar(
  ctx: CanvasRenderingContext2D,
  layout: BaseballLayout,
  engine: BaseballEngine,
  visual: VisualState,
): void {
  if (engine.status === 'idle' || engine.status === 'finished') return;
  const { x, y, w, h } = layout.timing;
  const radius = h / 2;
  roundRectPath(ctx, x, y, w, h, radius);
  ctx.fillStyle = 'rgba(9, 15, 27, 0.7)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.14)';
  ctx.lineWidth = 1;
  ctx.stroke();

  const flightMs = engine.pitch?.flightMs ?? 1000;
  const travel = 1.32;
  const map = (t: number): number => x + (clamp(t, 0, travel) / travel) * w;
  const okayEarly = map(1 - TIMING_WINDOWS.okay / flightMs);
  const goodEarly = map(1 - TIMING_WINDOWS.good / flightMs);
  const perfectEarly = map(1 - TIMING_WINDOWS.perfect / flightMs);
  const perfectLate = map(1 + TIMING_WINDOWS.perfect / flightMs);
  const goodLate = map(1 + TIMING_WINDOWS.good / flightMs);
  const okayLate = map(1 + TIMING_WINDOWS.okay / flightMs);

  ctx.save();
  roundRectPath(ctx, x, y, w, h, radius);
  ctx.clip();
  ctx.fillStyle = 'rgba(255, 200, 97, 0.16)';
  ctx.fillRect(okayEarly, y, Math.max(1, okayLate - okayEarly), h);
  ctx.fillStyle = 'rgba(255, 200, 97, 0.3)';
  ctx.fillRect(goodEarly, y, Math.max(1, goodLate - goodEarly), h);
  ctx.fillStyle = 'rgba(126, 226, 168, 0.62)';
  ctx.fillRect(perfectEarly, y, Math.max(2, perfectLate - perfectEarly), h);

  // Centre tick.
  ctx.fillStyle = 'rgba(255, 255, 255, 0.85)';
  ctx.fillRect(map(1) - 0.7, y - 2, 1.4, h + 4);
  ctx.restore();

  ctx.strokeStyle = 'rgba(255, 255, 255, 0.22)';
  ctx.lineWidth = 1;
  roundRectPath(ctx, x, y, w, h, radius);
  ctx.stroke();

  if (engine.status === 'pitching' && engine.pitch) {
    const needle = map(engine.currentT);
    const glow = visual.reducedMotion ? 0.55 : 0.35 + 0.3 * Math.sin(visual.timeMs / 110);
    ctx.fillStyle = `rgba(255, 235, 190, ${glow})`;
    ctx.beginPath();
    ctx.arc(needle, y + h / 2, Math.max(3, h * 0.7), 0, TAU);
    ctx.fill();
    ctx.fillStyle = '#fff6e0';
    ctx.beginPath();
    ctx.arc(needle, y + h / 2, Math.max(1.8, h * 0.32), 0, TAU);
    ctx.fill();
  }

  if (engine.lastSwing) {
    const swingT = 1 + clamp(engine.lastSwing.deltaMs, -900, 340) / flightMs;
    const mark = map(swingT);
    const tone =
      engine.lastSwing.tier === 'miss'
        ? COLORS.red
        : engine.lastSwing.tier === 'perfect'
          ? COLORS.gold
          : COLORS.cream;
    ctx.fillStyle = tone;
    ctx.beginPath();
    ctx.arc(mark, y + h / 2, Math.max(2.6, h * 0.42), 0, TAU);
    ctx.fill();
  }

  const labelSize = layout.compact ? 9 : 10;
  text(ctx, '挥棒时机', x, y - 6, labelSize, 700, 'rgba(248, 241, 226, 0.62)', 'left');
  text(ctx, '早', x, y + h + labelSize + 2, labelSize, 600, 'rgba(248, 241, 226, 0.42)', 'left');
  text(
    ctx,
    '晚',
    x + w,
    y + h + labelSize + 2,
    labelSize,
    600,
    'rgba(248, 241, 226, 0.42)',
    'right',
  );
}

/** Dots for outs / strikes. */
function drawDots(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  count: number,
  filled: number,
  color: string,
  radius: number,
): number {
  for (let i = 0; i < count; i += 1) {
    ctx.fillStyle = i < filled ? color : 'rgba(255, 255, 255, 0.16)';
    ctx.beginPath();
    ctx.arc(x + i * (radius * 2.6), y, radius, 0, TAU);
    ctx.fill();
  }
  return x + count * (radius * 2.6);
}

function windArrow(wind: number): string {
  if (Math.abs(wind) < 0.15) return '无风';
  return `${wind > 0 ? '→' : '←'} ${Math.abs(wind).toFixed(1)}`;
}

function drawHud(
  ctx: CanvasRenderingContext2D,
  layout: BaseballLayout,
  engine: BaseballEngine,
  visual: VisualState,
): void {
  const { x, y, w, h } = layout.hud;
  const compact = layout.compact;
  roundRectPath(ctx, x, y, w, h, compact ? 12 : 14);
  ctx.fillStyle = COLORS.card;
  ctx.fill();
  ctx.strokeStyle = COLORS.border;
  ctx.lineWidth = 1;
  ctx.stroke();

  const shortHud = layout.short;
  const pad = compact ? 10 : 14;
  const dividerX = x + (shortHud ? 70 : compact ? 76 : 96);
  const labelSize = shortHud ? 8.5 : compact ? 9.5 : 10.5;

  text(
    ctx,
    '得分',
    x + pad,
    y + (shortHud ? 11 : compact ? 15 : 17),
    labelSize,
    700,
    COLORS.muted,
    'left',
  );
  text(
    ctx,
    String(engine.score),
    x + pad,
    y + h - (shortHud ? 7 : compact ? 10 : 12),
    shortHud ? 19 : compact ? 25 : 29,
    900,
    COLORS.gold,
    'left',
  );
  text(
    ctx,
    `最佳 ${visual.bestScore}`,
    dividerX - 8,
    y + h - (shortHud ? 8 : compact ? 12 : 14),
    shortHud ? 8 : compact ? 9 : 10,
    600,
    'rgba(248, 241, 226, 0.55)',
    'right',
  );

  ctx.strokeStyle = 'rgba(255, 255, 255, 0.12)';
  ctx.beginPath();
  ctx.moveTo(dividerX, y + (shortHud ? 7 : 10));
  ctx.lineTo(dividerX, y + h - (shortHud ? 7 : 10));
  ctx.stroke();

  const textX = dividerX + (compact ? 10 : 14);
  const maxW = x + w - pad - textX;
  const line1Y = y + (shortHud ? 16 : compact ? 20 : 24);
  const line2Y = y + h - (shortHud ? 8 : compact ? 14 : 17);
  const smallSize = shortHud ? 9.5 : compact ? 10 : 11.5;

  // Row 1: pitch count, outs, strikes.
  let cursor = textX;
  cursor = drawChip(
    ctx,
    cursor,
    line1Y,
    `第 ${engine.pitchNumber}/${PITCHES_PER_ROUND} 球`,
    COLORS.cream,
    smallSize,
  );
  cursor += compact ? 9 : 12;
  ctx.fillStyle = COLORS.muted;
  ctx.font = `600 ${smallSize}px ${FONT_FAMILY}`;
  const outsLabel = '出局';
  ctx.fillText(outsLabel, cursor, line1Y);
  cursor += ctx.measureText(outsLabel).width + 4;
  cursor = drawDots(ctx, cursor, line1Y - 3.5, 3, engine.outs, COLORS.red, compact ? 2.4 : 2.8);
  cursor += compact ? 9 : 12;
  ctx.fillStyle = COLORS.muted;
  ctx.font = `600 ${smallSize}px ${FONT_FAMILY}`;
  const strikesLabel = '好球';
  ctx.fillText(strikesLabel, cursor, line1Y);
  cursor += ctx.measureText(strikesLabel).width + 4;
  drawDots(ctx, cursor, line1Y - 3.5, 3, engine.strikes, COLORS.blue, compact ? 2.4 : 2.8);

  // Row 2: hits, home runs, wind, best.
  const row = [
    { label: '安打', value: String(engine.hits), color: COLORS.cream },
    { label: '本垒打', value: String(engine.homeRuns), color: COLORS.gold },
    { label: '最远', value: `${Math.round(engine.longestHit)}m`, color: COLORS.cream },
    { label: '侧风', value: windArrow(engine.wind), color: COLORS.blue },
  ];
  let line2 = '';
  for (const item of row) line2 += `${item.label} ${item.value}   `;
  fitText(
    ctx,
    line2.trim(),
    textX,
    line2Y,
    maxW,
    smallSize,
    600,
    'rgba(248, 241, 226, 0.72)',
    'left',
  );
}

function drawChip(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  value: string,
  color: string,
  size: number,
): number {
  ctx.font = `800 ${size}px ${FONT_FAMILY}`;
  ctx.fillStyle = color;
  ctx.textAlign = 'left';
  ctx.fillText(value, x, y);
  return x + ctx.measureText(value).width;
}

function drawBanner(
  ctx: CanvasRenderingContext2D,
  layout: BaseballLayout,
  visual: VisualState,
): void {
  if (!visual.bannerText || visual.bannerMs <= 0) return;
  const fade = clamp(visual.bannerMs / 280, 0, 1);
  const size = layout.compact ? 11 : 12.5;
  ctx.font = `700 ${size}px ${FONT_FAMILY}`;
  const tw = ctx.measureText(visual.bannerText).width;
  const bw = Math.min(layout.hud.w - 24, tw + 34);
  const bh = layout.compact ? 25 : 28;
  // Short landscape screens have no room under the HUD at centre field (the pitcher
  // stands there), so the pitch banner tucks into the right corner instead.
  const rightAligned = layout.short && !layout.compact;
  const x = rightAligned ? layout.w - bw - 14 : layout.cx - bw / 2;
  const y = layout.hud.y + layout.hud.h + (layout.compact ? 6 : 8);
  ctx.globalAlpha = fade;
  roundRectPath(ctx, x, y, bw, bh, bh / 2);
  ctx.fillStyle = 'rgba(9, 15, 27, 0.9)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(255, 200, 97, 0.4)';
  ctx.lineWidth = 1;
  ctx.stroke();
  fitText(
    ctx,
    visual.bannerText,
    x + bw / 2,
    y + bh / 2 + size * 0.35,
    bw - 16,
    size,
    700,
    COLORS.cream,
    'center',
  );
  ctx.globalAlpha = 1;
}

/** Wide overhead field for the flight and the result. */
function drawFlightView(
  ctx: CanvasRenderingContext2D,
  layout: BaseballLayout,
  engine: BaseballEngine,
  visual: VisualState,
): void {
  const { w, h } = layout;
  const flight = layout.flight;

  // Dusk sky.
  const sky = ctx.createLinearGradient(0, 0, 0, flight.fenceY + 80);
  sky.addColorStop(0, '#0c0a1e');
  sky.addColorStop(0.55, '#241a3c');
  sky.addColorStop(1, '#6b3553');
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, w, h);

  for (let i = 0; i < 24; i += 1) {
    const x = noise(i * 4.3 + 1) * w;
    const y = noise(i * 8.9 + 2) * flight.fenceY;
    ctx.globalAlpha = 0.35 + noise(i) * 0.45;
    ctx.fillStyle = '#fff2cf';
    ctx.beginPath();
    ctx.arc(x, y, 1 + noise(i + 7) * 0.8, 0, TAU);
    ctx.fill();
  }
  ctx.globalAlpha = 1;

  // Dark stadium apron below the horizon so the corners outside the field fan never
  // show raw sky.
  ctx.fillStyle = '#0a1120';
  ctx.fillRect(0, flight.fenceY - 18, w, h - flight.fenceY + 18);

  // Stands beyond the fence: a curved bowl that follows the fence arc. The outer edge
  // stops short of the canvas top so the night sky stays visible.
  const arcAt = (multiplier: number, angle: number): Point => {
    const rad = (angle * Math.PI) / 180;
    return flightGroundPoint(
      layout,
      Math.cos(rad) * FENCE_DISTANCE * multiplier,
      Math.sin(rad) * FENCE_DISTANCE * multiplier,
    );
  };
  const innerArc: Point[] = [];
  const outerArc: Point[] = [];
  for (let angle = -78; angle <= 78; angle += 3) {
    innerArc.push(arcAt(1.0, angle));
    outerArc.push(arcAt(1.5, angle));
  }
  ctx.beginPath();
  ctx.moveTo(innerArc[0]!.x, innerArc[0]!.y);
  for (const point of innerArc) ctx.lineTo(point.x, point.y);
  for (let i = outerArc.length - 1; i >= 0; i -= 1) ctx.lineTo(outerArc[i]!.x, outerArc[i]!.y);
  ctx.closePath();
  const stand = ctx.createLinearGradient(0, flight.fenceY - 140, 0, flight.fenceY + 16);
  stand.addColorStop(0, '#080c18');
  stand.addColorStop(1, '#1d2942');
  ctx.fillStyle = stand;
  ctx.fill();

  // Crowd specks across the bowl.
  for (let angle = -76; angle <= 76; angle += 4) {
    for (let ring = 0; ring < 4; ring += 1) {
      const point = arcAt(1.08 + ring * 0.1, angle);
      const seed = Math.round(angle) * 7 + ring * 31;
      ctx.globalAlpha = 0.3 + noise(seed) * 0.45;
      ctx.fillStyle =
        COLORS.crowd[Math.floor(noise(seed * 2.1) * COLORS.crowd.length) % COLORS.crowd.length]!;
      ctx.beginPath();
      ctx.arc(
        point.x + (noise(seed + 5) - 0.5) * 12,
        point.y + (noise(seed + 9) - 0.5) * 6,
        1.6 + noise(seed + 3) * 1.1,
        0,
        TAU,
      );
      ctx.fill();
    }
  }
  ctx.globalAlpha = 1;

  // Light towers on the rim.
  for (const side of [-1, 1]) {
    const base = arcAt(1.34, side * 54);
    const top = { x: base.x, y: base.y - clamp(h * 0.2, 56, 150) };
    ctx.strokeStyle = '#0b1120';
    ctx.lineWidth = Math.max(3, w * 0.004);
    ctx.beginPath();
    ctx.moveTo(base.x, base.y);
    ctx.lineTo(top.x, top.y);
    ctx.stroke();
    const glow = ctx.createRadialGradient(top.x, top.y, 2, top.x, top.y, 72);
    glow.addColorStop(0, 'rgba(255, 240, 200, 0.5)');
    glow.addColorStop(1, 'rgba(255, 240, 200, 0)');
    ctx.fillStyle = glow;
    ctx.fillRect(top.x - 72, top.y - 72, 144, 144);
    for (let i = 0; i < 6; i += 1) {
      ctx.fillStyle = '#fff6d6';
      ctx.beginPath();
      ctx.arc(top.x - 25 + (i % 3) * 25, top.y - 10 + Math.floor(i / 3) * 9, 2.1, 0, TAU);
      ctx.fill();
    }
  }

  // Field ground polygon under the fence arc.
  const fieldPoly: Point[] = [];
  for (let angle = -70; angle <= 70; angle += 3) {
    const rad = (angle * Math.PI) / 180;
    fieldPoly.push(
      flightGroundPoint(layout, Math.cos(rad) * FENCE_DISTANCE, Math.sin(rad) * FENCE_DISTANCE),
    );
  }
  ctx.beginPath();
  ctx.moveTo(fieldPoly[0]!.x, fieldPoly[0]!.y);
  for (const point of fieldPoly) ctx.lineTo(point.x, point.y);
  ctx.lineTo(w + 20, h + 20);
  ctx.lineTo(-20, h + 20);
  ctx.closePath();
  const grass = ctx.createLinearGradient(0, flight.fenceY, 0, h);
  grass.addColorStop(0, COLORS.grassFar);
  grass.addColorStop(0.55, '#17492f');
  grass.addColorStop(1, COLORS.grassNear);
  ctx.fillStyle = grass;
  ctx.fill();

  ctx.save();
  ctx.clip();

  // Radial mowing wedges.
  const segments = 20;
  for (let i = 0; i < segments; i += 1) {
    const a0 = (-72 + (i * 144) / segments) * (Math.PI / 180);
    const a1 = (-72 + ((i + 1) * 144) / segments) * (Math.PI / 180);
    const n0 = flightGroundPoint(
      layout,
      Math.cos(a0) * FENCE_DISTANCE,
      Math.sin(a0) * FENCE_DISTANCE,
    );
    const n1 = flightGroundPoint(
      layout,
      Math.cos(a1) * FENCE_DISTANCE,
      Math.sin(a1) * FENCE_DISTANCE,
    );
    ctx.fillStyle = i % 2 === 0 ? COLORS.stripeA : COLORS.stripeB;
    ctx.globalAlpha = 0.5;
    ctx.beginPath();
    ctx.moveTo(layout.cx, flight.plateY);
    ctx.lineTo(n0.x, n0.y);
    ctx.lineTo(n1.x, n1.y);
    ctx.closePath();
    ctx.fill();
  }
  ctx.globalAlpha = 1;

  // Warning track.
  ctx.beginPath();
  for (let angle = -70; angle <= 70; angle += 3) {
    const rad = (angle * Math.PI) / 180;
    const point = flightGroundPoint(
      layout,
      Math.cos(rad) * FENCE_DISTANCE * 0.985,
      Math.sin(rad) * FENCE_DISTANCE * 0.985,
    );
    if (angle === -70) ctx.moveTo(point.x, point.y);
    else ctx.lineTo(point.x, point.y);
  }
  for (let angle = 70; angle >= -70; angle -= 3) {
    const rad = (angle * Math.PI) / 180;
    const point = flightGroundPoint(
      layout,
      Math.cos(rad) * FENCE_DISTANCE * 0.93,
      Math.sin(rad) * FENCE_DISTANCE * 0.93,
    );
    ctx.lineTo(point.x, point.y);
  }
  ctx.closePath();
  ctx.fillStyle = 'rgba(122, 74, 42, 0.75)';
  ctx.fill();

  // Infield dirt diamond.
  const p1 = flightGroundPoint(layout, 19.4, 19.4);
  const p2 = flightGroundPoint(layout, 38.8, 0);
  const p3 = flightGroundPoint(layout, 19.4, -19.4);
  ctx.beginPath();
  ctx.moveTo(layout.cx, flight.plateY);
  ctx.lineTo(p1.x, p1.y);
  ctx.lineTo(p2.x, p2.y);
  ctx.lineTo(p3.x, p3.y);
  ctx.closePath();
  ctx.fillStyle = COLORS.dirt;
  ctx.fill();
  ctx.strokeStyle = 'rgba(255, 230, 196, 0.18)';
  ctx.lineWidth = 1.5;
  ctx.stroke();

  // Mound.
  const mound = flightGroundPoint(layout, 18.4, 0);
  const moundP = Math.pow(18.4 / FENCE_DISTANCE, 0.72);
  const moundRadius = Math.max(7, (layout.flight.halfW * moundP * 2.7) / 18.4);
  ctx.fillStyle = COLORS.dirtLight;
  ctx.beginPath();
  ctx.ellipse(mound.x, mound.y, moundRadius, moundRadius * 0.36, 0, 0, TAU);
  ctx.fill();

  // Foul lines and poles.
  const rightPole = flightGroundPoint(
    layout,
    FENCE_DISTANCE * Math.cos(Math.PI / 4),
    FENCE_DISTANCE * Math.sin(Math.PI / 4),
  );
  const leftPole = flightGroundPoint(
    layout,
    FENCE_DISTANCE * Math.cos(Math.PI / 4),
    -FENCE_DISTANCE * Math.sin(Math.PI / 4),
  );
  ctx.strokeStyle = 'rgba(244, 234, 216, 0.75)';
  ctx.lineWidth = Math.max(1.4, layout.w * 0.0016);
  ctx.setLineDash([6, 5]);
  ctx.beginPath();
  ctx.moveTo(layout.flight.cx, flight.plateY);
  ctx.lineTo(rightPole.x, rightPole.y);
  ctx.moveTo(layout.flight.cx, flight.plateY);
  ctx.lineTo(leftPole.x, leftPole.y);
  ctx.stroke();
  ctx.setLineDash([]);

  // Bases.
  drawBase(ctx, p1, layout.compact ? 5 : 6);
  drawBase(ctx, p2, layout.compact ? 5 : 6);
  drawBase(ctx, p3, layout.compact ? 5 : 6);
  drawBase(ctx, { x: layout.flight.cx, y: flight.plateY }, layout.compact ? 5 : 6);

  // Distance arc label.
  text(
    ctx,
    `${FENCE_DISTANCE} m`,
    layout.flight.cx,
    flight.fenceY + 16,
    layout.compact ? 9 : 10,
    700,
    'rgba(255, 220, 160, 0.6)',
    'center',
  );

  // Fence band along the arc.
  ctx.beginPath();
  for (let angle = -70; angle <= 70; angle += 2) {
    const rad = (angle * Math.PI) / 180;
    const point = flightGroundPoint(
      layout,
      Math.cos(rad) * FENCE_DISTANCE,
      Math.sin(rad) * FENCE_DISTANCE,
    );
    if (angle === -70) ctx.moveTo(point.x, point.y);
    else ctx.lineTo(point.x, point.y);
  }
  ctx.strokeStyle = 'rgba(244, 234, 216, 0.85)';
  ctx.lineWidth = layout.compact ? 2 : 3;
  ctx.stroke();
  ctx.strokeStyle = 'rgba(12, 18, 30, 0.55)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let angle = -70; angle <= 70; angle += 10) {
    const rad = (angle * Math.PI) / 180;
    const point = flightGroundPoint(
      layout,
      Math.cos(rad) * FENCE_DISTANCE,
      Math.sin(rad) * FENCE_DISTANCE,
    );
    ctx.moveTo(point.x, point.y);
    ctx.lineTo(point.x, point.y - 12);
  }
  ctx.stroke();
  ctx.restore();

  drawFlightBall(ctx, layout, engine, visual);
  drawFlightResult(ctx, layout, engine, visual);
}

function drawFlightBall(
  ctx: CanvasRenderingContext2D,
  layout: BaseballLayout,
  engine: BaseballEngine,
  visual: VisualState,
): void {
  const flight = engine.flight;
  const play = engine.lastPlay;
  const points: Vec3[] = flight ? flight.points : engine.lastTrajectory;
  const finalPoint = engine.lastLanding
    ? flightGroundPoint(layout, engine.lastLanding.x, engine.lastLanding.z)
    : null;

  // Trail.
  if (points.length > 1) {
    for (let i = 1; i < points.length; i += 2) {
      const a = flightPoint(layout, points[i - 1]!);
      const b = flightPoint(layout, points[i]!);
      const fade = i / points.length;
      ctx.strokeStyle = `rgba(255, 232, 184, ${0.12 + fade * 0.6})`;
      ctx.lineWidth = 1.2 + fade * 2.2;
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.stroke();
    }
  }

  if (flight) {
    const point = flightPoint(layout, flight.position);
    const radius = layout.compact ? 4.5 : 5.5;
    if (!visual.reducedMotion) {
      const glow = ctx.createRadialGradient(point.x, point.y, 1, point.x, point.y, radius * 4);
      glow.addColorStop(0, 'rgba(255, 236, 180, 0.5)');
      glow.addColorStop(1, 'rgba(255, 236, 180, 0)');
      ctx.fillStyle = glow;
      ctx.fillRect(point.x - radius * 4, point.y - radius * 4, radius * 8, radius * 8);
    }
    // Shadow on the grass directly below the ball.
    const shadow = flightGroundPoint(layout, flight.position.x, flight.position.z);
    ctx.globalAlpha = 0.22;
    ctx.fillStyle = '#05100a';
    ctx.beginPath();
    ctx.ellipse(shadow.x, shadow.y, radius * 1.4, radius * 0.5, 0, 0, TAU);
    ctx.fill();
    ctx.globalAlpha = 1;
    drawBall(ctx, point.x, point.y, radius, visual.reducedMotion ? 0 : visual.timeMs / 90);
  }

  if (finalPoint && play) {
    const tone = playTone(play.kind);
    const pulse = visual.reducedMotion ? 0.55 : 0.4 + 0.3 * Math.sin(visual.timeMs / 220);
    ctx.strokeStyle = tone;
    ctx.globalAlpha = 0.6;
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.arc(finalPoint.x, finalPoint.y, 8 + pulse * 6, 0, TAU);
    ctx.stroke();
    ctx.globalAlpha = 1;
    ctx.fillStyle = tone;
    ctx.beginPath();
    ctx.arc(finalPoint.x, finalPoint.y, 2.6, 0, TAU);
    ctx.fill();
  }
}

function drawFlightResult(
  ctx: CanvasRenderingContext2D,
  layout: BaseballLayout,
  engine: BaseballEngine,
  visual: VisualState,
): void {
  const play = engine.lastPlay;
  if (!play || play.distance <= 0) return;
  const age = visual.resultAgeMs;
  if (age < 0) return;
  const appear = clamp(age / 180, 0, 1);
  const tone = playTone(play.kind);
  const compact = layout.compact;
  const bw = Math.min(layout.w - 28, compact ? 250 : 320);
  const bh = compact ? 56 : 64;
  const x = layout.cx - bw / 2;
  const y = layout.contentBottom - bh - (layout.short ? 8 : 14);
  ctx.globalAlpha = appear;
  roundRectPath(ctx, x, y, bw, bh, 12);
  ctx.fillStyle = 'rgba(9, 15, 27, 0.86)';
  ctx.fill();
  ctx.strokeStyle = tone;
  ctx.globalAlpha = appear * 0.55;
  ctx.lineWidth = 1.4;
  ctx.stroke();
  ctx.globalAlpha = appear;

  text(ctx, play.label, x + 14, y + (compact ? 22 : 25), compact ? 16 : 18, 900, tone, 'left');
  const timingText = play.timing ? `${timingLabel(play.timing)} · ` : '';
  text(
    ctx,
    `${timingText}${play.detail}`,
    x + 14,
    y + (compact ? 39 : 44),
    compact ? 10 : 11,
    600,
    'rgba(248, 241, 226, 0.72)',
    'left',
  );
  if (play.points > 0) {
    text(
      ctx,
      `+${play.points}`,
      x + bw - 14,
      y + (compact ? 26 : 30),
      compact ? 22 : 26,
      900,
      COLORS.gold,
      'right',
    );
  } else {
    text(
      ctx,
      '继续加油',
      x + bw - 14,
      y + (compact ? 26 : 30),
      compact ? 10 : 11,
      700,
      'rgba(248, 241, 226, 0.5)',
      'right',
    );
  }
  ctx.globalAlpha = 1;
}

function drawFlash(
  ctx: CanvasRenderingContext2D,
  layout: BaseballLayout,
  visual: VisualState,
): void {
  if (visual.flash <= 0.01) return;
  ctx.globalAlpha = visual.flash * 0.5;
  ctx.fillStyle = '#fff4d8';
  ctx.fillRect(0, 0, layout.w, layout.h);
  ctx.globalAlpha = 1;
}

function drawStartOverlay(
  ctx: CanvasRenderingContext2D,
  layout: BaseballLayout,
  visual: VisualState,
): void {
  const { w, h } = layout;
  ctx.fillStyle = 'rgba(5, 9, 18, 0.62)';
  ctx.fillRect(0, 0, w, h);

  const compact = layout.compact;
  const cardW = Math.min(w - 24, compact ? 340 : 440);
  const showRules = h > 460;
  const available = Math.max(180, layout.contentBottom - layout.contentTop - 10);
  const cardH = Math.min(available, compact ? (showRules ? 300 : 216) : showRules ? 330 : 236);
  const x = (w - cardW) / 2;
  const y = layout.contentTop + (available - cardH) / 2;
  roundRectPath(ctx, x, y, cardW, cardH, 18);
  ctx.fillStyle = 'rgba(12, 20, 36, 0.94)';
  ctx.fill();
  const edge = ctx.createLinearGradient(x, y, x + cardW, y + cardH);
  edge.addColorStop(0, 'rgba(255, 200, 97, 0.6)');
  edge.addColorStop(0.5, 'rgba(255, 255, 255, 0.16)');
  edge.addColorStop(1, 'rgba(126, 226, 168, 0.4)');
  ctx.strokeStyle = edge;
  ctx.lineWidth = 1.4;
  ctx.stroke();

  const pad = compact ? 18 : 24;
  text(
    ctx,
    'SUNSET PARK',
    x + cardW / 2,
    y + (compact ? 24 : 30),
    compact ? 9 : 10,
    800,
    COLORS.gold,
    'center',
  );
  text(
    ctx,
    '棒球打击',
    x + cardW / 2,
    y + (compact ? 56 : 68),
    compact ? 30 : 38,
    900,
    COLORS.cream,
    'center',
  );
  text(
    ctx,
    `${PITCHES_PER_ROUND} 球打击练习 · 把握挥棒时机`,
    x + cardW / 2,
    y + (compact ? 78 : 94),
    compact ? 11 : 12.5,
    600,
    'rgba(248, 241, 226, 0.66)',
    'center',
  );

  if (showRules) {
    const rules = [
      ['1', '在球进垒的一瞬间挥棒，完美时机能把球送上看台'],
      ['2', '挥早会高飞、挥晚会滚地；← → 可以选择击球方向'],
      ['3', '10 球或 3 出局结束，安打得分、三振出局'],
    ];
    let ry = y + (compact ? 100 : 120);
    for (const [index, line] of rules) {
      ctx.fillStyle = 'rgba(255, 200, 97, 0.16)';
      ctx.beginPath();
      ctx.arc(x + pad + 9, ry - 3, 9, 0, TAU);
      ctx.fill();
      text(ctx, index, x + pad + 9, ry + 1, 10, 800, COLORS.gold, 'center');
      fitText(
        ctx,
        line,
        x + pad + 26,
        ry + 1,
        cardW - pad * 2 - 26,
        compact ? 10.5 : 11.5,
        600,
        'rgba(248, 241, 226, 0.82)',
        'left',
      );
      ry += compact ? 26 : 30;
    }
  }

  const infoY = y + cardH - (compact ? 58 : 66);
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.1)';
  ctx.beginPath();
  ctx.moveTo(x + pad, infoY - (compact ? 18 : 22));
  ctx.lineTo(x + cardW - pad, infoY - (compact ? 18 : 22));
  ctx.stroke();
  text(
    ctx,
    `历史最佳 ${visual.bestScore} 分 · 最远 ${Math.round(visual.longestHit)} 米`,
    x + cardW / 2,
    infoY,
    compact ? 10 : 11,
    600,
    'rgba(248, 241, 226, 0.6)',
    'center',
  );

  const pillW = Math.min(cardW - pad * 2, compact ? 236 : 270);
  const pillH = compact ? 32 : 36;
  const pillX = x + cardW / 2 - pillW / 2;
  const pillCenter = y + cardH - (compact ? 30 : 34);
  roundRectPath(ctx, pillX, pillCenter - pillH / 2, pillW, pillH, pillH / 2);
  ctx.fillStyle = 'rgba(255, 200, 97, 0.16)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(255, 200, 97, 0.55)';
  ctx.lineWidth = 1;
  ctx.stroke();
  text(
    ctx,
    '开始挑战 · 点击 / 空格',
    x + cardW / 2,
    pillCenter + (compact ? 4 : 4.5),
    compact ? 11.5 : 12.5,
    800,
    '#fff8e1',
    'center',
  );
}

function drawStars(
  ctx: CanvasRenderingContext2D,
  cx: number,
  y: number,
  count: number,
  radius: number,
): void {
  const gap = radius * 2.8;
  const start = cx - (gap * 4) / 2;
  for (let i = 0; i < 5; i += 1) {
    starPath(ctx, start + i * gap, y, radius);
    if (i < count) {
      ctx.fillStyle = COLORS.gold;
      ctx.fill();
    } else {
      ctx.strokeStyle = 'rgba(255, 200, 97, 0.3)';
      ctx.lineWidth = 1;
      ctx.stroke();
    }
  }
}

function drawResultOverlay(
  ctx: CanvasRenderingContext2D,
  layout: BaseballLayout,
  engine: BaseballEngine,
  visual: VisualState,
): void {
  const { w, h } = layout;
  ctx.fillStyle = 'rgba(5, 9, 18, 0.7)';
  ctx.fillRect(0, 0, w, h);

  const compact = layout.compact;
  const cardW = Math.min(w - 24, compact ? 340 : 460);
  const available = Math.max(200, layout.contentBottom - layout.contentTop - 10);
  const cardH = Math.min(available, compact ? 310 : 350);
  const x = (w - cardW) / 2;
  const y = layout.contentTop + (available - cardH) / 2;
  roundRectPath(ctx, x, y, cardW, cardH, 18);
  ctx.fillStyle = 'rgba(12, 20, 36, 0.95)';
  ctx.fill();
  ctx.strokeStyle = visual.newRecord ? 'rgba(255, 200, 97, 0.85)' : 'rgba(255, 255, 255, 0.18)';
  ctx.lineWidth = 1.6;
  ctx.stroke();

  const pad = compact ? 18 : 24;
  text(
    ctx,
    '本局结束',
    x + cardW / 2,
    y + (compact ? 26 : 32),
    compact ? 11 : 12.5,
    700,
    'rgba(248, 241, 226, 0.6)',
    'center',
  );
  text(
    ctx,
    String(engine.score),
    x + cardW / 2,
    y + (compact ? 70 : 82),
    compact ? 44 : 54,
    900,
    COLORS.gold,
    'center',
  );
  text(
    ctx,
    '得分',
    x + cardW / 2,
    y + (compact ? 86 : 100),
    compact ? 10 : 11,
    700,
    'rgba(248, 241, 226, 0.55)',
    'center',
  );

  drawStars(ctx, x + cardW / 2, y + (compact ? 112 : 130), visual.stars, compact ? 7 : 8);
  text(
    ctx,
    visual.rating,
    x + cardW / 2,
    y + (compact ? 136 : 158),
    compact ? 13 : 15,
    800,
    COLORS.cream,
    'center',
  );

  if (visual.newRecord) {
    const bw = 90;
    const bx = x + cardW / 2 - bw / 2;
    const by = y + (compact ? 146 : 168);
    roundRectPath(ctx, bx, by, bw, 20, 10);
    ctx.fillStyle = 'rgba(255, 200, 97, 0.18)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(255, 200, 97, 0.65)';
    ctx.lineWidth = 1;
    ctx.stroke();
    text(ctx, '新纪录！', x + cardW / 2, by + 14, 10.5, 800, COLORS.gold, 'center');
  }

  const stats = [
    { label: '安打', value: String(engine.hits) },
    { label: '本垒打', value: String(engine.homeRuns) },
    { label: '最远', value: `${Math.round(engine.longestHit)}m` },
    { label: '三振', value: String(engine.strikeouts) },
  ];
  const statY = y + (compact ? 182 : 208);
  const cellW = (cardW - pad * 2) / stats.length;
  for (let i = 0; i < stats.length; i += 1) {
    const item = stats[i]!;
    const cx = x + pad + cellW * i + cellW / 2;
    text(ctx, item.value, cx, statY, compact ? 17 : 19, 900, COLORS.cream, 'center');
    text(
      ctx,
      item.label,
      cx,
      statY + (compact ? 15 : 17),
      compact ? 9.5 : 10,
      600,
      'rgba(248, 241, 226, 0.55)',
      'center',
    );
  }

  text(
    ctx,
    `历史最佳 ${visual.bestScore} 分 · 最远 ${Math.round(visual.longestHit)} 米`,
    x + cardW / 2,
    y + cardH - (compact ? 56 : 62),
    compact ? 10 : 11,
    600,
    'rgba(248, 241, 226, 0.6)',
    'center',
  );

  const pillW = Math.min(cardW - pad * 2, compact ? 236 : 270);
  const pillH = compact ? 32 : 36;
  const pillX = x + cardW / 2 - pillW / 2;
  const pillCenter = y + cardH - (compact ? 30 : 34);
  roundRectPath(ctx, pillX, pillCenter - pillH / 2, pillW, pillH, pillH / 2);
  ctx.fillStyle = 'rgba(255, 200, 97, 0.16)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(255, 200, 97, 0.55)';
  ctx.lineWidth = 1;
  ctx.stroke();
  text(
    ctx,
    '再来一局 · 点击 / 空格',
    x + cardW / 2,
    pillCenter + (compact ? 4 : 4.5),
    compact ? 11.5 : 12.5,
    800,
    '#fff8e1',
    'center',
  );
}

/** Draws one full frame. The caller clears the canvas and resets the transform. */
export function drawScene(
  ctx: CanvasRenderingContext2D,
  layout: BaseballLayout,
  engine: BaseballEngine,
  visual: VisualState,
): void {
  ctx.save();
  ctx.setTransform(layout.dpr, 0, 0, layout.dpr, 0, 0);
  ctx.textBaseline = 'alphabetic';

  const status: BaseballStatus = engine.status;
  const inFlightView =
    status === 'flying' ||
    (engine.lastPlay !== null &&
      engine.lastPlay.distance > 0 &&
      (status === 'swinging' || status === 'pitching'));

  if (inFlightView) {
    drawFlightView(ctx, layout, engine, visual);
  } else {
    drawSky(ctx, layout, visual);
    drawStands(ctx, layout, visual);
    drawBatterField(ctx, layout);
    drawOutfieldWall(ctx, layout);
    drawStrikeZone(ctx, layout, engine, visual);
    drawBatter(ctx, layout, visual);
    drawPitcher(ctx, layout, engine, visual);
    drawPitchBall(ctx, layout, engine, visual);
    drawSwingFeedback(ctx, layout, engine, visual);
  }

  if (status !== 'idle' && status !== 'finished') {
    if (!inFlightView) drawTimingBar(ctx, layout, engine, visual);
    drawHud(ctx, layout, engine, visual);
    drawBanner(ctx, layout, visual);
  }

  drawFlash(ctx, layout, visual);

  if (status === 'idle') drawStartOverlay(ctx, layout, visual);
  else if (status === 'finished') drawResultOverlay(ctx, layout, engine, visual);

  ctx.restore();
}
