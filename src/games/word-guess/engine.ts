/**
 * 猜词挑战（word-guess）的纯规则引擎。
 *
 * 这里没有任何 DOM / 平台依赖：词库、难度、字母猜测状态、提示、胜负判定与统计清洗
 * 全都可以在 Node 里直接单元测试。UI 层只负责把结果渲染出来并播放音效。
 */

export const WORD_CATEGORY_IDS = ['animal', 'fruit', 'tech', 'daily'] as const;
export type WordCategory = (typeof WORD_CATEGORY_IDS)[number];

export interface WordEntry {
  /** 全大写英文单词，只含 A–Z。 */
  word: string;
  /** 中文释义，作为谜面展示。 */
  meaning: string;
  category: WordCategory;
}

export const WORD_CATEGORY_LABELS: Readonly<Record<WordCategory, string>> = {
  animal: '动物',
  fruit: '水果',
  tech: '科技',
  daily: '日常',
};

/**
 * 原创词库：每个单词都带中文释义与类别，长度 4–12。
 * 词条全部为常见、友善的日常词汇，避免专有名称与敏感内容。
 */
export const WORDS: readonly WordEntry[] = [
  // ---------- 动物 ----------
  { word: 'BEAR', meaning: '熊', category: 'animal' },
  { word: 'FROG', meaning: '青蛙', category: 'animal' },
  { word: 'LION', meaning: '狮子', category: 'animal' },
  { word: 'WOLF', meaning: '狼', category: 'animal' },
  { word: 'CRAB', meaning: '螃蟹', category: 'animal' },
  { word: 'DEER', meaning: '鹿', category: 'animal' },
  { word: 'GOAT', meaning: '山羊', category: 'animal' },
  { word: 'MOTH', meaning: '飞蛾', category: 'animal' },
  { word: 'SWAN', meaning: '天鹅', category: 'animal' },
  { word: 'MOLE', meaning: '鼹鼠', category: 'animal' },
  { word: 'PANDA', meaning: '熊猫', category: 'animal' },
  { word: 'TIGER', meaning: '老虎', category: 'animal' },
  { word: 'ZEBRA', meaning: '斑马', category: 'animal' },
  { word: 'OTTER', meaning: '水獭', category: 'animal' },
  { word: 'SNAIL', meaning: '蜗牛', category: 'animal' },
  { word: 'KOALA', meaning: '考拉', category: 'animal' },
  { word: 'CRANE', meaning: '仙鹤', category: 'animal' },
  { word: 'MOUSE', meaning: '老鼠', category: 'animal' },
  { word: 'RABBIT', meaning: '兔子', category: 'animal' },
  { word: 'MONKEY', meaning: '猴子', category: 'animal' },
  { word: 'TURTLE', meaning: '乌龟', category: 'animal' },
  { word: 'DONKEY', meaning: '驴', category: 'animal' },
  { word: 'BEAVER', meaning: '河狸', category: 'animal' },
  { word: 'PARROT', meaning: '鹦鹉', category: 'animal' },
  { word: 'SALMON', meaning: '鲑鱼', category: 'animal' },
  { word: 'GIRAFFE', meaning: '长颈鹿', category: 'animal' },
  { word: 'PENGUIN', meaning: '企鹅', category: 'animal' },
  { word: 'DOLPHIN', meaning: '海豚', category: 'animal' },
  { word: 'CHEETAH', meaning: '猎豹', category: 'animal' },
  { word: 'HAMSTER', meaning: '仓鼠', category: 'animal' },
  { word: 'PEACOCK', meaning: '孔雀', category: 'animal' },
  { word: 'OCTOPUS', meaning: '章鱼', category: 'animal' },
  { word: 'ELEPHANT', meaning: '大象', category: 'animal' },
  { word: 'SQUIRREL', meaning: '松鼠', category: 'animal' },
  { word: 'FLAMINGO', meaning: '火烈鸟', category: 'animal' },
  { word: 'KANGAROO', meaning: '袋鼠', category: 'animal' },
  { word: 'BUTTERFLY', meaning: '蝴蝶', category: 'animal' },
  { word: 'CROCODILE', meaning: '鳄鱼', category: 'animal' },
  { word: 'JELLYFISH', meaning: '水母', category: 'animal' },
  { word: 'CHAMELEON', meaning: '变色龙', category: 'animal' },
  { word: 'WOODPECKER', meaning: '啄木鸟', category: 'animal' },

  // ---------- 水果 ----------
  { word: 'KIWI', meaning: '猕猴桃', category: 'fruit' },
  { word: 'PEAR', meaning: '梨', category: 'fruit' },
  { word: 'LIME', meaning: '青柠', category: 'fruit' },
  { word: 'PLUM', meaning: '李子', category: 'fruit' },
  { word: 'DATE', meaning: '椰枣', category: 'fruit' },
  { word: 'APPLE', meaning: '苹果', category: 'fruit' },
  { word: 'MANGO', meaning: '芒果', category: 'fruit' },
  { word: 'GRAPE', meaning: '葡萄', category: 'fruit' },
  { word: 'LEMON', meaning: '柠檬', category: 'fruit' },
  { word: 'PEACH', meaning: '桃子', category: 'fruit' },
  { word: 'MELON', meaning: '甜瓜', category: 'fruit' },
  { word: 'OLIVE', meaning: '橄榄', category: 'fruit' },
  { word: 'BANANA', meaning: '香蕉', category: 'fruit' },
  { word: 'ORANGE', meaning: '橙子', category: 'fruit' },
  { word: 'CHERRY', meaning: '樱桃', category: 'fruit' },
  { word: 'PAPAYA', meaning: '木瓜', category: 'fruit' },
  { word: 'TOMATO', meaning: '番茄', category: 'fruit' },
  { word: 'ALMOND', meaning: '杏仁', category: 'fruit' },
  { word: 'AVOCADO', meaning: '牛油果', category: 'fruit' },
  { word: 'PUMPKIN', meaning: '南瓜', category: 'fruit' },
  { word: 'APRICOT', meaning: '杏子', category: 'fruit' },
  { word: 'COCONUT', meaning: '椰子', category: 'fruit' },
  { word: 'PINEAPPLE', meaning: '菠萝', category: 'fruit' },
  { word: 'RASPBERRY', meaning: '树莓', category: 'fruit' },
  { word: 'TANGERINE', meaning: '橘子', category: 'fruit' },
  { word: 'STRAWBERRY', meaning: '草莓', category: 'fruit' },
  { word: 'WATERMELON', meaning: '西瓜', category: 'fruit' },

  // ---------- 科技 ----------
  { word: 'CODE', meaning: '代码', category: 'tech' },
  { word: 'DATA', meaning: '数据', category: 'tech' },
  { word: 'WIFI', meaning: '无线网络', category: 'tech' },
  { word: 'CHIP', meaning: '芯片', category: 'tech' },
  { word: 'BYTE', meaning: '字节', category: 'tech' },
  { word: 'DISK', meaning: '磁盘', category: 'tech' },
  { word: 'ROBOT', meaning: '机器人', category: 'tech' },
  { word: 'PIXEL', meaning: '像素', category: 'tech' },
  { word: 'LASER', meaning: '激光', category: 'tech' },
  { word: 'CABLE', meaning: '线缆', category: 'tech' },
  { word: 'CLOUD', meaning: '云端', category: 'tech' },
  { word: 'DRONE', meaning: '无人机', category: 'tech' },
  { word: 'SCREEN', meaning: '屏幕', category: 'tech' },
  { word: 'MOBILE', meaning: '手机', category: 'tech' },
  { word: 'SERVER', meaning: '服务器', category: 'tech' },
  { word: 'ROUTER', meaning: '路由器', category: 'tech' },
  { word: 'SIGNAL', meaning: '信号', category: 'tech' },
  { word: 'MEMORY', meaning: '内存', category: 'tech' },
  { word: 'MONITOR', meaning: '显示器', category: 'tech' },
  { word: 'CIRCUIT', meaning: '电路', category: 'tech' },
  { word: 'BATTERY', meaning: '电池', category: 'tech' },
  { word: 'ANTENNA', meaning: '天线', category: 'tech' },
  { word: 'KEYBOARD', meaning: '键盘', category: 'tech' },
  { word: 'COMPUTER', meaning: '电脑', category: 'tech' },
  { word: 'SOFTWARE', meaning: '软件', category: 'tech' },
  { word: 'INTERNET', meaning: '互联网', category: 'tech' },
  { word: 'DATABASE', meaning: '数据库', category: 'tech' },
  { word: 'ALGORITHM', meaning: '算法', category: 'tech' },
  { word: 'BLUETOOTH', meaning: '蓝牙', category: 'tech' },
  { word: 'SATELLITE', meaning: '卫星', category: 'tech' },
  { word: 'PROCESSOR', meaning: '处理器', category: 'tech' },
  { word: 'HEADPHONES', meaning: '耳机', category: 'tech' },
  { word: 'MICROPHONE', meaning: '麦克风', category: 'tech' },
  { word: 'SMARTPHONE', meaning: '智能手机', category: 'tech' },
  { word: 'CALCULATOR', meaning: '计算器', category: 'tech' },

  // ---------- 日常 ----------
  { word: 'FORK', meaning: '叉子', category: 'daily' },
  { word: 'LAMP', meaning: '台灯', category: 'daily' },
  { word: 'RING', meaning: '戒指', category: 'daily' },
  { word: 'BOOK', meaning: '书本', category: 'daily' },
  { word: 'SALT', meaning: '盐', category: 'daily' },
  { word: 'SOAP', meaning: '肥皂', category: 'daily' },
  { word: 'COMB', meaning: '梳子', category: 'daily' },
  { word: 'KITE', meaning: '风筝', category: 'daily' },
  { word: 'CLOCK', meaning: '时钟', category: 'daily' },
  { word: 'SPOON', meaning: '勺子', category: 'daily' },
  { word: 'CHAIR', meaning: '椅子', category: 'daily' },
  { word: 'BRUSH', meaning: '刷子', category: 'daily' },
  { word: 'TOWEL', meaning: '毛巾', category: 'daily' },
  { word: 'PLANT', meaning: '盆栽', category: 'daily' },
  { word: 'SCARF', meaning: '围巾', category: 'daily' },
  { word: 'PENCIL', meaning: '铅笔', category: 'daily' },
  { word: 'BASKET', meaning: '篮子', category: 'daily' },
  { word: 'BUTTON', meaning: '纽扣', category: 'daily' },
  { word: 'CANDLE', meaning: '蜡烛', category: 'daily' },
  { word: 'GARDEN', meaning: '花园', category: 'daily' },
  { word: 'CAMERA', meaning: '相机', category: 'daily' },
  { word: 'BLANKET', meaning: '毯子', category: 'daily' },
  { word: 'LANTERN', meaning: '灯笼', category: 'daily' },
  { word: 'MIRROR', meaning: '镜子', category: 'daily' },
  { word: 'COMPASS', meaning: '指南针', category: 'daily' },
  { word: 'UMBRELLA', meaning: '雨伞', category: 'daily' },
  { word: 'NOTEBOOK', meaning: '笔记本', category: 'daily' },
  { word: 'BACKPACK', meaning: '背包', category: 'daily' },
  { word: 'SCISSORS', meaning: '剪刀', category: 'daily' },
  { word: 'TELEPHONE', meaning: '电话', category: 'daily' },
  { word: 'TOOTHBRUSH', meaning: '牙刷', category: 'daily' },
  { word: 'REFRIGERATOR', meaning: '冰箱', category: 'daily' },
];

