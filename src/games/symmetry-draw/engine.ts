/**
 * 对称画板（symmetry-draw）— 纯规则引擎。
 *
 * 画板是一块以原点为中心的归一化正方形：x、y ∈ [-1, 1]（-1 / 1 对应画布边缘）。
 * 玩家画下的一笔由若干采样点组成，渲染时会按当前对称模式把每个点映射成多份
 * （镜像轴或旋转 + 镜像的二面体群），从而形成左右镜像、四向、雪花、万花筒图案。
 *
 * 本文件只包含确定性的纯函数：对称变换、笔画插值与简化、撤销 / 重做文档栈、
 * 调色板 / 笔刷 / 设置清洗、统计累计、持久化编码与清洗。不访问 DOM、不读时钟、
 * 不调用 sound。
 */

export const GAME_ID = 'symmetry-draw';

/** 存储键（实际写入 `mini-games:symmetry-draw:<key>`）。 */
export const SETTINGS_KEY = 'settings';
export const STATS_KEY = 'stats';
export const ARTWORK_KEY = 'artwork';

export const ARTWORK_VERSION = 1;

// ---------------------------------------------------------------------------------------
// 坐标、笔画与持久化上限
// ---------------------------------------------------------------------------------------

/** 归一化画板坐标范围：[-BOARD_LIMIT, BOARD_LIMIT]。 */
export const BOARD_LIMIT = 1;

/** 相邻采样点的最小间距（归一化坐标），过近的点会被忽略。 */
export const MIN_POINT_DISTANCE = 0.012;
/** 快速移动产生大跳变时，插值补点的最大步长。 */
export const MAX_STROKE_STEP = 0.09;
/** 单笔最多保留的采样点数。 */
export const MAX_STROKE_POINTS = 300;
/** 画布最多保留的笔画数，超出后丢弃最旧的笔画。 */
export const MAX_CANVAS_STROKES = 160;
/** 持久化坐标保留的小数位数。 */
export const PERSIST_POINT_DECIMALS = 3;
/** 单次写盘的最大序列化字符数，超出时从最旧的笔画开始裁剪。 */
export const MAX_PERSISTED_CHARS = 220_000;
/** 统计数值上限，避免损坏数据导致溢出。 */
export const MAX_STAT_VALUE = 9_999_999_999;
/** 导出 PNG 的边长（像素）。 */
export const EXPORT_SIZE = 1080;

// ---------------------------------------------------------------------------------------
// 对称模式与变换
// ---------------------------------------------------------------------------------------

export type SymmetryModeId = 'mirror-x' | 'mirror-y' | 'quad' | 'snowflake' | 'kaleido';
export type BrushSizeId = 'thin' | 'medium' | 'thick';
export type ToolId = 'pen' | 'eraser';

export interface Point {
  x: number;
  y: number;
}

/**
 * 二维正交变换（旋转 / 镜像），矩阵按列向量约定：
 * x' = a·x + b·y，y' = c·x + d·y。
 */
export interface Transform {
  readonly a: number;
  readonly b: number;
  readonly c: number;
  readonly d: number;
}

export interface SymmetryModeDef {
  readonly id: SymmetryModeId;
  readonly label: string;
  /** 简短说明（界面提示 / 无障碍标签）。 */
  readonly hint: string;
  /** 旋转重数（纯镜像模式为 1）。 */
  readonly rotationFold: number;
  /** 是否叠加镜像轴（二面体对称）。 */
  readonly mirrored: boolean;
  /** 单点经对称变换后的笔迹份数。 */
  readonly copies: number;
}

export const SYMMETRY_MODE_IDS: readonly SymmetryModeId[] = Object.freeze([
  'mirror-x',
  'mirror-y',
  'quad',
  'snowflake',
  'kaleido',
]);

