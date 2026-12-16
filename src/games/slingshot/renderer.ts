/**
 * Canvas renderer for Slingshot (弹弓打靶).
 *
 * Original cartoon meadow: layered sky gradients with drifting clouds and distant
 * pines, a mown grass field, a wooden slingshot with stretched rubber bands, round
 * wooden / iron / bubble targets on posts, a dotted aiming preview, debris particles
 * and floating score text. Everything is Canvas 2D primitives plus Chinese system
 * fonts — no images, no remote assets. `prefers-reduced-motion` removes drifting
 * clouds, twinkles and most particles.
 */

import {
  BALL_RADIUS,
  MAX_PULL,
  SLING_ANCHOR_X,
  SLING_ANCHOR_Y,
  WORLD_HEIGHT,
  WORLD_VIEW_BELOW_GROUND,
  WORLD_WIDTH,
  aimLabel,
  simulatePull,
  type BallState,
  type LevelResult,
  type SlingshotStatus,
  type TargetState,
  type Vec2,
} from './engine';
import { LEVELS } from './levels';

export const FONT_FAMILY =
  'system-ui, "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif';

const TAU = Math.PI * 2;

const COLORS = {
  ink: '#0f1b24',
  cream: '#f6f1e4',
  muted: '#a9bcc7',
  gold: '#f4c95d',
  goldDeep: '#d99a2b',
  red: '#dd5b4b',
  wood: '#8c5a2b',
  woodLight: '#c98e4f',
  woodDark: '#5b3a1c',
  band: '#7c4038',
  bandLight: '#b25a49',
  leather: '#4a3220',
  leatherLight: '#76502f',
  card: 'rgba(9, 20, 27, 0.94)',
  cardBorder: 'rgba(244, 201, 93, 0.4)',
  line: 'rgba(255, 255, 255, 0.16)',
  white: '#f8fafc',
  green: '#6ee7b7',
  danger: '#f87171',
  steel: '#c3ccd6',
  steelDark: '#66727f',
  bubble: '#7ddcf2',
  bubbleDeep: '#2f9db8',
} as const;

interface SceneTheme {
  skyTop: string;
  skyMid: string;
  skyLow: string;
  sun: string;
  sunGlow: string;
  cloud: string;
  hillFar: string;
  hillNear: string;
  tree: string;
  groundTop: string;
  groundMid: string;
  groundDeep: string;
  grass: string;
  grassLight: string;
  night: boolean;
}

const THEMES: SceneTheme[] = [
  {
    skyTop: '#1d4f66',
    skyMid: '#4f93a8',
    skyLow: '#d7ead9',
    sun: '#ffe9a8',
    sunGlow: 'rgba(255, 233, 168, 0.5)',
    cloud: 'rgba(255, 255, 255, 0.5)',
    hillFar: '#8fb4a5',
    hillNear: '#5d8f74',
    tree: '#37634c',
    groundTop: '#6fae5b',
    groundMid: '#3f7f45',
    groundDeep: '#234a2c',
    grass: 'rgba(255, 255, 255, 0.2)',
    grassLight: 'rgba(220, 255, 200, 0.28)',
    night: false,
  },
  {
    skyTop: '#522c52',
    skyMid: '#c0695d',
    skyLow: '#f8d9a4',
    sun: '#ffd27a',
    sunGlow: 'rgba(255, 196, 120, 0.55)',
    cloud: 'rgba(255, 244, 224, 0.45)',
    hillFar: '#a98a8f',
    hillNear: '#7d6c67',
    tree: '#4a4244',
    groundTop: '#a68a52',
    groundMid: '#75633a',
    groundDeep: '#40371f',
    grass: 'rgba(255, 246, 214, 0.2)',
    grassLight: 'rgba(255, 240, 190, 0.24)',
    night: false,
  },
  {
    skyTop: '#12314e',
    skyMid: '#3f7c9f',
    skyLow: '#cfe7ef',
    sun: '#f7f4e3',
    sunGlow: 'rgba(230, 245, 255, 0.42)',
    cloud: 'rgba(255, 255, 255, 0.46)',
    hillFar: '#93b5b9',
    hillNear: '#5d8c8a',
    tree: '#355f5c',
    groundTop: '#64a36f',
    groundMid: '#37734e',
    groundDeep: '#1d4530',
    grass: 'rgba(255, 255, 255, 0.18)',
    grassLight: 'rgba(210, 250, 230, 0.26)',
    night: false,
  },
  {
    skyTop: '#0a1626',
    skyMid: '#1b3a57',
    skyLow: '#4a6f80',
    sun: '#e8f1ff',
    sunGlow: 'rgba(200, 225, 255, 0.35)',
    cloud: 'rgba(210, 230, 245, 0.22)',
    hillFar: '#2d4b55',
    hillNear: '#1e3b3b',
    tree: '#142c2a',
    groundTop: '#3c6d52',
    groundMid: '#24503b',
    groundDeep: '#102a20',
    grass: 'rgba(190, 235, 220, 0.16)',
    grassLight: 'rgba(180, 240, 220, 0.2)',
    night: true,
  },
];

export interface SlingshotLayout {
  w: number;
  h: number;
  dpr: number;
  toolbarH: number;
  hudH: number;
  contentTop: number;
  /** Screen pixels per world unit. */
  scale: number;
  /** Screen x of world x = 0. */
  originX: number;
  /** Screen y of world y = 0 (the ground line). */
  groundY: number;
  /** Screen y of world y = 12.5 (top of the playfield). */
  viewTop: number;
  compact: boolean;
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
  rotation: number;
  spin: number;
  shape: 'shard' | 'dot';
}

export interface Floater {
  x: number;
  y: number;
  text: string;
  color: string;
  life: number;
  maxLife: number;
}

export interface RingWave {
  x: number;
  y: number;
  radius: number;
  grow: number;
  life: number;
  maxLife: number;
  color: string;
}

export interface SlingshotVisual {
  status: SlingshotStatus;
  levelIndex: number;
  levelCount: number;
  levelName: string;
  menuLevel: number;
  unlocked: number;
  levelBests: readonly number[];
  bestScore: number;
  result: LevelResult | null;
  score: number;
  newBest: boolean;
  newLevelBest: boolean;
  ballsLeft: number;
  ballsTotal: number;
  targetsLeft: number;
  targetsTotal: number;
  wind: number;
  pullX: number;
  pullY: number;
  ball: BallState | null;
  particles: readonly Particle[];
  floaters: readonly Floater[];
  rings: readonly RingWave[];
  timeMs: number;
  reducedMotion: boolean;
  bannerText: string;
  bannerMs: number;
  /** 0..1 white flash after a strong hit. */
  flash: number;
  isLastLevel: boolean;
}

export type OverlayAction =
  'start' | 'next' | 'retry' | 'menu' | 'prev-level' | 'next-level' | 'resume';

export interface OverlayButton {
  action: OverlayAction;
  x: number;
  y: number;
  w: number;
  h: number;
  label: string;
  variant: 'primary' | 'secondary' | 'ghost';
  disabled?: boolean;
}

interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/** Deterministic pseudo-random in [0, 1) for static scenery detail. */
function hash(index: number): number {
  const value = Math.sin(index * 127.1 + 311.7) * 43758.5453;
  return value - Math.floor(value);
}

