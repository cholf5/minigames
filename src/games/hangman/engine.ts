/**
 * 猜词救援（hangman）的纯规则引擎。
 *
 * 这里没有任何 DOM / 平台依赖：词库筛选、可注入随机源的抽词、逐字母猜测、
 * 提示、生命（热气球高度）、胜负判定与战绩清洗都可以直接在 Node 中单元测试。
 * UI 层只负责渲染、播放音效与把持久化的统计读写到核心 Storage。
 */

import {
  DIFFICULTY_IDS,
  WORD_BANK,
  WORD_CATEGORIES,
  WORD_CATEGORY_IDS,
  type DifficultyId,
  type WordCategoryId,
  type WordEntry,
} from './words';

export { DIFFICULTY_IDS, WORD_BANK, WORD_CATEGORIES, WORD_CATEGORY_IDS } from './words';
export type { DifficultyId, WordCategoryId, WordEntry } from './words';

/** 全部可猜的 26 个大写字母。 */
export const ALPHABET_LETTERS: readonly string[] = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('');

/** 每局固定的机会数：6 层高度，猜错 6 次热气球着陆。 */
export const MAX_LIVES = 6;

export const DEFAULT_DIFFICULTY: DifficultyId = 'normal';

export interface DifficultyInfo {
  readonly id: DifficultyId;
  readonly label: string;
  readonly blurb: string;
  readonly minLength: number;
  readonly maxLength: number;
  /** 每局可用的提示次数。 */
  readonly hints: number;
  /** 每局可承受的猜错次数。 */
  readonly lives: number;
}

export const DIFFICULTIES: readonly DifficultyInfo[] = [
  {
    id: 'easy',
    label: '轻松',
    blurb: '4–5 个字母',
    minLength: 4,
    maxLength: 5,
    hints: 3,
    lives: MAX_LIVES,
  },
  {
    id: 'normal',
    label: '标准',
    blurb: '6–7 个字母',
    minLength: 6,
    maxLength: 7,
    hints: 2,
    lives: MAX_LIVES,
  },
  {
    id: 'hard',
    label: '挑战',
    blurb: '8–10 个字母',
    minLength: 8,
    maxLength: 10,
    hints: 1,
    lives: MAX_LIVES,
  },
];

export function isDifficultyId(value: unknown): value is DifficultyId {
  return typeof value === 'string' && (DIFFICULTY_IDS as readonly string[]).includes(value);
}

export function getDifficulty(id: DifficultyId): DifficultyInfo {
  return DIFFICULTIES.find((item) => item.id === id) ?? DIFFICULTIES[1]!;
}

export type RoundStatus = 'playing' | 'won' | 'lost';
export type GuessState = 'unused' | 'hit' | 'hint' | 'miss';

export interface LetterCell {
  readonly index: number;
  readonly char: string;
  readonly revealed: boolean;
  readonly fromHint: boolean;
}

export interface GuessOutcome {
  readonly kind: 'ignored' | 'repeat' | 'correct' | 'wrong';
  /** 规范化后的大写字母；输入不合法时为空串。 */
  readonly letter: string;
  /** 猜中时该字母在暗号中的全部位置。 */
  readonly positions: readonly number[];
  /** 本次猜测之后剩余的机会数。 */
  readonly lives: number;
  readonly won: boolean;
  readonly lost: boolean;
  /** 仅在 `repeat` 时出现：这个字母之前是猜中（hit）还是落空（miss）。 */
  readonly previous?: 'hit' | 'miss';
}

export type HintOutcome =
  | {
      readonly kind: 'none';
      readonly reason: 'finished' | 'exhausted';
      readonly hintsLeft: number;
    }
  | {
      readonly kind: 'revealed';
      readonly letter: string;
      readonly positions: readonly number[];
      readonly hintsLeft: number;
      readonly won: boolean;
    };

export interface HangmanOptions {
  difficulty?: DifficultyId;
  /** 可注入的随机源，返回 [0, 1) 的数；测试里可以传入确定性序列。 */
  rng?: () => number;
  /** 可注入词库；默认使用内置的 105 词原创词库。 */
  pool?: readonly WordEntry[];
}

