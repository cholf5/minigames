/**
 * 瞄准训练（aim-trainer）— 纯规则引擎。
 *
 * 一局固定 30 秒：倒计时 3-2-1 后进入正式训练，时间耗尽即结算。引擎只维护逻辑坐标
 * （与 Canvas 的 CSS 像素一一对应，场地尺寸由 UI 通过 resize 告知），不读取真实时钟、
 * 不创建定时器、不访问 DOM；时间通过 `update(dtMs)` 的增量推进，随机性全部来自可注入的
 * rng，因此整套规则（靶子生成、命中判定、连击计分、计时与暂停）都可以在 Node 中确定性测试。
 *
 * 三种训练模式：
 * - burst（网格速射）：场上同时 3 个暖色圆靶，打中一个立刻在空位刷新；脱靶断连。
 * - precision（单靶急停）：同一时刻 1 个靶，2.4 秒内收缩到最小，4 秒未命中记漏靶；
 *   收缩越多基础分越高（100 → 200）。
 * - switch（双色靶）：场上 3 个靶，只打暖色圆靶；命中冷色菱形干扰靶倒扣 40 分并断连；
 *   暖色靶 3.2 秒未命中记漏靶，冷色靶 4.2 秒后自动换位（不计罚）。
 *
 * 连击倍率：每连续命中 4 次提升一档，最高 ×4（1–4 连 ×1，5–8 连 ×2，9–12 连 ×3，13+ 连 ×4）。
 *
 * 状态机：idle → countdown → playing → finished；countdown / playing 可进入 paused 并
 * 原样恢复，暂停期间 update 与 fire 都会被冻结。
 */

export const ROUND_DURATION_MS = 30_000;
export const COUNTDOWN_STEP_MS = 750;
export const COUNTDOWN_STEPS = 3;
export const COUNTDOWN_MS = COUNTDOWN_STEP_MS * COUNTDOWN_STEPS;

export const DEFAULT_FIELD_WIDTH = 960;
export const DEFAULT_FIELD_HEIGHT = 600;
export const MIN_FIELD_SIZE = 160;
/** 单次 update 接受的 dt 上限（毫秒），避免异常大值把多局状态一次吞掉。 */
export const MAX_UPDATE_DT_MS = 60_000;

/** 靶子生成安全区：左右留边、顶部给 HUD 让位、底部给工具栏让位。 */
export const SAFE_MARGIN_X = 18;
export const SAFE_MARGIN_TOP = 62;
export const SAFE_MARGIN_BOTTOM = 60;
export const TARGET_GAP = 12;
export const SPAWN_ATTEMPTS = 40;
export const AVOID_DISTANCE_FACTOR = 2.8;

export const COMBO_STEP = 4;
export const MAX_MULTIPLIER = 4;
export const BASE_HIT_POINTS = 100;
export const WRONG_PENALTY = 40;
export const BURST_TARGET_COUNT = 3;
export const SWITCH_TARGET_COUNT = 3;
export const SWITCH_HOT_CHANCE = 0.55;

export const MIN_SHRINK_RATIO = 0.42;
export const PRECISION_SHRINK_MS = 2400;
export const PRECISION_LIFETIME_MS = 4000;
export const SWITCH_HOT_LIFETIME_MS = 3200;
export const SWITCH_HOT_MIN_RATIO = 0.62;
export const SWITCH_DECOY_LIFETIME_MS = 4200;

export const SMALL_RADIUS = 19;
export const MEDIUM_RADIUS = 27;
export const LARGE_RADIUS = 37;
export const RADIUS_REFERENCE_SIDE = 600;
export const RADIUS_SCALE_MIN = 0.85;
export const RADIUS_SCALE_MAX = 1.35;

export const MAX_STORED_SCORE = 9_999_999;
export const MAX_STORED_COMBO = 99_999;

/** Storage keys inside the `mini-games:aim-trainer:` namespace. */
export const SETTINGS_KEY = 'settings';
export const RECORDS_KEY = 'records';

export type ModeId = 'burst' | 'precision' | 'switch';
export type TargetSizeId = 'small' | 'medium' | 'large';
export type TargetKind = 'hot' | 'decoy';
export type AimStatus = 'idle' | 'countdown' | 'playing' | 'paused' | 'finished';