function roundedRect(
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
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

function setFont(ctx: CanvasRenderingContext2D, size: number, weight: number): void {
  ctx.font = `${weight} ${size}px ${FONT_FAMILY}`;
}

function drawText(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  size: number,
  weight: number,
  color: string,
  align: CanvasTextAlign = 'left',
  baseline: CanvasTextBaseline = 'alphabetic',
): void {
  setFont(ctx, size, weight);
  ctx.fillStyle = color;
  ctx.textAlign = align;
  ctx.textBaseline = baseline;
  ctx.fillText(text, x, y);
}

export function formatScore(value: number): string {
  const rounded = Math.max(0, Math.round(Number.isFinite(value) ? value : 0));
  return String(rounded).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

export function windLabel(wind: number): string {
  if (!Number.isFinite(wind) || Math.abs(wind) < 0.05) return '无风';
  return `风 ${wind > 0 ? '→' : '←'} ${Math.abs(wind).toFixed(1)}`;
}

export function computeLayout(
  width: number,
  height: number,
  dpr: number,
  toolbarH: number,
): SlingshotLayout {
  const w = Math.max(1, Math.floor(width));
  const h = Math.max(1, Math.floor(height));
  const top = Math.max(0, toolbarH);
  const compact = w < 430 || h < 520;
  const hudH = compact ? 44 : 52;
  const contentTop = top + hudH + (compact ? 4 : 6);
  const padX = compact ? 8 : 12;
  const availW = Math.max(1, w - padX * 2);
  const availH = Math.max(1, h - contentTop - 10);
  const worldViewHeight = WORLD_HEIGHT + WORLD_VIEW_BELOW_GROUND;
  const widthScale = availW / WORLD_WIDTH;
  const heightScale = availH / worldViewHeight;
  const scale = Math.max(3, Math.min(widthScale, heightScale));
  const originX = (w - WORLD_WIDTH * scale) / 2;

  let groundY: number;
  if (heightScale <= widthScale) {
    groundY = contentTop + WORLD_HEIGHT * scale;
  } else {
    const bottomLimit = h - 6 - WORLD_VIEW_BELOW_GROUND * scale;
    const minGround = contentTop + WORLD_HEIGHT * scale + 8;
    const target = contentTop + availH * (compact ? 0.7 : 0.66);
    groundY = clamp(target, Math.min(minGround, bottomLimit), Math.max(minGround, bottomLimit));
  }
  const viewTop = groundY - WORLD_HEIGHT * scale;

  return {
    w,
    h,
    dpr,
    toolbarH: top,
    hudH,
    contentTop,
    scale,
    originX,
    groundY,
    viewTop,
    compact,
  };
}

export function worldToScreen(layout: SlingshotLayout, x: number, y: number): Vec2 {
  return { x: layout.originX + x * layout.scale, y: layout.groundY - y * layout.scale };
}

export function screenToWorld(layout: SlingshotLayout, x: number, y: number): Vec2 {
  const scale = layout.scale > 0 ? layout.scale : 1;
  return { x: (x - layout.originX) / scale, y: (layout.groundY - y) / scale };
}

function themeFor(index: number): SceneTheme {
  const count = THEMES.length;
  return THEMES[((index % count) + count) % count];
}

function previewTargets(levelIndex: number): TargetState[] {
  const level = LEVELS[clamp(Math.floor(levelIndex), 0, LEVELS.length - 1)];
  if (!level) return [];
  return level.targets.map((target, id) => ({
    id,
    x: target.x,
    y: target.y,
    r: target.r,
    kind: target.kind,
    hp: target.hp ?? 1,
    maxHp: target.hp ?? 1,
    alive: true,
  }));
}

export function levelInfo(levelIndex: number): {
  name: string;
  targets: number;
  balls: number;
  wind: number;
} {
  const level = LEVELS[clamp(Math.floor(levelIndex), 0, LEVELS.length - 1)];
  if (!level) return { name: '', targets: 0, balls: 0, wind: 0 };
  return {
    name: level.name,
    targets: level.targets.length,
    balls: level.balls,
    wind: level.wind,
  };
}

function drawSky(
  ctx: CanvasRenderingContext2D,
  layout: SlingshotLayout,
  theme: SceneTheme,
  visual: SlingshotVisual,
): void {
  const sky = ctx.createLinearGradient(0, 0, 0, layout.groundY);
  sky.addColorStop(0, theme.skyTop);
  sky.addColorStop(0.55, theme.skyMid);
  sky.addColorStop(1, theme.skyLow);
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, layout.w, layout.groundY + 1);

  if (theme.night) {
    for (let index = 0; index < 46; index += 1) {
      const x = hash(index * 3 + 1) * layout.w;
      const y = hash(index * 3 + 2) * layout.groundY * 0.62;
      const twinkle = visual.reducedMotion
        ? 0.7
        : 0.5 + 0.35 * Math.sin(visual.timeMs / 900 + index);
      ctx.globalAlpha = 0.25 + hash(index * 3 + 3) * 0.55 * twinkle;
      ctx.fillStyle = '#eaf4ff';
      ctx.beginPath();
      ctx.arc(x, y, index % 7 === 0 ? 1.5 : 1, 0, TAU);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  const sunX = layout.w * 0.8;
  const sunY = layout.groundY - (layout.groundY - layout.contentTop) * 0.72;
  const sunR = (theme.night ? 0.7 : 1) * clamp(layout.w * 0.05, 20, 54);
  const glow = ctx.createRadialGradient(sunX, sunY, sunR * 0.2, sunX, sunY, sunR * 3.4);
  glow.addColorStop(0, theme.sunGlow);
  glow.addColorStop(1, 'rgba(255, 244, 200, 0)');
  ctx.fillStyle = glow;
  ctx.fillRect(sunX - sunR * 3.4, sunY - sunR * 3.4, sunR * 6.8, sunR * 6.8);
  ctx.fillStyle = theme.sun;
  ctx.beginPath();
  ctx.arc(sunX, sunY, sunR, 0, TAU);
  ctx.fill();
  if (theme.night) {
    ctx.fillStyle = 'rgba(150, 175, 200, 0.25)';
    ctx.beginPath();
    ctx.arc(sunX - sunR * 0.25, sunY - sunR * 0.15, sunR * 0.22, 0, TAU);
    ctx.arc(sunX + sunR * 0.3, sunY + sunR * 0.22, sunR * 0.14, 0, TAU);
    ctx.fill();
  }

  // Drifting clouds.
  const count = 7;
  for (let index = 0; index < count; index += 1) {
    const span = layout.w + 260;
    const drift = visual.reducedMotion ? 0 : (visual.timeMs * (0.006 + index * 0.0015)) % span;
    const baseX = hash(index * 5 + 9) * span;
    const x = ((baseX + drift) % span) - 130;
    const y = Math.min(layout.groundY - 36, layout.h * (0.05 + hash(index * 5 + 10) * 0.3));
    const scale = 0.6 + hash(index * 5 + 11) * 0.8;
    ctx.fillStyle = theme.cloud;
    ctx.beginPath();
    ctx.ellipse(x, y, 54 * scale, 14 * scale, 0, 0, TAU);
    ctx.ellipse(x - 34 * scale, y + 4 * scale, 30 * scale, 10 * scale, 0, 0, TAU);
    ctx.ellipse(x + 38 * scale, y + 5 * scale, 34 * scale, 11 * scale, 0, 0, TAU);
    ctx.fill();
  }

  // A few birds drifting across the sky.
  ctx.strokeStyle = theme.night ? 'rgba(220, 235, 250, 0.36)' : 'rgba(28, 52, 58, 0.32)';
  ctx.lineWidth = 1.4;
  for (let index = 0; index < 4; index += 1) {
    const span = layout.w + 90;
    const drift = visual.reducedMotion ? 0 : (visual.timeMs * (0.003 + index * 0.001)) % span;
    const bx = ((hash(index * 9 + 61) * span + drift) % span) - 45;
    const by = layout.h * (0.12 + hash(index * 9 + 62) * 0.2);
    const wing = 3 + hash(index * 9 + 63) * 3;
    ctx.beginPath();
    ctx.moveTo(bx - wing * 1.7, by);
    ctx.quadraticCurveTo(bx - wing * 0.8, by - wing, bx, by);
    ctx.quadraticCurveTo(bx + wing * 0.8, by - wing, bx + wing * 1.7, by);
    ctx.stroke();
  }

  // Distant hills.
  drawHill(ctx, layout.w, layout.groundY + 2, layout.h * 0.1, theme.hillFar, 0.55);
  drawHill(ctx, layout.w, layout.groundY + 2, layout.h * 0.065, theme.hillNear, 0.8);

  // Pines on the horizon.
  const pineCount = Math.max(6, Math.round(layout.w / 150));
  for (let index = 0; index < pineCount; index += 1) {
    const x = layout.originX + (hash(index * 7 + 21) * 0.82 + 0.1) * WORLD_WIDTH * layout.scale;
    const height = (0.7 + hash(index * 7 + 22) * 0.9) * layout.scale;
    const baseY = layout.groundY - layout.h * 0.012;
    ctx.fillStyle = theme.tree;
    ctx.globalAlpha = 0.65;
    ctx.beginPath();
    ctx.moveTo(x, baseY - height);
    ctx.lineTo(x + height * 0.32, baseY);
    ctx.lineTo(x - height * 0.32, baseY);
    ctx.closePath();
    ctx.fill();
    ctx.globalAlpha = 1;
  }
}

function drawHill(
  ctx: CanvasRenderingContext2D,
  width: number,
  baseY: number,
  height: number,
  color: string,
  alpha: number,
): void {
  ctx.globalAlpha = alpha;
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(-4, baseY);
  ctx.bezierCurveTo(
    width * 0.16,
    baseY - height,
    width * 0.3,
    baseY - height * 0.35,
    width * 0.48,
    baseY - height * 0.72,
  );
  ctx.bezierCurveTo(
    width * 0.64,
    baseY - height * 1.05,
    width * 0.82,
    baseY - height * 0.25,
    width + 4,
    baseY - height * 0.6,
  );
  ctx.lineTo(width + 4, baseY + 8);
  ctx.lineTo(-4, baseY + 8);
  ctx.closePath();
  ctx.fill();
  ctx.globalAlpha = 1;
}

function drawGround(
  ctx: CanvasRenderingContext2D,
  layout: SlingshotLayout,
  theme: SceneTheme,
): void {
  const ground = ctx.createLinearGradient(0, layout.groundY, 0, layout.h);
  ground.addColorStop(0, theme.groundTop);
  ground.addColorStop(0.32, theme.groundMid);
  ground.addColorStop(1, theme.groundDeep);
  ctx.fillStyle = ground;
  ctx.fillRect(0, layout.groundY, layout.w, layout.h - layout.groundY + 1);

  ctx.strokeStyle = 'rgba(255, 255, 255, 0.26)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(0, layout.groundY + 1);
  ctx.lineTo(layout.w, layout.groundY + 1);
  ctx.stroke();

  // Grass blades and little flowers in the near field.
  const step = Math.max(16, layout.w / 34);
  for (let x = 4; x < layout.w; x += step) {
    const seed = Math.round(x);
    const height = 4 + hash(seed) * 7;
    const lean = (hash(seed + 1) - 0.5) * 6;
    ctx.strokeStyle = theme.grass;
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(x, layout.groundY + 5 + hash(seed + 2) * 10);
    ctx.quadraticCurveTo(
      x + lean * 0.4,
      layout.groundY - height * 0.4,
      x + lean,
      layout.groundY - height,
    );
    ctx.stroke();
    if (hash(seed + 3) > 0.82) {
      ctx.fillStyle =
        hash(seed + 4) > 0.5 ? 'rgba(255, 214, 120, 0.7)' : 'rgba(255, 255, 255, 0.55)';
      ctx.beginPath();
      ctx.arc(x + lean, layout.groundY - height - 1.5, 1.6, 0, TAU);
      ctx.fill();
    }
  }

  // A few stones for texture.
  for (let index = 0; index < 5; index += 1) {
    const x = layout.originX + (0.08 + hash(index * 11 + 41) * 0.84) * WORLD_WIDTH * layout.scale;
    const y =
      layout.groundY + 14 + hash(index * 11 + 42) * Math.max(20, layout.h - layout.groundY - 26);
    ctx.fillStyle = 'rgba(24, 44, 30, 0.28)';
    ctx.beginPath();
    ctx.ellipse(x, y, 4 + hash(index * 11 + 43) * 6, 2 + hash(index * 11 + 44) * 3, 0.2, 0, TAU);
    ctx.fill();
  }

  // Tall foreground grass along the bottom edge for depth.
  const tuftCount = Math.ceil(layout.w / 26);
  for (let index = 0; index < tuftCount; index += 1) {
    const x = ((index + 0.5) * layout.w) / tuftCount + (hash(index + 70) - 0.5) * 8;
    const baseY = layout.h - 1 - hash(index + 71) * 26;
    const height = 10 + hash(index + 72) * 28;
    const lean = (hash(index + 73) - 0.5) * 16;
    ctx.strokeStyle = theme.grassLight;
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(x, baseY);
    ctx.quadraticCurveTo(x + lean * 0.3, baseY - height * 0.55, x + lean, baseY - height);
    ctx.stroke();
    if (hash(index + 74) > 0.72) {
      ctx.fillStyle =
        hash(index + 75) > 0.5 ? 'rgba(255, 214, 120, 0.6)' : 'rgba(255, 255, 255, 0.45)';
      ctx.beginPath();
      ctx.arc(x + lean, baseY - height - 1, 1.5, 0, TAU);
      ctx.fill();
    }
  }
}

function drawPost(
  ctx: CanvasRenderingContext2D,
  layout: SlingshotLayout,
  target: TargetState,
): void {
  const foot = worldToScreen(layout, target.x, 0);
  const top = worldToScreen(layout, target.x, Math.max(target.y - target.r * 0.8, 0.35));
  const width = Math.max(2, layout.scale * 0.11);
  ctx.strokeStyle = 'rgba(70, 44, 22, 0.82)';
  ctx.lineWidth = width;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(top.x, top.y);
  ctx.lineTo(foot.x, foot.y + 1);
  ctx.stroke();
  ctx.strokeStyle = 'rgba(120, 82, 44, 0.5)';
  ctx.lineWidth = Math.max(1, width * 0.35);
  ctx.beginPath();
  ctx.moveTo(top.x - width * 0.2, top.y);
  ctx.lineTo(foot.x - width * 0.2, foot.y);
  ctx.stroke();
  // Foot crossbar.
  ctx.strokeStyle = 'rgba(70, 44, 22, 0.75)';
  ctx.lineWidth = Math.max(2, width * 0.8);
  ctx.beginPath();
  ctx.moveTo(foot.x - width * 1.6, foot.y);
  ctx.lineTo(foot.x + width * 1.6, foot.y);
  ctx.stroke();
}

function drawTargetShadow(
  ctx: CanvasRenderingContext2D,
  layout: SlingshotLayout,
  target: TargetState,
): void {
  const foot = worldToScreen(layout, target.x, 0);
  const rx = Math.max(6, target.r * layout.scale * 1.15);
  const ry = Math.max(2, rx * 0.16);
  const alpha = clamp(0.26 - target.y * 0.018, 0.05, 0.24);
  ctx.fillStyle = `rgba(12, 30, 20, ${alpha.toFixed(3)})`;
  ctx.beginPath();
  ctx.ellipse(foot.x, foot.y + 3, rx, ry, 0, 0, TAU);
  ctx.fill();
}

function drawTarget(
  ctx: CanvasRenderingContext2D,
  layout: SlingshotLayout,
  target: TargetState,
  timeMs: number,
  reducedMotion: boolean,
): void {
  const center = worldToScreen(layout, target.x, target.y);
  const r = Math.max(5, target.r * layout.scale);
  ctx.save();
  ctx.translate(center.x, center.y);

  if (target.kind === 'wood') {
    const fill = ctx.createRadialGradient(-r * 0.3, -r * 0.35, r * 0.15, 0, 0, r * 1.1);
    fill.addColorStop(0, '#e0ab68');
    fill.addColorStop(0.55, '#b97a3d');
    fill.addColorStop(1, '#7c4c22');
    ctx.fillStyle = fill;
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, TAU);
    ctx.fill();
    ctx.strokeStyle = 'rgba(70, 40, 16, 0.9)';
    ctx.lineWidth = Math.max(1.5, r * 0.09);
    ctx.stroke();
    // Plank lines.
    ctx.strokeStyle = 'rgba(86, 50, 20, 0.28)';
    ctx.lineWidth = 1;
    for (let index = -1; index <= 1; index += 1) {
      const y = index * r * 0.42;
      const half = Math.sqrt(Math.max(0, r * r - y * y)) * 0.92;
      ctx.beginPath();
      ctx.moveTo(-half, y);
      ctx.lineTo(half, y);
      ctx.stroke();
    }
    drawRings(ctx, r, ['#f4e6c8', '#d2563f', '#f4c95d'], 0.76, 0.5, 0.26);
  } else if (target.kind === 'iron') {
    const fill = ctx.createLinearGradient(-r * 0.6, -r * 0.7, r * 0.6, r * 0.8);
    fill.addColorStop(0, '#eef3f8');
    fill.addColorStop(0.45, '#aeb9c5');
    fill.addColorStop(1, '#6c7885');
    ctx.fillStyle = fill;
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, TAU);
    ctx.fill();
    ctx.strokeStyle = '#4c5865';
    ctx.lineWidth = Math.max(2, r * 0.11);
    ctx.stroke();
    ctx.strokeStyle = 'rgba(60, 72, 84, 0.6)';
    ctx.lineWidth = Math.max(1, r * 0.05);
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.72, 0, TAU);
    ctx.stroke();
    // Rivets.
    for (let index = 0; index < 4; index += 1) {
      const angle = (index / 4) * TAU + Math.PI / 4;
      const rx = Math.cos(angle) * r * 0.82;
      const ry = Math.sin(angle) * r * 0.82;
      ctx.fillStyle = '#dfe6ee';
      ctx.beginPath();
      ctx.arc(rx, ry, Math.max(1.5, r * 0.08), 0, TAU);
      ctx.fill();
      ctx.strokeStyle = 'rgba(50, 62, 74, 0.8)';
      ctx.lineWidth = 1;
      ctx.stroke();
    }
    ctx.fillStyle = '#c74f43';
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.3, 0, TAU);
    ctx.fill();
    ctx.fillStyle = '#f2d9c6';
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.1, 0, TAU);
    ctx.fill();
    if (target.hp < target.maxHp) {
      ctx.strokeStyle = 'rgba(30, 38, 46, 0.75)';
      ctx.lineWidth = Math.max(1, r * 0.06);
      ctx.beginPath();
      ctx.moveTo(-r * 0.5, -r * 0.2);
      ctx.lineTo(-r * 0.15, 0);
      ctx.lineTo(-r * 0.3, r * 0.32);
      ctx.lineTo(r * 0.1, r * 0.52);
      ctx.moveTo(r * 0.2, -r * 0.55);
      ctx.lineTo(r * 0.42, -r * 0.18);
      ctx.stroke();
    }
  } else {
    const pulse = reducedMotion ? 0 : Math.sin(timeMs / 620) * 0.06;
    const fill = ctx.createRadialGradient(-r * 0.32, -r * 0.38, r * 0.1, 0, 0, r);
    fill.addColorStop(0, 'rgba(235, 255, 255, 0.95)');
    fill.addColorStop(0.35, 'rgba(125, 220, 242, 0.55)');
    fill.addColorStop(0.82, 'rgba(47, 157, 184, 0.4)');
    fill.addColorStop(1, 'rgba(24, 110, 140, 0.32)');
    ctx.fillStyle = fill;
    ctx.beginPath();
    ctx.arc(0, 0, r * (1 + pulse), 0, TAU);
    ctx.fill();
    ctx.strokeStyle = 'rgba(225, 255, 255, 0.88)';
    ctx.lineWidth = Math.max(1.5, r * 0.08);
    ctx.stroke();
    ctx.strokeStyle = 'rgba(225, 255, 255, 0.45)';
    ctx.lineWidth = Math.max(1, r * 0.05);
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.62, -0.6, 2.2);
    ctx.stroke();
    ctx.fillStyle = 'rgba(255, 255, 255, 0.75)';
    ctx.beginPath();
    ctx.ellipse(-r * 0.32, -r * 0.38, r * 0.18, r * 0.1, -0.7, 0, TAU);
    ctx.fill();
    // A tiny sparkle.
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.85)';
    ctx.lineWidth = 1;
    const sx = r * 0.45;
    const sy = -r * 0.5;
    ctx.beginPath();
    ctx.moveTo(sx - 3, sy);
    ctx.lineTo(sx + 3, sy);
    ctx.moveTo(sx, sy - 3);
    ctx.lineTo(sx, sy + 3);
    ctx.stroke();
  }
  ctx.restore();

  if (target.kind === 'iron' && target.maxHp > 1) {
    const pipY = center.y - r - 7;
    for (let index = 0; index < target.maxHp; index += 1) {
      const px = center.x + (index - (target.maxHp - 1) / 2) * 7;
      ctx.fillStyle = index < target.hp ? COLORS.gold : 'rgba(255, 255, 255, 0.22)';
      ctx.beginPath();
      ctx.arc(px, pipY, 2, 0, TAU);
      ctx.fill();
    }
  }
}

