import { COLS, EMPTY, RED, ROWS, YELLOW, type Board, type Player, type Position } from './engine';

const TAU = Math.PI * 2;

export interface BoardMetrics {
  width: number;
  height: number;
  /** Padding between the canvas edge and the board panel. */
  pad: number;
  cell: number;
  /** Square cell size (disc radius derives from it), so discs never look squashed. */
  boardX: number;
  boardY: number;
  boardW: number;
  boardH: number;
  radius: number;
}

export function boardMetrics(width: number, height: number): BoardMetrics {
  const safeWidth = Math.max(1, width);
  const safeHeight = Math.max(1, height);
  const pad = Math.max(5, Math.min(safeWidth, safeHeight) * 0.035);
  const cell = Math.max(1, Math.min((safeWidth - pad * 2) / COLS, (safeHeight - pad * 2) / ROWS));
  const boardW = cell * COLS;
  const boardH = cell * ROWS;
  return {
    width: safeWidth,
    height: safeHeight,
    pad,
    cell,
    boardX: (safeWidth - boardW) / 2,
    boardY: (safeHeight - boardH) / 2,
    boardW,
    boardH,
    radius: cell * 0.42,
  };
}

export function cellCenter(
  row: number,
  col: number,
  width: number,
  height: number,
): { x: number; y: number } {
  const metrics = boardMetrics(width, height);
  return {
    x: metrics.boardX + (col + 0.5) * metrics.cell,
    y: metrics.boardY + (row + 0.5) * metrics.cell,
  };
}

/** Maps canvas-local coordinates to a column, or null outside the board. */
export function columnAtPoint(x: number, y: number, width: number, height: number): number | null {
  if (!Number.isFinite(x) || !Number.isFinite(y) || width <= 0 || height <= 0) return null;
  const metrics = boardMetrics(width, height);
  if (
    x < metrics.boardX ||
    x >= metrics.boardX + metrics.boardW ||
    y < metrics.boardY ||
    y >= metrics.boardY + metrics.boardH
  ) {
    return null;
  }
  const col = Math.floor((x - metrics.boardX) / metrics.cell);
  return Math.min(COLS - 1, Math.max(0, col));
}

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

function drawBackground(ctx: CanvasRenderingContext2D, metrics: BoardMetrics): void {
  const { width, height, boardX, boardY, boardW, boardH } = metrics;
  ctx.clearRect(0, 0, width, height);

  const backdrop = ctx.createLinearGradient(0, 0, width, height);
  backdrop.addColorStop(0, '#0a1328');
  backdrop.addColorStop(0.55, '#0c1a35');
  backdrop.addColorStop(1, '#121b3a');
  ctx.fillStyle = backdrop;
  ctx.fillRect(0, 0, width, height);

  // Soft glow behind the board.
  const glow = ctx.createRadialGradient(
    width * 0.5,
    height * 0.4,
    metrics.cell,
    width * 0.5,
    height * 0.5,
    Math.max(width, height) * 0.72,
  );
  glow.addColorStop(0, 'rgba(59, 130, 246, 0.2)');
  glow.addColorStop(0.55, 'rgba(37, 99, 235, 0.05)');
  glow.addColorStop(1, 'rgba(2, 6, 20, 0.35)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, width, height);

  const radius = Math.max(8, metrics.cell * 0.28);
  const frameX = boardX - metrics.cell * 0.13;
  const frameY = boardY - metrics.cell * 0.13;
  const frameW = boardW + metrics.cell * 0.26;
  const frameH = boardH + metrics.cell * 0.26;

  ctx.save();
  roundRectPath(ctx, frameX, frameY, frameW, frameH, radius * 1.25);
  ctx.shadowColor = 'rgba(0, 0, 0, 0.65)';
  ctx.shadowBlur = metrics.cell * 0.55;
  ctx.shadowOffsetY = metrics.cell * 0.18;
  const panel = ctx.createLinearGradient(frameX, frameY, frameX, frameY + frameH);
  panel.addColorStop(0, '#1d3a6b');
  panel.addColorStop(0.45, '#152b52');
  panel.addColorStop(1, '#0d1c3a');
  ctx.fillStyle = panel;
  ctx.fill();
  ctx.restore();

  // Frame highlight and inner bevel.
  ctx.save();
  roundRectPath(ctx, frameX + 1, frameY + 1, frameW - 2, frameH - 2, radius * 1.25);
  ctx.strokeStyle = 'rgba(147, 197, 253, 0.38)';
  ctx.lineWidth = Math.max(1, metrics.cell * 0.04);
  ctx.stroke();
  ctx.restore();

  ctx.save();
  roundRectPath(ctx, boardX - 1, boardY - 1, boardW + 2, boardH + 2, radius);
  ctx.strokeStyle = 'rgba(6, 14, 32, 0.65)';
  ctx.lineWidth = Math.max(1, metrics.cell * 0.07);
  ctx.stroke();
  ctx.restore();
}

function drawSlot(ctx: CanvasRenderingContext2D, x: number, y: number, radius: number): void {
  ctx.save();
  const hole = ctx.createRadialGradient(
    x - radius * 0.22,
    y - radius * 0.3,
    radius * 0.1,
    x,
    y,
    radius * 1.05,
  );
  hole.addColorStop(0, '#050b18');
  hole.addColorStop(0.65, '#081226');
  hole.addColorStop(1, '#0d1e3a');
  ctx.fillStyle = hole;
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, TAU);
  ctx.fill();

  // Bottom rim catches the light, top rim is in shadow.
  ctx.strokeStyle = 'rgba(96, 165, 250, 0.15)';
  ctx.lineWidth = Math.max(1, radius * 0.07);
  ctx.beginPath();
  ctx.arc(x, y + radius * 0.04, radius * 0.97, Math.PI * 0.15, Math.PI * 0.85);
  ctx.stroke();
  ctx.strokeStyle = 'rgba(2, 6, 18, 0.7)';
  ctx.beginPath();
  ctx.arc(x, y - radius * 0.04, radius * 0.97, Math.PI * 1.15, Math.PI * 1.85);
  ctx.stroke();
  ctx.restore();
}

