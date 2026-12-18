/**
 * 对称画板（symmetry-draw）— Canvas 2D 渲染器。
 *
 * 所有函数只操作传入的 2D 上下文与归一化笔画数据，不在模块加载时接触 DOM。
 * 主画布的像素尺寸就是正方形边长 size：原点在画布中心，半边长 half = size / 2，
 * 归一化坐标 (x, y) 映射到 (half + x·half, half + y·half)。
 */
import {
  BRUSH_SIZES,
  SYMMETRY_MODES,
  SYMMETRY_TRANSFORMS,
  transformPoint,
  type Point,
  type Stroke,
  type SymmetryModeId,
  type Transform,
} from './engine';

export type ThemeName = 'dark' | 'light';

/** 把一条笔画的点按变换映射到画布坐标（归一化仍为 [-1, 1] 附近的中心坐标系）。 */
function mapPoints(points: readonly Point[], transform: Transform): Point[] {
  const mapped: Point[] = new Array(points.length);
  for (let i = 0; i < points.length; i += 1) {
    mapped[i] = transformPoint(transform, points[i]);
  }
  return mapped;
}

/**
 * 沿一串点描出平滑路径：相邻采样点的中点作为二次贝塞尔端点，采样点本身作为控制点，
 * 这样手指快速移动时也能得到圆润的线条。单点不产生路径（由调用方画圆点）。
 */
function tracePath(
  ctx: CanvasRenderingContext2D,
  points: readonly Point[],
  cx: number,
  cy: number,
  half: number,
): void {
  ctx.beginPath();
  if (points.length === 0) return;
  const first = points[0];
  ctx.moveTo(cx + first.x * half, cy + first.y * half);
  if (points.length === 1) return;
  if (points.length === 2) {
    const only = points[1];
    ctx.lineTo(cx + only.x * half, cy + only.y * half);
    return;
  }
  for (let i = 1; i < points.length - 1; i += 1) {
    const point = points[i];
    const next = points[i + 1];
    const midX = cx + (point.x + next.x) * 0.5 * half;
    const midY = cy + (point.y + next.y) * 0.5 * half;
    ctx.quadraticCurveTo(cx + point.x * half, cy + point.y * half, midX, midY);
  }
  const last = points[points.length - 1];
  ctx.quadraticCurveTo(
    cx + last.x * half,
    cy + last.y * half,
    cx + last.x * half,
    cy + last.y * half,
  );
}

function fillDot(
  ctx: CanvasRenderingContext2D,
  point: Point,
  cx: number,
  cy: number,
  half: number,
  radius: number,
): void {
  ctx.beginPath();
  ctx.arc(cx + point.x * half, cy + point.y * half, Math.max(0.6, radius), 0, Math.PI * 2);
  ctx.fill();
}

/**
 * 画出一笔（按笔画自身记录的对称模式展开全部副本）：
 * - 墨水笔：先以更宽的低透明度描边画柔光外晕，再画实心笔芯；
 * - 橡皮擦：使用 destination-out 擦除下层像素，保留画布背景透明。
 */
export function drawStroke(ctx: CanvasRenderingContext2D, stroke: Stroke, size: number): void {
  if (size <= 0 || stroke.points.length === 0) return;
  const half = size / 2;
  const cx = half;
  const cy = half;
  const sizeDef = BRUSH_SIZES[stroke.size];
  if (!sizeDef) return;
  const widthPx = Math.max(1, sizeDef.width * half);
  const transforms = SYMMETRY_TRANSFORMS[stroke.mode];
  if (!transforms) return;

  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  if (stroke.tool === 'eraser') {
    ctx.globalCompositeOperation = 'destination-out';
    ctx.globalAlpha = 1;
    ctx.strokeStyle = '#000000';
    ctx.fillStyle = '#000000';
    ctx.lineWidth = widthPx;
    for (const transform of transforms) {
      const mapped = mapPoints(stroke.points, transform);
      if (mapped.length === 1) {
        fillDot(ctx, mapped[0], cx, cy, half, widthPx / 2);
      } else {
        tracePath(ctx, mapped, cx, cy, half);
        ctx.stroke();
      }
    }
    ctx.restore();
    return;
  }

  ctx.globalCompositeOperation = 'source-over';
  for (const transform of transforms) {
    const mapped = mapPoints(stroke.points, transform);
    // 柔光外晕
    ctx.globalAlpha = 0.16;
    ctx.strokeStyle = stroke.color;
    ctx.fillStyle = stroke.color;
    ctx.lineWidth = widthPx * 2.4;
    if (mapped.length === 1) {
      fillDot(ctx, mapped[0], cx, cy, half, (widthPx * 2.4) / 2);
    } else {
      tracePath(ctx, mapped, cx, cy, half);
      ctx.stroke();
    }
    // 实心笔芯
    ctx.globalAlpha = 0.96;
    ctx.lineWidth = widthPx;
    if (mapped.length === 1) {
      fillDot(ctx, mapped[0], cx, cy, half, widthPx / 2);
    } else {
      tracePath(ctx, mapped, cx, cy, half);
      ctx.stroke();
    }
  }
  ctx.restore();
}