function drawRings(
  ctx: CanvasRenderingContext2D,
  r: number,
  colors: readonly string[],
  ...radii: number[]
): void {
  for (let index = 0; index < colors.length; index += 1) {
    ctx.fillStyle = colors[index];
    ctx.beginPath();
    ctx.arc(0, 0, r * radii[index], 0, TAU);
    ctx.fill();
  }
}

function drawTargets(
  ctx: CanvasRenderingContext2D,
  layout: SlingshotLayout,
  targets: readonly TargetState[],
  visual: SlingshotVisual,
  dim: boolean,
): void {
  for (const target of targets) {
    if (!target.alive) continue;
    drawTargetShadow(ctx, layout, target);
  }
  for (const target of targets) {
    if (!target.alive) continue;
    drawPost(ctx, layout, target);
  }
  ctx.globalAlpha = dim ? 0.55 : 1;
  for (const target of targets) {
    if (!target.alive) continue;
    drawTarget(ctx, layout, target, visual.timeMs, visual.reducedMotion);
  }
  ctx.globalAlpha = 1;
}

function drawSlingshot(
  ctx: CanvasRenderingContext2D,
  layout: SlingshotLayout,
  visual: SlingshotVisual,
): void {
  const anchor = worldToScreen(layout, SLING_ANCHOR_X, SLING_ANCHOR_Y);
  const base = worldToScreen(layout, SLING_ANCHOR_X, 0);
  const leftTip = worldToScreen(layout, SLING_ANCHOR_X - 0.52, SLING_ANCHOR_Y + 1);
  const rightTip = worldToScreen(layout, SLING_ANCHOR_X + 0.52, SLING_ANCHOR_Y + 1);
  const pull = visual.status === 'aiming' ? { x: visual.pullX, y: visual.pullY } : { x: 0, y: 0 };
  const pouch = worldToScreen(layout, SLING_ANCHOR_X + pull.x, SLING_ANCHOR_Y + pull.y);
  const length = Math.hypot(pull.x, pull.y);
  const woodWidth = Math.max(4.5, layout.scale * 0.2);
  const bandWidth = Math.max(2, layout.scale * 0.075);

  // Ground shadow.
  ctx.fillStyle = 'rgba(14, 32, 20, 0.24)';
  ctx.beginPath();
  ctx.ellipse(base.x, base.y + 2, layout.scale * 0.85, Math.max(2, layout.scale * 0.16), 0, 0, TAU);
  ctx.fill();

  // Rubber bands (behind the fork and ball).
  const drawBand = (from: Vec2, color: string, width: number): void => {
    const midX = (from.x + pouch.x) / 2;
    const midY = (from.y + pouch.y) / 2 + Math.min(12, length * layout.scale * 0.12);
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(from.x, from.y);
    ctx.quadraticCurveTo(midX, midY, pouch.x, pouch.y);
    ctx.stroke();
  };
  drawBand(leftTip, 'rgba(74, 32, 28, 0.9)', bandWidth);
  drawBand(rightTip, 'rgba(96, 44, 36, 0.9)', bandWidth);

  // Wooden fork.
  ctx.lineCap = 'round';
  ctx.strokeStyle = COLORS.woodDark;
  ctx.lineWidth = woodWidth;
  ctx.beginPath();
  ctx.moveTo(base.x, base.y);
  ctx.lineTo(anchor.x, anchor.y - layout.scale * 0.45);
  ctx.stroke();
  ctx.strokeStyle = '#9a6634';
  ctx.lineWidth = Math.max(2, woodWidth * 0.55);
  ctx.beginPath();
  ctx.moveTo(base.x - woodWidth * 0.18, base.y);
  ctx.lineTo(anchor.x - woodWidth * 0.18, anchor.y - layout.scale * 0.45);
  ctx.stroke();

  const forkBase = worldToScreen(layout, SLING_ANCHOR_X, SLING_ANCHOR_Y - 0.55);
  ctx.strokeStyle = COLORS.wood;
  ctx.lineWidth = woodWidth;
  ctx.beginPath();
  ctx.moveTo(forkBase.x, forkBase.y);
  ctx.quadraticCurveTo(leftTip.x + woodWidth, forkBase.y, leftTip.x, leftTip.y);
  ctx.moveTo(forkBase.x, forkBase.y);
  ctx.quadraticCurveTo(rightTip.x - woodWidth, forkBase.y, rightTip.x, rightTip.y);
  ctx.stroke();
  ctx.strokeStyle = COLORS.woodLight;
  ctx.lineWidth = Math.max(1.5, woodWidth * 0.28);
  ctx.beginPath();
  ctx.moveTo(forkBase.x - woodWidth * 0.2, forkBase.y);
  ctx.quadraticCurveTo(leftTip.x, forkBase.y - 2, leftTip.x + 1, leftTip.y + 2);
  ctx.moveTo(forkBase.x + woodWidth * 0.2, forkBase.y);
  ctx.quadraticCurveTo(rightTip.x, forkBase.y - 2, rightTip.x - 1, rightTip.y + 2);
  ctx.stroke();

  // Leather pouch.
  ctx.save();
  ctx.translate(pouch.x, pouch.y);
  const angle = Math.atan2(-pull.y, -pull.x);
  if (length > 0.05) ctx.rotate(angle + Math.PI / 2);
  const pouchW = Math.max(7, layout.scale * 0.26);
  const pouchH = Math.max(10, layout.scale * 0.4);
  ctx.fillStyle = COLORS.leather;
  roundedRect(ctx, -pouchW / 2, -pouchH / 2, pouchW, pouchH, pouchW * 0.4);
  ctx.fill();
  ctx.strokeStyle = 'rgba(240, 210, 170, 0.35)';
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.restore();

  // Loaded ball.
  if (visual.status === 'aiming' || visual.status === 'idle') {
    drawBall(ctx, pouch, layout);
  }

  if (visual.status === 'aiming' && length > 0.08) {
    const power = clamp(length / MAX_PULL, 0, 1);
    const label = aimLabel(pull.x, pull.y);
    const cardW = Math.max(84, layout.scale * 6.6);
    const cardH = 30;
    const cx = clamp(pouch.x, cardW / 2 + 8, layout.w - cardW / 2 - 8);
    const cy = Math.max(layout.contentTop + 30, pouch.y - 46);
    ctx.fillStyle = 'rgba(8, 18, 25, 0.76)';
    roundedRect(ctx, cx - cardW / 2, cy - cardH / 2, cardW, cardH, 9);
    ctx.fill();
    ctx.strokeStyle = 'rgba(244, 201, 93, 0.42)';
    ctx.lineWidth = 1;
    ctx.stroke();
    drawText(ctx, label, cx, cy - 2, 10, 700, COLORS.cream, 'center', 'middle');
    // Power bar.
    const barW = cardW - 16;
    const barY = cy + 7;
    ctx.fillStyle = 'rgba(255, 255, 255, 0.18)';
    roundedRect(ctx, cx - barW / 2, barY, barW, 3.5, 2);
    ctx.fill();
    const fill = ctx.createLinearGradient(cx - barW / 2, 0, cx + barW / 2, 0);
    fill.addColorStop(0, '#f4c95d');
    fill.addColorStop(1, '#e2833e');
    ctx.fillStyle = fill;
    roundedRect(ctx, cx - barW / 2, barY, Math.max(3, barW * power), 3.5, 2);
    ctx.fill();
  }
}