export function normalizeLetter(raw: string): string {
  if (typeof raw !== 'string') return '';
  const letter = raw.trim().toUpperCase();
  return /^[A-Z]$/.test(letter) ? letter : '';
}

function pickIndex(length: number, rng: () => number): number {
  if (length <= 1) return 0;
  const value = rng();
  if (!Number.isFinite(value)) return 0;
  const index = Math.floor(value * length);
  if (index < 0) return 0;
  if (index >= length) return length - 1;
  return index;
}

/** 清洗外部传入的词库：转大写、丢掉非法词条；洗不出任何词条时回落到内置词库。 */
function normalizePool(pool: readonly WordEntry[]): readonly WordEntry[] {
  const entries: WordEntry[] = [];
  for (const item of pool) {
    if (!item || typeof item !== 'object') continue;
    const word = typeof item.word === 'string' ? item.word.trim().toUpperCase() : '';
    if (!/^[A-Z]{2,}$/.test(word)) continue;
    const meaning =
      typeof item.meaning === 'string' && item.meaning.trim().length > 0
        ? item.meaning.trim()
        : '待解暗号';
    const category = WORD_CATEGORY_IDS.includes(item.category) ? item.category : 'daily';
    const difficulty = DIFFICULTY_IDS.includes(item.difficulty)
      ? item.difficulty
      : DEFAULT_DIFFICULTY;
    entries.push({ word, meaning, category, difficulty });
  }
  return entries.length > 0 ? entries : WORD_BANK;
}

/** 取出指定难度的候选词；该难度没有词条时回落到整份词库，保证总能抽到词。 */
export function wordsForDifficulty(
  pool: readonly WordEntry[],
  difficulty: DifficultyId,
): readonly WordEntry[] {
  const filtered = pool.filter((entry) => entry.difficulty === difficulty);
  return filtered.length > 0 ? filtered : pool;
}

export class HangmanEngine {
  private readonly bank: readonly WordEntry[];
  private readonly rng: () => number;
  private currentDifficulty: DifficultyId;
  private entry: WordEntry = WORD_BANK[0]!;
  private wordChars: string[] = [...WORD_BANK[0]!.word];
  private readonly hits = new Set<string>();
  private readonly hinted = new Set<string>();
  private readonly misses = new Set<string>();
  private readonly revealed = new Set<string>();
  private currentLives: number = MAX_LIVES;
  private currentStatus: RoundStatus = 'playing';
  private currentHintsLeft = 0;
  private currentRound = 0;
  private previousWord: string | null = null;

  constructor(options: HangmanOptions = {}) {
    this.bank = normalizePool(options.pool && options.pool.length > 0 ? options.pool : WORD_BANK);
    this.rng = options.rng ?? Math.random;
    this.currentDifficulty = isDifficultyId(options.difficulty)
      ? options.difficulty
      : DEFAULT_DIFFICULTY;
    this.startRound(this.pickEntry());
  }

  // ---------- 只读状态 ----------

  get difficulty(): DifficultyId {
    return this.currentDifficulty;
  }

  get difficultyInfo(): DifficultyInfo {
    return getDifficulty(this.currentDifficulty);
  }

  /** 从 1 开始的回合序号，每次换词 / 切换难度都会递增。 */
  get round(): number {
    return this.currentRound;
  }

  get answer(): string {
    return this.entry.word;
  }

  get meaning(): string {
    return this.entry.meaning;
  }

  get category(): WordCategoryId {
    return this.entry.category;
  }

  get categoryLabel(): string {
    return WORD_CATEGORIES[this.entry.category];
  }

  get wordLength(): number {
    return this.wordChars.length;
  }

  get status(): RoundStatus {
    return this.currentStatus;
  }

  get finished(): boolean {
    return this.currentStatus !== 'playing';
  }

  get lives(): number {
    return this.currentLives;
  }

  get maxLives(): number {
    return MAX_LIVES;
  }

  /** 已经猜错的次数（0–6），对应热气球下降的层数。 */
  get mistakes(): number {
    return Math.max(0, this.maxLives - this.currentLives);
  }

