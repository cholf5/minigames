/**
 * 拼词挑战（spelling-bee）的纯规则引擎。
 *
 * 这里没有 DOM / 平台依赖：关卡校验、拼词判定、计分与全字母词奖励、
 * 提示与洗牌、倒计时状态机、最佳成绩与持久化数据清洗都可以直接在 Node 中单测。
 * UI 层只负责渲染、播放音效、读写 storage 以及把平台暂停/恢复转发给引擎。
 */

import { LEVELS, type LevelDef } from './levels';

export { LEVELS };
export type { LevelDef };

/** 有效词的最短长度。 */
export const MIN_WORD_LENGTH = 4;
/** 有效词的最长长度（词表校验用）。 */
export const MAX_WORD_LENGTH = 12;
/** 当前拼写区最多能容纳的字母数。 */
export const MAX_ATTEMPT_LENGTH = 12;
/** 蜂巢字母总数：1 个中心 + 6 个外围。 */
export const LETTER_COUNT = 7;
export const OUTER_LETTER_COUNT = 6;
/** 每关可用提示次数。 */
export const HINTS_PER_LEVEL = 3;
/** 限时模式每局时长（秒）。 */
export const TIMED_SECONDS = 180;
export const TIMED_BUDGET_MS = TIMED_SECONDS * 1000;
/** 过关所需分数占本关总分的比例（四舍五入向上取整）。 */
export const GOAL_RATIO = 0.5;
/** 过关目标分的下限（防止极小的自定义关卡目标为 0）。 */
export const MIN_GOAL_SCORE = 8;
/** 持久化分数的上限，防止损坏数据出现夸张数值。 */
export const MAX_STORED_SCORE = 999_999;

export const MODE_IDS = ['free', 'timed'] as const;
export type ModeId = (typeof MODE_IDS)[number];

export const TIER_LABELS = ['入门', '进阶', '挑战'] as const;

export interface HintClue {
  /** 被提示的单词（完整大写，仅用于去重与计分；UI 只展示首字母与长度）。 */
  word: string;
  /** 首字母。 */
  firstLetter: string;
  /** 单词长度。 */
  length: number;
}

export type GameStatus = 'idle' | 'playing' | 'won' | 'complete' | 'timeout';

// ---------- 基础工具 ----------

export function isModeId(value: unknown): value is ModeId {
  return value === 'free' || value === 'timed';
}

export function getLevel(
  levelId: number,
  levels: readonly LevelDef[] = LEVELS,
): LevelDef | undefined {
  return levels.find((level) => level.id === levelId);
}

/** 关卡的全部 7 个字母（中心字母在前，随后是原始顺序的外围字母）。 */
export function levelLetters(level: LevelDef): string[] {
  return [level.center, ...level.outer];
}

export function nextLevelId(levelId: number, levels: readonly LevelDef[] = LEVELS): number | null {
  const index = levels.findIndex((level) => level.id === levelId);
  if (index < 0 || index >= levels.length - 1) return null;
  return levels[index + 1]?.id ?? null;
}

/** 关卡在列表中的难度段位序号（0 入门 / 1 进阶 / 2 挑战）。 */
export function levelTierIndex(levelId: number, levels: readonly LevelDef[] = LEVELS): number {
  const index = levels.findIndex((level) => level.id === levelId);
  if (index < 0) return 0;
  return Math.min(TIER_LABELS.length - 1, Math.floor((index * TIER_LABELS.length) / levels.length));
}

export function levelTierLabel(levelId: number, levels: readonly LevelDef[] = LEVELS): string {
  return TIER_LABELS[levelTierIndex(levelId, levels)] ?? TIER_LABELS[0];
}

/** 是否为全字母词：用齐本关全部 7 个字母（可以重复）。 */
export function isPangram(word: string, level: LevelDef): boolean {
  const upper = word.toUpperCase();
  return levelLetters(level).every((letter) => upper.includes(letter));
}

/** 基础分：4→1、5→2、6→3、7 个及以上→4；不足 4 个字母为 0。 */
export function basePointsForLength(length: number): number {
  if (!Number.isFinite(length) || length < MIN_WORD_LENGTH) return 0;
  if (length === 4) return 1;
  if (length === 5) return 2;
  if (length === 6) return 3;
  return 4;
}

/**
 * 全字母词额外奖励：7 个字母 +3，每多 1 个字母再 +1，上限 +7。
 * 例如 7 字母全字母词得 4+3=7 分，9 字母全字母词得 4+5=9 分。
 */
export function pangramBonusForLength(length: number): number {
  if (!Number.isFinite(length) || length < LETTER_COUNT) return 0;
  return Math.min(7, 3 + Math.max(0, Math.floor(length) - LETTER_COUNT));
}