function drawBall(ctx: CanvasRenderingContext2D, center: Vec2, layout: SlingshotLayout): void {
  const r = Math.max(5, BALL_RADIUS * layout.scale * 1.08);
  const fill = ctx.createRadialGradient(
    center.x - r * 0.35,
    center.y - r * 0.4,
    r * 0.15,
    center.x,
    center.y,
    r * 1.15,
  );
  fill.addColorStop(0, '#8a6238');
  fill.addColorStop(0.5, '#4a3320');
  fill.addColorStop(1, '#22150b');
  ctx.fillStyle = fill;
  ctx.beginPath();
  ctx.arc(center.x, center.y, r, 0, TAU);
  ctx.fill();
  ctx.strokeStyle = 'rgba(20, 12, 6, 0.7)';
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.strokeStyle = 'rgba(255, 230, 190, 0.45)';
  ctx.lineWidth = Math.max(1, r * 0.22);
  ctx.beginPath();
  ctx.arc(center.x - r * 0.2, center.y - r * 0.2, r * 0.55, Math.PI * 1.05, Math.PI * 1.6);
  ctx.stroke();
}

function drawTrajectory(
  ctx: CanvasRenderingContext2D,
  layout: SlingshotLayout,
  visual: SlingshotVisual,
): void {
  if (visual.status !== 'aiming') return;
  const length = Math.hypot(visual.pullX, visual.pullY);
  if (length < 0.1) return;
  const preview = simulatePull(visual.pullX, visual.pullY, visual.wind, 55, 3000);
  if (preview.points.length < 2) return;
  for (let index = 1; index < preview.points.length; index += 1) {
    const point = preview.points[index];
    if (point.y < -0.2) continue;
    const screen = worldToScreen(layout, point.x, point.y);
    if (screen.x < -10 || screen.x > layout.w + 10) continue;
    const t = index / preview.points.length;
    ctx.globalAlpha = 0.72 * (1 - t * 0.6);
    ctx.fillStyle = index % 3 === 0 ? COLORS.gold : COLORS.cream;
    ctx.beginPath();
    ctx.arc(screen.x, screen.y, index % 4 === 0 ? 2.6 : 1.9, 0, TAU);
    ctx.fill();
  }
  ctx.globalAlpha = 1;
  const last = preview.points[preview.points.length - 1];
  if (preview.landed && last) {
    const screen = worldToScreen(layout, last.x, last.y);
    ctx.strokeStyle = 'rgba(244, 201, 93, 0.85)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.ellipse(screen.x, layout.groundY + 1, 7, 3, 0, 0, TAU);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(screen.x, screen.y, 3.5, 0, TAU);
    ctx.stroke();
  }
}

