/**
 * 数字侦探（bulls-cows）纯规则引擎。
 *
 * 经典 Bulls & Cows 猜数字：秘密数字由 N 位互不重复的 0–9 组成（首位允许为 0）。
 * 每次提交同样长度的无重复数字，返回：
 * - A（bulls）：数字正确且位置正确；
 * - B（cows）：数字正确但位置错误。
 *
 * 本文件只负责发牌、校验、反馈、尝试上限、提示、计时/暂停与持久化数据清洗，
 * 不触碰 DOM、存储和音频（这些放在 UI / Game 层）。
 */

export const LENGTHS = [3, 4, 5] as const;
export type LengthId = (typeof LENGTHS)[number];

export interface ModeDef {
  length: LengthId;
  /** 中文短标签，例如「四码」。 */
  label: string;
  /** 一句话规则说明。 */
  blurb: string;
  /** 输掉本局前允许的猜测次数。 */
  maxAttempts: number;
  /** 本局可用的提示次数。 */
  hints: number;
}

export const MODES: readonly ModeDef[] = [
  { length: 3, label: '三码', blurb: '3 位 · 8 次 · 2 条线索', maxAttempts: 8, hints: 2 },
  { length: 4, label: '四码', blurb: '4 位 · 10 次 · 2 条线索', maxAttempts: 10, hints: 2 },
  { length: 5, label: '五码', blurb: '5 位 · 12 次 · 1 条线索', maxAttempts: 12, hints: 1 },
];

export const DEFAULT_LENGTH: LengthId = 4;

const MODE_BY_LENGTH: ReadonlyMap<LengthId, ModeDef> = new Map(
  MODES.map((mode) => [mode.length, mode]),
);

export function isLengthId(value: unknown): value is LengthId {
  return typeof value === 'number' && MODE_BY_LENGTH.has(value as LengthId);
}

export function getMode(length: LengthId): ModeDef {
  const mode = MODE_BY_LENGTH.get(length);
  if (!mode) throw new Error(`Unknown code length: ${String(length)}`);
  return mode;
}

/* ------------------------------------------------------------------ *
 * 秘密数字
 * ------------------------------------------------------------------ */

/** 洗牌后取前 `length` 个数字；`rng` 越界时会被夹到 [0, 1)，保证结果总是合法。 */
export function generateSecret(length: LengthId, rng: () => number = Math.random): number[] {
  if (!isLengthId(length)) throw new Error(`Secret length must be 3, 4 or 5, got ${String(length)}`);
  const digits = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9];
  for (let index = digits.length - 1; index > 0; index -= 1) {
    const raw = rng();
    const unit = Number.isFinite(raw) ? Math.min(0.999999999, Math.max(0, raw)) : 0;
    const swapIndex = Math.floor(unit * (index + 1));
    const current = digits[index]!;
    digits[index] = digits[swapIndex]!;
    digits[swapIndex] = current;
  }
  return digits.slice(0, length);
}

/* ------------------------------------------------------------------ *
 * 反馈与校验
 * ------------------------------------------------------------------ */

export interface Feedback {
  /** 数字与位置都正确。 */
  bulls: number;
  /** 数字正确但位置错误。 */
  cows: number;
}

/**
 * 统计 A/B。按数字出现次数取交集，因此同一函数对「含重复数字」的输入也成立：
 * cows = 公共数字数 − bulls。
 */
