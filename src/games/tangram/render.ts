/**
 * 七巧板 Canvas 2D 绘制层（只在浏览器里调用）。
 * 规则、状态与判定都在 engine.ts，这里只负责把局面画得清楚、好看。
 */
import {
  BOARD_HEIGHT,
  BOARD_WIDTH,
  PIECE_IDS,
  PIECE_KINDS,
  evaluateBoard,
  getLevel,
  getTarget,
  piecePolygon,
  polygonCentroid,
  type GameState,
  type PieceId,
  type Placement,
  type Point,
} from './engine';

export interface BoardLayout {
  scale: number;
  offX: number;
  offY: number;
}

/** 棋盘底板在 14×11 逻辑格之外留出的边距（格），避免贴边的拼块压到圆角。 */
export const BOARD_PAD = 0.42;

export function computeLayout(width: number, height: number): BoardLayout {
  const safeW = Math.max(1, width);
  const safeH = Math.max(1, height);
  const scale = Math.min(
    safeW / (BOARD_WIDTH + BOARD_PAD * 2),
    safeH / (BOARD_HEIGHT + BOARD_PAD * 2),
  );
  return {
    scale,
    offX: (safeW - scale * BOARD_WIDTH) / 2,
    offY: (safeH - scale * BOARD_HEIGHT) / 2,
  };
}

export function layoutPoint(layout: BoardLayout, point: Point): Point {
  return {
    x: layout.offX + point.x * layout.scale,
    y: layout.offY + point.y * layout.scale,
  };
}

export function layoutToLattice(layout: BoardLayout, px: number, py: number): Point {
  return {
    x: (px - layout.offX) / layout.scale,
    y: (py - layout.offY) / layout.scale,
  };
}

export interface PieceSkin {
  light: string;
  base: string;
  deep: string;
  edge: string;
}

export const PIECE_SKINS: Readonly<Record<PieceId, PieceSkin>> = {
  L1: { light: '#ffc4bf', base: '#ff7d75', deep: '#df4f4c', edge: '#6d1c1b' },
  L2: { light: '#ffe1b5', base: '#ffab52', deep: '#df7f22', edge: '#6f3607' },
  M: { light: '#fff4c2', base: '#ffe066', deep: '#e1b11c', edge: '#65500a' },
  S1: { light: '#cbf9d1', base: '#8ee69c', deep: '#47b963', edge: '#16522b' },
  S2: { light: '#b8ddff', base: '#57b0f7', deep: '#2180d3', edge: '#0d3b67' },
  SQ: { light: '#dfd3ff', base: '#b59bfd', deep: '#8362d9', edge: '#392978' },
  P: { light: '#ffd2e0', base: '#f988ae', deep: '#d34b7e', edge: '#741b42' },
};

export interface DragVisual {
  pieceId: PieceId;
  /** 自按下起的浮点位移（格）。 */
  dx: number;
  dy: number;
  /** 是否已超过拖动阈值（超过后拼块跟随指针并显示落点预览）。 */
  moved: boolean;
  candidate: Placement;
  valid: boolean;
  seated: boolean;
  overlaps: PieceId[];
}

export interface HintVisual {
  pieceId: PieceId;
  placement: Placement;
  placed: boolean;
}

export interface SceneOptions {
  state: GameState;
  drag: DragVisual | null;
  hint: HintVisual | null;
  flashIds: readonly PieceId[];
  showSolution: boolean;
}

const FONT_STACK = 'system-ui, "PingFang SC", "Microsoft YaHei", "Noto Sans SC", sans-serif';

function tracePolygon(ctx: CanvasRenderingContext2D, points: readonly Point[]): void {
  ctx.beginPath();
  for (let index = 0; index < points.length; index += 1) {
    const point = points[index];
    if (index === 0) ctx.moveTo(point.x, point.y);
    else ctx.lineTo(point.x, point.y);
  }
  ctx.closePath();
}

function toScreen(points: readonly Point[], layout: BoardLayout): Point[] {
  return points.map((point) => ({
    x: layout.offX + point.x * layout.scale,
    y: layout.offY + point.y * layout.scale,
  }));
}

function insetPoints(points: readonly Point[], factor: number): Point[] {
  const center = polygonCentroid(points);
  return points.map((point) => ({
    x: center.x + (point.x - center.x) * factor,
    y: center.y + (point.y - center.y) * factor,
  }));
}

interface PieceDrawOptions {
  lifted: boolean;
  selected: boolean;
  seated: boolean;
  flash: boolean;
  alert: boolean;
}

