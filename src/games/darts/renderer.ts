/**
 * Canvas renderer for Darts (飞镖挑战).
 *
 * Original neon-tavern presentation: a dark oak cabinet with a violet/cyan rim, a cream
 * and charcoal bristle board with red and green double/triple bands, a cyan crosshair
 * reticle with a steadiness ring, darts that fly in from below, and a compact HUD.
 * Everything is drawn with Canvas 2D primitives and Chinese system fonts — no assets.
 */

import {
  BOARD_NUMBERS,
  DIFFICULTIES,
  DOUBLE_INNER_RADIUS,
  DOUBLE_OUTER_RADIUS,
  FLIGHT_MS,
  INNER_BULL_RADIUS,
  OUTER_BULL_RADIUS,
  SECTOR_ANGLE,
  SECTOR_COUNT,
  TAU,
  TRIPLE_INNER_RADIUS,
  TRIPLE_OUTER_RADIUS,
  type DartsEngine,
  type DartHit,
} from './engine';
import type { RunSummary } from './engine';

export const FONT_FAMILY =
  'system-ui, "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif';

/** The board artwork (numbers + cabinet) extends to 1.3 × the double-ring radius. */
export const BOARD_ART_SCALE = 1.3;
const CABINET_SCALE = 1.258;
const NUMBER_RADIUS = 1.116;

const COLORS = {
  cream: '#e7dac0',
  creamShade: '#cfc0a2',
  dark: '#151220',
  darkSoft: '#1c1829',
  red: '#c93c4b',
  redLight: '#f06472',
  green: '#1f9a60',
  greenLight: '#3fdc98',
  gold: '#f3c969',
  goldDeep: '#c99a3f',
  cyan: '#67e8f9',
  cyanSoft: '#22d3ee',
  pink: '#f472b6',
  violet: '#a78bfa',
  white: '#f8fafc',
  muted: '#94a3b8',
  dim: 'rgba(148, 163, 184, 0.42)',
} as const;

export interface DartsLayout {
  /** Canvas CSS size. */
  w: number;
  h: number;
  dpr: number;
  toolbarH: number;
  /** True when the HUD sits in a side panel (wide, short viewports). */
  sideHud: boolean;
  boardCx: number;
  boardCy: number;
  /** Screen pixels for one board radius. */
  boardR: number;
  hudX: number;
  hudY: number;
  hudW: number;
  hudH: number;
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

export interface Floater {
  x: number;
  y: number;
  text: string;
  color: string;
  life: number;
  maxLife: number;
}

export interface VisualState {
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
  /** 0..1 score flash. */
  flash: number;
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

/** Responsive layout: top HUD strip in portrait, side panel in wide landscape. */
export function computeLayout(
  width: number,
  height: number,
  dpr: number,
  toolbarH: number,
): DartsLayout {
  const w = Math.max(1, width);
  const h = Math.max(1, height);
  const top = Math.max(0, toolbarH);
  const compact = w < 420;
  const short = h < 470;
  const sideHud = w >= 640 && w > h * 1.25 && h >= 280;
  const pad = compact
    ? 6
    : short
      ? 8
      : Math.max(8, Math.min(16, Math.round(Math.min(w, h) * 0.02)));

  if (sideHud) {
    const panelW = Math.max(168, Math.min(250, Math.round(w * 0.27)));
    const panelH = Math.max(120, h - top - pad * 2);
    const areaW = Math.max(120, w - panelW - pad * 3);
    const areaH = Math.max(120, h - top - pad * 2);
    const boardR = Math.max(44, Math.min(areaW, areaH) / 2 / BOARD_ART_SCALE);
    return {
      w,
      h,
      dpr,
      toolbarH: top,
      sideHud: true,
      boardCx: pad + areaW / 2,
      boardCy: top + pad + areaH / 2,
      boardR,
      hudX: w - panelW - pad,
      hudY: top + pad,
      hudW: panelW,
      hudH: panelH,
    };
  }

  const hudH = compact ? (short ? 46 : 54) : short ? 50 : 58;
  const hudX = compact ? 8 : 12;
  const hudY = top + 3;
  const hudW = Math.max(120, w - hudX * 2);
  const contentTop = hudY + hudH + Math.max(4, pad);
  const availH = Math.max(90, h - contentTop - pad);
  const availW = Math.max(90, w - pad * 2);
  const boardR = Math.max(40, Math.min(availW, availH) / 2 / BOARD_ART_SCALE);
  const art = boardR * BOARD_ART_SCALE * 2;
  // Tall phones get a bottom console, so the board sits right under the HUD instead
  // of floating in the middle of a large empty area.
  const boardCy = Math.min(contentTop + 4 + art / 2, h - pad - art / 2);
  return {
    w,
    h,
    dpr,
    toolbarH: top,
    sideHud: false,
    boardCx: w / 2,
    boardCy,
    boardR,
    hudX,
    hudY,
    hudW,
    hudH,
  };
}

/** Maps board coordinates (board radii, y down) to canvas CSS pixels. */
export function boardToScreen(layout: DartsLayout, x: number, y: number): Point {
  return { x: layout.boardCx + x * layout.boardR, y: layout.boardCy + y * layout.boardR };
}

/** Converts a pointer position into board coordinates; values may fall outside the disc. */
export function pointerToBoard(
  layout: DartsLayout,
  rect: { left: number; top: number },
  clientX: number,
  clientY: number,
): Point {
  if (layout.boardR <= 0) return { x: 0, y: 0 };
  return {
    x: (clientX - rect.left - layout.boardCx) / layout.boardR,
    y: (clientY - rect.top - layout.boardCy) / layout.boardR,
  };
}

function ringSegment(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  inner: number,
  outer: number,
  start: number,
  end: number,
): void {
  ctx.beginPath();
  ctx.arc(cx, cy, outer, start, end, false);
  ctx.arc(cx, cy, inner, end, start, true);
  ctx.closePath();
}

function sectorAngle(index: number): number {
  return -Math.PI / 2 + index * SECTOR_ANGLE;
}

function drawBackground(ctx: CanvasRenderingContext2D, layout: DartsLayout): void {
  const { w, h, boardCx: cx, boardCy: cy, boardR } = layout;
  const base = ctx.createLinearGradient(0, 0, 0, h);
  base.addColorStop(0, '#070511');
  base.addColorStop(0.55, '#0a0718');
  base.addColorStop(1, '#0e0919');
  ctx.fillStyle = base;
  ctx.fillRect(0, 0, w, h);

  // Warm tavern lamp behind the cabinet.
  const lamp = ctx.createRadialGradient(cx, cy - boardR * 0.25, boardR * 0.1, cx, cy, boardR * 2);
  lamp.addColorStop(0, 'rgba(251, 191, 36, 0.11)');
  lamp.addColorStop(0.5, 'rgba(167, 139, 250, 0.07)');
  lamp.addColorStop(1, 'rgba(7, 5, 17, 0)');
  ctx.fillStyle = lamp;
  ctx.fillRect(0, 0, w, h);

  // Corner colour washes: magenta top-left, cyan bottom-right.
  const magenta = ctx.createRadialGradient(0, 0, 0, 0, 0, Math.max(w, h) * 0.55);
  magenta.addColorStop(0, 'rgba(244, 114, 182, 0.1)');
  magenta.addColorStop(1, 'rgba(244, 114, 182, 0)');
  ctx.fillStyle = magenta;
  ctx.fillRect(0, 0, w, h);

  const cyan = ctx.createRadialGradient(w, h, 0, w, h, Math.max(w, h) * 0.5);
  cyan.addColorStop(0, 'rgba(34, 211, 238, 0.08)');
  cyan.addColorStop(1, 'rgba(34, 211, 238, 0)');
  ctx.fillStyle = cyan;
  ctx.fillRect(0, 0, w, h);

  // Faint tiled dots for texture.
  ctx.fillStyle = 'rgba(148, 163, 184, 0.045)';
  const step = Math.max(22, Math.round(boardR * 0.24));
  for (let y = (h / 2) % step; y < h; y += step) {
    for (let x = (w / 2) % step; x < w; x += step) {
      ctx.beginPath();
      ctx.arc(x, y, 1, 0, TAU);
      ctx.fill();
    }
  }
}

function drawCabinet(ctx: CanvasRenderingContext2D, layout: DartsLayout): void {
  const { boardCx: cx, boardCy: cy, boardR: r } = layout;
  const half = r * CABINET_SCALE;
  const x = cx - half;
  const y = cy - half;
  const size = half * 2;
  const radius = r * 0.2;

  ctx.save();
  ctx.shadowColor = 'rgba(0, 0, 0, 0.65)';
  ctx.shadowBlur = Math.max(18, r * 0.16);
  ctx.shadowOffsetY = Math.max(8, r * 0.06);
  roundRectPath(ctx, x, y, size, size, radius);
  ctx.fillStyle = '#0d0916';
  ctx.fill();
  ctx.restore();

  const wood = ctx.createLinearGradient(x, y, x + size, y + size);
  wood.addColorStop(0, '#2a1e34');
  wood.addColorStop(0.45, '#1a1224');
  wood.addColorStop(1, '#0d0914');
  roundRectPath(ctx, x, y, size, size, radius);
  ctx.fillStyle = wood;
  ctx.fill();

  // Subtle vertical grain.
  ctx.save();
  roundRectPath(ctx, x, y, size, size, radius);
  ctx.clip();
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.03)';
  ctx.lineWidth = 1;
  for (let i = 1; i < 12; i += 1) {
    const gx = x + (size * i) / 12;
    ctx.beginPath();
    ctx.moveTo(gx, y);
    ctx.lineTo(gx + size * 0.02, y + size);
    ctx.stroke();
  }
  ctx.restore();

