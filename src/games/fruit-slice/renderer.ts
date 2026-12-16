/**
 * Canvas 2D artwork for Fruit Slice (果切达人).
 *
 * Every fruit, bomb, knife trail and HUD element is drawn here from primitives — no
 * images, fonts or audio files. The renderer is browser-only: it receives an existing
 * context plus a pure snapshot, and never mutates game rules.
 */

import type { EndReason, Entity, FruitKind, RunStatus } from './engine';

export const FONT_FAMILY =
  'system-ui, "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif';

export interface FruitLook {
  outer: string;
  outerDark: string;
  outerLight: string;
  flesh: string;
  fleshDark: string;
  seed: string;
}

export const FRUIT_LOOKS: Readonly<Record<FruitKind, FruitLook>> = {
  watermelon: {
    outer: '#3f9c4a',
    outerDark: '#1d6b36',
    outerLight: '#9bdd7f',
    flesh: '#ff6b81',
    fleshDark: '#d9435d',
    seed: '#2b1a20',
  },
  orange: {
    outer: '#f6942e',
    outerDark: '#b65d10',
    outerLight: '#ffc46b',
    flesh: '#ffc247',
    fleshDark: '#f59e0b',
    seed: '#fff3cf',
  },
  apple: {
    outer: '#e5484d',
    outerDark: '#9f1d26',
    outerLight: '#ff9094',
    flesh: '#fbead1',
    fleshDark: '#e6cba6',
    seed: '#4a2c1c',
  },
  lemon: {
    outer: '#f2cf3a',
    outerDark: '#bd9410',
    outerLight: '#fff08a',
    flesh: '#fff3a8',
    fleshDark: '#efd45c',
    seed: '#d4b23a',
  },
  peach: {
    outer: '#f97f9a',
    outerDark: '#c94f6d',
    outerLight: '#ffbccb',
    flesh: '#ffc078',
    fleshDark: '#f59e5f',
    seed: '#7a3b2e',
  },
};

export const BOMB_LOOK = {
  body: '#232a36',
  bodyLight: '#55647c',
  bodyDark: '#0c1017',
  fuse: '#c99445',
  spark: '#ffd166',
  danger: '#f87171',
} as const;

const HUD_GOLD = '#fbbf24';
const HUD_TEXT = '#f8fafc';
const HUD_MUTED = '#94a3b8';

export interface FruitSliceLayout {
  /** Canvas CSS width. */
  w: number;
  /** Canvas CSS height. */
  h: number;
  dpr: number;
  /** Typography / spacing unit derived from the smaller viewport side. */
  unit: number;
}

export function computeLayout(width: number, height: number, dpr: number): FruitSliceLayout {
  const w = Math.max(1, width);
  const h = Math.max(1, height);
  const safeDpr = Number.isFinite(dpr) && dpr > 0 ? dpr : 1;
  return {
    w,
    h,
    dpr: safeDpr,
    unit: clamp(Math.min(w / 420, h / 720), 0.62, 1.5),
  };
}

export interface TrailPoint {
  x: number;
  y: number;
  /** Timestamp (ms) when the pointer sample was taken. */
  birth: number;
}

export interface SliceHalf {
  kind: FruitKind;
  x: number;
  y: number;
  radius: number;
  /** Direction of the cut in radians. */
  cutAngle: number;
  /** Which side of the blade this half flies toward. */
  dir: 1 | -1;
  vx: number;
  vy: number;
  spin: number;
  age: number;
  life: number;
}

export interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  color: string;
  life: number;
  maxLife: number;
}

export interface Floater {
  x: number;
  y: number;
  text: string;
  color: string;
  age: number;
  life: number;
  size: number;
}