export function scoreWord(word: string, pangram: boolean): number {
  const base = basePointsForLength(word.length);
  if (base === 0) return 0;
  return base + (pangram ? pangramBonusForLength(word.length) : 0);
}

export function normalizeWord(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return raw.trim().toUpperCase();
}

export function normalizeLetter(raw: unknown): string | null {
  const value = normalizeWord(raw);
  return /^[A-Z]$/.test(value) ? value : null;
}

// ---------- 关卡校验 ----------

/** 校验单个关卡的全部约束，返回问题列表（空数组表示通过）。 */
export function validateLevel(level: LevelDef): string[] {
  const problems: string[] = [];
  if (!Number.isInteger(level.id) || level.id < 1) problems.push('关卡 id 必须是正整数');
  if (typeof level.title !== 'string' || level.title.trim().length === 0) {
    problems.push('关卡标题不能为空');
  }
  if (!/^[A-Z]$/.test(level.center)) problems.push(`中心字母 "${level.center}" 必须是大写 A–Z`);

  const letters = new Set<string>();
  letters.add(level.center);
  if (level.outer.length !== OUTER_LETTER_COUNT) {
    problems.push(`外围字母必须正好 ${OUTER_LETTER_COUNT} 个`);
  }
  for (const letter of level.outer) {
    if (!/^[A-Z]$/.test(letter)) problems.push(`外围字母 "${letter}" 必须是大写 A–Z`);
    if (letter === level.center) problems.push(`外围字母不能与中心字母重复：${letter}`);
    else if (letters.has(letter)) problems.push(`字母重复：${letter}`);
    letters.add(letter);
  }
  const letterSetValid = letters.size === LETTER_COUNT && /^[A-Z]$/.test(level.center);
  if (letters.size !== LETTER_COUNT) {
    problems.push(`字母组必须正好 ${LETTER_COUNT} 个互不相同的字母`);
  }
  if (level.words.length === 0) problems.push('词表不能为空');

  const seen = new Set<string>();
  let pangramCount = 0;
  for (const word of level.words) {
    if (typeof word !== 'string' || !/^[A-Z]+$/.test(word)) {
      problems.push(`单词 "${String(word)}" 必须只含大写 A–Z`);
      continue;
    }
    if (seen.has(word)) problems.push(`单词重复：${word}`);
    seen.add(word);
    if (word.length < MIN_WORD_LENGTH) {
      problems.push(`${word} 少于 ${MIN_WORD_LENGTH} 个字母`);
    }
    if (word.length > MAX_WORD_LENGTH) {
      problems.push(`${word} 超过 ${MAX_WORD_LENGTH} 个字母`);
    }
    if (!word.includes(level.center)) problems.push(`${word} 缺少中心字母 ${level.center}`);
    const outside = [...new Set([...word].filter((letter) => !letters.has(letter)))];
    if (outside.length > 0) {
      problems.push(`${word} 使用了本关之外的字母：${outside.join('')}`);
    }
    if (letterSetValid && levelLetters(level).every((letter) => word.includes(letter))) {
      pangramCount += 1;
    }
  }
  if (pangramCount === 0) problems.push('词表至少需要 1 个使用全部 7 个字母的全字母词');
  return problems;
}

/** 校验整套关卡：每关合法、id 从 1 连续递增、字母组不重复。 */
export function validateLevels(levels: readonly LevelDef[]): string[] {
  const problems: string[] = [];
  const ids = new Set<number>();
  const signatures = new Set<string>();
  levels.forEach((level, index) => {
    for (const problem of validateLevel(level)) {
      problems.push(`第 ${index + 1} 关：${problem}`);
    }
    if (ids.has(level.id)) problems.push(`关卡 id 重复：${level.id}`);
    ids.add(level.id);
    if (level.id !== index + 1) {
      problems.push(`关卡 id 必须从 1 开始连续递增：期望 ${index + 1}，实际 ${level.id}`);
    }
    const signature = levelLetters(level).slice().sort().join('');
    if (signatures.has(signature)) problems.push(`字母组重复：${signature}`);
    signatures.add(signature);
  });
  return problems;
}

// ---------- 关卡统计 ----------

export interface LevelTotals {
  totalWords: number;
  totalPoints: number;
  pangramCount: number;
  /** 过关所需分数。 */
  goalScore: number;
  /** 词表中按字母序的第一个全字母词（用作提示与说明）。 */
  firstPangram: string | null;
}