function drawPiece(
  ctx: CanvasRenderingContext2D,
  layout: BoardLayout,
  polygon: readonly Point[],
  skin: PieceSkin,
  options: PieceDrawOptions,
): void {
  const screen = toScreen(polygon, layout);
  const scale = layout.scale;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const point of screen) {
    if (point.x < minX) minX = point.x;
    if (point.y < minY) minY = point.y;
    if (point.x > maxX) maxX = point.x;
    if (point.y > maxY) maxY = point.y;
  }

  ctx.save();
  if (options.lifted) {
    ctx.shadowColor = 'rgba(0, 0, 0, 0.55)';
    ctx.shadowBlur = scale * (options.selected ? 1.1 : 0.65);
    ctx.shadowOffsetY = scale * (options.selected ? 0.45 : 0.22);
  }
  tracePolygon(ctx, screen);
  const gradient = ctx.createLinearGradient(minX, minY, maxX, maxY);
  gradient.addColorStop(0, skin.light);
  gradient.addColorStop(0.46, skin.base);
  gradient.addColorStop(1, skin.deep);
  ctx.fillStyle = gradient;
  ctx.fill();
  ctx.restore();

  ctx.save();
  tracePolygon(ctx, screen);
  ctx.lineJoin = 'round';
  ctx.lineWidth = Math.max(1.4, scale * 0.085);
  ctx.strokeStyle = skin.edge;
  ctx.stroke();

  if (scale > 11) {
    tracePolygon(ctx, toScreen(insetPoints(polygon, 0.74), layout));
    ctx.lineWidth = Math.max(1, scale * 0.045);
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.42)';
    ctx.stroke();
  }

  // 已就位：重心处的小对勾徽章
  if (options.seated) {
    const center = polygonCentroid(polygon);
    const cx = layout.offX + center.x * scale;
    const cy = layout.offY + center.y * scale;
    const radius = Math.max(5.2, Math.min(scale * 0.36, 12));
    ctx.beginPath();
    ctx.arc(cx, cy, radius, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(8, 17, 25, 0.66)';
    ctx.fill();
    ctx.lineWidth = Math.max(1.2, radius * 0.16);
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.88)';
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(cx - radius * 0.42, cy + radius * 0.03);
    ctx.lineTo(cx - radius * 0.1, cy + radius * 0.34);
    ctx.lineTo(cx + radius * 0.46, cy - radius * 0.3);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.lineWidth = Math.max(1.6, radius * 0.27);
    ctx.strokeStyle = '#ffffff';
    ctx.stroke();
  }

  // 选中：白色描边 + 外发光
  if (options.selected) {
    tracePolygon(ctx, screen);
    ctx.lineJoin = 'round';
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.2)';
    ctx.lineWidth = Math.max(5, scale * 0.34);
    ctx.stroke();
    tracePolygon(ctx, screen);
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.95)';
    ctx.lineWidth = Math.max(2, scale * 0.1);
    ctx.stroke();
  }

  // 非法落点涉及本块 / 操作失败闪烁：红色提示
  if (options.flash || options.alert) {
    tracePolygon(ctx, screen);
    ctx.fillStyle = options.flash ? 'rgba(248, 113, 113, 0.32)' : 'rgba(248, 113, 113, 0.14)';
    ctx.fill();
    ctx.strokeStyle = options.flash ? '#fecaca' : '#fca5a5';
    ctx.lineWidth = Math.max(2, scale * 0.1);
    ctx.stroke();
  }
  ctx.restore();
}

