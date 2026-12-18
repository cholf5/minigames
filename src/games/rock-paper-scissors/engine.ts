/**
 * 猜拳对决（rock-paper-scissors）—— 纯规则引擎。
 *
 * 这里没有任何 DOM / 计时器 / 平台依赖：
 * - 胜负判定、三档 AI 决策（可注入随机源，确定性可复现）；
 * - 系列赛状态机（先胜 N 回合赢下一场、回合连击、场次连胜奖励、「看穿」道具、回合计时）；
 * - 战绩统计、设置与损坏数据清洗。
 * 时间一律由调用方通过 `now` 传入（毫秒），暂停/继续只做时间平移，方便单测。
 */

export type Move = 'rock' | 'scissors' | 'paper';
export type Difficulty = 'novice' | 'veteran' | 'master';
export type RoundOutcome = 'win' | 'lose' | 'draw';
export type Phase = 'idle' | 'choosing' | 'reveal' | 'match-over';
export type MatchWinner = 'player' | 'ai';
export type Rng = () => number;

/** 出拳顺序同时决定按钮顺序与键盘 1 / 2 / 3（A / S / D）映射：石头、剪刀、布。 */
export const MOVES: readonly Move[] = ['rock', 'scissors', 'paper'];
export const MOVE_LABELS: Record<Move, string> = { rock: '石头', scissors: '剪刀', paper: '布' };

export const DIFFICULTIES: readonly Difficulty[] = ['novice', 'veteran', 'master'];

export interface DifficultyInfo {
  id: Difficulty;
  label: string;
  tagline: string;
  hint: string;
}

export const DIFFICULTY_LIST: readonly DifficultyInfo[] = [
  { id: 'novice', label: '新手', tagline: '随性出拳', hint: '新手 AI 纯随机出拳，适合热身' },
  {
    id: 'veteran',
    label: '老练',
    tagline: '察言观色',
    hint: '老练 AI 会统计你的出拳频率、出手转移与胜负习惯，并偶尔随机化',
  },
  {
    id: 'master',
    label: '大师',
    tagline: '读心连招',
    hint: '大师 AI 会读心你的连败倾向与两步出手规律，也会随机化防止被针对',
  },
];

/** COUNTER[m] 是能击败 m 的手势。 */
export const COUNTER: Record<Move, Move> = { rock: 'paper', paper: 'scissors', scissors: 'rock' };

export const ROUNDS_TO_WIN = 3;
export const MIN_ROUNDS_TO_WIN = 1;
export const MAX_ROUNDS_TO_WIN = 9;
export const ROUND_TIME_MS = 8000;
export const MIN_ROUND_TIME_MS = 100;
export const MAX_ROUND_TIME_MS = 60000;

/** 回合获胜基础分，以及本场连续第 c 次获胜时的连击加成（封顶）。 */
export const ROUND_WIN_BASE = 100;
export const COMBO_BONUS_STEP = 50;
export const COMBO_BONUS_CAP = 3;
/** 赢下一场的基础奖励，以及跨场连胜加成（封顶）。 */
export const MATCH_WIN_BASE = 300;
export const STREAK_BONUS_STEP = 100;
export const STREAK_BONUS_CAP = 3;
/** AI 记忆的最近出手条数上限（跨场保留，切换对手时清空）。 */
export const MEMORY_LIMIT = 60;
/** 每场可用的「看穿」次数。 */
export const PEEK_PER_MATCH = 1;

export function isMove(value: unknown): value is Move {
  return value === 'rock' || value === 'scissors' || value === 'paper';
}

export function isDifficulty(value: unknown): value is Difficulty {
  return value === 'novice' || value === 'veteran' || value === 'master';
}

export function isRoundOutcome(value: unknown): value is RoundOutcome {
  return value === 'win' || value === 'lose' || value === 'draw';
}

export function counterOf(move: Move): Move {
  return COUNTER[move];
}

/** a 是否击败 b。 */
export function beats(a: Move, b: Move): boolean {
  return COUNTER[b] === a;
}

/** 玩家出 player、AI 出 ai 时的回合结果。 */
export function judge(player: Move, ai: Move): RoundOutcome {
  if (player === ai) return 'draw';
  return beats(player, ai) ? 'win' : 'lose';
}

