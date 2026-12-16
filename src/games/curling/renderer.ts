/**
 * Canvas renderer for Curling (冰壶挑战).
 *
 * Original arctic-arena presentation: a glowing pale-ice sheet in a deep navy hall,
 * concentric blue / ivory / coral target rings, speckled granite stones with amber
 * handles, and a teal brush effect while sweeping. All artwork is Canvas 2D plus Chinese
 * system fonts — no images, no external assets.
 *
 * The sheet is drawn in logical coordinates through `logicalToScreen`; on wide screens the
 * whole sheet rotates so the throw runs left to right instead of bottom to top. HUD,
 * controls and overlays live in screen space.
 */

import {
  AIM_LIMIT,
  HACK,
  HOUSE,
  RING_BUTTON,
  RING_EIGHT,
  RING_FOUR,
  RING_TWELVE,
  SHEET_LENGTH,
  SHEET_WIDTH,
  STONE_LIMIT,
  STONE_RADIUS,
  distanceToHouse,
  ringForDistance,
  type CurlingStatus,
  type Point,
  type Stone,
} from './engine';

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface CurlingLayout {
  w: number;
  h: number;
  dpr: number;
  compact: boolean;
  horizontal: boolean;
  hudH: number;
  controlsH: number;
  rail: number;
  scale: number;
  originX: number;
  originY: number;
  /** Ice surface rectangle in screen space. */
  sheet: Rect;
  card: Rect;
  startRect: Rect;
  againRect: Rect;
  spinLeftRect: Rect;
  spinRightRect: Rect;
  sweepRect: Rect;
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

export type BannerTone = 'info' | 'score' | 'out' | 'record';

export interface CurlingVisualState {
  status: CurlingStatus;
  stones: readonly Stone[];
  aim: number;
  spin: number;
  charging: boolean;
  power: number;
  /** 0…1 remaining brush time. */
  sweepFuel: number;
  sweeping: boolean;
  stonesThrown: number;
  total: number;
  best: number;
  newRecord: boolean;
  preview: readonly Point[] | null;
  previewLanding: Point | null;
  previewOut: boolean;
  timeMs: number;
  particles: readonly Particle[];
  floaters: readonly Floater[];
  trail: readonly Point[];
  bannerText: string;
  bannerLife: number;
  bannerMaxLife: number;
  bannerTone: BannerTone;
  reducedMotion: boolean;
}

const FONT_FAMILY =
  'system-ui, "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif';

const C = {
  bg0: '#030812',
  bg1: '#071524',
  bg2: '#0a1f33',
  rail: '#0b1c2c',
  railEdge: '#1d3a54',
  railGlow: 'rgba(94, 234, 212, 0.16)',
  iceTop: '#eaf7ff',
  iceMid: '#cbe7f7',
  iceBottom: '#a8cee6',
  iceEdge: 'rgba(255, 255, 255, 0.7)',
  iceShade: 'rgba(26, 74, 110, 0.18)',
  line: 'rgba(30, 82, 120, 0.32)',
  hog: '#e05a5a',
  ringBlue: '#2f6fd0',
  ringWhite: '#f7fbff',
  ringRed: '#d94a4a',
  ink: '#eaf4ff',
  muted: '#8ea8c2',
  dim: 'rgba(142, 168, 194, 0.55)',
  panel: 'rgba(5, 14, 25, 0.86)',
  panelSoft: 'rgba(8, 20, 34, 0.7)',
  mint: '#5eead4',
  mintDeep: '#14b8a6',
  gold: '#fbbf24',
  amber: '#f2b84b',
  coral: '#fb7185',
  violet: '#a78bfa',
  stoneLight: '#94a2b1',
  stoneMid: '#6d7a89',
  stoneDark: '#3b4653',
  stoneEdge: '#222b35',
  handle: '#f2b84b',
  handleDark: '#a8711a',
} as const;

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function hashFraction(seed: number): number {
  const value = Math.sin(seed * 127.1 + 311.7) * 43758.5453;
  return value - Math.floor(value);
}

export function isPointInRect(rect: Rect, x: number, y: number): boolean {
  return x >= rect.x && x <= rect.x + rect.w && y >= rect.y && y <= rect.y + rect.h;
}

export function computeLayout(width: number, height: number, dpr: number): CurlingLayout {
  const w = Math.max(1, width);
  const h = Math.max(1, height);
  const compact = w < 430 || h < 470;
  const horizontal = w > h * 1.2;
  const hudH = compact ? 44 : 58;
  const controlsH = compact ? 74 : 88;
  const padding = compact ? 6 : 10;
  const rail = compact ? 5 : 8;

  const areaTop = hudH + padding;
  const areaBottom = h - controlsH - padding;
  const availW = Math.max(60, w - padding * 2 - rail * 2);
  const availH = Math.max(60, areaBottom - areaTop - rail * 2);
  const logicalW = horizontal ? SHEET_LENGTH : SHEET_WIDTH;
  const logicalH = horizontal ? SHEET_WIDTH : SHEET_LENGTH;
  const scale = Math.max(0.02, Math.min(availW / logicalW, availH / logicalH));
  const sheetW = (horizontal ? SHEET_LENGTH : SHEET_WIDTH) * scale;
  const sheetH = (horizontal ? SHEET_WIDTH : SHEET_LENGTH) * scale;
  const sheetX = padding + rail + (availW - sheetW) / 2;
  const sheetY = areaTop + rail + (availH - sheetH) / 2;

  const cardW = Math.min(360, w - 24);
  const availableCardH = Math.max(170, areaBottom - areaTop - 12);
  const cardH = Math.min(compact ? 246 : 272, availableCardH);
  const cardX = (w - cardW) / 2;
  const cardY = areaTop + (areaBottom - areaTop - cardH) / 2;
  const buttonRect: Rect = {
    x: cardX + 22,
    y: cardY + cardH - 58,
    w: cardW - 44,
    h: 42,
  };

  const panelY = h - controlsH;
  const contentW = Math.min(w - 20, 560);
  const contentX = (w - contentW) / 2;
  const spinGap = 8;
  const spinW = (contentW - spinGap) / 2;
  const spinH = compact ? 24 : 28;
  const spinY = panelY + (compact ? 8 : 10);

  return {
    w,
    h,
    dpr,
    compact,
    horizontal,
    hudH,
    controlsH,
    rail,
    scale,
    originX: sheetX,
    originY: sheetY,
    sheet: { x: sheetX, y: sheetY, w: sheetW, h: sheetH },
    card: { x: cardX, y: cardY, w: cardW, h: cardH },
    startRect: buttonRect,
    againRect: { ...buttonRect },
    spinLeftRect: { x: contentX, y: spinY, w: spinW, h: spinH },
    spinRightRect: { x: contentX + spinW + spinGap, y: spinY, w: spinW, h: spinH },
    sweepRect: {
      x: contentX,
      y: panelY + (compact ? 32 : 38),
      w: contentW,
      h: compact ? 32 : 38,
    },
  };
}

export function logicalToScreen(
  layout: CurlingLayout,
  x: number,
  y: number,
): { x: number; y: number } {
  if (layout.horizontal) {
    return {
      x: layout.originX + (SHEET_LENGTH - y) * layout.scale,
      y: layout.originY + x * layout.scale,
    };
  }
  return {
    x: layout.originX + x * layout.scale,
    y: layout.originY + y * layout.scale,
  };
}

export function screenToLogical(
  layout: CurlingLayout,
  x: number,
  y: number,
): { x: number; y: number } {
  if (layout.scale <= 0) return { x: SHEET_WIDTH / 2, y: SHEET_LENGTH / 2 };
  if (layout.horizontal) {
    return {
      x: (y - layout.originY) / layout.scale,
      y: SHEET_LENGTH - (x - layout.originX) / layout.scale,
    };
  }
  return {
    x: (x - layout.originX) / layout.scale,
    y: (y - layout.originY) / layout.scale,
  };
}

function roundedRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  radius: number,
): void {
  const r = Math.min(radius, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

function lineBetween(
  ctx: CanvasRenderingContext2D,
  layout: CurlingLayout,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
): void {
  const a = logicalToScreen(layout, x1, y1);
  const b = logicalToScreen(layout, x2, y2);
  ctx.moveTo(a.x, a.y);
  ctx.lineTo(b.x, b.y);
}

function stoneRadiusOnScreen(layout: CurlingLayout): number {
  return Math.max(6, STONE_RADIUS * layout.scale);
}

// ---------------------------------------------------------------------------------------
// Background, sheet and house
// ---------------------------------------------------------------------------------------

function drawArena(ctx: CanvasRenderingContext2D, layout: CurlingLayout): void {
  const { w, h } = layout;
  const bg = ctx.createLinearGradient(0, 0, 0, h);
  bg.addColorStop(0, C.bg0);
  bg.addColorStop(0.55, C.bg1);
  bg.addColorStop(1, C.bg2);
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);

  const glow = ctx.createRadialGradient(w * 0.5, layout.hudH, 10, w * 0.5, layout.hudH, h * 0.8);
  glow.addColorStop(0, 'rgba(94, 234, 212, 0.1)');
  glow.addColorStop(0.5, 'rgba(94, 234, 212, 0.03)');
  glow.addColorStop(1, 'rgba(94, 234, 212, 0)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, w, h);

  const warm = ctx.createRadialGradient(w * 0.92, h * 0.9, 4, w * 0.92, h * 0.9, w * 0.6);
  warm.addColorStop(0, 'rgba(251, 191, 36, 0.06)');
  warm.addColorStop(1, 'rgba(251, 191, 36, 0)');
  ctx.fillStyle = warm;
  ctx.fillRect(0, 0, w, h);

  // Faint arena floor lines.
  ctx.strokeStyle = 'rgba(94, 234, 212, 0.05)';
  ctx.lineWidth = 1;
  for (let index = 0; index < 5; index += 1) {
    const y = layout.hudH + ((h - layout.hudH) * index) / 5;
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(w, y);
    ctx.stroke();
  }
}

function drawIce(ctx: CanvasRenderingContext2D, layout: CurlingLayout): void {
  const { sheet, rail } = layout;

  // Rail / board shadow.
  ctx.save();
  ctx.shadowColor = 'rgba(0, 0, 0, 0.6)';
  ctx.shadowBlur = 18;
  ctx.shadowOffsetY = 8;
  roundedRectPath(ctx, sheet.x - rail, sheet.y - rail, sheet.w + rail * 2, sheet.h + rail * 2, 14);
  const railGradient = ctx.createLinearGradient(sheet.x, sheet.y, sheet.x, sheet.y + sheet.h);
  railGradient.addColorStop(0, '#12283c');
  railGradient.addColorStop(0.5, C.rail);
  railGradient.addColorStop(1, '#081521');
  ctx.fillStyle = railGradient;
  ctx.fill();
  ctx.restore();

  // Rail highlight.
  roundedRectPath(
    ctx,
    sheet.x - rail + 1,
    sheet.y - rail + 1,
    sheet.w + rail * 2 - 2,
    sheet.h + rail * 2 - 2,
    13,
  );
  ctx.strokeStyle = C.railEdge;
  ctx.lineWidth = 1.4;
  ctx.stroke();

  // Ice surface.
  const shortSide = layout.horizontal ? sheet.h : sheet.w;
  const iceGradient = layout.horizontal
    ? ctx.createLinearGradient(sheet.x, sheet.y, sheet.x, sheet.y + shortSide)
    : ctx.createLinearGradient(sheet.x, sheet.y, sheet.x + shortSide, sheet.y);
  iceGradient.addColorStop(0, C.iceTop);
  iceGradient.addColorStop(0.45, C.iceMid);
  iceGradient.addColorStop(1, C.iceBottom);
  roundedRectPath(ctx, sheet.x, sheet.y, sheet.w, sheet.h, 9);
  ctx.fillStyle = iceGradient;
  ctx.fill();

  ctx.save();
  roundedRectPath(ctx, sheet.x, sheet.y, sheet.w, sheet.h, 9);
  ctx.clip();

  // Broad light sweep across the ice.
  const sheen = ctx.createLinearGradient(sheet.x, sheet.y, sheet.x + sheet.w, sheet.y + sheet.h);
  sheen.addColorStop(0, 'rgba(255, 255, 255, 0.16)');
  sheen.addColorStop(0.35, 'rgba(255, 255, 255, 0.02)');
  sheen.addColorStop(0.72, 'rgba(255, 255, 255, 0.09)');
  sheen.addColorStop(1, 'rgba(255, 255, 255, 0)');
  ctx.fillStyle = sheen;
  ctx.fillRect(sheet.x, sheet.y, sheet.w, sheet.h);

  // Pebbled texture: deterministic so it never flickers.
  const pebbles = layout.compact ? 90 : 150;
  for (let index = 0; index < pebbles; index += 1) {
    const px = sheet.x + hashFraction(index * 2 + 1) * sheet.w;
    const py = sheet.y + hashFraction(index * 2 + 2) * sheet.h;
    const radius = 0.5 + hashFraction(index * 3 + 7) * 1.1;
    ctx.fillStyle = index % 4 === 0 ? 'rgba(255, 255, 255, 0.5)' : 'rgba(120, 170, 205, 0.28)';
    ctx.beginPath();
    ctx.arc(px, py, radius, 0, Math.PI * 2);
    ctx.fill();
  }

  // Long reflections.
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.14)';
  ctx.lineWidth = Math.max(1, layout.scale * 2.4);
  const streaks = layout.horizontal ? 3 : 4;
  for (let index = 0; index < streaks; index += 1) {
    const offset = hashFraction(index * 9 + 3) * 0.8 + 0.1;
    ctx.beginPath();
    if (layout.horizontal) {
      const y = sheet.y + sheet.h * offset;
      ctx.moveTo(sheet.x + sheet.w * 0.06, y);
      ctx.lineTo(sheet.x + sheet.w * 0.94, y - sheet.h * 0.12);
    } else {
      const x = sheet.x + sheet.w * offset;
      ctx.moveTo(x, sheet.y + sheet.h * 0.06);
      ctx.lineTo(x - sheet.w * 0.12, sheet.y + sheet.h * 0.94);
    }
    ctx.stroke();
  }

  drawMarkings(ctx, layout);
  drawHouse(ctx, layout);
  ctx.restore();

  // Crisp ice rim.
  roundedRectPath(ctx, sheet.x, sheet.y, sheet.w, sheet.h, 9);
  ctx.strokeStyle = C.iceEdge;
  ctx.lineWidth = 1;
  ctx.stroke();

  // Inner teal glow around the board.
  roundedRectPath(ctx, sheet.x - 1.5, sheet.y - 1.5, sheet.w + 3, sheet.h + 3, 10);
  ctx.strokeStyle = C.railGlow;
  ctx.lineWidth = 2;
  ctx.stroke();
}

function drawMarkings(ctx: CanvasRenderingContext2D, layout: CurlingLayout): void {
  const left = 60;
  const right = SHEET_WIDTH - 60;

  ctx.save();
  ctx.lineCap = 'round';

  // Centre line.
  ctx.setLineDash([Math.max(4, 10 * layout.scale), Math.max(4, 9 * layout.scale)]);
  ctx.strokeStyle = 'rgba(34, 90, 130, 0.26)';
  ctx.lineWidth = Math.max(1, 1.6 * layout.scale);
  ctx.beginPath();
  lineBetween(ctx, layout, HOUSE.x, 60, HOUSE.x, SHEET_LENGTH - 40);
  ctx.stroke();
  ctx.setLineDash([]);

  // Tee line through the house.
  ctx.strokeStyle = 'rgba(34, 90, 130, 0.38)';
  ctx.lineWidth = Math.max(1, 1.8 * layout.scale);
  ctx.beginPath();
  lineBetween(ctx, layout, left, HOUSE.y, right, HOUSE.y);
  ctx.stroke();

  // Back line behind the house.
  ctx.strokeStyle = 'rgba(34, 90, 130, 0.3)';
  ctx.beginPath();
  lineBetween(ctx, layout, left, HOUSE.y - RING_TWELVE - 26, right, HOUSE.y - RING_TWELVE - 26);
  ctx.stroke();

  // Hog line.
  const hogY = HOUSE.y + 500;
  ctx.strokeStyle = 'rgba(224, 90, 90, 0.72)';
  ctx.lineWidth = Math.max(1.6, 3.2 * layout.scale);
  ctx.beginPath();
  lineBetween(ctx, layout, left, hogY, right, hogY);
  ctx.stroke();
  ctx.fillStyle = 'rgba(224, 90, 90, 0.8)';
  const capR = Math.max(1.6, 3 * layout.scale);
  for (const x of [left, right]) {
    const point = logicalToScreen(layout, x, hogY);
    ctx.beginPath();
    ctx.arc(point.x, point.y, capR, 0, Math.PI * 2);
    ctx.fill();
  }

  // Hack: two short bars at the near end.
  const hack = logicalToScreen(layout, HACK.x, HACK.y);
  const barW = Math.max(10, 30 * layout.scale);
  const barH = Math.max(2.5, 5 * layout.scale);
  ctx.fillStyle = '#1c2c3c';
  ctx.fillRect(hack.x - barW / 2, hack.y - barH * 2.6, barW, barH);
  ctx.fillRect(hack.x - barW / 2, hack.y + barH * 1.6, barW, barH);
  ctx.fillStyle = 'rgba(94, 234, 212, 0.35)';
  ctx.fillRect(hack.x - barW / 2, hack.y - barH * 2.6, barW, Math.max(1, barH * 0.35));

  ctx.restore();
}

function drawHouse(ctx: CanvasRenderingContext2D, layout: CurlingLayout): void {
  const center = logicalToScreen(layout, HOUSE.x, HOUSE.y);
  const outer = Math.max(8, RING_TWELVE * layout.scale);

  // Soft shadow / glow.
  ctx.save();
  ctx.shadowColor = 'rgba(20, 70, 110, 0.25)';
  ctx.shadowBlur = 14;
  ctx.beginPath();
  ctx.arc(center.x, center.y, outer, 0, Math.PI * 2);
  ctx.fillStyle = C.ringBlue;
  ctx.fill();
  ctx.restore();

  const bands: readonly (readonly [number, string])[] = [
    [RING_EIGHT, C.ringWhite],
    [RING_FOUR, C.ringRed],
    [RING_BUTTON, C.ringWhite],
  ];
  for (const [radius, color] of bands) {
    ctx.beginPath();
    ctx.arc(center.x, center.y, Math.max(2, radius * layout.scale), 0, Math.PI * 2);
    ctx.fillStyle = color;
    ctx.fill();
  }

  // Ring outlines.
  ctx.strokeStyle = 'rgba(30, 70, 100, 0.3)';
  ctx.lineWidth = Math.max(0.8, 1.2 * layout.scale);
  for (const radius of [RING_TWELVE, RING_EIGHT, RING_FOUR, RING_BUTTON]) {
    ctx.beginPath();
    ctx.arc(center.x, center.y, Math.max(2, radius * layout.scale), 0, Math.PI * 2);
    ctx.stroke();
  }

  // Sheen over the button.
  const sheen = ctx.createRadialGradient(
    center.x - outer * 0.15,
    center.y - outer * 0.2,
    1,
    center.x,
    center.y,
    outer,
  );
  sheen.addColorStop(0, 'rgba(255, 255, 255, 0.5)');
  sheen.addColorStop(1, 'rgba(255, 255, 255, 0)');
  ctx.fillStyle = sheen;
  ctx.beginPath();
  ctx.arc(center.x, center.y, outer, 0, Math.PI * 2);
  ctx.fill();

  // Centre dot.
  ctx.fillStyle = 'rgba(30, 70, 100, 0.55)';
  ctx.beginPath();
  ctx.arc(center.x, center.y, Math.max(1.4, 3 * layout.scale), 0, Math.PI * 2);
  ctx.fill();
}

// ---------------------------------------------------------------------------------------
// Stones
// ---------------------------------------------------------------------------------------

function drawStone(
  ctx: CanvasRenderingContext2D,
  layout: CurlingLayout,
  stone: Stone,
  spin: number,
  highlight: boolean,
  timeMs: number,
  reducedMotion: boolean,
): void {
  const point = logicalToScreen(layout, stone.x, stone.y);
  const radius = stoneRadiusOnScreen(layout);

  if (highlight) {
    const pulse = reducedMotion ? 0.55 : 0.4 + Math.sin(timeMs / 320) * 0.15;
    ctx.beginPath();
    ctx.arc(point.x, point.y, radius + Math.max(3, radius * 0.4), 0, Math.PI * 2);
    ctx.strokeStyle = `rgba(94, 234, 212, ${pulse.toFixed(3)})`;
    ctx.lineWidth = Math.max(1, radius * 0.14);
    ctx.stroke();
  }

  // Shadow.
  ctx.fillStyle = 'rgba(12, 42, 66, 0.32)';
  ctx.beginPath();
  ctx.ellipse(
    point.x + radius * 0.16,
    point.y + radius * 0.28,
    radius * 1.02,
    radius * 0.9,
    0,
    0,
    Math.PI * 2,
  );
  ctx.fill();

  // Granite body.
  const body = ctx.createRadialGradient(
    point.x - radius * 0.34,
    point.y - radius * 0.4,
    radius * 0.16,
    point.x,
    point.y,
    radius,
  );
  body.addColorStop(0, C.stoneLight);
  body.addColorStop(0.5, C.stoneMid);
  body.addColorStop(1, C.stoneDark);
  ctx.beginPath();
  ctx.arc(point.x, point.y, radius, 0, Math.PI * 2);
  ctx.fillStyle = body;
  ctx.fill();
  ctx.strokeStyle = C.stoneEdge;
  ctx.lineWidth = Math.max(1, radius * 0.1);
  ctx.stroke();

  // Speckles.
  ctx.save();
  ctx.beginPath();
  ctx.arc(point.x, point.y, radius * 0.94, 0, Math.PI * 2);
  ctx.clip();
  for (let index = 0; index < 5; index += 1) {
    const angle = hashFraction(stone.id * 13 + index * 5) * Math.PI * 2;
    const distance = hashFraction(stone.id * 7 + index * 11) * radius * 0.8;
    const speck = Math.max(0.6, radius * (0.06 + hashFraction(stone.id + index) * 0.1));
    ctx.fillStyle = index % 2 === 0 ? 'rgba(230, 240, 250, 0.32)' : 'rgba(30, 42, 55, 0.4)';
    ctx.beginPath();
    ctx.arc(
      point.x + Math.cos(angle) * distance,
      point.y + Math.sin(angle) * distance,
      speck,
      0,
      Math.PI * 2,
    );
    ctx.fill();
  }
  ctx.restore();

  // Handle.
  const handleR = radius * 0.52;
  const handle = ctx.createRadialGradient(
    point.x - handleR * 0.4,
    point.y - handleR * 0.4,
    handleR * 0.1,
    point.x,
    point.y,
    handleR,
  );
  handle.addColorStop(0, '#ffe0a0');
  handle.addColorStop(0.55, C.amber);
  handle.addColorStop(1, C.handleDark);
  ctx.beginPath();
  ctx.arc(point.x, point.y, handleR, 0, Math.PI * 2);
  ctx.fillStyle = handle;
  ctx.fill();
  ctx.strokeStyle = 'rgba(80, 50, 10, 0.55)';
  ctx.lineWidth = Math.max(0.6, radius * 0.06);
  ctx.stroke();

  // Grip bar across the handle.
  const gripW = radius * 0.66;
  const gripH = Math.max(1.2, radius * 0.15);
  ctx.fillStyle = 'rgba(60, 40, 12, 0.55)';
  roundedRectPath(ctx, point.x - gripW / 2, point.y - gripH / 2, gripW, gripH, gripH / 2);
  ctx.fill();

  if (highlight && spin !== 0) {
    const direction = spin > 0 ? 1 : -1;
    const arcR = radius * 0.8;
    ctx.strokeStyle = direction > 0 ? C.mint : C.coral;
    ctx.lineWidth = Math.max(1, radius * 0.12);
    ctx.beginPath();
    ctx.arc(point.x, point.y, arcR, -Math.PI * 0.7, Math.PI * 0.2, direction < 0);
    ctx.stroke();
    const arrowAngle = direction > 0 ? Math.PI * 0.2 : -Math.PI * 0.7;
    const ax = point.x + Math.cos(arrowAngle) * arcR;
    const ay = point.y + Math.sin(arrowAngle) * arcR;
    ctx.fillStyle = ctx.strokeStyle;
    ctx.beginPath();
    ctx.arc(ax, ay, Math.max(1.4, radius * 0.11), 0, Math.PI * 2);
    ctx.fill();
  }
}

function drawStones(
  ctx: CanvasRenderingContext2D,
  layout: CurlingLayout,
  state: CurlingVisualState,
): void {
  const stones = [...state.stones].filter((stone) => !stone.out).sort((a, b) => a.y - b.y);
  for (const stone of stones) {
    drawStone(ctx, layout, stone, 0, false, state.timeMs, state.reducedMotion);
  }

  // While aiming, a ghost stone waits at the hack for the next throw.
  if (state.status === 'aiming' && state.stonesThrown < STONE_LIMIT) {
    const waiting: Stone = {
      id: 0,
      x: HACK.x,
      y: HACK.y,
      vx: 0,
      vy: 0,
      spin: state.spin,
      out: false,
    };
    drawStone(ctx, layout, waiting, state.spin, true, state.timeMs, state.reducedMotion);
  }
}

// ---------------------------------------------------------------------------------------
// Motion, aim and sweeping effects
// ---------------------------------------------------------------------------------------

function drawTrail(
  ctx: CanvasRenderingContext2D,
  layout: CurlingLayout,
  trail: readonly Point[],
): void {
  if (trail.length < 2) return;
  const radius = stoneRadiusOnScreen(layout);
  for (let index = 0; index < trail.length; index += 1) {
    const point = trail[index];
    if (!point) continue;
    const screen = logicalToScreen(layout, point.x, point.y);
    const alpha = (index / trail.length) * 0.2;
    ctx.fillStyle = `rgba(94, 234, 212, ${alpha.toFixed(3)})`;
    ctx.beginPath();
    ctx.arc(screen.x, screen.y, radius * 0.9, 0, Math.PI * 2);
    ctx.fill();
  }
}

function drawAimGuide(
  ctx: CanvasRenderingContext2D,
  layout: CurlingLayout,
  state: CurlingVisualState,
): void {
  if (state.status !== 'aiming') return;
  const origin = logicalToScreen(layout, HACK.x, HACK.y);
  const radius = stoneRadiusOnScreen(layout);
  const points = state.preview;

  if (points && points.length > 1) {
    const alpha = state.charging ? 0.85 : 0.32;
    ctx.save();
    ctx.setLineDash([Math.max(4, 7 * layout.scale), Math.max(5, 9 * layout.scale)]);
    ctx.lineCap = 'round';
    ctx.strokeStyle = `rgba(20, 120, 150, ${(alpha * 0.45).toFixed(3)})`;
    ctx.lineWidth = Math.max(3, radius * 0.5);
    ctx.beginPath();
    points.forEach((point, index) => {
      const screen = logicalToScreen(layout, point.x, point.y);
      if (index === 0) ctx.moveTo(screen.x, screen.y);
      else ctx.lineTo(screen.x, screen.y);
    });
    ctx.stroke();

    ctx.strokeStyle = `rgba(94, 234, 212, ${alpha.toFixed(3)})`;
    ctx.lineWidth = Math.max(1.4, radius * 0.14);
    ctx.stroke();
    ctx.restore();
  } else {
    const angle = state.aim * AIM_LIMIT;
    const length = 260;
    const end = logicalToScreen(
      layout,
      HACK.x + Math.sin(angle) * length,
      HACK.y - Math.cos(angle) * length,
    );
    ctx.save();
    ctx.setLineDash([5, 7]);
    ctx.strokeStyle = 'rgba(94, 234, 212, 0.4)';
    ctx.lineWidth = Math.max(1.2, radius * 0.12);
    ctx.beginPath();
    ctx.moveTo(origin.x, origin.y);
    ctx.lineTo(end.x, end.y);
    ctx.stroke();
    ctx.restore();
  }

  if (state.previewLanding) {
    const landing = logicalToScreen(layout, state.previewLanding.x, state.previewLanding.y);
    const ring = state.previewOut
      ? 0
      : ringForDistance(distanceToHouse(state.previewLanding.x, state.previewLanding.y));
    const tone = state.previewOut ? C.coral : ring >= 4 ? C.gold : C.mint;
    const markerR = Math.max(7, radius * (state.charging ? 1.25 : 1.05));
    ctx.save();
    ctx.strokeStyle = tone;
    ctx.lineWidth = Math.max(1.2, radius * 0.12);
    ctx.setLineDash([4, 4]);
    ctx.beginPath();
    ctx.arc(landing.x, landing.y, markerR, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.beginPath();
    ctx.moveTo(landing.x - markerR * 1.4, landing.y);
    ctx.lineTo(landing.x + markerR * 1.4, landing.y);
    ctx.moveTo(landing.x, landing.y - markerR * 1.4);
    ctx.lineTo(landing.x, landing.y + markerR * 1.4);
    ctx.stroke();
    if (state.charging) {
      const label = state.previewOut ? '出界' : ring > 0 ? `预计 ${ring} 分` : '未入靶';
      ctx.fillStyle = tone;
      ctx.font = `700 ${layout.compact ? 10 : 11}px ${FONT_FAMILY}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'bottom';
      ctx.fillText(label, landing.x, landing.y - markerR - 5);
    }
    ctx.restore();
  }

  if (state.charging) {
    const arcR = radius + Math.max(4, radius * 0.38);
    ctx.save();
    ctx.strokeStyle = 'rgba(251, 191, 36, 0.9)';
    ctx.lineWidth = Math.max(2, radius * 0.16);
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.arc(
      origin.x,
      origin.y,
      arcR,
      -Math.PI / 2,
      -Math.PI / 2 + Math.PI * 2 * clamp(state.power, 0, 1),
    );
    ctx.stroke();
    ctx.restore();
  }
}

function drawSweepEffect(
  ctx: CanvasRenderingContext2D,
  layout: CurlingLayout,
  state: CurlingVisualState,
): void {
  if (!state.sweeping) return;
  const moving = state.stones.find((stone) => !stone.out && (stone.vx !== 0 || stone.vy !== 0));
  if (!moving) return;
  const point = logicalToScreen(layout, moving.x, moving.y);
  const radius = stoneRadiusOnScreen(layout);
  const pulse = state.reducedMotion ? 0 : Math.sin(state.timeMs / 90) * 0.25;

  const glow = ctx.createRadialGradient(point.x, point.y, radius, point.x, point.y, radius * 3);
  glow.addColorStop(0, 'rgba(94, 234, 212, 0.32)');
  glow.addColorStop(1, 'rgba(94, 234, 212, 0)');
  ctx.fillStyle = glow;
  ctx.beginPath();
  ctx.arc(point.x, point.y, radius * 3, 0, Math.PI * 2);
  ctx.fill();

  ctx.save();
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.68)';
  ctx.lineCap = 'round';
  ctx.lineWidth = Math.max(1.2, radius * 0.13);
  for (let index = 0; index < 3; index += 1) {
    const start = state.timeMs / 140 + index * ((Math.PI * 2) / 3);
    ctx.beginPath();
    ctx.arc(point.x, point.y, radius * (1.4 + index * 0.22), start, start + 0.9 + pulse);
    ctx.stroke();
  }
  ctx.restore();
}

function drawParticles(
  ctx: CanvasRenderingContext2D,
  layout: CurlingLayout,
  particles: readonly Particle[],
): void {
  for (const particle of particles) {
    const point = logicalToScreen(layout, particle.x, particle.y);
    const fraction = clamp(particle.life / particle.maxLife, 0, 1);
    const radius = Math.max(1.2, particle.size * layout.scale);
    ctx.globalAlpha = fraction;
    ctx.fillStyle = particle.color;
    ctx.beginPath();
    ctx.arc(point.x, point.y, radius, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;
}

function drawFloaters(
  ctx: CanvasRenderingContext2D,
  layout: CurlingLayout,
  floaters: readonly Floater[],
): void {
  const fontSize = layout.compact ? 12 : 14;
  for (const floater of floaters) {
    const point = logicalToScreen(layout, floater.x, floater.y);
    const fraction = clamp(floater.life / floater.maxLife, 0, 1);
    const rise = (1 - fraction) * (layout.compact ? 22 : 28);
    ctx.globalAlpha = Math.min(1, fraction * 1.6);
    ctx.font = `800 ${fontSize}px ${FONT_FAMILY}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = 'rgba(4, 12, 20, 0.65)';
    ctx.fillText(floater.text, point.x + 1, point.y - rise + 1);
    ctx.fillStyle = floater.color;
    ctx.fillText(floater.text, point.x, point.y - rise);
  }
  ctx.globalAlpha = 1;
}

function drawBanner(
  ctx: CanvasRenderingContext2D,
  layout: CurlingLayout,
  state: CurlingVisualState,
): void {
  if (state.bannerLife <= 0 || !state.bannerText) return;
  const fraction = clamp(state.bannerLife / Math.max(1, state.bannerMaxLife), 0, 1);
  const alpha = Math.min(1, fraction * 2.2);
  const tone =
    state.bannerTone === 'record'
      ? C.gold
      : state.bannerTone === 'out'
        ? C.coral
        : state.bannerTone === 'score'
          ? C.mint
          : C.ink;
  const fontSize = layout.compact ? 13 : 15;
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.font = `800 ${fontSize}px ${FONT_FAMILY}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const width = Math.min(layout.w - 32, ctx.measureText(state.bannerText).width + 32);
  const x = (layout.w - width) / 2;
  const y = layout.hudH + 12;
  roundedRectPath(ctx, x, y, width, fontSize + 16, (fontSize + 16) / 2);
  ctx.fillStyle = 'rgba(5, 15, 26, 0.82)';
  ctx.fill();
  ctx.strokeStyle = tone;
  ctx.lineWidth = 1.2;
  ctx.stroke();
  ctx.fillStyle = tone;
  ctx.fillText(state.bannerText, layout.w / 2, y + (fontSize + 16) / 2);
  ctx.restore();
}

// ---------------------------------------------------------------------------------------
// HUD, controls and overlays
// ---------------------------------------------------------------------------------------

function drawHud(
  ctx: CanvasRenderingContext2D,
  layout: CurlingLayout,
  state: CurlingVisualState,
): void {
  const { w, hudH, compact } = layout;
  const gradient = ctx.createLinearGradient(0, 0, 0, hudH);
  gradient.addColorStop(0, 'rgba(6, 18, 31, 0.94)');
  gradient.addColorStop(1, 'rgba(5, 14, 25, 0.78)');
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, w, hudH);
  ctx.strokeStyle = 'rgba(94, 234, 212, 0.2)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(0, hudH - 0.5);
  ctx.lineTo(w, hudH - 0.5);
  ctx.stroke();

  const remaining = Math.max(0, STONE_LIMIT - state.stonesThrown);
  const stats = [
    { label: '本局得分', value: String(state.total), color: C.mint },
    { label: '最佳', value: state.best > 0 ? String(state.best) : '—', color: C.gold },
    { label: '剩余壶', value: `${remaining}`, color: C.ink },
  ];

  if (compact) {
    stats.forEach((stat, index) => {
      const centerX = (w / 6) * (index * 2 + 1);
      ctx.textAlign = 'center';
      ctx.fillStyle = C.muted;
      ctx.font = `600 9px ${FONT_FAMILY}`;
      ctx.textBaseline = 'top';
      ctx.fillText(stat.label, centerX, 7);
      ctx.fillStyle = stat.color;
      ctx.font = `800 18px ${FONT_FAMILY}`;
      ctx.textBaseline = 'alphabetic';
      ctx.fillText(stat.value, centerX, hudH - 8);
    });
    return;
  }

  // Logo and title.
  const logoX = 20;
  const logoY = hudH / 2;
  ctx.beginPath();
  ctx.arc(logoX, logoY, 11, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(94, 234, 212, 0.12)';
  ctx.fill();
  ctx.strokeStyle = C.mint;
  ctx.lineWidth = 1.4;
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(logoX, logoY, 6.5, 0, Math.PI * 2);
  ctx.fillStyle = C.amber;
  ctx.fill();
  ctx.beginPath();
  ctx.arc(logoX, logoY, 2.2, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(30, 20, 4, 0.6)';
  ctx.fill();

  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = C.ink;
  ctx.font = `800 16px ${FONT_FAMILY}`;
  ctx.fillText('冰壶挑战', logoX + 20, hudH / 2 - 1);
  ctx.fillStyle = C.muted;
  ctx.font = `600 10px ${FONT_FAMILY}`;
  ctx.fillText('8 壶 · 环区计分 · 旋壶与擦冰', logoX + 20, hudH / 2 + 14);

  const blockW = 86;
  const totalW = blockW * stats.length;
  const startX = w - 16 - totalW;
  stats.forEach((stat, index) => {
    const x = startX + index * blockW;
    ctx.textAlign = 'left';
    ctx.fillStyle = C.muted;
    ctx.font = `600 9.5px ${FONT_FAMILY}`;
    ctx.fillText(stat.label, x, hudH / 2 - 9);
    ctx.fillStyle = stat.color;
    ctx.font = `800 20px ${FONT_FAMILY}`;
    ctx.fillText(stat.value, x, hudH / 2 + 13);
  });
}

function drawPill(
  ctx: CanvasRenderingContext2D,
  rect: Rect,
  label: string,
  active: boolean,
  accent: string,
): void {
  roundedRectPath(ctx, rect.x, rect.y, rect.w, rect.h, rect.h / 2);
  ctx.fillStyle = active ? accent : 'rgba(255, 255, 255, 0.06)';
  ctx.fill();
  ctx.strokeStyle = active ? accent : 'rgba(148, 178, 204, 0.28)';
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.fillStyle = active ? '#04121c' : C.ink;
  ctx.font = `700 ${Math.max(10, Math.min(13, rect.h * 0.44))}px ${FONT_FAMILY}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(label, rect.x + rect.w / 2, rect.y + rect.h / 2 + 0.5);
}

function drawBar(
  ctx: CanvasRenderingContext2D,
  rect: Rect,
  fraction: number,
  fill: string,
  track = 'rgba(255, 255, 255, 0.08)',
): void {
  roundedRectPath(ctx, rect.x, rect.y, rect.w, rect.h, rect.h / 2);
  ctx.fillStyle = track;
  ctx.fill();
  const width = Math.max(0, Math.min(1, fraction)) * rect.w;
  if (width > 1) {
    roundedRectPath(ctx, rect.x, rect.y, Math.max(rect.h, width), rect.h, rect.h / 2);
    ctx.fillStyle = fill;
    ctx.fill();
  }
}

function drawControls(
  ctx: CanvasRenderingContext2D,
  layout: CurlingLayout,
  state: CurlingVisualState,
): void {
  const { w, h, controlsH, compact } = layout;
  const panelY = h - controlsH;
  const gradient = ctx.createLinearGradient(0, panelY, 0, h);
  gradient.addColorStop(0, 'rgba(6, 18, 31, 0.9)');
  gradient.addColorStop(1, 'rgba(4, 11, 20, 0.96)');
  ctx.fillStyle = gradient;
  ctx.fillRect(0, panelY, w, controlsH);
  ctx.strokeStyle = 'rgba(94, 234, 212, 0.16)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(0, panelY + 0.5);
  ctx.lineTo(w, panelY + 0.5);
  ctx.stroke();

  const hintSize = compact ? 9.5 : 10.5;
  const hintY = h - (compact ? 6 : 9);

  if (state.status === 'aiming') {
    drawPill(ctx, layout.spinLeftRect, '⟲ 左旋', state.spin < 0, C.coral);
    drawPill(ctx, layout.spinRightRect, '右旋 ⟳', state.spin > 0, C.mint);

    const barY = panelY + (compact ? 38 : 46);
    const barHeight = compact ? 10 : 12;
    const labelWidth = compact ? 30 : 34;
    const valueWidth = compact ? 36 : 42;
    const bar: Rect = {
      x: layout.spinLeftRect.x + labelWidth,
      y: barY,
      w: Math.max(24, layout.spinLeftRect.w + 8 + layout.spinRightRect.w - labelWidth - valueWidth),
      h: barHeight,
    };
    drawBar(
      ctx,
      bar,
      state.charging ? state.power : 0,
      state.charging ? C.gold : 'rgba(251, 191, 36, 0.35)',
    );

    ctx.font = `700 ${compact ? 9.5 : 10.5}px ${FONT_FAMILY}`;
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    ctx.fillStyle = state.charging ? C.gold : C.muted;
    ctx.fillText('力度', layout.spinLeftRect.x, barY + barHeight / 2 + 0.5);
    ctx.textAlign = 'right';
    ctx.fillStyle = state.charging ? C.gold : C.dim;
    ctx.fillText(
      state.charging ? `${Math.round(state.power * 100)}%` : '—',
      layout.spinLeftRect.x + layout.spinLeftRect.w + 8 + layout.spinRightRect.w,
      barY + barHeight / 2 + 0.5,
    );

    ctx.textAlign = 'center';
    ctx.textBaseline = 'alphabetic';
    ctx.fillStyle = C.muted;
    ctx.font = `600 ${hintSize}px ${FONT_FAMILY}`;
    const spinHint = state.spin > 0 ? '右旋弧线' : state.spin < 0 ? '左旋弧线' : '直线出手';
    ctx.fillText(`拖动瞄准 · 长按蓄力 · 松开投壶 · ${spinHint}`, w / 2, hintY);
    return;
  }

  if (state.status === 'sliding' || state.status === 'sweeping') {
    const fuelLabel: Rect = {
      x: layout.spinLeftRect.x,
      y: panelY + (compact ? 10 : 12),
      w: layout.spinLeftRect.w + 8 + layout.spinRightRect.w,
      h: compact ? 8 : 10,
    };
    drawBar(
      ctx,
      { ...fuelLabel, x: fuelLabel.x + (compact ? 38 : 46) },
      state.sweepFuel,
      state.sweepFuel > 0.25 ? C.mint : C.coral,
      'rgba(255, 255, 255, 0.08)',
    );
    ctx.fillStyle = C.muted;
    ctx.font = `700 ${compact ? 9 : 10}px ${FONT_FAMILY}`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText('体力', fuelLabel.x, fuelLabel.y + fuelLabel.h / 2);

    const sweep = layout.sweepRect;
    roundedRectPath(ctx, sweep.x, sweep.y, sweep.w, sweep.h, sweep.h / 2);
    ctx.fillStyle = state.sweeping ? C.mint : 'rgba(94, 234, 212, 0.14)';
    ctx.fill();
    ctx.strokeStyle = state.sweeping ? C.mint : 'rgba(94, 234, 212, 0.5)';
    ctx.lineWidth = 1.2;
    ctx.stroke();
    ctx.fillStyle = state.sweeping ? '#04121c' : C.mint;
    ctx.font = `800 ${compact ? 12 : 13}px ${FONT_FAMILY}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(
      state.sweeping ? '擦冰中…' : state.sweepFuel > 0 ? '按住擦冰' : '体力耗尽',
      sweep.x + sweep.w / 2,
      sweep.y + sweep.h / 2,
    );

    ctx.textAlign = 'center';
    ctx.textBaseline = 'alphabetic';
    ctx.fillStyle = C.muted;
    ctx.font = `600 ${hintSize}px ${FONT_FAMILY}`;
    ctx.fillText(
      state.sweepFuel > 0 ? '按住屏幕或按钮擦冰：加速、走直' : '擦冰体力已用完',
      w / 2,
      hintY,
    );
    return;
  }

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = C.muted;
  ctx.font = `700 ${compact ? 11 : 12}px ${FONT_FAMILY}`;
  const label =
    state.status === 'paused'
      ? '已暂停 · 使用顶部工具栏继续'
      : state.status === 'finished'
        ? '本局结束'
        : '准备开始';
  ctx.fillText(label, w / 2, panelY + controlsH / 2);
}

function drawButton(
  ctx: CanvasRenderingContext2D,
  rect: Rect,
  label: string,
  accent: string,
  compact: boolean,
): void {
  roundedRectPath(ctx, rect.x, rect.y, rect.w, rect.h, 12);
  const gradient = ctx.createLinearGradient(rect.x, rect.y, rect.x, rect.y + rect.h);
  gradient.addColorStop(0, accent);
  gradient.addColorStop(1, accent === C.gold ? '#d97706' : C.mintDeep);
  ctx.fillStyle = gradient;
  ctx.fill();
  ctx.fillStyle = '#04121c';
  ctx.font = `800 ${compact ? 15 : 16}px ${FONT_FAMILY}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(label, rect.x + rect.w / 2, rect.y + rect.h / 2 + 0.5);
}

function drawEmblem(ctx: CanvasRenderingContext2D, x: number, y: number, scale: number): void {
  const outer = 26 * scale;
  ctx.beginPath();
  ctx.arc(x, y, outer, 0, Math.PI * 2);
  ctx.fillStyle = C.ringBlue;
  ctx.fill();
  ctx.beginPath();
  ctx.arc(x, y, outer * 0.68, 0, Math.PI * 2);
  ctx.fillStyle = C.ringWhite;
  ctx.fill();
  ctx.beginPath();
  ctx.arc(x, y, outer * 0.38, 0, Math.PI * 2);
  ctx.fillStyle = C.ringRed;
  ctx.fill();
  ctx.beginPath();
  ctx.arc(x, y, outer * 0.16, 0, Math.PI * 2);
  ctx.fillStyle = C.ringWhite;
  ctx.fill();
  ctx.beginPath();
  ctx.arc(x - outer * 0.3, y + outer * 0.3, outer * 0.26, 0, Math.PI * 2);
  ctx.fillStyle = C.stoneMid;
  ctx.fill();
  ctx.strokeStyle = C.stoneEdge;
  ctx.lineWidth = 1.4;
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(x - outer * 0.3, y + outer * 0.3, outer * 0.13, 0, Math.PI * 2);
  ctx.fillStyle = C.amber;
  ctx.fill();
}

function drawOverlay(
  ctx: CanvasRenderingContext2D,
  layout: CurlingLayout,
  state: CurlingVisualState,
): void {
  if (state.status !== 'idle' && state.status !== 'finished' && state.status !== 'paused') return;
  const { card, compact } = layout;

  // Dim the sheet area.
  ctx.fillStyle = 'rgba(3, 9, 16, 0.62)';
  ctx.fillRect(0, layout.hudH, layout.w, layout.h - layout.hudH - layout.controlsH);

  if (state.status === 'paused') {
    const y = layout.hudH + (layout.h - layout.hudH - layout.controlsH) / 2;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = C.ink;
    ctx.font = `800 ${compact ? 24 : 30}px ${FONT_FAMILY}`;
    ctx.fillText('已暂停', layout.w / 2, y - 14);
    ctx.fillStyle = C.muted;
    ctx.font = `600 ${compact ? 11 : 13}px ${FONT_FAMILY}`;
    ctx.fillText('使用顶部工具栏继续比赛', layout.w / 2, y + 18);
    return;
  }

  roundedRectPath(ctx, card.x, card.y, card.w, card.h, 18);
  ctx.fillStyle = 'rgba(6, 17, 29, 0.94)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(94, 234, 212, 0.3)';
  ctx.lineWidth = 1.2;
  ctx.stroke();

  const centerX = card.x + card.w / 2;
  const idle = state.status === 'idle';

  if (idle) {
    drawEmblem(ctx, centerX, card.y + (compact ? 44 : 50), compact ? 0.82 : 0.95);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'alphabetic';
    ctx.fillStyle = C.ink;
    ctx.font = `800 ${compact ? 23 : 26}px ${FONT_FAMILY}`;
    ctx.fillText('冰壶挑战', centerX, card.y + (compact ? 94 : 104));
    ctx.fillStyle = C.mint;
    ctx.font = `700 ${compact ? 10.5 : 11.5}px ${FONT_FAMILY}`;
    ctx.fillText('8 壶 · 环区计分 · 旋壶与擦冰', centerX, card.y + (compact ? 114 : 126));
    ctx.fillStyle = C.muted;
    ctx.font = `600 ${compact ? 10.5 : 11.5}px ${FONT_FAMILY}`;
    ctx.fillText('按住蓄力，松开投壶；拖向目标调整方向', centerX, card.y + (compact ? 140 : 154));
    ctx.fillText('滑动时擦冰可加速并收直弧线', centerX, card.y + (compact ? 157 : 172));
    ctx.fillStyle = C.dim;
    ctx.font = `600 ${compact ? 9.5 : 10.5}px ${FONT_FAMILY}`;
    ctx.fillText(
      state.best > 0 ? `历史最佳 ${state.best} 分` : '把冰壶留在环区里得分',
      centerX,
      card.y + (compact ? 181 : 197),
    );
    drawButton(ctx, layout.startRect, '开始比赛', C.mint, compact);
    return;
  }

  const onSheet = state.stones.filter((stone) => !stone.out);
  const inHouse = onSheet.filter(
    (stone) => ringForDistance(distanceToHouse(stone.x, stone.y)) > 0,
  ).length;
  const outCount = state.stones.filter((stone) => stone.out).length;

  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = C.muted;
  ctx.font = `700 ${compact ? 10.5 : 11.5}px ${FONT_FAMILY}`;
  ctx.fillText('本局结束', centerX, card.y + (compact ? 34 : 38));

  ctx.fillStyle = state.newRecord ? C.gold : C.ink;
  ctx.font = `900 ${compact ? 38 : 44}px ${FONT_FAMILY}`;
  const scoreText = String(state.total);
  ctx.fillText(scoreText, centerX - 8, card.y + (compact ? 82 : 92));
  const scoreWidth = ctx.measureText(scoreText).width;
  ctx.fillStyle = state.newRecord ? C.gold : C.mint;
  ctx.font = `700 ${compact ? 12 : 13}px ${FONT_FAMILY}`;
  ctx.fillText('分', centerX - 8 + scoreWidth / 2 + 8, card.y + (compact ? 82 : 92));

  if (state.newRecord) {
    const badgeW = 64;
    const badgeH = 20;
    const badgeX = centerX - badgeW / 2;
    const badgeY = card.y + (compact ? 92 : 102);
    roundedRectPath(ctx, badgeX, badgeY, badgeW, badgeH, badgeH / 2);
    ctx.fillStyle = 'rgba(251, 191, 36, 0.16)';
    ctx.fill();
    ctx.strokeStyle = C.gold;
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.fillStyle = C.gold;
    ctx.font = `800 10px ${FONT_FAMILY}`;
    ctx.textBaseline = 'middle';
    ctx.fillText('新纪录', centerX, badgeY + badgeH / 2);
    ctx.textBaseline = 'alphabetic';
  }

  ctx.fillStyle = C.muted;
  ctx.font = `600 ${compact ? 10.5 : 11.5}px ${FONT_FAMILY}`;
  ctx.fillText(
    `入靶 ${inHouse} 壶 · 出界 ${outCount} 壶 · 最佳 ${state.best} 分`,
    centerX,
    card.y + (compact ? 132 : 146),
  );

  drawButton(ctx, layout.againRect, '再来一局', state.newRecord ? C.gold : C.mint, compact);
}

// ---------------------------------------------------------------------------------------
// Entry point
// ---------------------------------------------------------------------------------------

export function drawScene(
  ctx: CanvasRenderingContext2D,
  layout: CurlingLayout,
  state: CurlingVisualState,
): void {
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, layout.w, layout.h);
  const dpr = layout.dpr || 1;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

  drawArena(ctx, layout);
  drawIce(ctx, layout);
  drawTrail(ctx, layout, state.trail);
  drawAimGuide(ctx, layout, state);
  drawStones(ctx, layout, state);
  drawSweepEffect(ctx, layout, state);
  drawParticles(ctx, layout, state.particles);
  drawFloaters(ctx, layout, state.floaters);
  drawBanner(ctx, layout, state);
  drawHud(ctx, layout, state);
  drawControls(ctx, layout, state);
  drawOverlay(ctx, layout, state);
}