export const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
export const ALPHABET_LETTERS: readonly string[] = [...ALPHABET];

export const DIFFICULTY_IDS = ['easy', 'normal', 'hard'] as const;
export type DifficultyId = (typeof DIFFICULTY_IDS)[number];

export interface DifficultyDef {
  id: DifficultyId;
  label: string;
  /** 词长下限（含）。 */
  minLength: number;
  /** 词长上限（含）。 */
  maxLength: number;
  /** 机会（错误猜测上限）。 */
  lives: number;
  /** 每局可用的提示次数。 */
  hints: number;
  blurb: string;
}

export const DIFFICULTIES: readonly DifficultyDef[] = [
  {
    id: 'easy',
    label: '轻松',
    minLength: 4,
    maxLength: 6,
    lives: 8,
    hints: 3,
    blurb: '短词热身',
  },
  {
    id: 'normal',
    label: '标准',
    minLength: 5,
    maxLength: 8,
    lives: 7,
    hints: 2,
    blurb: '长短交错',
  },
  {
    id: 'hard',
    label: '挑战',
    minLength: 7,
    maxLength: 12,
    lives: 6,
    hints: 1,
    blurb: '长词硬仗',
  },
];

const DIFFICULTY_BY_ID: ReadonlyMap<DifficultyId, DifficultyDef> = new Map(
  DIFFICULTIES.map((difficulty) => [difficulty.id, difficulty]),
);