export function computeFeedback(
  secret: readonly number[],
  guess: readonly number[],
): Feedback {
  if (secret.length !== guess.length) {
    throw new Error(`Guess length ${guess.length} does not match secret length ${secret.length}`);
  }
  const secretCounts = new Map<number, number>();
  const guessCounts = new Map<number, number>();
  let bulls = 0;
  for (let index = 0; index < secret.length; index += 1) {
    const secretDigit = secret[index]!;
    const guessDigit = guess[index]!;
    if (!Number.isInteger(secretDigit) || secretDigit < 0 || secretDigit > 9) {
      throw new Error(`Invalid secret digit at ${index}: ${String(secretDigit)}`);
    }
    if (!Number.isInteger(guessDigit) || guessDigit < 0 || guessDigit > 9) {
      throw new Error(`Invalid guess digit at ${index}: ${String(guessDigit)}`);
    }
    if (secretDigit === guessDigit) bulls += 1;
    secretCounts.set(secretDigit, (secretCounts.get(secretDigit) ?? 0) + 1);
    guessCounts.set(guessDigit, (guessCounts.get(guessDigit) ?? 0) + 1);
  }
  let common = 0;
  for (const [digit, count] of secretCounts) {
    common += Math.min(count, guessCounts.get(digit) ?? 0);
  }
  return { bulls, cows: common - bulls };
}

export type GuessRejection =
  | 'length'
  | 'digits'
  | 'repeat'
  | 'duplicate'
  | 'paused'
  | 'finished';

export type GuessValidation =
  | { ok: true; digits: number[] }
  | { ok: false; reason: 'length' | 'digits' | 'repeat' | 'duplicate' };

/**
 * 校验玩家输入。非法输入不消耗尝试次数：
 * - 必须恰好 `length` 位，只能包含 0–9；
 * - 数字不可重复（与秘密数字规则一致）；
 * - 已经猜过的组合会被拒绝，避免浪费次数。
 */
export function validateGuessInput(
  input: string,
  length: LengthId,
  history: readonly (readonly number[])[] = [],
): GuessValidation {
  if (input.length !== length) return { ok: false, reason: 'length' };
  if (!/^\d+$/.test(input)) return { ok: false, reason: 'digits' };
  const digits = Array.from(input, (char) => Number(char));
  if (new Set(digits).size !== digits.length) return { ok: false, reason: 'repeat' };
  const duplicate = history.some(
    (previous) =>
      previous.length === digits.length &&
      previous.every((digit, index) => digit === digits[index]),
  );
  if (duplicate) return { ok: false, reason: 'duplicate' };
  return { ok: true, digits };
}

/* ------------------------------------------------------------------ *
 * 引擎
 * ------------------------------------------------------------------ */

export interface GuessRecord {
  /** 第几次尝试（从 1 开始）。 */
  index: number;
  digits: number[];
  feedback: Feedback;
}

export type GuessOutcome =
  | { kind: 'invalid'; reason: GuessRejection }
  | {
      kind: 'guess';
      record: GuessRecord;
      attemptsLeft: number;
      won: boolean;
      lost: boolean;
      elapsedMs: number;
    };

export type HintOutcome =
  | { kind: 'hint'; position: number; digit: number; hintsLeft: number }
  | { kind: 'exhausted' }
  | { kind: 'noop'; reason: 'paused' | 'finished' };

export type GameStatus = 'playing' | 'won' | 'lost';

export interface BullsCowsEngineOptions {
  length?: LengthId;
  /** Random source in [0, 1); defaults to Math.random. */
  rng?: () => number;
}

/**
 * 一局猜数字的状态机。
 *
 * - 计时从第一次合法提交开始，胜利 / 失败时停止；`pause` / `resume` 冻结计时。
 * - 提示揭示一个尚未揭示的位置上的秘密数字，不消耗尝试次数，也不启动计时。
 * - 所有非法提交（长度、字符、重复数字、重复猜测、暂停中、已结束）都会被忽略。
 */
export class BullsCowsEngine {
  length: LengthId;
  secret: number[] = [];
  history: GuessRecord[] = [];
  status: GameStatus = 'playing';
  startedAt: number | null = null;
  endedAt: number | null = null;
  hintsUsed = 0;
  /** 每个位置是否已通过提示揭示。 */
  revealed: boolean[] = [];

  private readonly rng: () => number;
  private pausedAt: number | null = null;
  private pausedTotalMs = 0;

