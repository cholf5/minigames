/**
 * 成语接龙的纯规则引擎。
 *
 * 引擎里没有 DOM、计时器或平台依赖：词库、选项生成、接龙判定、计分、提示、
 * 倒计时与最佳成绩清洗全部可以注入随机源和假时钟，在 Node 中直接测试。
 * UI 层只负责渲染、播放音效，并把平台暂停/恢复转发给引擎。
 */
import {
  IDIOMS,
  START_IDIOMS,
  IDIOM_BY_TEXT,
  idiomsStartingWith,
  isChainable,
  type IdiomEntry,
} from './idioms';

export const OPTION_COUNT = 4;
export const START_TIME_MS = 60_000;
export const MAX_TIME_MS = 75_000;
export const CORRECT_BONUS_MS = 2_500;
export const WRONG_PENALTY_MS = 4_000;
export const TARGET_LENGTH = 12;
export const HINT_LIMIT = 3;
export const BASE_POINTS = 10;
export const COMBO_POINTS = 5;
export const COMBO_CAP = 10;

export type ChainStatus = 'idle' | 'playing' | 'won' | 'lost';

export interface ChainOption {
  entry: IdiomEntry;
  /** 提示已经排除掉的错误选项。 */
  eliminated: boolean;
}

export interface IdiomChainOptions {
  /** 随机源，返回 [0, 1)；默认 Math.random。 */
  rng?: () => number;
  /** 时钟，返回毫秒时间戳；默认 Date.now。 */
  now?: () => number;
  /** 指定开局成语（测试用），必须是词库中存在的词条。 */
  startText?: string;
  /** 覆盖目标长度（测试用）。 */
  targetLength?: number;
  /** 覆盖每局提示次数（测试用）。 */
  hintLimit?: number;
}

export type ChooseOutcome =
  | { kind: 'ignored'; reason: 'invalid' | 'paused' | 'inactive' | 'eliminated' }
  | {
      kind: 'correct';
      index: number;
      entry: IdiomEntry;
      points: number;
      score: number;
      combo: number;
      length: number;
      timeBonusMs: number;
      finished: boolean;
      /** 是否因为接不下去了而提前结束。 */
      deadEnd: boolean;
    }
  | {
      kind: 'wrong';
      index: number;
      entry: IdiomEntry;
      remainingMs: number;
      penaltyMs: number;
      score: number;
      combo: number;
      timeUp: boolean;
    };

export type HintOutcome =
  | { kind: 'eliminated'; index: number; hintsLeft: number }
  | { kind: 'none'; reason: 'paused' | 'finished' | 'exhausted' | 'nothing' };

/** 把 rng 结果规整到 [0, 1)，异常值退回 0。 */
function clampRandom(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(0.999999, Math.max(0, value));
}

function shuffleInPlace<T>(items: T[], rng: () => number): void {
  for (let index = items.length - 1; index > 0; index -= 1) {
    const swap = Math.min(index, Math.floor(clampRandom(rng()) * (index + 1)));
    const current = items[index]!;
    items[index] = items[swap]!;
    items[swap] = current;
  }
}

/** 某个成语后面还能接上多少个「没用过」的词条。 */
function followUpCount(entry: IdiomEntry, used: ReadonlySet<string>): number {
  let count = 0;
  for (const next of idiomsStartingWith(entry.text[3]!)) {
    if (next.text !== entry.text && !used.has(next.text)) count += 1;
  }
  return count;
}

/** 一局接龙的状态机。 */
export class IdiomChainEngine {
  readonly targetLength: number;
  readonly hintLimit: number;

  status: ChainStatus = 'idle';
  paused = false;
  score = 0;
  combo = 0;
  bestCombo = 0;
  correctCount = 0;
  mistakes = 0;
  hintsLeft: number;
  chain: IdiomEntry[] = [];
  options: ChainOption[] = [];

  private readonly rng: () => number;
  private readonly now: () => number;
  private readonly startText: string | undefined;
  private remaining = START_TIME_MS;
  private lastTickAt: number | null = null;
  private legalIndex = -1;

  constructor(options: IdiomChainOptions = {}) {
    this.rng = options.rng ?? Math.random;
    this.now = options.now ?? Date.now;
    this.startText = options.startText;
    this.targetLength = Math.max(2, Math.floor(options.targetLength ?? TARGET_LENGTH));
    this.hintLimit = Math.max(0, Math.floor(options.hintLimit ?? HINT_LIMIT));
    this.hintsLeft = this.hintLimit;
  }

  get remainingMs(): number {
    return this.remaining;
  }

  get budgetMs(): number {
    return START_TIME_MS;
  }

  get maxMs(): number {
    return MAX_TIME_MS;
  }

  get elapsedMs(): number {
    return Math.max(0, START_TIME_MS - this.remaining);
  }

  get length(): number {
    return this.chain.length;
  }

  get tail(): IdiomEntry | null {
    return this.chain.length > 0 ? this.chain[this.chain.length - 1]! : null;
  }