function drawDisc(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  radius: number,
  player: Player,
  alpha = 1,
): void {
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.shadowColor = 'rgba(0, 0, 0, 0.55)';
  ctx.shadowBlur = radius * 0.45;
  ctx.shadowOffsetY = radius * 0.2;

  const gradient = ctx.createRadialGradient(
    x - radius * 0.34,
    y - radius * 0.4,
    radius * 0.08,
    x,
    y,
    radius * 1.05,
  );
  if (player === RED) {
    gradient.addColorStop(0, '#ffc4c4');
    gradient.addColorStop(0.25, '#fb5a72');
    gradient.addColorStop(0.62, '#e11d48');
    gradient.addColorStop(1, '#7c0f27');
  } else {
    gradient.addColorStop(0, '#fff8c9');
    gradient.addColorStop(0.28, '#fde047');
    gradient.addColorStop(0.64, '#f59e0b');
    gradient.addColorStop(1, '#92400e');
  }
  ctx.fillStyle = gradient;
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, TAU);
  ctx.fill();
  ctx.restore();

  ctx.save();
  ctx.globalAlpha = alpha;
  // Dark outer rim.
  ctx.strokeStyle = player === RED ? 'rgba(74, 6, 24, 0.9)' : 'rgba(105, 55, 5, 0.9)';
  ctx.lineWidth = Math.max(1, radius * 0.09);
  ctx.beginPath();
  ctx.arc(x, y, radius * 0.96, 0, TAU);
  ctx.stroke();

  // Classic pressed inner ring.
  ctx.strokeStyle = player === RED ? 'rgba(255, 205, 210, 0.34)' : 'rgba(255, 248, 201, 0.42)';
  ctx.lineWidth = Math.max(0.8, radius * 0.055);
  ctx.beginPath();
  ctx.arc(x, y, radius * 0.72, 0, TAU);
  ctx.stroke();

  // Glossy highlight.
  const gloss = ctx.createLinearGradient(x, y - radius, x, y + radius * 0.2);
  gloss.addColorStop(0, 'rgba(255, 255, 255, 0.55)');
  gloss.addColorStop(1, 'rgba(255, 255, 255, 0)');
  ctx.fillStyle = gloss;
  ctx.beginPath();
  ctx.ellipse(x - radius * 0.08, y - radius * 0.42, radius * 0.56, radius * 0.3, 0, 0, TAU);
  ctx.fill();
  ctx.restore();
}