export const DEFAULT_DIFFICULTY: DifficultyId = 'normal';

export function isDifficultyId(value: unknown): value is DifficultyId {
  return typeof value === 'string' && DIFFICULTY_BY_ID.has(value as DifficultyId);
}

export function getDifficulty(id: DifficultyId): DifficultyDef {
  const difficulty = DIFFICULTY_BY_ID.get(id);
  if (!difficulty) throw new Error(`Unknown difficulty: ${id}`);
  return difficulty;
}

const WORD_BY_SPELLING: ReadonlyMap<string, WordEntry> = new Map(
  WORDS.map((entry) => [entry.word, entry]),
);

export function findWord(word: string): WordEntry | undefined {
  return WORD_BY_SPELLING.get(word.trim().toUpperCase());
}

const POOLS = new Map<DifficultyId, readonly WordEntry[]>(
  DIFFICULTIES.map((difficulty) => [
    difficulty.id,
    WORDS.filter(
      (entry) =>
        entry.word.length >= difficulty.minLength && entry.word.length <= difficulty.maxLength,
    ),
  ]),
);

/** 单调用的词库（按词长筛选），只读。 */
export function poolForDifficulty(id: DifficultyId): readonly WordEntry[] {
  return POOLS.get(id) ?? [];
}

function clampIndex(value: number, length: number): number {
  if (!Number.isFinite(value)) return 0;
  const index = Math.floor(value);
  if (index < 0) return 0;
  if (index >= length) return length - 1;
  return index;
}