  /** 当前需要接上的汉字；未开局为空串。 */
  get targetChar(): string {
    return this.tail ? this.tail.text[3]! : '';
  }

  /** 当前目标字的读音，用于界面展示。 */
  get targetPinyin(): string {
    return this.tail ? this.tail.lastPinyin : '';
  }

  get canHint(): boolean {
    if (this.status !== 'playing' || this.paused || this.hintsLeft <= 0) return false;
    return this.options.some((option, index) => index !== this.legalIndex && !option.eliminated);
  }

  /** 测试与提示逻辑使用：该下标是否为唯一合法选项。 */
  isLegalOption(index: number): boolean {
    return index === this.legalIndex;
  }

  /** 开始一局：抽取开局成语、重置分数与倒计时，并生成第一批选项。 */
  begin(now: number = this.now()): boolean {
    if (this.status !== 'idle') return false;
    this.chain = [this.pickStartIdiom()];
    this.status = 'playing';
    this.paused = false;
    this.score = 0;
    this.combo = 0;
    this.bestCombo = 0;
    this.correctCount = 0;
    this.mistakes = 0;
    this.hintsLeft = this.hintLimit;
    this.remaining = START_TIME_MS;
    this.lastTickAt = now;
    this.legalIndex = -1;
    this.buildOptions();
    if (this.legalIndex < 0) {
      // 极少数开局词条没有任何可接词条（仅当测试指定 startText 时可能出现）。
      this.status = 'won';
      this.lastTickAt = null;
    }
    return true;
  }

  /** 推进倒计时；归零时进入 `lost`。 */
  update(now: number = this.now()): number {
    if (this.status !== 'playing' || this.paused || this.lastTickAt === null) {
      return this.remaining;
    }
    const delta = now - this.lastTickAt;
    this.lastTickAt = now;
    if (delta > 0) this.remaining = Math.max(0, this.remaining - delta);
    if (this.remaining === 0) {
      this.status = 'lost';
      this.paused = false;
      this.lastTickAt = null;
    }
    return this.remaining;
  }

  pause(now: number = this.now()): void {
    if (this.status !== 'playing' || this.paused) return;
    this.update(now);
    if (this.status !== 'playing') return;
    this.paused = true;
    this.lastTickAt = null;
  }

  resume(now: number = this.now()): void {
    if (this.status !== 'playing' || !this.paused) return;
    this.paused = false;
    this.lastTickAt = now;
  }

  /** 选择一个候选成语。 */
  choose(index: number, now: number = this.now()): ChooseOutcome {
    this.update(now);
    if (this.paused) return { kind: 'ignored', reason: 'paused' };
    if (this.status !== 'playing') return { kind: 'ignored', reason: 'inactive' };
    if (!Number.isInteger(index) || index < 0 || index >= this.options.length) {
      return { kind: 'ignored', reason: 'invalid' };
    }
    const option = this.options[index]!;
    if (option.eliminated) return { kind: 'ignored', reason: 'eliminated' };

    if (index === this.legalIndex) {
      const points = BASE_POINTS + COMBO_POINTS * Math.min(this.combo, COMBO_CAP);
      this.score += points;
      this.combo += 1;
      this.bestCombo = Math.max(this.bestCombo, this.combo);
      this.correctCount += 1;
      this.chain.push(option.entry);

      const before = this.remaining;
      this.remaining = Math.min(MAX_TIME_MS, this.remaining + CORRECT_BONUS_MS);
      const timeBonusMs = this.remaining - before;

      let finished = false;
      let deadEnd = false;
      if (this.length >= this.targetLength) {
        finished = true;
      } else {
        this.buildOptions();
        if (this.legalIndex < 0) {
          finished = true;
          deadEnd = true;
        }
      }
      if (finished) {
        this.status = 'won';
        this.paused = false;
        this.lastTickAt = null;
      }

      return {
        kind: 'correct',
        index,
        entry: option.entry,
        points,
        score: this.score,
        combo: this.combo,
        length: this.length,
        timeBonusMs,
        finished,
        deadEnd,
      };
    }

    this.mistakes += 1;
    this.combo = 0;
    const penalty = Math.min(this.remaining, WRONG_PENALTY_MS);
    this.remaining -= penalty;
    this.options[index] = { ...option, eliminated: true };
    let timeUp = false;
    if (this.remaining === 0) {
      this.status = 'lost';
      this.paused = false;
      this.lastTickAt = null;
      timeUp = true;
    }
    return {
      kind: 'wrong',
      index,
      entry: option.entry,
      remainingMs: this.remaining,
      penaltyMs: penalty,
      score: this.score,
      combo: 0,
      timeUp,
    };
  }