export function computeLevelTotals(level: LevelDef): LevelTotals {
  let totalPoints = 0;
  let pangramCount = 0;
  let firstPangram: string | null = null;
  for (const word of level.words) {
    const pangram = isPangram(word, level);
    if (pangram) {
      pangramCount += 1;
      if (firstPangram === null || word < firstPangram) firstPangram = word;
    }
    totalPoints += scoreWord(word, pangram);
  }
  const rawGoal = Math.max(MIN_GOAL_SCORE, Math.ceil(totalPoints * GOAL_RATIO));
  const goalScore = totalPoints > 0 ? Math.min(totalPoints, rawGoal) : 0;
  return { totalWords: level.words.length, totalPoints, pangramCount, goalScore, firstPangram };
}

/** 已找到单词列表（自动忽略未知词与重复项）的累计得分。 */
export function scoreFoundWords(level: LevelDef, found: readonly string[]): number {
  const wordSet = new Set(level.words);
  const seen = new Set<string>();
  let total = 0;
  for (const raw of found) {
    const word = normalizeWord(raw);
    if (!wordSet.has(word) || seen.has(word)) continue;
    seen.add(word);
    total += scoreWord(word, isPangram(word, level));
  }
  return total;
}

// ---------- 洗牌 ----------

/**
 * Fisher–Yates 洗牌。若洗牌后的顺序与原顺序完全相同（长度大于 1），
 * 则整体左移一位，保证每次洗牌都有可见变化。
 */
export function shuffleLetters(
  letters: readonly string[],
  rng: () => number = Math.random,
): string[] {
  const result = [...letters];
  for (let index = result.length - 1; index > 0; index -= 1) {
    const roll = rng();
    const normalized = Number.isFinite(roll) ? Math.min(0.999999999, Math.max(0, roll)) : 0;
    const swap = Math.floor(normalized * (index + 1));
    const current = result[index]!;
    result[index] = result[swap]!;
    result[swap] = current;
  }
  if (result.length > 1 && result.every((letter, index) => letter === letters[index])) {
    result.push(result.shift()!);
  }
  return result;
}

// ---------- 引擎结果类型 ----------

export type LetterOutcome =
  | { kind: 'appended'; letter: string; attempt: string }
  | { kind: 'ignored'; reason: 'paused' | 'inactive' | 'invalid' | 'full' };

export type RejectReason =
  'too-short' | 'missing-center' | 'bad-letters' | 'not-in-list' | 'duplicate';

export type SubmitOutcome =
  | { kind: 'ignored'; reason: 'paused' | 'inactive' | 'empty' }
  | { kind: 'rejected'; reason: 'too-short'; word: string; length: number; minLength: number }
  | { kind: 'rejected'; reason: 'missing-center'; word: string; center: string }
  | { kind: 'rejected'; reason: 'bad-letters'; word: string; letters: string[] }
  | { kind: 'rejected'; reason: 'not-in-list'; word: string }
  | { kind: 'rejected'; reason: 'duplicate'; word: string; points: number }
  | {
      kind: 'accepted';
      word: string;
      pangram: boolean;
      base: number;
      pangramBonus: number;
      points: number;
      score: number;
      foundCount: number;
      totalWords: number;
      allFound: boolean;
      goalReached: boolean;
      goalJustReached: boolean;
      status: GameStatus;
    };

export type HintOutcome =
  | { kind: 'revealed'; clue: HintClue; hintsLeft: number }
  | { kind: 'none'; reason: 'paused' | 'inactive' | 'exhausted' | 'no-candidates' };

export interface RunSnapshot {
  levelId: number;
  mode: ModeId;
  status: GameStatus;
  score: number;
  found: string[];
  foundCount: number;
  totalWords: number;
  pangramCount: number;
  passed: boolean;
  completed: boolean;
  hintsUsed: number;
  hintsLeft: number;
  hintClues: HintClue[];
  durationMs: number;
}

export interface SpellingBeeEngineOptions {
  level: LevelDef;
  mode?: ModeId;
  rng?: () => number;
  now?: () => number;
  /** 恢复自由模式进度时传入已找到的单词。 */
  found?: readonly string[];
  hintsUsed?: number;
  hintClues?: readonly HintClue[];
  hintLimit?: number;
  timedSeconds?: number;
  /** 是否已在此前通关过（自由模式继续找词时避免重复弹出过关）。 */
  alreadyPassed?: boolean;
}

function clampInt(value: unknown, min: number, max: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, Math.floor(value)));
}

// ---------- 引擎 ----------

export class SpellingBeeEngine {
  readonly level: LevelDef;
  readonly mode: ModeId;
  readonly hintLimit: number;
  readonly goalScore: number;
  readonly totalWords: number;
  readonly pangramCount: number;
  readonly totalPoints: number;