function drawFlyingBall(
  ctx: CanvasRenderingContext2D,
  layout: SlingshotLayout,
  visual: SlingshotVisual,
): void {
  const ball = visual.ball;
  if (!ball) return;
  if (ball.trail.length > 1) {
    for (let index = 1; index < ball.trail.length; index += 1) {
      const from = worldToScreen(layout, ball.trail[index - 1].x, ball.trail[index - 1].y);
      const to = worldToScreen(layout, ball.trail[index].x, ball.trail[index].y);
      ctx.globalAlpha = 0.06 + (index / ball.trail.length) * 0.3;
      ctx.strokeStyle = COLORS.cream;
      ctx.lineWidth = 2;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(from.x, from.y);
      ctx.lineTo(to.x, to.y);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
  }
  drawBall(ctx, worldToScreen(layout, ball.x, ball.y), layout);
}

function drawEffects(
  ctx: CanvasRenderingContext2D,
  layout: SlingshotLayout,
  visual: SlingshotVisual,
): void {
  for (const ring of visual.rings) {
    const p = worldToScreen(layout, ring.x, ring.y);
    const progress = 1 - ring.life / ring.maxLife;
    ctx.globalAlpha = Math.max(0, 1 - progress) * 0.8;
    ctx.strokeStyle = ring.color;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(p.x, p.y, Math.max(2, (ring.radius + ring.grow * progress) * layout.scale), 0, TAU);
    ctx.stroke();
  }
  ctx.globalAlpha = 1;

  for (const particle of visual.particles) {
    const p = worldToScreen(layout, particle.x, particle.y);
    const alpha = clamp(particle.life / particle.maxLife, 0, 1);
    ctx.globalAlpha = alpha;
    ctx.fillStyle = particle.color;
    if (particle.shape === 'dot') {
      ctx.beginPath();
      ctx.arc(p.x, p.y, Math.max(1, particle.size * layout.scale), 0, TAU);
      ctx.fill();
    } else {
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(particle.rotation);
      const size = Math.max(2, particle.size * layout.scale);
      ctx.fillRect(-size / 2, -size / 2, size, size * 0.66);
      ctx.restore();
    }
  }
  ctx.globalAlpha = 1;

  for (const floater of visual.floaters) {
    const p = worldToScreen(layout, floater.x, floater.y);
    const alpha = clamp(floater.life / floater.maxLife, 0, 1);
    ctx.globalAlpha = alpha;
    ctx.lineWidth = 3;
    ctx.strokeStyle = 'rgba(10, 20, 26, 0.55)';
    setFont(ctx, 13, 800);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.strokeText(floater.text, p.x, p.y);
    ctx.fillStyle = floater.color;
    ctx.fillText(floater.text, p.x, p.y);
  }
  ctx.globalAlpha = 1;
}

function drawBanner(
  ctx: CanvasRenderingContext2D,
  layout: SlingshotLayout,
  visual: SlingshotVisual,
): void {
  if (visual.bannerMs <= 0 || !visual.bannerText) return;
  const alpha = clamp(visual.bannerMs / 320, 0, 1);
  const size = layout.compact ? 12 : 13;
  setFont(ctx, size, 800);
  const textWidth = ctx.measureText(visual.bannerText).width;
  const w = textWidth + 28;
  const h = layout.compact ? 28 : 32;
  const x = layout.w / 2 - w / 2;
  const y = layout.contentTop + 8;
  ctx.globalAlpha = alpha;
  ctx.fillStyle = 'rgba(7, 17, 24, 0.78)';
  roundedRect(ctx, x, y, w, h, h / 2);
  ctx.fill();
  ctx.strokeStyle = 'rgba(244, 201, 93, 0.5)';
  ctx.lineWidth = 1;
  ctx.stroke();
  drawText(
    ctx,
    visual.bannerText,
    layout.w / 2,
    y + h / 2 + 0.5,
    size,
    800,
    COLORS.cream,
    'center',
    'middle',
  );
  ctx.globalAlpha = 1;
}

function drawHud(
  ctx: CanvasRenderingContext2D,
  layout: SlingshotLayout,
  visual: SlingshotVisual,
): void {
  if (visual.status === 'idle') return;
  const padX = layout.compact ? 8 : 12;
  const x = padX;
  const y = layout.toolbarH + 3;
  const w = layout.w - padX * 2;
  const h = layout.hudH - 4;
  ctx.fillStyle = 'rgba(7, 17, 24, 0.56)';
  roundedRect(ctx, x, y, w, h, 12);
  ctx.fill();
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.1)';
  ctx.lineWidth = 1;
  ctx.stroke();

  const leftX = x + 11;
  drawText(
    ctx,
    `第 ${visual.levelIndex + 1} / ${visual.levelCount} 关`,
    leftX,
    y + (layout.compact ? 15 : 17),
    layout.compact ? 9 : 10,
    700,
    'rgba(244, 201, 93, 0.9)',
  );
  drawText(
    ctx,
    visual.levelName,
    leftX,
    y + (layout.compact ? 32 : 36),
    layout.compact ? 12 : 14,
    800,
    COLORS.cream,
  );

  const rightX = x + w - 11;
  drawText(
    ctx,
    `得分 ${formatScore(visual.score)}`,
    rightX,
    y + (layout.compact ? 15 : 17),
    layout.compact ? 11 : 12,
    800,
    COLORS.gold,
    'right',
  );
  drawText(
    ctx,
    `最佳 ${formatScore(visual.bestScore)}`,
    rightX,
    y + (layout.compact ? 31 : 35),
    layout.compact ? 9 : 10,
    600,
    'rgba(255, 255, 255, 0.62)',
    'right',
  );

  // Ball icons and wind in the middle.
  const centerX = x + w * 0.5;
  const total = Math.max(0, Math.min(visual.ballsTotal, 8));
  const spacing = layout.compact ? 10 : 12;
  const startX = centerX - ((total - 1) * spacing) / 2;
  const ballsY = y + (layout.compact ? 14 : 16);
  for (let index = 0; index < total; index += 1) {
    const bx = startX + index * spacing;
    const active = index < visual.ballsLeft;
    ctx.fillStyle = active ? '#e8c98a' : 'rgba(255, 255, 255, 0.14)';
    ctx.beginPath();
    ctx.arc(bx, ballsY, 3.4, 0, TAU);
    ctx.fill();
    ctx.strokeStyle = active ? 'rgba(255, 240, 205, 0.8)' : 'rgba(255, 255, 255, 0.24)';
    ctx.lineWidth = 1;
    ctx.stroke();
  }
  if (total === 0) {
    drawText(
      ctx,
      '—',
      centerX,
      ballsY + 4,
      10,
      700,
      'rgba(255, 255, 255, 0.4)',
      'center',
      'middle',
    );
  }
  drawText(
    ctx,
    windLabel(visual.wind),
    centerX,
    y + (layout.compact ? 32 : 35),
    layout.compact ? 9 : 10,
    600,
    Math.abs(visual.wind) > 0.35 ? 'rgba(255, 214, 130, 0.92)' : 'rgba(255, 255, 255, 0.58)',
    'center',
  );
}