  constructor(options: BullsCowsEngineOptions = {}) {
    this.rng = options.rng ?? Math.random;
    this.length = isLengthId(options.length) ? options.length : DEFAULT_LENGTH;
    this.reset();
  }

  get mode(): ModeDef {
    return getMode(this.length);
  }

  get maxAttempts(): number {
    return this.mode.maxAttempts;
  }

  get hintsTotal(): number {
    return this.mode.hints;
  }

  get hintsLeft(): number {
    return Math.max(0, this.hintsTotal - this.hintsUsed);
  }

  get attempts(): number {
    return this.history.length;
  }

  get attemptsLeft(): number {
    return Math.max(0, this.maxAttempts - this.history.length);
  }

  get paused(): boolean {
    return this.pausedAt !== null;
  }

  get finished(): boolean {
    return this.status !== 'playing';
  }

  /** 该位置通过提示揭示的数字；未揭示返回 null。 */
  revealedDigit(position: number): number | null {
    if (!Number.isInteger(position) || position < 0 || position >= this.length) return null;
    return this.revealed[position] ? this.secret[position]! : null;
  }

  /** 换一个新秘密数字并清空整局状态。 */
  reset(): void {
    this.secret = generateSecret(this.length, this.rng);
    this.history = [];
    this.status = 'playing';
    this.startedAt = null;
    this.endedAt = null;
    this.hintsUsed = 0;
    this.revealed = Array.from({ length: this.length }, () => false);
    this.pausedAt = null;
    this.pausedTotalMs = 0;
  }

  /** 切换位数并按新难度重开一局。 */
  setLength(length: LengthId): void {
    this.length = length;
    this.reset();
  }

  submit(input: string, now: number): GuessOutcome {
    if (this.pausedAt !== null) return { kind: 'invalid', reason: 'paused' };
    if (this.status !== 'playing') return { kind: 'invalid', reason: 'finished' };

    const validation = validateGuessInput(
      input,
      this.length,
      this.history.map((record) => record.digits),
    );
    if (!validation.ok) return { kind: 'invalid', reason: validation.reason };

    const digits = validation.digits;
    if (this.startedAt === null) this.startedAt = now;

    const feedback = computeFeedback(this.secret, digits);
    const record: GuessRecord = { index: this.history.length + 1, digits, feedback };
    this.history.push(record);

    const won = feedback.bulls === this.length;
    let lost = false;
    if (won) {
      this.status = 'won';
      this.endedAt = now;
    } else if (this.history.length >= this.maxAttempts) {
      this.status = 'lost';
      this.endedAt = now;
      lost = true;
    }

    return {
      kind: 'guess',
      record,
      attemptsLeft: this.attemptsLeft,
      won,
      lost,
      elapsedMs: this.elapsed(now),
    };
  }

  /** 揭示一个尚未揭示的位置。提示用尽或对局结束时返回对应状态。 */
  useHint(): HintOutcome {
    if (this.pausedAt !== null) return { kind: 'noop', reason: 'paused' };
    if (this.status !== 'playing') return { kind: 'noop', reason: 'finished' };
    if (this.hintsUsed >= this.hintsTotal) return { kind: 'exhausted' };

    const candidates: number[] = [];
    for (let position = 0; position < this.length; position += 1) {
      if (!this.revealed[position]) candidates.push(position);
    }
    if (candidates.length === 0) return { kind: 'exhausted' };

    const raw = this.rng();
    const unit = Number.isFinite(raw) ? Math.min(0.999999999, Math.max(0, raw)) : 0;
    const position = candidates[Math.floor(unit * candidates.length)] ?? candidates[0]!;
    this.revealed[position] = true;
    this.hintsUsed += 1;
    return {
      kind: 'hint',
      position,
      digit: this.secret[position]!,
      hintsLeft: this.hintsLeft,
    };
  }