  /** 使用一次提示：排除一个还没被排除的错误选项。 */
  useHint(now: number = this.now()): HintOutcome {
    this.update(now);
    if (this.paused) return { kind: 'none', reason: 'paused' };
    if (this.status !== 'playing') return { kind: 'none', reason: 'finished' };
    if (this.hintsLeft <= 0) return { kind: 'none', reason: 'exhausted' };
    const candidates: number[] = [];
    for (let index = 0; index < this.options.length; index += 1) {
      if (index !== this.legalIndex && !this.options[index]!.eliminated) candidates.push(index);
    }
    if (candidates.length === 0) return { kind: 'none', reason: 'nothing' };
    const pick =
      candidates[
        Math.min(candidates.length - 1, Math.floor(clampRandom(this.rng()) * candidates.length))
      ]!;
    this.options[pick] = { ...this.options[pick]!, eliminated: true };
    this.hintsLeft -= 1;
    return { kind: 'eliminated', index: pick, hintsLeft: this.hintsLeft };
  }

  private pickStartIdiom(): IdiomEntry {
    if (this.startText) {
      const chosen = IDIOM_BY_TEXT.get(this.startText);
      if (!chosen) throw new Error(`Unknown start idiom: ${this.startText}`);
      return chosen;
    }
    const index = Math.min(
      START_IDIOMS.length - 1,
      Math.floor(clampRandom(this.rng()) * START_IDIOMS.length),
    );
    return START_IDIOMS[index]!;
  }

  private buildOptions(): void {
    const tail = this.tail;
    if (!tail) {
      this.options = [];
      this.legalIndex = -1;
      return;
    }
    const used = new Set(this.chain.map((entry) => entry.text));
    const target = tail.text[3]!;
    const legalPool = idiomsStartingWith(target).filter((entry) => !used.has(entry.text));

    if (legalPool.length === 0) {
      this.options = [];
      this.legalIndex = -1;
      return;
    }

    // 优先选择「后面还能接下去」的词条，其中又优先接得最多的，避免过早断链。
    const scored = legalPool.map((entry) => ({
      entry,
      score: followUpCount(entry, used),
    }));
    const bestScore = Math.max(...scored.map((item) => item.score));
    const preferred = scored.filter((item) => item.score === bestScore && item.score > 0);
    const pool = preferred.length > 0 ? preferred : scored;
    const legal =
      pool[Math.min(pool.length - 1, Math.floor(clampRandom(this.rng()) * pool.length))]!.entry;

    const distractorPool = IDIOMS.filter(
      (entry) => entry.text !== legal.text && entry.text[0] !== target && !used.has(entry.text),
    );
    // 同音不同字的干扰项最难分辨，也最有趣；不足时再从其余词条里补。
    const homophones = distractorPool.filter((entry) => entry.firstPinyin === tail.lastPinyin);
    const others = distractorPool.filter((entry) => entry.firstPinyin !== tail.lastPinyin);
    shuffleInPlace(homophones, this.rng);
    shuffleInPlace(others, this.rng);
    const distractors = [...homophones, ...others].slice(0, OPTION_COUNT - 1);

    const options: ChainOption[] = [
      { entry: legal, eliminated: false },
      ...distractors.map((entry) => ({ entry, eliminated: false })),
    ];
    shuffleInPlace(options, this.rng);
    this.options = options;
    this.legalIndex = options.findIndex((option) => option.entry.text === legal.text);
  }
}

// ---------- 最佳成绩 ----------

export interface IdiomChainBest {
  /** 历史最长接龙（含开局成语）。 */
  bestLength: number;
  /** 历史最高分。 */
  bestScore: number;
  /** 历史最高连击。 */
  bestCombo: number;
  /** 累计游玩局数。 */
  runs: number;
}

export const EMPTY_BEST: IdiomChainBest = Object.freeze({
  bestLength: 0,
  bestScore: 0,
  bestCombo: 0,
  runs: 0,
});

function toCount(value: unknown, max = 9_999_999): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return 0;
  return Math.min(max, Math.floor(value));
}

/** 把任意持久化 JSON 清洗成合法的最佳成绩。 */
export function sanitizeBest(value: unknown): IdiomChainBest {
  if (!value || typeof value !== 'object') return { ...EMPTY_BEST };
  const record = value as Record<string, unknown>;
  return {
    bestLength: toCount(record.bestLength),
    bestScore: toCount(record.bestScore),
    bestCombo: toCount(record.bestCombo),
    runs: toCount(record.runs),
  };
}

export interface RunSummary {
  length: number;
  score: number;
  bestCombo: number;
  /** 是否达成目标或因为接不下去而结束（而不是超时）。 */
  cleared: boolean;
}

export interface RunOutcome {
  best: IdiomChainBest;
  lengthRecord: boolean;
  scoreRecord: boolean;
}

/** 一局结束后合并最佳成绩，并报告是否刷新纪录。 */
export function applyRunResult(best: IdiomChainBest, summary: RunSummary): RunOutcome {
  const length = toCount(summary.length);
  const score = toCount(summary.score);
  const combo = toCount(summary.bestCombo);
  return {
    best: {
      bestLength: Math.max(best.bestLength, length),
      bestScore: Math.max(best.bestScore, score),
      bestCombo: Math.max(best.bestCombo, combo),
      runs: best.runs + 1,
    },
    lengthRecord: length > best.bestLength,
    scoreRecord: score > best.bestScore,
  };
}

/** 供测试与界面共用的接龙判定。 */
export { isChainable };