export const DEFAULT_MODE: ModeId = 'burst';
export const DEFAULT_SIZE: TargetSizeId = 'medium';
export const MODE_ORDER: readonly ModeId[] = ['burst', 'precision', 'switch'];
export const TARGET_SIZE_ORDER: readonly TargetSizeId[] = ['small', 'medium', 'large'];

export const MODE_LABELS: Readonly<Record<ModeId, string>> = {
  burst: '速射',
  precision: '急停',
  switch: '双色',
};

export const SIZE_LABELS: Readonly<Record<TargetSizeId, string>> = {
  small: '小靶',
  medium: '中靶',
  large: '大靶',
};

export const SIZE_SHORT_LABELS: Readonly<Record<TargetSizeId, string>> = {
  small: '小',
  medium: '中',
  large: '大',
};

export interface ModeSpec {
  id: ModeId;
  /** 工具栏短标签 */
  label: string;
  /** 完整名称 */
  title: string;
  /** 一句话玩法说明 */
  tagline: string;
  /** 开始界面的规则列表 */
  rules: readonly string[];
  targetCount: number;
}

export const MODES: Readonly<Record<ModeId, ModeSpec>> = {
  burst: {
    id: 'burst',
    label: '速射',
    title: '网格速射',
    tagline: '3 靶同场 · 打中即刻刷新',
    rules: [
      '场上同时停留 3 个霓虹圆靶，打中一个立刻在空位刷新新靶',
      '每连续命中 4 次提升一档得分倍率（最高 ×4），脱靶会中断连击',
    ],
    targetCount: BURST_TARGET_COUNT,
  },
  precision: {
    id: 'precision',
    label: '急停',
    title: '单靶急停',
    tagline: '单靶收缩 · 越晚打越高分',
    rules: [
      '场上只有 1 个靶，靶面在 2.4 秒内收缩到最小；4 秒未命中记为漏靶并换位',
      '收缩越多基础分越高（100 → 200），命中后立刻换位',
    ],
    targetCount: 1,
  },
  switch: {
    id: 'switch',
    label: '双色',
    title: '双色靶',
    tagline: '只打暖色圆靶 · 避开冷色菱靶',
    rules: [
      '场上保持 3 个靶：只打暖色霓虹圆靶，冷色菱形靶是干扰项',
      '打错倒扣 40 分并中断连击；暖色靶 3.2 秒未击中记为漏靶',
    ],
    targetCount: SWITCH_TARGET_COUNT,
  },
};

export interface FieldSize {
  width: number;
  height: number;
}

export interface Point {
  x: number;
  y: number;
}

export interface Target {
  id: number;
  x: number;
  y: number;
  kind: TargetKind;
  /** 生成时的靶半径（同一局同一靶径下对所有靶一致）。 */
  baseRadius: number;
  /** 当前半径（计时类模式会随时间收缩）。 */
  radius: number;
  /** 生成时的训练内时间（playElapsedMs）。 */
  spawnedAt: number;
  /** 存活时长；null 表示不过期（速射模式）。 */
  ttlMs: number | null;
  /** 过期时刻（训练内时间）；null 表示不过期。 */
  expiresAt: number | null;
}

export interface RunResult {
  mode: ModeId;
  size: TargetSizeId;
  score: number;
  hits: number;
  misses: number;
  wrongs: number;
  expired: number;
  /** 总开火次数 = hits + misses + wrongs。 */
  shots: number;
  /** 命中率百分比（0–100，保留 1 位小数）；没有开火时为 0。 */
  accuracy: number;
  maxCombo: number;
  averageReactionMs: number | null;
  reactionTimes: number[];
}

export type AimEvent =
  | { type: 'countdown'; step: number }
  | { type: 'go' }
  | { type: 'expire'; target: Target; penalized: boolean; replaced: Target }
  | { type: 'finish'; result: RunResult };