  /** 冻结计时并锁住输入。返回 false 表示已暂停或对局已结束。 */
  pause(now: number): boolean {
    if (this.pausedAt !== null || this.status !== 'playing') return false;
    this.pausedAt = now;
    return true;
  }

  /** 恢复计时，暂停区间不计入用时。 */
  resume(now: number): boolean {
    if (this.pausedAt === null) return false;
    if (this.startedAt !== null) {
      this.pausedTotalMs += Math.max(0, now - this.pausedAt);
    }
    this.pausedAt = null;
    return true;
  }

  /** 已用时间（毫秒），不包含暂停区间。 */
  elapsed(now: number): number {
    if (this.startedAt === null) return 0;
    const end = this.endedAt ?? this.pausedAt ?? now;
    return Math.max(0, Math.floor(end - this.startedAt - this.pausedTotalMs));
  }
}

/* ------------------------------------------------------------------ *
 * 最佳记录（按位数分别保存）
 * ------------------------------------------------------------------ */

export interface BestRecord {
  /** 通关所需的最少猜测次数。 */
  bestAttempts: number | null;
  /** 通关的最短用时（毫秒）。 */
  bestTimeMs: number | null;
}

export type BestRecords = Partial<Record<LengthId, BestRecord>>;

export const EMPTY_BEST: BestRecord = Object.freeze({ bestAttempts: null, bestTimeMs: null });

/** 清洗持久化数据，忽略未知键、负数、非有限值与非法结构。 */
export function sanitizeBestRecords(value: unknown): BestRecords {
  const result: BestRecords = {};
  if (!value || typeof value !== 'object' || Array.isArray(value)) return result;
  const record = value as Record<string, unknown>;
  for (const mode of MODES) {
    const raw = record[String(mode.length)];
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue;
    const entry = raw as Record<string, unknown>;
    const bestAttempts =
      typeof entry.bestAttempts === 'number' &&
      Number.isFinite(entry.bestAttempts) &&
      entry.bestAttempts >= 1
        ? Math.floor(entry.bestAttempts)
        : null;
    const bestTimeMs =
      typeof entry.bestTimeMs === 'number' &&
      Number.isFinite(entry.bestTimeMs) &&
      entry.bestTimeMs >= 0
        ? Math.floor(entry.bestTimeMs)
        : null;
    if (bestAttempts !== null || bestTimeMs !== null) {
      result[mode.length] = { bestAttempts, bestTimeMs };
    }
  }
  return result;
}

export interface RunEvaluation {
  record: BestRecord;
  newBestAttempts: boolean;
  newBestTime: boolean;
}

/** 最少尝试次数与最短用时分别比较，可以同时刷新。 */
export function evaluateRun(
  previous: BestRecord | undefined,
  run: { attempts: number; timeMs: number },
): RunEvaluation {
  const prev = previous ?? EMPTY_BEST;
  const attempts = Math.max(1, Math.floor(run.attempts));
  const timeMs = Math.max(0, Math.floor(run.timeMs));
  const newBestAttempts = prev.bestAttempts === null || attempts < prev.bestAttempts;
  const newBestTime = prev.bestTimeMs === null || timeMs < prev.bestTimeMs;
  return {
    record: {
      bestAttempts: newBestAttempts ? attempts : prev.bestAttempts,
      bestTimeMs: newBestTime ? timeMs : prev.bestTimeMs,
    },
    newBestAttempts,
    newBestTime,
  };
}

/** 毫秒格式化为 m:ss；超过一小时显示 h:mm:ss。 */
export function formatTime(ms: number): string {
  const safe = typeof ms === 'number' && Number.isFinite(ms) ? Math.max(0, ms) : 0;
  const totalSeconds = Math.floor(safe / 1000);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  const pad = (value: number) => String(value).padStart(2, '0');
  return hours > 0 ? `${hours}:${pad(minutes)}:${pad(seconds)}` : `${minutes}:${pad(seconds)}`;
}