/** 本场连续第 combo 次回合获胜（combo ≥ 1）时该回合的得分。 */
export function roundWinPoints(combo: number): number {
  const streak = Math.max(1, Math.floor(Number.isFinite(combo) ? combo : 1));
  return ROUND_WIN_BASE + COMBO_BONUS_STEP * Math.min(streak - 1, COMBO_BONUS_CAP);
}

/** 以 streakAfterWin 场连胜（≥ 1）赢下一场时的场次奖励分。 */
export function matchBonusPoints(streakAfterWin: number): number {
  const streak = Math.max(1, Math.floor(Number.isFinite(streakAfterWin) ? streakAfterWin : 1));
  return MATCH_WIN_BASE + STREAK_BONUS_STEP * Math.min(streak - 1, STREAK_BONUS_CAP);
}

/* ------------------------------------------------------------------ */
/* 随机源                                                              */
/* ------------------------------------------------------------------ */

/** 把任意随机源输出夹到 [0, 1)，异常值退化为 0，保证 AI 决策永远返回合法手势。 */
export function randomUnit(rng: Rng): number {
  let value: number;
  try {
    value = rng();
  } catch {
    return 0;
  }
  if (typeof value !== 'number' || !Number.isFinite(value)) return 0;
  if (value <= 0) return 0;
  if (value >= 1) return 0.999999999;
  return value;
}

export function randomMove(rng: Rng): Move {
  const index = Math.floor(randomUnit(rng) * MOVES.length);
  return MOVES[Math.min(MOVES.length - 1, Math.max(0, index))];
}

/* ------------------------------------------------------------------ */
/* AI 决策                                                             */
/* ------------------------------------------------------------------ */

export interface AiMemory {
  /** 玩家此前的出手，从旧到新。 */
  playerMoves: readonly Move[];
  /** AI 与 playerMoves 一一对应的出手，从旧到新。 */
  aiMoves: readonly Move[];
}

export interface AiWeights {
  /** 按预测出拳的概率；其余概率均匀随机出拳。 */
  predictProbability: number;
  /** 玩家历史出拳频率。 */
  frequency: number;
  /** 一阶转移：玩家上一手之后通常接什么。 */
  transition: number;
  /** 二阶转移：玩家最近两手相同的组合之后通常接什么。 */
  secondOrder: number;
  /** 玩家刚输掉上一回合时，倾向于改出克制 AI 上一手的手势。 */
  tilt: number;
  /** 玩家连续输掉多回合时，每多连败一回合追加的倾向权重。 */
  extraLossTilt: number;
  /** 玩家刚赢下上一回合时，倾向于继续出上一手（赢家不改）。 */
  winStay: number;
  /** 上一回合平局时，玩家倾向于改出克制 AI 上一手的手势。 */
  drawShift: number;
}

export const AI_WEIGHTS: Record<Exclude<Difficulty, 'novice'>, AiWeights> = {
  veteran: {
    predictProbability: 0.65,
    frequency: 1,
    transition: 2,
    secondOrder: 0,
    tilt: 1.6,
    extraLossTilt: 0,
    winStay: 0.8,
    drawShift: 0,
  },
  master: {
    predictProbability: 0.78,
    frequency: 1,
    transition: 2.6,
    secondOrder: 1.4,
    tilt: 2,
    extraLossTilt: 0.8,
    winStay: 1.2,
    drawShift: 0.9,
  },
};

function trailingOutcomeCount(
  playerMoves: readonly Move[],
  aiMoves: readonly Move[],
  target: RoundOutcome,
  length: number,
): number {
  let count = 0;
  for (let index = length - 1; index >= 0; index -= 1) {
    if (judge(playerMoves[index], aiMoves[index]) !== target) break;
    count += 1;
  }
  return count;
}

/**
 * 预测玩家下一手会出什么。
 * - 新手不预测（返回 null）；
 * - 老练：频率 + 一阶转移 + 输后翻盘 / 赢后不变；
 * - 大师：在此之上加入二阶转移、连败加码与平局求变。
 * 完全确定：同一份记忆与难度永远得到同一预测（同分按 MOVES 顺序取先者）。
 */