export interface VisualState {
  status: RunStatus;
  score: number;
  best: number;
  combo: number;
  lives: number;
  maxLives: number;
  timeLeft: number;
  roundSeconds: number;
  entities: readonly Entity[];
  trail: readonly TrailPoint[];
  halves: readonly SliceHalf[];
  particles: readonly Particle[];
  floaters: readonly Floater[];
  newRecord: boolean;
  endReason: EndReason | null;
  bestCombo: number;
  sliced: number;
  missed: number;
  timeMs: number;
  reducedMotion: boolean;
  shakeX: number;
  shakeY: number;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function rgba(hex: string, alpha: number): string {
  const value = Number.parseInt(hex.slice(1), 16);
  const r = (value >> 16) & 255;
  const g = (value >> 8) & 255;
  const b = value & 255;
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

/** Deterministic 0..1 hash for small fixed decorations, stable across frames. */
function hash01(seed: number): number {
  const value = Math.sin(seed * 12.9898 + 78.233) * 43758.5453;
  return value - Math.floor(value);
}

function font(weight: number, size: number, unit: number): string {
  return `${weight} ${Math.max(9, Math.round(size * unit))}px ${FONT_FAMILY}`;
}

function roundedRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
  ctx.lineTo(x + w, y + h - radius);
  ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
  ctx.lineTo(x + radius, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.closePath();
}

function circlePath(ctx: CanvasRenderingContext2D, x: number, y: number, r: number): void {
  ctx.beginPath();
  ctx.arc(x, y, Math.max(0.1, r), 0, Math.PI * 2);
}

export function drawScene(
  ctx: CanvasRenderingContext2D,
  layout: FruitSliceLayout,
  state: VisualState,
): void {
  ctx.setTransform(layout.dpr, 0, 0, layout.dpr, 0, 0);
  ctx.clearRect(0, 0, layout.w, layout.h);
  drawBackground(ctx, layout, state);
  drawDecor(ctx, layout, state);

  ctx.save();
  ctx.translate(state.shakeX, state.shakeY);
  for (const entity of state.entities) drawEntity(ctx, entity, state.timeMs);
  for (const half of state.halves) drawHalf(ctx, half);
  for (const particle of state.particles) drawParticle(ctx, particle);
  drawTrail(ctx, state.trail, state.timeMs, layout.unit);
  for (const floater of state.floaters) drawFloater(ctx, floater, layout.unit);
  ctx.restore();

  drawHud(ctx, layout, state);
  drawOverlay(ctx, layout, state);
}

function drawBackground(
  ctx: CanvasRenderingContext2D,
  layout: FruitSliceLayout,
  state: VisualState,
): void {
  const { w, h } = layout;
  const bg = ctx.createLinearGradient(0, 0, 0, h);
  bg.addColorStop(0, '#0b1622');
  bg.addColorStop(0.55, '#0a151f');
  bg.addColorStop(1, '#0c1f21');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);

  const warm = ctx.createRadialGradient(
    w * 0.5,
    h * 1.02,
    4,
    w * 0.5,
    h * 1.02,
    Math.max(w, h) * 0.72,
  );
  warm.addColorStop(0, 'rgba(251, 146, 100, 0.18)');
  warm.addColorStop(0.55, 'rgba(251, 146, 100, 0.05)');
  warm.addColorStop(1, 'rgba(251, 146, 100, 0)');
  ctx.fillStyle = warm;
  ctx.fillRect(0, 0, w, h);

  const cool = ctx.createRadialGradient(
    w * 0.12,
    h * 0.08,
    4,
    w * 0.12,
    h * 0.08,
    Math.max(w, h) * 0.55,
  );
  cool.addColorStop(0, 'rgba(94, 234, 212, 0.1)');
  cool.addColorStop(1, 'rgba(94, 234, 212, 0)');
  ctx.fillStyle = cool;
  ctx.fillRect(0, 0, w, h);

  // Counter edge at the bottom of the fruit stall.
  const counterY = h * 0.925;
  ctx.fillStyle = 'rgba(4, 9, 14, 0.5)';
  ctx.fillRect(0, counterY, w, h - counterY);
  const edge = ctx.createLinearGradient(0, counterY, w, counterY);
  edge.addColorStop(0, 'rgba(251, 191, 36, 0)');
  edge.addColorStop(0.5, 'rgba(251, 191, 36, 0.28)');
  edge.addColorStop(1, 'rgba(251, 191, 36, 0)');
  ctx.strokeStyle = edge;
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(0, counterY);
  ctx.lineTo(w, counterY);
  ctx.stroke();

  // Ambient floating specks, generated deterministically.
  const speckCount = state.reducedMotion ? 8 : 18;
  const drift = state.reducedMotion ? 0 : (state.timeMs / 9000) % 1;
  for (let index = 0; index < speckCount; index += 1) {
    const seed = index * 7.31;
    const x = hash01(seed) * w;
    const y = ((hash01(seed + 3.7) + drift) % 1) * h * 0.86;
    const radius = 0.8 + hash01(seed + 9.1) * 1.7;
    ctx.fillStyle = index % 3 === 0 ? 'rgba(251, 191, 36, 0.16)' : 'rgba(255, 255, 255, 0.08)';
    ctx.beginPath();
    ctx.arc(x, y, radius, 0, Math.PI * 2);
    ctx.fill();
  }

  const vignette = ctx.createRadialGradient(
    w * 0.5,
    h * 0.46,
    Math.min(w, h) * 0.32,
    w * 0.5,
    h * 0.46,
    Math.max(w, h) * 0.78,
  );
  vignette.addColorStop(0, 'rgba(2, 6, 12, 0)');
  vignette.addColorStop(1, 'rgba(2, 6, 12, 0.6)');
  ctx.fillStyle = vignette;
  ctx.fillRect(0, 0, w, h);
}

/** A faint cutting-board groove pattern behind the fruit. */
function drawDecor(
  ctx: CanvasRenderingContext2D,
  layout: FruitSliceLayout,
  state: VisualState,
): void {
  const { w, h, unit } = layout;
  ctx.save();
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.06)';
  ctx.lineWidth = Math.max(1, unit);
  const margin = 22 * unit;
  const boards = 3;
  for (let index = 0; index < boards; index += 1) {
    const y = h * 0.62 + index * 34 * unit;
    ctx.beginPath();
    ctx.moveTo(margin, y);
    ctx.lineTo(w - margin, y);
    ctx.stroke();
  }

  if (!state.reducedMotion && state.status === 'playing') {
    const sweep = (state.timeMs / 2600) % 1;
    const x = -w * 0.2 + sweep * w * 1.4;
    const glow = ctx.createLinearGradient(x - 30 * unit, 0, x + 30 * unit, 0);
    glow.addColorStop(0, 'rgba(255, 255, 255, 0)');
    glow.addColorStop(0.5, 'rgba(255, 255, 255, 0.035)');
    glow.addColorStop(1, 'rgba(255, 255, 255, 0)');
    ctx.fillStyle = glow;
    ctx.fillRect(x - 30 * unit, 0, 60 * unit, h);
  }
  ctx.restore();
}

function drawEntity(ctx: CanvasRenderingContext2D, entity: Entity, timeMs: number): void {
  if (entity.kind === 'bomb') drawBomb(ctx, entity, timeMs);
  else drawFruit(ctx, entity, entity.kind);
}