export const SYMMETRY_MODES: Readonly<Record<SymmetryModeId, SymmetryModeDef>> = Object.freeze({
  'mirror-x': {
    id: 'mirror-x',
    label: '左右镜像',
    hint: '沿垂直中轴左右对称 · 2 重笔迹',
    rotationFold: 1,
    mirrored: false,
    copies: 2,
  },
  'mirror-y': {
    id: 'mirror-y',
    label: '上下镜像',
    hint: '沿水平中轴上下对称 · 2 重笔迹',
    rotationFold: 1,
    mirrored: false,
    copies: 2,
  },
  quad: {
    id: 'quad',
    label: '四向镜像',
    hint: '左右 + 上下四象限对称 · 4 重笔迹',
    rotationFold: 1,
    mirrored: false,
    copies: 4,
  },
  snowflake: {
    id: 'snowflake',
    label: '六角雪花',
    hint: '6 重旋转 + 镜像 · 12 重笔迹',
    rotationFold: 6,
    mirrored: true,
    copies: 12,
  },
  kaleido: {
    id: 'kaleido',
    label: '八角万花筒',
    hint: '8 重旋转 + 镜像 · 16 重笔迹',
    rotationFold: 8,
    mirrored: true,
    copies: 16,
  },
});

function snapTransformValue(value: number): number {
  const rounded = Math.round(value * 1e12) / 1e12;
  return Object.is(rounded, -0) ? 0 : rounded;
}

const IDENTITY: Transform = Object.freeze({ a: 1, b: 0, c: 0, d: 1 });

function rotationTransform(angle: number): Transform {
  const cos = snapTransformValue(Math.cos(angle));
  const sin = snapTransformValue(Math.sin(angle));
  return Object.freeze({ a: cos, b: snapTransformValue(-sin), c: sin, d: cos });
}

/** 与“关于水平轴（x 轴）反射”复合：y → -y，得到 t ∘ R。 */
function mirrorAcrossHorizontal(transform: Transform): Transform {
  return Object.freeze({
    a: transform.a,
    b: snapTransformValue(-transform.b),
    c: transform.c,
    d: snapTransformValue(-transform.d),
  });
}

function dihedralTransforms(fold: number): readonly Transform[] {
  const list: Transform[] = [];
  for (let i = 0; i < fold; i += 1) {
    list.push(rotationTransform((Math.PI * 2 * i) / fold));
  }
  for (let i = 0; i < fold; i += 1) {
    list.push(mirrorAcrossHorizontal(rotationTransform((Math.PI * 2 * i) / fold)));
  }
  return Object.freeze(list);
}

function buildTransforms(id: SymmetryModeId): readonly Transform[] {
  switch (id) {
    case 'mirror-x':
      return Object.freeze([IDENTITY, Object.freeze({ a: -1, b: 0, c: 0, d: 1 })]);
    case 'mirror-y':
      return Object.freeze([IDENTITY, Object.freeze({ a: 1, b: 0, c: 0, d: -1 })]);
    case 'quad':
      return Object.freeze([
        IDENTITY,
        Object.freeze({ a: -1, b: 0, c: 0, d: 1 }),
        Object.freeze({ a: 1, b: 0, c: 0, d: -1 }),
        Object.freeze({ a: -1, b: 0, c: 0, d: -1 }),
      ]);
    case 'snowflake':
      return dihedralTransforms(6);
    case 'kaleido':
      return dihedralTransforms(8);
    default:
      return Object.freeze([IDENTITY]);
  }
}

/** 每个对称模式的变换表；恒等变换始终在首位，份数与 SYMMETRY_MODES[id].copies 一致。 */
export const SYMMETRY_TRANSFORMS: Readonly<Record<SymmetryModeId, readonly Transform[]>> =
  Object.freeze({
    'mirror-x': buildTransforms('mirror-x'),
    'mirror-y': buildTransforms('mirror-y'),
    quad: buildTransforms('quad'),
    snowflake: buildTransforms('snowflake'),
    kaleido: buildTransforms('kaleido'),
  });

export function isSymmetryModeId(value: unknown): value is SymmetryModeId {
  return typeof value === 'string' && (SYMMETRY_MODE_IDS as readonly string[]).includes(value);
}

export function transformPoint(transform: Transform, point: Point): Point {
  return {
    x: snapTransformValue(transform.a * point.x + transform.b * point.y),
    y: snapTransformValue(transform.c * point.x + transform.d * point.y),
  };
}