export function predictPlayerMove(memory: AiMemory, difficulty: Difficulty): Move | null {
  if (difficulty === 'novice') return null;
  const weights = AI_WEIGHTS[difficulty];
  const playerMoves = memory.playerMoves;
  const aiMoves = memory.aiMoves;
  const length = Math.min(playerMoves.length, aiMoves.length);
  if (length <= 0) return null;

  const scores: Record<Move, number> = { rock: 0, scissors: 0, paper: 0 };
  for (let index = 0; index < length; index += 1) {
    scores[playerMoves[index]] += weights.frequency;
  }

  const last = playerMoves[length - 1];
  const lastAi = aiMoves[length - 1];

  // 一阶转移：历史上玩家出了 last 之后，下一手出了什么。
  if (weights.transition > 0) {
    for (let index = 0; index < length - 1; index += 1) {
      if (playerMoves[index] === last) {
        scores[playerMoves[index + 1]] += weights.transition;
      }
    }
  }

  // 二阶转移：历史上玩家连续两手 (prev, last) 之后，下一手出了什么。
  if (weights.secondOrder > 0 && length >= 2) {
    const prev = playerMoves[length - 2];
    for (let index = 0; index < length - 2; index += 1) {
      if (playerMoves[index] === prev && playerMoves[index + 1] === last) {
        scores[playerMoves[index + 2]] += weights.secondOrder;
      }
    }
  }

  const lastOutcome = judge(last, lastAi);
  const losingStreak = trailingOutcomeCount(playerMoves, aiMoves, 'lose', length);
  if (losingStreak >= 1) {
    // 玩家输了上一回合：更容易改出能击败 AI 上一手的手势（翻盘心理）。
    scores[COUNTER[lastAi]] += weights.tilt + weights.extraLossTilt * (losingStreak - 1);
  }
  const winningStreak = trailingOutcomeCount(playerMoves, aiMoves, 'win', length);
  if (winningStreak >= 1) {
    // 赢家不改：延续自己上一回合获胜的手势。
    scores[last] += weights.winStay;
  }
  if (lastOutcome === 'draw' && weights.drawShift > 0) {
    // 平局后想变招：改出能击败对手上一手的手势。
    scores[COUNTER[lastAi]] += weights.drawShift;
  }

  let best: Move = MOVES[0];
  for (const move of MOVES) {
    if (scores[move] > scores[best]) best = move;
  }
  return best;
}

/**
 * AI 出拳：注入随机源后完全确定性。
 * 新手均匀随机；老练 / 大师以 predictProbability 按预测出克制拳，否则均匀随机（防止被针对）。
 */
export function decideAiMove(
  difficulty: Difficulty,
  memory: AiMemory,
  rng: Rng = Math.random,
): Move {
  if (!isDifficulty(difficulty) || difficulty === 'novice') return randomMove(rng);
  const weights = AI_WEIGHTS[difficulty];
  const roll = randomUnit(rng);
  if (roll >= weights.predictProbability) return randomMove(rng);
  const predicted = predictPlayerMove(memory, difficulty);
  if (predicted === null) return randomMove(rng);
  return COUNTER[predicted];
}

/* ------------------------------------------------------------------ */
/* 对局引擎                                                            */
/* ------------------------------------------------------------------ */

function clampInt(value: unknown, min: number, max: number, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, Math.floor(value)));
}

function safeNow(value: number): number {
  return Number.isFinite(value) ? value : 0;
}

export interface RoundRecord {
  /** 本场第几回合（从 1 开始）。 */
  round: number;
  /** 玩家出拳；超时未出拳时为 null。 */
  playerMove: Move | null;
  aiMove: Move;
  outcome: RoundOutcome;
  timedOut: boolean;
  /** 本回合是否使用「看穿」偷看了 AI 手势。 */
  peeked: boolean;
  /** 本回合获得的分数（仅获胜时有连击加成分）。 */
  points: number;
  /** 结算后玩家本场连续获胜回合数（失败归零，平局保持不变）。 */
  combo: number;
  /** 结算后玩家本场已赢下的回合数。 */
  playerWins: number;
  /** 结算后 AI 本场已赢下的回合数。 */
  aiWins: number;
  /** 结算后本场累计回合得分。 */
  roundPoints: number;
  /** 本回合是否结束了整场对决。 */
  matchOver: boolean;
}

