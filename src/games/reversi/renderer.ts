/**
 * Canvas 2D renderer for Reversi. Pure drawing helpers take an existing context and a CSS
 * pixel size, so the same code works on any DPR; the caller owns the canvas lifecycle.
 */

import { BLACK, BOARD_SIZE, EMPTY, WHITE, type Board, type Player, type Position } from './engine';

export const PLACE_DURATION_MS = 220;
export const FLIP_DURATION_MS = 260;
export const FLIP_STAGGER_MS = 26;
export const INVALID_DURATION_MS = 420;
export const BOARD_PADDING_RATIO = 0.055;

const TAU = Math.PI * 2;

export interface BoardMetrics {
  /** Outer padding that leaves room for coordinate labels. */
  padding: number;
  /** Side length of one square cell. */
  cell: number;
}

export function boardMetrics(size: number): BoardMetrics {
  const padding = size * BOARD_PADDING_RATIO;
  return { padding, cell: (size - padding * 2) / BOARD_SIZE };
}

export function cellCenter(position: Position, size: number): { x: number; y: number } {
  const { padding, cell } = boardMetrics(size);
  return {
    x: padding + (position.col + 0.5) * cell,
    y: padding + (position.row + 0.5) * cell,
  };
}

/** Maps canvas-local CSS coordinates to a board cell, or null outside the board. */
export function pixelToCell(x: number, y: number, size: number): Position | null {
  if (!Number.isFinite(x) || !Number.isFinite(y) || size <= 0) return null;
  const { padding, cell } = boardMetrics(size);
  if (x < padding || y < padding || x >= size - padding || y >= size - padding) return null;
  const col = Math.min(BOARD_SIZE - 1, Math.max(0, Math.floor((x - padding) / cell)));
  const row = Math.min(BOARD_SIZE - 1, Math.max(0, Math.floor((y - padding) / cell)));
  return { row, col };
}

/** Rounded-rectangle path helper shared by the board frame, cells and highlight rings. */
function roundRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
  radius: number,
): void {
  const r = Math.min(radius, width / 2, height / 2);
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + width, y, x + width, y + height, r);
  ctx.arcTo(x + width, y + height, x, y + height, r);
  ctx.arcTo(x, y + height, x, y, r);
  ctx.arcTo(x, y, x + width, y, r);
  ctx.closePath();
}

function clamp01(value: number): number {
  return Math.max(0, Math.min(1, value));
}

function drawBoardSurface(ctx: CanvasRenderingContext2D, size: number): void {
  const radius = size * 0.045;
  ctx.save();
  roundRectPath(ctx, 0, 0, size, size, radius);
  ctx.clip();

  const base = ctx.createLinearGradient(0, 0, size, size);
  base.addColorStop(0, '#15564a');
  base.addColorStop(0.48, '#0e4038');
  base.addColorStop(1, '#082922');
  ctx.fillStyle = base;
  ctx.fillRect(0, 0, size, size);

  // Faint diagonal grain keeps the felt from reading as a flat colour.
  const cell = size / BOARD_SIZE;
  ctx.strokeStyle = 'rgba(190, 242, 220, 0.045)';
  ctx.lineWidth = Math.max(0.6, cell * 0.025);
  for (let offset = -size; offset < size * 2; offset += cell * 0.85) {
    ctx.beginPath();
    ctx.moveTo(offset, 0);
    ctx.lineTo(offset + size, size);
    ctx.stroke();
  }

  const sheen = ctx.createRadialGradient(
    size * 0.4,
    size * 0.28,
    size * 0.04,
    size * 0.5,
    size * 0.5,
    size * 0.82,
  );
  sheen.addColorStop(0, 'rgba(214, 255, 241, 0.16)');
  sheen.addColorStop(0.55, 'rgba(214, 255, 241, 0)');
  sheen.addColorStop(1, 'rgba(1, 12, 10, 0.38)');
  ctx.fillStyle = sheen;
  ctx.fillRect(0, 0, size, size);
  ctx.restore();

  ctx.save();
  roundRectPath(ctx, 0.75, 0.75, size - 1.5, size - 1.5, radius);
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = 'rgba(226, 255, 245, 0.22)';
  ctx.stroke();
  ctx.restore();
}