function cardRect(layout: SlingshotLayout, status: SlingshotStatus): Rect {
  const compact = layout.compact;
  const w = Math.min(layout.w - 24, compact ? 326 : 368);
  const h =
    status === 'idle'
      ? compact
        ? 228
        : 252
      : status === 'paused'
        ? compact
          ? 182
          : 198
        : compact
          ? 250
          : 280;
  const areaTop = layout.contentTop;
  const areaBottom = layout.h - 8;
  const available = Math.max(120, areaBottom - areaTop);
  const height = Math.min(h, available);
  return {
    x: (layout.w - w) / 2,
    y: areaTop + (available - height) / 2,
    w,
    h: height,
  };
}

export function overlayButtons(layout: SlingshotLayout, visual: SlingshotVisual): OverlayButton[] {
  if (visual.status === 'aiming' || visual.status === 'shooting') return [];
  const card = cardRect(layout, visual.status);
  const compact = layout.compact;
  const pad = compact ? 12 : 16;
  const gap = compact ? 8 : 10;
  const buttonH = compact ? 36 : 42;
  const full = card.w - pad * 2;
  const half = (full - gap) / 2;
  const bottom = card.y + card.h - pad;
  const secondaryY = bottom - buttonH;
  const primaryY = secondaryY - gap - buttonH;
  const buttons: OverlayButton[] = [];

  if (visual.status === 'idle') {
    const navSize = compact ? 30 : 34;
    const navY = card.y + (compact ? 76 : 84);
    buttons.push({
      action: 'prev-level',
      x: card.x + pad,
      y: navY,
      w: navSize,
      h: navSize,
      label: '‹',
      variant: 'ghost',
      disabled: visual.menuLevel <= 0,
    });
    buttons.push({
      action: 'next-level',
      x: card.x + card.w - pad - navSize,
      y: navY,
      w: navSize,
      h: navSize,
      label: '›',
      variant: 'ghost',
      disabled: visual.menuLevel >= visual.unlocked,
    });
    buttons.push({
      action: 'start',
      x: card.x + pad,
      y: bottom - buttonH,
      w: full,
      h: buttonH,
      label: '开始挑战',
      variant: 'primary',
    });
    return buttons;
  }

  if (visual.status === 'paused') {
    buttons.push({
      action: 'resume',
      x: card.x + pad,
      y: primaryY,
      w: full,
      h: buttonH,
      label: '继续游戏',
      variant: 'primary',
    });
    buttons.push({
      action: 'retry',
      x: card.x + pad,
      y: secondaryY,
      w: half,
      h: buttonH,
      label: '重试本关',
      variant: 'secondary',
    });
    buttons.push({
      action: 'menu',
      x: card.x + pad + half + gap,
      y: secondaryY,
      w: half,
      h: buttonH,
      label: '选择关卡',
      variant: 'secondary',
    });
    return buttons;
  }

  const cleared = visual.result?.cleared === true;
  if (cleared && !visual.isLastLevel) {
    buttons.push({
      action: 'next',
      x: card.x + pad,
      y: primaryY,
      w: full,
      h: buttonH,
      label: '下一关',
      variant: 'primary',
    });
    buttons.push({
      action: 'retry',
      x: card.x + pad,
      y: secondaryY,
      w: half,
      h: buttonH,
      label: '重玩本关',
      variant: 'secondary',
    });
    buttons.push({
      action: 'menu',
      x: card.x + pad + half + gap,
      y: secondaryY,
      w: half,
      h: buttonH,
      label: '选择关卡',
      variant: 'secondary',
    });
    return buttons;
  }

  buttons.push({
    action: 'retry',
    x: card.x + pad,
    y: primaryY,
    w: full,
    h: buttonH,
    label: cleared ? '再玩一次' : '再试一次',
    variant: 'primary',
  });
  buttons.push({
    action: 'menu',
    x: card.x + pad,
    y: secondaryY,
    w: full,
    h: buttonH,
    label: '返回选关',
    variant: 'secondary',
  });
  return buttons;
}