function drawFruit(ctx: CanvasRenderingContext2D, entity: Entity, kind: FruitKind): void {
  const look = FRUIT_LOOKS[kind];
  const r = entity.radius;

  ctx.save();
  ctx.translate(entity.x, entity.y);
  ctx.rotate(entity.rotation);

  const halo = ctx.createRadialGradient(0, 0, r * 0.55, 0, 0, r * 1.5);
  halo.addColorStop(0, rgba(look.outer, 0.16));
  halo.addColorStop(1, rgba(look.outer, 0));
  ctx.fillStyle = halo;
  circlePath(ctx, 0, 0, r * 1.5);
  ctx.fill();

  const body = ctx.createRadialGradient(-r * 0.34, -r * 0.4, r * 0.16, 0, 0, r * 1.05);
  body.addColorStop(0, look.outerLight);
  body.addColorStop(0.56, look.outer);
  body.addColorStop(1, look.outerDark);
  ctx.fillStyle = body;
  circlePath(ctx, 0, 0, r);
  ctx.fill();

  ctx.save();
  circlePath(ctx, 0, 0, r);
  ctx.clip();

  if (kind === 'watermelon') {
    ctx.globalAlpha = 0.55;
    ctx.strokeStyle = look.outerDark;
    ctx.lineWidth = Math.max(1.6, r * 0.15);
    ctx.lineCap = 'round';
    for (let stripe = -2; stripe <= 2; stripe += 1) {
      const x = stripe * r * 0.42;
      ctx.beginPath();
      ctx.moveTo(x - r * 0.12, -r * 1.25);
      ctx.bezierCurveTo(x + r * 0.22, -r * 0.5, x + r * 0.22, r * 0.5, x - r * 0.12, r * 1.25);
      ctx.stroke();
    }
  } else if (kind === 'orange') {
    ctx.globalAlpha = 0.4;
    ctx.fillStyle = look.outerDark;
    for (let dot = 0; dot < 11; dot += 1) {
      const angle = hash01(entity.id * 13 + dot) * Math.PI * 2;
      const distance = r * (0.18 + hash01(entity.id * 7 + dot) * 0.66);
      const size = Math.max(0.7, r * 0.035);
      ctx.beginPath();
      ctx.arc(Math.cos(angle) * distance, Math.sin(angle) * distance, size, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 0.55;
    ctx.strokeStyle = look.outerDark;
    ctx.lineWidth = Math.max(1, r * 0.06);
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.22, 0, Math.PI * 2);
    ctx.stroke();
  } else if (kind === 'apple') {
    const shade = ctx.createLinearGradient(0, -r, 0, r);
    shade.addColorStop(0, rgba('#ffffff', 0));
    shade.addColorStop(1, rgba(look.outerDark, 0.45));
    ctx.fillStyle = shade;
    ctx.fillRect(-r, -r, r * 2, r * 2);
    ctx.globalAlpha = 0.35;
    ctx.fillStyle = look.outerDark;
    for (let freckle = 0; freckle < 6; freckle += 1) {
      const angle = hash01(entity.id * 11 + freckle) * Math.PI * 2;
      const distance = r * (0.35 + hash01(entity.id * 5 + freckle) * 0.5);
      ctx.beginPath();
      ctx.arc(
        Math.cos(angle) * distance,
        Math.sin(angle) * distance,
        Math.max(0.6, r * 0.03),
        0,
        Math.PI * 2,
      );
      ctx.fill();
    }
  } else if (kind === 'lemon') {
    ctx.globalAlpha = 0.32;
    ctx.fillStyle = look.outerDark;
    for (let pore = 0; pore < 14; pore += 1) {
      const angle = hash01(entity.id * 17 + pore) * Math.PI * 2;
      const distance = r * (0.2 + hash01(entity.id * 3 + pore) * 0.66);
      ctx.beginPath();
      ctx.arc(
        Math.cos(angle) * distance,
        Math.sin(angle) * distance,
        Math.max(0.5, r * 0.025),
        0,
        Math.PI * 2,
      );
      ctx.fill();
    }
  } else {
    const blush = ctx.createRadialGradient(r * 0.42, -r * 0.05, r * 0.1, r * 0.2, 0, r * 1.1);
    blush.addColorStop(0, rgba('#ffd6c9', 0.5));
    blush.addColorStop(1, rgba('#ffd6c9', 0));
    ctx.fillStyle = blush;
    ctx.fillRect(-r, -r, r * 2, r * 2);
    ctx.globalAlpha = 0.45;
    ctx.strokeStyle = look.outerDark;
    ctx.lineWidth = Math.max(1, r * 0.07);
    ctx.beginPath();
    ctx.moveTo(0, -r);
    ctx.quadraticCurveTo(r * 0.22, 0, 0, r);
    ctx.stroke();
  }

  // Glossy highlight inside the clipped body.
  ctx.globalAlpha = 0.28;
  ctx.fillStyle = '#ffffff';
  ctx.beginPath();
  ctx.ellipse(-r * 0.32, -r * 0.4, r * 0.34, r * 0.18, -0.7, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  // Lemon nubs poke out of the circle.
  if (kind === 'lemon') {
    ctx.fillStyle = look.outer;
    for (const side of [-1, 1]) {
      ctx.beginPath();
      ctx.ellipse(side * r * 0.98, 0, r * 0.12, r * 0.19, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = look.outerDark;
      ctx.lineWidth = Math.max(1, r * 0.03);
      ctx.stroke();
    }
  }

  // Stems and leaves sit above the fruit.
  if (kind === 'apple' || kind === 'peach') {
    ctx.strokeStyle = '#7c4a1e';
    ctx.lineWidth = Math.max(1.4, r * 0.12);
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(0, -r * 0.88);
    ctx.quadraticCurveTo(r * 0.1, -r * 1.16, r * 0.04, -r * 1.28);
    ctx.stroke();
    ctx.fillStyle = '#5fbf6a';
    ctx.beginPath();
    ctx.ellipse(r * 0.24, -r * 1.14, r * 0.22, r * 0.11, -0.55, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = 'rgba(21, 72, 33, 0.55)';
    ctx.lineWidth = Math.max(0.8, r * 0.025);
    ctx.stroke();
  }

  ctx.strokeStyle = 'rgba(255, 255, 255, 0.16)';
  ctx.lineWidth = Math.max(1, r * 0.05);
  circlePath(ctx, 0, 0, r - ctx.lineWidth * 0.5);
  ctx.stroke();

  ctx.restore();
}

function drawBomb(ctx: CanvasRenderingContext2D, entity: Entity, timeMs: number): void {
  const r = entity.radius;
  const pulse = 0.5 + 0.5 * Math.sin(timeMs / 180);

  ctx.save();
  ctx.translate(entity.x, entity.y);

  const halo = ctx.createRadialGradient(0, 0, r * 0.4, 0, 0, r * 1.8);
  halo.addColorStop(0, `rgba(248, 113, 113, ${0.16 + pulse * 0.12})`);
  halo.addColorStop(1, 'rgba(248, 113, 113, 0)');
  ctx.fillStyle = halo;
  circlePath(ctx, 0, 0, r * 1.8);
  ctx.fill();

  ctx.rotate(entity.rotation * 0.35);
  const body = ctx.createRadialGradient(-r * 0.36, -r * 0.42, r * 0.12, 0, 0, r * 1.04);
  body.addColorStop(0, BOMB_LOOK.bodyLight);
  body.addColorStop(0.5, BOMB_LOOK.body);
  body.addColorStop(1, BOMB_LOOK.bodyDark);
  ctx.fillStyle = body;
  circlePath(ctx, 0, 0, r);
  ctx.fill();

  ctx.strokeStyle = 'rgba(248, 113, 113, 0.5)';
  ctx.lineWidth = Math.max(1, r * 0.05);
  circlePath(ctx, 0, 0, r * 0.99);
  ctx.stroke();

  ctx.globalAlpha = 0.5;
  ctx.strokeStyle = BOMB_LOOK.bodyLight;
  ctx.lineWidth = Math.max(1, r * 0.08);
  ctx.beginPath();
  ctx.arc(0, 0, r * 0.62, -0.4, 1.1);
  ctx.stroke();
  ctx.globalAlpha = 1;

  ctx.fillStyle = 'rgba(255, 255, 255, 0.18)';
  ctx.beginPath();
  ctx.ellipse(-r * 0.34, -r * 0.42, r * 0.26, r * 0.14, -0.65, 0, Math.PI * 2);
  ctx.fill();

  // Fuse and spark.
  ctx.strokeStyle = BOMB_LOOK.fuse;
  ctx.lineWidth = Math.max(1.4, r * 0.13);
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(r * 0.16, -r * 0.9);
  ctx.quadraticCurveTo(r * 0.66, -r * 1.22, r * 0.82, -r * 1.02);
  ctx.stroke();

  const sparkRadius = r * (0.12 + pulse * 0.08);
  const spark = ctx.createRadialGradient(
    r * 0.84,
    -r * 1.02,
    1,
    r * 0.84,
    -r * 1.02,
    sparkRadius * 2.6,
  );
  spark.addColorStop(0, '#fff7d6');
  spark.addColorStop(0.4, BOMB_LOOK.spark);
  spark.addColorStop(1, 'rgba(251, 191, 36, 0)');
  ctx.fillStyle = spark;
  circlePath(ctx, r * 0.84, -r * 1.02, sparkRadius * 2.6);
  ctx.fill();

  ctx.restore();
}

function drawHalf(ctx: CanvasRenderingContext2D, half: SliceHalf): void {
  const t = clamp(half.age / half.life, 0, 1);
  const alpha = 1 - t * t;
  if (alpha <= 0.02) return;
  const look = FRUIT_LOOKS[half.kind];
  const r = half.radius;

  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.translate(half.x, half.y);
  ctx.rotate(half.cutAngle + (half.dir === 1 ? 0 : Math.PI) + half.spin * (half.age / 1000));

  const flesh = ctx.createRadialGradient(0, r * 0.1, r * 0.08, 0, 0, r * 1.06);
  flesh.addColorStop(0, look.flesh);
  flesh.addColorStop(0.72, look.flesh);
  flesh.addColorStop(1, look.fleshDark);
  ctx.fillStyle = flesh;
  ctx.beginPath();
  ctx.arc(0, 0, r, 0, Math.PI, false);
  ctx.closePath();
  ctx.fill();

  ctx.save();
  ctx.beginPath();
  ctx.arc(0, 0, r, 0, Math.PI, false);
  ctx.closePath();
  ctx.clip();

  // Rind along the curved edge.
  ctx.strokeStyle = look.outer;
  ctx.lineWidth = Math.max(2, r * 0.22);
  ctx.beginPath();
  ctx.arc(0, 0, r - r * 0.11, 0, Math.PI, false);
  ctx.stroke();
  ctx.strokeStyle = rgba(look.outerLight, 0.55);
  ctx.lineWidth = Math.max(1, r * 0.05);
  ctx.beginPath();
  ctx.arc(0, 0, r - r * 0.22, 0, Math.PI, false);
  ctx.stroke();

  if (half.kind === 'watermelon') {
    ctx.fillStyle = look.seed;
    const seeds: ReadonlyArray<readonly [number, number]> = [
      [0.22, 0.46],
      [0.56, 0.62],
      [-0.02, 0.72],
      [-0.5, 0.5],
      [0.42, 0.3],
    ];
    for (const [sx, sy] of seeds) {
      ctx.beginPath();
      ctx.ellipse(sx * r, sy * r, r * 0.05, r * 0.08, 0.4, 0, Math.PI * 2);
      ctx.fill();
    }
  } else if (half.kind === 'orange') {
    ctx.strokeStyle = rgba(look.fleshDark, 0.6);
    ctx.lineWidth = Math.max(1, r * 0.035);
    for (let segment = 1; segment < 7; segment += 1) {
      const angle = Math.PI + (segment / 7) * Math.PI;
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(Math.cos(angle) * r * 0.78, Math.sin(angle) * r * 0.78);
      ctx.stroke();
    }
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.14, 0, Math.PI, false);
    ctx.stroke();
  } else if (half.kind === 'apple') {
    ctx.fillStyle = look.seed;
    for (const [sx, sy] of [
      [0.18, 0.4],
      [0.34, 0.52],
    ] as const) {
      ctx.beginPath();
      ctx.ellipse(sx * r, sy * r, r * 0.06, r * 0.09, 0.5, 0, Math.PI * 2);
      ctx.fill();
    }
  } else if (half.kind === 'lemon') {
    ctx.strokeStyle = rgba(look.fleshDark, 0.65);
    ctx.lineWidth = Math.max(1, r * 0.03);
    for (let segment = 1; segment < 6; segment += 1) {
      const angle = Math.PI + (segment / 6) * Math.PI;
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(Math.cos(angle) * r * 0.72, Math.sin(angle) * r * 0.72);
      ctx.stroke();
    }
  } else {
    ctx.fillStyle = '#b45309';
    ctx.beginPath();
    ctx.ellipse(0, r * 0.34, r * 0.2, r * 0.26, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = 'rgba(120, 53, 15, 0.6)';
    ctx.lineWidth = Math.max(1, r * 0.03);
    ctx.stroke();
  }

  ctx.restore();

  ctx.strokeStyle = 'rgba(255, 255, 255, 0.22)';
  ctx.lineWidth = Math.max(1, r * 0.04);
  ctx.beginPath();
  ctx.moveTo(-r, 0);
  ctx.lineTo(r, 0);
  ctx.stroke();

  ctx.restore();
}

function drawParticle(ctx: CanvasRenderingContext2D, particle: Particle): void {
  const t = clamp(particle.life / particle.maxLife, 0, 1);
  if (t <= 0) return;
  ctx.globalAlpha = t;
  ctx.fillStyle = particle.color;
  ctx.beginPath();
  ctx.arc(particle.x, particle.y, particle.size * (0.5 + t * 0.5), 0, Math.PI * 2);
  ctx.fill();
  ctx.globalAlpha = 1;
}

const TRAIL_FADE_MS = 190;

function drawTrail(
  ctx: CanvasRenderingContext2D,
  trail: readonly TrailPoint[],
  timeMs: number,
  unit: number,
): void {
  if (trail.length < 2) return;
  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  const passes: ReadonlyArray<readonly [number, number, string]> = [
    [15, 0.12, '#ffd6e0'],
    [7, 0.42, '#ffe9ef'],
    [2.4, 0.95, '#ffffff'],
  ];
  for (const [width, alpha, color] of passes) {
    for (let index = 1; index < trail.length; index += 1) {
      const previous = trail[index - 1];
      const point = trail[index];
      const age = timeMs - point.birth;
      const k = clamp(1 - age / TRAIL_FADE_MS, 0, 1);
      if (k <= 0) continue;
      ctx.strokeStyle = color;
      ctx.globalAlpha = alpha * k;
      ctx.lineWidth = Math.max(0.8, width * unit * (0.35 + 0.65 * k));
      ctx.beginPath();
      ctx.moveTo(previous.x, previous.y);
      ctx.lineTo(point.x, point.y);
      ctx.stroke();
    }
  }
  ctx.globalAlpha = 1;
  ctx.restore();
}

function drawFloater(ctx: CanvasRenderingContext2D, floater: Floater, unit: number): void {
  const t = clamp(floater.age / floater.life, 0, 1);
  if (t >= 1) return;
  const alpha = t < 0.15 ? t / 0.15 : 1 - (t - 0.15) / 0.85;
  ctx.save();
  ctx.globalAlpha = clamp(alpha, 0, 1);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = font(800, floater.size * 1.6, unit);
  ctx.lineWidth = Math.max(2, 3 * unit);
  ctx.strokeStyle = 'rgba(6, 10, 16, 0.75)';
  const y = floater.y - t * 34 * unit;
  ctx.strokeText(floater.text, floater.x, y);
  const fill = ctx.createLinearGradient(0, y - 10 * unit, 0, y + 10 * unit);
  fill.addColorStop(0, '#fff7cc');
  fill.addColorStop(1, floater.color);
  ctx.fillStyle = fill;
  ctx.fillText(floater.text, floater.x, y);
  ctx.restore();
}

function drawHud(
  ctx: CanvasRenderingContext2D,
  layout: FruitSliceLayout,
  state: VisualState,
): void {
  const { w, unit } = layout;
  const pad = 12 * unit;
  const topH = 72 * unit;

  const shade = ctx.createLinearGradient(0, 0, 0, topH);
  shade.addColorStop(0, 'rgba(6, 12, 20, 0.82)');
  shade.addColorStop(0.75, 'rgba(6, 12, 20, 0.4)');
  shade.addColorStop(1, 'rgba(6, 12, 20, 0)');
  ctx.fillStyle = shade;
  ctx.fillRect(0, 0, w, topH);

  const labelSize = Math.max(9, 10 * unit);
  const scoreSize = 26 * unit;
  const smallSize = 15 * unit;

  ctx.textBaseline = 'alphabetic';
  ctx.textAlign = 'left';
  ctx.fillStyle = HUD_MUTED;
  ctx.font = font(600, labelSize, unit);
  ctx.fillText('得分', pad, 17 * unit);
  ctx.fillStyle = HUD_TEXT;
  ctx.font = font(800, scoreSize, unit);
  ctx.fillText(String(state.score).padStart(3, '0'), pad, 41 * unit);

  ctx.textAlign = 'right';
  ctx.fillStyle = HUD_MUTED;
  ctx.font = font(600, labelSize, unit);
  ctx.fillText('最高', w - pad, 17 * unit);
  ctx.fillStyle = HUD_GOLD;
  ctx.font = font(700, smallSize, unit);
  ctx.fillText(String(state.best), w - pad, 38 * unit);

  const remain = Math.max(0, state.timeLeft);
  ctx.fillStyle = remain <= 10 ? '#fca5a5' : HUD_TEXT;
  ctx.font = font(700, smallSize, unit);
  ctx.fillText(remain < 10 ? `${remain.toFixed(1)}s` : `${Math.ceil(remain)}s`, w - pad, 58 * unit);

  // Lives as little fruit dots.
  const dotRadius = 4.6 * unit;
  const dotY = 56 * unit;
  for (let index = 0; index < state.maxLives; index += 1) {
    const x = pad + dotRadius + index * (dotRadius * 2 + 5 * unit);
    if (index < state.lives) {
      const dot = ctx.createRadialGradient(
        x - dotRadius * 0.4,
        dotY - dotRadius * 0.4,
        1,
        x,
        dotY,
        dotRadius,
      );
      dot.addColorStop(0, '#ffd0d8');
      dot.addColorStop(1, '#fb7185');
      ctx.fillStyle = dot;
      ctx.beginPath();
      ctx.arc(x, dotY, dotRadius, 0, Math.PI * 2);
      ctx.fill();
    } else {
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.55)';
      ctx.lineWidth = Math.max(1, 1.2 * unit);
      ctx.beginPath();
      ctx.arc(x, dotY, dotRadius, 0, Math.PI * 2);
      ctx.stroke();
    }
  }

  // Time bar.
  const barY = 66 * unit;
  const barH = Math.max(3, 4.5 * unit);
  const barW = w - pad * 2;
  const ratio = state.roundSeconds > 0 ? clamp(state.timeLeft / state.roundSeconds, 0, 1) : 0;
  ctx.fillStyle = 'rgba(148, 163, 184, 0.2)';
  roundedRectPath(ctx, pad, barY, barW, barH, barH / 2);
  ctx.fill();
  if (ratio > 0) {
    const barColor = ratio > 0.33 ? '#34d399' : ratio > 0.15 ? '#fbbf24' : '#f87171';
    const fill = ctx.createLinearGradient(pad, 0, pad + barW, 0);
    fill.addColorStop(0, rgba(barColor, 0.75));
    fill.addColorStop(1, barColor);
    ctx.fillStyle = fill;
    roundedRectPath(ctx, pad, barY, Math.max(barH, barW * ratio), barH, barH / 2);
    ctx.fill();
  }

  // Combo pill.
  if (state.combo >= 2) {
    const pulse = state.reducedMotion ? 0 : 1 + Math.sin(state.timeMs / 140) * 0.04;
    const text = `连击 ×${state.combo}`;
    ctx.font = font(800, 12 * unit * pulse, unit);
    const textWidth = ctx.measureText(text).width;
    const pillW = textWidth + 22 * unit;
    const pillH = 22 * unit;
    const cx = w / 2;
    const pillY = 13 * unit;
    ctx.fillStyle = 'rgba(251, 113, 133, 0.18)';
    roundedRectPath(ctx, cx - pillW / 2, pillY, pillW, pillH, pillH / 2);
    ctx.fill();
    ctx.strokeStyle = 'rgba(251, 113, 133, 0.5)';
    ctx.lineWidth = Math.max(1, 1.2 * unit);
    ctx.stroke();
    ctx.fillStyle = '#ffe4e6';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, cx, pillY + pillH / 2 + 0.5 * unit);
  }
}

function drawOverlay(
  ctx: CanvasRenderingContext2D,
  layout: FruitSliceLayout,
  state: VisualState,
): void {
  if (state.status === 'playing') return;
  const { w, h } = layout;
  ctx.save();
  ctx.fillStyle = 'rgba(4, 8, 14, 0.66)';
  ctx.fillRect(0, 0, w, h);

  if (state.status === 'paused') {
    drawPausedPanel(ctx, layout, state);
  } else if (state.status === 'finished') {
    drawFinishedPanel(ctx, layout, state);
  } else {
    drawIdlePanel(ctx, layout, state);
  }
  ctx.restore();
}

function panelBounds(
  layout: FruitSliceLayout,
  panelHeight: number,
): { x: number; y: number; w: number; h: number } {
  const { w, h, unit } = layout;
  const panelW = Math.min(w - 24 * unit, 420 * unit);
  const height = Math.min(panelHeight, h - 18 * unit);
  return {
    x: (w - panelW) / 2,
    y: Math.max(9 * unit, (h - height) / 2),
    w: panelW,
    h: height,
  };
}

function drawPanelFrame(
  ctx: CanvasRenderingContext2D,
  panel: { x: number; y: number; w: number; h: number },
  unit: number,
): void {
  roundedRectPath(ctx, panel.x, panel.y, panel.w, panel.h, 22 * unit);
  const fill = ctx.createLinearGradient(panel.x, panel.y, panel.x, panel.y + panel.h);
  fill.addColorStop(0, 'rgba(18, 33, 48, 0.96)');
  fill.addColorStop(1, 'rgba(9, 17, 27, 0.97)');
  ctx.fillStyle = fill;
  ctx.fill();
  ctx.strokeStyle = 'rgba(253, 164, 175, 0.28)';
  ctx.lineWidth = Math.max(1, 1.3 * unit);
  ctx.stroke();

  // Inner hairline for a stall-sign feel.
  roundedRectPath(
    ctx,
    panel.x + 5 * unit,
    panel.y + 5 * unit,
    panel.w - 10 * unit,
    panel.h - 10 * unit,
    18 * unit,
  );
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.05)';
  ctx.lineWidth = 1;
  ctx.stroke();
}

function drawWatermelonLogo(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  radius: number,
): void {
  const look = FRUIT_LOOKS.watermelon;
  ctx.save();
  ctx.translate(cx, cy);
  // Slice lying with the rind at the bottom.
  ctx.beginPath();
  ctx.arc(0, 0, radius, Math.PI, 0, false);
  ctx.closePath();
  ctx.fillStyle = look.flesh;
  ctx.fill();
  ctx.strokeStyle = look.outer;
  ctx.lineWidth = radius * 0.22;
  ctx.beginPath();
  ctx.arc(0, 0, radius, Math.PI, 0, false);
  ctx.stroke();
  ctx.fillStyle = rgba(look.seed, 0.9);
  for (const [sx, sy] of [
    [-0.42, -0.26],
    [0, -0.46],
    [0.42, -0.26],
    [-0.2, -0.14],
    [0.2, -0.14],
  ] as const) {
    ctx.beginPath();
    ctx.ellipse(sx * radius, sy * radius, radius * 0.05, radius * 0.08, 0.3, 0, Math.PI * 2);
    ctx.fill();
  }
  // A little knife slash across the slice.
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.85)';
  ctx.lineWidth = Math.max(1.5, radius * 0.07);
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(-radius * 1.15, -radius * 0.15);
  ctx.lineTo(radius * 1.15, -radius * 0.15);
  ctx.stroke();
  ctx.restore();
}

