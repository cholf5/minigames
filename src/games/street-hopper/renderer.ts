/**
 * Canvas 2D renderer for Street Hopper (街道穿越).
 *
 * Original "neon night crossing" look: a rain-slicked city road with painted
 * cars, a teal river carrying amber logs, glowing home bays and a small
 * scarf-wearing hopper. Everything is drawn from primitives — no images, no
 * remote fonts. The renderer is stateless apart from the state passed in and
 * never touches the DOM.
 */

import {
  COLS,
  HOME_COLS,
  MEDIAN_ROW,
  ROWS,
  START_ROW,
  START_X,
  entitiesForLane,
  type Direction,
  type Lane,
  type StreetHopperEngine,
} from './engine';

export const FONT_FAMILY =
  'system-ui, "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif';

export interface StreetLayout {
  w: number;
  h: number;
  dpr: number;
  hudH: number;
  margin: number;
  fieldX: number;
  fieldY: number;
  fieldSize: number;
  cell: number;
  dpadSize: number;
  dpadOnSide: boolean;
  coarse: boolean;
}

export interface DpadRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface StreetVisualState {
  timeMs: number;
  reducedMotion: boolean;
  visualX: number;
  visualRow: number;
  facing: 1 | -1;
  hopPulse: number;
  damageFlash: number;
  levelFlash: number;
  homeFlash: readonly number[];
  best: number;
  previousBest: number;
  newRecord: boolean;
}

const CAR_COLORS = ['#38bdf8', '#f472b6', '#fbbf24', '#a3e635', '#a78bfa', '#fb7185'];

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export function computeLayout(w: number, h: number, dpr: number, coarse: boolean): StreetLayout {
  const safeW = Math.max(1, w);
  const safeH = Math.max(1, h);
  const margin = clamp(Math.round(Math.min(safeW, safeH) * 0.022), 8, 18);
  const hudH = clamp(Math.round(safeH * 0.08), 44, 60);

  let fieldSize = Math.min(safeW - margin * 2, safeH - hudH - margin * 2);
  let dpadSize = 0;
  let dpadOnSide = false;

  if (coarse) {
    dpadSize = clamp(Math.round(Math.min(safeW, safeH) * 0.38), 132, 168);
    const sideSpace = (safeW - fieldSize) / 2;
    if (sideSpace >= dpadSize + margin) {
      dpadOnSide = true;
    } else {
      fieldSize = Math.min(safeW - margin * 2, safeH - hudH - margin * 2 - (dpadSize + margin));
    }
  }

  fieldSize = Math.max(COLS * 8, Math.min(fieldSize, safeW - margin * 2));
  const cell = fieldSize / COLS;
  fieldSize = cell * COLS;
  const fieldX = (safeW - fieldSize) / 2;
  const usableH = safeH - hudH - (dpadOnSide ? 0 : dpadSize) - margin * 2;
  const fieldY = hudH + margin + Math.max(0, (usableH - fieldSize) / 2);

  return {
    w: safeW,
    h: safeH,
    dpr: Math.max(1, dpr),
    hudH,
    margin,
    fieldX,
    fieldY,
    fieldSize,
    cell,
    dpadSize,
    dpadOnSide,
    coarse,
  };
}

export function dpadRect(layout: StreetLayout): DpadRect {
  const width = layout.dpadSize;
  const height = layout.dpadSize;
  const bottom = layout.h - layout.margin;
  if (layout.dpadOnSide) {
    const left = layout.fieldX + layout.fieldSize + layout.margin;
    return { left, top: bottom - height, width, height };
  }
  return { left: (layout.w - width) / 2, top: bottom - height, width, height };
}

function roundRectPath(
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

function fillRoundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
  fill: string | CanvasGradient,
): void {
  roundRectPath(ctx, x, y, w, h, r);
  ctx.fillStyle = fill;
  ctx.fill();
}

function setFont(ctx: CanvasRenderingContext2D, weight: number, size: number): void {
  ctx.font = `${weight} ${size}px ${FONT_FAMILY}`;
}

function drawBackground(ctx: CanvasRenderingContext2D, layout: StreetLayout): void {
  const { w, h } = layout;
  const sky = ctx.createLinearGradient(0, 0, 0, h);
  sky.addColorStop(0, '#050812');
  sky.addColorStop(0.55, '#081226');
  sky.addColorStop(1, '#04101c');
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, w, h);

  // Deterministic star field, dimmed behind the field.
  for (let index = 0; index < 28; index += 1) {
    const x = (((index * 97 + 13) % 101) / 101) * w;
    const y = (((index * 53 + 29) % 97) / 97) * h;
    const r = index % 5 === 0 ? 1.4 : 0.9;
    ctx.fillStyle = `rgba(186, 230, 253, ${0.1 + (index % 4) * 0.05})`;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }

  // Neon rails flanking the field when there is spare width.
  const railLeft = layout.fieldX - layout.margin * 0.6;
  const railRight = layout.fieldX + layout.fieldSize + layout.margin * 0.6;
  if (railLeft > 6 && railRight < w - 6) {
    const rail = ctx.createLinearGradient(0, layout.fieldY, 0, layout.fieldY + layout.fieldSize);
    rail.addColorStop(0, 'rgba(56, 189, 248, 0.05)');
    rail.addColorStop(0.5, 'rgba(94, 234, 212, 0.22)');
    rail.addColorStop(1, 'rgba(56, 189, 248, 0.05)');
    ctx.fillStyle = rail;
    ctx.fillRect(railLeft - 1, layout.fieldY, 2, layout.fieldSize);
    ctx.fillRect(railRight - 1, layout.fieldY, 2, layout.fieldSize);
  }
}

