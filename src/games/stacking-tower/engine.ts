/**
 * 叠叠高（stacking-tower）— 纯规则引擎。
 *
 * 世界是一段固定宽度的横向场地（x ∈ [0, FIELD_WIDTH]）：基座固定在底部中央，
 * 每层新积木宽度等于当前塔顶积木的宽度，在塔顶上方左右往返移动（到达场地边缘自动折返）。
 * 玩家落块后积木垂直下落，落到上一层顶部时结算：
 * - 水平偏差在容差内 → 完美对齐：吸附到上一层位置、不裁切，连续完美累积连击倍率；
 * - 部分重叠 → 保留重叠部分，超出上一层的悬挑被裁掉，新积木变窄，连击清零；
 * - 完全错开（重叠 ≤ 0）→ 游戏结束。
 *
 * 移动速度随层数递增并有上限；完美容差随难度与积木宽度变化（始终小于积木宽度的 45%，
 * 保证窄积木也能失手）。每块积木的起始位置与移动方向都由可注入的 rng 决定（每次生成
 * 消耗 2 次采样，先位置后方向），相同输入 + 相同随机源必定得到完全一致的局面。
 * 引擎不访问 DOM、不读时钟、不调用 sound。
 */

export const GAME_ID = 'stacking-tower';

export type Difficulty = 'casual' | 'standard' | 'challenge';
export type StackingStatus = 'idle' | 'playing' | 'over';
export type StackingPhase = 'none' | 'moving' | 'falling';
export type MedalId = 'bronze' | 'silver' | 'gold' | 'diamond';

// ---------------------------------------------------------------------------------------
// World & timing constants (world units)
// ---------------------------------------------------------------------------------------

/** 横向场地宽度（世界单位）。 */
export const FIELD_WIDTH = 300;
/** 每块积木的高度（世界单位，同时用于引擎的层高换算）。 */
export const BLOCK_HEIGHT = 26;
/** 基座初始宽度。 */
export const BASE_WIDTH = 120;
/** 落块时积木与落点之间的初始高度差。 */
export const FALL_DISTANCE = 64;
/** 下落重力加速度（世界单位 / 秒²）。 */
export const FALL_GRAVITY = 2200;
/** 单次 update 允许推进的最大时长（秒）；更大的帧间隔会被钳制，保证确定性。 */
export const MAX_STEP_SECONDS = 0.05;
/** 基座所在的层号。 */
export const FOUNDATION_LAYER = 0;

// ---------------------------------------------------------------------------------------
// Scoring constants
// ---------------------------------------------------------------------------------------

/** 每层基础分。 */
export const BASE_LAYER_POINTS = 10;
/** 每叠高 HEIGHT_BONUS_STEP 层后，单层基础分提高 HEIGHT_BONUS_POINTS。 */
export const HEIGHT_BONUS_STEP = 10;
export const HEIGHT_BONUS_POINTS = 5;
/** 完美对齐的固定奖励分（计入倍率之前）。 */
export const PERFECT_BONUS = 20;
/** 连续完美每多 1 次，倍率增加 0.5（第 1 次完美为 ×1，第 2 次 ×1.5 …）。 */
export const COMBO_MULTIPLIER_STEP = 0.5;
/** 完美连击得分倍率上限。 */
export const MAX_COMBO_MULTIPLIER = 3;

// ---------------------------------------------------------------------------------------
// Difficulty
// ---------------------------------------------------------------------------------------

export interface DifficultyConfig {
  id: Difficulty;
  label: string;
  shortLabel: string;
  blurb: string;
  /** 第 1 层的横移速度（世界单位 / 秒）。 */
  baseSpeed: number;
  /** 每多叠一层增加的速度（世界单位 / 秒）。 */
  speedPerLayer: number;
  /** 横移速度上限。 */
  maxSpeed: number;
  /** 基准宽度（BASE_WIDTH）下允许的最大完美判定容差（世界单位）。 */
  perfectTolerance: number;
  /** 完美容差占当前积木宽度的比例。 */
  toleranceRatio: number;
  /** 窄积木时完美容差的下限（仍受宽度 45% 上限约束）。 */
  minTolerance: number;
}

