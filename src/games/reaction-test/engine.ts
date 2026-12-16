/**
 * 反应挑战（reaction-test）— 纯规则引擎。
 *
 * 一局固定 5 轮：每一轮先等待 0.9–2.6 秒的随机延迟，目标出现后玩家尽快出手，
 * 记录「目标出现 → 点击」的毫秒数；等待阶段提前点击判为抢跑，本轮作废并重新等待。
 *
 * 所有动作都接收调用方传入的时间戳（缺省时使用构造时注入的 clock），因此整个状态机
 * 不需要读取真实时钟，也不会创建任何定时器：等待、暂停冻结与结算都可以用假时钟精确测试。
 */

export const ROUND_COUNT = 5;
export const WAIT_MIN_MS = 900;
export const WAIT_MAX_MS = 2600;
/** 命中后展示成绩、再进入下一轮的缓冲时间。 */
export const HIT_FEEDBACK_MS = 850;
/** 抢跑提示的停留时间。 */
export const FALSE_START_FEEDBACK_MS = 950;
/** 持久化最佳平均成绩的合理上限（毫秒），更大的值视为脏数据。 */
export const MAX_BEST_AVERAGE_MS = 60_000;

export type TargetShape = 'circle' | 'square' | 'diamond' | 'triangle' | 'ring';

/** 每轮随机抽取的目标外观，颜色与形状只是视觉反馈，不影响判定。 */
export interface TargetStyle {
  id: string;
  shape: TargetShape;
  label: string;
}

export const TARGET_STYLES: readonly TargetStyle[] = [
  { id: 'cyan', shape: 'circle', label: '青色圆点' },
  { id: 'amber', shape: 'square', label: '琥珀方块' },
  { id: 'magenta', shape: 'diamond', label: '品红菱形' },
  { id: 'lime', shape: 'triangle', label: '青柠三角' },
  { id: 'violet', shape: 'ring', label: '紫罗兰光环' },
  { id: 'coral', shape: 'circle', label: '珊瑚圆点' },
];

function clampRoll(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(0.999999999, Math.max(0, value));
}

/** 从 rng 抽取 [WAIT_MIN_MS, WAIT_MAX_MS] 之间的整数延迟。 */
export function randomDelay(rng: () => number): number {
  const span = WAIT_MAX_MS - WAIT_MIN_MS + 1;
  return WAIT_MIN_MS + Math.min(span - 1, Math.floor(clampRoll(rng()) * span));
}

/** 从 rng 抽取一种目标外观。 */
export function pickTargetStyle(rng: () => number): TargetStyle {
  const index = Math.min(
    TARGET_STYLES.length - 1,
    Math.floor(clampRoll(rng()) * TARGET_STYLES.length),
  );
  return TARGET_STYLES[index]!;
}

export type RatingId = 'lightning' | 'excellent' | 'good' | 'steady' | 'slow';

export interface RatingDef {
  id: RatingId;
  label: string;
  blurb: string;
}

/** 评级按平均反应时间划分：<200 闪电、≤250 优秀、≤320 良好、≤450 稳健，其余慢热。 */
export const RATINGS: readonly RatingDef[] = [
  { id: 'lightning', label: '闪电反应', blurb: '职业选手级别的出手速度，几乎没有犹豫。' },
  { id: 'excellent', label: '优秀', blurb: '反应非常快，保持这个节奏就离闪电不远了。' },
  { id: 'good', label: '良好', blurb: '已经快过大多数人，再放松一点还能更快。' },
  { id: 'steady', label: '稳健', blurb: '节奏稳定，多练几轮手速会明显上来。' },
  { id: 'slow', label: '慢热', blurb: '别急，先看清信号再出手，下一局会更顺。' },
];

export function rateAverage(average: number): RatingDef {
  if (!Number.isFinite(average) || average < 0) return RATINGS[4]!;
  if (average < 200) return RATINGS[0]!;
  if (average <= 250) return RATINGS[1]!;
  if (average <= 320) return RATINGS[2]!;
  if (average <= 450) return RATINGS[3]!;
  return RATINGS[4]!;
}

export interface ReactionStats {
  average: number;
  fastest: number;
  slowest: number;
  count: number;
}

/** 统计一组反应时间；空数组或全为非法值时返回 null。 */
export function computeStats(times: readonly number[]): ReactionStats | null {
  let count = 0;
  let sum = 0;
  let fastest = Number.POSITIVE_INFINITY;
  let slowest = 0;
  for (const time of times) {
    if (!Number.isFinite(time) || time < 0) continue;
    count += 1;
    sum += time;
    if (time < fastest) fastest = time;
    if (time > slowest) slowest = time;
  }
  if (count === 0) return null;
  return {
    average: Math.round(sum / count),
    fastest: Math.round(fastest),
    slowest: Math.round(slowest),
    count,
  };
}