  // Gold inner trim.
  roundRectPath(ctx, x + size * 0.022, y + size * 0.022, size * 0.956, size * 0.956, radius * 0.9);
  ctx.strokeStyle = 'rgba(243, 201, 105, 0.32)';
  ctx.lineWidth = Math.max(1, r * 0.01);
  ctx.stroke();

  // Neon rim (cyan → violet → pink).
  const rim = ctx.createLinearGradient(x, y, x + size, y + size);
  rim.addColorStop(0, 'rgba(103, 232, 249, 0.85)');
  rim.addColorStop(0.5, 'rgba(167, 139, 250, 0.8)');
  rim.addColorStop(1, 'rgba(244, 114, 182, 0.85)');
  ctx.save();
  ctx.strokeStyle = rim;
  ctx.lineWidth = Math.max(1.4, r * 0.013);
  ctx.shadowColor = 'rgba(167, 139, 250, 0.75)';
  ctx.shadowBlur = Math.max(10, r * 0.09);
  roundRectPath(ctx, x + 0.5, y + 0.5, size - 1, size - 1, radius);
  ctx.stroke();
  ctx.restore();

  // Corner rivets.
  const inset = size * 0.085;
  for (const [px, py] of [
    [x + inset, y + inset],
    [x + size - inset, y + inset],
    [x + inset, y + size - inset],
    [x + size - inset, y + size - inset],
  ] as const) {
    ctx.beginPath();
    ctx.arc(px, py, Math.max(1.5, r * 0.02), 0, TAU);
    ctx.fillStyle = 'rgba(243, 201, 105, 0.5)';
    ctx.fill();
    ctx.beginPath();
    ctx.arc(px, py, Math.max(0.8, r * 0.009), 0, TAU);
    ctx.fillStyle = 'rgba(255, 240, 200, 0.75)';
    ctx.fill();
  }
}

function drawBoard(ctx: CanvasRenderingContext2D, layout: DartsLayout, visual: VisualState): void {
  const { boardCx: cx, boardCy: cy, boardR: r } = layout;
  const pulse = visual.reducedMotion ? 0 : 0.5 + 0.5 * Math.sin(visual.timeMs / 1400);

  // Neon halo behind the disc.
  ctx.save();
  const halo = ctx.createRadialGradient(cx, cy, r * 0.86, cx, cy, r * 1.32);
  halo.addColorStop(0, 'rgba(167, 139, 250, 0.18)');
  halo.addColorStop(0.65, 'rgba(244, 114, 182, 0.08)');
  halo.addColorStop(1, 'rgba(167, 139, 250, 0)');
  ctx.fillStyle = halo;
  ctx.beginPath();
  ctx.arc(cx, cy, r * 1.33, 0, TAU);
  ctx.fill();
  ctx.restore();

  // Disc base.
  const disc = ctx.createRadialGradient(cx - r * 0.2, cy - r * 0.25, r * 0.05, cx, cy, r);
  disc.addColorStop(0, '#241d2e');
  disc.addColorStop(0.7, '#15111e');
  disc.addColorStop(1, '#0c0912');
  ctx.beginPath();
  ctx.arc(cx, cy, r * 1.012, 0, TAU);
  ctx.fillStyle = disc;
  ctx.fill();

  // Sector wedges.
  for (let i = 0; i < SECTOR_COUNT; i += 1) {
    const start = sectorAngle(i) - SECTOR_ANGLE / 2;
    ringSegment(ctx, cx, cy, OUTER_BULL_RADIUS * r, r, start, start + SECTOR_ANGLE);
    ctx.fillStyle = i % 2 === 0 ? COLORS.dark : COLORS.cream;
    ctx.fill();
  }

  // Coloured double and triple bands.
  for (let i = 0; i < SECTOR_COUNT; i += 1) {
    const start = sectorAngle(i) - SECTOR_ANGLE / 2;
    const end = start + SECTOR_ANGLE;
    const color = i % 2 === 0 ? COLORS.red : COLORS.green;
    ctx.save();
    ctx.shadowColor = i % 2 === 0 ? 'rgba(201, 60, 75, 0.5)' : 'rgba(31, 154, 96, 0.5)';
    ctx.shadowBlur = Math.max(2, r * 0.018);
    for (const [inner, outer] of [
      [TRIPLE_INNER_RADIUS, TRIPLE_OUTER_RADIUS],
      [DOUBLE_INNER_RADIUS, DOUBLE_OUTER_RADIUS],
    ] as const) {
      ringSegment(ctx, cx, cy, inner * r, outer * r, start, end);
      ctx.fillStyle = color;
      ctx.fill();
      // Inner highlight for a bit of paint depth.
      ringSegment(ctx, cx, cy, inner * r, (inner + (outer - inner) * 0.34) * r, start, end);
      ctx.fillStyle = i % 2 === 0 ? 'rgba(255, 160, 170, 0.22)' : 'rgba(150, 255, 205, 0.2)';
      ctx.fill();
    }
    ctx.restore();
  }

  // Soft shadow just inside the double ring for depth.
  const edge = ctx.createRadialGradient(cx, cy, r * 0.64, cx, cy, r);
  edge.addColorStop(0, 'rgba(0, 0, 0, 0)');
  edge.addColorStop(0.82, 'rgba(0, 0, 0, 0.05)');
  edge.addColorStop(1, 'rgba(0, 0, 0, 0.3)');
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, TAU);
  ctx.fillStyle = edge;
  ctx.fill();

