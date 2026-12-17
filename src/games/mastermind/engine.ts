/**
 * 密码破译（mastermind）纯规则引擎。
 *
 * 经典珠玑妙算玩法：秘密密码由 N 枚彩色色珠组成（颜色可重复）。
 * 玩家每回合提交一组同样长度的猜测，得到两类反馈针：
 * - 黑针（black）：颜色与位置都正确；
 * - 白针（white）：颜色正确但位置不对（按颜色出现次数取交集，不重复计数）。
 *
 * 本文件只负责发牌、草稿编辑、反馈、胜负判定、提示、计时/暂停与持久化数据清洗，
 * 不触碰 DOM、存储和音频（这些放在 UI / Game 层）。
 */

export const DIFFICULTY_IDS = ['easy', 'normal', 'hard'] as const;
export type DifficultyId = (typeof DIFFICULTY_IDS)[number];

export interface DifficultyDef {
  id: DifficultyId;
  /** 中文短标签。 */
  label: string;
  /** 密码位数（色珠数量）。 */
  slots: number;
  /** 可选颜色数量（颜色编号 0..colors-1）。 */
  colors: number;
  /** 输掉本局前允许提交的猜测次数。 */
  maxGuesses: number;
  /** 本局可用的提示次数。 */
  hints: number;
  /** 一句话规则说明。 */
  blurb: string;
}

export const DIFFICULTIES: readonly DifficultyDef[] = [
  {
    id: 'easy',
    label: '入门',
    slots: 4,
    colors: 5,
    maxGuesses: 10,
    hints: 2,
    blurb: '4 位 · 5 色 · 10 次',
  },
  {
    id: 'normal',
    label: '标准',
    slots: 4,
    colors: 6,
    maxGuesses: 10,
    hints: 2,
    blurb: '4 位 · 6 色 · 10 次',
  },
  {
    id: 'hard',
    label: '挑战',
    slots: 5,
    colors: 8,
    maxGuesses: 12,
    hints: 1,
    blurb: '5 位 · 8 色 · 12 次',
  },
];

export const DEFAULT_DIFFICULTY: DifficultyId = 'normal';

export const MIN_SLOTS = 1;
export const MAX_SLOTS = 12;
export const MIN_COLORS = 1;
export const MAX_COLORS = 16;

const DIFFICULTY_MAP: ReadonlyMap<DifficultyId, DifficultyDef> = new Map(
  DIFFICULTIES.map((def) => [def.id, def]),
);

export function isDifficultyId(value: unknown): value is DifficultyId {
  return typeof value === 'string' && DIFFICULTY_MAP.has(value as DifficultyId);
}

export function getDifficulty(id: DifficultyId): DifficultyDef {
  const def = DIFFICULTY_MAP.get(id);
  if (!def) throw new Error(`Unknown difficulty: ${String(id)}`);
  return def;
}

/** 清洗持久化的难度选择：未知 / 损坏的值回退到标准难度。 */
export function sanitizeDifficulty(value: unknown): DifficultyId {
  return isDifficultyId(value) ? value : DEFAULT_DIFFICULTY;
}

/** 把任意随机源输出夹到 [0, 1)，避免越界或 NaN 生成非法结果。 */
function clampUnit(raw: number): number {
  return Number.isFinite(raw) ? Math.min(0.999999999, Math.max(0, raw)) : 0;
}

/* ------------------------------------------------------------------ *
 * 秘密密码
 * ------------------------------------------------------------------ */

/** 生成 N 枚色珠组成的秘密密码（颜色可重复）；同一随机源总是得到相同结果。 */
export function generateSecret(
  slots: number,
  colors: number,
  rng: () => number = Math.random,
): number[] {
  if (!Number.isInteger(slots) || slots < MIN_SLOTS || slots > MAX_SLOTS) {
    throw new Error(
      `Secret slots must be an integer in ${MIN_SLOTS}-${MAX_SLOTS}, got ${String(slots)}`,
    );
  }
  if (!Number.isInteger(colors) || colors < MIN_COLORS || colors > MAX_COLORS) {
    throw new Error(
      `Secret colors must be an integer in ${MIN_COLORS}-${MAX_COLORS}, got ${String(colors)}`,
    );
  }
  const secret: number[] = [];
  for (let index = 0; index < slots; index += 1) {
    secret.push(Math.floor(clampUnit(rng()) * colors));
  }
  return secret;
}