/**
 * 按难度从词库中选一个词。`rng` 返回 [0, 1)，可注入测试用的确定性随机源。
 * 传入 `previousWord` 时会尽量避免与上一局重复（词库只有一个词时除外）。
 */
export function pickWord(
  difficulty: DifficultyId,
  rng: () => number = Math.random,
  previousWord?: string,
): WordEntry {
  const pool = poolForDifficulty(difficulty);
  if (pool.length === 0) throw new Error(`No words available for difficulty: ${difficulty}`);
  const previous = previousWord?.toUpperCase();
  const candidates =
    pool.length > 1 && previous ? pool.filter((entry) => entry.word !== previous) : pool;
  const list = candidates.length > 0 ? candidates : pool;
  const index = clampIndex(rng() * list.length, list.length);
  return list[index]!;
}

/** 把任意输入规整成单个 A–Z 字母；非法输入返回 null。 */
export function normalizeLetter(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const value = raw.trim().toUpperCase();
  if (value.length !== 1) return null;
  return value >= 'A' && value <= 'Z' ? value : null;
}

export type RoundStatus = 'playing' | 'won' | 'lost';
export type LetterState = 'unused' | 'correct' | 'wrong' | 'hinted';

export interface WordLetter {
  index: number;
  char: string;
  revealed: boolean;
  /** 是否由提示揭示。 */
  fromHint: boolean;
}

export type GuessOutcome =
  | {
      kind: 'correct';
      letter: string;
      positions: number[];
      won: boolean;
      lives: number;
    }
  | {
      kind: 'wrong';
      letter: string;
      lives: number;
      lost: boolean;
    }
  | {
      kind: 'repeat';
      letter: string;
      /** 重复的字母是否本来就在单词里。 */
      correct: boolean;
    }
  | {
      kind: 'ignored';
      reason: 'finished' | 'invalid';
    };

export type HintOutcome =
  | {
      kind: 'revealed';
      letter: string;
      positions: number[];
      won: boolean;
      hintsLeft: number;
    }
  | {
      kind: 'none';
      reason: 'exhausted' | 'finished';
    };