  // Spider wires.
  ctx.save();
  ctx.lineCap = 'round';
  for (const [width, color] of [
    [Math.max(2, r * 0.014), 'rgba(3, 5, 14, 0.55)'],
    [Math.max(0.8, r * 0.006), 'rgba(226, 232, 240, 0.55)'],
  ] as const) {
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.beginPath();
    for (let i = 0; i < SECTOR_COUNT; i += 1) {
      const angle = sectorAngle(i) + SECTOR_ANGLE / 2;
      ctx.moveTo(
        cx + Math.cos(angle) * OUTER_BULL_RADIUS * r,
        cy + Math.sin(angle) * OUTER_BULL_RADIUS * r,
      );
      ctx.lineTo(cx + Math.cos(angle) * r, cy + Math.sin(angle) * r);
    }
    for (const radius of [
      OUTER_BULL_RADIUS,
      TRIPLE_INNER_RADIUS,
      TRIPLE_OUTER_RADIUS,
      DOUBLE_INNER_RADIUS,
      DOUBLE_OUTER_RADIUS,
    ]) {
      ctx.moveTo(cx + radius * r, cy);
      ctx.arc(cx, cy, radius * r, 0, TAU);
    }
    ctx.stroke();
  }
  ctx.restore();

  // Outer rim.
  ctx.save();
  const rim = ctx.createLinearGradient(cx - r, cy - r, cx + r, cy + r);
  rim.addColorStop(0, 'rgba(103, 232, 249, 0.9)');
  rim.addColorStop(0.5, 'rgba(243, 201, 105, 0.8)');
  rim.addColorStop(1, 'rgba(244, 114, 182, 0.9)');
  ctx.strokeStyle = rim;
  ctx.lineWidth = Math.max(1.6, r * 0.014);
  ctx.shadowColor = `rgba(244, 114, 182, ${0.35 + pulse * 0.25})`;
  ctx.shadowBlur = Math.max(8, r * 0.07);
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, TAU);
  ctx.stroke();
  ctx.restore();

  // Bulls.
  const outerBull = ctx.createRadialGradient(
    cx - r * 0.02,
    cy - r * 0.02,
    0,
    cx,
    cy,
    r * OUTER_BULL_RADIUS,
  );
  outerBull.addColorStop(0, COLORS.greenLight);
  outerBull.addColorStop(1, '#0f6b42');
  ctx.beginPath();
  ctx.arc(cx, cy, r * OUTER_BULL_RADIUS, 0, TAU);
  ctx.fillStyle = outerBull;
  ctx.fill();
  const innerBull = ctx.createRadialGradient(
    cx - r * 0.01,
    cy - r * 0.01,
    0,
    cx,
    cy,
    r * INNER_BULL_RADIUS,
  );
  innerBull.addColorStop(0, COLORS.redLight);
  innerBull.addColorStop(1, '#8f1d2b');
  ctx.beginPath();
  ctx.arc(cx, cy, r * INNER_BULL_RADIUS, 0, TAU);
  ctx.fillStyle = innerBull;
  ctx.fill();
  ctx.strokeStyle = 'rgba(226, 232, 240, 0.7)';
  ctx.lineWidth = Math.max(0.8, r * 0.005);
  ctx.beginPath();
  ctx.arc(cx, cy, r * INNER_BULL_RADIUS, 0, TAU);
  ctx.stroke();

  // Numbers.
  const numberSize = Math.max(8.5, Math.min(15, r * 0.086));
  ctx.save();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `800 ${numberSize}px ${FONT_FAMILY}`;
  ctx.fillStyle = '#f7ecd7';
  ctx.shadowColor = 'rgba(0, 0, 0, 0.75)';
  ctx.shadowBlur = 3;
  for (let i = 0; i < SECTOR_COUNT; i += 1) {
    const angle = sectorAngle(i);
    const px = cx + Math.cos(angle) * r * NUMBER_RADIUS;
    const py = cy + Math.sin(angle) * r * NUMBER_RADIUS;
    ctx.fillText(String(BOARD_NUMBERS[i]), px, py);
  }
  ctx.restore();

  // Top-left gloss.
  const gloss = ctx.createLinearGradient(cx - r, cy - r, cx + r * 0.2, cy + r * 0.2);
  gloss.addColorStop(0, 'rgba(255, 255, 255, 0.07)');
  gloss.addColorStop(0.45, 'rgba(255, 255, 255, 0)');
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, TAU);
  ctx.fillStyle = gloss;
  ctx.fill();
}

function drawDart(
  ctx: CanvasRenderingContext2D,
  layout: DartsLayout,
  x: number,
  y: number,
  scale: number,
  alpha: number,
  flightColor: string,
): void {
  const p = boardToScreen(layout, x, y);
  const len = Math.max(10, layout.boardR * 0.145) * scale;
  const dirX = 0.52;
  const dirY = -0.854;
  const tail = { x: p.x + dirX * len, y: p.y + dirY * len };
  const perpX = -dirY;
  const perpY = dirX;
  const flightSize = len * 0.34;

  ctx.save();
  ctx.globalAlpha = alpha;

  // Needle + body.
  ctx.lineCap = 'round';
  ctx.strokeStyle = 'rgba(2, 6, 23, 0.7)';
  ctx.lineWidth = Math.max(3.4, 4 * scale);
  ctx.beginPath();
  ctx.moveTo(p.x, p.y);
  ctx.lineTo(tail.x, tail.y);
  ctx.stroke();

  ctx.shadowColor = 'rgba(243, 201, 105, 0.55)';
  ctx.shadowBlur = 6;
  ctx.strokeStyle = COLORS.gold;
  ctx.lineWidth = Math.max(1.6, 2.1 * scale);
  ctx.beginPath();
  ctx.moveTo(p.x, p.y);
  ctx.lineTo(tail.x, tail.y);
  ctx.stroke();
  ctx.shadowBlur = 0;

  // Flight (two small sails).
  ctx.fillStyle = flightColor;
  ctx.beginPath();
  ctx.moveTo(tail.x, tail.y);
  ctx.lineTo(tail.x + perpX * flightSize, tail.y + perpY * flightSize);
  ctx.lineTo(
    tail.x + perpX * flightSize - dirX * flightSize * 0.9,
    tail.y + perpY * flightSize - dirY * flightSize * 0.9,
  );
  ctx.closePath();
  ctx.fill();
  ctx.beginPath();
  ctx.moveTo(tail.x, tail.y);
  ctx.lineTo(tail.x - perpX * flightSize, tail.y - perpY * flightSize);
  ctx.lineTo(
    tail.x - perpX * flightSize - dirX * flightSize * 0.9,
    tail.y - perpY * flightSize - dirY * flightSize * 0.9,
  );
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = 'rgba(2, 6, 23, 0.55)';
  ctx.lineWidth = 1;
  ctx.stroke();

  // Tip marker.
  ctx.beginPath();
  ctx.arc(p.x, p.y, Math.max(1.2, layout.boardR * 0.012) * scale, 0, TAU);
  ctx.fillStyle = 'rgba(255, 248, 220, 0.95)';
  ctx.fill();
  ctx.restore();
}

function drawLandedDarts(
  ctx: CanvasRenderingContext2D,
  layout: DartsLayout,
  engine: DartsEngine,
): void {
  if (engine.roundThrows.length === 0) return;
  const visible = engine.flightMs > 0 ? engine.roundThrows.slice(0, -1) : engine.roundThrows;
  const { boardR: r } = layout;
  for (let i = 0; i < visible.length; i += 1) {
    const hit = visible[i]!;
    const point = boardToScreen(layout, hit.x, hit.y);
    const hot = hit.score >= 40;
    ctx.save();
    if (hot) {
      ctx.shadowColor =
        hit.ring === 'inner-bull' ? 'rgba(244, 114, 182, 0.9)' : 'rgba(243, 201, 105, 0.75)';
      ctx.shadowBlur = Math.max(4, r * 0.04);
    }
    ctx.beginPath();
    ctx.arc(point.x, point.y, Math.max(2.5, r * 0.022), 0, TAU);
    ctx.strokeStyle =
      hit.score === 0
        ? 'rgba(148, 163, 184, 0.6)'
        : hit.score >= 50
          ? COLORS.pink
          : hit.score >= 30
            ? COLORS.gold
            : COLORS.cyan;
    ctx.lineWidth = Math.max(1, r * 0.009);
    ctx.stroke();
    ctx.restore();
    drawDart(ctx, layout, hit.x, hit.y, 1, 1, i % 2 === 0 ? '#f472b6' : '#67e8f9');
  }
  // Keep the bullseye glow for the latest hit.
  const last = visible[visible.length - 1];
  if (last && last.ring === 'inner-bull') {
    const point = boardToScreen(layout, last.x, last.y);
    ctx.save();
    ctx.globalAlpha = 0.35;
    ctx.beginPath();
    ctx.arc(point.x, point.y, r * 0.09, 0, TAU);
    ctx.fillStyle = 'rgba(244, 114, 182, 0.5)';
    ctx.fill();
    ctx.restore();
  }
}