function drawCta(
  ctx: CanvasRenderingContext2D,
  cx: number,
  y: number,
  width: number,
  height: number,
  label: string,
  unit: number,
  pulse: number,
): void {
  ctx.save();
  const glow = ctx.createLinearGradient(cx - width / 2, y, cx + width / 2, y);
  glow.addColorStop(0, 'rgba(251, 113, 133, 0.35)');
  glow.addColorStop(1, 'rgba(245, 158, 11, 0.35)');
  ctx.globalAlpha = 0.35 + pulse * 0.25;
  roundedRectPath(
    ctx,
    cx - width / 2 - 4 * unit,
    y - 4 * unit,
    width + 8 * unit,
    height + 8 * unit,
    (height + 8 * unit) / 2,
  );
  ctx.fillStyle = glow;
  ctx.fill();
  ctx.globalAlpha = 1;

  const fill = ctx.createLinearGradient(cx - width / 2, y, cx + width / 2, y);
  fill.addColorStop(0, '#fb7185');
  fill.addColorStop(1, '#f59e0b');
  roundedRectPath(ctx, cx - width / 2, y, width, height, height / 2);
  ctx.fillStyle = fill;
  ctx.fill();

  ctx.fillStyle = '#241019';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = font(800, 14, unit);
  ctx.fillText(label, cx, y + height / 2 + 0.5 * unit);
  ctx.restore();
}