export interface WordGuessOptions {
  difficulty?: DifficultyId;
  /** 随机源，返回 [0, 1)；默认 Math.random。 */
  rng?: () => number;
  /** 直接指定词条（测试用），不传则按难度抽取。 */
  entry?: WordEntry;
}

/**
 * 猜词挑战的回合状态机。
 *
 * 规则：
 * - 每次猜一个字母。猜中会揭示它在单词中的所有位置；猜错扣一次机会。
 * - 重复猜同一个字母不扣机会，返回 `repeat` 让 UI 给出提示。
 * - 所有字母都被揭示即胜利；机会归零即失败（答案仍可通过 `entry` 读取）。
 * - 提示会揭示一个尚未猜过的字母，次数有限，用完后返回 `exhausted`。
 * - `nextWord()` 保持难度与连胜统计不变，只换一个新词。
 */
export class WordGuessEngine {
  difficulty: DifficultyDef;
  entry: WordEntry;
  lives: number;
  hintsLeft: number;
  status: RoundStatus = 'playing';
  /** 已完成（含当前）的回合序号，供 UI 判断是否需要重播入场动画。 */
  round = 0;

  readonly guessed = new Set<string>();
  readonly hinted = new Set<string>();

  private readonly rng: () => number;
  private wordLetters: string[] = [];

  constructor(options: WordGuessOptions = {}) {
    this.rng = options.rng ?? Math.random;
    this.difficulty = getDifficulty(options.difficulty ?? DEFAULT_DIFFICULTY);
    this.entry = options.entry ?? pickWord(this.difficulty.id, this.rng);
    this.lives = this.difficulty.lives;
    this.hintsLeft = this.difficulty.hints;
    this.loadRound(this.entry);
  }

  get maxLives(): number {
    return this.difficulty.lives;
  }

  get maxHints(): number {
    return this.difficulty.hints;
  }

  get wordLength(): number {
    return this.wordLetters.length;
  }

  get solved(): boolean {
    return this.status === 'won';
  }

  get finished(): boolean {
    return this.status !== 'playing';
  }

  get letters(): WordLetter[] {
    return this.wordLetters.map((char, index) => ({
      index,
      char,
      revealed: this.guessed.has(char),
      fromHint: this.hinted.has(char),
    }));
  }

  /** 单词里尚未被猜中的不同字母。 */
  get hiddenLetters(): string[] {
    return [...new Set(this.wordLetters)].filter((letter) => !this.guessed.has(letter));
  }

  get wrongLetters(): string[] {
    return [...this.guessed]
      .filter((letter) => !this.wordLetters.includes(letter))
      .sort((left, right) => left.localeCompare(right));
  }

  get correctLetters(): string[] {
    return [...new Set(this.wordLetters)].filter((letter) => this.guessed.has(letter));
  }

  get answer(): string {
    return this.entry.word;
  }

  get meaning(): string {
    return this.entry.meaning;
  }

  get category(): WordCategory {
    return this.entry.category;
  }

  get categoryLabel(): string {
    return WORD_CATEGORY_LABELS[this.entry.category];
  }

  get canHint(): boolean {
    return this.status === 'playing' && this.hintsLeft > 0 && this.hiddenLetters.length > 0;
  }

  letterState(raw: string): LetterState {
    const letter = normalizeLetter(raw);
    if (!letter || !this.guessed.has(letter)) return 'unused';
    if (!this.wordLetters.includes(letter)) return 'wrong';
    return this.hinted.has(letter) ? 'hinted' : 'correct';
  }

  isRevealed(letter: string): boolean {
    return this.letterState(letter) === 'correct' || this.letterState(letter) === 'hinted';
  }

  /**
   * 猜一个字母。输入不合法时返回 `ignored`，游戏结束后也不再消耗机会。
   */
  guessLetter(raw: string): GuessOutcome {
    const letter = normalizeLetter(raw);
    if (!letter) return { kind: 'ignored', reason: 'invalid' };
    if (this.status !== 'playing') return { kind: 'ignored', reason: 'finished' };

    if (this.guessed.has(letter)) {
      return {
        kind: 'repeat',
        letter,
        correct: this.wordLetters.includes(letter),
      };
    }

    this.guessed.add(letter);
    const positions = this.positionsOf(letter);

    if (positions.length > 0) {
      const won = this.allRevealed();
      if (won) this.status = 'won';
      return { kind: 'correct', letter, positions, won, lives: this.lives };
    }

    this.lives = Math.max(0, this.lives - 1);
    const lost = this.lives === 0;
    if (lost) this.status = 'lost';
    return { kind: 'wrong', letter, lives: this.lives, lost };
  }