  private readonly rng: () => number;
  private readonly nowFn: () => number;
  private readonly wordSet: ReadonlySet<string>;
  private readonly letterSet: ReadonlySet<string>;
  private readonly found: string[];
  private readonly foundSet: Set<string>;
  private readonly clues: HintClue[];
  private typed: string[] = [];
  private outerOrder: string[];
  private scoreValue = 0;
  private hintsUsedValue = 0;
  private passedValue = false;
  private statusValue: GameStatus = 'idle';
  private pausedValue = false;
  private lastTickAt: number | null = null;
  private readonly budget: number;
  private remaining: number;

  constructor(options: SpellingBeeEngineOptions) {
    const problems = validateLevel(options.level);
    if (problems.length > 0) {
      throw new Error(`Invalid spelling-bee level: ${problems.join('; ')}`);
    }
    this.level = options.level;
    this.mode = options.mode === 'timed' ? 'timed' : 'free';
    this.rng = options.rng ?? Math.random;
    this.nowFn = options.now ?? Date.now;
    this.wordSet = new Set(options.level.words);
    this.letterSet = new Set(levelLetters(options.level));
    this.outerOrder = [...options.level.outer];
    this.hintLimit = clampInt(options.hintLimit ?? HINTS_PER_LEVEL, 1, 9);
    const seconds = clampInt(options.timedSeconds ?? TIMED_SECONDS, 10, 3600);
    this.budget = seconds * 1000;
    this.remaining = this.budget;

    const totals = computeLevelTotals(options.level);
    this.goalScore = totals.goalScore;
    this.totalWords = totals.totalWords;
    this.pangramCount = totals.pangramCount;
    this.totalPoints = totals.totalPoints;

    this.found = [];
    this.foundSet = new Set();
    if (Array.isArray(options.found)) {
      for (const raw of options.found) {
        const word = normalizeWord(raw);
        if (!this.wordSet.has(word) || this.foundSet.has(word)) continue;
        this.foundSet.add(word);
        this.found.push(word);
      }
    }
    this.scoreValue = scoreFoundWords(options.level, this.found);

    this.clues = [];
    const seenClues = new Set<string>();
    if (Array.isArray(options.hintClues)) {
      for (const item of options.hintClues) {
        if (this.clues.length >= this.hintLimit) break;
        if (!item || typeof item !== 'object') continue;
        const word = normalizeWord((item as HintClue).word);
        if (!this.wordSet.has(word) || this.foundSet.has(word) || seenClues.has(word)) continue;
        seenClues.add(word);
        this.clues.push({ word, firstLetter: word[0]!, length: word.length });
      }
    }
    this.hintsUsedValue = Math.max(
      this.clues.length,
      clampInt(options.hintsUsed ?? 0, 0, this.hintLimit),
    );
    this.passedValue =
      options.alreadyPassed === true ||
      this.scoreValue >= this.goalScore ||
      this.found.length >= this.totalWords;
  }

  // ----- 只读状态 -----

  get center(): string {
    return this.level.center;
  }

  /** 当前外围字母顺序（洗牌后变化）。 */
  get outerOrderLetters(): readonly string[] {
    return [...this.outerOrder];
  }

  get letters(): string[] {
    return levelLetters(this.level);
  }

  get status(): GameStatus {
    return this.statusValue;
  }

  get isPaused(): boolean {
    return this.pausedValue;
  }

  get isTimed(): boolean {
    return this.mode === 'timed';
  }

  get passed(): boolean {
    return this.passedValue;
  }

  get allFound(): boolean {
    return this.found.length >= this.totalWords;
  }

  get score(): number {
    return this.scoreValue;
  }

  get attempt(): string {
    return this.typed.join('');
  }

  get attemptLetters(): readonly string[] {
    return [...this.typed];
  }

  get foundWords(): readonly string[] {
    return [...this.found];
  }

  get foundCount(): number {
    return this.found.length;
  }

  get pangramsFound(): number {
    let count = 0;
    for (const word of this.found) {
      if (isPangram(word, this.level)) count += 1;
    }
    return count;
  }

  get hintsUsed(): number {
    return this.hintsUsedValue;
  }

  get hintsLeft(): number {
    return Math.max(0, this.hintLimit - this.hintsUsedValue);
  }

  get hintClues(): readonly HintClue[] {
    return this.clues.map((clue) => ({ ...clue }));
  }

  /** 本局限时总时长（毫秒）。 */
  get budgetMs(): number {
    return this.budget;
  }

  get remainingMs(): number {
    return this.remaining;
  }

  get elapsedMs(): number {
    return Math.max(0, this.budget - this.remaining);
  }