export const DIFFICULTY_IDS: readonly Difficulty[] = ['casual', 'standard', 'challenge'];
export const DEFAULT_DIFFICULTY: Difficulty = 'standard';

export const DIFFICULTY_CONFIG: Readonly<Record<Difficulty, DifficultyConfig>> = {
  casual: {
    id: 'casual',
    label: '休闲',
    shortLabel: '休闲',
    blurb: '慢速横移 · 宽容对齐',
    baseSpeed: 62,
    speedPerLayer: 2,
    maxSpeed: 150,
    perfectTolerance: 8,
    toleranceRatio: 0.08,
    minTolerance: 1.8,
  },
  standard: {
    id: 'standard',
    label: '标准',
    shortLabel: '标准',
    blurb: '均衡节奏 · 经典手感',
    baseSpeed: 88,
    speedPerLayer: 2.8,
    maxSpeed: 220,
    perfectTolerance: 5,
    toleranceRatio: 0.055,
    minTolerance: 1.2,
  },
  challenge: {
    id: 'challenge',
    label: '挑战',
    shortLabel: '挑战',
    blurb: '高速横移 · 严苛对齐',
    baseSpeed: 118,
    speedPerLayer: 3.6,
    maxSpeed: 300,
    perfectTolerance: 3,
    toleranceRatio: 0.035,
    minTolerance: 0.8,
  },
};

export function isDifficulty(value: unknown): value is Difficulty {
  return value === 'casual' || value === 'standard' || value === 'challenge';
}

export function difficultyConfig(difficulty: Difficulty): DifficultyConfig {
  return DIFFICULTY_CONFIG[difficulty] ?? DIFFICULTY_CONFIG[DEFAULT_DIFFICULTY];
}

// ---------------------------------------------------------------------------------------
// Medals (height milestones)
// ---------------------------------------------------------------------------------------

export interface MedalDef {
  id: MedalId;
  height: number;
  label: string;
  title: string;
  color: string;
  accent: string;
}

export const MEDALS: readonly MedalDef[] = [
  {
    id: 'bronze',
    height: 10,
    label: '青铜',
    title: '10 层 · 青铜奖牌',
    color: '#e0965f',
    accent: '#ffe1c2',
  },
  {
    id: 'silver',
    height: 20,
    label: '白银',
    title: '20 层 · 白银奖牌',
    color: '#aebbd4',
    accent: '#f5f9ff',
  },
  {
    id: 'gold',
    height: 40,
    label: '黄金',
    title: '40 层 · 黄金奖牌',
    color: '#ffd166',
    accent: '#fff4c9',
  },
  {
    id: 'diamond',
    height: 60,
    label: '钻石',
    title: '60 层 · 钻石奖牌',
    color: '#6ee7f9',
    accent: '#e6fcff',
  },
];

/** 已达到的最高奖牌（按高度）；不到第一枚门槛时返回 null。 */
export function medalForHeight(height: number): MedalDef | null {
  if (!Number.isFinite(height)) return null;
  const safe = Math.floor(height);
  for (let index = MEDALS.length - 1; index >= 0; index -= 1) {
    const medal = MEDALS[index];
    if (medal && safe >= medal.height) return medal;
  }
  return null;
}

/** 恰好在这一层达成的奖牌里程碑；不是里程碑层返回 null。 */
export function milestoneForHeight(height: number): MedalDef | null {
  if (!Number.isFinite(height)) return null;
  const safe = Math.floor(height);
  return MEDALS.find((medal) => medal.height === safe) ?? null;
}

/** 下一枚尚未达成的奖牌；全部达成后返回 null。 */
export function nextMedalForHeight(height: number): MedalDef | null {
  if (!Number.isFinite(height)) return MEDALS[0] ?? null;
  const safe = Math.floor(height);
  return MEDALS.find((medal) => medal.height > safe) ?? null;
}

// ---------------------------------------------------------------------------------------
// Persistence types & helpers
// ---------------------------------------------------------------------------------------

export const SETTINGS_KEY = 'settings';
export const BEST_KEY = 'best';
export const STATS_KEY = 'stats';

export const MAX_SCORE = 99_999_999;
export const MAX_HEIGHT = 99_999;
export const MAX_STAT_VALUE = 999_999_999;

export interface StackingSettings {
  difficulty: Difficulty;
}

