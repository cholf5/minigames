/**
 * 沙包投准（cornhole）— 纯规则引擎。
 *
 * 世界坐标是投掷者视角的顶视平面：x 为横向（0 居中，负左正右），y 为纵深
 * （0 是投掷线，向斜板方向递增），z 为离地高度。沙包从投掷线沿抛物线飞出：
 * 飞行中受侧风（横向加速度）影响；落地后按恢复系数弹跳 1–2 次、再滑行减速，
 * 最终停点决定得分——洞内 3 分、板上 1 分、板外 0 分；弹跳或滑行途中进入洞口也会入洞。
 *
 * 连击：连续命中（上板或进洞）累积连击，第 n 次连续命中额外奖励 min(n - 1, 3) 分；
 * 脱靶清零连击。1 局 8 个沙包。
 *
 * 每投之前按难度从可注入的 rng 掷出侧风（简单模式恒为 0 风，但仍消耗一次随机数，
 * 保证随机序列稳定）。物理使用固定步长积分（1/120 s 累加器），相同输入 + 相同随机源
 * 必定得到完全相同的落点与总分。引擎不访问 DOM、不读时钟、不调用 sound。
 */

export const GAME_ID = 'cornhole';

export type Difficulty = 'easy' | 'normal' | 'hard';
export type CornholeStatus = 'idle' | 'aiming' | 'flying' | 'result' | 'finished';
export type BagOutcome = 'hole' | 'board' | 'miss';
export type BagPhase = 'flight' | 'bounce' | 'slide' | 'rest';

export interface Point {
  x: number;
  y: number;
}

export interface TrajectoryPoint {
  x: number;
  y: number;
  z: number;
}

export interface ThrowParams {
  /** 横向瞄准，-1 最左 … 0 正中 … +1 最右。 */
  aim: number;
  /** 力度 0…1。 */
  power: number;
}

export interface ThrowPrediction {
  /** 第一次触地（或直接入洞）的平面坐标。 */
  landing: Point;
  /** 最终停下（或落入洞口）的位置。 */
  rest: Point;
  outcome: BagOutcome;
  inHole: boolean;
  basePoints: number;
  /** 供落点预测虚线使用的采样轨迹（含 z 高度）。 */
  trajectory: TrajectoryPoint[];
  /** 从出手到停下的总时长（秒）。 */
  flightTime: number;
}

export interface PredictOptions {
  difficulty?: Difficulty;
  /** 侧风 -1…1；不传视为无风。 */
  wind?: number;
  /** 每隔多少个物理步采样一次轨迹点。 */
  sampleEvery?: number;
}

export interface RestingBag {
  id: number;
  x: number;
  y: number;
  outcome: BagOutcome;
  inHole: boolean;
  base: number;
  comboBonus: number;
  points: number;
}

export interface ActiveBag {
  id: number;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  phase: BagPhase;
  bounces: number;
  inHole: boolean;
  wind: number;
}

export interface BagResult {
  id: number;
  outcome: BagOutcome;
  /** 停下时的位置（入洞则记为洞心）。 */
  x: number;
  y: number;
  inHole: boolean;
  base: number;
  comboBonus: number;
  /** 本袋之后的连击数（脱靶为 0）。 */
  combo: number;
  points: number;
  total: number;
}

export interface RoundSummary {
  total: number;
  throws: number;
  holeCount: number;
  boardCount: number;
  missCount: number;
  bestCombo: number;
}

export type CornholeEvent =
  | {
      type: 'impact';
      id: number;
      x: number;
      y: number;
      strength: number;
      bounced: boolean;
    }
  | ({ type: 'rest' } & BagResult)
  | { type: 'ready'; wind: number; bagsThrown: number }
  | { type: 'finish'; summary: RoundSummary };

export interface DifficultyConfig {
  id: Difficulty;
  label: string;
  shortLabel: string;
  blurb: string;
  holeRadius: number;
  /** 该难度下单次掷风的最大绝对值（-maxWind…+maxWind）。 */
  maxWind: number;
  /** 是否显示落点预测虚线辅助。 */
  guide: boolean;
}

/** 一局投出的沙包数。 */
export const BAGS_PER_ROUND = 8;