export type FireOutcome =
  | {
      kind: 'hit';
      target: Target;
      points: number;
      basePoints: number;
      combo: number;
      maxCombo: number;
      multiplier: number;
      multiplierUp: boolean;
      reactionMs: number;
      replaced: Target | null;
    }
  | {
      kind: 'wrong';
      target: Target;
      penalty: number;
      comboBroken: number;
      replaced: Target | null;
    }
  | { kind: 'miss'; comboBroken: number }
  | {
      kind: 'noop';
      reason: 'idle' | 'countdown' | 'paused' | 'finished' | 'invalid';
    };

const EPSILON = 1e-6;

function clampValue(value: number, low: number, high: number): number {
  return Math.min(high, Math.max(low, value));
}

function clampAxis(value: number, low: number, high: number, fallback: number): number {
  if (low > high) return fallback;
  return clampValue(value, low, high);
}

function sanitizeFieldSide(value: unknown, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return fallback;
  return Math.max(MIN_FIELD_SIZE, Math.round(value));
}

function toCount(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return 0;
  return Math.floor(value);
}

export function isModeId(value: unknown): value is ModeId {
  return value === 'burst' || value === 'precision' || value === 'switch';
}

export function isTargetSizeId(value: unknown): value is TargetSizeId {
  return value === 'small' || value === 'medium' || value === 'large';
}

/** 连击倍率：1–4 连 ×1，5–8 连 ×2，9–12 连 ×3，13 连起 ×4。 */
export function comboMultiplier(combo: number): number {
  if (!Number.isFinite(combo) || combo < 1) return 1;
  const tier = Math.floor((Math.floor(combo) - 1) / COMBO_STEP);
  return 1 + Math.min(MAX_MULTIPLIER - 1, Math.max(0, tier));
}

/** 命中率百分比（0–100，保留 1 位小数）；没有开火时返回 0。 */
export function accuracyPercent(hits: number, misses: number, wrongs: number): number {
  const h = toCount(hits);
  const m = toCount(misses);
  const w = toCount(wrongs);
  const total = h + m + w;
  if (total === 0) return 0;
  return Math.round((h / total) * 1000) / 10;
}

/**
 * 当前场地与靶径下单个靶的生成半径：以场地短边为基准等比缩放，
 * 缩放系数限制在 0.85–1.35，保证手机竖屏不会太小、大屏不会过大。
 */
export function targetRadiusFor(field: FieldSize, size: TargetSizeId): number {
  const safeSize = isTargetSizeId(size) ? size : DEFAULT_SIZE;
  const width = Number.isFinite(field.width) && field.width > 0 ? field.width : DEFAULT_FIELD_WIDTH;
  const height =
    Number.isFinite(field.height) && field.height > 0 ? field.height : DEFAULT_FIELD_HEIGHT;
  const scale = clampValue(
    Math.min(width, height) / RADIUS_REFERENCE_SIDE,
    RADIUS_SCALE_MIN,
    RADIUS_SCALE_MAX,
  );
  const base =
    safeSize === 'small' ? SMALL_RADIUS : safeSize === 'large' ? LARGE_RADIUS : MEDIUM_RADIUS;
  return Math.round(base * scale * 100) / 100;
}

/** 根据生成时间与模式计算靶子在 `now`（训练内时间）时的半径。 */
export function radiusForTarget(target: Target, mode: ModeId, now: number): number {
  const base = target.baseRadius;
  if (mode === 'burst' || target.ttlMs === null) return base;
  const age = clampValue(now - target.spawnedAt, 0, target.ttlMs);
  if (mode === 'precision') {
    const progress = Math.min(1, age / PRECISION_SHRINK_MS);
    return base * (1 - (1 - MIN_SHRINK_RATIO) * progress);
  }
  if (target.kind !== 'hot') return base;
  const progress = Math.min(1, age / SWITCH_HOT_LIFETIME_MS);
  return base * (1 - (1 - SWITCH_HOT_MIN_RATIO) * progress);
}

export interface AimSettings {
  mode: ModeId;
  size: TargetSizeId;
}

/** 清洗设置：损坏或缺失字段回落到默认值（速射 + 中靶）。 */
export function sanitizeSettings(raw: unknown): AimSettings {
  const source =
    typeof raw === 'object' && raw !== null && !Array.isArray(raw)
      ? (raw as Record<string, unknown>)
      : {};
  return {
    mode: isModeId(source.mode) ? source.mode : DEFAULT_MODE,
    size: isTargetSizeId(source.size) ? source.size : DEFAULT_SIZE,
  };
}