export interface BestRecord {
  score: number;
  height: number;
  perfect: number;
}

export type BestScores = Record<Difficulty, BestRecord>;

export interface StackingStats {
  plays: number;
  totalBlocks: number;
  totalPerfects: number;
  totalScore: number;
  bestCombo: number;
}

export function defaultSettings(): StackingSettings {
  return { difficulty: DEFAULT_DIFFICULTY };
}

export function emptyBestRecord(): BestRecord {
  return { score: 0, height: 0, perfect: 0 };
}

export function emptyBestScores(): BestScores {
  return {
    casual: emptyBestRecord(),
    standard: emptyBestRecord(),
    challenge: emptyBestRecord(),
  };
}

export function emptyStats(): StackingStats {
  return { plays: 0, totalBlocks: 0, totalPerfects: 0, totalScore: 0, bestCombo: 0 };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function sanitizeInt(raw: unknown, max: number): number {
  let value: number;
  if (typeof raw === 'number') {
    value = raw;
  } else if (typeof raw === 'string' && raw.trim() !== '') {
    value = Number(raw);
  } else {
    return 0;
  }
  if (!Number.isFinite(value)) return 0;
  return Math.min(max, Math.max(0, Math.floor(value)));
}

/** 清洗设置：缺失/损坏一律回到默认难度。 */
export function sanitizeSettings(raw: unknown): StackingSettings {
  if (isRecord(raw) && isDifficulty(raw.difficulty)) {
    return { difficulty: raw.difficulty };
  }
  return defaultSettings();
}

/** 清洗各难度最佳纪录：非法值归零，完美次数不会超过最高层数，数值上限受控。 */
export function sanitizeBestScores(raw: unknown): BestScores {
  const result = emptyBestScores();
  if (!isRecord(raw)) return result;
  for (const id of DIFFICULTY_IDS) {
    const entry = raw[id];
    if (!isRecord(entry)) continue;
    const height = sanitizeInt(entry.height, MAX_HEIGHT);
    result[id] = {
      score: sanitizeInt(entry.score, MAX_SCORE),
      height,
      perfect: Math.min(height, sanitizeInt(entry.perfect, MAX_HEIGHT)),
    };
  }
  return result;
}

/** 清洗游玩统计：非负整数并保持 完美 ≤ 方块、最高连击 ≤ 总完美数 的一致性。 */
export function sanitizeStats(raw: unknown): StackingStats {
  if (!isRecord(raw)) return emptyStats();
  const totalBlocks = sanitizeInt(raw.totalBlocks, MAX_STAT_VALUE);
  const totalPerfects = Math.min(totalBlocks, sanitizeInt(raw.totalPerfects, MAX_STAT_VALUE));
  return {
    plays: sanitizeInt(raw.plays, MAX_STAT_VALUE),
    totalBlocks,
    totalPerfects,
    totalScore: sanitizeInt(raw.totalScore, MAX_STAT_VALUE),
    bestCombo: Math.min(totalPerfects, sanitizeInt(raw.bestCombo, MAX_STAT_VALUE)),
  };
}

/** 只有得分为正且严格超过旧纪录才算新纪录（0 分不破纪录）。 */
export function isNewBest(score: number, previousBest: number): boolean {
  return (
    Number.isFinite(score) && Number.isFinite(previousBest) && score > 0 && score > previousBest
  );
}

export interface BestUpdate {
  best: BestScores;
  newRecord: boolean;
  newHeight: boolean;
  newPerfect: boolean;
}

/** 把一局结算合并进各难度最佳纪录，返回新对象（不修改入参）。 */
export function applyRunToBest(
  best: BestScores,
  difficulty: Difficulty,
  summary: RunSummary,
): BestUpdate {
  const base = sanitizeBestScores(best);
  const target = isDifficulty(difficulty) ? difficulty : DEFAULT_DIFFICULTY;
  const prev = base[target];
  const score = sanitizeInt(summary?.score, MAX_SCORE);
  const height = sanitizeInt(summary?.height, MAX_HEIGHT);
  const perfect = Math.min(height, sanitizeInt(summary?.perfectCount, MAX_HEIGHT));
  const newRecord = isNewBest(score, prev.score);
  const newHeight = height > prev.height;
  const newPerfect = perfect > prev.perfect;
  const next: BestScores = {
    casual: { ...base.casual },
    standard: { ...base.standard },
    challenge: { ...base.challenge },
  };
  next[target] = {
    score: Math.max(prev.score, score),
    height: Math.max(prev.height, height),
    perfect: Math.max(prev.perfect, perfect),
  };
  return { best: next, newRecord, newHeight, newPerfect };
}

/** 把一局结算累加进游玩统计，返回新对象（不修改入参）。 */
export function applyRunToStats(stats: StackingStats, summary: RunSummary): StackingStats {
  const base = sanitizeStats(stats);
  const height = sanitizeInt(summary?.height, MAX_HEIGHT);
  const perfect = Math.min(height, sanitizeInt(summary?.perfectCount, MAX_HEIGHT));
  const score = sanitizeInt(summary?.score, MAX_SCORE);
  const streak = Math.min(perfect, sanitizeInt(summary?.bestStreak, MAX_HEIGHT));
  return {
    plays: Math.min(MAX_STAT_VALUE, base.plays + 1),
    totalBlocks: Math.min(MAX_STAT_VALUE, base.totalBlocks + height),
    totalPerfects: Math.min(MAX_STAT_VALUE, base.totalPerfects + perfect),
    totalScore: Math.min(MAX_STAT_VALUE, base.totalScore + score),
    bestCombo: Math.max(base.bestCombo, streak),
  };
}

// ---------------------------------------------------------------------------------------
// Scoring helpers
// ---------------------------------------------------------------------------------------

export interface LayerScore {
  basePoints: number;
  perfectBonus: number;
  multiplier: number;
  points: number;
}

/** 第 layer 层（1 起）的基础分：前 10 层 10 分，之后每 10 层 +5。 */
export function basePointsForLayer(layer: number): number {
  const safe = Number.isFinite(layer) ? Math.max(1, Math.floor(layer)) : 1;
  const tier = Math.floor((safe - 1) / HEIGHT_BONUS_STEP);
  return BASE_LAYER_POINTS + HEIGHT_BONUS_POINTS * Math.min(tier, 999);
}

/** 连续完美 perfectStreak 次时的得分倍率：1 → ×1，2 → ×1.5 … 5 次及以上封顶 ×3。 */
export function comboMultiplierFor(perfectStreak: number): number {
  const streak = Number.isFinite(perfectStreak) ? Math.floor(perfectStreak) : 0;
  if (streak < 2) return 1;
  const maxSteps = Math.round((MAX_COMBO_MULTIPLIER - 1) / COMBO_MULTIPLIER_STEP);
  const steps = Math.min(maxSteps, streak - 1);
  return 1 + steps * COMBO_MULTIPLIER_STEP;
}

/** 单层得分 = round((基础分 + 完美奖励) × 倍率)；非完美时倍率为 1、无完美奖励。 */
export function computeLayerScore(
  layer: number,
  perfect: boolean,
  perfectStreak: number,
): LayerScore {
  const basePoints = basePointsForLayer(layer);
  const multiplier = perfect ? comboMultiplierFor(perfectStreak) : 1;
  const perfectBonus = perfect ? PERFECT_BONUS : 0;
  const points = Math.round((basePoints + perfectBonus) * multiplier);
  return { basePoints, perfectBonus, multiplier, points };
}

/** 把得分倍率格式化为界面文本（1 → "1"，1.5 → "1.5"，2 → "2"，2.5 → "2.5"）。 */
export function formatMultiplier(multiplier: number): string {
  if (!Number.isFinite(multiplier)) return '1';
  const rounded = Math.round(multiplier * 100) / 100;
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1);
}