export interface MatchSummary {
  difficulty: Difficulty;
  winner: MatchWinner;
  /** 本场进行的回合数（含平局与超时回合）。 */
  rounds: number;
  /** 玩家赢下的回合数。 */
  roundWins: number;
  /** AI 赢下的回合数（即玩家输掉的回合数）。 */
  roundLosses: number;
  draws: number;
  /** 回合累计得分。 */
  roundPoints: number;
  /** 赢下本场时的连胜奖励分；落败为 0。 */
  bonus: number;
  /** 本场总分 = roundPoints + bonus。 */
  score: number;
  /** 本场开始前已有的场次连胜。 */
  streakBefore: number;
  /** 本场结束后的场次连胜（落败归零）。 */
  streakAfter: number;
  /** 本场最高回合连击。 */
  bestCombo: number;
  peeksUsed: number;
  timedOuts: number;
}

export interface RpsEngineOptions {
  difficulty?: Difficulty;
  rng?: Rng;
  roundsToWin?: number;
  roundDurationMs?: number;
}

export class RpsEngine {
  private readonly _rng: Rng;
  private readonly _roundsToWin: number;
  private readonly _roundDurationMs: number;

  private _difficulty: Difficulty;
  private _phase: Phase = 'idle';
  private _round = 0;
  private _playerWins = 0;
  private _aiWins = 0;
  private _roundPoints = 0;
  private _combo = 0;
  private _aiCombo = 0;
  private _bestCombo = 0;
  private _peeksUsed = 0;
  private _peeked = false;
  private _timedOuts = 0;
  private _history: RoundRecord[] = [];
  private _pendingAiMove: Move | null = null;
  private _bonus = 0;
  private _summary: MatchSummary | null = null;
  private _streakBefore = 0;
  private _streakAfter = 0;
  private _memory: { playerMoves: Move[]; aiMoves: Move[] } = { playerMoves: [], aiMoves: [] };
  private _roundStartedAt = 0;
  private _paused = false;
  private _pausedAt = 0;

  constructor(options: RpsEngineOptions = {}) {
    this._rng = typeof options.rng === 'function' ? options.rng : Math.random;
    this._difficulty = isDifficulty(options.difficulty) ? options.difficulty : 'novice';
    this._roundsToWin = clampInt(
      options.roundsToWin,
      MIN_ROUNDS_TO_WIN,
      MAX_ROUNDS_TO_WIN,
      ROUNDS_TO_WIN,
    );
    this._roundDurationMs = clampInt(
      options.roundDurationMs,
      MIN_ROUND_TIME_MS,
      MAX_ROUND_TIME_MS,
      ROUND_TIME_MS,
    );
  }

  get difficulty(): Difficulty {
    return this._difficulty;
  }
  get phase(): Phase {
    return this._phase;
  }
  get roundsToWin(): number {
    return this._roundsToWin;
  }
  get roundDurationMs(): number {
    return this._roundDurationMs;
  }
  /** 当前回合编号（从 1 开始；空闲时为 0）。 */
  get round(): number {
    return this._round;
  }
  get playerRoundWins(): number {
    return this._playerWins;
  }
  get aiRoundWins(): number {
    return this._aiWins;
  }
  get roundPointTotal(): number {
    return this._roundPoints;
  }
  get matchBonus(): number {
    return this._bonus;
  }
  /** 实时总分：回合得分 + 已结算的场次奖励（奖励在分出胜负时入账）。 */
  get matchScore(): number {
    return this._roundPoints + this._bonus;
  }
  get combo(): number {
    return this._combo;
  }
  get aiCombo(): number {
    return this._aiCombo;
  }
  get bestCombo(): number {
    return this._bestCombo;
  }
  /** 本场「看穿」是否还可以使用。 */
  get peekAvailable(): boolean {
    return this._phase === 'choosing' && this._peeksUsed < PEEK_PER_MATCH && !this._peeked;
  }
  get peekUsed(): boolean {
    return this._peeksUsed >= PEEK_PER_MATCH;
  }
  get peekedThisRound(): boolean {
    return this._peeked && this._phase === 'choosing';
  }
  /** 本回合被「看穿」后公开的 AI 手势；未看穿或不在选拳阶段时为 null。 */
  get revealedAiMove(): Move | null {
    return this._phase === 'choosing' && this._peeked ? this._pendingAiMove : null;
  }
  get history(): readonly RoundRecord[] {
    return this._history;
  }
  get lastRound(): RoundRecord | null {
    return this._history.length > 0 ? this._history[this._history.length - 1] : null;
  }
  get matchSummary(): MatchSummary | null {
    return this._summary;
  }
  get isPaused(): boolean {
    return this._paused;
  }
  /** 当前场次连胜：比赛中为入场时的连胜，结算后为结算后的连胜。 */
  get winStreak(): number {
    return this._streakAfter;
  }
  get matchStreakBefore(): number {
    return this._streakBefore;
  }
  get aiMemory(): AiMemory {
    return {
      playerMoves: [...this._memory.playerMoves],
      aiMoves: [...this._memory.aiMoves],
    };
  }