export const HOLE_POINTS = 3;
export const BOARD_POINTS = 1;
export const MISS_POINTS = 0;
/** 连击额外加分上限（第 2 连 +1，第 3 连 +2，第 4 连起 +3）。 */
export const MAX_COMBO_BONUS = 3;

export const POINTS_BY_OUTCOME: Readonly<Record<BagOutcome, number>> = {
  hole: HOLE_POINTS,
  board: BOARD_POINTS,
  miss: MISS_POINTS,
};

// ---------------------------------------------------------------------------------------
// Board geometry (world plane, abstract units ≈ cm)
// ---------------------------------------------------------------------------------------

export const THROW_ORIGIN_X = 0;
export const THROW_ORIGIN_Y = 0;
/** 板面横向范围：[-BOARD_HALF_WIDTH, +BOARD_HALF_WIDTH]。 */
export const BOARD_HALF_WIDTH = 180;
export const BOARD_NEAR_Y = 440;
export const BOARD_LENGTH = 520;
export const BOARD_FAR_Y = BOARD_NEAR_Y + BOARD_LENGTH;
export const HOLE_X = 0;
export const HOLE_Y = BOARD_NEAR_Y + 360;
/** 标准难度的洞口半径（也是 classifyRest 的默认半径）。 */
export const HOLE_RADIUS = 54;
/** 沙包视觉/碰撞参考半径（世界单位）。 */
export const BAG_RADIUS = 27;
/** 绘制投影像素时使用的最远纵深（覆盖最大力度下的落点）。 */
export const WORLD_FAR_Y = 1260;

// ---------------------------------------------------------------------------------------
// Throw & flight physics
// ---------------------------------------------------------------------------------------

/** |aim| = 1 时的出手偏角（弧度）。 */
export const AIM_MAX_ANGLE = 0.22;
export const MIN_LAUNCH_SPEED = 520;
export const MAX_LAUNCH_SPEED = 1150;
export const MIN_LAUNCH_VZ = 380;
export const MAX_LAUNCH_VZ = 660;
export const GRAVITY = 1400;
/** |wind| = 1 时沙包在空中受到的横向加速度（单位/秒²）。 */
export const WIND_ACCEL = 420;

/** 落地后竖直速度的反弹系数。 */
export const BOUNCE_RESTITUTION = 0.28;
/** 反弹后的竖直初速度低于该值就不再弹起，转为滑行。 */
export const BOUNCE_MIN_VZ = 110;
export const MAX_BOUNCES = 2;
/** 每次弹跳时水平速度保留比例。 */
export const BOUNCE_DAMP = 0.28;
/** 从最后一次弹跳转入滑行时水平速度保留比例。 */
export const SLIDE_DAMP = 0.38;
/** 滑行减速度（单位/秒²）。 */
export const SLIDE_DECEL = 1100;
/** 滑行速度低于该值即停下。 */
export const STOP_SPEED = 18;

export const PHYSICS_STEP = 1 / 120;
export const MAX_ADVANCE_SECONDS = 0.25;
export const MAX_STEPS_PER_ADVANCE = 64;
/** 'result' 状态停留时长（毫秒），之后自动进入下一袋或结算。 */
export const RESULT_HOLD_MS = 650;
/** 无操作时的最大预测步数上限（秒）。 */
export const PREDICT_MAX_SECONDS = 6;

export const DIFFICULTY_IDS: readonly Difficulty[] = ['easy', 'normal', 'hard'];
export const DEFAULT_DIFFICULTY: Difficulty = 'normal';

export const DIFFICULTY_CONFIG: Readonly<Record<Difficulty, DifficultyConfig>> = {
  easy: {
    id: 'easy',
    label: '简单',
    shortLabel: '简单',
    blurb: '大洞 · 无风 · 落点预测',
    holeRadius: 68,
    maxWind: 0,
    guide: true,
  },
  normal: {
    id: 'normal',
    label: '标准',
    shortLabel: '标准',
    blurb: '标准洞 · 微风 · 8 袋',
    holeRadius: 54,
    maxWind: 0.38,
    guide: false,
  },
  hard: {
    id: 'hard',
    label: '精准挑战',
    shortLabel: '精准',
    blurb: '小洞 · 强风 · 连击冲分',
    holeRadius: 42,
    maxWind: 0.85,
    guide: false,
  },
};

export function isDifficulty(value: unknown): value is Difficulty {
  return value === 'easy' || value === 'normal' || value === 'hard';
}