  get goalRatio(): number {
    if (this.goalScore <= 0) return this.totalWords > 0 ? this.found.length / this.totalWords : 0;
    return Math.min(1, this.scoreValue / this.goalScore);
  }

  get canHint(): boolean {
    if (this.statusValue !== 'playing' || this.pausedValue || this.hintsLeft <= 0) return false;
    const hinted = new Set(this.clues.map((clue) => clue.word));
    return this.level.words.some((word) => !this.foundSet.has(word) && !hinted.has(word));
  }

  /** 当前状态快照，便于 UI 同步进度与结算。 */
  snapshot(): RunSnapshot {
    return {
      levelId: this.level.id,
      mode: this.mode,
      status: this.statusValue,
      score: this.scoreValue,
      found: [...this.found],
      foundCount: this.found.length,
      totalWords: this.totalWords,
      pangramCount: this.pangramsFound,
      passed: this.passedValue,
      completed: this.found.length >= this.totalWords,
      hintsUsed: this.hintsUsedValue,
      hintsLeft: this.hintsLeft,
      hintClues: this.clues.map((clue) => ({ ...clue })),
      durationMs: this.mode === 'timed' ? this.elapsedMs : 0,
    };
  }

  // ----- 生命周期与计时 -----

  /** 真正开始本关。只在 `idle` 状态生效；若恢复的进度已找齐全部单词则直接完成。 */
  begin(now: number = this.nowFn()): boolean {
    if (this.statusValue !== 'idle') return false;
    if (this.found.length >= this.totalWords) {
      this.statusValue = 'complete';
      this.lastTickAt = null;
      return true;
    }
    this.statusValue = 'playing';
    this.lastTickAt = this.mode === 'timed' ? now : null;
    return true;
  }

  /** 推进限时模式时钟；倒计时归零时进入 `timeout`。返回剩余毫秒。 */
  update(now: number = this.nowFn()): number {
    if (
      this.statusValue !== 'playing' ||
      this.pausedValue ||
      this.mode !== 'timed' ||
      this.lastTickAt === null
    ) {
      return this.remaining;
    }
    const delta = now - this.lastTickAt;
    this.lastTickAt = now;
    if (delta > 0) this.remaining = Math.max(0, this.remaining - delta);
    if (this.remaining === 0) {
      this.statusValue = 'timeout';
      this.pausedValue = false;
      this.lastTickAt = null;
    }
    return this.remaining;
  }

  /** 暂停：冻结倒计时与输入。暂停瞬间若倒计时刚好归零，则直接进入超时。 */
  pause(now: number = this.nowFn()): void {
    if (this.statusValue !== 'playing' || this.pausedValue) return;
    if (this.mode === 'timed') {
      this.update(now);
      if (this.statusValue !== 'playing') return;
    }
    this.pausedValue = true;
    this.lastTickAt = null;
  }

  /** 恢复：限时模式从当前时刻继续计时，暂停期间不消耗时间。 */
  resume(now: number = this.nowFn()): void {
    if (this.statusValue !== 'playing' || !this.pausedValue) return;
    this.pausedValue = false;
    if (this.mode === 'timed') this.lastTickAt = now;
  }

  /** 自由模式过关后继续找剩余单词；限时模式或其它状态返回 false。 */
  continueAfterWin(): boolean {
    if (this.statusValue !== 'won' || this.mode !== 'free') return false;
    this.statusValue = 'playing';
    return true;
  }

  // ----- 拼写输入 -----

  typeLetter(raw: unknown, now: number = this.nowFn()): LetterOutcome {
    this.update(now);
    const blocked = this.blockedReason();
    if (blocked) return { kind: 'ignored', reason: blocked };
    const letter = normalizeLetter(raw);
    if (!letter) return { kind: 'ignored', reason: 'invalid' };
    if (this.typed.length >= MAX_ATTEMPT_LENGTH) return { kind: 'ignored', reason: 'full' };
    this.typed.push(letter);
    return { kind: 'appended', letter, attempt: this.attempt };
  }

  backspace(now: number = this.nowFn()): string | null {
    this.update(now);
    if (this.blockedReason()) return null;
    return this.typed.pop() ?? null;
  }

  /** 删除从 `index` 开始（含）到末尾的所有字母，返回删除个数。 */
  removeFrom(index: number, now: number = this.nowFn()): number {
    this.update(now);
    if (this.blockedReason()) return 0;
    if (!Number.isInteger(index) || index < 0 || index >= this.typed.length) return 0;
    const removed = this.typed.length - index;
    this.typed.length = index;
    return removed;
  }

  clearAttempt(now: number = this.nowFn()): number {
    this.update(now);
    if (this.blockedReason()) return 0;
    const removed = this.typed.length;
    this.typed = [];
    return removed;
  }