function drawFlight(
  ctx: CanvasRenderingContext2D,
  layout: DartsLayout,
  engine: DartsEngine,
  visual: VisualState,
): void {
  if (engine.flightMs <= 0) return;
  const hit = engine.thrown[engine.thrown.length - 1];
  if (!hit) return;
  const progress = clamp(1 - engine.flightMs / FLIGHT_MS, 0, 1);
  const ease = 1 - Math.pow(1 - progress, 3);
  const start = boardToScreen(layout, 0, 1.65);
  const target = boardToScreen(layout, hit.x, hit.y);
  const arc = Math.sin(progress * Math.PI) * layout.boardR * 0.14;
  const x = start.x + (target.x - start.x) * ease;
  const y = start.y + (target.y - start.y) * ease - arc;

  // Motion trail.
  const trailCount = visual.reducedMotion ? 1 : 3;
  for (let i = trailCount; i >= 1; i -= 1) {
    const behind = clamp(ease - i * 0.08, 0, 1);
    const bx = start.x + (target.x - start.x) * behind;
    const by =
      start.y + (target.y - start.y) * behind - Math.sin(behind * Math.PI) * layout.boardR * 0.14;
    ctx.save();
    ctx.globalAlpha = 0.12 * (trailCount - i + 1);
    ctx.beginPath();
    ctx.arc(bx, by, Math.max(1.5, layout.boardR * 0.016), 0, TAU);
    ctx.fillStyle = COLORS.cyan;
    ctx.fill();
    ctx.restore();
  }

  // Landing shadow.
  ctx.save();
  ctx.globalAlpha = 0.18 + progress * 0.22;
  ctx.beginPath();
  ctx.ellipse(target.x, target.y, layout.boardR * 0.03, layout.boardR * 0.018, 0, 0, TAU);
  ctx.fillStyle = '#000000';
  ctx.fill();
  ctx.restore();

  const screenPoint = { x, y };
  const dx = (screenPoint.x - layout.boardCx) / layout.boardR;
  const dy = (screenPoint.y - layout.boardCy) / layout.boardR;
  drawDart(ctx, layout, dx, dy, 1.5 - progress * 0.5, 1, '#67e8f9');
}

function drawParticles(
  ctx: CanvasRenderingContext2D,
  layout: DartsLayout,
  visual: VisualState,
): void {
  for (const particle of visual.particles) {
    const alpha = clamp(particle.life / particle.maxLife, 0, 1);
    if (alpha <= 0) continue;
    const point = boardToScreen(layout, particle.x, particle.y);
    ctx.globalAlpha = alpha * 0.9;
    ctx.fillStyle = particle.color;
    ctx.beginPath();
    ctx.arc(
      point.x,
      point.y,
      Math.max(0.8, particle.size * layout.boardR * (0.35 + 0.65 * alpha)),
      0,
      TAU,
    );
    ctx.fill();
  }
  ctx.globalAlpha = 1;
}

function drawFloaters(
  ctx: CanvasRenderingContext2D,
  layout: DartsLayout,
  visual: VisualState,
): void {
  for (const floater of visual.floaters) {
    const ratio = clamp(floater.life / floater.maxLife, 0, 1);
    if (ratio <= 0) continue;
    const rise = visual.reducedMotion ? 0 : (1 - ratio) * 0.22;
    const point = boardToScreen(layout, floater.x, floater.y - rise);
    const size = Math.max(11, Math.min(26, layout.boardR * 0.13));
    ctx.save();
    ctx.globalAlpha = Math.min(1, ratio * 1.6);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = `900 ${size}px ${FONT_FAMILY}`;
    ctx.lineWidth = Math.max(2, size * 0.16);
    ctx.strokeStyle = 'rgba(3, 5, 14, 0.75)';
    ctx.strokeText(floater.text, point.x, point.y);
    ctx.fillStyle = floater.color;
    ctx.fillText(floater.text, point.x, point.y);
    ctx.restore();
  }
}

function steadinessColor(value: number): string {
  if (value >= 0.86) return COLORS.greenLight;
  if (value >= 0.55) return COLORS.gold;
  return COLORS.redLight;
}

function drawReticle(
  ctx: CanvasRenderingContext2D,
  layout: DartsLayout,
  engine: DartsEngine,
  visual: VisualState,
): void {
  if (engine.status !== 'playing' || engine.flightMs > 0) return;
  const reticle = engine.getReticle();
  const point = boardToScreen(layout, reticle.x, reticle.y);
  const scale = clamp(layout.boardR / 150, 0.72, 1.4);
  const charging = engine.charging;
  const steadiness = engine.steadiness;
  const color = charging ? steadinessColor(steadiness) : COLORS.cyan;
  const pulse = visual.reducedMotion ? 1 : 1 + Math.sin(visual.timeMs / 240) * 0.05;

  // Ghost of the aim centre.
  const aimPoint = boardToScreen(layout, engine.aim.x, engine.aim.y);
  ctx.save();
  ctx.globalAlpha = 0.4;
  ctx.beginPath();
  ctx.arc(aimPoint.x, aimPoint.y, Math.max(1.4, 2.2 * scale), 0, TAU);
  ctx.fillStyle = COLORS.cyan;
  ctx.fill();
  ctx.restore();

  ctx.save();
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = Math.max(1, 1.4 * scale);
  ctx.shadowColor = color;
  ctx.shadowBlur = 8 + (charging ? 6 : 0);

  const inner = 5.5 * scale;
  const outer = 13 * scale * pulse;
  for (const [dx, dy] of [
    [1, 0],
    [-1, 0],
    [0, 1],
    [0, -1],
  ] as const) {
    ctx.beginPath();
    ctx.moveTo(point.x + dx * inner, point.y + dy * inner);
    ctx.lineTo(point.x + dx * outer, point.y + dy * outer);
    ctx.stroke();
  }
  ctx.beginPath();
  ctx.arc(point.x, point.y, 8 * scale, 0, TAU);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(point.x, point.y, 1.8 * scale, 0, TAU);
  ctx.fill();
  ctx.restore();

  if (charging) {
    const radius = 19 * scale;
    ctx.save();
    ctx.lineWidth = Math.max(2, 3.2 * scale);
    ctx.lineCap = 'round';
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.22)';
    ctx.beginPath();
    ctx.arc(point.x, point.y, radius, 0, TAU);
    ctx.stroke();
    ctx.strokeStyle = color;
    ctx.shadowColor = color;
    ctx.shadowBlur = 10;
    ctx.beginPath();
    ctx.arc(point.x, point.y, radius, -Math.PI / 2, -Math.PI / 2 + TAU * steadiness);
    ctx.stroke();
    ctx.shadowBlur = 0;
    const label = `${Math.round(steadiness * 100)}%`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = `700 ${Math.max(9, 10 * scale)}px ${FONT_FAMILY}`;
    ctx.fillStyle = color;
    ctx.fillText(label, point.x, point.y + radius + 11 * scale);
    ctx.restore();
  }
}

