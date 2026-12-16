/**
 * Canvas renderer for Bowling (保龄球).
 *
 * Original retro-alley presentation: a deep-navy bowl with warm maple boards, mint and
 * coral neon, ivory pins with red neck bands, and a teal/violet ball. All artwork is
 * Canvas 2D + Chinese system fonts — no images, no external assets. The renderer is a
 * pure function of the layout plus a `VisualState` supplied by the game layer.
 */

import {
  PINS,
  frameSymbols,
  impactForThrow,
  type BowlingEngine,
  type PinLayout,
  type ThrowParams,
} from './engine';
import type { BowlingStats } from './stats';

export type BowlingPhase = 'idle' | 'aim' | 'power' | 'spin' | 'rolling' | 'settling' | 'finished';

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface BowlingLayout {
  w: number;
  h: number;
  dpr: number;
  topPad: number;
  laneTop: number;
  laneBottom: number;
  deckY: number;
  cx: number;
  nearHalf: number;
  farHalf: number;
  pinScale: number;
  pinRowGap: number;
  pinHeight: number;
  controlX: number;
  controlY: number;
  controlW: number;
  panel: Rect;
  againRect: Rect;
  compact: boolean;
}

export interface PinVisual {
  id: number;
  /** 0 = standing, 1 = flat on the lane. */
  fall: number;
  /** -1 = falls left, 1 = falls right. */
  direction: number;
}

export interface BallVisual {
  throw: ThrowParams;
  /** 0 at the foul line, 1 at the pin deck. */
  progress: number;
  /** Fades after impact. */
  opacity: number;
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
  big: boolean;
}

export interface VisualState {
  phase: BowlingPhase;
  engine: BowlingEngine;
  aim: number;
  power: number;
  spin: number;
  lockedPower: number;
  lockedSpin: number;
  timeMs: number;
  phaseTimeMs: number;
  pins: readonly PinVisual[];
  ball: BallVisual | null;
  particles: readonly Particle[];
  floaters: readonly Floater[];
  bannerText: string;
  bannerMs: number;
  bannerMaxMs: number;
  bannerTone: 'info' | 'strike' | 'spare' | 'record';
  flash: number;
  best: number;
  newRecord: boolean;
  lastShotLabel: string;
  lastShotTone: 'none' | 'strike' | 'spare' | 'open';
  reducedMotion: boolean;
  stats: BowlingStats;
}

const FONT_FAMILY =
  'system-ui, "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif';

const C = {
  bg0: '#04070f',
  bg1: '#0a1122',
  bg2: '#0d1730',
  laneLight: '#9a6538',
  laneMid: '#704526',
  laneDark: '#3c2413',
  laneEdge: 'rgba(255, 219, 170, 0.35)',
  grain: 'rgba(255, 228, 191, 0.06)',
  mint: '#5eead4',
  mintDeep: '#14b8a6',
  gold: '#fbbf24',
  goldDeep: '#d97706',
  coral: '#fb7185',
  rose: '#e11d48',
  ivory: '#f7f0de',
  ivoryShade: '#cdbd9a',
  pinStripe: '#e03a3a',
  ink: '#e9effc',
  muted: '#94a6c6',
  dim: 'rgba(148, 166, 198, 0.4)',
  panel: 'rgba(8, 14, 28, 0.78)',
  panelSoft: 'rgba(12, 20, 38, 0.66)',
  border: 'rgba(94, 234, 212, 0.22)',
  borderSoft: 'rgba(148, 166, 198, 0.18)',
} as const;

/** Pin ids from the back row forward so nearer pins overlap correctly. */
const PIN_DRAW_ORDER: readonly number[] = [7, 8, 9, 10, 4, 5, 6, 2, 3, 1];

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function easeOutCubic(t: number): number {
  return 1 - Math.pow(1 - clamp(t, 0, 1), 3);
}

function roundRect(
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

function panel(
  ctx: CanvasRenderingContext2D,
  rect: Rect,
  options: { fill?: string | CanvasGradient; border?: string; radius?: number } = {},
): void {
  roundRect(ctx, rect.x, rect.y, rect.w, rect.h, options.radius ?? 12);
  ctx.fillStyle = options.fill ?? C.panel;
  ctx.fill();
  if (options.border) {
    ctx.strokeStyle = options.border;
    ctx.lineWidth = 1;
    ctx.stroke();
  }
}

export function computeLayout(w: number, h: number, dpr: number): BowlingLayout {
  const topPad = clamp(h * 0.115, 46, 78);
  const bottomPad = clamp(h * 0.24, 104, 168);
  const laneTop = topPad + 4;
  const laneBottom = Math.max(laneTop + 120, h - bottomPad);
  const laneH = laneBottom - laneTop;

  const nearHalf = Math.max(
    64,
    Math.min(w * 0.44, Math.max(laneH * 0.6, Math.min(w * 0.28, laneH * 1.2))),
  );
  const farHalf = nearHalf * 0.4;
  const pinScale = farHalf / 1.78;
  const pinHeight = Math.min(pinScale * 1.2, laneH * 0.22);
  const pinRowGap = Math.min(pinScale * 0.58, laneH * 0.09);
  const deckY = laneTop + 8 + pinHeight + pinRowGap * 3;

  const controlW = Math.min(360, w - 28);
  const controlX = (w - controlW) / 2;
  const controlY = h - bottomPad + 10;

  const compact = h < 620;
  const panelW = Math.min(w - 24, 408);
  const panelH = Math.min(h - 20, compact ? 272 : 328);
  const panelX = (w - panelW) / 2;
  const panelY = (h - panelH) / 2;
  const againRect: Rect = {
    x: panelX + panelW / 2 - 90,
    y: panelY + panelH - 58,
    w: 180,
    h: 42,
  };

  return {
    w,
    h,
    dpr,
    topPad,
    laneTop,
    laneBottom,
    deckY,
    cx: w / 2,
    nearHalf,
    farHalf,
    pinScale,
    pinRowGap,
    pinHeight,
    controlX,
    controlY,
    controlW,
    panel: { x: panelX, y: panelY, w: panelW, h: panelH },
    againRect,
    compact,
  };
}

/** Maps a pointer x to the aim parameter (-1 .. 1). */
export function pointerToAim(layout: BowlingLayout, rect: DOMRect, clientX: number): number {
  if (rect.width <= 0) return 0;
  const relative = (clientX - rect.left - layout.cx) / layout.nearHalf;
  return clamp(relative * 1.03, -1, 1);
}

export function isPointInRect(rect: Rect, x: number, y: number): boolean {
  return x >= rect.x && x <= rect.x + rect.w && y >= rect.y && y <= rect.y + rect.h;
}

interface ScreenPoint {
  x: number;
  y: number;
  r: number;
}

function ballPoint(layout: BowlingLayout, params: ThrowParams, t: number): ScreenPoint {
  const aim = clamp(params.aim, -1, 1);
  const spin = clamp(params.spin, -1, 1);
  const power = clamp(params.power, 0, 1);
  const impactX = impactForThrow(params);
  const startX = aim * 0.95;
  const xUnits = startX + (impactX - startX) * t + spin * 0.42 * Math.sin(Math.PI * t);
  const depth = clamp(t, 0, 1);
  const half = lerp(layout.nearHalf, layout.farHalf, depth);
  const x = layout.cx + (xUnits / 1.78) * half;
  const endY = layout.deckY - layout.pinHeight * 0.34;
  const startY = layout.laneBottom - 2;
  const travel = clamp(t, 0, 1.16);
  const y = lerp(startY, endY, travel);
  const r = (half / 1.78) * 0.35 * (1 - 0.05 * power);
  return { x, y, r };
}

interface PinGeometry {
  x: number;
  y: number;
  unit: number;
  row: number;
}

function pinGeometry(layout: BowlingLayout, pin: PinLayout): PinGeometry {
  const rowScale = 1 - pin.row * 0.045;
  const unit = (layout.farHalf / 1.78) * rowScale;
  return {
    x: layout.cx + (pin.x / 1.78) * layout.farHalf * rowScale,
    y: layout.deckY - pin.row * layout.pinRowGap,
    unit,
    row: pin.row,
  };
}

export function drawScene(
  ctx: CanvasRenderingContext2D,
  layout: BowlingLayout,
  state: VisualState,
): void {
  ctx.setTransform(layout.dpr, 0, 0, layout.dpr, 0, 0);
  ctx.clearRect(0, 0, layout.w, layout.h);
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'center';

  drawBackground(ctx, layout, state);
  drawLane(ctx, layout, state);
  drawPins(ctx, layout, state);
  drawAimPreview(ctx, layout, state);
  drawBallAndParticles(ctx, layout, state);
  drawFloaters(ctx, state);
  drawBanner(ctx, layout, state);
  drawHud(ctx, layout, state);
  drawControls(ctx, layout, state);

  if (state.flash > 0) {
    const alpha = clamp(state.flash, 0, 1) * 0.16;
    const glow = ctx.createRadialGradient(
      layout.cx,
      layout.h * 0.42,
      10,
      layout.cx,
      layout.h * 0.42,
      Math.max(layout.w, layout.h) * 0.7,
    );
    glow.addColorStop(0, `rgba(251, 191, 36, ${alpha})`);
    glow.addColorStop(1, 'rgba(251, 191, 36, 0)');
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, layout.w, layout.h);
  }

  if (state.phase === 'idle') drawStartOverlay(ctx, layout, state);
  else if (state.phase === 'finished') drawFinishedOverlay(ctx, layout, state);
}