  /**
   * 提交当前拼写区。无论判定结果如何（空输入除外），提交后拼写区都会清空。
   * 拒绝原因按优先级依次为：太短 → 缺中心字母 → 含蜂巢外字母 → 不在词表 → 已找到。
   */
  submit(now: number = this.nowFn()): SubmitOutcome {
    this.update(now);
    const blocked = this.blockedReason();
    if (blocked) return { kind: 'ignored', reason: blocked };
    const word = this.attempt;
    if (word.length === 0) return { kind: 'ignored', reason: 'empty' };
    this.typed = [];

    if (word.length < MIN_WORD_LENGTH) {
      return {
        kind: 'rejected',
        reason: 'too-short',
        word,
        length: word.length,
        minLength: MIN_WORD_LENGTH,
      };
    }
    if (!word.includes(this.level.center)) {
      return { kind: 'rejected', reason: 'missing-center', word, center: this.level.center };
    }
    const outside = [...new Set([...word].filter((letter) => !this.letterSet.has(letter)))];
    if (outside.length > 0) {
      return { kind: 'rejected', reason: 'bad-letters', word, letters: outside };
    }
    if (!this.wordSet.has(word)) {
      return { kind: 'rejected', reason: 'not-in-list', word };
    }

    const pangram = isPangram(word, this.level);
    const points = scoreWord(word, pangram);
    if (this.foundSet.has(word)) {
      return { kind: 'rejected', reason: 'duplicate', word, points };
    }

    const base = basePointsForLength(word.length);
    const pangramBonus = pangram ? pangramBonusForLength(word.length) : 0;
    this.found.push(word);
    this.foundSet.add(word);
    this.scoreValue += points;
    this.removeClue(word);

    const allFound = this.found.length >= this.totalWords;
    const goalReached = this.scoreValue >= this.goalScore;
    const goalJustReached = goalReached && !this.passedValue;
    if (goalReached) this.passedValue = true;

    if (allFound) {
      this.passedValue = true;
      this.statusValue = 'complete';
      this.pausedValue = false;
      this.lastTickAt = null;
    } else if (goalJustReached) {
      this.statusValue = 'won';
      this.pausedValue = false;
      this.lastTickAt = null;
    }

    return {
      kind: 'accepted',
      word,
      pangram,
      base,
      pangramBonus,
      points,
      score: this.scoreValue,
      foundCount: this.found.length,
      totalWords: this.totalWords,
      allFound,
      goalReached,
      goalJustReached,
      status: this.statusValue,
    };
  }

  /**
   * 使用一次提示：从未找到且未被提示过的单词里随机挑一个，揭示首字母与长度。
   * 不扣分，但每关提示次数有限；提示过的单词被找到后，对应线索自动消失。
   */
  useHint(now: number = this.nowFn()): HintOutcome {
    this.update(now);
    const blocked = this.blockedReason();
    if (blocked) return { kind: 'none', reason: blocked };
    if (this.hintsLeft <= 0) return { kind: 'none', reason: 'exhausted' };

    const hinted = new Set(this.clues.map((clue) => clue.word));
    const candidates = this.level.words
      .filter((word) => !this.foundSet.has(word) && !hinted.has(word))
      .slice()
      .sort((left, right) =>
        left.length !== right.length ? left.length - right.length : left < right ? -1 : 1,
      );
    if (candidates.length === 0) return { kind: 'none', reason: 'no-candidates' };

    const roll = this.rng();
    const safeRoll = Number.isFinite(roll) ? Math.min(0.999999999, Math.max(0, roll)) : 0;
    const word = candidates[Math.floor(safeRoll * candidates.length)]!;
    const clue: HintClue = { word, firstLetter: word[0]!, length: word.length };
    this.clues.push(clue);
    this.hintsUsedValue += 1;
    return { kind: 'revealed', clue: { ...clue }, hintsLeft: this.hintsLeft };
  }

  /** 洗牌外围 6 个字母，返回新的外围顺序。 */
  shuffle(rng: () => number = this.rng): string[] {
    this.outerOrder = shuffleLetters(this.outerOrder, rng);
    return [...this.outerOrder];
  }

  private blockedReason(): 'paused' | 'inactive' | null {
    if (this.pausedValue) return 'paused';
    if (this.statusValue !== 'playing') return 'inactive';
    return null;
  }

  private removeClue(word: string): void {
    const index = this.clues.findIndex((clue) => clue.word === word);
    if (index >= 0) this.clues.splice(index, 1);
  }
}

// ---------- 持久化数据模型与清洗 ----------