export interface ModeRecord {
  bestScore: number;
  /** 最佳命中率百分比（0–100，保留 1 位小数）。 */
  bestAccuracy: number;
  maxCombo: number;
}

export type RecordBook = Record<ModeId, ModeRecord>;

export function emptyModeRecord(): ModeRecord {
  return { bestScore: 0, bestAccuracy: 0, maxCombo: 0 };
}

export function emptyRecordBook(): RecordBook {
  return {
    burst: emptyModeRecord(),
    precision: emptyModeRecord(),
    switch: emptyModeRecord(),
  };
}

function sanitizeStoredInteger(raw: unknown, max: number): number {
  if (typeof raw !== 'number' || !Number.isFinite(raw) || raw <= 0) return 0;
  return Math.min(max, Math.floor(raw));
}

function sanitizeStoredAccuracy(raw: unknown): number {
  if (typeof raw !== 'number' || !Number.isFinite(raw) || raw <= 0) return 0;
  return Math.min(100, Math.round(raw * 10) / 10);
}

/** 清洗单个模式的记录：任何非法字段单独回落到 0，不牵连其它字段。 */
export function sanitizeModeRecord(raw: unknown): ModeRecord {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return emptyModeRecord();
  const source = raw as Record<string, unknown>;
  return {
    bestScore: sanitizeStoredInteger(source.bestScore, MAX_STORED_SCORE),
    bestAccuracy: sanitizeStoredAccuracy(source.bestAccuracy),
    maxCombo: sanitizeStoredInteger(source.maxCombo, MAX_STORED_COMBO),
  };
}

/** 清洗整本记录：缺失/损坏的模式或字段回落到空记录，始终返回三个模式的完整结构。 */
export function sanitizeRecordBook(raw: unknown): RecordBook {
  const source =
    typeof raw === 'object' && raw !== null && !Array.isArray(raw)
      ? (raw as Record<string, unknown>)
      : {};
  const book = emptyRecordBook();
  for (const mode of MODE_ORDER) book[mode] = sanitizeModeRecord(source[mode]);
  return book;
}

export interface RecordUpdate {
  book: RecordBook;
  record: ModeRecord;
  newBestScore: boolean;
  newBestAccuracy: boolean;
  newMaxCombo: boolean;
}

/**
 * 把一局结果并入记录簿（不修改传入对象）。只有严格超过历史最佳才算新纪录；
 * 0 分、0 次开火的命中率不会成为新纪录。
 */
export function recordRun(
  book: unknown,
  result: Pick<RunResult, 'mode' | 'score' | 'hits' | 'misses' | 'wrongs' | 'maxCombo'>,
): RecordUpdate {
  const next = sanitizeRecordBook(book);
  const mode = isModeId(result.mode) ? result.mode : DEFAULT_MODE;
  const previous = next[mode];
  const score = Math.min(MAX_STORED_SCORE, toCount(result.score));
  const maxCombo = Math.min(MAX_STORED_COMBO, toCount(result.maxCombo));
  const hits = toCount(result.hits);
  const misses = toCount(result.misses);
  const wrongs = toCount(result.wrongs);
  const shots = hits + misses + wrongs;
  const pct = accuracyPercent(hits, misses, wrongs);
  const newBestScore = score > 0 && score > previous.bestScore;
  const newBestAccuracy = shots > 0 && pct > previous.bestAccuracy;
  const newMaxCombo = maxCombo > previous.maxCombo;
  const record: ModeRecord = {
    bestScore: Math.max(previous.bestScore, score),
    bestAccuracy: newBestAccuracy ? pct : previous.bestAccuracy,
    maxCombo: Math.max(previous.maxCombo, maxCombo),
  };
  next[mode] = record;
  return { book: next, record: { ...record }, newBestScore, newBestAccuracy, newMaxCombo };
}

export interface AimEngineOptions {
  /** 随机源（生成靶位与双色靶类型），默认 Math.random；测试可注入种子随机。 */
  rng?: () => number;
  field?: Partial<FieldSize> | null;
  mode?: ModeId;
  size?: TargetSizeId;
}