/* ------------------------------------------------------------------ *
 * 反馈与校验
 * ------------------------------------------------------------------ */

export interface Feedback {
  /** 颜色与位置都正确（黑针）。 */
  black: number;
  /** 颜色正确但位置不对（白针）。 */
  white: number;
}

function validateCode(code: readonly number[], label: string, paletteSize?: number): void {
  if (!Array.isArray(code) || code.length === 0) {
    throw new Error(`${label} must be a non-empty array of colors`);
  }
  for (let index = 0; index < code.length; index += 1) {
    const color = code[index]!;
    if (!Number.isInteger(color) || color < 0) {
      throw new Error(`Invalid ${label} color at ${index}: ${String(color)}`);
    }
    if (paletteSize !== undefined && color >= paletteSize) {
      throw new Error(
        `Invalid ${label} color at ${index}: ${String(color)} (palette ${paletteSize})`,
      );
    }
  }
}

/**
 * 计算黑白针数量。先扣除黑白位置完全相同的色珠，再对剩余色珠按颜色出现次数取交集，
 * 因此对「含重复颜色」的密码和猜测同样成立：white = Σ min(secretCount, guessCount) − black。
 */
export function computeFeedback(
  secret: readonly number[],
  guess: readonly number[],
  paletteSize?: number,
): Feedback {
  if (paletteSize !== undefined && (!Number.isInteger(paletteSize) || paletteSize < 1)) {
    throw new Error(`Palette size must be a positive integer, got ${String(paletteSize)}`);
  }
  validateCode(secret, 'secret', paletteSize);
  validateCode(guess, 'guess', paletteSize);
  if (secret.length !== guess.length) {
    throw new Error(`Guess length ${guess.length} does not match secret length ${secret.length}`);
  }

  let black = 0;
  const remainingSecret = new Map<number, number>();
  const remainingGuess = new Map<number, number>();
  for (let index = 0; index < secret.length; index += 1) {
    const secretColor = secret[index]!;
    const guessColor = guess[index]!;
    if (secretColor === guessColor) {
      black += 1;
    } else {
      remainingSecret.set(secretColor, (remainingSecret.get(secretColor) ?? 0) + 1);
      remainingGuess.set(guessColor, (remainingGuess.get(guessColor) ?? 0) + 1);
    }
  }

  let white = 0;
  for (const [color, secretCount] of remainingSecret) {
    white += Math.min(secretCount, remainingGuess.get(color) ?? 0);
  }
  return { black, white };
}

/* ------------------------------------------------------------------ *
 * 引擎
 * ------------------------------------------------------------------ */

export type GameStatus = 'playing' | 'won' | 'lost';

export interface GuessRecord {
  /** 第几次提交（从 1 开始）。 */
  index: number;
  guess: number[];
  feedback: Feedback;
}

export type SubmitRejection = 'incomplete' | 'paused' | 'finished';

export type SubmitOutcome =
  | { kind: 'invalid'; reason: SubmitRejection }
  | {
      kind: 'guess';
      record: GuessRecord;
      attemptsLeft: number;
      won: boolean;
      lost: boolean;
      elapsedMs: number;
    };

export type HintOutcome =
  | { kind: 'hint'; position: number; color: number; hintsLeft: number }
  | { kind: 'exhausted' }
  | { kind: 'noop'; reason: 'paused' | 'finished' };

interface DraftSnapshot {
  draft: (number | null)[];
  cursor: number;
}

export interface MastermindEngineOptions {
  difficulty?: DifficultyId;
  /** Random source in [0, 1); defaults to Math.random. */
  rng?: () => number;
}

const MAX_UNDO_STEPS = 64;