export interface LevelRecord {
  /** 自由模式当前进行中的已找到单词（按发现顺序）。 */
  found: string[];
  /** 自由模式当前进行中已使用的提示次数。 */
  hintsUsed: number;
  /** 自由模式当前进行中的提示线索。 */
  hintClues: HintClue[];
  /** 是否曾过关（解锁下一关）。 */
  passed: boolean;
  /** 是否曾找齐全部单词。 */
  completed: boolean;
  /** 自由模式历史最高分。 */
  bestFree: number;
  /** 限时模式历史最高分。 */
  bestTimed: number;
}

export function emptyLevelRecord(): LevelRecord {
  return {
    found: [],
    hintsUsed: 0,
    hintClues: [],
    passed: false,
    completed: false,
    bestFree: 0,
    bestTimed: 0,
  };
}

export interface SpellingBeeProgress {
  version: 1;
  /** 上次游玩的关卡；自由模式刷新后据此恢复，null 表示尚未开始。 */
  lastLevelId: number | null;
  /** 以关卡 id 字符串为键的进度记录。 */
  levels: Record<string, LevelRecord>;
}

export function createEmptyProgress(): SpellingBeeProgress {
  return { version: 1, lastLevelId: null, levels: {} };
}

function toStoredCount(value: unknown, max: number = MAX_STORED_SCORE): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return 0;
  return Math.min(max, Math.floor(value));
}

function sanitizeClues(level: LevelDef, value: unknown, foundSet: ReadonlySet<string>): HintClue[] {
  if (!Array.isArray(value)) return [];
  const wordSet = new Set(level.words);
  const seen = new Set<string>();
  const clues: HintClue[] = [];
  for (const item of value) {
    if (clues.length >= HINTS_PER_LEVEL) break;
    if (!item || typeof item !== 'object') continue;
    const rawWord = (item as Record<string, unknown>).word;
    const word = typeof rawWord === 'string' ? rawWord.toUpperCase() : '';
    if (!wordSet.has(word) || foundSet.has(word) || seen.has(word)) continue;
    seen.add(word);
    clues.push({ word, firstLetter: word[0]!, length: word.length });
  }
  return clues;
}

/**
 * 把任意持久化 JSON 清洗成合法的单关记录：
 * 未知/重复/大小写不符的单词被丢弃，提示次数与线索互相补齐并限制上限，
 * 已找齐视为完成、分数达标视为过关，bestFree 至少不低于当前进度得分。
 */
export function sanitizeLevelRecord(level: LevelDef, value: unknown): LevelRecord {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return emptyLevelRecord();
  const raw = value as Record<string, unknown>;
  const wordSet = new Set(level.words);
  const found: string[] = [];
  const foundSet = new Set<string>();
  if (Array.isArray(raw.found)) {
    for (const item of raw.found) {
      if (typeof item !== 'string') continue;
      const word = item.toUpperCase();
      if (!wordSet.has(word) || foundSet.has(word)) continue;
      foundSet.add(word);
      found.push(word);
    }
  }
  const totals = computeLevelTotals(level);
  const currentScore = scoreFoundWords(level, found);
  const clues = sanitizeClues(level, raw.hintClues, foundSet);
  const rawHintsUsed = toStoredCount(raw.hintsUsed, HINTS_PER_LEVEL);
  const hintsUsed = Math.min(HINTS_PER_LEVEL, Math.max(rawHintsUsed, clues.length));
  const completed = raw.completed === true || found.length >= totals.totalWords;
  const passed = raw.passed === true || completed || currentScore >= totals.goalScore;
  return {
    found,
    hintsUsed,
    hintClues: clues,
    passed,
    completed,
    bestFree: Math.max(toStoredCount(raw.bestFree), currentScore),
    bestTimed: toStoredCount(raw.bestTimed),
  };
}

/** 关卡是否已解锁：第 1 关始终解锁，其余关卡需要上一关曾过关。 */
export function isLevelUnlocked(
  progress: SpellingBeeProgress,
  levelId: number,
  levels: readonly LevelDef[] = LEVELS,
): boolean {
  const index = levels.findIndex((level) => level.id === levelId);
  if (index < 0) return false;
  if (index === 0) return true;
  const previousId = levels[index - 1]!.id;
  return progress.levels[String(previousId)]?.passed === true;
}