export class AimEngine {
  readonly field: FieldSize;
  status: AimStatus = 'idle';
  mode: ModeId;
  size: TargetSizeId;
  targets: Target[] = [];
  score = 0;
  combo = 0;
  maxCombo = 0;
  hits = 0;
  misses = 0;
  wrongs = 0;
  expired = 0;
  timeLeft = ROUND_DURATION_MS;
  /** 正式训练（playing）内累计经过的时间，用于反应时间与靶子年龄。 */
  playElapsedMs = 0;
  countdownRemaining = 0;
  result: RunResult | null = null;

  private readonly rng: () => number;
  private nextTargetId = 1;
  private reactionTotalMs = 0;
  private reactionTimes: number[] = [];
  private pausedFrom: 'countdown' | 'playing' | null = null;
  private lastCountdownStep = 0;

  constructor(options: AimEngineOptions = {}) {
    this.rng = options.rng ?? Math.random;
    this.mode = isModeId(options.mode) ? options.mode : DEFAULT_MODE;
    this.size = isTargetSizeId(options.size) ? options.size : DEFAULT_SIZE;
    this.field = {
      width: sanitizeFieldSide(options.field?.width, DEFAULT_FIELD_WIDTH),
      height: sanitizeFieldSide(options.field?.height, DEFAULT_FIELD_HEIGHT),
    };
  }

  /** 倒计时当前显示的数字（3/2/1）；不在倒计时阶段（含暂停于其它阶段）时为 0。 */
  get countdownStep(): number {
    const counting =
      this.status === 'countdown' || (this.status === 'paused' && this.pausedFrom === 'countdown');
    if (!counting) return 0;
    return this.computeCountdownStep();
  }

  /** 剩余时间比例 0–1。 */
  get timeRatio(): number {
    return clampValue(this.timeLeft / ROUND_DURATION_MS, 0, 1);
  }

  get averageReactionMs(): number | null {
    if (this.reactionTimes.length === 0) return null;
    return Math.round(this.reactionTotalMs / this.reactionTimes.length);
  }

  get shots(): number {
    return this.hits + this.misses + this.wrongs;
  }

  get accuracy(): number {
    return accuracyPercent(this.hits, this.misses, this.wrongs);
  }

  /** 每秒倒计时显示值，仅用于内部计算。 */
  private computeCountdownStep(): number {
    return Math.max(
      1,
      Math.min(COUNTDOWN_STEPS, Math.ceil(this.countdownRemaining / COUNTDOWN_STEP_MS)),
    );
  }

  /** 从 idle / finished 开始新的一局；其它状态返回 false。 */
  start(): boolean {
    if (this.status !== 'idle' && this.status !== 'finished') return false;
    this.beginRun();
    return true;
  }

  /** 从任意状态立刻重开一局（新一轮倒计时）。 */
  restart(): boolean {
    this.beginRun();
    return true;
  }

  /** 清空整局状态回到 idle，保留当前模式与靶径设置。 */
  reset(): void {
    this.status = 'idle';
    this.clearRunState();
    this.countdownRemaining = 0;
    this.timeLeft = ROUND_DURATION_MS;
  }

  setMode(mode: ModeId): boolean {
    if (!isModeId(mode)) return false;
    if (this.status !== 'idle' && this.status !== 'finished') return false;
    if (this.mode === mode) return false;
    this.mode = mode;
    this.reset();
    return true;
  }

  setSize(size: TargetSizeId): boolean {
    if (!isTargetSizeId(size)) return false;
    if (this.status !== 'idle' && this.status !== 'finished') return false;
    if (this.size === size) return false;
    this.size = size;
    this.reset();
    return true;
  }