function drawTopHud(
  ctx: CanvasRenderingContext2D,
  layout: DartsLayout,
  engine: DartsEngine,
  visual: VisualState,
): void {
  const { hudX: x, hudY: y, hudW: w, hudH: h } = layout;
  const compact = layout.w < 420;
  const pad = compact ? 8 : 10;

  roundRectPath(ctx, x, y, w, h, Math.max(10, h * 0.24));
  const panel = ctx.createLinearGradient(x, y, x, y + h);
  panel.addColorStop(0, 'rgba(18, 14, 32, 0.82)');
  panel.addColorStop(1, 'rgba(9, 7, 18, 0.7)');
  ctx.fillStyle = panel;
  ctx.fill();
  ctx.strokeStyle = 'rgba(167, 139, 250, 0.22)';
  ctx.lineWidth = 1;
  ctx.stroke();

  const colW = w / 3;
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.07)';
  ctx.beginPath();
  ctx.moveTo(x + colW, y + h * 0.18);
  ctx.lineTo(x + colW, y + h * 0.82);
  ctx.moveTo(x + colW * 2, y + h * 0.18);
  ctx.lineTo(x + colW * 2, y + h * 0.82);
  ctx.stroke();

  ctx.textBaseline = 'middle';
  const labelSize = compact ? 9 : 10;

  // Left — total and best score.
  const leftX = x + pad;
  fitText(ctx, '总分', leftX, y + h * 0.25, colW - pad * 2, labelSize, 600, COLORS.muted, 'left');
  const flash = clamp(visual.flash, 0, 1);
  ctx.save();
  if (flash > 0.02) {
    ctx.shadowColor = 'rgba(243, 201, 105, 0.9)';
    ctx.shadowBlur = 12;
  }
  fitText(
    ctx,
    String(engine.totalScore),
    leftX,
    y + h * 0.56,
    colW - pad * 2,
    (compact ? 20 : 23) * (1 + flash * 0.12),
    900,
    flash > 0.1 ? '#ffffff' : COLORS.white,
    'left',
  );
  ctx.restore();
  fitText(
    ctx,
    `纪录 ${visual.bestScore}`,
    leftX,
    y + h * 0.84,
    colW - pad * 2,
    labelSize,
    500,
    'rgba(243, 201, 105, 0.85)',
    'left',
  );

  // Centre — round and darts.
  const centreX = x + colW * 1.5;
  fitText(
    ctx,
    `第 ${engine.roundNumber}/${engine.rounds} 回合`,
    centreX,
    y + h * 0.25,
    colW - 8,
    compact ? 9.5 : 10.5,
    700,
    '#e2e8f0',
  );
  const count = engine.dartsPerRound;
  const gap = compact ? 7.5 : 8.5;
  const dotRadius = compact ? 2.5 : 2.9;
  const dotsWidth = (count - 1) * gap;
  const dotsY = y + h * 0.56;
  for (let i = 0; i < count; i += 1) {
    const used = i < engine.dartInRound;
    const dotX = centreX - dotsWidth / 2 + i * gap;
    ctx.beginPath();
    ctx.arc(dotX, dotsY, dotRadius, 0, TAU);
    if (used) {
      ctx.fillStyle = 'rgba(148, 163, 184, 0.3)';
      ctx.fill();
    } else {
      ctx.fillStyle = COLORS.cyan;
      ctx.fill();
      ctx.strokeStyle = 'rgba(103, 232, 249, 0.35)';
      ctx.lineWidth = 3;
      ctx.stroke();
    }
  }
  fitText(
    ctx,
    `本回合 ${engine.currentRoundScore}`,
    centreX,
    y + h * 0.83,
    colW - 8,
    labelSize,
    500,
    COLORS.muted,
  );

  // Right — best dart and bullseyes.
  const rightX = x + w - pad;
  fitText(
    ctx,
    '最佳单镖',
    rightX,
    y + h * 0.25,
    colW - pad * 2,
    labelSize,
    600,
    COLORS.muted,
    'right',
  );
  const bestHit = engine.bestHit;
  fitText(
    ctx,
    bestHit ? `${bestHit.label} · ${bestHit.score}` : '—',
    rightX,
    y + h * 0.56,
    colW - pad * 2,
    compact ? 11 : 12,
    800,
    COLORS.gold,
    'right',
  );
  fitText(
    ctx,
    `红心 ${engine.bullseyes}`,
    rightX,
    y + h * 0.84,
    colW - pad * 2,
    labelSize,
    500,
    COLORS.muted,
    'right',
  );
}

function drawSideHud(
  ctx: CanvasRenderingContext2D,
  layout: DartsLayout,
  engine: DartsEngine,
  visual: VisualState,
): void {
  const { hudX: x, hudY: y, hudW: w, hudH: h } = layout;
  if (h < 210) return;
  const tight = h < 300;
  roundRectPath(ctx, x, y, w, h, 18);
  const panel = ctx.createLinearGradient(x, y, x + w, y + h);
  panel.addColorStop(0, 'rgba(20, 15, 34, 0.9)');
  panel.addColorStop(1, 'rgba(9, 7, 18, 0.82)');
  ctx.fillStyle = panel;
  ctx.fill();
  ctx.strokeStyle = 'rgba(167, 139, 250, 0.24)';
  ctx.lineWidth = 1;
  ctx.stroke();

  const pad = Math.max(10, Math.round(w * (tight ? 0.06 : 0.075)));
  let cursor = y + pad;
  ctx.textBaseline = 'middle';
  fitText(ctx, '总分', x + pad, cursor + 4, w - pad * 2, 10, 600, COLORS.muted, 'left');
  cursor += tight ? 16 : 22;
  const flash = clamp(visual.flash, 0, 1);
  ctx.save();
  if (flash > 0.02) {
    ctx.shadowColor = 'rgba(243, 201, 105, 0.9)';
    ctx.shadowBlur = 14;
  }
  fitText(
    ctx,
    String(engine.totalScore),
    x + pad,
    cursor + 15,
    w - pad * 2,
    (tight ? 28 : 36) * (1 + flash * 0.1),
    900,
    flash > 0.1 ? '#ffffff' : COLORS.white,
    'left',
  );
  ctx.restore();
  cursor += tight ? 30 : 38;
  fitText(
    ctx,
    `历史最佳 ${visual.bestScore}`,
    x + pad,
    cursor + 4,
    w - pad * 2,
    10,
    600,
    'rgba(243, 201, 105, 0.88)',
    'left',
  );
  cursor += tight ? 14 : 18;

  ctx.strokeStyle = 'rgba(255, 255, 255, 0.08)';
  ctx.beginPath();
  ctx.moveTo(x + pad, cursor);
  ctx.lineTo(x + w - pad, cursor);
  ctx.stroke();
  cursor += 14;

  const rowH = tight ? 19 : Math.max(22, Math.min(28, (h * 0.34) / 5));
  const hitRate =
    engine.thrown.length === 0 ? 0 : Math.round((engine.hits / engine.thrown.length) * 100);
  const rows: Array<{ label: string; value: string }> = [
    { label: '回合', value: `${engine.roundNumber} / ${engine.rounds}` },
    { label: '本回合', value: String(engine.currentRoundScore) },
    {
      label: '最佳单镖',
      value: engine.bestHit ? `${engine.bestHit.label} · ${engine.bestHit.score}` : '—',
    },
    { label: '命中率', value: `${hitRate}%` },
    { label: '红心', value: String(engine.bullseyes) },
  ];
  for (const row of rows) {
    fitText(ctx, row.label, x + pad, cursor + rowH / 2, w * 0.5, 11, 500, COLORS.muted, 'left');
    fitText(ctx, row.value, x + w - pad, cursor + rowH / 2, w * 0.44, 13, 700, '#e8edf7', 'right');
    cursor += rowH;
  }

  // Darts remaining dots.
  fitText(ctx, '剩余镖', x + pad, cursor + rowH / 2, w * 0.5, 11, 500, COLORS.muted, 'left');
  const count = engine.dartsPerRound;
  const gap = 10;
  const dotsWidth = (count - 1) * gap;
  for (let i = 0; i < count; i += 1) {
    const used = i < engine.dartInRound;
    const dotX = x + w - pad - dotsWidth + i * gap;
    ctx.beginPath();
    ctx.arc(dotX, cursor + rowH / 2, 3, 0, TAU);
    ctx.fillStyle = used ? 'rgba(148, 163, 184, 0.28)' : COLORS.cyan;
    ctx.fill();
  }
  cursor += rowH + 6;

  // Scoring legend + control hint pinned near the bottom when space allows.
  const footerTop = y + h - pad - 46;
  if (!tight && footerTop > cursor + 10) {
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.08)';
    ctx.beginPath();
    ctx.moveTo(x + pad, footerTop - 10);
    ctx.lineTo(x + w - pad, footerTop - 10);
    ctx.stroke();
    const dotY = footerTop + 2;
    let dotX = x + pad + 4;
    const legend = [
      { color: COLORS.cyan, text: '双倍 ×2' },
      { color: COLORS.gold, text: '三倍 ×3' },
      { color: COLORS.pink, text: '靶心 25/50' },
    ] as const;
    for (const item of legend) {
      ctx.beginPath();
      ctx.arc(dotX, dotY, 3, 0, TAU);
      ctx.fillStyle = item.color;
      ctx.fill();
      fitText(ctx, item.text, dotX + 7, dotY, w * 0.42, 9.5, 500, COLORS.muted, 'left');
      dotX += 7 + ctx.measureText(item.text).width + 10;
    }
    fitText(
      ctx,
      '按住蓄力稳定 · 松手投镖',
      x + pad,
      footerTop + 24,
      w - pad * 2,
      10,
      500,
      COLORS.muted,
      'left',
    );
  } else if (cursor < y + h - pad - 16) {
    fitText(
      ctx,
      '按住蓄力 · 松手投镖',
      x + pad,
      cursor + 10,
      w - pad * 2,
      9.5,
      500,
      COLORS.muted,
      'left',
    );
  }
}