  /**
   * 使用一次提示：揭示一个尚未猜过的字母（随机选一个，用注入的 rng）。
   * 提示揭示也可能直接带来胜利。
   */
  useHint(): HintOutcome {
    if (this.status !== 'playing') return { kind: 'none', reason: 'finished' };
    const candidates = this.hiddenLetters;
    if (this.hintsLeft <= 0 || candidates.length === 0) {
      return { kind: 'none', reason: 'exhausted' };
    }

    const letter = candidates[clampIndex(this.rng() * candidates.length, candidates.length)]!;
    this.hintsLeft = Math.max(0, this.hintsLeft - 1);
    this.guessed.add(letter);
    this.hinted.add(letter);
    const won = this.allRevealed();
    if (won) this.status = 'won';
    return {
      kind: 'revealed',
      letter,
      positions: this.positionsOf(letter),
      won,
      hintsLeft: this.hintsLeft,
    };
  }

  /** 换一个新词，保留难度；会自动避开当前这个词。 */
  nextWord(): WordEntry {
    this.loadRound(pickWord(this.difficulty.id, this.rng, this.entry.word));
    return this.entry;
  }

  /** 切换难度并立刻开始一个符合新词长范围的新词。 */
  setDifficulty(id: DifficultyId): WordEntry {
    this.difficulty = getDifficulty(id);
    this.loadRound(pickWord(this.difficulty.id, this.rng, this.entry.word));
    return this.entry;
  }

  private loadRound(entry: WordEntry): void {
    this.entry = { ...entry, word: entry.word.trim().toUpperCase() };
    this.wordLetters = [...this.entry.word];
    this.lives = this.difficulty.lives;
    this.hintsLeft = this.difficulty.hints;
    this.status = 'playing';
    this.guessed.clear();
    this.hinted.clear();
    this.round += 1;
  }

  private positionsOf(letter: string): number[] {
    const positions: number[] = [];
    this.wordLetters.forEach((char, index) => {
      if (char === letter) positions.push(index);
    });
    return positions;
  }

  private allRevealed(): boolean {
    return this.wordLetters.every((letter) => this.guessed.has(letter));
  }
}

export interface WordGuessStats {
  /** 当前连胜。 */
  streak: number;
  /** 历史最高连胜。 */
  bestStreak: number;
  /** 已完成的局数（胜 + 负）。 */
  rounds: number;
  wins: number;
  losses: number;
}

export const EMPTY_STATS: WordGuessStats = Object.freeze({
  streak: 0,
  bestStreak: 0,
  rounds: 0,
  wins: 0,
  losses: 0,
});

function toCount(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return 0;
  return Math.min(999_999, Math.floor(value));
}

/** 把任意持久化 JSON 清洗成合法的统计数据，损坏字段回落到 0。 */
export function sanitizeStats(value: unknown): WordGuessStats {
  if (!value || typeof value !== 'object') return { ...EMPTY_STATS };
  const record = value as Record<string, unknown>;
  const wins = toCount(record.wins);
  const losses = toCount(record.losses);
  const rounds = Math.max(toCount(record.rounds), wins + losses);
  const streak = toCount(record.streak);
  const bestStreak = Math.max(toCount(record.bestStreak), streak);
  return { streak, bestStreak, rounds, wins, losses };
}

/** 一局结束后更新统计：胜利累加连胜，失败清零；最高连胜只增不减。 */
export function applyRoundResult(stats: WordGuessStats, won: boolean): WordGuessStats {
  const streak = won ? stats.streak + 1 : 0;
  return {
    streak,
    bestStreak: Math.max(stats.bestStreak, streak),
    rounds: stats.rounds + 1,
    wins: stats.wins + (won ? 1 : 0),
    losses: stats.losses + (won ? 0 : 1),
  };
}