/**
 * 一局密码破译的状态机。
 *
 * - 草稿（当前行）的每次编辑都进入撤销栈：填色、清除单格、清空整行均可撤销；
 * - 计时从第一次合法提交开始，胜利 / 失败时停止；`pause` / `resume` 冻结计时并锁住输入；
 * - 提示揭示一个尚未揭示位置上的秘密颜色，不消耗回合数；
 * - 提交后反馈只包含黑白针数量，不透露具体对应。
 */
export class MastermindEngine {
  difficulty: DifficultyId;
  secret: number[] = [];
  history: GuessRecord[] = [];
  status: GameStatus = 'playing';
  /** 当前行草稿；null 表示该位置尚未填色。 */
  draft: (number | null)[] = [];
  /** 当前选中的槽位（0..slots-1）。 */
  cursor = 0;
  hintsUsed = 0;
  /** 每个位置是否已通过提示揭示。 */
  revealed: boolean[] = [];
  startedAt: number | null = null;
  endedAt: number | null = null;

  private readonly rng: () => number;
  private pausedAt: number | null = null;
  private pausedTotalMs = 0;
  private undoStack: DraftSnapshot[] = [];

  constructor(options: MastermindEngineOptions = {}) {
    this.rng = options.rng ?? Math.random;
    this.difficulty = isDifficultyId(options.difficulty) ? options.difficulty : DEFAULT_DIFFICULTY;
    this.reset();
  }

  get def(): DifficultyDef {
    return getDifficulty(this.difficulty);
  }

  get slots(): number {
    return this.def.slots;
  }

  get colors(): number {
    return this.def.colors;
  }

  get maxGuesses(): number {
    return this.def.maxGuesses;
  }

  get hintsTotal(): number {
    return this.def.hints;
  }

  get hintsLeft(): number {
    return Math.max(0, this.hintsTotal - this.hintsUsed);
  }

  get attempts(): number {
    return this.history.length;
  }

  get attemptsLeft(): number {
    return Math.max(0, this.maxGuesses - this.history.length);
  }

  get paused(): boolean {
    return this.pausedAt !== null;
  }

  get finished(): boolean {
    return this.status !== 'playing';
  }

  /** 当前行已填色的槽位数量。 */
  get filled(): number {
    let count = 0;
    for (const value of this.draft) {
      if (value !== null) count += 1;
    }
    return count;
  }

  /** 当前行是否已填满，可以提交。 */
  get complete(): boolean {
    return this.draft.length > 0 && this.draft.every((value) => value !== null);
  }

  get canUndo(): boolean {
    return this.undoStack.length > 0;
  }

  private get locked(): boolean {
    return this.pausedAt !== null || this.status !== 'playing';
  }

  /** 生成新密码并清空整局状态。 */
  reset(): void {
    const def = this.def;
    this.secret = generateSecret(def.slots, def.colors, this.rng);
    this.history = [];
    this.status = 'playing';
    this.draft = Array.from({ length: def.slots }, () => null);
    this.cursor = 0;
    this.hintsUsed = 0;
    this.revealed = Array.from({ length: def.slots }, () => false);
    this.startedAt = null;
    this.endedAt = null;
    this.pausedAt = null;
    this.pausedTotalMs = 0;
    this.undoStack = [];
  }

  /** 切换难度并按新规则重开一局。 */
  setDifficulty(difficulty: DifficultyId): void {
    if (!isDifficultyId(difficulty)) throw new Error(`Unknown difficulty: ${String(difficulty)}`);
    this.difficulty = difficulty;
    this.reset();
  }

  /** 该位置通过提示揭示的颜色；未揭示或越界返回 null。 */
  revealedColor(position: number): number | null {
    if (!Number.isInteger(position) || position < 0 || position >= this.slots) return null;
    return this.revealed[position] ? this.secret[position]! : null;
  }

  private pushUndo(): void {
    this.undoStack.push({ draft: [...this.draft], cursor: this.cursor });
    if (this.undoStack.length > MAX_UNDO_STEPS) this.undoStack.shift();
  }

  /** 选中一个槽位作为下一次填色的目标。 */
  selectSlot(index: number): boolean {
    if (this.locked) return false;
    if (!Number.isInteger(index) || index < 0 || index >= this.slots) return false;
    this.cursor = index;
    return true;
  }