/** 把任意持久化 JSON 清洗成合法的整体进度。未知关卡与未解锁的上次关卡会被丢弃。 */
export function sanitizeProgress(
  value: unknown,
  levels: readonly LevelDef[] = LEVELS,
): SpellingBeeProgress {
  const progress = createEmptyProgress();
  if (!value || typeof value !== 'object' || Array.isArray(value)) return progress;
  const raw = value as Record<string, unknown>;
  const rawLevels = raw.levels;
  if (rawLevels && typeof rawLevels === 'object' && !Array.isArray(rawLevels)) {
    const map = rawLevels as Record<string, unknown>;
    for (const level of levels) {
      const entry = map[String(level.id)];
      if (entry === undefined) continue;
      progress.levels[String(level.id)] = sanitizeLevelRecord(level, entry);
    }
  }
  const rawLast = raw.lastLevelId;
  if (
    typeof rawLast === 'number' &&
    Number.isInteger(rawLast) &&
    isLevelUnlocked(progress, rawLast, levels)
  ) {
    progress.lastLevelId = rawLast;
  }
  return progress;
}

export function getLevelRecord(progress: SpellingBeeProgress, levelId: number): LevelRecord {
  return progress.levels[String(levelId)] ?? emptyLevelRecord();
}

export function withLevelRecord(
  progress: SpellingBeeProgress,
  levelId: number,
  record: LevelRecord,
): SpellingBeeProgress {
  return { ...progress, levels: { ...progress.levels, [String(levelId)]: record } };
}

export function withLastLevelId(
  progress: SpellingBeeProgress,
  levelId: number | null,
): SpellingBeeProgress {
  return { ...progress, lastLevelId: levelId };
}

export function countPassedLevels(
  progress: SpellingBeeProgress,
  levels: readonly LevelDef[] = LEVELS,
): number {
  return levels.reduce(
    (count, level) => count + (progress.levels[String(level.id)]?.passed === true ? 1 : 0),
    0,
  );
}

export function countCompletedLevels(
  progress: SpellingBeeProgress,
  levels: readonly LevelDef[] = LEVELS,
): number {
  return levels.reduce(
    (count, level) => count + (progress.levels[String(level.id)]?.completed === true ? 1 : 0),
    0,
  );
}

/** 清空某一关当前进行中的自由模式进度，保留历史最佳与过关/完成标记。 */
export function clearRunRecord(record: LevelRecord): LevelRecord {
  return {
    found: [],
    hintsUsed: 0,
    hintClues: [],
    passed: record.passed,
    completed: record.completed,
    bestFree: record.bestFree,
    bestTimed: record.bestTimed,
  };
}

export interface FreeRunSnapshot {
  found: readonly string[];
  hintsUsed: number;
  hintClues: readonly HintClue[];
  passed: boolean;
  completed: boolean;
}

/**
 * 把自由模式引擎当前状态合并进关卡记录：
 * 覆盖进行中的找词/提示，保留历史过关记录，并把 bestFree 抬到当前得分。
 */
export function syncFreeProgress(
  record: LevelRecord,
  level: LevelDef,
  snapshot: FreeRunSnapshot,
): LevelRecord {
  return sanitizeLevelRecord(level, {
    found: snapshot.found,
    hintsUsed: snapshot.hintsUsed,
    hintClues: snapshot.hintClues,
    passed: record.passed || snapshot.passed,
    completed: record.completed || snapshot.completed,
    bestFree: record.bestFree,
    bestTimed: record.bestTimed,
  });
}

export interface TimedRunSummary {
  score: number;
  passed: boolean;
  completed: boolean;
}

export interface TimedSettlement {
  record: LevelRecord;
  newRecord: boolean;
}

/**
 * 结算一局限时模式：更新 bestTimed、过关/完成标记，并保留自由模式进行中的进度。
 * 只有严格超过此前最佳且得分大于 0 时才算新纪录。
 */
export function settleTimedRun(record: LevelRecord, summary: TimedRunSummary): TimedSettlement {
  const score = toStoredCount(summary.score);
  const newRecord = score > record.bestTimed && score > 0;
  const completed = record.completed || summary.completed === true;
  const passed = record.passed || summary.passed === true || completed;
  return {
    record: {
      found: [...record.found],
      hintsUsed: record.hintsUsed,
      hintClues: record.hintClues.map((clue) => ({ ...clue })),
      passed,
      completed,
      bestFree: record.bestFree,
      bestTimed: Math.max(record.bestTimed, score),
    },
    newRecord,
  };
}

export function isNewBest(score: number, previousBest: number): boolean {
  return score > previousBest && score > 0;
}

// ---------- 设置 ----------

export interface SpellingBeeSettings {
  mode: ModeId;
}

export const DEFAULT_SETTINGS: Readonly<SpellingBeeSettings> = Object.freeze({ mode: 'free' });

export function sanitizeSettings(value: unknown): SpellingBeeSettings {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return { mode: DEFAULT_SETTINGS.mode };
  }
  const mode = (value as Record<string, unknown>).mode;
  return { mode: isModeId(mode) ? mode : DEFAULT_SETTINGS.mode };
}
