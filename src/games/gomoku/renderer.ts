import { BLACK, BOARD_SIZE, EMPTY, type Board, type Player, type Position } from './engine';

/** Star points (0-indexed): four corners at (3,3)/(3,11)/(11,3)/(11,11) plus the centre. */
export const STAR_POINTS: readonly Position[] = [
  { row: 3, col: 3 },
  { row: 3, col: 11 },
  { row: 7, col: 7 },
  { row: 11, col: 3 },
  { row: 11, col: 11 },
];

const TAU = Math.PI * 2;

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

export function stoneRadius(size: number): number {
  return (size / BOARD_SIZE) * 0.44;
}

/** Top-left of the square board in CSS pixels. */
export function positionToPixel(pos: Position, size: number): { x: number; y: number } {
  const cell = size / BOARD_SIZE;
  return { x: (pos.col + 0.5) * cell, y: (pos.row + 0.5) * cell };
}

/** Maps local canvas CSS coordinates (0..size) to the nearest board intersection. */
export function pixelToPosition(x: number, y: number, size: number): Position | null {
  if (!Number.isFinite(x) || !Number.isFinite(y) || size <= 0) return null;
  if (x < 0 || y < 0 || x >= size || y >= size) return null;
  const cell = size / BOARD_SIZE;
  const row = Math.min(BOARD_SIZE - 1, Math.max(0, Math.floor(y / cell)));
  const col = Math.min(BOARD_SIZE - 1, Math.max(0, Math.floor(x / cell)));
  return { row, col };
}