function drawDartIcon(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  size: number,
  color: string,
  alpha: number,
): void {
  const dirX = 0.52;
  const dirY = -0.854;
  const tail = { x: x + dirX * size, y: y + dirY * size };
  const perpX = -dirY;
  const perpY = dirX;
  const sail = size * 0.32;
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.lineCap = 'round';
  ctx.strokeStyle = 'rgba(2, 6, 23, 0.55)';
  ctx.lineWidth = Math.max(2.6, size * 0.16);
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.lineTo(tail.x, tail.y);
  ctx.stroke();
  ctx.strokeStyle = color;
  ctx.lineWidth = Math.max(1.3, size * 0.085);
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.lineTo(tail.x, tail.y);
  ctx.stroke();
  ctx.fillStyle = color;
  for (const side of [1, -1]) {
    ctx.beginPath();
    ctx.moveTo(tail.x, tail.y);
    ctx.lineTo(tail.x + perpX * sail * side, tail.y + perpY * sail * side);
    ctx.lineTo(
      tail.x + perpX * sail * side - dirX * sail * 0.9,
      tail.y + perpY * sail * side - dirY * sail * 0.9,
    );
    ctx.closePath();
    ctx.fill();
  }
  ctx.beginPath();
  ctx.arc(x, y, Math.max(1.1, size * 0.08), 0, TAU);
  ctx.fillStyle = 'rgba(255, 248, 220, 0.95)';
  ctx.fill();
  ctx.restore();
}

function drawLegendRow(
  ctx: CanvasRenderingContext2D,
  cx: number,
  y: number,
  maxWidth: number,
): void {
  const items = [
    { color: COLORS.cyan, text: '双倍 ×2' },
    { color: COLORS.gold, text: '三倍 ×3' },
    { color: COLORS.pink, text: '靶心 25/50' },
  ] as const;
  const size = 9.5;
  const gap = 12;
  ctx.font = `500 ${size}px ${FONT_FAMILY}`;
  const widths = items.map((item) => 13 + ctx.measureText(item.text).width);
  const total = widths.reduce((sum, width) => sum + width, 0) + gap * (items.length - 1);
  let x = cx - total / 2;
  for (let index = 0; index < items.length; index += 1) {
    const item = items[index]!;
    ctx.beginPath();
    ctx.arc(x + 3, y, 3, 0, TAU);
    ctx.fillStyle = item.color;
    ctx.fill();
    fitText(ctx, item.text, x + 13, y, maxWidth, size, 500, COLORS.muted, 'left');
    x += widths[index]! + gap;
  }
}

/**
 * Portrait-only console under the board: round-by-round scores, the dart rack for the
 * current round, and a short control/scoring legend. Fills the tall screen so the board
 * does not float in an empty page.
 */
function drawPortraitConsole(
  ctx: CanvasRenderingContext2D,
  layout: DartsLayout,
  engine: DartsEngine,
): void {
  if (layout.sideHud) return;
  const r = layout.boardR;
  const top = layout.boardCy + r * BOARD_ART_SCALE + Math.max(4, r * 0.04);
  const bottom = layout.h - Math.max(4, r * 0.025);
  const avail = bottom - top;
  if (avail < 44) return;
  const cx = layout.boardCx;
  const compact = layout.w < 420;

  if (avail < 120) {
    fitText(
      ctx,
      '按住蓄力稳定 · 松手投镖',
      cx,
      top + 16,
      layout.w - 32,
      compact ? 10 : 11,
      500,
      COLORS.muted,
    );
    drawLegendRow(ctx, cx, top + 34, layout.w - 36);
    return;
  }

  const blockH = 146;
  const startY = top + Math.max(0, (avail - blockH) / 2);
  const total = Math.min(engine.rounds, 6);
  const chipGap = 6;
  const chipW = Math.min(50, (layout.w - 44 - chipGap * (total - 1)) / total);
  const chipH = 32;
  const rowW = total * chipW + (total - 1) * chipGap;
  let chipX = cx - rowW / 2;
  for (let i = 0; i < total; i += 1) {
    const finished = i < engine.roundScores.length ? engine.roundScores[i] : undefined;
    const isCurrent =
      i === engine.roundIndex &&
      (engine.status === 'playing' || engine.status === 'paused') &&
      engine.dartInRound < engine.dartsPerRound;
    const value =
      finished !== undefined
        ? String(finished)
        : isCurrent
          ? String(engine.currentRoundScore)
          : '—';
    roundRectPath(ctx, chipX, startY, chipW, chipH, 8);
    ctx.fillStyle = isCurrent ? 'rgba(34, 211, 238, 0.12)' : 'rgba(255, 255, 255, 0.045)';
    ctx.fill();
    ctx.strokeStyle = isCurrent
      ? 'rgba(103, 232, 249, 0.55)'
      : finished !== undefined
        ? 'rgba(243, 201, 105, 0.28)'
        : 'rgba(255, 255, 255, 0.08)';
    ctx.lineWidth = 1;
    ctx.stroke();
    fitText(ctx, `R${i + 1}`, chipX + chipW / 2, startY + 10, chipW - 6, 8, 600, COLORS.muted);
    fitText(
      ctx,
      value,
      chipX + chipW / 2,
      startY + 23,
      chipW - 6,
      11.5,
      700,
      finished !== undefined ? '#e8edf7' : isCurrent ? COLORS.cyan : 'rgba(148, 163, 184, 0.55)',
    );
    chipX += chipW + chipGap;
  }

  // Dart rack for the current round.
  fitText(ctx, '本轮飞镖', cx, startY + 52, layout.w - 40, 9, 600, COLORS.muted);
  const count = engine.dartsPerRound;
  const spacing = Math.min(38, (layout.w - 80) / Math.max(1, count));
  const rackY = startY + 76;
  const rackLeft = cx - ((count - 1) * spacing) / 2;
  for (let i = 0; i < count; i += 1) {
    const used = i < engine.dartInRound;
    drawDartIcon(
      ctx,
      rackLeft + i * spacing,
      rackY,
      Math.max(15, r * 0.115),
      used ? '#64748b' : COLORS.gold,
      used ? 0.4 : 1,
    );
  }

  fitText(
    ctx,
    '按住蓄力稳定 · 松手投镖',
    cx,
    startY + 112,
    layout.w - 32,
    compact ? 10 : 11,
    600,
    '#cbd5e1',
  );
  drawLegendRow(ctx, cx, startY + 132, layout.w - 36);
}