/**
 * 清洗持久化的最佳平均成绩。
 * 支持直接存数字，也兼容 `{ average }` 包装；非法值（字符串、负数、NaN、过大）返回 null。
 */
export function sanitizeBestAverage(raw: unknown): number | null {
  if (typeof raw === 'number') {
    if (!Number.isFinite(raw) || raw <= 0 || raw > MAX_BEST_AVERAGE_MS) return null;
    return Math.round(raw);
  }
  if (typeof raw === 'object' && raw !== null && 'average' in raw) {
    return sanitizeBestAverage((raw as { average: unknown }).average);
  }
  return null;
}

export interface BestEvaluation {
  best: number | null;
  isNewBest: boolean;
}

/** 比较本次平均与历史最佳；更小才是更好，相同成绩不算新纪录。 */
export function evaluateBest(previous: unknown, average: number): BestEvaluation {
  const previousBest = sanitizeBestAverage(previous);
  const candidate = sanitizeBestAverage(average);
  if (candidate === null) return { best: previousBest, isNewBest: false };
  if (previousBest === null || candidate < previousBest) {
    return { best: candidate, isNewBest: true };
  }
  return { best: previousBest, isNewBest: false };
}

export type ReactionStatus = 'idle' | 'waiting' | 'target' | 'feedback' | 'paused' | 'finished';

export type FeedbackKind = 'hit' | 'false-start';

export interface RunResult extends ReactionStats {
  times: number[];
  falseStarts: number;
  rating: RatingDef;
}

export type ReactionEvent =
  | { type: 'target-show'; round: number; style: TargetStyle }
  | { type: 'waiting'; round: number }
  | { type: 'finish'; result: RunResult };

export type PressOutcome =
  | { kind: 'hit'; round: number; reactionMs: number; times: number[] }
  | { kind: 'false-start'; round: number; falseStarts: number }
  | { kind: 'noop'; reason: 'idle' | 'feedback' | 'paused' | 'finished' };

export interface ReactionEngineOptions {
  /** 随机源，控制等待延迟与目标外观；默认 Math.random。 */
  rng?: () => number;
  /** 每局轮数，默认 ROUND_COUNT，限制在 1–20。 */
  rounds?: number;
  /** 可注入时钟；动作未显式传入时间时使用，默认 Date.now。 */
  clock?: () => number;
}

/**
 * 状态流转：
 * idle → waiting → target → feedback → waiting … → finished
 * 任意进行中的状态都可以进入 paused；恢复时：
 * - waiting / target：本轮作废重来，重新抽取等待延迟（暂停时间绝不参与计时）；
 * - feedback：冻结并顺延反馈停留时间，然后按原计划进入下一轮或结算。
 */
export class ReactionEngine {
  readonly rounds: number;
  status: ReactionStatus = 'idle';
  /** 当前轮次，1 起；idle 时为 0。 */
  round = 0;
  readonly times: number[] = [];
  falseStarts = 0;
  targetStyle: TargetStyle | null = null;
  lastReactionMs: number | null = null;
  feedbackKind: FeedbackKind | null = null;

  private readonly rng: () => number;
  private readonly clock: () => number;
  private targetShowsAt: number | null = null;
  private targetShownAt: number | null = null;
  private feedbackUntil: number | null = null;
  private pausedFrom: 'waiting' | 'target' | 'feedback' | null = null;
  private pausedAt: number | null = null;
  private finalResult: RunResult | null = null;

  constructor(options: ReactionEngineOptions = {}) {
    this.rng = options.rng ?? Math.random;
    this.clock = options.clock ?? Date.now;
    const requested = options.rounds ?? ROUND_COUNT;
    this.rounds = Number.isFinite(requested)
      ? Math.max(1, Math.min(20, Math.floor(requested)))
      : ROUND_COUNT;
  }

  get result(): RunResult | null {
    return this.finalResult;
  }

  /** 已完成的有效轮数。 */
  get progress(): number {
    return this.times.length;
  }

  /** 清空整局状态回到 idle。 */
  reset(): void {
    this.status = 'idle';
    this.round = 0;
    this.times.length = 0;
    this.falseStarts = 0;
    this.targetStyle = null;
    this.lastReactionMs = null;
    this.feedbackKind = null;
    this.targetShowsAt = null;
    this.targetShownAt = null;
    this.feedbackUntil = null;
    this.pausedFrom = null;
    this.pausedAt = null;
    this.finalResult = null;
  }