/** 把整个棋盘场景画到 canvas 上（按 DPR 缩放，坐标用 CSS 像素）。 */
export function drawScene(
  canvas: HTMLCanvasElement,
  width: number,
  height: number,
  options: SceneOptions,
): void {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
  const pixelWidth = Math.max(1, Math.round(width * dpr));
  const pixelHeight = Math.max(1, Math.round(height * dpr));
  if (canvas.width !== pixelWidth) canvas.width = pixelWidth;
  if (canvas.height !== pixelHeight) canvas.height = pixelHeight;

  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, width, height);

  const layout = computeLayout(width, height);
  const { state, drag, hint } = options;
  const scale = layout.scale;
  const boardX = layout.offX;
  const boardY = layout.offY;
  const boardW = BOARD_WIDTH * scale;
  const boardH = BOARD_HEIGHT * scale;
  const boardEval = evaluateBoard(state);
  const target = getTarget(state.levelId);
  const flashSet = new Set(options.flashIds);
  const alertSet = new Set<PieceId>(drag && drag.moved && !drag.valid ? drag.overlaps : []);

  // ---- 棋盘底板（比逻辑格多留一圈边距，贴边拼块不会压到圆角） ----
  ctx.save();
  const pad = BOARD_PAD * scale;
  const boardPath = new Path2D();
  boardPath.roundRect(
    boardX - pad,
    boardY - pad,
    boardW + pad * 2,
    boardH + pad * 2,
    Math.max(8, scale * 0.55),
  );
  const boardGradient = ctx.createLinearGradient(boardX, boardY, boardX, boardY + boardH);
  boardGradient.addColorStop(0, '#132531');
  boardGradient.addColorStop(0.55, '#0e1c26');
  boardGradient.addColorStop(1, '#09141c');
  ctx.fillStyle = boardGradient;
  ctx.fill(boardPath);
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = 'rgba(148, 197, 204, 0.2)';
  ctx.stroke(boardPath);

  // 托盘底色
  ctx.save();
  ctx.clip(boardPath);
  ctx.fillStyle = 'rgba(255, 255, 255, 0.028)';
  ctx.fillRect(boardX, boardY + 8 * scale, boardW, 3 * scale);
  ctx.restore();

  // 格点
  ctx.fillStyle = 'rgba(190, 230, 228, 0.13)';
  const dotRadius = Math.max(0.6, Math.min(1.4, scale * 0.055));
  for (let gx = 0; gx <= BOARD_WIDTH; gx += 1) {
    for (let gy = 0; gy <= BOARD_HEIGHT; gy += 1) {
      ctx.beginPath();
      ctx.arc(boardX + gx * scale, boardY + gy * scale, dotRadius, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // 托盘分隔线与小标签
  ctx.save();
  ctx.setLineDash([Math.max(4, scale * 0.28), Math.max(4, scale * 0.28)]);
  ctx.strokeStyle = 'rgba(186, 230, 228, 0.2)';
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  ctx.moveTo(boardX + scale * 0.35, boardY + 8 * scale);
  ctx.lineTo(boardX + boardW - scale * 0.35, boardY + 8 * scale);
  ctx.stroke();
  ctx.restore();
  ctx.save();
  ctx.font = `600 ${Math.max(9, Math.min(12, scale * 0.42))}px ${FONT_STACK}`;
  ctx.textAlign = 'right';
  ctx.textBaseline = 'bottom';
  ctx.fillStyle = 'rgba(186, 230, 228, 0.36)';
  ctx.fillText('拼块托盘', boardX + boardW - scale * 0.32, boardY + boardH - scale * 0.28);
  ctx.restore();

  // ---- 目标剪影 ----
  ctx.save();
  const silhouettePath = new Path2D();
  for (const loop of target.outline) {
    loop.forEach((point, index) => {
      const sx = boardX + point.x * scale;
      const sy = boardY + point.y * scale;
      if (index === 0) silhouettePath.moveTo(sx, sy);
      else silhouettePath.lineTo(sx, sy);
    });
    silhouettePath.closePath();
  }
  ctx.fillStyle = 'rgba(255, 236, 200, 0.13)';
  ctx.fill(silhouettePath, 'evenodd');
  ctx.lineJoin = 'round';
  ctx.strokeStyle = 'rgba(255, 214, 150, 0.16)';
  ctx.lineWidth = Math.max(6, scale * 0.36);
  ctx.stroke(silhouettePath);
  ctx.strokeStyle = 'rgba(255, 238, 208, 0.85)';
  ctx.lineWidth = Math.max(1.6, scale * 0.075);
  ctx.stroke(silhouettePath);
  ctx.restore();

  // 参考分割线（设置开启时）
  if (options.showSolution) {
    const level = getLevel(state.levelId);
    ctx.save();
    ctx.setLineDash([Math.max(3, scale * 0.2), Math.max(3, scale * 0.18)]);
    ctx.strokeStyle = 'rgba(255, 238, 208, 0.42)';
    ctx.lineWidth = 1.2;
    for (const id of PIECE_IDS) {
      const polygon = piecePolygon(PIECE_KINDS[id], level.reference[id]);
      tracePolygon(ctx, toScreen(polygon, layout));
      ctx.stroke();
    }
    ctx.restore();
  }

  // ---- 拼块 ----
  const selected = state.selected;
  const dragId = drag && drag.moved ? drag.pieceId : null;
  const drawOne = (id: PieceId, extra?: { dx: number; dy: number; dragging: boolean }) => {
    const kind = PIECE_KINDS[id];
    const dx = extra?.dx ?? 0;
    const dy = extra?.dy ?? 0;
    const polygon = piecePolygon(kind, state.pieces[id]).map((point) => ({
      x: point.x + dx,
      y: point.y + dy,
    }));
    const isSelected = id === selected && !extra?.dragging;
    const seated = boardEval.pieces[id].seated && !extra?.dragging;
    drawPiece(ctx, layout, polygon, PIECE_SKINS[id], {
      lifted: isSelected || Boolean(extra?.dragging),
      selected: isSelected,
      seated,
      flash: flashSet.has(id) && !extra?.dragging,
      alert: alertSet.has(id) && !extra?.dragging,
    });
  };

  for (const id of PIECE_IDS) {
    if (id === selected || id === dragId) continue;
    drawOne(id);
  }
  if (selected && selected !== dragId) drawOne(selected);

  // ---- 提示高亮 ----
  if (hint) {
    const polygon = piecePolygon(PIECE_KINDS[hint.pieceId], hint.placement);
    ctx.save();
    tracePolygon(ctx, toScreen(polygon, layout));
    ctx.fillStyle = 'rgba(255, 209, 102, 0.2)';
    ctx.fill();
    ctx.setLineDash([Math.max(5, scale * 0.3), Math.max(4, scale * 0.24)]);
    ctx.lineWidth = Math.max(2, scale * 0.1);
    ctx.strokeStyle = hint.placed ? '#ffe08a' : '#ffd166';
    ctx.stroke();
    ctx.restore();
  }

  // ---- 拖动落点预览与正在拖动的拼块 ----
  if (drag && drag.moved) {
    drawOne(drag.pieceId, { dx: drag.dx, dy: drag.dy, dragging: true });
    // 落点预览画在拖动拼块之上，即使两者重合也能清楚看到绿 / 红判定
    const candidatePolygon = piecePolygon(PIECE_KINDS[drag.pieceId], drag.candidate);
    ctx.save();
    tracePolygon(ctx, toScreen(candidatePolygon, layout));
    ctx.fillStyle = drag.valid
      ? drag.seated
        ? 'rgba(134, 239, 172, 0.34)'
        : 'rgba(134, 239, 172, 0.16)'
      : 'rgba(248, 113, 113, 0.3)';
    ctx.fill();
    ctx.lineWidth = Math.max(2.2, scale * 0.12);
    ctx.lineJoin = 'round';
    ctx.strokeStyle = drag.valid ? '#86efac' : '#fca5a5';
    if (!drag.valid) ctx.setLineDash([Math.max(5, scale * 0.28), Math.max(4, scale * 0.22)]);
    ctx.stroke();
    ctx.restore();
  }
}

/** 7 块拼块的迷你多边形（24×24 viewBox），用于底部选择按钮与封面。 */
export const PIECE_CHIP_POLYGONS: Readonly<Record<PieceId, readonly Point[]>> = {
  L1: [
    { x: 2, y: 20 },
    { x: 22, y: 20 },
    { x: 12, y: 5 },
  ],
  L2: [
    { x: 2, y: 20 },
    { x: 22, y: 20 },
    { x: 12, y: 5 },
  ],
  M: [
    { x: 4, y: 5 },
    { x: 20, y: 5 },
    { x: 4, y: 21 },
  ],
  S1: [
    { x: 3, y: 16 },
    { x: 21, y: 16 },
    { x: 12, y: 8 },
  ],
  S2: [
    { x: 3, y: 16 },
    { x: 21, y: 16 },
    { x: 12, y: 8 },
  ],
  SQ: [
    { x: 12, y: 3 },
    { x: 21, y: 12 },
    { x: 12, y: 21 },
    { x: 3, y: 12 },
  ],
  P: [
    { x: 7, y: 6 },
    { x: 21, y: 6 },
    { x: 17, y: 18 },
    { x: 3, y: 18 },
  ],
};

export function chipPolygonPoints(id: PieceId): string {
  return PIECE_CHIP_POLYGONS[id].map((point) => `${point.x},${point.y}`).join(' ');
}

/** 关卡缩略剪影：把轮廓点串映射到 0..w × 0..h 的 viewBox。 */
export function thumbnailPolygons(
  outline: readonly (readonly Point[])[],
  width = 64,
  height = 44,
): string[] {
  const points = outline.flat();
  if (points.length === 0) return [];
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const point of points) {
    if (point.x < minX) minX = point.x;
    if (point.y < minY) minY = point.y;
    if (point.x > maxX) maxX = point.x;
    if (point.y > maxY) maxY = point.y;
  }
  const pad = 4;
  const scale = Math.min((width - pad * 2) / (maxX - minX), (height - pad * 2) / (maxY - minY));
  const offX = (width - scale * (maxX - minX)) / 2 - minX * scale;
  const offY = (height - scale * (maxY - minY)) / 2 - minY * scale;
  return outline.map((loop) =>
    loop
      .map(
        (point) => `${(offX + point.x * scale).toFixed(2)},${(offY + point.y * scale).toFixed(2)}`,
      )
      .join(' '),
  );
}