function drawHud(
  ctx: CanvasRenderingContext2D,
  layout: DartsLayout,
  engine: DartsEngine,
  visual: VisualState,
): void {
  if (layout.sideHud) drawSideHud(ctx, layout, engine, visual);
  else drawTopHud(ctx, layout, engine, visual);
}

function drawBanner(ctx: CanvasRenderingContext2D, layout: DartsLayout, visual: VisualState): void {
  if (visual.bannerMs <= 0 || !visual.bannerText) return;
  const alpha = clamp(visual.bannerMs / 260, 0, 1);
  const size = Math.max(12, Math.min(19, layout.boardR * 0.1));
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.font = `800 ${size}px ${FONT_FAMILY}`;
  const textWidth = ctx.measureText(visual.bannerText).width;
  const pillW = Math.min(layout.boardR * 1.5, textWidth + 34);
  const pillH = size + 18;
  const cx = layout.boardCx;
  const cy = layout.boardCy - layout.boardR * 0.02;
  roundRectPath(ctx, cx - pillW / 2, cy - pillH / 2, pillW, pillH, pillH / 2);
  ctx.fillStyle = 'rgba(8, 6, 18, 0.78)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(243, 201, 105, 0.45)';
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = COLORS.gold;
  ctx.fillText(visual.bannerText, cx, cy + 1);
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
  const radius = Math.min(22, w * 0.08);
  const background = ctx.createLinearGradient(x, y, x, y + h);
  background.addColorStop(0, '#182039');
  background.addColorStop(0.55, '#101527');
  background.addColorStop(1, '#0b0b18');
  ctx.save();
  ctx.shadowColor = 'rgba(0, 0, 0, 0.6)';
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

function drawTargetEmblem(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  radius: number,
): void {
  ctx.save();
  ctx.lineWidth = Math.max(1.4, radius * 0.16);
  ctx.strokeStyle = 'rgba(103, 232, 249, 0.85)';
  ctx.shadowColor = 'rgba(103, 232, 249, 0.7)';
  ctx.shadowBlur = 12;
  ctx.beginPath();
  ctx.arc(cx, cy, radius, 0, TAU);
  ctx.stroke();
  ctx.strokeStyle = 'rgba(243, 201, 105, 0.9)';
  ctx.shadowColor = 'rgba(243, 201, 105, 0.6)';
  ctx.beginPath();
  ctx.arc(cx, cy, radius * 0.55, 0, TAU);
  ctx.stroke();
  ctx.fillStyle = COLORS.pink;
  ctx.shadowColor = 'rgba(244, 114, 182, 0.8)';
  ctx.beginPath();
  ctx.arc(cx, cy, radius * 0.24, 0, TAU);
  ctx.fill();
  ctx.restore();
}

function drawStartOverlay(
  ctx: CanvasRenderingContext2D,
  layout: DartsLayout,
  engine: DartsEngine,
  visual: VisualState,
): void {
  const { w, h, toolbarH } = layout;
  const compact = w < 420;
  ctx.fillStyle = 'rgba(4, 4, 12, 0.62)';
  ctx.fillRect(0, 0, w, h);

  const cardW = Math.min(w - 24, 376);
  const cardH = Math.min(compact ? 238 : 250, Math.max(190, h - toolbarH - 16));
  const cardX = (w - cardW) / 2;
  const cardY = toolbarH + Math.max(6, (h - toolbarH - cardH) / 2);
  drawCard(ctx, cardX, cardY, cardW, cardH, 'rgba(103, 232, 249, 0.4)');

  const cx = w / 2;
  const emblemRadius = compact ? 16 : 18;
  drawTargetEmblem(ctx, cx, cardY + (compact ? 34 : 40), emblemRadius);

  ctx.textBaseline = 'middle';
  fitText(
    ctx,
    '飞镖挑战',
    cx,
    cardY + (compact ? 78 : 88),
    cardW - 40,
    compact ? 27 : 31,
    900,
    COLORS.white,
  );
  fitText(
    ctx,
    '5 回合 × 3 镖 · 冲刺最高分',
    cx,
    cardY + (compact ? 108 : 120),
    cardW - 44,
    compact ? 11.5 : 13,
    600,
    '#cbd5e1',
  );
  const bestLine =
    visual.bestScore > 0 ? `历史最佳 ${visual.bestScore} 分` : '还没有纪录，打出第一局吧';
  fitText(
    ctx,
    bestLine,
    cx,
    cardY + (compact ? 132 : 146),
    cardW - 48,
    compact ? 11 : 12,
    700,
    'rgba(243, 201, 105, 0.92)',
  );

  const difficulty = DIFFICULTIES.find((info) => info.id === engine.difficulty);
  fitText(
    ctx,
    `按住蓄力 · 松手投镖 · ${difficulty?.label ?? '普通'}难度`,
    cx,
    cardY + (compact ? 154 : 170),
    cardW - 48,
    compact ? 10 : 11,
    500,
    COLORS.muted,
  );

  const pillW = Math.min(cardW - 50, compact ? 230 : 254);
  const pillH = compact ? 34 : 38;
  const pillY = cardY + cardH - (compact ? 32 : 36);
  const pulse = visual.reducedMotion ? 0 : 0.5 + 0.5 * Math.sin(visual.timeMs / 320);
  const pill = ctx.createLinearGradient(cx - pillW / 2, 0, cx + pillW / 2, 0);
  pill.addColorStop(0, 'rgba(34, 211, 238, 0.3)');
  pill.addColorStop(1, 'rgba(168, 85, 247, 0.34)');
  roundRectPath(ctx, cx - pillW / 2, pillY - pillH / 2, pillW, pillH, pillH / 2);
  ctx.fillStyle = pill;
  ctx.fill();
  ctx.strokeStyle = `rgba(103, 232, 249, ${0.45 + pulse * 0.3})`;
  ctx.lineWidth = 1.2;
  ctx.stroke();
  fitText(
    ctx,
    '点击屏幕 / 空格 开始挑战',
    cx,
    pillY + 1,
    pillW - 18,
    compact ? 12 : 13,
    700,
    '#ecfeff',
  );
}

function describeHit(hit: DartHit | null): string {
  if (!hit) return '—';
  switch (hit.ring) {
    case 'inner-bull':
      return '红心';
    case 'outer-bull':
      return '外靶心';
    case 'triple':
      return `三倍 ${hit.sector}`;
    case 'double':
      return `双倍 ${hit.sector}`;
    case 'single':
      return `${hit.sector} 分区`;
    default:
      return '脱靶';
  }
}

function drawResultOverlay(
  ctx: CanvasRenderingContext2D,
  layout: DartsLayout,
  engine: DartsEngine,
  visual: VisualState,
): void {
  const { w, h, toolbarH } = layout;
  const compact = w < 420;
  const summary: RunSummary = engine.getSummary();
  ctx.fillStyle = 'rgba(4, 4, 12, 0.7)';
  ctx.fillRect(0, 0, w, h);

  const cardW = Math.min(w - 20, 404);
  const cardH = Math.min(compact ? 314 : 330, Math.max(250, h - toolbarH - 12));
  const cardX = (w - cardW) / 2;
  const cardY = toolbarH + Math.max(4, (h - toolbarH - cardH) / 2);
  drawCard(
    ctx,
    cardX,
    cardY,
    cardW,
    cardH,
    visual.newRecord ? 'rgba(243, 201, 105, 0.5)' : 'rgba(167, 139, 250, 0.4)',
  );

  const cx = w / 2;
  ctx.textBaseline = 'middle';
  fitText(ctx, '挑战完成', cx, cardY + 24, cardW - 40, 11, 700, COLORS.muted);
  const totalText = String(summary.totalScore);
  const totalSize = compact ? 44 : 50;
  const unitSize = Math.max(12, totalSize * 0.3);
  ctx.save();
  ctx.textBaseline = 'middle';
  ctx.font = `900 ${totalSize}px ${FONT_FAMILY}`;
  const totalWidth = ctx.measureText(totalText).width;
  ctx.font = `700 ${unitSize}px ${FONT_FAMILY}`;
  const unitWidth = ctx.measureText('分').width;
  const groupLeft = cx - (totalWidth + unitWidth + 6) / 2;
  ctx.textAlign = 'left';
  ctx.font = `900 ${totalSize}px ${FONT_FAMILY}`;
  ctx.fillStyle = visual.newRecord ? COLORS.gold : COLORS.white;
  if (visual.newRecord) {
    ctx.shadowColor = 'rgba(243, 201, 105, 0.55)';
    ctx.shadowBlur = 16;
  }
  ctx.fillText(totalText, groupLeft, cardY + 66);
  ctx.shadowBlur = 0;
  ctx.font = `700 ${unitSize}px ${FONT_FAMILY}`;
  ctx.fillStyle = 'rgba(226, 232, 240, 0.7)';
  ctx.fillText('分', groupLeft + totalWidth + 6, cardY + 74);
  ctx.restore();

  // Record / new-record badge.
  if (visual.newRecord) {
    const badgeW = Math.min(cardW - 80, 150);
    const badgeH = 24;
    roundRectPath(ctx, cx - badgeW / 2, cardY + 92, badgeW, badgeH, badgeH / 2);
    ctx.fillStyle = 'rgba(243, 201, 105, 0.16)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(243, 201, 105, 0.6)';
    ctx.lineWidth = 1;
    ctx.stroke();
    fitText(ctx, '新纪录！', cx, cardY + 104, badgeW - 14, 12, 800, COLORS.gold);
  } else {
    fitText(
      ctx,
      `历史最佳 ${visual.bestScore} 分`,
      cx,
      cardY + 104,
      cardW - 60,
      11.5,
      600,
      'rgba(243, 201, 105, 0.8)',
    );
  }

  const earnedStars = clamp(Math.round(visual.stars), 1, 5);
  const starSize = compact ? 12 : 13;
  const starGap = 6;
  ctx.save();
  ctx.font = `700 ${starSize}px ${FONT_FAMILY}`;
  ctx.textBaseline = 'middle';
  const starWidth = ctx.measureText('★').width;
  const ratingWidth = ctx.measureText(visual.rating).width;
  const starsWidth = starWidth * 5;
  let starX = cx - (starsWidth + starGap + ratingWidth) / 2;
  ctx.textAlign = 'center';
  for (let i = 0; i < 5; i += 1) {
    ctx.fillStyle = i < earnedStars ? COLORS.gold : 'rgba(148, 163, 184, 0.3)';
    ctx.fillText('★', starX + starWidth / 2, cardY + 130);
    starX += starWidth;
  }
  ctx.textAlign = 'left';
  ctx.fillStyle = COLORS.gold;
  ctx.fillText(visual.rating, starX + starGap, cardY + 130);
  ctx.restore();

  const bestLabel = summary.bestHit
    ? `${describeHit(summary.bestHit)} · ${summary.bestDart} 分`
    : '—';
  fitText(
    ctx,
    `最高单镖 ${bestLabel}`,
    cx,
    cardY + 156,
    cardW - 40,
    compact ? 11 : 12,
    600,
    '#e2e8f0',
  );
  fitText(
    ctx,
    `红心 ${summary.bullseyes} · 命中率 ${Math.round(summary.accuracy * 100)}%`,
    cx,
    cardY + 178,
    cardW - 40,
    compact ? 10.5 : 11.5,
    500,
    COLORS.muted,
  );

  // Round score chips.
  const scores = summary.roundScores.slice(-8);
  if (scores.length > 0 && cardH >= 280) {
    fitText(ctx, '每回合得分', cx, cardY + 202, cardW - 40, 9.5, 600, COLORS.muted);
    const gap = 4;
    const chipW = Math.min(46, (cardW - 56 - gap * (scores.length - 1)) / scores.length);
    const chipH = 24;
    const rowW = scores.length * chipW + (scores.length - 1) * gap;
    let chipX = cx - rowW / 2;
    const chipY = cardY + 216;
    for (let i = 0; i < scores.length; i += 1) {
      roundRectPath(ctx, chipX, chipY, chipW, chipH, 7);
      ctx.fillStyle = 'rgba(255, 255, 255, 0.06)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(167, 139, 250, 0.22)';
      ctx.lineWidth = 1;
      ctx.stroke();
      fitText(
        ctx,
        String(scores[i]),
        chipX + chipW / 2,
        chipY + chipH / 2 + 1,
        chipW - 6,
        10,
        700,
        '#e2e8f0',
      );
      chipX += chipW + gap;
    }
  }

  const pillW = Math.min(cardW - 44, compact ? 236 : 262);
  const pillH = compact ? 32 : 36;
  const pillY = cardY + cardH - (compact ? 30 : 34);
  roundRectPath(ctx, cx - pillW / 2, pillY - pillH / 2, pillW, pillH, pillH / 2);
  ctx.fillStyle = 'rgba(103, 232, 249, 0.14)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(103, 232, 249, 0.5)';
  ctx.lineWidth = 1;
  ctx.stroke();
  fitText(
    ctx,
    '再来一局 · 点击 / 空格',
    cx,
    pillY + 1,
    pillW - 16,
    compact ? 11.5 : 12.5,
    700,
    '#ecfeff',
  );
}

/** Draws one full frame. The caller resets the transform and clears the canvas. */
export function drawScene(
  ctx: CanvasRenderingContext2D,
  layout: DartsLayout,
  engine: DartsEngine,
  visual: VisualState,
): void {
  ctx.save();
  ctx.setTransform(layout.dpr, 0, 0, layout.dpr, 0, 0);

  drawBackground(ctx, layout);
  drawCabinet(ctx, layout);
  drawBoard(ctx, layout, visual);

  drawLandedDarts(ctx, layout, engine);
  drawFlight(ctx, layout, engine, visual);
  drawParticles(ctx, layout, visual);
  if (engine.status === 'playing' && engine.flightMs <= 0) {
    drawReticle(ctx, layout, engine, visual);
  }

  drawFloaters(ctx, layout, visual);
  drawHud(ctx, layout, engine, visual);
  drawPortraitConsole(ctx, layout, engine);
  drawBanner(ctx, layout, visual);

  if (engine.status === 'idle') drawStartOverlay(ctx, layout, engine, visual);
  else if (engine.status === 'finished') drawResultOverlay(ctx, layout, engine, visual);

  ctx.restore();
}