export function hitOverlay(
  layout: SlingshotLayout,
  visual: SlingshotVisual,
  x: number,
  y: number,
): OverlayAction | null {
  for (const button of overlayButtons(layout, visual)) {
    if (button.disabled) continue;
    if (x >= button.x && x <= button.x + button.w && y >= button.y && y <= button.y + button.h) {
      return button.action;
    }
  }
  return null;
}

function drawOverlayButton(
  ctx: CanvasRenderingContext2D,
  button: OverlayButton,
  compact: boolean,
): void {
  const radius = Math.min(14, button.h / 2);
  if (button.variant === 'primary' && !button.disabled) {
    const fill = ctx.createLinearGradient(button.x, button.y, button.x, button.y + button.h);
    fill.addColorStop(0, '#f7d87f');
    fill.addColorStop(1, '#dfa63b');
    ctx.fillStyle = fill;
    roundedRect(ctx, button.x, button.y, button.w, button.h, radius);
    ctx.fill();
    ctx.strokeStyle = 'rgba(255, 245, 215, 0.75)';
    ctx.lineWidth = 1;
    ctx.stroke();
    drawText(
      ctx,
      button.label,
      button.x + button.w / 2,
      button.y + button.h / 2 + 0.5,
      compact ? 13 : 14,
      800,
      '#2a1c0a',
      'center',
      'middle',
    );
    return;
  }
  ctx.fillStyle = button.disabled ? 'rgba(255, 255, 255, 0.04)' : 'rgba(255, 255, 255, 0.08)';
  roundedRect(ctx, button.x, button.y, button.w, button.h, radius);
  ctx.fill();
  ctx.strokeStyle = button.disabled ? 'rgba(255, 255, 255, 0.1)' : 'rgba(255, 255, 255, 0.24)';
  ctx.lineWidth = 1;
  ctx.stroke();
  drawText(
    ctx,
    button.label,
    button.x + button.w / 2,
    button.y + button.h / 2 + 0.5,
    button.variant === 'ghost' ? (compact ? 15 : 17) : compact ? 12 : 13,
    700,
    button.disabled ? 'rgba(255, 255, 255, 0.28)' : 'rgba(246, 241, 228, 0.9)',
    'center',
    'middle',
  );
}