export function difficultyConfig(difficulty: Difficulty): DifficultyConfig {
  return DIFFICULTY_CONFIG[difficulty] ?? DIFFICULTY_CONFIG[DEFAULT_DIFFICULTY];
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function safeNumber(value: unknown, fallback = 0): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

// ---------------------------------------------------------------------------------------
// Scoring helpers
// ---------------------------------------------------------------------------------------

/** 以洞口半径为 `holeRadius` 的难度判定停点归属。边界一律包含：洞内优先于板上。 */
export function classifyRest(x: number, y: number, holeRadius: number = HOLE_RADIUS): BagOutcome {
  if (!Number.isFinite(x) || !Number.isFinite(y)) return 'miss';
  const radius = Number.isFinite(holeRadius) && holeRadius > 0 ? holeRadius : HOLE_RADIUS;
  if (Math.hypot(x - HOLE_X, y - HOLE_Y) <= radius) return 'hole';
  if (x >= -BOARD_HALF_WIDTH && x <= BOARD_HALF_WIDTH && y >= BOARD_NEAR_Y && y <= BOARD_FAR_Y) {
    return 'board';
  }
  return 'miss';
}

export function pointsForOutcome(outcome: BagOutcome): number {
  return POINTS_BY_OUTCOME[outcome] ?? MISS_POINTS;
}

/** 第 combo 次连续命中（含本次）的额外连击加分。 */
export function comboBonusFor(combo: number): number {
  if (!Number.isFinite(combo) || combo < 2) return 0;
  return Math.min(MAX_COMBO_BONUS, Math.floor(combo) - 1);
}

/** n 个沙包全部进洞时的理论最高总分（含连击加分）。 */
export function maxTotalScore(bags: number = BAGS_PER_ROUND): number {
  const count = clamp(Math.floor(safeNumber(bags, BAGS_PER_ROUND)), 0, 10_000);
  let total = 0;
  for (let index = 1; index <= count; index += 1) {
    total += HOLE_POINTS + comboBonusFor(index);
  }
  return total;
}

export const MAX_TOTAL_SCORE = maxTotalScore(BAGS_PER_ROUND);

// ---------------------------------------------------------------------------------------
// Simulation core
// ---------------------------------------------------------------------------------------

interface SimImpact {
  x: number;
  y: number;
  strength: number;
  bounced: boolean;
}

function launchVelocity(params: ThrowParams): {
  aim: number;
  power: number;
  vx: number;
  vy: number;
  vz: number;
} {
  const aim = clamp(safeNumber(params?.aim, 0), -1, 1);
  const power = clamp(safeNumber(params?.power, 0), 0, 1);
  const angle = aim * AIM_MAX_ANGLE;
  const speed = MIN_LAUNCH_SPEED + (MAX_LAUNCH_SPEED - MIN_LAUNCH_SPEED) * power;
  const vz = MIN_LAUNCH_VZ + (MAX_LAUNCH_VZ - MIN_LAUNCH_VZ) * power;
  return {
    aim,
    power,
    vx: Math.sin(angle) * speed,
    vy: Math.cos(angle) * speed,
    vz,
  };
}

function isInsideHole(x: number, y: number, holeRadius: number): boolean {
  return Math.hypot(x - HOLE_X, y - HOLE_Y) <= holeRadius;
}

function captureInHole(bag: ActiveBag): void {
  bag.x = HOLE_X;
  bag.y = HOLE_Y;
  bag.z = 0;
  bag.vx = 0;
  bag.vy = 0;
  bag.vz = 0;
  bag.inHole = true;
  bag.phase = 'rest';
}

function restBag(bag: ActiveBag): void {
  bag.z = 0;
  bag.vx = 0;
  bag.vy = 0;
  bag.vz = 0;
  bag.phase = 'rest';
}

/** Advances one bag by a fixed physics step. Returns ground impacts for UI feedback. */
function stepBag(bag: ActiveBag, dt: number, holeRadius: number, impacts: SimImpact[]): void {
  if (bag.phase === 'rest') return;

  if (bag.phase === 'slide') {
    const speed = Math.hypot(bag.vx, bag.vy);
    if (speed <= STOP_SPEED) {
      restBag(bag);
      return;
    }
    const nextSpeed = Math.max(0, speed - SLIDE_DECEL * dt);
    if (nextSpeed <= 0) {
      restBag(bag);
      return;
    }
    const scale = nextSpeed / speed;
    bag.vx *= scale;
    bag.vy *= scale;
    bag.x += bag.vx * dt;
    bag.y += bag.vy * dt;
    if (isInsideHole(bag.x, bag.y, holeRadius)) {
      captureInHole(bag);
      return;
    }
    if (nextSpeed <= STOP_SPEED) restBag(bag);
    return;
  }

  // Airborne: initial flight or a bounce hop. Wind pushes sideways only while airborne.
  bag.vx += bag.wind * WIND_ACCEL * dt;
  bag.x += bag.vx * dt;
  bag.y += bag.vy * dt;
  bag.z += bag.vz * dt;
  bag.vz -= GRAVITY * dt;

  if (bag.z > 0 || bag.vz >= 0) return;

  // Ground contact.
  const impact = -bag.vz;
  bag.z = 0;
  if (isInsideHole(bag.x, bag.y, holeRadius)) {
    impacts.push({ x: bag.x, y: bag.y, strength: impact, bounced: false });
    captureInHole(bag);
    return;
  }
  const rebound = impact * BOUNCE_RESTITUTION;
  if (bag.bounces < MAX_BOUNCES && rebound >= BOUNCE_MIN_VZ) {
    bag.bounces += 1;
    bag.vz = rebound;
    bag.vx *= BOUNCE_DAMP;
    bag.vy *= BOUNCE_DAMP;
    bag.phase = 'bounce';
    impacts.push({ x: bag.x, y: bag.y, strength: impact, bounced: true });
    return;
  }
  bag.vz = 0;
  bag.vx *= SLIDE_DAMP;
  bag.vy *= SLIDE_DAMP;
  bag.phase = 'slide';
  impacts.push({ x: bag.x, y: bag.y, strength: impact, bounced: false });
  if (Math.hypot(bag.vx, bag.vy) <= STOP_SPEED) restBag(bag);
}

/** 纯函数预测一次投掷的落点、停点与轨迹（不含连击/总分）。 */
export function predictThrow(params: ThrowParams, options: PredictOptions = {}): ThrowPrediction {
  const difficulty = isDifficulty(options.difficulty) ? options.difficulty : DEFAULT_DIFFICULTY;
  const config = difficultyConfig(difficulty);
  const wind = clamp(safeNumber(options.wind, 0), -1, 1);
  const sampleEvery = clamp(Math.floor(safeNumber(options.sampleEvery, 4)), 1, 60);
  const launch = launchVelocity(params);
  const bag: ActiveBag = {
    id: 0,
    x: THROW_ORIGIN_X,
    y: THROW_ORIGIN_Y,
    z: 0,
    vx: launch.vx,
    vy: launch.vy,
    vz: launch.vz,
    phase: 'flight',
    bounces: 0,
    inHole: false,
    wind,
  };
  const trajectory: TrajectoryPoint[] = [{ x: bag.x, y: bag.y, z: bag.z }];
  const impacts: SimImpact[] = [];
  let landing: Point | null = null;
  let steps = 0;
  const maxSteps = Math.ceil(PREDICT_MAX_SECONDS / PHYSICS_STEP);
  while (bag.phase !== 'rest' && steps < maxSteps) {
    stepBag(bag, PHYSICS_STEP, config.holeRadius, impacts);
    steps += 1;
    for (const impact of impacts) {
      if (!landing) landing = { x: impact.x, y: impact.y };
    }
    impacts.length = 0;
    if (steps % sampleEvery === 0) trajectory.push({ x: bag.x, y: bag.y, z: bag.z });
  }
  const last = trajectory[trajectory.length - 1];
  if (!last || last.x !== bag.x || last.y !== bag.y || last.z !== bag.z) {
    trajectory.push({ x: bag.x, y: bag.y, z: bag.z });
  }
  const outcome: BagOutcome = bag.inHole ? 'hole' : classifyRest(bag.x, bag.y, config.holeRadius);
  return {
    landing: landing ?? { x: bag.x, y: bag.y },
    rest: { x: bag.x, y: bag.y },
    outcome,
    inHole: bag.inHole,
    basePoints: pointsForOutcome(outcome),
    trajectory,
    flightTime: steps * PHYSICS_STEP,
  };
}

/** 按难度掷出下一次侧风：wind ∈ [-maxWind, +maxWind]。每次恰好消耗一次 rng。 */
export function rollWind(
  rng: () => number,
  difficulty: Difficulty,
  random: () => number = Math.random,
): number {
  const source = typeof rng === 'function' ? rng : random;
  let sample = 0.5;
  try {
    sample = clamp(safeNumber(source(), 0.5), 0, 1);
  } catch {
    sample = 0.5;
  }
  const config = difficultyConfig(difficulty);
  if (config.maxWind <= 0) return 0;
  const wind = (sample * 2 - 1) * config.maxWind;
  return Math.round(wind * 1000) / 1000;
}

export interface CornholeEngineOptions {
  difficulty?: Difficulty;
  /** 可注入随机源（每个沙包消耗一次），默认 Math.random。 */
  rng?: () => number;
}

/** 一局沙包投准的完整状态机：idle → aiming → flying → result → … → finished。 */
export class CornholeEngine {
  status: CornholeStatus = 'idle';
  difficulty: Difficulty;
  wind = 0;
  bagsThrown = 0;
  total = 0;
  combo = 0;
  bestCombo = 0;
  holeCount = 0;
  boardCount = 0;
  missCount = 0;
  bags: RestingBag[] = [];
  activeBag: ActiveBag | null = null;
  lastResult: BagResult | null = null;
  resultTimerMs = 0;

  private rng: () => number;
  private nextId = 1;
  private accumulator = 0;

  constructor(options: CornholeEngineOptions = {}) {
    this.difficulty = isDifficulty(options.difficulty) ? options.difficulty : DEFAULT_DIFFICULTY;
    this.rng = typeof options.rng === 'function' ? options.rng : Math.random;
  }

  get config(): DifficultyConfig {
    return difficultyConfig(this.difficulty);
  }

  get remainingBags(): number {
    return Math.max(0, BAGS_PER_ROUND - this.bagsThrown);
  }

  get canThrow(): boolean {
    return this.status === 'aiming' && this.bagsThrown < BAGS_PER_ROUND;
  }

  /** 切换到指定难度并回到 idle（未完成的一局不计入统计）。 */
  setDifficulty(difficulty: Difficulty): void {
    this.difficulty = isDifficulty(difficulty) ? difficulty : DEFAULT_DIFFICULTY;
    this.reset();
  }

  /** 重置为一局未开始的状态。 */
  reset(): void {
    this.status = 'idle';
    this.wind = 0;
    this.bagsThrown = 0;
    this.total = 0;
    this.combo = 0;
    this.bestCombo = 0;
    this.holeCount = 0;
    this.boardCount = 0;
    this.missCount = 0;
    this.bags = [];
    this.activeBag = null;
    this.lastResult = null;
    this.resultTimerMs = 0;
    this.nextId = 1;
    this.accumulator = 0;
  }

  /** 开始新的一局（8 个沙包）并掷出第一投的侧风。 */
  start(): void {
    this.reset();
    this.status = 'aiming';
    this.wind = rollWind(this.rng, this.difficulty);
  }

  /** 投出当前沙包。只有 aiming 状态可投；越界/非数参数会被夹紧或归零。 */
  throwBag(params: ThrowParams): boolean {
    if (!this.canThrow) return false;
    const launch = launchVelocity(params);
    this.activeBag = {
      id: this.nextId,
      x: THROW_ORIGIN_X,
      y: THROW_ORIGIN_Y,
      z: 0,
      vx: launch.vx,
      vy: launch.vy,
      vz: launch.vz,
      phase: 'flight',
      bounces: 0,
      inHole: false,
      wind: this.wind,
    };
    this.nextId += 1;
    this.bagsThrown += 1;
    this.accumulator = 0;
    this.status = 'flying';
    return true;
  }

  /** 用当前难度与当前侧风预测一次投掷（供落点预测虚线使用，不改变引擎状态）。 */
  predict(params: ThrowParams): ThrowPrediction {
    return predictThrow(params, { difficulty: this.difficulty, wind: this.wind });
  }

  summary(): RoundSummary {
    return {
      total: this.total,
      throws: this.bagsThrown,
      holeCount: this.holeCount,
      boardCount: this.boardCount,
      missCount: this.missCount,
      bestCombo: this.bestCombo,
    };
  }

  /**
   * 推进 `seconds` 秒。flying 状态用固定步长累加器积分；result 状态倒计时结束后
   * 自动进入下一投（掷新风并发出 ready）或结算（发出 finish）。
   */
  advance(seconds: number): CornholeEvent[] {
    const events: CornholeEvent[] = [];
    const elapsed = clamp(safeNumber(seconds, 0), 0, MAX_ADVANCE_SECONDS);
    if (elapsed <= 0) return events;

    if (this.status === 'flying') {
      this.accumulator += elapsed;
      let steps = 0;
      while (
        this.accumulator >= PHYSICS_STEP &&
        this.status === 'flying' &&
        steps < MAX_STEPS_PER_ADVANCE
      ) {
        this.accumulator -= PHYSICS_STEP;
        this.stepActive(events);
        steps += 1;
      }
      if (steps >= MAX_STEPS_PER_ADVANCE) this.accumulator = 0;
      return events;
    }

    if (this.status === 'result') {
      this.resultTimerMs = Math.max(0, this.resultTimerMs - elapsed * 1000);
      if (this.resultTimerMs <= 0) this.finishResult(events);
    }
    return events;
  }

  private stepActive(events: CornholeEvent[]): void {
    const bag = this.activeBag;
    if (!bag) {
      this.status = 'result';
      this.resultTimerMs = RESULT_HOLD_MS;
      return;
    }
    const impacts: SimImpact[] = [];
    stepBag(bag, PHYSICS_STEP, this.config.holeRadius, impacts);
    for (const impact of impacts) {
      events.push({
        type: 'impact',
        id: bag.id,
        x: impact.x,
        y: impact.y,
        strength: impact.strength,
        bounced: impact.bounced,
      });
    }
    if (bag.phase === 'rest') this.settle(bag, events);
  }

  private settle(bag: ActiveBag, events: CornholeEvent[]): void {
    const outcome: BagOutcome = bag.inHole
      ? 'hole'
      : classifyRest(bag.x, bag.y, this.config.holeRadius);
    const base = pointsForOutcome(outcome);
    let comboBonus = 0;
    if (base > 0) {
      this.combo += 1;
      this.bestCombo = Math.max(this.bestCombo, this.combo);
      comboBonus = comboBonusFor(this.combo);
    } else {
      this.combo = 0;
    }
    const points = base + comboBonus;
    this.total += points;
    if (outcome === 'hole') this.holeCount += 1;
    else if (outcome === 'board') this.boardCount += 1;
    else this.missCount += 1;

    const result: BagResult = {
      id: bag.id,
      outcome,
      x: bag.x,
      y: bag.y,
      inHole: bag.inHole,
      base,
      comboBonus,
      combo: this.combo,
      points,
      total: this.total,
    };
    this.lastResult = result;
    this.bags.push({
      id: bag.id,
      x: bag.x,
      y: bag.y,
      outcome,
      inHole: bag.inHole,
      base,
      comboBonus,
      points,
    });
    this.activeBag = null;
    this.status = 'result';
    this.resultTimerMs = RESULT_HOLD_MS;
    this.accumulator = 0;
    events.push({ type: 'rest', ...result });
  }

  private finishResult(events: CornholeEvent[]): void {
    this.resultTimerMs = 0;
    if (this.bagsThrown >= BAGS_PER_ROUND) {
      this.status = 'finished';
      events.push({ type: 'finish', summary: this.summary() });
      return;
    }
    this.status = 'aiming';
    this.wind = rollWind(this.rng, this.difficulty);
    events.push({ type: 'ready', wind: this.wind, bagsThrown: this.bagsThrown });
  }
}

// ---------------------------------------------------------------------------------------
// Persistence helpers (pure sanitizers for mini-games:cornhole:* keys)
// ---------------------------------------------------------------------------------------

export const BEST_KEY = 'best';
export const STATS_KEY = 'stats';
export const SETTINGS_KEY = 'settings';
export const STAT_LIMIT = 999_999_999;

export interface BestScores {
  easy: number;
  normal: number;
  hard: number;
}

export function emptyBestScores(): BestScores {
  return { easy: 0, normal: 0, hard: 0 };
}

/** 清洗单个分数：仅接受有限数字，取整并限制在 0…max。 */
export function sanitizeScore(raw: unknown, max: number = MAX_TOTAL_SCORE): number {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return 0;
  const ceiling = Number.isFinite(max) && max > 0 ? Math.floor(max) : MAX_TOTAL_SCORE;
  return clamp(Math.floor(raw), 0, ceiling);
}

/** 清洗各难度最高分表；任何非对象/缺字段/脏值都回退为 0。 */
export function sanitizeBestScores(raw: unknown): BestScores {
  const record = isRecord(raw) ? raw : {};
  return {
    easy: sanitizeScore(record.easy),
    normal: sanitizeScore(record.normal),
    hard: sanitizeScore(record.hard),
  };
}

export function isNewBest(previous: unknown, total: number): boolean {
  const prev = sanitizeScore(previous);
  const score = sanitizeScore(total);
  return score > prev && score > 0;
}

export interface BestUpdate {
  best: BestScores;
  previousBest: number;
  newRecord: boolean;
}

/** 把一局总分并入指定难度的最高分表。 */
export function applyRoundToBest(
  previous: unknown,
  difficulty: Difficulty,
  total: number,
): BestUpdate {
  const best = sanitizeBestScores(previous);
  const key: Difficulty = isDifficulty(difficulty) ? difficulty : DEFAULT_DIFFICULTY;
  const score = sanitizeScore(total);
  const previousBest = best[key];
  if (score > previousBest && score > 0) {
    best[key] = score;
    return { best, previousBest, newRecord: true };
  }
  return { best, previousBest, newRecord: false };
}

export interface CornholeStats {
  plays: number;
  throws: number;
  holes: number;
  boards: number;
  misses: number;
  bestCombo: number;
  bestTotal: number;
}

export function emptyStats(): CornholeStats {
  return { plays: 0, throws: 0, holes: 0, boards: 0, misses: 0, bestCombo: 0, bestTotal: 0 };
}

function sanitizeCount(raw: unknown, max: number): number {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return 0;
  return clamp(Math.floor(raw), 0, max);
}

/** 清洗游玩统计；损坏字段归零，越界值夹紧。 */
export function sanitizeStats(raw: unknown): CornholeStats {
  const record = isRecord(raw) ? raw : {};
  return {
    plays: sanitizeCount(record.plays, STAT_LIMIT),
    throws: sanitizeCount(record.throws, STAT_LIMIT),
    holes: sanitizeCount(record.holes, STAT_LIMIT),
    boards: sanitizeCount(record.boards, STAT_LIMIT),
    misses: sanitizeCount(record.misses, STAT_LIMIT),
    bestCombo: sanitizeCount(record.bestCombo, BAGS_PER_ROUND),
    bestTotal: sanitizeCount(record.bestTotal, MAX_TOTAL_SCORE),
  };
}

/** 把一局的结算并入累计游玩统计。 */
export function applyRoundToStats(previous: unknown, summary: RoundSummary): CornholeStats {
  const stats = sanitizeStats(previous);
  const add = (value: unknown): number => sanitizeCount(value, STAT_LIMIT);
  const total = sanitizeScore(summary?.total);
  return {
    plays: Math.min(STAT_LIMIT, stats.plays + 1),
    throws: Math.min(STAT_LIMIT, stats.throws + add(summary?.throws)),
    holes: Math.min(STAT_LIMIT, stats.holes + add(summary?.holeCount)),
    boards: Math.min(STAT_LIMIT, stats.boards + add(summary?.boardCount)),
    misses: Math.min(STAT_LIMIT, stats.misses + add(summary?.missCount)),
    bestCombo: Math.max(stats.bestCombo, sanitizeCount(summary?.bestCombo, BAGS_PER_ROUND)),
    bestTotal: Math.max(stats.bestTotal, total),
  };
}

export interface CornholeSettings {
  difficulty: Difficulty;
}

export function defaultSettings(): CornholeSettings {
  return { difficulty: DEFAULT_DIFFICULTY };
}

/** 清洗持久化设置：未知难度回退为标准。 */
export function sanitizeSettings(raw: unknown): CornholeSettings {
  const record = isRecord(raw) ? raw : {};
  return { difficulty: isDifficulty(record.difficulty) ? record.difficulty : DEFAULT_DIFFICULTY };
}