/** 清空上下文并依次画出全部已提交笔画（橡皮擦按顺序作用于更早的笔迹）。 */
export function renderArtwork(
  ctx: CanvasRenderingContext2D,
  strokes: readonly Stroke[],
  size: number,
): void {
  if (size <= 0) return;
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalCompositeOperation = 'source-over';
  ctx.globalAlpha = 1;
  ctx.clearRect(0, 0, size, size);
  for (const stroke of strokes) drawStroke(ctx, stroke, size);
  ctx.restore();
}

/**
 * 绘制低透明度的对称参考线（不进入导出图）：
 * 镜像模式画中轴；旋转模式画全部镜面轴与两道同心辅助圆。
 */
export function drawGuides(
  ctx: CanvasRenderingContext2D,
  size: number,
  mode: SymmetryModeId,
  theme: ThemeName,
): void {
  if (size <= 0) return;
  const def = SYMMETRY_MODES[mode];
  if (!def) return;
  const cx = size / 2;
  const cy = size / 2;
  const half = size / 2;

  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalCompositeOperation = 'source-over';
  ctx.globalAlpha = 1;
  ctx.strokeStyle = theme === 'dark' ? 'rgba(199, 210, 254, 0.085)' : 'rgba(51, 65, 85, 0.085)';
  ctx.lineWidth = Math.max(1, size * 0.0018);
  ctx.beginPath();

  if (mode === 'mirror-x') {
    ctx.moveTo(cx, 0);
    ctx.lineTo(cx, size);
  } else if (mode === 'mirror-y') {
    ctx.moveTo(0, cy);
    ctx.lineTo(size, cy);
  } else if (mode === 'quad') {
    ctx.moveTo(cx, 0);
    ctx.lineTo(cx, size);
    ctx.moveTo(0, cy);
    ctx.lineTo(size, cy);
  } else {
    const fold = def.rotationFold;
    const radius = half * 0.985;
    for (let i = 0; i < fold; i += 1) {
      const angle = (Math.PI * i) / fold;
      const dx = Math.cos(angle) * radius;
      const dy = Math.sin(angle) * radius;
      ctx.moveTo(cx - dx, cy - dy);
      ctx.lineTo(cx + dx, cy + dy);
    }
  }
  ctx.stroke();

  if (mode === 'snowflake' || mode === 'kaleido') {
    ctx.setLineDash([size * 0.012, size * 0.016]);
    ctx.beginPath();
    ctx.arc(cx, cy, half * 0.92, 0, Math.PI * 2);
    ctx.moveTo(cx + half * 0.55, cy);
    ctx.arc(cx, cy, half * 0.55, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);
  }
  ctx.restore();
}

/** 绘制不透明的画板背景（导出 PNG 时使用）；屏幕上的背景由 CSS 渐变与点阵呈现。 */
export function drawBoardBackground(
  ctx: CanvasRenderingContext2D,
  size: number,
  theme: ThemeName,
): void {
  if (size <= 0) return;
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalCompositeOperation = 'source-over';
  ctx.globalAlpha = 1;

  const gradient = ctx.createRadialGradient(
    size * 0.5,
    size * 0.42,
    size * 0.04,
    size * 0.5,
    size * 0.5,
    size * 0.78,
  );
  if (theme === 'dark') {
    gradient.addColorStop(0, '#16204a');
    gradient.addColorStop(0.55, '#0e1636');
    gradient.addColorStop(1, '#080d20');
  } else {
    gradient.addColorStop(0, '#fffefb');
    gradient.addColorStop(0.6, '#f7f4ec');
    gradient.addColorStop(1, '#ece7db');
  }
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, size, size);

  // 点阵纸纹：与屏幕上画板的 CSS 点阵保持同一密度（每边 36 格）。
  const spacing = size / 36;
  const dotRadius = Math.max(1, size * 0.0016);
  ctx.fillStyle = theme === 'dark' ? 'rgba(165, 180, 252, 0.16)' : 'rgba(30, 41, 59, 0.10)';
  ctx.beginPath();
  for (let x = spacing / 2; x < size; x += spacing) {
    for (let y = spacing / 2; y < size; y += spacing) {
      ctx.moveTo(x + dotRadius, y);
      ctx.arc(x, y, dotRadius, 0, Math.PI * 2);
    }
  }
  ctx.fill();
  ctx.restore();
}