  /** 开始新的一场对决；streakBefore 为该难度当前已有的场次连胜。 */
  startMatch(now: number, streakBefore = 0): void {
    const startedAt = safeNow(now);
    this._streakBefore = toCount(streakBefore);
    this._streakAfter = this._streakBefore;
    this._round = 1;
    this._playerWins = 0;
    this._aiWins = 0;
    this._roundPoints = 0;
    this._combo = 0;
    this._aiCombo = 0;
    this._bestCombo = 0;
    this._peeksUsed = 0;
    this._peeked = false;
    this._timedOuts = 0;
    this._history = [];
    this._bonus = 0;
    this._summary = null;
    this._paused = false;
    this._pausedAt = 0;
    this._roundStartedAt = startedAt;
    this._phase = 'choosing';
    this._pendingAiMove = this.rollAiMove();
  }

  /** 更换对手难度：清空对手记忆并立即开始新的一场（当前未结束的比赛不计入战绩）。 */
  setDifficulty(difficulty: Difficulty, now: number, streakBefore = 0): boolean {
    if (!isDifficulty(difficulty)) return false;
    this._difficulty = difficulty;
    this._memory = { playerMoves: [], aiMoves: [] };
    this.startMatch(now, streakBefore);
    return true;
  }

  /** 清空对手的出手记忆（不影响当前回合已锁定的 AI 手势与比分）。 */
  resetMemory(): void {
    this._memory = { playerMoves: [], aiMoves: [] };
  }

  /**
   * 使用「看穿」：偷看 AI 本回合已锁定的手势。每场限一次，仅在选拳阶段有效。
   * 超时边缘（剩余时间 ≤ 0）或暂停中不可使用。
   */
  peek(now: number): Move | null {
    if (this._phase !== 'choosing' || this._paused) return null;
    if (this._peeksUsed >= PEEK_PER_MATCH || this._peeked) return null;
    if (this._pendingAiMove === null) return null;
    if (this.remainingMs(now) <= 0) return null;
    this._peeksUsed += 1;
    this._peeked = true;
    return this._pendingAiMove;
  }

  /**
   * 玩家出拳并立即结算本回合。
   * 返回 null 表示当前不可出拳（暂停、非选拳阶段或非法手势）；
   * 若出拳时倒计时已归零，则按超时判负结算并返回对应的回合记录。
   */
  choose(move: Move, now: number): RoundRecord | null {
    if (this._phase !== 'choosing' || this._paused) return null;
    if (!isMove(move)) return null;
    if (this.remainingMs(now) <= 0) return this.timeout(now);
    return this.resolveRound(move, false);
  }

  /** 倒计时耗尽：玩家超时判负。仅当剩余时间为 0 时生效。 */
  timeout(now: number): RoundRecord | null {
    if (this._phase !== 'choosing' || this._paused) return null;
    if (this.remainingMs(now) > 0) return null;
    return this.resolveRound(null, true);
  }

  /** 揭晓展示结束后进入下一回合。仅当上一回合已结算但整场尚未结束时有效。 */
  nextRound(now: number): boolean {
    if (this._phase !== 'reveal' || this._paused) return false;
    const startedAt = safeNow(now);
    this._round += 1;
    this._peeked = false;
    this._roundStartedAt = startedAt;
    this._pausedAt = 0;
    this._pendingAiMove = this.rollAiMove();
    this._phase = 'choosing';
    return true;
  }

  /** 暂停：冻结倒计时并屏蔽所有出拳 / 道具 / 推进操作。 */
  pause(now: number): void {
    if (this._paused) return;
    this._paused = true;
    this._pausedAt = safeNow(now);
  }

  /** 继续：把暂停时长平移回回合截止时间，倒计时从冻结处接着走。 */
  resume(now: number): void {
    if (!this._paused) return;
    const resumedAt = safeNow(now);
    const frozen = Math.max(0, resumedAt - this._pausedAt);
    this._roundStartedAt += frozen;
    this._paused = false;
  }