  /** 从 idle / finished 开始新的一局；进行中或暂停时返回 false。 */
  start(now: number = this.clock()): boolean {
    if (
      this.status === 'waiting' ||
      this.status === 'target' ||
      this.status === 'feedback' ||
      this.status === 'paused'
    ) {
      return false;
    }
    this.times.length = 0;
    this.falseStarts = 0;
    this.finalResult = null;
    this.beginWait(now, 1);
    return true;
  }

  /** 推进内部计时；只负责目标亮起、反馈结束与结算，不会自行安排定时器。 */
  update(now: number = this.clock()): ReactionEvent[] {
    const events: ReactionEvent[] = [];

    if (this.status === 'waiting') {
      if (this.targetShowsAt !== null && now >= this.targetShowsAt) {
        this.status = 'target';
        // Start the measurement when the reveal is actually observed, so a stalled
        // frame loop can never hand the player a suspiciously fast time.
        this.targetShownAt = now;
        this.targetStyle = pickTargetStyle(this.rng);
        events.push({ type: 'target-show', round: this.round, style: this.targetStyle });
      }
      return events;
    }

    if (this.status !== 'feedback') return events;
    if (this.feedbackUntil === null || now < this.feedbackUntil) return events;

    const completedRound = this.feedbackKind === 'hit';
    if (completedRound && this.times.length >= this.rounds) {
      const result = this.buildResult();
      this.finalResult = result;
      this.status = 'finished';
      this.feedbackKind = null;
      this.targetStyle = null;
      this.feedbackUntil = null;
      events.push({ type: 'finish', result });
      return events;
    }

    const nextRound = completedRound ? this.round + 1 : this.round;
    this.beginWait(now, nextRound);
    events.push({ type: 'waiting', round: this.round });
    return events;
  }

  /**
   * 出手：等待阶段 → 抢跑（本轮作废，轮次不变）；目标阶段 → 记录反应时间。
   * 反馈、暂停、结束状态下的点击都会被忽略。
   */
  press(now: number = this.clock()): PressOutcome {
    if (this.status === 'waiting') {
      this.falseStarts += 1;
      this.status = 'feedback';
      this.feedbackKind = 'false-start';
      this.feedbackUntil = now + FALSE_START_FEEDBACK_MS;
      this.targetStyle = null;
      this.lastReactionMs = null;
      return { kind: 'false-start', round: this.round, falseStarts: this.falseStarts };
    }

    if (this.status === 'target') {
      const shownAt = this.targetShownAt ?? now;
      const reactionMs = Math.max(0, Math.round(now - shownAt));
      this.times.push(reactionMs);
      this.lastReactionMs = reactionMs;
      this.status = 'feedback';
      this.feedbackKind = 'hit';
      this.feedbackUntil = now + HIT_FEEDBACK_MS;
      return { kind: 'hit', round: this.round, reactionMs, times: [...this.times] };
    }

    const reason =
      this.status === 'feedback'
        ? 'feedback'
        : this.status === 'paused'
          ? 'paused'
          : this.status === 'finished'
            ? 'finished'
            : 'idle';
    return { kind: 'noop', reason };
  }

  /** 冻结等待计时与目标；只有进行中的状态可以暂停。 */
  pause(now: number = this.clock()): boolean {
    if (this.status !== 'waiting' && this.status !== 'target' && this.status !== 'feedback') {
      return false;
    }
    this.pausedFrom = this.status;
    this.pausedAt = now;
    this.status = 'paused';
    return true;
  }

  /**
   * 恢复：等待 / 目标阶段重新开始本轮的等待（新延迟），反馈阶段顺延剩余停留时间。
   * 暂停期间点击被忽略，暂停时长不会计入任何反应时间。
   */
  resume(now: number = this.clock()): boolean {
    if (this.status !== 'paused' || this.pausedFrom === null) return false;
    const from = this.pausedFrom;
    const elapsed = Math.max(0, now - (this.pausedAt ?? now));
    this.pausedFrom = null;
    this.pausedAt = null;

    if (from === 'feedback') {
      this.status = 'feedback';
      if (this.feedbackUntil !== null) this.feedbackUntil += elapsed;
      return true;
    }

    this.beginWait(now, this.round);
    return true;
  }

  private beginWait(now: number, round: number): void {
    this.round = round;
    this.status = 'waiting';
    this.targetShowsAt = now + randomDelay(this.rng);
    this.targetShownAt = null;
    this.targetStyle = null;
    this.lastReactionMs = null;
    this.feedbackKind = null;
    this.feedbackUntil = null;
  }

  private buildResult(): RunResult {
    const stats = computeStats(this.times) ?? {
      average: 0,
      fastest: 0,
      slowest: 0,
      count: 0,
    };
    return {
      ...stats,
      times: [...this.times],
      falseStarts: this.falseStarts,
      rating: rateAverage(stats.average),
    };
  }
}