  /** 场地尺寸变化：同步安全区与靶半径，并把现有靶子夹回新的安全区。 */
  resize(width: number, height: number): void {
    if (typeof width !== 'number' || typeof height !== 'number') return;
    if (!Number.isFinite(width) || !Number.isFinite(height)) return;
    const nextWidth = Math.max(MIN_FIELD_SIZE, Math.round(width));
    const nextHeight = Math.max(MIN_FIELD_SIZE, Math.round(height));
    if (nextWidth === this.field.width && nextHeight === this.field.height) return;
    this.field.width = nextWidth;
    this.field.height = nextHeight;
    if (this.targets.length === 0) return;
    const base = targetRadiusFor(this.field, this.size);
    for (const target of this.targets) {
      target.baseRadius = base;
      target.x = clampAxis(
        target.x,
        SAFE_MARGIN_X + base,
        nextWidth - SAFE_MARGIN_X - base,
        nextWidth / 2,
      );
      target.y = clampAxis(
        target.y,
        SAFE_MARGIN_TOP + base,
        nextHeight - SAFE_MARGIN_BOTTOM - base,
        (SAFE_MARGIN_TOP + nextHeight - SAFE_MARGIN_BOTTOM) / 2,
      );
    }
    this.refreshRadii();
  }

  /** 推进倒计时 / 正式训练。暂停、空闲与结束时不做任何事。 */
  update(dtMs: number): AimEvent[] {
    const events: AimEvent[] = [];
    if (typeof dtMs !== 'number' || !Number.isFinite(dtMs) || dtMs <= 0) return events;
    let remaining = Math.min(dtMs, MAX_UPDATE_DT_MS);
    let guard = 0;
    while (
      remaining > EPSILON &&
      (this.status === 'countdown' || this.status === 'playing') &&
      guard < 4
    ) {
      guard += 1;
      if (this.status === 'countdown') {
        const used = Math.min(remaining, this.countdownRemaining);
        this.countdownRemaining -= used;
        remaining -= used;
        if (this.countdownRemaining <= EPSILON) {
          this.countdownRemaining = 0;
          this.enterPlaying();
          events.push({ type: 'go' });
        } else {
          const step = this.computeCountdownStep();
          if (step < this.lastCountdownStep) {
            this.lastCountdownStep = step;
            events.push({ type: 'countdown', step });
          }
        }
        continue;
      }

      const used = Math.min(remaining, this.timeLeft);
      this.timeLeft -= used;
      this.playElapsedMs += used;
      remaining -= used;
      this.expireTargets(events);
      this.refreshRadii();
      if (this.timeLeft <= EPSILON) {
        this.timeLeft = 0;
        this.finish(events);
        break;
      }
    }
    return events;
  }

  /** 在逻辑坐标 (x, y) 开火：命中 / 打错 / 脱靶 / 无效。 */
  fire(x: number, y: number): FireOutcome {
    if (this.status !== 'playing') {
      const reason: 'idle' | 'countdown' | 'paused' | 'finished' =
        this.status === 'idle'
          ? 'idle'
          : this.status === 'countdown'
            ? 'countdown'
            : this.status === 'paused'
              ? 'paused'
              : 'finished';
      return { kind: 'noop', reason };
    }
    if (
      typeof x !== 'number' ||
      typeof y !== 'number' ||
      !Number.isFinite(x) ||
      !Number.isFinite(y)
    ) {
      return { kind: 'noop', reason: 'invalid' };
    }
    this.refreshRadii();
    const target = this.findTargetAt(x, y);
    if (!target) {
      const comboBroken = this.combo;
      this.combo = 0;
      this.misses += 1;
      return { kind: 'miss', comboBroken };
    }

    this.removeTarget(target);

    if (target.kind === 'decoy') {
      const comboBroken = this.combo;
      this.combo = 0;
      this.wrongs += 1;
      const before = this.score;
      this.score = Math.max(0, this.score - WRONG_PENALTY);
      const penalty = before - this.score;
      const replaced = this.spawnReplacement(target);
      return { kind: 'wrong', target, penalty, comboBroken, replaced };
    }

    this.hits += 1;
    this.combo += 1;
    if (this.combo > this.maxCombo) this.maxCombo = this.combo;
    const previousMultiplier = comboMultiplier(this.combo - 1);
    const multiplier = comboMultiplier(this.combo);
    const multiplierUp = this.combo > 1 && multiplier > previousMultiplier;
    let basePoints = BASE_HIT_POINTS;
    if (this.mode === 'precision') {
      const shrink = clampValue(
        (1 - target.radius / target.baseRadius) / (1 - MIN_SHRINK_RATIO),
        0,
        1,
      );
      basePoints = Math.round(BASE_HIT_POINTS * (1 + shrink));
    }
    const points = Math.round(basePoints * multiplier);
    this.score += points;
    const reactionMs = Math.max(0, Math.round(this.playElapsedMs - target.spawnedAt));
    this.reactionTimes.push(reactionMs);
    this.reactionTotalMs += reactionMs;
    const replaced = this.spawnReplacement(target);
    return {
      kind: 'hit',
      target,
      points,
      basePoints,
      combo: this.combo,
      maxCombo: this.maxCombo,
      multiplier,
      multiplierUp,
      reactionMs,
      replaced,
    };
  }