function drawOverlay(
  ctx: CanvasRenderingContext2D,
  layout: SlingshotLayout,
  visual: SlingshotVisual,
): void {
  if (visual.status !== 'idle' && visual.status !== 'finished' && visual.status !== 'paused')
    return;
  ctx.fillStyle = 'rgba(5, 12, 18, 0.52)';
  ctx.fillRect(0, 0, layout.w, layout.h);

  const card = cardRect(layout, visual.status);
  const compact = layout.compact;
  ctx.save();
  ctx.shadowColor = 'rgba(0, 0, 0, 0.45)';
  ctx.shadowBlur = 24;
  ctx.shadowOffsetY = 10;
  ctx.fillStyle = COLORS.card;
  roundedRect(ctx, card.x, card.y, card.w, card.h, 18);
  ctx.fill();
  ctx.restore();
  ctx.strokeStyle = COLORS.cardBorder;
  ctx.lineWidth = 1.2;
  roundedRect(ctx, card.x, card.y, card.w, card.h, 18);
  ctx.stroke();

  // Gold accent at the top of the card.
  const accentW = compact ? 42 : 52;
  const accent = ctx.createLinearGradient(
    card.x + card.w / 2 - accentW / 2,
    0,
    card.x + card.w / 2 + accentW / 2,
    0,
  );
  accent.addColorStop(0, 'rgba(244, 201, 93, 0)');
  accent.addColorStop(0.5, COLORS.gold);
  accent.addColorStop(1, 'rgba(244, 201, 93, 0)');
  ctx.fillStyle = accent;
  roundedRect(ctx, card.x + card.w / 2 - accentW / 2, card.y - 1, accentW, 3, 2);
  ctx.fill();

  const centerX = card.x + card.w / 2;

  if (visual.status === 'idle') {
    const info = levelInfo(visual.menuLevel);
    const bestForLevel = visual.levelBests[visual.menuLevel] ?? 0;
    drawText(
      ctx,
      `第 ${visual.menuLevel + 1} / ${visual.levelCount} 关${visual.menuLevel >= visual.unlocked ? ' · 新关卡' : ''}`,
      centerX,
      card.y + (compact ? 22 : 26),
      compact ? 9 : 10,
      700,
      'rgba(244, 201, 93, 0.9)',
      'center',
    );
    drawText(
      ctx,
      info.name,
      centerX,
      card.y + (compact ? 48 : 54),
      compact ? 22 : 26,
      900,
      COLORS.cream,
      'center',
    );
    drawText(
      ctx,
      `目标 ${info.targets} · 弹丸 ${info.balls} · ${windLabel(info.wind)}`,
      centerX,
      card.y + (compact ? 67 : 76),
      compact ? 10 : 11,
      600,
      'rgba(255, 255, 255, 0.7)',
      'center',
    );
    drawText(
      ctx,
      `最佳 ${bestForLevel > 0 ? `${bestForLevel} 弹` : '未通关'} · 已解锁 ${visual.unlocked + 1}/${visual.levelCount}`,
      centerX,
      card.y + (compact ? 100 : 111),
      compact ? 10 : 11,
      600,
      'rgba(255, 255, 255, 0.56)',
      'center',
    );
    drawText(
      ctx,
      `历史最高 ${formatScore(visual.bestScore)} 分`,
      centerX,
      card.y + (compact ? 148 : 162),
      compact ? 10 : 11,
      700,
      COLORS.gold,
      'center',
    );
    drawText(
      ctx,
      layout.w < 360 ? '按住向后拖，松手发射' : '按住弹丸向后拖动，松手发射',
      centerX,
      card.y + (compact ? 168 : 184),
      compact ? 9 : 10,
      500,
      'rgba(255, 255, 255, 0.45)',
      'center',
    );
  } else if (visual.status === 'paused') {
    drawText(
      ctx,
      '已暂停',
      centerX,
      card.y + (compact ? 48 : 54),
      compact ? 24 : 28,
      900,
      COLORS.cream,
      'center',
    );
    drawText(
      ctx,
      '弹道已冻结，继续后从原处接着飞',
      centerX,
      card.y + (compact ? 72 : 80),
      compact ? 10 : 11,
      500,
      'rgba(255, 255, 255, 0.56)',
      'center',
    );
  } else if (visual.result) {
    const result = visual.result;
    const levelScore = result.targetPoints + result.bonus;
    drawText(
      ctx,
      result.cleared ? '过关！' : '弹丸用尽',
      centerX,
      card.y + (compact ? 32 : 36),
      compact ? 24 : 28,
      900,
      result.cleared ? COLORS.gold : COLORS.danger,
      'center',
    );
    drawText(
      ctx,
      `第 ${result.levelIndex + 1} 关 · ${result.levelName}`,
      centerX,
      card.y + (compact ? 50 : 56),
      compact ? 9 : 10,
      600,
      'rgba(255, 255, 255, 0.55)',
      'center',
    );
    drawText(
      ctx,
      `+${formatScore(levelScore)}`,
      centerX,
      card.y + (compact ? 80 : 90),
      compact ? 28 : 32,
      900,
      result.cleared ? COLORS.cream : 'rgba(255, 255, 255, 0.82)',
      'center',
    );
    drawText(
      ctx,
      `总分 ${formatScore(result.score)} · 用弹 ${result.ballsUsed}/${result.ballsTotal}`,
      centerX,
      card.y + (compact ? 103 : 116),
      compact ? 10 : 11,
      600,
      'rgba(255, 255, 255, 0.68)',
      'center',
    );
    drawText(
      ctx,
      result.cleared
        ? `靶标 ${formatScore(result.targetPoints)} · 剩余弹丸奖励 +${formatScore(result.bonus)}`
        : `已击碎 ${visual.targetsTotal - visual.targetsLeft}/${visual.targetsTotal} 个靶子`,
      centerX,
      card.y + (compact ? 120 : 134),
      compact ? 9 : 10,
      500,
      'rgba(255, 255, 255, 0.48)',
      'center',
    );
    if (visual.newBest) {
      drawBadge(ctx, centerX, card.y + (compact ? 138 : 152), '新纪录！', COLORS.gold);
    } else if (visual.newLevelBest) {
      drawBadge(ctx, centerX, card.y + (compact ? 138 : 152), '最少弹丸纪录！', COLORS.green);
    }
  }

  for (const button of overlayButtons(layout, visual)) {
    drawOverlayButton(ctx, button, compact);
  }
}

function drawBadge(
  ctx: CanvasRenderingContext2D,
  centerX: number,
  y: number,
  text: string,
  color: string,
): void {
  setFont(ctx, 10, 800);
  const width = ctx.measureText(text).width + 18;
  ctx.fillStyle = `${color}22`;
  roundedRect(ctx, centerX - width / 2, y - 9, width, 18, 9);
  ctx.fill();
  ctx.strokeStyle = `${color}88`;
  ctx.lineWidth = 1;
  ctx.stroke();
  drawText(ctx, text, centerX, y + 0.5, 10, 800, color, 'center', 'middle');
}

function drawAimHint(
  ctx: CanvasRenderingContext2D,
  layout: SlingshotLayout,
  visual: SlingshotVisual,
): void {
  if (visual.status !== 'aiming') return;
  if (Math.hypot(visual.pullX, visual.pullY) > 0.1) return;
  const anchor = worldToScreen(layout, SLING_ANCHOR_X, SLING_ANCHOR_Y);
  const pulse = visual.reducedMotion ? 0.8 : 0.55 + 0.3 * Math.sin(visual.timeMs / 500);
  const text = layout.w < 380 ? '按住拖动' : '按住弹丸向后拖动';
  const size = layout.compact ? 10 : 11;
  setFont(ctx, size, 600);
  const width = ctx.measureText(text).width + 22;
  const height = 22;
  const x = clamp(anchor.x, width / 2 + 6, layout.w - width / 2 - 6);
  const y = Math.max(layout.contentTop + height / 2 + 4, anchor.y - 38);
  ctx.fillStyle = 'rgba(8, 18, 25, 0.58)';
  roundedRect(ctx, x - width / 2, y - height / 2, width, height, height / 2);
  ctx.fill();
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.14)';
  ctx.lineWidth = 1;
  ctx.stroke();
  drawText(
    ctx,
    text,
    x,
    y + 0.5,
    size,
    600,
    `rgba(255, 252, 240, ${(0.55 + pulse * 0.3).toFixed(3)})`,
    'center',
    'middle',
  );
}

export function drawScene(
  ctx: CanvasRenderingContext2D,
  layout: SlingshotLayout,
  targets: readonly TargetState[],
  visual: SlingshotVisual,
): void {
  const themeIndex = visual.status === 'idle' ? visual.menuLevel : visual.levelIndex;
  const theme = themeFor(themeIndex);
  const activeTargets = visual.status === 'idle' ? previewTargets(visual.menuLevel) : targets;

  drawSky(ctx, layout, theme, visual);
  drawGround(ctx, layout, theme);
  drawTargets(ctx, layout, activeTargets, visual, visual.status === 'idle');
  drawTrajectory(ctx, layout, visual);
  drawSlingshot(ctx, layout, visual);
  drawFlyingBall(ctx, layout, visual);
  drawEffects(ctx, layout, visual);
  drawBanner(ctx, layout, visual);
  drawHud(ctx, layout, visual);
  drawAimHint(ctx, layout, visual);

  if (visual.flash > 0) {
    ctx.fillStyle = `rgba(255, 246, 220, ${(visual.flash * 0.24).toFixed(3)})`;
    ctx.fillRect(0, 0, layout.w, layout.h);
  }

  drawOverlay(ctx, layout, visual);
}