function drawColumnHover(
  ctx: CanvasRenderingContext2D,
  metrics: BoardMetrics,
  column: number,
  full: boolean,
): void {
  const { boardX, boardY, cell, boardH } = metrics;
  const x = boardX + column * cell;
  ctx.save();
  roundRectPath(ctx, x + cell * 0.045, boardY, cell - cell * 0.09, boardH, cell * 0.2);
  const band = ctx.createLinearGradient(0, boardY, 0, boardY + boardH);
  if (full) {
    band.addColorStop(0, 'rgba(248, 113, 113, 0.16)');
    band.addColorStop(1, 'rgba(248, 113, 113, 0.04)');
  } else {
    band.addColorStop(0, 'rgba(226, 242, 255, 0.17)');
    band.addColorStop(1, 'rgba(226, 242, 255, 0.03)');
  }
  ctx.fillStyle = band;
  ctx.fill();
  ctx.strokeStyle = full ? 'rgba(248, 113, 113, 0.35)' : 'rgba(191, 219, 254, 0.36)';
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.restore();

  // Small chevron above the column, kept inside the canvas padding.
  const cx = boardX + (column + 0.5) * cell;
  const top = Math.max(0, boardY - cell * 0.18);
  ctx.save();
  ctx.fillStyle = full ? 'rgba(248, 113, 113, 0.85)' : 'rgba(191, 219, 254, 0.9)';
  ctx.beginPath();
  ctx.moveTo(cx - cell * 0.13, top);
  ctx.lineTo(cx + cell * 0.13, top);
  ctx.lineTo(cx, top + cell * 0.12);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

export interface DropState {
  row: number;
  col: number;
  player: Player;
  /** 0 at release, 1 when settled. */
  progress: number;
}

export interface InvalidState {
  column: number;
  /** 0–1 fading flash. */
  progress: number;
}

export interface DrawOptions {
  width: number;
  height: number;
  board: Board;
  lastMove: Position | null;
  winLine: readonly Position[];
  previewColumn: number | null;
  previewPlayer: Player | null;
  dropping: DropState | null;
  invalid: InvalidState | null;
  winPulse: number;
}

export function drawBoard(ctx: CanvasRenderingContext2D, options: DrawOptions): void {
  const { width, height, board, lastMove, winLine, previewColumn, previewPlayer } = options;
  const metrics = boardMetrics(width, height);
  const { boardX, boardY, cell, boardH, radius } = metrics;

  drawBackground(ctx, metrics);

  // Empty slots first, then occupying discs, so rims read correctly.
  for (let row = 0; row < ROWS; row += 1) {
    for (let col = 0; col < COLS; col += 1) {
      const x = boardX + (col + 0.5) * cell;
      const y = boardY + (row + 0.5) * cell;
      drawSlot(ctx, x, y, radius);
    }
  }

  const dropping = options.dropping;
  const droppingIndex = dropping ? dropping.row * COLS + dropping.col : -1;

  for (let row = 0; row < ROWS; row += 1) {
    for (let col = 0; col < COLS; col += 1) {
      const value = board[row]![col]!;
      if (value === EMPTY) continue;
      if (row * COLS + col === droppingIndex) continue;
      drawDisc(ctx, boardX + (col + 0.5) * cell, boardY + (row + 0.5) * cell, radius, value);
    }
  }

  if (dropping) {
    const progress = Math.max(0, Math.min(1, dropping.progress));
    // Ease out with a tiny settle at the end.
    const eased = 1 - Math.pow(1 - progress, 3);
    const targetY = boardY + (dropping.row + 0.5) * cell;
    const startY = boardY - cell * 0.55;
    const y = startY + (targetY - startY) * eased;
    drawDisc(ctx, boardX + (dropping.col + 0.5) * cell, y, radius, dropping.player);
    if (progress >= 0.92) {
      const settle = (progress - 0.92) / 0.08;
      ctx.save();
      ctx.globalAlpha = (1 - settle) * 0.5;
      ctx.strokeStyle = '#e0f2fe';
      ctx.lineWidth = Math.max(1, radius * 0.1);
      ctx.beginPath();
      ctx.arc(boardX + (dropping.col + 0.5) * cell, targetY, radius * (1 + settle * 0.55), 0, TAU);
      ctx.stroke();
      ctx.restore();
    }
  }

  const fullColumn =
    previewColumn !== null && previewColumn >= 0 && previewColumn < COLS
      ? board[0]![previewColumn] !== EMPTY
      : false;
  if (previewColumn !== null) {
    drawColumnHover(ctx, metrics, previewColumn, fullColumn);
  }

  // Ghost disc at the landing row.
  if (previewColumn !== null && previewPlayer !== null && !fullColumn && dropping === null) {
    let row = ROWS - 1;
    while (row >= 0 && board[row]![previewColumn] !== EMPTY) row -= 1;
    if (row >= 0) {
      drawDisc(
        ctx,
        boardX + (previewColumn + 0.5) * cell,
        boardY + (row + 0.5) * cell,
        radius,
        previewPlayer,
        0.34,
      );
    }
  }

  // Last-move marker.
  if (lastMove && board[lastMove.row]?.[lastMove.col] !== EMPTY) {
    const x = boardX + (lastMove.col + 0.5) * cell;
    const y = boardY + (lastMove.row + 0.5) * cell;
    ctx.save();
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.92)';
    ctx.lineWidth = Math.max(1.2, radius * 0.09);
    ctx.beginPath();
    ctx.arc(x, y, radius * 0.24, 0, TAU);
    ctx.stroke();
    ctx.fillStyle = 'rgba(15, 23, 42, 0.55)';
    ctx.beginPath();
    ctx.arc(x, y, radius * 0.14, 0, TAU);
    ctx.fill();
    ctx.restore();
  }

  // Winning connection and rings.
  if (winLine.length >= 4) {
    const first = winLine[0]!;
    const last = winLine[winLine.length - 1]!;
    const startX = boardX + (first.col + 0.5) * cell;
    const startY = boardY + (first.row + 0.5) * cell;
    const endX = boardX + (last.col + 0.5) * cell;
    const endY = boardY + (last.row + 0.5) * cell;

    ctx.save();
    ctx.strokeStyle = `rgba(253, 224, 71, ${0.6 + options.winPulse * 0.3})`;
    ctx.lineWidth = Math.max(2, cell * 0.1);
    ctx.lineCap = 'round';
    ctx.shadowColor = 'rgba(253, 224, 71, 0.95)';
    ctx.shadowBlur = cell * (0.4 + options.winPulse * 0.35);
    ctx.beginPath();
    ctx.moveTo(startX, startY);
    ctx.lineTo(endX, endY);
    ctx.stroke();
    ctx.restore();

    for (const position of winLine) {
      const x = boardX + (position.col + 0.5) * cell;
      const y = boardY + (position.row + 0.5) * cell;
      ctx.save();
      ctx.strokeStyle = 'rgba(120, 53, 15, 0.75)';
      ctx.lineWidth = Math.max(2, radius * 0.28);
      ctx.beginPath();
      ctx.arc(x, y, radius * 0.98, 0, TAU);
      ctx.stroke();
      ctx.strokeStyle = `rgba(253, 224, 71, ${0.85 + options.winPulse * 0.15})`;
      ctx.lineWidth = Math.max(1.5, radius * 0.16);
      ctx.shadowColor = 'rgba(253, 224, 71, 0.9)';
      ctx.shadowBlur = cell * (0.25 + options.winPulse * 0.3);
      ctx.beginPath();
      ctx.arc(x, y, radius * 0.98, 0, TAU);
      ctx.stroke();
      ctx.restore();
    }
  }

  // Invalid column flash.
  const invalid = options.invalid;
  if (invalid && invalid.progress >= 0 && invalid.progress < 1) {
    const alpha = Math.sin(Math.min(1, invalid.progress) * Math.PI) * 0.34;
    const x = boardX + invalid.column * cell;
    ctx.save();
    roundRectPath(ctx, x + cell * 0.06, boardY, cell - cell * 0.12, boardH, cell * 0.2);
    ctx.fillStyle = `rgba(248, 113, 113, ${alpha})`;
    ctx.fill();
    ctx.strokeStyle = `rgba(248, 113, 113, ${alpha * 2.4})`;
    ctx.lineWidth = Math.max(1.5, cell * 0.05);
    ctx.stroke();
    ctx.restore();
  }
}

/** Exported for tests: the visual accent colours of each side. */
export const DISC_COLORS: Record<Player, string> = {
  [RED]: '#e11d48',
  [YELLOW]: '#f59e0b',
};