  /** 当前回合剩余毫秒数（0..roundDurationMs）；不在选拳阶段时为 0。 */
  remainingMs(now: number): number {
    if (this._phase !== 'choosing') return 0;
    if (!Number.isFinite(now)) return this._roundDurationMs;
    const reference = this._paused ? this._pausedAt : now;
    const remaining = this._roundStartedAt + this._roundDurationMs - reference;
    if (!Number.isFinite(remaining)) return this._roundDurationMs;
    return Math.min(this._roundDurationMs, Math.max(0, remaining));
  }

  private rollAiMove(): Move {
    return decideAiMove(this._difficulty, this._memory, this._rng);
  }

  private resolveRound(playerMove: Move | null, timedOut: boolean): RoundRecord | null {
    const aiMove = this._pendingAiMove;
    if (aiMove === null) return null;

    const outcome: RoundOutcome =
      timedOut || playerMove === null ? 'lose' : judge(playerMove, aiMove);

    let points = 0;
    if (outcome === 'win') {
      this._combo += 1;
      this._aiCombo = 0;
      this._bestCombo = Math.max(this._bestCombo, this._combo);
      this._playerWins += 1;
      points = roundWinPoints(this._combo);
      this._roundPoints += points;
    } else if (outcome === 'lose') {
      this._combo = 0;
      this._aiCombo += 1;
      this._aiWins += 1;
      if (timedOut) this._timedOuts += 1;
    }
    // 平局：双方连击保持，不计回合胜场，回合重开。

    if (playerMove !== null) {
      this._memory.playerMoves.push(playerMove);
      this._memory.aiMoves.push(aiMove);
      while (this._memory.playerMoves.length > MEMORY_LIMIT) {
        this._memory.playerMoves.shift();
        this._memory.aiMoves.shift();
      }
    }

    const matchOver = this._playerWins >= this._roundsToWin || this._aiWins >= this._roundsToWin;

    const record: RoundRecord = {
      round: this._round,
      playerMove,
      aiMove,
      outcome,
      timedOut,
      peeked: this._peeked,
      points,
      combo: this._combo,
      playerWins: this._playerWins,
      aiWins: this._aiWins,
      roundPoints: this._roundPoints,
      matchOver,
    };
    this._history.push(record);
    this._pendingAiMove = null;

    if (matchOver) {
      this.finishMatch();
    } else {
      this._phase = 'reveal';
    }
    return record;
  }

  private finishMatch(): void {
    const winner: MatchWinner = this._playerWins >= this._roundsToWin ? 'player' : 'ai';
    let bonus = 0;
    let streakAfter = 0;
    if (winner === 'player') {
      streakAfter = this._streakBefore + 1;
      bonus = matchBonusPoints(streakAfter);
    }
    this._bonus = bonus;
    this._streakAfter = streakAfter;
    const draws = this._history.reduce(
      (count, record) => count + (record.outcome === 'draw' ? 1 : 0),
      0,
    );
    this._summary = {
      difficulty: this._difficulty,
      winner,
      rounds: this._history.length,
      roundWins: this._playerWins,
      roundLosses: this._aiWins,
      draws,
      roundPoints: this._roundPoints,
      bonus,
      score: this._roundPoints + bonus,
      streakBefore: this._streakBefore,
      streakAfter,
      bestCombo: this._bestCombo,
      peeksUsed: this._peeksUsed,
      timedOuts: this._timedOuts,
    };
    this._phase = 'match-over';
  }
}

/* ------------------------------------------------------------------ */
/* 战绩统计与设置                                                      */
/* ------------------------------------------------------------------ */

export const MAX_STAT_VALUE = 1_000_000_000;

export interface DifficultyStats {
  /** 已完成的场次（= wins + losses）。 */
  matches: number;
  /** 赢下的场次。 */
  wins: number;
  /** 落败的场次。 */
  losses: number;
  /** 累计赢下的回合数。 */
  roundWins: number;
  /** 累计输掉的回合数（含超时）。 */
  roundLosses: number;
  /** 累计平局回合数。 */
  roundDraws: number;
  /** 当前场次连胜。 */
  currentStreak: number;
  /** 最高场次连胜。 */
  bestStreak: number;
  /** 单场最高得分。 */
  bestScore: number;
}