function drawCells(ctx: CanvasRenderingContext2D, size: number): void {
  const { padding, cell } = boardMetrics(size);
  const gap = Math.max(1, cell * 0.05);
  const radius = Math.max(3, cell * 0.16);

  for (let row = 0; row < BOARD_SIZE; row += 1) {
    for (let col = 0; col < BOARD_SIZE; col += 1) {
      const x = padding + col * cell + gap / 2;
      const y = padding + row * cell + gap / 2;
      ctx.fillStyle =
        (row + col) % 2 === 0 ? 'rgba(236, 255, 247, 0.055)' : 'rgba(2, 18, 14, 0.10)';
      roundRectPath(ctx, x, y, cell - gap, cell - gap, radius);
      ctx.fill();
    }
  }

  // Outer rule around the playable area.
  ctx.save();
  roundRectPath(
    ctx,
    padding - gap * 1.4,
    padding - gap * 1.4,
    cell * BOARD_SIZE + gap * 2.8,
    cell * BOARD_SIZE + gap * 2.8,
    radius * 1.6,
  );
  ctx.lineWidth = Math.max(1, cell * 0.035);
  ctx.strokeStyle = 'rgba(203, 255, 235, 0.16)';
  ctx.stroke();
  ctx.restore();
}

function drawCoordinates(ctx: CanvasRenderingContext2D, size: number): void {
  if (size < 230) return;
  const { padding, cell } = boardMetrics(size);
  const fontSize = Math.max(7, Math.min(11, size * 0.027));
  ctx.save();
  ctx.fillStyle = 'rgba(203, 232, 222, 0.42)';
  ctx.font = `600 ${fontSize}px system-ui, sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  for (let col = 0; col < BOARD_SIZE; col += 1) {
    ctx.fillText(String.fromCharCode(65 + col), padding + (col + 0.5) * cell, padding * 0.5);
  }
  ctx.textAlign = 'center';
  for (let row = 0; row < BOARD_SIZE; row += 1) {
    ctx.fillText(String(row + 1), padding * 0.5, padding + (row + 0.5) * cell);
  }
  ctx.restore();
}

function drawDisc(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  radius: number,
  player: Player,
  alpha = 1,
  scaleX = 1,
): void {
  if (radius <= 0 || scaleX <= 0) return;
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.translate(x, y);
  ctx.scale(scaleX, 1);

  ctx.shadowColor = 'rgba(0, 0, 0, 0.55)';
  ctx.shadowBlur = radius * 0.55;
  ctx.shadowOffsetY = radius * 0.18;
  ctx.beginPath();
  ctx.arc(0, 0, radius, 0, TAU);

  const gradient = ctx.createRadialGradient(
    -radius * 0.36,
    -radius * 0.4,
    radius * 0.08,
    0,
    0,
    radius * 1.08,
  );
  if (player === BLACK) {
    gradient.addColorStop(0, '#6f7f92');
    gradient.addColorStop(0.22, '#2a3441');
    gradient.addColorStop(0.62, '#0c1219');
    gradient.addColorStop(1, '#010305');
  } else {
    gradient.addColorStop(0, '#ffffff');
    gradient.addColorStop(0.42, '#f7f9fc');
    gradient.addColorStop(0.8, '#dbe3ec');
    gradient.addColorStop(1, '#a6b4c4');
  }
  ctx.fillStyle = gradient;
  ctx.fill();

  ctx.shadowColor = 'transparent';
  ctx.shadowBlur = 0;
  ctx.shadowOffsetY = 0;

  // Outer rim.
  ctx.lineWidth = Math.max(0.7, radius * 0.055);
  ctx.strokeStyle = player === BLACK ? 'rgba(203, 232, 255, 0.22)' : 'rgba(255, 255, 255, 0.9)';
  ctx.beginPath();
  ctx.arc(0, 0, radius * 0.94, 0, TAU);
  ctx.stroke();

  // Subtle inner groove.
  ctx.globalAlpha = alpha * 0.35;
  ctx.strokeStyle = player === BLACK ? 'rgba(255, 255, 255, 0.16)' : 'rgba(100, 116, 139, 0.35)';
  ctx.lineWidth = Math.max(0.6, radius * 0.04);
  ctx.beginPath();
  ctx.arc(0, 0, radius * 0.7, 0, TAU);
  ctx.stroke();

  // Gloss.
  ctx.globalAlpha = alpha * (player === BLACK ? 0.34 : 0.7);
  ctx.fillStyle = '#ffffff';
  ctx.beginPath();
  ctx.ellipse(-radius * 0.32, -radius * 0.42, radius * 0.34, radius * 0.2, -Math.PI / 4, 0, TAU);
  ctx.fill();
  ctx.restore();
}

function drawLegalHints(
  ctx: CanvasRenderingContext2D,
  size: number,
  legal: readonly Position[],
  player: Player,
): void {
  const { cell } = boardMetrics(size);
  const radius = cell * 0.28;
  for (const position of legal) {
    const { x, y } = cellCenter(position, size);
    ctx.save();
    ctx.globalAlpha = 0.62;
    ctx.fillStyle = player === BLACK ? 'rgba(15, 23, 42, 0.55)' : 'rgba(248, 250, 252, 0.6)';
    ctx.strokeStyle = player === BLACK ? 'rgba(226, 232, 240, 0.75)' : 'rgba(255, 255, 255, 0.9)';
    ctx.lineWidth = Math.max(0.8, cell * 0.035);
    ctx.beginPath();
    ctx.arc(x, y, radius, 0, TAU);
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }
}

function drawRipple(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  radius: number,
  progress: number,
): void {
  ctx.save();
  ctx.globalAlpha = clamp01(1 - progress) * 0.6;
  ctx.strokeStyle = '#d1fae5';
  ctx.lineWidth = Math.max(1, radius * 0.12);
  ctx.beginPath();
  ctx.arc(x, y, radius * (1 + progress * 0.85), 0, TAU);
  ctx.stroke();
  ctx.restore();
}

function drawLastMoveMarker(ctx: CanvasRenderingContext2D, size: number, position: Position): void {
  const { x, y } = cellCenter(position, size);
  const { cell } = boardMetrics(size);
  const radius = cell * 0.13;
  ctx.save();
  ctx.fillStyle = '#fbbf24';
  ctx.strokeStyle = 'rgba(12, 18, 28, 0.75)';
  ctx.lineWidth = Math.max(1, cell * 0.03);
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, TAU);
  ctx.fill();
  ctx.stroke();
  ctx.restore();
}

function drawCursor(ctx: CanvasRenderingContext2D, size: number, position: Position): void {
  const { padding, cell } = boardMetrics(size);
  const inset = Math.max(1.5, cell * 0.06);
  const x = padding + position.col * cell + inset;
  const y = padding + position.row * cell + inset;
  const side = cell - inset * 2;
  ctx.save();
  ctx.strokeStyle = 'rgba(251, 191, 36, 0.95)';
  ctx.lineWidth = Math.max(1.5, cell * 0.055);
  ctx.shadowColor = 'rgba(251, 191, 36, 0.55)';
  ctx.shadowBlur = cell * 0.3;
  roundRectPath(ctx, x, y, side, side, Math.max(4, cell * 0.18));
  ctx.stroke();
  ctx.restore();
}

function drawInvalid(
  ctx: CanvasRenderingContext2D,
  size: number,
  flash: InvalidFlash,
  progress: number,
): void {
  const { padding, cell } = boardMetrics(size);
  const inset = Math.max(1.5, cell * 0.06);
  const x = padding + flash.col * cell + inset;
  const y = padding + flash.row * cell + inset;
  const side = cell - inset * 2;
  ctx.save();
  ctx.globalAlpha = clamp01(1 - progress) * 0.9;
  ctx.fillStyle = 'rgba(248, 113, 113, 0.22)';
  roundRectPath(ctx, x, y, side, side, Math.max(4, cell * 0.18));
  ctx.fill();
  ctx.strokeStyle = 'rgba(248, 113, 113, 0.95)';
  ctx.lineWidth = Math.max(1.5, cell * 0.06);
  ctx.stroke();
  ctx.restore();
}

export interface PlaceAnimation {
  row: number;
  col: number;
  player: Player;
  start: number;
}

export interface FlipAnimation {
  row: number;
  col: number;
  from: Player;
  to: Player;
  start: number;
  /** Extra delay in ms so a long capture flips like a wave. */
  delay: number;
}

export interface InvalidFlash {
  row: number;
  col: number;
  start: number;
}

export interface DrawOptions {
  size: number;
  board: Board;
  lastMove: Position | null;
  legal: readonly Position[];
  /** Colour to draw legal-move dots for, or null to hide them. */
  hintPlayer: Player | null;
  hover: Position | null;
  hoverPlayer: Player | null;
  cursor: Position | null;
  place: PlaceAnimation | null;
  flips: readonly FlipAnimation[];
  invalid: InvalidFlash | null;
  now: number;
  reducedMotion: boolean;
}

export function drawBoard(ctx: CanvasRenderingContext2D, options: DrawOptions): void {
  const { size, board, lastMove, legal, hintPlayer, hover, hoverPlayer, cursor, now } = options;
  const { cell } = boardMetrics(size);
  const radius = cell * 0.42;

  ctx.clearRect(0, 0, size, size);
  drawBoardSurface(ctx, size);
  drawCells(ctx, size);
  drawCoordinates(ctx, size);

  const place = options.reducedMotion ? null : options.place;
  const flips = options.reducedMotion ? [] : options.flips;
  const invalid =
    !options.reducedMotion && options.invalid
      ? { flash: options.invalid, progress: (now - options.invalid.start) / INVALID_DURATION_MS }
      : null;

  // Legal-move dots sit under the discs.
  if (hintPlayer) drawLegalHints(ctx, size, legal, hintPlayer);

  const flipByIndex = new Map<number, FlipAnimation>();
  for (const flip of flips) flipByIndex.set(flip.row * BOARD_SIZE + flip.col, flip);

  const hoverIndex = hover ? hover.row * BOARD_SIZE + hover.col : -1;

  for (let row = 0; row < BOARD_SIZE; row += 1) {
    const line = board[row]!;
    for (let col = 0; col < BOARD_SIZE; col += 1) {
      const value = line[col]!;
      const index = row * BOARD_SIZE + col;
      const { x, y } = cellCenter({ row, col }, size);

      if (value === EMPTY) {
        if (hover && hoverPlayer && index === hoverIndex) {
          // Ghost disc previews the colour that would be placed.
          drawDisc(ctx, x, y, radius, hoverPlayer, 0.34, 1);
        }
        continue;
      }

      const flip = flipByIndex.get(index);
      if (flip) {
        const progress = clamp01((now - flip.start - flip.delay) / FLIP_DURATION_MS);
        const scaleX = Math.max(0.06, Math.abs(Math.cos(Math.PI * progress)));
        drawDisc(ctx, x, y, radius, progress < 0.5 ? flip.from : flip.to, 1, scaleX);
        continue;
      }

      if (place && place.row === row && place.col === col) {
        const progress = clamp01((now - place.start) / PLACE_DURATION_MS);
        const eased = 1 - Math.pow(1 - progress, 3);
        drawDisc(ctx, x, y, radius * (0.6 + 0.4 * eased), value, 0.35 + 0.65 * eased, 1);
        if (progress < 1) drawRipple(ctx, x, y, radius, progress);
        continue;
      }

      drawDisc(ctx, x, y, radius, value, 1, 1);
    }
  }

  if (lastMove) {
    const value = board[lastMove.row]?.[lastMove.col];
    if (value === BLACK || value === WHITE) {
      drawLastMoveMarker(ctx, size, lastMove);
    }
  }

  if (cursor) drawCursor(ctx, size, cursor);
  if (invalid) drawInvalid(ctx, size, invalid.flash, invalid.progress);
}