function drawIdlePanel(
  ctx: CanvasRenderingContext2D,
  layout: FruitSliceLayout,
  state: VisualState,
): void {
  const { unit } = layout;
  const panel = panelBounds(layout, 392 * unit);
  drawPanelFrame(ctx, panel, unit);
  const cx = panel.x + panel.w / 2;

  drawWatermelonLogo(ctx, cx, panel.y + 64 * unit, 30 * unit);

  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';
  const title = ctx.createLinearGradient(cx - 90 * unit, 0, cx + 90 * unit, 0);
  title.addColorStop(0, '#fecdd3');
  title.addColorStop(0.55, '#fff7ed');
  title.addColorStop(1, '#fbbf24');
  ctx.fillStyle = title;
  ctx.font = font(900, 27 * unit, unit);
  ctx.fillText('果切达人', cx, panel.y + 128 * unit);

  ctx.fillStyle = '#cbd5e1';
  ctx.font = font(600, 11 * unit, unit);
  ctx.fillText('60 秒 · 三条命 · 滑出一刀多切', cx, panel.y + 150 * unit);

  const rules: ReadonlyArray<readonly [string, string]> = [
    ['1', '按住鼠标 / 手指滑动切水果'],
    ['2', '一刀多切有加成，连击叠倍率'],
    ['3', '漏掉水果或切到炸弹 -1 命'],
    ['4', '命数耗尽或时间到即结算'],
  ];
  const rulesTop = panel.y + 178 * unit;
  rules.forEach(([marker, text], index) => {
    const lineY = rulesTop + index * 25 * unit;
    ctx.fillStyle = index === 2 ? 'rgba(251, 113, 133, 0.9)' : 'rgba(251, 191, 36, 0.9)';
    ctx.font = font(800, 10.5 * unit, unit);
    ctx.textAlign = 'left';
    ctx.fillText(marker, panel.x + 34 * unit, lineY);
    ctx.fillStyle = '#dbe4ee';
    ctx.font = font(500, 11.5 * unit, unit);
    ctx.fillText(text, panel.x + 52 * unit, lineY);
  });

  const pulse = state.reducedMotion ? 0 : 0.5 + 0.5 * Math.sin(state.timeMs / 420);
  drawCta(
    ctx,
    cx,
    panel.y + panel.h - 88 * unit,
    Math.min(panel.w - 56 * unit, 210 * unit),
    46 * unit,
    '开始切果',
    unit,
    pulse,
  );

  ctx.textAlign = 'center';
  ctx.fillStyle = 'rgba(148, 163, 184, 0.9)';
  ctx.font = font(500, 9.5 * unit, unit);
  ctx.fillText('点击任意位置或按空格 / Enter 开始', cx, panel.y + panel.h - 20 * unit);
}