  /** 玩家主动猜过的字母数（猜中 + 落空，不含提示点亮的字母）。 */
  get attempts(): number {
    return this.hits.size + this.misses.size;
  }

  get hintsLeft(): number {
    return this.currentHintsLeft;
  }

  get maxHints(): number {
    return this.difficultyInfo.hints;
  }

  get hintsUsed(): number {
    return Math.max(0, this.maxHints - this.currentHintsLeft);
  }

  /** 还没揭示的字母格数量。 */
  get remainingPositions(): number {
    let count = 0;
    for (const char of this.wordChars) {
      if (!this.revealed.has(char)) count += 1;
    }
    return count;
  }

  get canHint(): boolean {
    return (
      this.currentStatus === 'playing' && this.currentHintsLeft > 0 && this.remainingPositions > 0
    );
  }

  /** 暗号每个位置的字母与揭示状态，按位置顺序返回。 */
  get letters(): readonly LetterCell[] {
    return this.wordChars.map((char, index) => ({
      index,
      char,
      revealed: this.revealed.has(char),
      fromHint: this.hinted.has(char),
    }));
  }

  /** 还没揭示的不同字母（按首次出现顺序），用于失败时的“还差几个字母”。 */
  get hiddenLetters(): readonly string[] {
    const result: string[] = [];
    for (const char of this.wordChars) {
      if (!this.revealed.has(char) && !result.includes(char)) result.push(char);
    }
    return result;
  }

  letterState(raw: string): GuessState {
    const letter = normalizeLetter(raw);
    if (!letter) return 'unused';
    if (this.hinted.has(letter)) return 'hint';
    if (this.hits.has(letter)) return 'hit';
    if (this.misses.has(letter)) return 'miss';
    return 'unused';
  }

  // ---------- 玩家操作 ----------

  /**
   * 猜一个字母。输入不合法或回合已结束时返回 `ignored`；
   * 重复猜同一个字母返回 `repeat`，不扣机会也不增加计数。
   */
  guessLetter(raw: string): GuessOutcome {
    const letter = normalizeLetter(raw);
    const base = {
      letter,
      positions: [] as readonly number[],
      lives: this.currentLives,
      won: false,
      lost: false,
    };
    if (!letter) return { ...base, kind: 'ignored' };
    if (this.currentStatus !== 'playing') return { ...base, kind: 'ignored' };

    if (this.hits.has(letter) || this.hinted.has(letter)) {
      return { ...base, kind: 'repeat', previous: 'hit' };
    }
    if (this.misses.has(letter)) {
      return { ...base, kind: 'repeat', previous: 'miss' };
    }

    const positions = this.positionsOf(letter);
    if (positions.length > 0) {
      this.hits.add(letter);
      this.revealed.add(letter);
      const won = this.allRevealed();
      if (won) this.currentStatus = 'won';
      return { ...base, kind: 'correct', positions, won };
    }

    this.misses.add(letter);
    this.currentLives = Math.max(0, this.currentLives - 1);
    const lost = this.currentLives === 0;
    if (lost) this.currentStatus = 'lost';
    return { ...base, kind: 'wrong', lives: this.currentLives, lost };
  }

  /**
   * 使用一次提示：从左到右点亮第一个还没揭示的字母（同一个字母的全部位置一起点亮）。
   * 提示不消耗机会、不计入已猜次数；如果因此拼完整个暗号也算获胜。
   */
  useHint(): HintOutcome {
    if (this.currentStatus !== 'playing') {
      return { kind: 'none', reason: 'finished', hintsLeft: this.currentHintsLeft };
    }
    if (this.currentHintsLeft <= 0) {
      return { kind: 'none', reason: 'exhausted', hintsLeft: 0 };
    }
    let index = -1;
    for (let cursor = 0; cursor < this.wordChars.length; cursor += 1) {
      if (!this.revealed.has(this.wordChars[cursor]!)) {
        index = cursor;
        break;
      }
    }
    if (index === -1) {
      return { kind: 'none', reason: 'finished', hintsLeft: this.currentHintsLeft };
    }

    const letter = this.wordChars[index]!;
    this.hinted.add(letter);
    this.revealed.add(letter);
    this.currentHintsLeft = Math.max(0, this.currentHintsLeft - 1);
    const won = this.allRevealed();
    if (won) this.currentStatus = 'won';
    return {
      kind: 'revealed',
      letter,
      positions: this.positionsOf(letter),
      hintsLeft: this.currentHintsLeft,
      won,
    };
  }