  /** 左右移动选中的槽位，自动夹在有效范围内。 */
  moveCursor(delta: number): boolean {
    if (this.locked) return false;
    if (!Number.isInteger(delta)) return false;
    this.cursor = Math.min(this.slots - 1, Math.max(0, this.cursor + delta));
    return true;
  }

  /** 把颜色放入当前选中的槽位（可覆盖），随后光标右移一格（到末尾则停住）。 */
  placeColor(color: number): boolean {
    if (this.locked) return false;
    if (!Number.isInteger(color) || color < 0 || color >= this.colors) return false;
    this.pushUndo();
    this.draft[this.cursor] = color;
    this.cursor = Math.min(this.cursor + 1, this.slots - 1);
    return true;
  }

  /** 清除指定槽位（默认当前槽位），并把光标移到该槽位。 */
  clearSlot(index: number = this.cursor): boolean {
    if (this.locked) return false;
    if (!Number.isInteger(index) || index < 0 || index >= this.slots) return false;
    if (this.draft[index] === null) return false;
    this.pushUndo();
    this.draft[index] = null;
    this.cursor = index;
    return true;
  }

  /** 清空整行草稿，可撤销。 */
  clearDraft(): boolean {
    if (this.locked) return false;
    if (!this.draft.some((value) => value !== null)) return false;
    this.pushUndo();
    this.draft = Array.from({ length: this.slots }, () => null);
    this.cursor = 0;
    return true;
  }

  /** 撤销上一步草稿编辑（填色、清除或清空整行）。 */
  undo(): boolean {
    if (this.locked) return false;
    const snapshot = this.undoStack.pop();
    if (!snapshot) return false;
    this.draft = [...snapshot.draft];
    this.cursor = snapshot.cursor;
    return true;
  }