function drawWater(
  ctx: CanvasRenderingContext2D,
  engine: StreetHopperEngine,
  state: StreetVisualState,
): void {
  const top = 1;
  const bottom = 6;
  const water = ctx.createLinearGradient(0, top, 0, bottom);
  water.addColorStop(0, '#0d3554');
  water.addColorStop(0.5, '#0a2740');
  water.addColorStop(1, '#06182a');
  ctx.fillStyle = water;
  ctx.fillRect(0, top, COLS, bottom - top);

  const phase = state.reducedMotion ? 0 : state.timeMs / 820;
  ctx.lineWidth = 0.03;
  for (let lane = 0; lane < 5; lane += 1) {
    const row = lane + 1;
    for (let band = 0; band < 3; band += 1) {
      const baseY = row + 0.24 + band * 0.3;
      ctx.strokeStyle = band === 1 ? 'rgba(125, 211, 252, 0.16)' : 'rgba(94, 234, 212, 0.1)';
      ctx.beginPath();
      for (let x = 0; x <= COLS; x += 0.5) {
        const y = baseY + Math.sin(x * 1.15 + phase + row * 1.3 + band) * 0.055;
        if (x === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();
    }
    // Soft bank shadow between lanes.
    ctx.fillStyle = 'rgba(2, 8, 16, 0.18)';
    ctx.fillRect(0, row + 0.94, COLS, 0.06);
  }

  // Reeds at the river banks.
  ctx.fillStyle = 'rgba(45, 212, 191, 0.2)';
  for (let x = 0.25; x < COLS; x += 1.4) {
    ctx.fillRect(x, 1.02, 0.035, 0.16);
    ctx.fillRect(x + 0.12, 1.04, 0.03, 0.11);
    ctx.fillRect(x, 5.84, 0.035, 0.14);
  }

  // Logs.
  for (const lane of engine.lanes) {
    if (lane.kind !== 'river') continue;
    for (const entity of entitiesForLane(lane)) {
      drawLog(ctx, lane, entity.x, entity.length, entity.index, state);
    }
  }
}

function drawLog(
  ctx: CanvasRenderingContext2D,
  lane: Lane,
  x: number,
  length: number,
  index: number,
  state: StreetVisualState,
): void {
  const y = lane.row + 0.22;
  const height = 0.56;
  const drawX = x + 0.04;
  const drawW = Math.max(0.2, length - 0.08);

  ctx.fillStyle = 'rgba(2, 12, 20, 0.35)';
  fillRoundRect(ctx, drawX + 0.04, y + height - 0.04, drawW, 0.12, 0.06, 'rgba(2, 12, 20, 0.35)');

  const wood = ctx.createLinearGradient(0, y, 0, y + height);
  wood.addColorStop(0, '#d69a58');
  wood.addColorStop(0.45, '#b87a3c');
  wood.addColorStop(1, '#8a5527');
  roundRectPath(ctx, drawX, y, drawW, height, 0.2);
  ctx.fillStyle = wood;
  ctx.fill();
  ctx.lineWidth = 0.035;
  ctx.strokeStyle = 'rgba(56, 32, 12, 0.85)';
  ctx.stroke();

  // End caps + grain.
  ctx.fillStyle = 'rgba(120, 72, 32, 0.9)';
  ctx.beginPath();
  ctx.ellipse(drawX + 0.13, y + height / 2, 0.09, height / 2 - 0.04, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.beginPath();
  ctx.ellipse(drawX + drawW - 0.13, y + height / 2, 0.09, height / 2 - 0.04, 0, 0, Math.PI * 2);
  ctx.fill();

  ctx.strokeStyle = 'rgba(92, 52, 20, 0.45)';
  ctx.lineWidth = 0.025;
  for (let line = 1; line <= 2; line += 1) {
    const gy = y + (height * line) / 3;
    ctx.beginPath();
    ctx.moveTo(drawX + 0.28, gy);
    ctx.lineTo(drawX + drawW - 0.28, gy);
    ctx.stroke();
  }

  // Moss dots to break up the repetition.
  ctx.fillStyle = 'rgba(94, 234, 212, 0.5)';
  const mossX = drawX + 0.3 + ((index % 3) * (drawW - 0.6)) / 3;
  ctx.beginPath();
  ctx.arc(mossX, y + 0.16, 0.045, 0, Math.PI * 2);
  ctx.fill();
  if (!state.reducedMotion && (index + lane.row) % 2 === 0) {
    ctx.fillStyle = 'rgba(190, 242, 100, 0.35)';
    ctx.beginPath();
    ctx.arc(mossX + 0.18, y + height - 0.16, 0.035, 0, Math.PI * 2);
    ctx.fill();
  }
}

function drawRoad(
  ctx: CanvasRenderingContext2D,
  engine: StreetHopperEngine,
  state: StreetVisualState,
): void {
  const top = 7;
  const bottom = 12;
  const asphalt = ctx.createLinearGradient(0, top, 0, bottom);
  asphalt.addColorStop(0, '#1c2434');
  asphalt.addColorStop(0.5, '#161d2b');
  asphalt.addColorStop(1, '#111826');
  ctx.fillStyle = asphalt;
  ctx.fillRect(0, top, COLS, bottom - top);

  // Aggregate speckle.
  ctx.fillStyle = 'rgba(148, 163, 184, 0.06)';
  for (let index = 0; index < 70; index += 1) {
    const x = (((index * 37 + 11) % 137) / 137) * COLS;
    const y = top + (((index * 53 + 7) % 113) / 113) * (bottom - top);
    ctx.fillRect(x, y, 0.05, 0.03);
  }

  // Curbs.
  ctx.fillStyle = 'rgba(250, 204, 21, 0.32)';
  ctx.fillRect(0, top, COLS, 0.06);
  ctx.fillRect(0, bottom - 0.06, COLS, 0.06);

  // Dashed lane dividers.
  ctx.strokeStyle = 'rgba(226, 232, 240, 0.32)';
  ctx.lineWidth = 0.035;
  ctx.setLineDash([0.55, 0.55]);
  for (let row = 8; row <= 11; row += 1) {
    ctx.beginPath();
    ctx.moveTo(0, row);
    ctx.lineTo(COLS, row);
    ctx.stroke();
  }
  ctx.setLineDash([]);

  // Faint chevrons hint at each lane's direction.
  for (const lane of engine.lanes) {
    if (lane.kind !== 'road') continue;
    const y = lane.row + 0.82;
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.12)';
    ctx.lineWidth = 0.03;
    for (let x = 0.6; x < COLS; x += 3.2) {
      const dir = lane.direction;
      ctx.beginPath();
      ctx.moveTo(x - 0.12 * dir, y - 0.08);
      ctx.lineTo(x + 0.12 * dir, y);
      ctx.lineTo(x - 0.12 * dir, y + 0.08);
      ctx.stroke();
    }
  }

  for (const lane of engine.lanes) {
    if (lane.kind !== 'road') continue;
    for (const entity of entitiesForLane(lane)) {
      drawCar(ctx, lane, entity.x, entity.length, entity.index, state);
    }
  }
}

function drawCar(
  ctx: CanvasRenderingContext2D,
  lane: Lane,
  x: number,
  length: number,
  index: number,
  state: StreetVisualState,
): void {
  const y = lane.row + 0.2;
  const height = 0.6;
  const dir = lane.direction;
  const color = CAR_COLORS[(lane.row + index * 2) % CAR_COLORS.length];
  const bodyX = x + 0.04;
  const bodyW = Math.max(0.25, length - 0.08);

  // Ground shadow.
  ctx.fillStyle = 'rgba(0, 0, 0, 0.32)';
  ctx.beginPath();
  ctx.ellipse(bodyX + bodyW / 2, y + height + 0.02, bodyW * 0.46, 0.07, 0, 0, Math.PI * 2);
  ctx.fill();

  // Body.
  const body = ctx.createLinearGradient(0, y, 0, y + height);
  body.addColorStop(0, color);
  body.addColorStop(1, 'rgba(15, 23, 42, 0.9)');
  roundRectPath(ctx, bodyX, y, bodyW, height, 0.16);
  ctx.fillStyle = body;
  ctx.fill();
  ctx.lineWidth = 0.03;
  ctx.strokeStyle = 'rgba(2, 6, 14, 0.85)';
  ctx.stroke();

  // Cabin / windshield toward the front.
  const cabinW = Math.min(bodyW * 0.42, 0.68);
  const cabinX = dir > 0 ? bodyX + bodyW - cabinW - 0.16 : bodyX + 0.16;
  fillRoundRect(ctx, cabinX, y + 0.1, cabinW, height - 0.2, 0.1, 'rgba(8, 18, 34, 0.78)');
  ctx.strokeStyle = 'rgba(186, 230, 253, 0.35)';
  ctx.lineWidth = 0.02;
  roundRectPath(ctx, cabinX, y + 0.1, cabinW, height - 0.2, 0.1);
  ctx.stroke();

  // Headlights and tail lights.
  const frontX = dir > 0 ? bodyX + bodyW - 0.1 : bodyX + 0.1;
  const rearX = dir > 0 ? bodyX + 0.08 : bodyX + bodyW - 0.08;
  const lightY1 = y + 0.16;
  const lightY2 = y + height - 0.16;
  ctx.fillStyle = 'rgba(254, 249, 195, 0.95)';
  ctx.beginPath();
  ctx.arc(frontX, lightY1, 0.045, 0, Math.PI * 2);
  ctx.arc(frontX, lightY2, 0.045, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = 'rgba(248, 113, 113, 0.95)';
  ctx.beginPath();
  ctx.arc(rearX, lightY1, 0.035, 0, Math.PI * 2);
  ctx.arc(rearX, lightY2, 0.035, 0, Math.PI * 2);
  ctx.fill();

  // Wheels.
  ctx.fillStyle = 'rgba(2, 6, 14, 0.9)';
  const wheelY = y + height - 0.03;
  ctx.fillRect(bodyX + 0.16, wheelY, 0.18, 0.08);
  ctx.fillRect(bodyX + bodyW - 0.34, wheelY, 0.18, 0.08);

  if (!state.reducedMotion) {
    // Headlight beam wash in front of the car.
    const beam = ctx.createLinearGradient(frontX, 0, frontX + dir * 0.7, 0);
    beam.addColorStop(0, 'rgba(254, 249, 195, 0.16)');
    beam.addColorStop(1, 'rgba(254, 249, 195, 0)');
    ctx.fillStyle = beam;
    ctx.beginPath();
    ctx.moveTo(frontX, lightY1 - 0.04);
    ctx.lineTo(frontX + dir * 0.7, lightY1 - 0.2);
    ctx.lineTo(frontX + dir * 0.7, lightY2 + 0.2);
    ctx.lineTo(frontX, lightY2 + 0.04);
    ctx.closePath();
    ctx.fill();
  }
}

function drawBanks(
  ctx: CanvasRenderingContext2D,
  engine: StreetHopperEngine,
  state: StreetVisualState,
): void {
  // Goal bank.
  const bank = ctx.createLinearGradient(0, 0, 0, 1);
  bank.addColorStop(0, '#0c1d16');
  bank.addColorStop(1, '#143226');
  ctx.fillStyle = bank;
  ctx.fillRect(0, 0, COLS, 1);

  // Median grass.
  const median = ctx.createLinearGradient(0, MEDIAN_ROW, 0, MEDIAN_ROW + 1);
  median.addColorStop(0, '#173a2a');
  median.addColorStop(1, '#102b1f');
  ctx.fillStyle = median;
  ctx.fillRect(0, MEDIAN_ROW, COLS, 1);
  ctx.fillStyle = 'rgba(74, 222, 128, 0.35)';
  ctx.fillRect(0, MEDIAN_ROW + 0.04, COLS, 0.035);
  ctx.fillRect(0, MEDIAN_ROW + 0.93, COLS, 0.035);

  // Start bank with sidewalk tiles.
  const start = ctx.createLinearGradient(0, START_ROW, 0, ROWS);
  start.addColorStop(0, '#1b3a2c');
  start.addColorStop(1, '#122a20');
  ctx.fillStyle = start;
  ctx.fillRect(0, START_ROW, COLS, 1);
  ctx.strokeStyle = 'rgba(167, 243, 208, 0.14)';
  ctx.lineWidth = 0.02;
  for (let x = 0; x <= COLS; x += 1) {
    ctx.beginPath();
    ctx.moveTo(x, START_ROW + 0.12);
    ctx.lineTo(x, ROWS);
    ctx.stroke();
  }
  ctx.beginPath();
  ctx.moveTo(0, START_ROW + 0.56);
  ctx.lineTo(COLS, START_ROW + 0.56);
  ctx.stroke();
  // Upward chevrons inviting the first hop.
  ctx.strokeStyle = 'rgba(94, 234, 212, 0.5)';
  ctx.lineWidth = 0.05;
  for (let index = -1; index <= 1; index += 1) {
    const x = START_X + index * 0.9;
    ctx.beginPath();
    ctx.moveTo(x - 0.18, START_ROW + 0.78);
    ctx.lineTo(x, START_ROW + 0.58);
    ctx.lineTo(x + 0.18, START_ROW + 0.78);
    ctx.stroke();
  }

  // Grass tufts and flowers on the median.
  ctx.strokeStyle = 'rgba(134, 239, 172, 0.35)';
  ctx.lineWidth = 0.025;
  for (let x = 0.4; x < COLS; x += 1.7) {
    ctx.beginPath();
    ctx.moveTo(x, MEDIAN_ROW + 0.5);
    ctx.lineTo(x + 0.06, MEDIAN_ROW + 0.34);
    ctx.moveTo(x + 0.08, MEDIAN_ROW + 0.5);
    ctx.lineTo(x + 0.12, MEDIAN_ROW + 0.32);
    ctx.stroke();
  }
  ctx.fillStyle = 'rgba(251, 191, 36, 0.55)';
  for (let x = 1.2; x < COLS; x += 2.6) {
    ctx.beginPath();
    ctx.arc(x, MEDIAN_ROW + 0.62, 0.05, 0, Math.PI * 2);
    ctx.fill();
  }

  // Goal bay niches.
  for (let slot = 0; slot < HOME_COLS.length; slot += 1) {
    const cx = HOME_COLS[slot] + 0.5;
    const filled = engine.homes[slot];
    const flash = state.homeFlash[slot] ?? 0;
    const x = cx - 0.42;
    const width = 0.84;
    const y = 0.1;
    const height = 0.76;

    if (flash > 0) {
      ctx.strokeStyle = `rgba(94, 234, 212, ${0.55 * flash})`;
      ctx.lineWidth = 0.05;
      ctx.beginPath();
      ctx.arc(cx, y + height / 2, 0.44 + (1 - flash) * 0.3, 0, Math.PI * 2);
      ctx.stroke();
    }

    const niche = ctx.createLinearGradient(0, y, 0, y + height);
    if (filled) {
      niche.addColorStop(0, 'rgba(45, 212, 191, 0.55)');
      niche.addColorStop(1, 'rgba(13, 148, 136, 0.28)');
    } else {
      niche.addColorStop(0, 'rgba(4, 12, 10, 0.92)');
      niche.addColorStop(1, 'rgba(8, 22, 18, 0.92)');
    }
    roundRectPath(ctx, x, y, width, height, 0.18);
    ctx.fillStyle = niche;
    ctx.fill();
    ctx.lineWidth = 0.025;
    ctx.strokeStyle = filled ? 'rgba(153, 246, 228, 0.9)' : 'rgba(94, 234, 212, 0.35)';
    ctx.stroke();

    if (filled) {
      drawTinyHopper(ctx, cx, y + height / 2 + 0.02, 0.9);
    } else {
      ctx.fillStyle = 'rgba(94, 234, 212, 0.4)';
      for (let dot = -1; dot <= 1; dot += 1) {
        ctx.beginPath();
        ctx.arc(cx + dot * 0.16, y + height / 2, 0.035, 0, Math.PI * 2);
        ctx.fill();
      }
      // Leaf ornament above the empty bay.
      ctx.fillStyle = 'rgba(74, 222, 128, 0.35)';
      ctx.beginPath();
      ctx.ellipse(cx, y - 0.02, 0.13, 0.05, -0.4, 0, Math.PI * 2);
      ctx.fill();
    }
  }
}

function drawTinyHopper(ctx: CanvasRenderingContext2D, x: number, y: number, scale: number): void {
  const s = scale * 0.34;
  ctx.fillStyle = 'rgba(254, 215, 170, 0.95)';
  ctx.beginPath();
  ctx.ellipse(x, y, s, s * 0.92, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#0f172a';
  ctx.beginPath();
  ctx.arc(x - s * 0.34, y - s * 0.12, s * 0.2, 0, Math.PI * 2);
  ctx.arc(x + s * 0.34, y - s * 0.12, s * 0.2, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = 'rgba(45, 212, 191, 0.95)';
  ctx.fillRect(x - s * 0.55, y + s * 0.42, s * 1.1, s * 0.22);
}

function drawPlayer(ctx: CanvasRenderingContext2D, state: StreetVisualState): void {
  const x = state.visualX;
  const y = state.visualRow + 0.5;
  const pulse = state.hopPulse;
  const squashX = 1 - pulse * 0.12;
  const squashY = 1 + pulse * 0.18;

  // Shadow.
  ctx.fillStyle = 'rgba(2, 8, 16, 0.4)';
  ctx.beginPath();
  ctx.ellipse(x, y + 0.3, 0.3, 0.1, 0, 0, Math.PI * 2);
  ctx.fill();

  ctx.save();
  ctx.translate(x, y);
  ctx.scale(squashX, squashY);

  // Scarf tail streaming behind.
  const dir = state.facing;
  ctx.fillStyle = 'rgba(45, 212, 191, 0.85)';
  ctx.beginPath();
  ctx.moveTo(-dir * 0.12, 0.02);
  ctx.quadraticCurveTo(-dir * 0.42, -0.02, -dir * 0.52, 0.16);
  ctx.quadraticCurveTo(-dir * 0.34, 0.16, -dir * 0.1, 0.14);
  ctx.closePath();
  ctx.fill();

  // Ears.
  ctx.fillStyle = '#fb923c';
  ctx.beginPath();
  ctx.moveTo(-0.18, -0.24);
  ctx.lineTo(-0.06, -0.42);
  ctx.lineTo(0.02, -0.26);
  ctx.closePath();
  ctx.fill();
  ctx.beginPath();
  ctx.moveTo(0.18, -0.24);
  ctx.lineTo(0.06, -0.42);
  ctx.lineTo(-0.02, -0.26);
  ctx.closePath();
  ctx.fill();

  // Body.
  const bodyGradient = ctx.createLinearGradient(0, -0.34, 0, 0.32);
  bodyGradient.addColorStop(0, '#fde3b8');
  bodyGradient.addColorStop(0.55, '#fdba74');
  bodyGradient.addColorStop(1, '#f97316');
  ctx.beginPath();
  ctx.ellipse(0, 0, 0.3, 0.3, 0, 0, Math.PI * 2);
  ctx.fillStyle = bodyGradient;
  ctx.fill();
  ctx.lineWidth = 0.04;
  ctx.strokeStyle = 'rgba(67, 20, 7, 0.85)';
  ctx.stroke();

  // Belly.
  ctx.beginPath();
  ctx.ellipse(0, 0.12, 0.16, 0.13, 0, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(255, 247, 237, 0.9)';
  ctx.fill();

  // Eyes.
  ctx.fillStyle = '#f8fafc';
  ctx.beginPath();
  ctx.arc(-0.11, -0.07, 0.1, 0, Math.PI * 2);
  ctx.arc(0.11, -0.07, 0.1, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#0f172a';
  ctx.beginPath();
  ctx.arc(-0.11 + dir * 0.025, -0.06, 0.05, 0, Math.PI * 2);
  ctx.arc(0.11 + dir * 0.025, -0.06, 0.05, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = 'rgba(255, 255, 255, 0.9)';
  ctx.beginPath();
  ctx.arc(-0.09 + dir * 0.025, -0.085, 0.018, 0, Math.PI * 2);
  ctx.arc(0.13 + dir * 0.025, -0.085, 0.018, 0, Math.PI * 2);
  ctx.fill();

  // Scarf knot.
  ctx.fillStyle = '#14b8a6';
  ctx.fillRect(-0.2, 0.1, 0.4, 0.09);
  ctx.fillStyle = 'rgba(240, 253, 250, 0.85)';
  ctx.fillRect(-0.2, 0.15, 0.4, 0.03);

  // Tiny feet.
  ctx.fillStyle = '#7c2d12';
  ctx.beginPath();
  ctx.ellipse(-0.11, 0.28, 0.07, 0.04, 0, 0, Math.PI * 2);
  ctx.ellipse(0.11, 0.28, 0.07, 0.04, 0, 0, Math.PI * 2);
  ctx.fill();

  ctx.restore();
}

function drawField(
  ctx: CanvasRenderingContext2D,
  layout: StreetLayout,
  engine: StreetHopperEngine,
  state: StreetVisualState,
): void {
  ctx.save();
  roundRectPath(ctx, layout.fieldX, layout.fieldY, layout.fieldSize, layout.fieldSize, 14);
  ctx.clip();
  ctx.translate(layout.fieldX, layout.fieldY);
  ctx.scale(layout.cell, layout.cell);

  // Field base.
  ctx.fillStyle = '#0b1a24';
  ctx.fillRect(0, 0, COLS, ROWS);

  drawBanks(ctx, engine, state);
  drawWater(ctx, engine, state);
  drawRoad(ctx, engine, state);
  drawPlayer(ctx, state);

  if (state.damageFlash > 0) {
    const flash = ctx.createLinearGradient(0, 0, 0, ROWS);
    flash.addColorStop(0, 'rgba(248, 113, 113, 0.05)');
    flash.addColorStop(0.5, `rgba(248, 113, 113, ${0.32 * state.damageFlash})`);
    flash.addColorStop(1, 'rgba(248, 113, 113, 0.05)');
    ctx.fillStyle = flash;
    ctx.fillRect(0, 0, COLS, ROWS);
  }

  ctx.restore();

  // Border glow.
  roundRectPath(
    ctx,
    layout.fieldX - 1.5,
    layout.fieldY - 1.5,
    layout.fieldSize + 3,
    layout.fieldSize + 3,
    15,
  );
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = 'rgba(94, 234, 212, 0.28)';
  ctx.stroke();
}

function drawHud(
  ctx: CanvasRenderingContext2D,
  layout: StreetLayout,
  engine: StreetHopperEngine,
  state: StreetVisualState,
): void {
  const { w, hudH } = layout;
  const padX = clamp(w * 0.035, 10, 18);
  const panel = ctx.createLinearGradient(0, 0, 0, hudH);
  panel.addColorStop(0, 'rgba(9, 17, 32, 0.94)');
  panel.addColorStop(1, 'rgba(6, 12, 24, 0.94)');
  ctx.fillStyle = panel;
  ctx.fillRect(0, 0, w, hudH);
  ctx.fillStyle = 'rgba(94, 234, 212, 0.22)';
  ctx.fillRect(0, hudH - 1, w, 1);

  const row1Y = Math.max(15, hudH * 0.36);
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  setFont(ctx, 800, 13);
  ctx.fillStyle = '#e6f1ff';
  ctx.fillText('街道穿越', padX, row1Y);
  const brandWidth = ctx.measureText('街道穿越').width;

  // Level chip.
  const chipX = padX + brandWidth + 8;
  setFont(ctx, 700, 10);
  const chipText = `第 ${engine.level} 关`;
  const chipWidth = Math.max(40, ctx.measureText(chipText).width + 14);
  fillRoundRect(ctx, chipX, row1Y - 9, chipWidth, 18, 9, 'rgba(94, 234, 212, 0.13)');
  ctx.strokeStyle = 'rgba(94, 234, 212, 0.35)';
  ctx.lineWidth = 1;
  roundRectPath(ctx, chipX, row1Y - 9, chipWidth, 18, 9);
  ctx.stroke();
  ctx.fillStyle = '#99f6e4';
  ctx.fillText(chipText, chipX + 7, row1Y + 0.5);

  // Score + best, right aligned.
  ctx.textAlign = 'right';
  setFont(ctx, 800, 16);
  const scoreText = `${engine.score}`;
  const scoreWidth = ctx.measureText(scoreText).width;
  ctx.fillStyle = '#f8fafc';
  ctx.fillText(scoreText, w - padX, row1Y);
  setFont(ctx, 600, 9);
  ctx.fillStyle = '#7dd3fc';
  ctx.fillText('得分', w - padX - scoreWidth - 5, row1Y + 0.5);

  const bestText = `最高 ${Math.max(state.best, engine.score)}`;
  setFont(ctx, 600, 10);
  const bestWidth = ctx.measureText(bestText).width;
  const bestX = w - padX - scoreWidth - 27;
  if (bestX - bestWidth > chipX + chipWidth + 10) {
    ctx.fillStyle = '#64748b';
    ctx.fillText(bestText, bestX, row1Y);
  }

  // Lives row + timer.
  const row2Y = hudH - 13;
  const lifeStart = padX + 6;
  for (let life = 0; life < 3; life += 1) {
    const alive = life < engine.lives;
    const lx = lifeStart + life * 17;
    ctx.beginPath();
    ctx.arc(lx, row2Y, 4.6, 0, Math.PI * 2);
    ctx.fillStyle = alive ? '#fdba74' : 'rgba(148, 163, 184, 0.18)';
    ctx.fill();
    if (alive) {
      ctx.strokeStyle = 'rgba(67, 20, 7, 0.8)';
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.fillStyle = '#0f172a';
      ctx.beginPath();
      ctx.arc(lx - 1.5, row2Y - 0.5, 0.9, 0, Math.PI * 2);
      ctx.arc(lx + 1.5, row2Y - 0.5, 0.9, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  const barX = lifeStart + 3 * 17 + 6;
  const secondsText = `${Math.ceil(engine.timeLeft)}s`;
  const barRight = w - padX - 30;
  const barW = Math.max(40, barRight - barX);
  const barH = 6;
  const barY = row2Y - barH / 2;
  fillRoundRect(ctx, barX, barY, barW, barH, 3, 'rgba(148, 163, 184, 0.16)');
  const fraction = clamp(engine.timeLeft / Math.max(1, engine.timeLimit), 0, 1);
  const timerColor = fraction > 0.5 ? '#5eead4' : fraction > 0.25 ? '#fbbf24' : '#fb7185';
  if (fraction > 0) {
    fillRoundRect(ctx, barX, barY, barW * fraction, barH, 3, timerColor);
  }
  ctx.textAlign = 'right';
  setFont(ctx, 700, 10);
  ctx.fillStyle = fraction > 0.25 ? '#cbd5e1' : '#fda4af';
  ctx.fillText(secondsText, w - padX, row2Y + 0.5);
  ctx.textAlign = 'left';
}

function drawOverlay(
  ctx: CanvasRenderingContext2D,
  layout: StreetLayout,
  engine: StreetHopperEngine,
  state: StreetVisualState,
): void {
  const status = engine.status;
  if (status !== 'idle' && status !== 'finished' && status !== 'paused') return;

  const { fieldX, fieldY, fieldSize } = layout;
  ctx.fillStyle = 'rgba(3, 8, 18, 0.68)';
  ctx.fillRect(fieldX, fieldY, fieldSize, fieldSize);

  const cx = fieldX + fieldSize / 2;
  const cy = fieldY + fieldSize / 2;
  const panelW = Math.min(fieldSize * 0.88, 430);
  const titleSize = clamp(fieldSize * 0.072, 17, 34);
  const bodySize = clamp(fieldSize * 0.032, 10, 14);
  const smallSize = clamp(fieldSize * 0.028, 9, 12);

  interface OverlayItem {
    height: number;
    gap: number;
    draw: (centerY: number) => void;
  }

  const items: OverlayItem[] = [];

  if (status === 'paused') {
    items.push({
      height: titleSize,
      gap: 14,
      draw: (y) => {
        setFont(ctx, 800, titleSize);
        ctx.fillStyle = '#f8fafc';
        ctx.fillText('已暂停', cx, y);
      },
    });
    items.push({
      height: 13,
      gap: 0,
      draw: (y) => {
        setFont(ctx, 600, 13);
        ctx.fillStyle = '#94a3b8';
        ctx.fillText('准备好后继续穿越', cx, y);
      },
    });
  } else if (status === 'idle') {
    const showSubtitle = fieldSize >= 300;
    const showFoot = fieldSize >= 340;
    const showBest = state.best > 0;
    const title = ctx.createLinearGradient(cx - panelW / 3, 0, cx + panelW / 3, 0);
    title.addColorStop(0, '#fdba74');
    title.addColorStop(0.55, '#fde68a');
    title.addColorStop(1, '#5eead4');

    items.push({
      height: titleSize,
      gap: showSubtitle ? 14 : 10,
      draw: (y) => {
        setFont(ctx, 800, titleSize);
        ctx.fillStyle = title;
        ctx.fillText('街道穿越', cx, y);
      },
    });
    if (showSubtitle) {
      items.push({
        height: bodySize,
        gap: 12,
        draw: (y) => {
          setFont(ctx, 600, bodySize);
          ctx.fillStyle = '#a5b4cf';
          ctx.fillText('穿过霓虹车流 · 跃过浮木急流', cx, y);
        },
      });
    }
    items.push({
      height: smallSize,
      gap: 4,
      draw: (y) => {
        setFont(ctx, 500, smallSize);
        ctx.fillStyle = '#7c8ba8';
        ctx.fillText('方向键 / WASD 跳跃', cx, y);
      },
    });
    items.push({
      height: smallSize,
      gap: showBest ? 9 : 14,
      draw: (y) => {
        setFont(ctx, 500, smallSize);
        ctx.fillStyle = '#7c8ba8';
        ctx.fillText('手机滑动或点方向键', cx, y);
      },
    });
    if (showBest) {
      items.push({
        height: smallSize,
        gap: 13,
        draw: (y) => {
          setFont(ctx, 700, smallSize);
          ctx.fillStyle = '#fbbf24';
          ctx.fillText(`历史最高 ${state.best}`, cx, y);
        },
      });
    }
    items.push({
      height: 40,
      gap: showFoot ? 8 : 0,
      draw: (y) => drawButton(ctx, cx, y, panelW * 0.58, '开始游戏', '#5eead4'),
    });
    if (showFoot) {
      items.push({
        height: smallSize,
        gap: 0,
        draw: (y) => {
          setFont(ctx, 500, smallSize);
          ctx.fillStyle = '#64748b';
          ctx.fillText('空格 / 点击开始', cx, y);
        },
      });
    }
  } else {
    // Finished.
    const scoreSize = clamp(fieldSize * 0.13, 30, 58);
    const endTitleSize = clamp(titleSize * 0.68, 15, 26);
    items.push({
      height: endTitleSize,
      gap: 16,
      draw: (y) => {
        setFont(ctx, 800, endTitleSize);
        ctx.fillStyle = '#f8fafc';
        ctx.fillText('旅程结束', cx, y);
      },
    });
    items.push({
      height: 11,
      gap: 2,
      draw: (y) => {
        setFont(ctx, 600, 11);
        ctx.fillStyle = '#94a3b8';
        ctx.fillText('本局得分', cx, y);
      },
    });
    items.push({
      height: scoreSize,
      gap: 10,
      draw: (y) => {
        setFont(ctx, 800, scoreSize);
        ctx.fillStyle = '#fde68a';
        ctx.fillText(`${engine.score}`, cx, y);
      },
    });
    items.push({
      height: bodySize,
      gap: 16,
      draw: (y) => {
        setFont(ctx, 600, bodySize);
        if (state.newRecord) {
          ctx.fillStyle = '#5eead4';
          ctx.fillText(`新纪录！此前最高 ${state.previousBest}`, cx, y);
        } else {
          ctx.fillStyle = '#94a3b8';
          ctx.fillText(`历史最高 ${state.best}`, cx, y);
        }
      },
    });
    items.push({
      height: 40,
      gap: 0,
      draw: (y) => drawButton(ctx, cx, y, panelW * 0.58, '再来一局', '#fdba74'),
    });
  }

  const contentH = items.reduce(
    (sum, item, index) => sum + item.height + (index < items.length - 1 ? item.gap : 0),
    0,
  );
  const panelH = Math.min(fieldSize * 0.94, contentH + 34);
  const panelX = cx - panelW / 2;
  const panelY = cy - panelH / 2;

  const panel = ctx.createLinearGradient(0, panelY, 0, panelY + panelH);
  panel.addColorStop(0, 'rgba(10, 22, 38, 0.96)');
  panel.addColorStop(1, 'rgba(5, 12, 24, 0.96)');
  roundRectPath(ctx, panelX, panelY, panelW, panelH, 18);
  ctx.fillStyle = panel;
  ctx.fill();
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = 'rgba(94, 234, 212, 0.35)';
  ctx.stroke();

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  let cursor = panelY + (panelH - contentH) / 2;
  for (const item of items) {
    item.draw(cursor + item.height / 2);
    cursor += item.height + item.gap;
  }
  ctx.textAlign = 'left';
}

function drawButton(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  width: number,
  label: string,
  color: string,
): void {
  const height = 40;
  const x = cx - width / 2;
  const y = cy - height / 2;
  fillRoundRect(ctx, x, y, width, height, height / 2, color);
  ctx.strokeStyle = 'rgba(240, 253, 250, 0.45)';
  ctx.lineWidth = 1;
  roundRectPath(ctx, x, y, width, height, height / 2);
  ctx.stroke();
  ctx.fillStyle = '#042f2e';
  setFont(ctx, 800, 14);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(label, cx, cy + 0.5);
}

function drawLevelBanner(
  ctx: CanvasRenderingContext2D,
  layout: StreetLayout,
  engine: StreetHopperEngine,
  state: StreetVisualState,
): void {
  if (state.levelFlash <= 0) return;
  const alpha = clamp(state.levelFlash, 0, 1);
  const cx = layout.fieldX + layout.fieldSize / 2;
  const y = layout.fieldY + layout.fieldSize * 0.13 - (1 - alpha) * 8;
  const text = `第 ${engine.level} 关`;
  setFont(ctx, 800, clamp(layout.fieldSize * 0.045, 15, 22));
  const width = Math.max(120, ctx.measureText(text).width + 48);
  ctx.globalAlpha = alpha;
  fillRoundRect(ctx, cx - width / 2, y - 23, width, 46, 18, 'rgba(6, 18, 30, 0.92)');
  ctx.strokeStyle = 'rgba(253, 186, 116, 0.6)';
  ctx.lineWidth = 1;
  roundRectPath(ctx, cx - width / 2, y - 23, width, 46, 18);
  ctx.stroke();
  ctx.fillStyle = '#fde68a';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, cx, y - 6);
  setFont(ctx, 600, 9);
  ctx.fillStyle = 'rgba(148, 163, 184, 0.95)';
  ctx.fillText('车流加速', cx, y + 12);
  ctx.globalAlpha = 1;
  ctx.textAlign = 'left';
}

export function drawScene(
  ctx: CanvasRenderingContext2D,
  layout: StreetLayout,
  engine: StreetHopperEngine,
  state: StreetVisualState,
): void {
  ctx.setTransform(layout.dpr, 0, 0, layout.dpr, 0, 0);
  ctx.clearRect(0, 0, layout.w, layout.h);
  drawBackground(ctx, layout);
  drawField(ctx, layout, engine, state);
  drawOverlay(ctx, layout, engine, state);
  drawHud(ctx, layout, engine, state);
  drawLevelBanner(ctx, layout, engine, state);
}

export function directionFromKey(key: string): Direction | null {
  switch (key) {
    case 'arrowup':
    case 'w':
      return 'up';
    case 'arrowdown':
    case 's':
      return 'down';
    case 'arrowleft':
    case 'a':
      return 'left';
    case 'arrowright':
    case 'd':
      return 'right';
    default:
      return null;
  }
}

export function directionFromVector(dx: number, dy: number): Direction | null {
  if (Math.abs(dx) < 1e-6 && Math.abs(dy) < 1e-6) return null;
  if (Math.abs(dx) > Math.abs(dy)) return dx > 0 ? 'right' : 'left';
  return dy > 0 ? 'down' : 'up';
}