function drawFinishedPanel(
  ctx: CanvasRenderingContext2D,
  layout: FruitSliceLayout,
  state: VisualState,
): void {
  const { unit } = layout;
  const panel = panelBounds(layout, 380 * unit);
  drawPanelFrame(ctx, panel, unit);
  const cx = panel.x + panel.w / 2;
  const timedOut = state.endReason === 'time';

  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = timedOut ? '#fbbf24' : '#fda4af';
  ctx.font = font(800, 12 * unit, unit);
  ctx.fillText(timedOut ? '时间到' : '命数用尽', cx, panel.y + 38 * unit);

  ctx.fillStyle = '#fff7ed';
  ctx.font = font(900, 24 * unit, unit);
  ctx.fillText('收刀结算', cx, panel.y + 70 * unit);

  ctx.fillStyle = HUD_MUTED;
  ctx.font = font(600, 10.5 * unit, unit);
  ctx.fillText('本局得分', cx, panel.y + 104 * unit);

  ctx.fillStyle = HUD_TEXT;
  ctx.font = font(900, 44 * unit, unit);
  ctx.fillText(String(state.score), cx, panel.y + 148 * unit);

  ctx.fillStyle = '#cbd5e1';
  ctx.font = font(500, 11 * unit, unit);
  ctx.fillText(
    `最高连击 ${state.bestCombo} · 切中 ${state.sliced} 个 · 失误 ${state.missed} 次`,
    cx,
    panel.y + 176 * unit,
  );

  if (state.newRecord) {
    const badgeW = 96 * unit;
    const badgeH = 24 * unit;
    const badgeY = panel.y + 192 * unit;
    roundedRectPath(ctx, cx - badgeW / 2, badgeY, badgeW, badgeH, badgeH / 2);
    ctx.fillStyle = 'rgba(251, 191, 36, 0.2)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(251, 191, 36, 0.7)';
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.fillStyle = HUD_GOLD;
    ctx.font = font(800, 10.5 * unit, unit);
    ctx.textBaseline = 'middle';
    ctx.fillText('★ 新纪录！', cx, badgeY + badgeH / 2 + 0.5 * unit);
    ctx.textBaseline = 'alphabetic';
  } else {
    ctx.fillStyle = 'rgba(148, 163, 184, 0.95)';
    ctx.font = font(600, 10.5 * unit, unit);
    ctx.fillText(`最高分 ${state.best}`, cx, panel.y + 208 * unit);
  }

  const pulse = state.reducedMotion ? 0 : 0.5 + 0.5 * Math.sin(state.timeMs / 420);
  drawCta(
    ctx,
    cx,
    panel.y + panel.h - 84 * unit,
    Math.min(panel.w - 56 * unit, 210 * unit),
    46 * unit,
    '再来一局',
    unit,
    pulse,
  );

  ctx.fillStyle = 'rgba(148, 163, 184, 0.9)';
  ctx.font = font(500, 9.5 * unit, unit);
  ctx.fillText('点击任意位置或按空格 / Enter 再来一局', cx, panel.y + panel.h - 20 * unit);
}

function drawPausedPanel(
  ctx: CanvasRenderingContext2D,
  layout: FruitSliceLayout,
  state: VisualState,
): void {
  const { unit } = layout;
  const panel = panelBounds(layout, 200 * unit);
  drawPanelFrame(ctx, panel, unit);
  const cx = panel.x + panel.w / 2;

  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = '#fecdd3';
  ctx.font = font(900, 25 * unit, unit);
  ctx.fillText('已暂停', cx, panel.y + 78 * unit);

  ctx.fillStyle = '#cbd5e1';
  ctx.font = font(500, 11.5 * unit, unit);
  ctx.fillText('点击顶部「继续」回到果摊', cx, panel.y + 108 * unit);

  ctx.fillStyle = 'rgba(148, 163, 184, 0.85)';
  ctx.font = font(500, 10 * unit, unit);
  ctx.fillText(
    `当前得分 ${state.score} · 剩余 ${Math.ceil(Math.max(0, state.timeLeft))} 秒`,
    cx,
    panel.y + 136 * unit,
  );
}