/** 按模式返回一份笔画的全部对称副本（首个副本为原笔迹）。 */
export function symmetryPoints(mode: SymmetryModeId, points: readonly Point[]): Point[][] {
  const transforms = SYMMETRY_TRANSFORMS[mode];
  return transforms.map((transform) => points.map((point) => transformPoint(transform, point)));
}

/** 循环切换到相邻的对称模式；delta 为正向后、为负向前，越界自动回绕。 */
export function stepMode(current: SymmetryModeId, delta: number): SymmetryModeId {
  const list = SYMMETRY_MODE_IDS;
  const index = Math.max(0, list.indexOf(current));
  const step = Number.isFinite(delta) ? Math.trunc(delta) : 0;
  const next = (((index + step) % list.length) + list.length) % list.length;
  return list[next];
}

// ---------------------------------------------------------------------------------------
// 调色板与笔刷
// ---------------------------------------------------------------------------------------

export interface PaletteColor {
  readonly id: string;
  readonly name: string;
  /** 6 位十六进制颜色。 */
  readonly hex: string;
}

/** 8 色原创调色板，深色与浅色画布上都清晰可辨。 */
export const PALETTE: readonly PaletteColor[] = Object.freeze([
  { id: 'violet', name: '紫罗兰', hex: '#8b5cf6' },
  { id: 'cyan', name: '青碧', hex: '#06b6d4' },
  { id: 'emerald', name: '翡翠', hex: '#10b981' },
  { id: 'amber', name: '琥珀', hex: '#f59e0b' },
  { id: 'coral', name: '落日', hex: '#f97316' },
  { id: 'rose', name: '玫瑰', hex: '#f43f5e' },
  { id: 'pink', name: '樱粉', hex: '#ec4899' },
  { id: 'sky', name: '晴空', hex: '#3b82f6' },
]);

export const DEFAULT_COLOR = PALETTE[0].hex;

export function paletteColorByHex(hex: string): PaletteColor | undefined {
  return PALETTE.find((color) => color.hex === hex);
}

export function isPaletteColor(value: unknown): value is string {
  return typeof value === 'string' && PALETTE.some((color) => color.hex === value);
}

export interface BrushSizeDef {
  readonly id: BrushSizeId;
  readonly label: string;
  /** 线宽相对画布半边长（半幅）的比例。 */
  readonly width: number;
}

export const BRUSH_SIZE_IDS: readonly BrushSizeId[] = Object.freeze(['thin', 'medium', 'thick']);

export const BRUSH_SIZES: Readonly<Record<BrushSizeId, BrushSizeDef>> = Object.freeze({
  thin: { id: 'thin', label: '细', width: 0.022 },
  medium: { id: 'medium', label: '中', width: 0.05 },
  thick: { id: 'thick', label: '粗', width: 0.095 },
});

export function isBrushSizeId(value: unknown): value is BrushSizeId {
  return value === 'thin' || value === 'medium' || value === 'thick';
}

export function isToolId(value: unknown): value is ToolId {
  return value === 'pen' || value === 'eraser';
}

/** 在细 / 中 / 粗三档之间切换；越界时停在端点。 */
export function stepBrushSize(current: BrushSizeId, delta: number): BrushSizeId {
  const index = Math.max(0, BRUSH_SIZE_IDS.indexOf(current));
  const step = Number.isFinite(delta) ? Math.trunc(delta) : 0;
  const next = Math.min(BRUSH_SIZE_IDS.length - 1, Math.max(0, index + step));
  return BRUSH_SIZE_IDS[next];
}

// ---------------------------------------------------------------------------------------
// 设置
// ---------------------------------------------------------------------------------------

export interface SymmetrySettings {
  mode: SymmetryModeId;
  color: string;
  size: BrushSizeId;
  tool: ToolId;
}

export const DEFAULT_SETTINGS: Readonly<SymmetrySettings> = Object.freeze({
  mode: 'mirror-x',
  color: DEFAULT_COLOR,
  size: 'medium',
  tool: 'pen',
});