  /** 冻结倒计时或训练；只有 countdown / playing 可以暂停。 */
  pause(): boolean {
    if (this.status !== 'countdown' && this.status !== 'playing') return false;
    this.pausedFrom = this.status;
    this.status = 'paused';
    return true;
  }

  /** 从暂停恢复回暂停前的阶段。 */
  resume(): boolean {
    if (this.status !== 'paused' || this.pausedFrom === null) return false;
    this.status = this.pausedFrom;
    this.pausedFrom = null;
    return true;
  }

  private beginRun(): void {
    this.clearRunState();
    this.status = 'countdown';
    this.countdownRemaining = COUNTDOWN_MS;
    this.timeLeft = ROUND_DURATION_MS;
    this.lastCountdownStep = COUNTDOWN_STEPS;
  }

  private clearRunState(): void {
    this.targets = [];
    this.score = 0;
    this.combo = 0;
    this.maxCombo = 0;
    this.hits = 0;
    this.misses = 0;
    this.wrongs = 0;
    this.expired = 0;
    this.playElapsedMs = 0;
    this.reactionTotalMs = 0;
    this.reactionTimes = [];
    this.pausedFrom = null;
    this.result = null;
  }

  private enterPlaying(): void {
    this.status = 'playing';
    this.playElapsedMs = 0;
    this.targets = [];
    const count = MODES[this.mode].targetCount;
    let avoid: Point | null = null;
    for (let index = 0; index < count; index += 1) {
      const kind: TargetKind = this.mode === 'switch' && index === 1 ? 'decoy' : 'hot';
      const target = this.createTarget(kind, avoid);
      this.targets.push(target);
      avoid = { x: target.x, y: target.y };
    }
    this.refreshRadii();
  }

  private expireTargets(events: AimEvent[]): void {
    if (this.targets.length === 0) return;
    const expired: Target[] = [];
    const kept: Target[] = [];
    for (const target of this.targets) {
      if (target.expiresAt !== null && this.playElapsedMs >= target.expiresAt - EPSILON) {
        expired.push(target);
      } else {
        kept.push(target);
      }
    }
    if (expired.length === 0) return;
    this.targets = kept;
    for (const old of expired) {
      const penalized = old.kind === 'hot';
      if (penalized) {
        this.expired += 1;
        this.combo = 0;
      }
      const replaced = this.spawnReplacement(old);
      events.push({ type: 'expire', target: old, penalized, replaced });
    }
  }

  private finish(events: AimEvent[]): void {
    const result = this.buildResult();
    this.result = result;
    this.status = 'finished';
    this.pausedFrom = null;
    this.countdownRemaining = 0;
    events.push({ type: 'finish', result });
  }

  private buildResult(): RunResult {
    return {
      mode: this.mode,
      size: this.size,
      score: this.score,
      hits: this.hits,
      misses: this.misses,
      wrongs: this.wrongs,
      expired: this.expired,
      shots: this.shots,
      accuracy: this.accuracy,
      maxCombo: this.maxCombo,
      averageReactionMs: this.averageReactionMs,
      reactionTimes: [...this.reactionTimes],
    };
  }

  private findTargetAt(x: number, y: number): Target | null {
    let found: Target | null = null;
    let bestDistance = Number.POSITIVE_INFINITY;
    for (const target of this.targets) {
      const dx = x - target.x;
      const dy = y - target.y;
      const distanceSq = dx * dx + dy * dy;
      if (distanceSq <= target.radius * target.radius && distanceSq < bestDistance) {
        found = target;
        bestDistance = distanceSq;
      }
    }
    return found;
  }

  private removeTarget(target: Target): void {
    const index = this.targets.indexOf(target);
    if (index >= 0) this.targets.splice(index, 1);
  }