  /** 提交当前行。未填满、暂停中或已结束的提交会被拒绝且不消耗回合。 */
  submit(now: number): SubmitOutcome {
    if (this.pausedAt !== null) return { kind: 'invalid', reason: 'paused' };
    if (this.status !== 'playing') return { kind: 'invalid', reason: 'finished' };
    if (!this.complete) return { kind: 'invalid', reason: 'incomplete' };

    const guess: number[] = [];
    for (const value of this.draft) {
      if (value === null) return { kind: 'invalid', reason: 'incomplete' };
      guess.push(value);
    }

    if (this.startedAt === null) this.startedAt = now;

    const feedback = computeFeedback(this.secret, guess, this.colors);
    const record: GuessRecord = { index: this.history.length + 1, guess, feedback };
    this.history.push(record);

    this.draft = Array.from({ length: this.slots }, () => null);
    this.cursor = 0;
    this.undoStack = [];

    const won = feedback.black === this.slots;
    let lost = false;
    if (won) {
      this.status = 'won';
      this.endedAt = now;
    } else if (this.history.length >= this.maxGuesses) {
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

  /** 揭示一个尚未揭示位置上的秘密颜色；提示用尽或对局结束时返回对应状态。 */
  useHint(): HintOutcome {
    if (this.pausedAt !== null) return { kind: 'noop', reason: 'paused' };
    if (this.status !== 'playing') return { kind: 'noop', reason: 'finished' };
    if (this.hintsUsed >= this.hintsTotal) return { kind: 'exhausted' };

    const candidates: number[] = [];
    for (let position = 0; position < this.slots; position += 1) {
      if (!this.revealed[position]) candidates.push(position);
    }
    if (candidates.length === 0) return { kind: 'exhausted' };

    const position =
      candidates[Math.floor(clampUnit(this.rng()) * candidates.length)] ?? candidates[0]!;
    this.revealed[position] = true;
    this.hintsUsed += 1;
    return {
      kind: 'hint',
      position,
      color: this.secret[position]!,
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
 * 战绩与持久化数据清洗（按难度分别保存）
 * ------------------------------------------------------------------ */

export interface DifficultyStats {
  wins: number;
  losses: number;
  /** 获胜所需的最少回合数；尚未获胜为 null。 */
  bestGuesses: number | null;
  /** 获胜的最短用时（毫秒）；尚未获胜为 null。 */
  bestTimeMs: number | null;
  /** 当前连胜。 */
  currentStreak: number;
  /** 最高连胜。 */
  bestStreak: number;
}

export type MastermindStats = Partial<Record<DifficultyId, DifficultyStats>>;

export const EMPTY_STATS: Readonly<DifficultyStats> = Object.freeze({
  wins: 0,
  losses: 0,
  bestGuesses: null,
  bestTimeMs: null,
  currentStreak: 0,
  bestStreak: 0,
});

export function getStatsFor(
  stats: MastermindStats,
  difficulty: DifficultyId,
): Readonly<DifficultyStats> {
  return stats[difficulty] ?? EMPTY_STATS;
}

function readCount(value: unknown): number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 ? value : 0;
}

function readOptionalCount(value: unknown, min: number, max?: number): number | null {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < min) return null;
  if (max !== undefined && value > max) return null;
  return value;
}

/**
 * 清洗持久化战绩：忽略未知难度与非法结构；负数、小数、NaN、Infinity 一律回退；
 * 最少回合必须落在 1..maxGuesses 内（超出视为损坏并丢弃），连胜不超过胜场数。
 */
export function sanitizeStats(value: unknown): MastermindStats {
  const result: MastermindStats = {};
  if (!value || typeof value !== 'object' || Array.isArray(value)) return result;
  const record = value as Record<string, unknown>;
  for (const def of DIFFICULTIES) {
    const raw = record[def.id];
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue;
    const entry = raw as Record<string, unknown>;
    const wins = readCount(entry.wins);
    const losses = readCount(entry.losses);
    const currentStreak = Math.min(readCount(entry.currentStreak), wins);
    const bestStreak = Math.min(Math.max(readCount(entry.bestStreak), currentStreak), wins);
    const bestGuesses = readOptionalCount(entry.bestGuesses, 1, def.maxGuesses);
    const bestTimeMs = readOptionalCount(entry.bestTimeMs, 0);
    result[def.id] = { wins, losses, bestGuesses, bestTimeMs, currentStreak, bestStreak };
  }
  return result;
}

export interface RunResult {
  won: boolean;
  guesses: number;
  timeMs: number;
}

export interface RunEvaluation {
  stats: DifficultyStats;
  newBestGuesses: boolean;
  newBestTime: boolean;
  newBestStreak: boolean;
}

/**
 * 把一局结果并入战绩：胜利刷新最少回合 / 最短用时 / 连胜，失败清空当前连胜。
 * 返回新对象，不修改入参。
 */
export function evaluateRun(
  previous: Readonly<DifficultyStats> | undefined,
  run: RunResult,
): RunEvaluation {
  const prev = previous ?? EMPTY_STATS;
  if (!run.won) {
    return {
      stats: {
        ...prev,
        losses: prev.losses + 1,
        currentStreak: 0,
      },
      newBestGuesses: false,
      newBestTime: false,
      newBestStreak: false,
    };
  }

  const guesses = Number.isFinite(run.guesses) ? Math.max(1, Math.floor(run.guesses)) : 1;
  const timeMs = Number.isFinite(run.timeMs) ? Math.max(0, Math.floor(run.timeMs)) : 0;
  const wins = prev.wins + 1;
  const currentStreak = prev.currentStreak + 1;
  const bestStreak = Math.max(prev.bestStreak, currentStreak);
  const newBestStreak = currentStreak > prev.bestStreak;
  const newBestGuesses = prev.bestGuesses === null || guesses < prev.bestGuesses;
  const newBestTime = prev.bestTimeMs === null || timeMs < prev.bestTimeMs;

  return {
    stats: {
      wins,
      losses: prev.losses,
      bestGuesses: newBestGuesses ? guesses : prev.bestGuesses,
      bestTimeMs: newBestTime ? timeMs : prev.bestTimeMs,
      currentStreak,
      bestStreak,
    },
    newBestGuesses,
    newBestTime,
    newBestStreak,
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