/** 千分位格式化非负整数分数。 */
export function formatScore(value: number): string {
  const safe = Number.isFinite(value) ? Math.max(0, Math.floor(value)) : 0;
  return String(safe).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

// ---------------------------------------------------------------------------------------
// Geometry & speed helpers
// ---------------------------------------------------------------------------------------

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/** 第 layer 层（1 起）的横移速度，随层数递增并封顶于 maxSpeed。 */
export function speedForLayer(difficulty: Difficulty, layer: number): number {
  const config = difficultyConfig(difficulty);
  const safe = Number.isFinite(layer) ? Math.max(1, Math.floor(layer)) : 1;
  const speed = config.baseSpeed + config.speedPerLayer * (safe - 1);
  return Math.round(Math.min(config.maxSpeed, speed) * 1000) / 1000;
}

/**
 * 当前积木宽度下的完美判定容差（世界单位）。
 * 容差 = min(最大容差, max(难度下限, 宽度 × 比例))，并始终限制在宽度的 45% 以内，
 * 因此容差恒小于积木宽度——再窄的积木也仍可能失手。
 */
export function effectiveTolerance(config: DifficultyConfig, width: number): number {
  if (!Number.isFinite(width) || width <= 0) return 0;
  const raw = Math.min(
    config.perfectTolerance,
    Math.max(config.minTolerance, width * config.toleranceRatio),
  );
  return Math.min(raw, width * 0.45);
}

// ---------------------------------------------------------------------------------------
// Engine state types
// ---------------------------------------------------------------------------------------

export interface TowerBlock {
  /** 0 = 基座；1 起为玩家叠上的积木。 */
  layer: number;
  /** 左边缘（世界单位）。 */
  x: number;
  width: number;
  /** 是否由完美对齐放下（不裁切）。 */
  perfect: boolean;
}

export interface MovingBlock {
  layer: number;
  x: number;
  width: number;
  dir: 1 | -1;
  speed: number;
}

export interface FallingBlock {
  layer: number;
  x: number;
  width: number;
  /** 距落点（上一层顶面）的剩余高度（世界单位），落地为 0。 */
  dropOffset: number;
  /** 当前下落速度（世界单位 / 秒，向下为正）。 */
  velocity: number;
}

export interface MissedBlock {
  layer: number;
  x: number;
  width: number;
}

export interface PlacementResult {
  layer: number;
  perfect: boolean;
  /** 是否发生了裁切（成功落块且非完美）。 */
  cut: boolean;
  cutSide: 'none' | 'left' | 'right';
  /** 被裁掉的悬挑宽度（世界单位）。 */
  cutWidth: number;
  /** 裁切前与上一层的重叠宽度（世界单位）。 */
  overlap: number;
  /** 落块时的原始左边缘（未经完美吸附）。 */
  rawX: number;
  /** 与上一层左边缘的偏差（rawX - 上一层 x）。 */
  offset: number;
  /** 本次完美判定的容差（世界单位）。 */
  tolerance: number;
  /** 新积木最终位置与宽度。 */
  x: number;
  width: number;
  /** 落块前（上一层）的宽度。 */
  widthBefore: number;
  basePoints: number;
  perfectBonus: number;
  multiplier: number;
  points: number;
  /** 本层结算后的连续完美次数（裁切后为 0）。 */
  perfectStreak: number;
  /** 本层结算后的塔高（层数）。 */
  height: number;
  /** 本层结算后的总分。 */
  score: number;
}

export interface RunSummary {
  difficulty: Difficulty;
  score: number;
  height: number;
  perfectCount: number;
  bestStreak: number;
  cuts: number;
  medal: MedalId | null;
}

export type StackingEvent =
  | { type: 'land'; result: PlacementResult }
  | { type: 'milestone'; height: number; medal: MedalDef }
  | { type: 'game-over'; summary: RunSummary; missed: MissedBlock };

export interface StackingEngineOptions {
  difficulty?: Difficulty;
  /** 可注入随机源：每次生成新积木消耗 2 次采样（位置、方向），默认 Math.random。 */
  rng?: () => number;
}

function createFoundation(): TowerBlock {
  return {
    layer: FOUNDATION_LAYER,
    x: (FIELD_WIDTH - BASE_WIDTH) / 2,
    width: BASE_WIDTH,
    perfect: false,
  };
}

// ---------------------------------------------------------------------------------------
// Engine
// ---------------------------------------------------------------------------------------

/** 一局叠叠高的完整状态机：idle → playing（moving ⇄ falling）→ over。 */
export class StackingEngine {
  status: StackingStatus = 'idle';
  phase: StackingPhase = 'none';
  difficulty: Difficulty;
  blocks: TowerBlock[];
  moving: MovingBlock | null = null;
  falling: FallingBlock | null = null;
  height = 0;
  score = 0;
  perfectStreak = 0;
  perfectCount = 0;
  bestStreak = 0;
  cuts = 0;
  lastResult: PlacementResult | null = null;
  lastMiss: MissedBlock | null = null;

  private readonly rng: () => number;

  constructor(options: StackingEngineOptions = {}) {
    this.difficulty = isDifficulty(options.difficulty) ? options.difficulty : DEFAULT_DIFFICULTY;
    this.rng = typeof options.rng === 'function' ? options.rng : Math.random;
    this.blocks = [createFoundation()];
  }

  get config(): DifficultyConfig {
    return difficultyConfig(this.difficulty);
  }

  get topBlock(): TowerBlock {
    return this.blocks[this.blocks.length - 1] ?? createFoundation();
  }

  /** 下一块将要叠上的层号。 */
  get nextLayer(): number {
    return this.height + 1;
  }

  /** 切换难度并回到 idle（未完成的一局不计入统计）。 */
  setDifficulty(difficulty: Difficulty): void {
    this.difficulty = isDifficulty(difficulty) ? difficulty : DEFAULT_DIFFICULTY;
    this.reset();
  }

  /** 重置为一局未开始的状态；不会回溯 rng 序列。 */
  reset(): void {
    this.status = 'idle';
    this.phase = 'none';
    this.blocks = [createFoundation()];
    this.moving = null;
    this.falling = null;
    this.height = 0;
    this.score = 0;
    this.perfectStreak = 0;
    this.perfectCount = 0;
    this.bestStreak = 0;
    this.cuts = 0;
    this.lastResult = null;
    this.lastMiss = null;
  }

  /** 开始新的一局，并生成第 1 块横移积木（消耗 2 次 rng 采样）。 */
  start(): void {
    this.reset();
    this.status = 'playing';
    this.spawnMovingBlock();
  }

  /** 在横移阶段落块；其他阶段返回 false 且不改变状态。 */
  drop(): boolean {
    if (this.status !== 'playing' || this.phase !== 'moving') return false;
    const moving = this.moving;
    if (!moving) return false;
    this.falling = {
      layer: moving.layer,
      x: moving.x,
      width: moving.width,
      dropOffset: FALL_DISTANCE,
      velocity: 0,
    };
    this.moving = null;
    this.phase = 'falling';
    return true;
  }

  /**
   * 推进一帧（秒）。dt 会被钳制到 [0, MAX_STEP_SECONDS]，非有限值按 0 处理。
   * 返回本帧发生的事件：land（成功落块）、milestone（奖牌里程碑）、game-over（完全错开）。
   */
  update(dtSeconds: number): StackingEvent[] {
    const events: StackingEvent[] = [];
    if (this.status !== 'playing') return events;
    const dt = Number.isFinite(dtSeconds) ? clamp(dtSeconds, 0, MAX_STEP_SECONDS) : 0;
    if (dt <= 0) return events;

    if (this.phase === 'moving') {
      if (this.moving) this.advanceMoving(this.moving, dt);
      return events;
    }

    if (this.phase === 'falling' && this.falling) {
      const fall = this.falling;
      fall.velocity += FALL_GRAVITY * dt;
      fall.dropOffset -= fall.velocity * dt;
      if (fall.dropOffset > 0) return events;
      fall.dropOffset = 0;
      this.land(events);
    }
    return events;
  }

  /** 当前一局的结算摘要。 */
  summary(): RunSummary {
    return {
      difficulty: this.difficulty,
      score: this.score,
      height: this.height,
      perfectCount: this.perfectCount,
      bestStreak: this.bestStreak,
      cuts: this.cuts,
      medal: medalForHeight(this.height)?.id ?? null,
    };
  }

  // -------------------------------------------------------------------------------------
  // Internals
  // -------------------------------------------------------------------------------------

  private sample(): number {
    try {
      const value = this.rng();
      return Number.isFinite(value) ? clamp(value, 0, 1) : 0.5;
    } catch {
      return 0.5;
    }
  }

  private spawnMovingBlock(): void {
    const top = this.topBlock;
    const layer = this.height + 1;
    const width = top.width;
    const range = Math.max(0, FIELD_WIDTH - width);
    const positionSample = this.sample();
    const directionSample = this.sample();
    const x = range * positionSample;
    const dir: 1 | -1 = directionSample >= 0.5 ? 1 : -1;
    this.moving = { layer, x, width, dir, speed: speedForLayer(this.difficulty, layer) };
    this.phase = 'moving';
  }

  private advanceMoving(moving: MovingBlock, dt: number): void {
    const range = Math.max(0, FIELD_WIDTH - moving.width);
    if (range <= 0) {
      moving.x = 0;
      return;
    }
    let x = moving.x + moving.dir * moving.speed * dt;
    for (let bounce = 0; bounce < 4 && (x < 0 || x > range); bounce += 1) {
      if (x < 0) {
        x = -x;
        moving.dir = 1;
      }
      if (x > range) {
        x = 2 * range - x;
        moving.dir = -1;
      }
    }
    moving.x = clamp(x, 0, range);
  }

  private land(events: StackingEvent[]): void {
    const fall = this.falling;
    if (!fall) return;
    this.falling = null;
    const top = this.topBlock;
    const layer = fall.layer;
    const rawX = fall.x;
    const offset = rawX - top.x;
    const tolerance = effectiveTolerance(this.config, fall.width);

    if (Math.abs(offset) <= tolerance) {
      // Perfect alignment: snap onto the previous block, keep full width.
      const block: TowerBlock = { layer, x: top.x, width: top.width, perfect: true };
      this.blocks.push(block);
      this.height = layer;
      this.perfectStreak += 1;
      this.perfectCount += 1;
      this.bestStreak = Math.max(this.bestStreak, this.perfectStreak);
      const parts = computeLayerScore(layer, true, this.perfectStreak);
      this.score += parts.points;
      const result: PlacementResult = {
        layer,
        perfect: true,
        cut: false,
        cutSide: 'none',
        cutWidth: 0,
        overlap: fall.width,
        rawX,
        offset,
        tolerance,
        x: block.x,
        width: block.width,
        widthBefore: top.width,
        basePoints: parts.basePoints,
        perfectBonus: parts.perfectBonus,
        multiplier: parts.multiplier,
        points: parts.points,
        perfectStreak: this.perfectStreak,
        height: this.height,
        score: this.score,
      };
      this.lastResult = result;
      events.push({ type: 'land', result });
      const medal = milestoneForHeight(this.height);
      if (medal) events.push({ type: 'milestone', height: this.height, medal });
      this.spawnMovingBlock();
      return;
    }

    const left = Math.max(top.x, rawX);
    const right = Math.min(top.x + top.width, rawX + fall.width);
    const overlap = right - left;
    if (overlap <= 0) {
      // No overlap at all: the tower topples.
      this.status = 'over';
      this.phase = 'none';
      this.moving = null;
      this.lastResult = null;
      this.lastMiss = { layer, x: rawX, width: fall.width };
      this.perfectStreak = 0;
      events.push({
        type: 'game-over',
        summary: this.summary(),
        missed: { ...this.lastMiss },
      });
      return;
    }

    // Partial overlap: keep the overlap, trim the overhang.
    const cutSide: 'left' | 'right' = rawX < top.x ? 'left' : 'right';
    const cutWidth = Math.max(0, fall.width - overlap);
    const block: TowerBlock = { layer, x: left, width: overlap, perfect: false };
    this.blocks.push(block);
    this.height = layer;
    this.perfectStreak = 0;
    this.cuts += 1;
    const parts = computeLayerScore(layer, false, 0);
    this.score += parts.points;
    const result: PlacementResult = {
      layer,
      perfect: false,
      cut: true,
      cutSide,
      cutWidth,
      overlap,
      rawX,
      offset,
      tolerance,
      x: block.x,
      width: block.width,
      widthBefore: top.width,
      basePoints: parts.basePoints,
      perfectBonus: parts.perfectBonus,
      multiplier: parts.multiplier,
      points: parts.points,
      perfectStreak: 0,
      height: this.height,
      score: this.score,
    };
    this.lastResult = result;
    events.push({ type: 'land', result });
    const medal = milestoneForHeight(this.height);
    if (medal) events.push({ type: 'milestone', height: this.height, medal });
    this.spawnMovingBlock();
  }
}