  /** 换一个新暗号（保留当前难度），并自动避开当前这个词。 */
  nextWord(): WordEntry {
    this.previousWord = this.entry.word;
    this.startRound(this.pickEntry());
    return this.entry;
  }

  /** 切换难度并立刻开始一个符合新词长范围的新暗号；难度未变化或非法时返回 false。 */
  setDifficulty(id: DifficultyId): boolean {
    if (!isDifficultyId(id) || id === this.currentDifficulty) return false;
    this.currentDifficulty = id;
    this.previousWord = this.entry.word;
    this.startRound(this.pickEntry());
    return true;
  }

  // ---------- 内部辅助 ----------

  private pickEntry(): WordEntry {
    const candidates = wordsForDifficulty(this.bank, this.currentDifficulty);
    let index = pickIndex(candidates.length, this.rng);
    if (
      candidates.length > 1 &&
      this.previousWord !== null &&
      candidates[index]!.word === this.previousWord
    ) {
      index = (index + 1) % candidates.length;
    }
    return candidates[index]!;
  }

  private startRound(entry: WordEntry): void {
    this.entry = entry;
    this.wordChars = [...entry.word];
    this.hits.clear();
    this.hinted.clear();
    this.misses.clear();
    this.revealed.clear();
    const info = this.difficultyInfo;
    this.currentLives = info.lives;
    this.currentHintsLeft = info.hints;
    this.currentStatus = 'playing';
    this.currentRound += 1;
  }

  private positionsOf(letter: string): number[] {
    const positions: number[] = [];
    this.wordChars.forEach((char, index) => {
      if (char === letter) positions.push(index);
    });
    return positions;
  }

  private allRevealed(): boolean {
    return this.wordChars.every((char) => this.revealed.has(char));
  }
}

// ---------- 战绩统计（持久化到核心 Storage，读取时清洗损坏数据） ----------

export interface HangmanStats {
  /** 累计救援成功的局数。 */
  readonly wins: number;
  /** 累计失败的局数。 */
  readonly losses: number;
  /** 当前连胜。 */
  readonly streak: number;
  /** 历史最高连胜。 */
  readonly bestStreak: number;
}

export const EMPTY_STATS: HangmanStats = Object.freeze({
  wins: 0,
  losses: 0,
  streak: 0,
  bestStreak: 0,
});

function toCount(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return 0;
  return Math.min(999_999, Math.floor(value));
}

/**
 * 把任意持久化 JSON 清洗成合法的战绩：
 * 非对象返回全 0；负数 / 小数 / NaN / 超大值被规整；
 * 同时修正不一致的数据（连胜不超过累计胜场，最高连胜不少于当前连胜）。
 */
export function sanitizeStats(value: unknown): HangmanStats {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return { ...EMPTY_STATS };
  const record = value as Record<string, unknown>;
  const wins = toCount(record.wins);
  const losses = toCount(record.losses);
  const streak = Math.min(toCount(record.streak), wins);
  const bestStreak = Math.max(streak, Math.min(toCount(record.bestStreak), wins));
  return { wins, losses, streak, bestStreak };
}

/** 一局结束后的战绩更新：胜利累加连胜并刷新最高连胜，失败清零连胜但保留最高纪录。 */
export function applyRoundResult(stats: HangmanStats, won: boolean): HangmanStats {
  const safe = sanitizeStats(stats);
  if (won) {
    const streak = safe.streak + 1;
    return {
      wins: safe.wins + 1,
      losses: safe.losses,
      streak,
      bestStreak: Math.max(safe.bestStreak, streak),
    };
  }
  return {
    wins: safe.wins,
    losses: safe.losses + 1,
    streak: 0,
    bestStreak: safe.bestStreak,
  };
}