export function createDefaultSettings(): SymmetrySettings {
  return { ...DEFAULT_SETTINGS };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** 清洗持久化设置：非法字段回退到默认值，永远返回完整合法的设置对象。 */
export function sanitizeSettings(raw: unknown): SymmetrySettings {
  if (!isRecord(raw)) return createDefaultSettings();
  return {
    mode: isSymmetryModeId(raw.mode) ? raw.mode : DEFAULT_SETTINGS.mode,
    color: isPaletteColor(raw.color) ? raw.color : DEFAULT_SETTINGS.color,
    size: isBrushSizeId(raw.size) ? raw.size : DEFAULT_SETTINGS.size,
    tool: isToolId(raw.tool) ? raw.tool : DEFAULT_SETTINGS.tool,
  };
}

// ---------------------------------------------------------------------------------------
// 坐标与笔画点处理
// ---------------------------------------------------------------------------------------

export function clampBoardValue(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(BOARD_LIMIT, Math.max(-BOARD_LIMIT, value));
}

export function clampPoint(point: Point): Point {
  return { x: clampBoardValue(point.x), y: clampBoardValue(point.y) };
}

export function pointDistance(a: Point, b: Point): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

export function lerpPoint(a: Point, b: Point, t: number): Point {
  return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
}

export interface BoardRect {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}

/** 把指针的客户端坐标换算为归一化画板坐标（超出画布时钳制到边缘）。 */
export function clientToBoard(clientX: number, clientY: number, rect: BoardRect): Point {
  if (!(rect.width > 0) || !(rect.height > 0)) return { x: 0, y: 0 };
  return clampPoint({
    x: ((clientX - rect.left) / rect.width) * 2 - 1,
    y: ((clientY - rect.top) / rect.height) * 2 - 1,
  });
}

export interface AppendPointOptions {
  minDistance?: number;
  maxStep?: number;
  maxPoints?: number;
}

/**
 * 向当前笔画的采样点序列追加一个指针点（纯函数，返回新数组）：
 * - 非有限坐标或距离上个点小于 minDistance：忽略；
 * - 与上个点距离大于 maxStep：在两段之间线性插值补点，保证快速滑动时曲线平滑；
 * - 达到 maxPoints 后不再增加点数；
 * - 所有点都会被钳制在画板范围内。
 */
export function appendStrokePoint(
  points: readonly Point[],
  raw: Point,
  options: AppendPointOptions = {},
): Point[] {
  if (!Number.isFinite(raw.x) || !Number.isFinite(raw.y)) return [...points];
  const minDistance = Math.max(0, options.minDistance ?? MIN_POINT_DISTANCE);
  const maxStep = options.maxStep ?? MAX_STROKE_STEP;
  const maxPoints = Math.max(1, Math.floor(options.maxPoints ?? MAX_STROKE_POINTS));
  const next = clampPoint(raw);
  if (points.length === 0) return [next];
  if (points.length >= maxPoints) return [...points];

  const last = points[points.length - 1];
  const distance = pointDistance(last, next);
  if (distance === 0 || distance < minDistance) return [...points];

  if (maxStep > 0 && distance > maxStep) {
    const steps = Math.ceil(distance / maxStep);
    const inserted: Point[] = [];
    for (let i = 1; i < steps; i += 1) {
      inserted.push(lerpPoint(last, next, i / steps));
    }
    if (points.length + inserted.length + 1 <= maxPoints) {
      return [...points, ...inserted, next];
    }
    // 剩余容量不足以放下全部插值点时，直接追加终点，保证笔迹仍跟随指针。
  }
  if (points.length < maxPoints) return [...points, next];
  return [...points];
}

/**
 * 等距加密一条折线：每段超过 maxStep 时线性插值补点。
 * 结果最多包含 maxPoints 个点，达到上限后截断后续点。
 */
export function densifyStroke(
  points: readonly Point[],
  maxStep = MAX_STROKE_STEP,
  maxPoints = MAX_STROKE_POINTS,
): Point[] {
  if (points.length === 0) return [];
  const limit = Math.max(1, Math.floor(maxPoints));
  const result: Point[] = [{ ...points[0] }];
  if (points.length === 1) return result;
  outer: for (let i = 1; i < points.length; i += 1) {
    const from = points[i - 1];
    const to = points[i];
    const distance = pointDistance(from, to);
    if (maxStep > 0 && distance > maxStep) {
      const steps = Math.ceil(distance / maxStep);
      for (let s = 1; s < steps; s += 1) {
        if (result.length >= limit - 1) {
          // 容量即将用完：放弃剩余内部点，直接把当前终点放进最后一个槽位。
          if (result.length < limit) result.push({ ...to });
          break outer;
        }
        result.push(lerpPoint(from, to, s / steps));
      }
    }
    if (result.length >= limit) break;
    result.push({ ...to });
  }
  return result;
}

/**
 * 距离抽稀：丢弃与上一个保留点距离小于 minDistance 的中间点，但始终保留首尾。
 * 若终点与上一个保留点过近，会用终点替换那个内部点。
 */
export function simplifyStroke(
  points: readonly Point[],
  minDistance = MIN_POINT_DISTANCE,
): Point[] {
  if (points.length === 0) return [];
  if (points.length <= 2) return points.map((point) => ({ ...point }));
  const threshold = Math.max(0, minDistance);
  const kept: Point[] = [{ ...points[0] }];
  for (let i = 1; i < points.length - 1; i += 1) {
    const candidate = points[i];
    if (pointDistance(candidate, kept[kept.length - 1]) >= threshold) {
      kept.push({ ...candidate });
    }
  }
  const last = points[points.length - 1];
  if (kept.length === 1) {
    kept.push({ ...last });
    return kept;
  }
  if (pointDistance(last, kept[kept.length - 1]) >= threshold) {
    kept.push({ ...last });
    return kept;
  }
  kept.pop();
  kept.push({ ...last });
  return kept;
}

/** 折线总长度（归一化坐标单位）。 */
export function strokeLength(points: readonly Point[]): number {
  let total = 0;
  for (let i = 1; i < points.length; i += 1) {
    total += pointDistance(points[i - 1], points[i]);
  }
  return total;
}

// ---------------------------------------------------------------------------------------
// 笔画与文档（撤销 / 重做栈）
// ---------------------------------------------------------------------------------------

export interface Stroke {
  color: string;
  size: BrushSizeId;
  tool: ToolId;
  mode: SymmetryModeId;
  points: Point[];
}

export type StrokeMeta = Pick<Stroke, 'color' | 'size' | 'tool' | 'mode'>;

/** 由原始采样点生成一笔已清洗的笔画：钳制坐标、抽稀、限制点数。 */
export function createStroke(meta: StrokeMeta, points: readonly Point[]): Stroke {
  const clamped = points.slice(0, MAX_STROKE_POINTS).map(clampPoint);
  return {
    color: meta.color,
    size: meta.size,
    tool: meta.tool,
    mode: meta.mode,
    points: simplifyStroke(clamped, MIN_POINT_DISTANCE),
  };
}

export interface SymmetryDocument {
  /** 已提交的笔画（按绘制顺序，末尾为最新）。 */
  strokes: Stroke[];
  /** 可重做的笔画栈（末尾为下一个将被重做的笔画）。 */
  redo: Stroke[];
}

export function createDocument(strokes: readonly Stroke[] = []): SymmetryDocument {
  const trimmed =
    strokes.length > MAX_CANVAS_STROKES
      ? strokes.slice(strokes.length - MAX_CANVAS_STROKES)
      : strokes;
  return { strokes: trimmed.map((stroke) => stroke), redo: [] };
}

export function canUndo(doc: SymmetryDocument): boolean {
  return doc.strokes.length > 0;
}

export function canRedo(doc: SymmetryDocument): boolean {
  return doc.redo.length > 0;
}

/** 提交一笔新笔画：清空重做栈，超出画布上限时丢弃最旧的笔画。空笔画直接忽略。 */
export function commitStroke(doc: SymmetryDocument, stroke: Stroke): SymmetryDocument {
  if (stroke.points.length === 0) return doc;
  const strokes = [...doc.strokes, stroke];
  const trimmed =
    strokes.length > MAX_CANVAS_STROKES
      ? strokes.slice(strokes.length - MAX_CANVAS_STROKES)
      : strokes;
  return { strokes: trimmed, redo: [] };
}

/** 撤销最近一笔；无可撤销内容时原样返回。 */
export function undoDocument(doc: SymmetryDocument): SymmetryDocument {
  if (doc.strokes.length === 0) return doc;
  const last = doc.strokes[doc.strokes.length - 1];
  return { strokes: doc.strokes.slice(0, -1), redo: [...doc.redo, last] };
}

/** 重做最近撤销的一笔；无可重做内容时原样返回。 */
export function redoDocument(doc: SymmetryDocument): SymmetryDocument {
  if (doc.redo.length === 0) return doc;
  const last = doc.redo[doc.redo.length - 1];
  return { strokes: [...doc.strokes, last], redo: doc.redo.slice(0, -1) };
}

/** 清空画布：同时丢弃撤销 / 重做历史。 */
export function clearDocument(): SymmetryDocument {
  return { strokes: [], redo: [] };
}

// ---------------------------------------------------------------------------------------
// 对称分与轻量统计
// ---------------------------------------------------------------------------------------

export interface SymmetryStats {
  /** 累计对称分（跨画布只增不减）。 */
  totalScore: number;
  /** 累计完成笔触数（含橡皮擦）。 */
  totalStrokes: number;
  /** 清空画布次数。 */
  totalClears: number;
  /** 单幅画作最高的清空时对称分。 */
  bestArtScore: number;
  /** 各对称模式的累计落笔数。 */
  modeStrokes: Record<SymmetryModeId, number>;
}

/** 每份对称笔迹的基础分。 */
export const STROKE_BASE_SCORE = 10;
/** 笔触长度附加分的上限。 */
export const STROKE_LENGTH_BONUS_CAP = 40;
/** 每单位归一化长度的附加分。 */
export const STROKE_LENGTH_BONUS_RATE = 5;

function clampStatValue(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(MAX_STAT_VALUE, Math.max(0, Math.floor(value)));
}

export function createDefaultStats(): SymmetryStats {
  return {
    totalScore: 0,
    totalStrokes: 0,
    totalClears: 0,
    bestArtScore: 0,
    modeStrokes: { 'mirror-x': 0, 'mirror-y': 0, quad: 0, snowflake: 0, kaleido: 0 },
  };
}

/** 清洗持久化统计：缺失或非法字段归零，负数 / 小数 / 超大值被钳制。 */
export function sanitizeStats(raw: unknown): SymmetryStats {
  const base = createDefaultStats();
  if (!isRecord(raw)) return base;
  const modeStrokesRaw = isRecord(raw.modeStrokes) ? raw.modeStrokes : {};
  const modeStrokes = { ...base.modeStrokes };
  for (const id of SYMMETRY_MODE_IDS) {
    modeStrokes[id] = clampStatValue(
      typeof modeStrokesRaw[id] === 'number' ? (modeStrokesRaw[id] as number) : 0,
    );
  }
  return {
    totalScore: clampStatValue(typeof raw.totalScore === 'number' ? raw.totalScore : 0),
    totalStrokes: clampStatValue(typeof raw.totalStrokes === 'number' ? raw.totalStrokes : 0),
    totalClears: clampStatValue(typeof raw.totalClears === 'number' ? raw.totalClears : 0),
    bestArtScore: clampStatValue(typeof raw.bestArtScore === 'number' ? raw.bestArtScore : 0),
    modeStrokes,
  };
}

/**
 * 单笔对称分：墨水笔 = 对称份数 × 10 + 长度附加分（每单位长度 ×5，上限 40）；
 * 橡皮擦不计分。
 */
export function strokeScore(stroke: Pick<Stroke, 'tool' | 'mode' | 'points'>): number {
  if (stroke.tool === 'eraser') return 0;
  const mode = SYMMETRY_MODES[stroke.mode];
  const copies = mode ? mode.copies : 1;
  const bonus = Math.min(
    STROKE_LENGTH_BONUS_CAP,
    Math.round(strokeLength(stroke.points) * STROKE_LENGTH_BONUS_RATE),
  );
  return copies * STROKE_BASE_SCORE + bonus;
}

/** 当前画布的对称分（各笔画得分之和）。 */
export function artworkScore(strokes: readonly Stroke[]): number {
  let total = 0;
  for (const stroke of strokes) total += strokeScore(stroke);
  return total;
}

/** 记入一笔完成的笔触：累计对称分、笔触数与该模式使用次数，其余字段保持不变。 */
export function recordStroke(
  stats: SymmetryStats,
  stroke: Pick<Stroke, 'tool' | 'mode' | 'points'>,
): SymmetryStats {
  const score = strokeScore(stroke);
  return {
    totalScore: clampStatValue(stats.totalScore + score),
    totalStrokes: clampStatValue(stats.totalStrokes + 1),
    totalClears: stats.totalClears,
    bestArtScore: stats.bestArtScore,
    modeStrokes: {
      ...stats.modeStrokes,
      [stroke.mode]: clampStatValue((stats.modeStrokes[stroke.mode] ?? 0) + 1),
    },
  };
}

/** 记入一次清空：清空次数 +1，并刷新单幅最高对称分。 */
export function recordClear(stats: SymmetryStats, clearedScore: number): SymmetryStats {
  const score = clampStatValue(clearedScore);
  return {
    ...stats,
    modeStrokes: { ...stats.modeStrokes },
    totalClears: clampStatValue(stats.totalClears + 1),
    bestArtScore: Math.max(stats.bestArtScore, score),
  };
}

// ---------------------------------------------------------------------------------------
// 持久化：笔画编码、预算裁剪与损坏数据清洗
// ---------------------------------------------------------------------------------------

export interface PersistedStroke {
  /** 颜色（十六进制）。 */
  c: string;
  /** 笔刷粗细。 */
  s: BrushSizeId;
  /** 工具。 */
  t: ToolId;
  /** 对称模式。 */
  m: SymmetryModeId;
  /** 扁平化坐标点 [x0, y0, x1, y1, ...]，已四舍五入到 3 位小数。 */
  p: number[];
}

export interface PersistedArtwork {
  v: typeof ARTWORK_VERSION;
  strokes: PersistedStroke[];
}

const COORD_FACTOR = 10 ** PERSIST_POINT_DECIMALS;

/** 持久化用的坐标取整：钳制到画板范围并四舍五入到 3 位小数（不产生 -0）。 */
export function roundBoardCoord(value: number): number {
  if (!Number.isFinite(value)) return 0;
  const rounded = Math.round(clampBoardValue(value) * COORD_FACTOR) / COORD_FACTOR;
  return Object.is(rounded, -0) ? 0 : rounded;
}

/** 把一笔笔画编码为紧凑的持久化结构（写入前会再次抽稀）。 */
export function encodeStroke(stroke: Stroke): PersistedStroke {
  const p: number[] = [];
  const points = simplifyStroke(stroke.points, MIN_POINT_DISTANCE);
  for (const point of points) {
    p.push(roundBoardCoord(point.x), roundBoardCoord(point.y));
  }
  return { c: stroke.color, s: stroke.size, t: stroke.tool, m: stroke.mode, p };
}

function decodePersistedStroke(raw: unknown): Stroke | null {
  if (!isRecord(raw)) return null;
  const { c, s, t, m, p } = raw;
  if (!isPaletteColor(c) || !isBrushSizeId(s) || !isToolId(t) || !isSymmetryModeId(m)) return null;
  if (!Array.isArray(p) || p.length < 2 || p.length % 2 !== 0) return null;
  for (const value of p) {
    if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  }
  const count = Math.min(p.length / 2, MAX_STROKE_POINTS);
  const points: Point[] = [];
  for (let i = 0; i < count; i += 1) {
    points.push({
      x: clampBoardValue(p[i * 2] as number),
      y: clampBoardValue(p[i * 2 + 1] as number),
    });
  }
  return { color: c, size: s, tool: t, mode: m, points };
}

/** 序列化整幅画作（不做预算裁剪，由 planPersistence 负责）。 */
export function serializeArtwork(strokes: readonly Stroke[]): PersistedArtwork {
  return {
    v: ARTWORK_VERSION,
    strokes: strokes.filter((stroke) => stroke.points.length > 0).map(encodeStroke),
  };
}

export interface PersistPlan {
  /** 预算内实际保留的笔画（保持原顺序；超出预算时丢弃最旧的）。 */
  strokes: Stroke[];
  payload: PersistedArtwork;
  /** 因预算不足而丢弃的笔画数。 */
  dropped: number;
}

/**
 * 计算一次持久化写盘计划：从最新的一笔开始往前装填，序列化长度超过 budget
 * （默认 MAX_PERSISTED_CHARS）时停止，较旧的笔画被裁剪以保护存储配额。
 */
export function planPersistence(
  strokes: readonly Stroke[],
  budget: number = MAX_PERSISTED_CHARS,
): PersistPlan {
  const limit = Number.isFinite(budget) ? Math.max(0, Math.floor(budget)) : MAX_PERSISTED_CHARS;
  const baseLength = JSON.stringify({ v: ARTWORK_VERSION, strokes: [] }).length;
  const nonEmpty = strokes.filter((stroke) => stroke.points.length > 0);
  const encoded = nonEmpty.map((stroke) => {
    const item = encodeStroke(stroke);
    return { stroke, item, size: JSON.stringify(item).length + 1 };
  });

  const keptReversed: typeof encoded = [];
  let used = baseLength;
  for (let i = encoded.length - 1; i >= 0; i -= 1) {
    const entry = encoded[i];
    if (used + entry.size > limit) break;
    keptReversed.push(entry);
    used += entry.size;
  }
  keptReversed.reverse();
  const kept = keptReversed;
  return {
    strokes: kept.map((entry) => entry.stroke),
    payload: { v: ARTWORK_VERSION, strokes: kept.map((entry) => entry.item) },
    dropped: nonEmpty.length - kept.length,
  };
}

export interface SanitizedArtwork {
  strokes: Stroke[];
  /** 被丢弃的非法笔画条数。 */
  dropped: number;
  /** 是否因数量 / 体积上限裁剪过内容。 */
  trimmed: boolean;
}

/**
 * 清洗持久化的画作数据：
 * - 版本不符、结构损坏 → 返回空画作；
 * - 笔画字段（颜色 / 粗细 / 工具 / 模式 / 点数组）非法 → 丢弃该笔并计数；
 * - 坐标越界钳制到画板范围，点数超限截断；
 * - 超过画布上限或存储预算时从最旧的笔画开始裁剪。
 */
export function sanitizeArtwork(raw: unknown): SanitizedArtwork {
  if (!isRecord(raw) || raw.v !== ARTWORK_VERSION || !Array.isArray(raw.strokes)) {
    return { strokes: [], dropped: 0, trimmed: false };
  }
  let dropped = 0;
  const parsed: Stroke[] = [];
  for (const item of raw.strokes) {
    const stroke = decodePersistedStroke(item);
    if (!stroke) {
      dropped += 1;
      continue;
    }
    parsed.push(stroke);
  }
  let strokes = parsed;
  let trimmed = false;
  if (strokes.length > MAX_CANVAS_STROKES) {
    strokes = strokes.slice(strokes.length - MAX_CANVAS_STROKES);
    trimmed = true;
  }
  const plan = planPersistence(strokes);
  if (plan.dropped > 0) trimmed = true;
  return { strokes: plan.strokes, dropped, trimmed };
}

/** 导出 PNG 的默认文件名（本地时间，精确到秒）；无效日期回退为固定名称。 */
export function exportFilename(date: Date): string {
  if (!(date instanceof Date) || Number.isNaN(date.getTime())) return 'symmetry-draw.png';
  const pad = (value: number) => String(value).padStart(2, '0');
  return `symmetry-draw-${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}-${pad(
    date.getHours(),
  )}${pad(date.getMinutes())}${pad(date.getSeconds())}.png`;
}