function drawWoodBackground(ctx: CanvasRenderingContext2D, size: number): void {
  const radius = size * 0.035;
  ctx.save();
  roundRectPath(ctx, 0, 0, size, size, radius);
  ctx.clip();

  const base = ctx.createLinearGradient(0, 0, size, size);
  base.addColorStop(0, '#ecc389');
  base.addColorStop(0.48, '#dcaa66');
  base.addColorStop(1, '#c48c49');
  ctx.fillStyle = base;
  ctx.fillRect(0, 0, size, size);

  // Subtle plank bands running horizontally.
  const planks = 6;
  for (let i = 0; i < planks; i += 1) {
    const top = (i / planks) * size;
    const height = size / planks;
    ctx.fillStyle = i % 2 === 0 ? 'rgba(255, 236, 200, 0.07)' : 'rgba(96, 56, 18, 0.05)';
    ctx.fillRect(0, top, size, height);
  }

  // Procedural wavy grain lines (deterministic, no images).
  const cell = size / BOARD_SIZE;
  const lines = 26;
  for (let i = 0; i < lines; i += 1) {
    const baseY = ((i + 0.5) / lines) * size;
    ctx.beginPath();
    const steps = 28;
    for (let s = 0; s <= steps; s += 1) {
      const x = (s / steps) * size;
      const t = (s / steps) * Math.PI * 2;
      const y =
        baseY +
        Math.sin(t * (1.1 + (i % 3) * 0.35) + i * 1.7) * cell * 0.3 +
        Math.sin(t * 3.1 + i * 0.9) * cell * 0.08;
      if (s === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.strokeStyle = i % 3 === 0 ? 'rgba(255, 242, 214, 0.12)' : 'rgba(104, 60, 20, 0.085)';
    ctx.lineWidth = Math.max(0.6, cell * 0.04);
    ctx.stroke();
  }

  // Lighter centre sheen and darkened edges for depth.
  const sheen = ctx.createRadialGradient(
    size * 0.42,
    size * 0.36,
    size * 0.05,
    size * 0.5,
    size * 0.5,
    size * 0.75,
  );
  sheen.addColorStop(0, 'rgba(255, 246, 224, 0.22)');
  sheen.addColorStop(0.55, 'rgba(255, 246, 224, 0)');
  sheen.addColorStop(1, 'rgba(70, 38, 10, 0.22)');
  ctx.fillStyle = sheen;
  ctx.fillRect(0, 0, size, size);
  ctx.restore();

  // Frame edge.
  ctx.save();
  roundRectPath(ctx, 0.75, 0.75, size - 1.5, size - 1.5, radius);
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = 'rgba(255, 244, 220, 0.35)';
  ctx.stroke();
  ctx.restore();
}

function drawGrid(ctx: CanvasRenderingContext2D, size: number): void {
  const cell = size / BOARD_SIZE;
  const start = cell * 0.5;
  const end = size - cell * 0.5;
  const lineWidth = Math.max(1, cell * 0.04);

  ctx.save();
  ctx.strokeStyle = 'rgba(66, 40, 15, 0.82)';
  ctx.lineWidth = lineWidth;
  ctx.lineCap = 'square';
  ctx.beginPath();
  for (let i = 0; i < BOARD_SIZE; i += 1) {
    const pos = start + i * cell;
    ctx.moveTo(start, pos);
    ctx.lineTo(end, pos);
    ctx.moveTo(pos, start);
    ctx.lineTo(pos, end);
  }
  ctx.stroke();

  // Thicker outer frame line.
  ctx.lineWidth = lineWidth * 1.9;
  ctx.strokeRect(start, start, end - start, end - start);
  ctx.restore();

  // Star points.
  ctx.save();
  ctx.fillStyle = 'rgba(58, 34, 12, 0.9)';
  for (const point of STAR_POINTS) {
    const { x, y } = positionToPixel(point, size);
    ctx.beginPath();
    ctx.arc(x, y, Math.max(1.6, cell * 0.1), 0, TAU);
    ctx.fill();
  }
  ctx.restore();
}

function drawStone(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  radius: number,
  player: Player,
  alpha = 1,
): void {
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.shadowColor = 'rgba(20, 12, 4, 0.42)';
  ctx.shadowBlur = radius * 0.5;
  ctx.shadowOffsetY = radius * 0.22;
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, TAU);

  const gradient = ctx.createRadialGradient(
    x - radius * 0.34,
    y - radius * 0.38,
    radius * 0.08,
    x,
    y,
    radius * 1.08,
  );
  if (player === BLACK) {
    gradient.addColorStop(0, '#8d97a8');
    gradient.addColorStop(0.22, '#454d5c');
    gradient.addColorStop(0.62, '#171b24');
    gradient.addColorStop(1, '#04060a');
  } else {
    gradient.addColorStop(0, '#ffffff');
    gradient.addColorStop(0.45, '#f6f8fb');
    gradient.addColorStop(0.82, '#d5dde8');
    gradient.addColorStop(1, '#98a8bd');
  }
  ctx.fillStyle = gradient;
  ctx.fill();
  ctx.restore();

  // Rim and glossy highlight.
  ctx.save();
  ctx.globalAlpha = alpha * (player === BLACK ? 0.45 : 0.75);
  ctx.strokeStyle = player === BLACK ? 'rgba(255, 255, 255, 0.16)' : 'rgba(255, 255, 255, 0.85)';
  ctx.lineWidth = Math.max(0.8, radius * 0.06);
  ctx.beginPath();
  ctx.arc(x, y, radius * 0.96, 0, TAU);
  ctx.stroke();

  ctx.globalAlpha = alpha * (player === BLACK ? 0.32 : 0.7);
  ctx.fillStyle = '#ffffff';
  ctx.beginPath();
  ctx.ellipse(
    x - radius * 0.32,
    y - radius * 0.4,
    radius * 0.32,
    radius * 0.2,
    -Math.PI / 4,
    0,
    TAU,
  );
  ctx.fill();
  ctx.restore();
}

export interface DrawOptions {
  size: number;
  board: Board;
  lastMove: Position | null;
  winLine: readonly Position[];
  hover: Position | null;
  hoverPlayer: Player | null;
  placing: { row: number; col: number; progress: number } | null;
  winPulse: number;
}

export function drawBoard(ctx: CanvasRenderingContext2D, options: DrawOptions): void {
  const { size, board, lastMove, winLine, hover, hoverPlayer, placing, winPulse } = options;
  const cell = size / BOARD_SIZE;
  const radius = cell * 0.44;

  ctx.clearRect(0, 0, size, size);
  drawWoodBackground(ctx, size);
  drawGrid(ctx, size);

  // Placed stones.
  for (let row = 0; row < BOARD_SIZE; row += 1) {
    const line = board[row]!;
    for (let col = 0; col < BOARD_SIZE; col += 1) {
      const value = line[col]!;
      if (value === EMPTY) continue;
      const { x, y } = positionToPixel({ row, col }, size);
      const isPlacing =
        placing !== null && placing.progress < 1 && placing.row === row && placing.col === col;
      if (isPlacing && placing !== null) {
        const progress = Math.max(0, Math.min(1, placing.progress));
        const eased = 1 - Math.pow(1 - progress, 3);
        const scale = 0.55 + 0.45 * eased;
        drawStone(ctx, x, y, radius * scale, value, Math.min(1, 0.35 + progress * 2));
        // Soft landing ripple.
        ctx.save();
        ctx.globalAlpha = (1 - progress) * 0.5;
        ctx.strokeStyle = '#fff7e0';
        ctx.lineWidth = Math.max(1, cell * 0.06);
        ctx.beginPath();
        ctx.arc(x, y, radius * (1 + progress * 0.75), 0, TAU);
        ctx.stroke();
        ctx.restore();
      } else {
        drawStone(ctx, x, y, radius, value);
      }
    }
  }

  // Last-move marker.
  if (lastMove && board[lastMove.row]?.[lastMove.col] !== EMPTY) {
    const { x, y } = positionToPixel(lastMove, size);
    ctx.save();
    ctx.fillStyle = '#fb923c';
    ctx.strokeStyle = 'rgba(255, 250, 235, 0.9)';
    ctx.lineWidth = Math.max(1, radius * 0.07);
    ctx.beginPath();
    ctx.arc(x, y, radius * 0.2, 0, TAU);
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }

  // Hover preview (desktop pointer).
  if (
    hover &&
    hoverPlayer !== null &&
    board[hover.row]?.[hover.col] === EMPTY &&
    placing === null
  ) {
    const { x, y } = positionToPixel(hover, size);
    drawStone(ctx, x, y, radius, hoverPlayer, 0.42);
  }

  // Winning line highlight.
  if (winLine.length >= 2) {
    const first = positionToPixel(winLine[0]!, size);
    const last = positionToPixel(winLine[winLine.length - 1]!, size);
    ctx.save();
    ctx.lineCap = 'round';
    ctx.strokeStyle = `rgba(251, 191, 36, ${0.55 + winPulse * 0.3})`;
    ctx.lineWidth = Math.max(2, cell * 0.13);
    ctx.shadowColor = 'rgba(253, 224, 71, 0.95)';
    ctx.shadowBlur = cell * (0.4 + winPulse * 0.35);
    ctx.beginPath();
    ctx.moveTo(first.x, first.y);
    ctx.lineTo(last.x, last.y);
    ctx.stroke();
    ctx.restore();

    for (const cellPos of winLine) {
      const { x, y } = positionToPixel(cellPos, size);
      ctx.save();
      ctx.strokeStyle = 'rgba(120, 53, 15, 0.8)';
      ctx.lineWidth = Math.max(2, radius * 0.3);
      ctx.beginPath();
      ctx.arc(x, y, radius * 0.95, 0, TAU);
      ctx.stroke();

      ctx.strokeStyle = `rgba(253, 224, 71, ${0.85 + winPulse * 0.15})`;
      ctx.lineWidth = Math.max(1.5, radius * 0.17);
      ctx.shadowColor = 'rgba(253, 224, 71, 0.95)';
      ctx.shadowBlur = cell * (0.25 + winPulse * 0.3);
      ctx.beginPath();
      ctx.arc(x, y, radius * 0.95, 0, TAU);
      ctx.stroke();
      ctx.restore();
    }
  }
}