  private refreshRadii(): void {
    for (const target of this.targets) {
      target.radius = radiusForTarget(target, this.mode, this.playElapsedMs);
    }
  }

  private spawnReplacement(old: Target): Target {
    const kind = this.nextReplacementKind();
    const replacement = this.createTarget(kind, { x: old.x, y: old.y });
    this.targets.push(replacement);
    return replacement;
  }

  private nextReplacementKind(): TargetKind {
    if (this.mode !== 'switch') return 'hot';
    let hot = 0;
    for (const target of this.targets) if (target.kind === 'hot') hot += 1;
    const decoys = this.targets.length - hot;
    if (hot === 0) return 'hot';
    if (decoys === 0) return 'decoy';
    return this.roll() < SWITCH_HOT_CHANCE ? 'hot' : 'decoy';
  }

  private createTarget(kind: TargetKind, avoid: Point | null): Target {
    const baseRadius = targetRadiusFor(this.field, this.size);
    const position = this.pickSpawnPosition(baseRadius, avoid);
    let ttlMs: number | null = null;
    if (this.mode === 'precision') ttlMs = PRECISION_LIFETIME_MS;
    else if (this.mode === 'switch') {
      ttlMs = kind === 'hot' ? SWITCH_HOT_LIFETIME_MS : SWITCH_DECOY_LIFETIME_MS;
    }
    return {
      id: this.nextTargetId++,
      x: position.x,
      y: position.y,
      kind,
      baseRadius,
      radius: baseRadius,
      spawnedAt: this.playElapsedMs,
      ttlMs,
      expiresAt: ttlMs === null ? null : this.playElapsedMs + ttlMs,
    };
  }

  /**
   * 在安全区内随机挑选靶位：与现有靶子保持 TARGET_GAP 间距、与上一次位置保持
   * AVOID_DISTANCE_FACTOR × 半径 的距离。最多尝试 SPAWN_ATTEMPTS 次；全部失败时退回到
   * 约束最宽松的候选（仅在极小场地才可能发生）。
   */
  private pickSpawnPosition(radius: number, avoid: Point | null): Point {
    const width = this.field.width;
    const height = this.field.height;
    const minX = SAFE_MARGIN_X + radius;
    const maxX = width - SAFE_MARGIN_X - radius;
    const minY = SAFE_MARGIN_TOP + radius;
    const maxY = height - SAFE_MARGIN_BOTTOM - radius;
    const spanX = maxX - minX;
    const spanY = maxY - minY;
    const avoidMin = radius * AVOID_DISTANCE_FACTOR;
    const fallbackY = (SAFE_MARGIN_TOP + height - SAFE_MARGIN_BOTTOM) / 2;
    const draw = (): Point => ({
      x: spanX > 0 ? minX + this.roll() * spanX : width / 2,
      y: spanY > 0 ? minY + this.roll() * spanY : fallbackY,
    });

    let best = draw();
    let bestScore = Number.NEGATIVE_INFINITY;
    for (let attempt = 0; attempt < SPAWN_ATTEMPTS; attempt += 1) {
      const candidate = attempt === 0 ? best : draw();
      const score = this.placementScore(candidate, radius, avoid, avoidMin);
      if (score >= 0) return candidate;
      if (score > bestScore) {
        bestScore = score;
        best = candidate;
      }
    }
    return best;
  }

  private placementScore(
    candidate: Point,
    radius: number,
    avoid: Point | null,
    avoidMin: number,
  ): number {
    let score = Number.POSITIVE_INFINITY;
    for (const target of this.targets) {
      const distance = Math.hypot(candidate.x - target.x, candidate.y - target.y);
      const clearance = distance - (radius + target.baseRadius + TARGET_GAP);
      if (clearance < score) score = clearance;
    }
    if (avoid) {
      const clearance = Math.hypot(candidate.x - avoid.x, candidate.y - avoid.y) - avoidMin;
      if (clearance < score) score = clearance;
    }
    return score;
  }

  private roll(): number {
    const value = this.rng();
    if (typeof value !== 'number' || !Number.isFinite(value)) return 0;
    return Math.min(0.999999999, Math.max(0, value));
  }
}