function drawBackground(
  ctx: CanvasRenderingContext2D,
  layout: BowlingLayout,
  state: VisualState,
): void {
  const { w, h } = layout;
  const bg = ctx.createLinearGradient(0, 0, 0, h);
  bg.addColorStop(0, C.bg0);
  bg.addColorStop(0.55, C.bg1);
  bg.addColorStop(1, C.bg2);
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);

  // Ceiling spotlights behind the pin deck.
  const light = ctx.createRadialGradient(
    layout.cx,
    layout.laneTop + h * 0.04,
    4,
    layout.cx,
    layout.laneTop + h * 0.04,
    Math.max(w, h) * 0.5,
  );
  light.addColorStop(0, 'rgba(94, 234, 212, 0.12)');
  light.addColorStop(0.5, 'rgba(94, 234, 212, 0.035)');
  light.addColorStop(1, 'rgba(94, 234, 212, 0)');
  ctx.fillStyle = light;
  ctx.fillRect(0, 0, w, h);

  // Soft coral rim on the side walls.
  const side = ctx.createLinearGradient(0, 0, w, 0);
  side.addColorStop(0, 'rgba(251, 113, 133, 0.1)');
  side.addColorStop(0.16, 'rgba(251, 113, 133, 0)');
  side.addColorStop(0.84, 'rgba(251, 113, 133, 0)');
  side.addColorStop(1, 'rgba(251, 113, 133, 0.1)');
  ctx.fillStyle = side;
  ctx.fillRect(0, 0, w, h);

  // Faint stars / dust in the air.
  if (!state.reducedMotion) {
    ctx.fillStyle = 'rgba(231, 238, 252, 0.18)';
    for (let i = 0; i < 26; i += 1) {
      const seed = i * 97.13;
      const x = (Math.sin(seed) * 0.5 + 0.5) * w;
      const y = (Math.cos(seed * 1.7) * 0.5 + 0.5) * h * 0.55;
      const twinkle = 0.4 + 0.6 * Math.abs(Math.sin(state.timeMs / 1300 + i));
      ctx.globalAlpha = 0.06 + twinkle * 0.1;
      ctx.beginPath();
      ctx.arc(x, y, i % 5 === 0 ? 1.8 : 1, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  // Lane-side neon strips.
  const stripY = layout.laneTop + (layout.laneBottom - layout.laneTop) * 0.5;
  ctx.strokeStyle = 'rgba(94, 234, 212, 0.16)';
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  ctx.moveTo(layout.cx - layout.nearHalf - 10, layout.laneBottom);
  ctx.lineTo(layout.cx - layout.farHalf - 34, layout.laneTop);
  ctx.moveTo(layout.cx + layout.nearHalf + 10, layout.laneBottom);
  ctx.lineTo(layout.cx + layout.farHalf + 34, layout.laneTop);
  ctx.stroke();

  if (layout.w >= 640) {
    ctx.save();
    ctx.textAlign = 'left';
    ctx.font = `800 ${clamp(layout.w * 0.011, 10, 15)}px ${FONT_FAMILY}`;
    ctx.fillStyle = 'rgba(148, 166, 198, 0.3)';
    ctx.fillText('LANE 07', 22, stripY - 24);
    ctx.font = `700 ${clamp(layout.w * 0.008, 8, 11)}px ${FONT_FAMILY}`;
    ctx.fillStyle = 'rgba(148, 166, 198, 0.22)';
    ctx.fillText('TEN-PIN BOWLING', 22, stripY - 8);
    ctx.restore();
  }
}

function drawLane(ctx: CanvasRenderingContext2D, layout: BowlingLayout, state: VisualState): void {
  const { cx, laneTop, laneBottom, nearHalf, farHalf } = layout;

  // Gutters.
  for (const side of [-1, 1]) {
    ctx.beginPath();
    ctx.moveTo(cx + side * (nearHalf + 14), laneBottom);
    ctx.lineTo(cx + side * nearHalf, laneBottom);
    ctx.lineTo(cx + side * farHalf, laneTop);
    ctx.lineTo(cx + side * (farHalf + 34), laneTop);
    ctx.closePath();
    const gutter = ctx.createLinearGradient(0, laneBottom, 0, laneTop);
    gutter.addColorStop(0, 'rgba(8, 12, 22, 0.9)');
    gutter.addColorStop(1, 'rgba(18, 28, 46, 0.75)');
    ctx.fillStyle = gutter;
    ctx.fill();
    ctx.strokeStyle = 'rgba(94, 234, 212, 0.1)';
    ctx.lineWidth = 1;
    ctx.stroke();
  }

  // Lane boards.
  ctx.beginPath();
  ctx.moveTo(cx - nearHalf, laneBottom);
  ctx.lineTo(cx - farHalf, laneTop);
  ctx.lineTo(cx + farHalf, laneTop);
  ctx.lineTo(cx + nearHalf, laneBottom);
  ctx.closePath();
  const wood = ctx.createLinearGradient(0, laneTop, 0, laneBottom);
  wood.addColorStop(0, '#4a2f1b');
  wood.addColorStop(0.18, C.laneMid);
  wood.addColorStop(0.55, C.laneLight);
  wood.addColorStop(1, '#7d4f2a');
  ctx.fillStyle = wood;
  ctx.fill();

  ctx.save();
  ctx.clip();

  // Plank seams converging toward the horizon.
  const vanishingY = laneTop - (laneBottom - laneTop) * 0.85;
  ctx.strokeStyle = C.grain;
  ctx.lineWidth = 1;
  for (let board = -9; board <= 9; board += 1) {
    const bottomX = cx + (board / 9) * nearHalf;
    const topX = cx + (board / 9) * farHalf;
    const vx = cx + (board / 9) * nearHalf * 1.5;
    ctx.beginPath();
    ctx.moveTo(bottomX, laneBottom);
    ctx.lineTo(topX, laneTop);
    ctx.lineTo(vx, vanishingY);
    ctx.stroke();
  }

  // Horizontal grain bands.
  for (let band = 1; band < 12; band += 1) {
    const t = band / 12;
    const y = lerp(laneBottom, laneTop, t * t * 0.92 + 0.04);
    const half = lerp(nearHalf, farHalf, t);
    ctx.globalAlpha = 0.35 + (band % 3) * 0.1;
    ctx.beginPath();
    ctx.moveTo(cx - half, y);
    ctx.lineTo(cx + half, y);
    ctx.stroke();
  }
  ctx.globalAlpha = 1;

  // Targeting arrows (mid-lane) and approach dots (near the foul line).
  const arrowColor = 'rgba(255, 227, 186, 0.4)';
  for (let index = 0; index < 7; index += 1) {
    const xUnits = -1.44 + index * 0.48;
    const t = 0.5;
    const half = lerp(nearHalf, farHalf, t);
    const x = cx + (xUnits / 1.78) * half;
    const y = lerp(laneBottom, laneTop, 0.37);
    const size = Math.max(3, layout.pinScale * 0.14);
    ctx.fillStyle = arrowColor;
    ctx.beginPath();
    ctx.moveTo(x, y - size);
    ctx.lineTo(x - size * 0.75, y + size * 0.6);
    ctx.lineTo(x + size * 0.75, y + size * 0.6);
    ctx.closePath();
    ctx.fill();
  }

  for (let index = 0; index < 7; index += 1) {
    const xUnits = -1.44 + index * 0.48;
    const half = nearHalf * 0.98;
    const x = cx + (xUnits / 1.78) * half;
    const y = laneBottom - (laneBottom - laneTop) * 0.06;
    ctx.fillStyle = 'rgba(255, 227, 186, 0.3)';
    ctx.beginPath();
    ctx.arc(x, y, Math.max(1.5, layout.pinScale * 0.045), 0, Math.PI * 2);
    ctx.fill();
  }

  // Glossy reflection of the pin deck.
  const glowPulse = state.reducedMotion ? 0.4 : 0.4 + 0.25 * Math.sin(state.timeMs / 900);
  const deckGlow = ctx.createRadialGradient(
    cx,
    layout.deckY - layout.pinHeight * 0.3,
    2,
    cx,
    layout.deckY - layout.pinHeight * 0.3,
    farHalf * 1.8,
  );
  deckGlow.addColorStop(0, `rgba(255, 232, 196, ${0.1 + glowPulse * 0.08})`);
  deckGlow.addColorStop(0.55, 'rgba(94, 234, 212, 0.05)');
  deckGlow.addColorStop(1, 'rgba(94, 234, 212, 0)');
  ctx.fillStyle = deckGlow;
  ctx.fillRect(cx - farHalf * 2, layout.laneTop, farHalf * 4, layout.deckY - layout.laneTop + 40);

  ctx.restore();

  // Lane edge highlights.
  ctx.strokeStyle = 'rgba(255, 223, 178, 0.28)';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(cx - nearHalf, laneBottom);
  ctx.lineTo(cx - farHalf, laneTop);
  ctx.moveTo(cx + nearHalf, laneBottom);
  ctx.lineTo(cx + farHalf, laneTop);
  ctx.stroke();

  // Foul line.
  ctx.strokeStyle = 'rgba(251, 191, 36, 0.2)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(cx - nearHalf * 0.98, laneBottom - 3);
  ctx.lineTo(cx + nearHalf * 0.98, laneBottom - 3);
  ctx.stroke();

  // Back wall neon.
  const wallY = layout.laneTop - 4;
  ctx.strokeStyle = 'rgba(94, 234, 212, 0.3)';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(cx - farHalf - 18, wallY);
  ctx.lineTo(cx + farHalf + 18, wallY);
  ctx.stroke();
}

function drawPins(ctx: CanvasRenderingContext2D, layout: BowlingLayout, state: VisualState): void {
  const fallById = new Map<number, PinVisual>();
  for (const pin of state.pins) fallById.set(pin.id, pin);

  for (const id of PIN_DRAW_ORDER) {
    const visual = fallById.get(id);
    if (!visual) continue;
    const pin = pinById(id);
    if (!pin) continue;
    const geometry = pinGeometry(layout, pin);
    const fall = clamp(visual.fall, 0, 1);
    const eased = easeOutCubic(fall);
    const height = geometry.unit * 1.2;
    const width = geometry.unit * 0.46;

    ctx.save();
    ctx.translate(geometry.x, geometry.y);
    if (fall > 0) {
      ctx.translate(visual.direction * width * 0.35 * eased, -width * 0.1 * eased);
      ctx.rotate(visual.direction * eased * 1.35);
    }

    // Shadow.
    ctx.fillStyle = 'rgba(0, 0, 0, 0.38)';
    ctx.beginPath();
    ctx.ellipse(0, 1.5, width * 0.78, Math.max(1.5, width * 0.18), 0, 0, Math.PI * 2);
    ctx.fill();

    // Body.
    const body = ctx.createLinearGradient(-width * 0.5, -height, width * 0.5, 0);
    body.addColorStop(0, state.reducedMotion ? C.ivory : '#fffaf0');
    body.addColorStop(0.48, C.ivory);
    body.addColorStop(1, C.ivoryShade);
    ctx.fillStyle = body;
    ctx.beginPath();
    ctx.moveTo(-width * 0.32, 0);
    ctx.bezierCurveTo(
      -width * 0.62,
      -height * 0.2,
      -width * 0.2,
      -height * 0.52,
      -width * 0.5,
      -height * 0.72,
    );
    ctx.bezierCurveTo(-width * 0.62, -height * 0.86, -width * 0.34, -height * 0.98, 0, -height);
    ctx.bezierCurveTo(
      width * 0.34,
      -height * 0.98,
      width * 0.62,
      -height * 0.86,
      width * 0.5,
      -height * 0.72,
    );
    ctx.bezierCurveTo(width * 0.2, -height * 0.52, width * 0.62, -height * 0.2, width * 0.32, 0);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = 'rgba(87, 63, 38, 0.35)';
    ctx.lineWidth = Math.max(0.6, geometry.unit * 0.018);
    ctx.stroke();

    // Neck stripes.
    ctx.fillStyle = C.pinStripe;
    ctx.fillRect(-width * 0.4, -height * 0.79, width * 0.8, Math.max(1.2, height * 0.032));
    ctx.fillRect(-width * 0.43, -height * 0.72, width * 0.86, Math.max(1.2, height * 0.032));

    // Highlight.
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.55)';
    ctx.lineWidth = Math.max(0.7, geometry.unit * 0.02);
    ctx.beginPath();
    ctx.moveTo(-width * 0.22, -height * 0.2);
    ctx.quadraticCurveTo(-width * 0.32, -height * 0.55, -width * 0.2, -height * 0.84);
    ctx.stroke();

    ctx.restore();
  }
}

function drawAimPreview(
  ctx: CanvasRenderingContext2D,
  layout: BowlingLayout,
  state: VisualState,
): void {
  if (state.phase !== 'aim' && state.phase !== 'power' && state.phase !== 'spin') return;
  const spin = state.phase === 'spin' ? state.spin : 0;
  const params: ThrowParams = {
    aim: state.aim,
    power: state.phase === 'aim' ? 1 : state.lockedPower,
    spin,
  };
  const accent = state.phase === 'aim' ? C.mint : state.phase === 'power' ? C.gold : C.coral;

  ctx.save();
  ctx.setLineDash([7, 8]);
  ctx.lineWidth = 1.6;
  ctx.strokeStyle = accent;
  ctx.globalAlpha = 0.66;
  ctx.beginPath();
  const steps = 20;
  for (let i = 0; i <= steps; i += 1) {
    const point = ballPoint(layout, params, i / steps);
    if (i === 0) ctx.moveTo(point.x, point.y);
    else ctx.lineTo(point.x, point.y);
  }
  ctx.stroke();
  ctx.setLineDash([]);

  const target = ballPoint(layout, params, 1);
  const pulse = state.reducedMotion ? 0.5 : 0.5 + 0.5 * Math.sin(state.timeMs / 260);
  ctx.globalAlpha = 0.9;
  ctx.strokeStyle = accent;
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.arc(target.x, target.y - layout.pinHeight * 0.3, 8 + pulse * 3, 0, Math.PI * 2);
  ctx.stroke();
  ctx.globalAlpha = 0.35;
  ctx.beginPath();
  ctx.arc(target.x, target.y - layout.pinHeight * 0.3, 15 + pulse * 4, 0, Math.PI * 2);
  ctx.stroke();

  // Aim marker at the foul line.
  const release = ballPoint(layout, params, 0);
  ctx.globalAlpha = 0.9;
  ctx.fillStyle = accent;
  ctx.beginPath();
  ctx.moveTo(release.x, release.y - 8);
  ctx.lineTo(release.x - 6, release.y + 4);
  ctx.lineTo(release.x + 6, release.y + 4);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

function drawBallAndParticles(
  ctx: CanvasRenderingContext2D,
  layout: BowlingLayout,
  state: VisualState,
): void {
  const ball = state.ball;
  if (ball && ball.opacity > 0.01) {
    const point = ballPoint(layout, ball.throw, ball.progress);
    ctx.save();
    ctx.globalAlpha = ball.opacity;

    if (!state.reducedMotion) {
      for (let index = 5; index >= 1; index -= 1) {
        const tail = ballPoint(layout, ball.throw, ball.progress - index * 0.025);
        ctx.globalAlpha = ball.opacity * 0.06 * (6 - index);
        ctx.fillStyle = C.mint;
        ctx.beginPath();
        ctx.arc(tail.x, tail.y, Math.max(1.5, tail.r * 0.7), 0, Math.PI * 2);
        ctx.fill();
      }
    }

    ctx.globalAlpha = ball.opacity;
    const gradient = ctx.createRadialGradient(
      point.x - point.r * 0.35,
      point.y - point.r * 0.4,
      point.r * 0.1,
      point.x,
      point.y,
      point.r,
    );
    gradient.addColorStop(0, '#8ff7e9');
    gradient.addColorStop(0.35, '#22b8b0');
    gradient.addColorStop(0.78, '#155e75');
    gradient.addColorStop(1, '#0b2d3a');
    ctx.fillStyle = gradient;
    ctx.beginPath();
    ctx.arc(point.x, point.y, point.r, 0, Math.PI * 2);
    ctx.fill();

    // Swirl.
    ctx.strokeStyle = 'rgba(251, 113, 133, 0.55)';
    ctx.lineWidth = Math.max(1, point.r * 0.12);
    ctx.beginPath();
    ctx.arc(point.x, point.y, point.r * 0.6, -0.6, 1.4);
    ctx.stroke();

    // Finger holes.
    ctx.fillStyle = 'rgba(4, 10, 18, 0.85)';
    for (const hole of [
      [-0.28, -0.25],
      [0.02, -0.38],
      [0.28, -0.12],
    ]) {
      ctx.beginPath();
      ctx.arc(
        point.x + hole[0]! * point.r,
        point.y + hole[1]! * point.r,
        Math.max(1, point.r * 0.12),
        0,
        Math.PI * 2,
      );
      ctx.fill();
    }
    ctx.restore();
  }

  for (const particle of state.particles) {
    const alpha = clamp(particle.life / particle.maxLife, 0, 1);
    ctx.globalAlpha = alpha;
    ctx.fillStyle = particle.color;
    ctx.beginPath();
    ctx.arc(particle.x, particle.y, Math.max(0.8, particle.size), 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;
}

function drawFloaters(ctx: CanvasRenderingContext2D, state: VisualState): void {
  for (const floater of state.floaters) {
    const progress = 1 - clamp(floater.life / floater.maxLife, 0, 1);
    const alpha = clamp(floater.life / (floater.maxLife * 0.45), 0, 1);
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.fillStyle = floater.color;
    ctx.font = `${floater.big ? 900 : 800} ${floater.big ? 22 : 14}px ${FONT_FAMILY}`;
    ctx.shadowColor = floater.color;
    ctx.shadowBlur = floater.big ? 16 : 8;
    ctx.fillText(floater.text, floater.x, floater.y - progress * 26);
    ctx.restore();
  }
}

function drawBanner(
  ctx: CanvasRenderingContext2D,
  layout: BowlingLayout,
  state: VisualState,
): void {
  if (state.bannerMs <= 0 || state.bannerText.length === 0) return;
  const elapsed = state.bannerMaxMs - state.bannerMs;
  const fadeIn = clamp(elapsed / 140, 0, 1);
  const fadeOut = clamp(state.bannerMs / 260, 0, 1);
  const alpha = Math.min(fadeIn, fadeOut);
  const color =
    state.bannerTone === 'strike'
      ? C.gold
      : state.bannerTone === 'spare'
        ? C.mint
        : state.bannerTone === 'record'
          ? C.coral
          : C.ink;
  const info = state.bannerTone === 'info';
  const size = info ? clamp(layout.w * 0.042, 17, 27) : clamp(layout.w * 0.075, 22, 44);
  const scale = 0.9 + 0.1 * fadeIn;
  const bannerY = layout.h * (info ? 0.56 : 0.5);

  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  if (info) {
    ctx.font = `800 ${size}px ${FONT_FAMILY}`;
    const textWidth = ctx.measureText(state.bannerText).width;
    const chipW = textWidth + 36;
    const chipH = size + 18;
    roundRect(ctx, layout.cx - chipW / 2, bannerY - chipH / 2, chipW, chipH, chipH / 2);
    ctx.fillStyle = 'rgba(5, 10, 22, 0.7)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(94, 234, 212, 0.32)';
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.fillStyle = color;
    ctx.fillText(state.bannerText, layout.cx, bannerY + 0.5);
  } else {
    ctx.translate(layout.cx, bannerY);
    ctx.scale(scale, scale);
    ctx.font = `900 ${size}px ${FONT_FAMILY}`;
    ctx.fillStyle = color;
    ctx.shadowColor = color;
    ctx.shadowBlur = state.reducedMotion ? 6 : 22;
    ctx.fillText(state.bannerText, 0, 0);
  }
  ctx.restore();

  if (!info) {
    ctx.save();
    ctx.globalAlpha = alpha * 0.8;
    ctx.textAlign = 'center';
    ctx.font = `700 ${clamp(layout.w * 0.022, 10, 13)}px ${FONT_FAMILY}`;
    ctx.fillStyle = C.muted;
    if (state.bannerTone === 'strike') {
      ctx.fillText('STRIKE · 全中！', layout.cx, bannerY + size * 0.85);
    } else if (state.bannerTone === 'spare') {
      ctx.fillText('SPARE · 补中！', layout.cx, bannerY + size * 0.85);
    }
    ctx.restore();
  }
}

function drawHud(ctx: CanvasRenderingContext2D, layout: BowlingLayout, state: VisualState): void {
  const margin = 8;
  const hudH = Math.max(38, layout.topPad - 12);
  const y = Math.max(5, (layout.topPad - hudH) / 2);
  const small = layout.w < 480;
  const leftW = small ? 90 : 108;
  const rightW = small ? 104 : 132;

  const left: Rect = { x: margin, y, w: leftW, h: hudH };
  panel(ctx, left, { fill: C.panelSoft, border: C.borderSoft, radius: 11 });
  ctx.textAlign = 'left';
  ctx.font = `700 ${clamp(hudH * 0.16, 7, 9)}px ${FONT_FAMILY}`;
  ctx.fillStyle = C.muted;
  ctx.fillText('总分', left.x + 10, left.y + hudH * 0.28);
  ctx.font = `900 ${clamp(hudH * 0.4, 17, 26)}px ${FONT_FAMILY}`;
  ctx.fillStyle = C.ink;
  ctx.fillText(String(state.engine.totalScore), left.x + 10, left.y + hudH * 0.58);
  ctx.font = `600 ${clamp(hudH * 0.15, 7, 9)}px ${FONT_FAMILY}`;
  ctx.fillStyle = C.dim;
  ctx.fillText(`最佳 ${state.best}`, left.x + 10, left.y + hudH * 0.84);

  const right: Rect = { x: layout.w - margin - rightW, y, w: rightW, h: hudH };
  panel(ctx, right, { fill: C.panelSoft, border: C.borderSoft, radius: 11 });
  ctx.textAlign = 'right';
  ctx.font = `700 ${clamp(hudH * 0.16, 7, 9)}px ${FONT_FAMILY}`;
  ctx.fillStyle = C.muted;
  ctx.fillText('上一球', right.x + right.w - 10, right.y + hudH * 0.28);
  const shotColor =
    state.lastShotTone === 'strike'
      ? C.gold
      : state.lastShotTone === 'spare'
        ? C.mint
        : state.lastShotTone === 'open'
          ? C.coral
          : C.dim;
  ctx.font = `800 ${clamp(hudH * 0.24, 10, 15)}px ${FONT_FAMILY}`;
  ctx.fillStyle = shotColor;
  ctx.fillText(state.lastShotLabel || '—', right.x + right.w - 10, right.y + hudH * 0.6);

  const centerX = left.x + left.w + 8;
  const centerW = right.x - 8 - centerX;
  if (centerW >= 320 && hudH >= 38) {
    drawMiniScorecard(ctx, { x: centerX, y, w: Math.min(centerW, 460), h: hudH }, state);
  } else if (centerW > 60) {
    const center: Rect = { x: centerX, y, w: centerW, h: hudH };
    panel(ctx, center, { fill: C.panelSoft, border: C.borderSoft, radius: 11 });
    ctx.textAlign = 'center';
    ctx.font = `800 ${clamp(hudH * 0.22, 9, 13)}px ${FONT_FAMILY}`;
    ctx.fillStyle = C.ink;
    const frame = state.engine.frame;
    const ball = Math.min(state.engine.ball + 1, 3);
    ctx.fillText(`第 ${frame} 局`, center.x + center.w / 2, center.y + hudH * 0.38);
    ctx.font = `600 ${clamp(hudH * 0.16, 7, 9)}px ${FONT_FAMILY}`;
    ctx.fillStyle = C.muted;
    ctx.fillText(`第 ${ball} 球`, center.x + center.w / 2, center.y + hudH * 0.7);
  }
}

function drawMiniScorecard(ctx: CanvasRenderingContext2D, rect: Rect, state: VisualState): void {
  panel(ctx, rect, { fill: C.panelSoft, border: C.borderSoft, radius: 10 });
  const frames = state.engine.framesData;
  const scores = state.engine.frameScores;
  const current = state.engine.frame;
  const pad = 6;
  const cellW = (rect.w - pad * 2) / 10;
  const top = rect.y + 4;
  const height = rect.h - 8;

  for (let index = 0; index < 10; index += 1) {
    const x = rect.x + pad + index * cellW;
    const active = index + 1 === current && state.phase !== 'idle' && state.phase !== 'finished';
    if (active) {
      roundRect(ctx, x + 1, top, cellW - 2, height, 5);
      ctx.fillStyle = 'rgba(94, 234, 212, 0.14)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(94, 234, 212, 0.45)';
      ctx.lineWidth = 1;
      ctx.stroke();
    } else if (index % 2 === 1) {
      roundRect(ctx, x + 1, top, cellW - 2, height, 5);
      ctx.fillStyle = 'rgba(255, 255, 255, 0.025)';
      ctx.fill();
    }

    ctx.textAlign = 'center';
    ctx.font = `600 ${clamp(cellW * 0.2, 6, 8)}px ${FONT_FAMILY}`;
    ctx.fillStyle = 'rgba(148, 166, 198, 0.55)';
    ctx.fillText(String(index + 1), x + cellW / 2, top + height * 0.17);

    const marks = frameSymbols(frames[index] ?? [], index);
    if (marks.length > 0) {
      const markSize = clamp((cellW - 4) / Math.max(1.4, marks.length), 6, 10);
      ctx.font = `800 ${markSize}px ${FONT_FAMILY}`;
      const totalWidth = markSize * 0.62 * marks.length;
      marks.forEach((mark, markIndex) => {
        ctx.fillStyle =
          mark === 'X' ? C.gold : mark === '/' ? C.mint : mark === '-' ? C.dim : C.ink;
        ctx.fillText(
          mark,
          x + cellW / 2 - totalWidth / 2 + markSize * 0.31 + markIndex * markSize * 0.62,
          top + height * 0.48,
        );
      });
    }

    const score = scores[index];
    ctx.font = `700 ${clamp(cellW * 0.24, 6, 9)}px ${FONT_FAMILY}`;
    ctx.fillStyle = active ? C.mint : C.ink;
    ctx.fillText(
      score === null || score === undefined ? '' : String(score),
      x + cellW / 2,
      top + height * 0.82,
    );
  }
}

function drawControls(
  ctx: CanvasRenderingContext2D,
  layout: BowlingLayout,
  state: VisualState,
): void {
  if (state.phase === 'idle' || state.phase === 'finished') return;
  const { controlX, controlY, controlW } = layout;
  const stepLabels = ['瞄准', '力度', '旋转'];
  const stepIndex =
    state.phase === 'aim' ? 0 : state.phase === 'power' ? 1 : state.phase === 'spin' ? 2 : 3;
  const gap = 6;
  const pillW = (controlW - gap * 2) / 3;
  const pillH = 22;

  for (let index = 0; index < 3; index += 1) {
    const x = controlX + index * (pillW + gap);
    const active = index === stepIndex;
    const done = index < stepIndex;
    roundRect(ctx, x, controlY, pillW, pillH, 11);
    ctx.fillStyle = active
      ? 'rgba(94, 234, 212, 0.18)'
      : done
        ? 'rgba(94, 234, 212, 0.08)'
        : 'rgba(12, 20, 38, 0.6)';
    ctx.fill();
    ctx.strokeStyle = active
      ? 'rgba(94, 234, 212, 0.7)'
      : done
        ? 'rgba(94, 234, 212, 0.28)'
        : 'rgba(148, 166, 198, 0.18)';
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.textAlign = 'center';
    ctx.font = `800 ${clamp(pillH * 0.45, 9, 11)}px ${FONT_FAMILY}`;
    ctx.fillStyle = active ? C.mint : done ? 'rgba(94, 234, 212, 0.65)' : C.muted;
    ctx.fillText(`${index + 1} ${stepLabels[index]}`, x + pillW / 2, controlY + pillH / 2 + 0.5);
  }

  const barY = controlY + pillH + 12;
  const barH = 12;

  if (state.phase === 'power') {
    drawPowerBar(ctx, controlX, barY, controlW, barH, state.power);
    drawHint(ctx, layout, barY + barH + 12, '移动指针 · 点击 / 空格锁定力度');
  } else if (state.phase === 'spin') {
    drawSpinBar(ctx, controlX, barY, controlW, barH, state.spin);
    drawHint(ctx, layout, barY + barH + 12, '左右弧线 · 点击 / 空格投球');
  } else if (state.phase === 'rolling' || state.phase === 'settling') {
    drawPowerBar(ctx, controlX, barY, controlW, barH, state.lockedPower);
    const spinMark = controlX + controlW / 2 + (state.lockedSpin * controlW) / 2;
    ctx.strokeStyle = 'rgba(251, 113, 133, 0.75)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(spinMark, barY - 2);
    ctx.lineTo(spinMark, barY + barH + 2);
    ctx.stroke();
    drawHint(ctx, layout, barY + barH + 12, '球在滚动…');
  } else {
    // Aim phase: a thin rail with the current direction marker.
    roundRect(ctx, controlX, barY + 3, controlW, 6, 3);
    ctx.fillStyle = 'rgba(148, 166, 198, 0.16)';
    ctx.fill();
    const markerX = controlX + controlW / 2 + (state.aim * controlW) / 2;
    ctx.fillStyle = C.mint;
    ctx.beginPath();
    ctx.arc(markerX, barY + 6, 5, 0, Math.PI * 2);
    ctx.fill();
    drawHint(ctx, layout, barY + barH + 9, '移动 / 拖动瞄准 · 点击 / 空格锁定方向');
  }
}

function drawPowerBar(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  value: number,
): void {
  roundRect(ctx, x, y, w, h, h / 2);
  ctx.fillStyle = 'rgba(6, 12, 24, 0.85)';
  ctx.fill();
  const gradient = ctx.createLinearGradient(x, 0, x + w, 0);
  gradient.addColorStop(0, C.mintDeep);
  gradient.addColorStop(0.5, C.gold);
  gradient.addColorStop(1, C.coral);
  roundRect(ctx, x + 2, y + 2, Math.max(h - 4, (w - 4) * clamp(value, 0, 1)), h - 4, (h - 4) / 2);
  ctx.fillStyle = gradient;
  ctx.fill();
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.28)';
  ctx.lineWidth = 1;
  roundRect(ctx, x, y, w, h, h / 2);
  ctx.stroke();

  const markerX = x + clamp(value, 0, 1) * w;
  ctx.fillStyle = '#fff8e7';
  ctx.beginPath();
  ctx.moveTo(markerX, y - 5);
  ctx.lineTo(markerX - 5, y - 12);
  ctx.lineTo(markerX + 5, y - 12);
  ctx.closePath();
  ctx.fill();
}

function drawSpinBar(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  value: number,
): void {
  roundRect(ctx, x, y, w, h, h / 2);
  ctx.fillStyle = 'rgba(6, 12, 24, 0.85)';
  ctx.fill();
  const center = x + w / 2;
  const clamped = clamp(value, -1, 1);
  const target = center + (clamped * w) / 2;
  const gradient = ctx.createLinearGradient(x + w * 0.1, 0, x + w * 0.9, 0);
  gradient.addColorStop(0, 'rgba(94, 234, 212, 0.75)');
  gradient.addColorStop(0.5, 'rgba(251, 191, 36, 0.75)');
  gradient.addColorStop(1, 'rgba(251, 113, 133, 0.75)');
  ctx.fillStyle = gradient;
  roundRect(ctx, Math.min(center, target), y + 2, Math.abs(target - center), h - 4, (h - 4) / 2);
  ctx.fill();
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.4)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(center, y - 2);
  ctx.lineTo(center, y + h + 2);
  ctx.stroke();
  ctx.fillStyle = '#fff8e7';
  ctx.beginPath();
  ctx.arc(target, y + h / 2, h * 0.45, 0, Math.PI * 2);
  ctx.fill();
  ctx.font = `700 ${h * 0.55}px ${FONT_FAMILY}`;
  ctx.fillStyle = 'rgba(148, 166, 198, 0.7)';
  ctx.textAlign = 'left';
  ctx.fillText('左', x + 4, y + h / 2);
  ctx.textAlign = 'right';
  ctx.fillText('右', x + w - 4, y + h / 2);
}

function drawHint(
  ctx: CanvasRenderingContext2D,
  layout: BowlingLayout,
  y: number,
  text: string,
): void {
  ctx.textAlign = 'center';
  ctx.font = `600 ${clamp(layout.w * 0.021, 9, 12)}px ${FONT_FAMILY}`;
  ctx.fillStyle = 'rgba(148, 166, 198, 0.82)';
  ctx.fillText(text, layout.cx, Math.min(y, layout.h - 8));
}

function drawStartOverlay(
  ctx: CanvasRenderingContext2D,
  layout: BowlingLayout,
  state: VisualState,
): void {
  ctx.fillStyle = 'rgba(3, 6, 14, 0.72)';
  ctx.fillRect(0, 0, layout.w, layout.h);
  const { panel: rect, compact } = layout;
  const glow = ctx.createLinearGradient(rect.x, rect.y, rect.x + rect.w, rect.y + rect.h);
  glow.addColorStop(0, 'rgba(12, 22, 44, 0.96)');
  glow.addColorStop(1, 'rgba(7, 12, 24, 0.96)');
  panel(ctx, rect, { fill: glow, border: 'rgba(94, 234, 212, 0.32)', radius: 18 });
  ctx.strokeStyle = 'rgba(251, 191, 36, 0.2)';
  ctx.lineWidth = 1;
  roundRect(ctx, rect.x + 6, rect.y + 6, rect.w - 12, rect.h - 12, 14);
  ctx.stroke();

  const centerX = rect.x + rect.w / 2;
  const top = rect.y + (compact ? 20 : 26);
  const titleSize = clamp(rect.w * 0.13, 30, 48);

  ctx.textAlign = 'center';
  ctx.font = `700 ${clamp(rect.w * 0.028, 8, 11)}px ${FONT_FAMILY}`;
  ctx.fillStyle = C.mint;
  ctx.fillText('TEN-PIN BOWLING', centerX, top);

  const titleY = top + (compact ? 28 : 34) + titleSize * 0.5;
  ctx.font = `900 ${titleSize}px ${FONT_FAMILY}`;
  ctx.fillStyle = C.ink;
  ctx.shadowColor = 'rgba(94, 234, 212, 0.35)';
  ctx.shadowBlur = 18;
  ctx.fillText('保龄球', centerX, titleY);
  ctx.shadowBlur = 0;

  const subtitleY = titleY + titleSize * 0.8 + 4;
  ctx.font = `600 ${clamp(rect.w * 0.033, 10, 13)}px ${FONT_FAMILY}`;
  ctx.fillStyle = C.muted;
  ctx.fillText('标准十局制 · 全中 / 补中加分', centerX, subtitleY);

  const bestY = subtitleY + (compact ? 22 : 26);
  ctx.font = `700 ${clamp(rect.w * 0.036, 11, 14)}px ${FONT_FAMILY}`;
  ctx.fillStyle = C.gold;
  ctx.fillText(`历史最佳 ${state.best} 分 · 已玩 ${state.stats.gamesPlayed} 局`, centerX, bestY);

  if (!compact) {
    ctx.font = `600 ${clamp(rect.w * 0.028, 9, 12)}px ${FONT_FAMILY}`;
    ctx.fillStyle = 'rgba(148, 166, 198, 0.85)';
    ctx.fillText(
      `生涯全中 ${state.stats.strikes} 次 · 补中 ${state.stats.spares} 次`,
      centerX,
      bestY + 24,
    );
  }

  ctx.font = `600 ${clamp(rect.w * 0.028, 9, 12)}px ${FONT_FAMILY}`;
  ctx.fillStyle = C.muted;
  ctx.fillText('① 瞄准球道方向 ② 锁定力度 ③ 选择弧线', centerX, rect.y + rect.h - 118);
  if (!compact) {
    ctx.fillStyle = 'rgba(148, 166, 198, 0.6)';
    ctx.fillText('移动 / 拖动 → 点击 / 空格，每局最多三球', centerX, rect.y + rect.h - 96);
  }

  drawOverlayButton(ctx, layout.againRect, '开始比赛', true);

  ctx.textAlign = 'center';
  ctx.font = `600 ${clamp(rect.w * 0.026, 8, 11)}px ${FONT_FAMILY}`;
  ctx.fillStyle = 'rgba(148, 166, 198, 0.7)';
  ctx.fillText('点击任意位置或按空格开始', centerX, rect.y + rect.h - 72);
}

function drawFinishedOverlay(
  ctx: CanvasRenderingContext2D,
  layout: BowlingLayout,
  state: VisualState,
): void {
  ctx.fillStyle = 'rgba(3, 6, 14, 0.78)';
  ctx.fillRect(0, 0, layout.w, layout.h);
  const { panel: rect, compact } = layout;
  const glow = ctx.createLinearGradient(rect.x, rect.y, rect.x + rect.w, rect.y + rect.h);
  glow.addColorStop(0, 'rgba(12, 22, 44, 0.96)');
  glow.addColorStop(1, 'rgba(7, 12, 24, 0.96)');
  panel(ctx, rect, { fill: glow, border: 'rgba(251, 191, 36, 0.32)', radius: 18 });

  const centerX = rect.x + rect.w / 2;
  const summary = state.engine.summary;
  let y = rect.y + (compact ? 18 : 24);

  ctx.textAlign = 'center';
  ctx.font = `700 ${clamp(rect.w * 0.028, 8, 11)}px ${FONT_FAMILY}`;
  ctx.fillStyle = C.muted;
  ctx.fillText('GAME OVER · 比赛结束', centerX, y);
  y += compact ? 24 : 30;

  ctx.font = `900 ${clamp(rect.w * 0.13, 30, 46)}px ${FONT_FAMILY}`;
  ctx.fillStyle = C.gold;
  ctx.shadowColor = 'rgba(251, 191, 36, 0.4)';
  ctx.shadowBlur = 20;
  ctx.fillText(String(summary.totalScore), centerX, y + 10);
  ctx.shadowBlur = 0;
  y += compact ? 32 : 40;

  if (state.newRecord) {
    const badgeW = 112;
    const badgeH = 24;
    roundRect(ctx, centerX - badgeW / 2, y - 10, badgeW, badgeH, 12);
    ctx.fillStyle = 'rgba(251, 113, 133, 0.18)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(251, 113, 133, 0.65)';
    ctx.stroke();
    ctx.font = `800 ${clamp(badgeW * 0.11, 9, 11)}px ${FONT_FAMILY}`;
    ctx.fillStyle = C.coral;
    ctx.fillText('NEW RECORD · 新纪录', centerX, y + 2);
    y += 30;
  } else {
    ctx.font = `600 ${clamp(rect.w * 0.03, 9, 12)}px ${FONT_FAMILY}`;
    ctx.fillStyle = C.muted;
    ctx.fillText(`历史最佳 ${state.best} 分`, centerX, y);
    y += 22;
  }

  ctx.font = `600 ${clamp(rect.w * 0.028, 9, 12)}px ${FONT_FAMILY}`;
  ctx.fillStyle = C.muted;
  ctx.fillText(
    `全中 ${summary.strikes} · 补中 ${summary.spares} · 已玩 ${state.stats.gamesPlayed} 局`,
    centerX,
    y,
  );
  y += compact ? 16 : 20;

  const card: Rect = {
    x: rect.x + 16,
    y,
    w: rect.w - 32,
    h: compact ? 58 : 70,
  };
  drawFullScorecard(ctx, card, state);
  drawOverlayButton(ctx, layout.againRect, '再来一局', true);
  ctx.textAlign = 'center';
  ctx.font = `600 ${clamp(rect.w * 0.026, 8, 11)}px ${FONT_FAMILY}`;
  ctx.fillStyle = 'rgba(148, 166, 198, 0.7)';
  ctx.fillText('点击按钮或按空格再来一局', centerX, rect.y + rect.h - 72);
}

function drawFullScorecard(ctx: CanvasRenderingContext2D, rect: Rect, state: VisualState): void {
  const frames = state.engine.framesData;
  const scores = state.engine.frameScores;
  const cellW = rect.w / 10;
  for (let index = 0; index < 10; index += 1) {
    const x = rect.x + index * cellW;
    roundRect(ctx, x + 1, rect.y, cellW - 2, rect.h, 4);
    ctx.fillStyle = index % 2 === 0 ? 'rgba(255, 255, 255, 0.035)' : 'rgba(255, 255, 255, 0.015)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(148, 166, 198, 0.12)';
    ctx.lineWidth = 0.8;
    ctx.stroke();

    ctx.textAlign = 'center';
    ctx.font = `600 ${clamp(cellW * 0.18, 6, 8)}px ${FONT_FAMILY}`;
    ctx.fillStyle = 'rgba(148, 166, 198, 0.55)';
    ctx.fillText(String(index + 1), x + cellW / 2, rect.y + rect.h * 0.14);

    const marks = frameSymbols(frames[index] ?? [], index);
    const markSize = clamp((cellW - 3) / Math.max(1.5, marks.length), 6, 11);
    ctx.font = `800 ${markSize}px ${FONT_FAMILY}`;
    const totalWidth = markSize * 0.64 * marks.length;
    marks.forEach((mark, markIndex) => {
      ctx.fillStyle = mark === 'X' ? C.gold : mark === '/' ? C.mint : mark === '-' ? C.dim : C.ink;
      ctx.fillText(
        mark,
        x + cellW / 2 - totalWidth / 2 + markSize * 0.32 + markIndex * markSize * 0.64,
        rect.y + rect.h * 0.42,
      );
    });

    const score = scores[index];
    ctx.font = `800 ${clamp(cellW * 0.22, 7, 10)}px ${FONT_FAMILY}`;
    ctx.fillStyle = C.ink;
    ctx.fillText(
      score === null || score === undefined ? '' : String(score),
      x + cellW / 2,
      rect.y + rect.h * 0.78,
    );
  }
}

function drawOverlayButton(
  ctx: CanvasRenderingContext2D,
  rect: Rect,
  label: string,
  primary: boolean,
): void {
  const gradient = ctx.createLinearGradient(rect.x, rect.y, rect.x + rect.w, rect.y + rect.h);
  if (primary) {
    gradient.addColorStop(0, 'rgba(94, 234, 212, 0.95)');
    gradient.addColorStop(1, 'rgba(251, 191, 36, 0.95)');
  } else {
    gradient.addColorStop(0, 'rgba(148, 166, 198, 0.3)');
    gradient.addColorStop(1, 'rgba(148, 166, 198, 0.2)');
  }
  ctx.save();
  ctx.shadowColor = primary ? 'rgba(94, 234, 212, 0.45)' : 'transparent';
  ctx.shadowBlur = primary ? 16 : 0;
  roundRect(ctx, rect.x, rect.y, rect.w, rect.h, 13);
  ctx.fillStyle = gradient;
  ctx.fill();
  ctx.restore();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `900 ${clamp(rect.h * 0.42, 13, 17)}px ${FONT_FAMILY}`;
  ctx.fillStyle = '#06121a';
  ctx.fillText(label, rect.x + rect.w / 2, rect.y + rect.h / 2 + 0.5);
}

const PIN_BY_ID: ReadonlyMap<number, PinLayout> = new Map(
  PINS.map((pin) => [pin.id, pin] as const),
);

function pinById(id: number): PinLayout | undefined {
  return PIN_BY_ID.get(id);
}