export type RpsStats = Record<Difficulty, DifficultyStats>;

export interface RpsSettings {
  difficulty: Difficulty;
}

export const DEFAULT_SETTINGS: RpsSettings = { difficulty: 'novice' };

export function emptyDifficultyStats(): DifficultyStats {
  return {
    matches: 0,
    wins: 0,
    losses: 0,
    roundWins: 0,
    roundLosses: 0,
    roundDraws: 0,
    currentStreak: 0,
    bestStreak: 0,
    bestScore: 0,
  };
}

export function emptyStats(): RpsStats {
  return {
    novice: emptyDifficultyStats(),
    veteran: emptyDifficultyStats(),
    master: emptyDifficultyStats(),
  };
}

function asRecord(raw: unknown): Record<string, unknown> | null {
  return typeof raw === 'object' && raw !== null && !Array.isArray(raw)
    ? (raw as Record<string, unknown>)
    : null;
}

function toCount(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 0;
  return Math.min(MAX_STAT_VALUE, Math.max(0, Math.floor(value)));
}

/**
 * 清洗单个难度的战绩：所有字段变为非负整数并封顶，同时维持自洽：
 * matches = wins + losses；currentStreak ≤ bestStreak ≤ wins。
 */
export function sanitizeDifficultyStats(raw: unknown): DifficultyStats {
  const source = asRecord(raw);
  const base = emptyDifficultyStats();
  if (!source) return base;

  const wins = toCount(source.wins);
  const losses = Math.min(MAX_STAT_VALUE - wins, toCount(source.losses));
  const matches = wins + losses;
  const winsCap = wins;
  const currentStreak = Math.min(winsCap, toCount(source.currentStreak));
  const bestStreak = Math.min(winsCap, Math.max(currentStreak, toCount(source.bestStreak)));

  return {
    matches,
    wins,
    losses,
    roundWins: toCount(source.roundWins),
    roundLosses: toCount(source.roundLosses),
    roundDraws: toCount(source.roundDraws),
    currentStreak,
    bestStreak,
    bestScore: toCount(source.bestScore),
  };
}

export function sanitizeStats(raw: unknown): RpsStats {
  const source = asRecord(raw);
  if (!source) return emptyStats();
  return {
    novice: sanitizeDifficultyStats(source.novice),
    veteran: sanitizeDifficultyStats(source.veteran),
    master: sanitizeDifficultyStats(source.master),
  };
}

export function sanitizeSettings(raw: unknown): RpsSettings {
  const source = asRecord(raw);
  if (source && isDifficulty(source.difficulty)) return { difficulty: source.difficulty };
  return { ...DEFAULT_SETTINGS };
}

/** 把一场已结束的对决计入该难度的战绩（纯函数，返回新对象）。 */
export function applyMatchResult(stats: DifficultyStats, summary: MatchSummary): DifficultyStats {
  const safe = sanitizeDifficultyStats(stats);
  const won = summary.winner === 'player';
  const wins = Math.min(MAX_STAT_VALUE, safe.wins + (won ? 1 : 0));
  const losses = Math.min(MAX_STAT_VALUE - wins, safe.losses + (won ? 0 : 1));
  const currentStreak = won ? Math.min(wins, toCount(summary.streakAfter)) : 0;
  return {
    matches: wins + losses,
    wins,
    losses,
    roundWins: Math.min(MAX_STAT_VALUE, safe.roundWins + toCount(summary.roundWins)),
    roundLosses: Math.min(MAX_STAT_VALUE, safe.roundLosses + toCount(summary.roundLosses)),
    roundDraws: Math.min(MAX_STAT_VALUE, safe.roundDraws + toCount(summary.draws)),
    currentStreak,
    bestStreak: Math.min(wins, Math.max(safe.bestStreak, currentStreak)),
    bestScore: Math.max(safe.bestScore, toCount(summary.score)),
  };
}

/** 胜率（0..1）；没有已完成场次时为 0。 */
export function winRate(stats: DifficultyStats): number {
  const safe = sanitizeDifficultyStats(stats);
  if (safe.matches <= 0) return 0;
  return safe.wins / safe.matches;
}

/** 展示用胜率：没有场次时显示「—」。 */
export function formatWinRate(stats: DifficultyStats): string {
  if (stats.matches <= 0) return '—';
  return `${Math.round(winRate(stats) * 100)}%`;
}
