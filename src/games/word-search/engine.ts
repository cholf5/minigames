/**
 * 词语寻宝（word-search）纯规则引擎。
 *
 * 这里只包含可单元测试的纯逻辑：词表、随机网格生成、选择判定、计时与最佳成绩辅助。
 * 不触碰 DOM、Web Audio 或存储 API —— 这些都在 React / Game 层完成。
 */

export const MIN_WORD_LENGTH = 3;
export const MAX_WORD_LENGTH = 9;

/* ------------------------------------------------------------------ */
/* 难度                                                                */
/* ------------------------------------------------------------------ */

export const DIFFICULTY_IDS = ['easy', 'normal', 'hard'] as const;
export type DifficultyId = (typeof DIFFICULTY_IDS)[number];

export interface DifficultyDef {
  id: DifficultyId;
  label: string;
  /** 网格边长（8 → 8×8）。 */
  size: number;
  /** 本档一局要寻找的单词数。 */
  wordCount: number;
}

export const DIFFICULTIES: readonly DifficultyDef[] = [
  { id: 'easy', label: '简单', size: 8, wordCount: 6 },
  { id: 'normal', label: '普通', size: 10, wordCount: 8 },
  { id: 'hard', label: '困难', size: 12, wordCount: 10 },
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

/* ------------------------------------------------------------------ */
/* 主题词表                                                            */
/* ------------------------------------------------------------------ */

export type ThemeId = 'animals' | 'fruits' | 'colors' | 'tech' | 'nature' | 'mixed';

export interface WordThemeDef {
  id: Exclude<ThemeId, 'mixed'>;
  label: string;
  /** 全部为小写英文，长度 3–9，互不重复。 */
  words: readonly string[];
}

export const WORD_THEMES: readonly WordThemeDef[] = [
  {
    id: 'animals',
    label: '动物',
    words: [
      'cat',
      'dog',
      'fox',
      'owl',
      'bear',
      'deer',
      'frog',
      'wolf',
      'lion',
      'tiger',
      'panda',
      'koala',
      'otter',
      'eagle',
      'shark',
      'whale',
      'horse',
      'camel',
      'zebra',
      'moose',
      'rabbit',
      'monkey',
      'turtle',
      'penguin',
      'dolphin',
      'giraffe',
      'leopard',
      'elephant',
      'squirrel',
      'kangaroo',
    ],
  },
  {
    id: 'fruits',
    label: '水果',
    words: [
      'fig',
      'kiwi',
      'pear',
      'plum',
      'lime',
      'apple',
      'grape',
      'lemon',
      'mango',
      'melon',
      'guava',
      'berry',
      'cherry',
      'banana',
      'orange',
      'papaya',
      'lychee',
      'coconut',
      'blueberry',
      'apricot',
      'avocado',
      'pineapple',
      'raspberry',
      'tangerine',
      'cranberry',
    ],
  },
  {
    id: 'colors',
    label: '颜色',
    words: [
      'red',
      'tan',
      'gold',
      'teal',
      'rose',
      'ruby',
      'jade',
      'cyan',
      'blue',
      'pink',
      'gray',
      'navy',
      'mint',
      'coral',
      'amber',
      'ivory',
      'olive',
      'mauve',
      'beige',
      'indigo',
      'violet',
      'silver',
      'maroon',
      'purple',
      'yellow',
      'crimson',
      'magenta',
      'turquoise',
      'lavender',
    ],
  },
  {
    id: 'tech',
    label: '科技',
    words: [
      'app',
      'bit',
      'bug',
      'cpu',
      'ram',
      'web',
      'code',
      'data',
      'chip',
      'disk',
      'file',
      'link',
      'node',
      'port',
      'pixel',
      'cloud',
      'robot',
      'modem',
      'mouse',
      'cable',
      'laser',
      'proxy',
      'query',
      'logic',
      'email',
      'forum',
      'server',
      'binary',
      'buffer',
      'cursor',
      'kernel',
      'laptop',
      'memory',
      'router',
      'screen',
      'sensor',
      'socket',
      'internet',
      'software',
      'database',
      'protocol',
      'terminal',
      'algorithm',
      'keyboard',
    ],
  },
  {
    id: 'nature',
    label: '自然',
    words: [
      'sun',
      'sky',
      'sea',
      'ice',
      'fog',
      'dew',
      'oak',
      'leaf',
      'moon',
      'star',
      'rain',
      'wind',
      'snow',
      'river',
      'ocean',
      'forest',
      'flower',
      'island',
      'desert',
      'valley',
      'meadow',
      'mountain',
      'rainbow',
      'thunder',
      'glacier',
      'volcano',
      'sunset',
      'sunrise',
      'breeze',
    ],
  },
];

export const THEME_IDS = ['mixed', ...WORD_THEMES.map((theme) => theme.id)] as const;

export interface ThemeOption {
  id: ThemeId;
  label: string;
}

export const THEME_OPTIONS: readonly ThemeOption[] = [
  { id: 'mixed', label: '混合' },
  ...WORD_THEMES.map((theme) => ({ id: theme.id as ThemeId, label: theme.label })),
];

export const DEFAULT_THEME: ThemeId = 'animals';

export function isThemeId(value: unknown): value is ThemeId {
  return typeof value === 'string' && (THEME_IDS as readonly string[]).includes(value);
}

export function getThemeLabel(id: ThemeId): string {
  if (id === 'mixed') return '混合';
  return WORD_THEMES.find((theme) => theme.id === id)?.label ?? '混合';
}

/** 主题对应的完整词池；混合主题会去重合并全部主题。 */
export function themePool(id: ThemeId): readonly string[] {
  if (id !== 'mixed') {
    return WORD_THEMES.find((theme) => theme.id === id)?.words ?? [];
  }
  const seen = new Set<string>();
  for (const theme of WORD_THEMES) {
    for (const word of theme.words) seen.add(word);
  }
  return Array.from(seen).sort();
}

/* ------------------------------------------------------------------ */
/* 随机工具                                                            */
/* ------------------------------------------------------------------ */

export type Rng = () => number;

/** Fisher–Yates 原地洗牌，返回同一数组。 */
export function shuffle<T>(items: T[], rng: Rng): T[] {
  for (let index = items.length - 1; index > 0; index -= 1) {
    const raw = Math.floor(rng() * (index + 1));
    const other = Math.max(0, Math.min(index, raw));
    const current = items[index]!;
    items[index] = items[other]!;
    items[other] = current;
  }
  return items;
}

function normalizeRng(rng: Rng): Rng {
  return () => {
    const value = rng();
    if (!Number.isFinite(value)) return 0;
    return Math.min(0.999999, Math.max(0, value));
  };
}

const ALPHABET = 'abcdefghijklmnopqrstuvwxyz';

/* ------------------------------------------------------------------ */
/* 方向与网格                                                          */
/* ------------------------------------------------------------------ */

export interface Direction {
  dr: number;
  dc: number;
  /** 用于提示的小箭头。 */
  label: string;
}

/** 八方向：横、竖、两条对角线，均可反向。 */
export const DIRECTIONS: readonly Direction[] = [
  { dr: 0, dc: 1, label: '→' },
  { dr: 0, dc: -1, label: '←' },
  { dr: 1, dc: 0, label: '↓' },
  { dr: -1, dc: 0, label: '↑' },
  { dr: 1, dc: 1, label: '↘' },
  { dr: -1, dc: -1, label: '↖' },
  { dr: 1, dc: -1, label: '↙' },
  { dr: -1, dc: 1, label: '↗' },
];

export interface Placement {
  word: string;
  /** 从单词首字母到末字母的格子索引（行优先）。 */
  cells: number[];
  direction: Direction;
}

export interface Board {
  size: number;
  /** 行优先的字母，长度 size × size，全部小写。 */
  letters: string[];
  /** 本局要寻找的单词，按展示顺序排列。 */
  words: string[];
  placements: Placement[];
}

export const MAX_BOARD_RESTARTS = 48;

function validateWords(size: number, words: readonly string[]): void {
  if (!Number.isInteger(size) || size < MIN_WORD_LENGTH) {
    throw new Error(`Board size must be an integer >= ${MIN_WORD_LENGTH}, got ${size}`);
  }
  if (words.length === 0) throw new Error('At least one word is required');
  const unique = new Set<string>();
  for (const word of words) {
    if (!/^[a-z]+$/.test(word) || word.length < MIN_WORD_LENGTH || word.length > MAX_WORD_LENGTH) {
      throw new Error(`Invalid word: "${word}"`);
    }
    if (word.length > size) throw new Error(`Word "${word}" does not fit a ${size}×${size} board`);
    if (unique.has(word)) throw new Error(`Duplicate word: "${word}"`);
    unique.add(word);
  }
}

/** 从主题词池里抽取本局单词（不重复，长度不超过网格边长）。 */
export function pickWords(
  theme: ThemeId,
  count: number,
  size: number,
  rng: Rng = Math.random,
): string[] {
  if (!Number.isInteger(count) || count < 1) {
    throw new Error(`count must be a positive integer, got ${count}`);
  }
  const options = themePool(theme).filter((word) => word.length <= size);
  if (options.length < count) {
    throw new Error(
      `Theme "${theme}" only has ${options.length} words for a ${size}×${size} board`,
    );
  }
  return shuffle([...options], normalizeRng(rng)).slice(0, count);
}

function fitsAt(
  letters: readonly string[],
  size: number,
  word: string,
  row: number,
  col: number,
  direction: Direction,
): boolean {
  for (let index = 0; index < word.length; index += 1) {
    const r = row + direction.dr * index;
    const c = col + direction.dc * index;
    if (r < 0 || r >= size || c < 0 || c >= size) return false;
    const existing = letters[r * size + c]!;
    if (existing !== '' && existing !== word[index]) return false;
  }
  return true;
}

function tryBuild(
  size: number,
  words: readonly string[],
  rng: Rng,
): { letters: string[]; placements: Placement[] } | null {
  const letters = new Array<string>(size * size).fill('');
  const placements: Placement[] = [];
  // 长词优先更容易塞进网格。
  const ordered = [...words].sort((left, right) => right.length - left.length);

  for (const word of ordered) {
    const candidates: { row: number; col: number; direction: Direction }[] = [];
    for (let row = 0; row < size; row += 1) {
      for (let col = 0; col < size; col += 1) {
        for (const direction of DIRECTIONS) {
          if (fitsAt(letters, size, word, row, col, direction)) {
            candidates.push({ row, col, direction });
          }
        }
      }
    }
    if (candidates.length === 0) return null;
    const pick = candidates[Math.floor(rng() * candidates.length)]!;
    const cells: number[] = [];
    for (let index = 0; index < word.length; index += 1) {
      const r = pick.row + pick.direction.dr * index;
      const c = pick.col + pick.direction.dc * index;
      const cell = r * size + c;
      letters[cell] = word[index]!;
      cells.push(cell);
    }
    placements.push({ word, cells, direction: pick.direction });
  }

  for (let index = 0; index < letters.length; index += 1) {
    if (letters[index] === '') letters[index] = ALPHABET[Math.floor(rng() * ALPHABET.length)]!;
  }
  return { letters, placements };
}

/**
 * 生成一张包含全部单词的字母网格。
 * 每个词随机选择起点与八方向之一，允许与其他词交叉（字母相同即可）；
 * 若某次尝试无法放下全部单词，会整张重试。
 */
export function buildBoard(
  size: number,
  words: readonly string[],
  rng: Rng = Math.random,
  maxRestarts: number = MAX_BOARD_RESTARTS,
): Board {
  validateWords(size, words);
  const random = normalizeRng(rng);
  const restarts = Math.max(1, Math.floor(maxRestarts));
  for (let attempt = 0; attempt < restarts; attempt += 1) {
    const built = tryBuild(size, words, random);
    if (built) {
      return { size, letters: built.letters, words: [...words], placements: built.placements };
    }
  }
  throw new Error(`Could not place ${words.length} words on a ${size}×${size} board`);
}

export interface GenerateBoardOptions {
  difficulty: DifficultyId;
  theme: ThemeId;
  rng?: Rng;
  maxRestarts?: number;
}

/** 按难度与主题生成一局棋盘。 */
export function generateBoard(options: GenerateBoardOptions): Board {
  const { difficulty, theme, rng = Math.random, maxRestarts } = options;
  const def = getDifficulty(difficulty);
  const words = pickWords(theme, def.wordCount, def.size, rng);
  return buildBoard(def.size, words, rng, maxRestarts);
}

/* ------------------------------------------------------------------ */
/* 选择判定                                                            */
/* ------------------------------------------------------------------ */

export interface Line {
  cells: number[];
  text: string;
  dr: number;
  dc: number;
}

/**
 * 判定从 start 到 end 的直线选择。
 * 只有同一行、同一列或两条对角线（含反向）才成立；越界或非直线返回 null。
 */
export function describeLine(
  board: Pick<Board, 'size' | 'letters'>,
  start: number,
  end: number,
): Line | null {
  const { size, letters } = board;
  if (!Number.isInteger(start) || !Number.isInteger(end)) return null;
  if (start < 0 || end < 0 || start >= size * size || end >= size * size) return null;

  const startRow = Math.floor(start / size);
  const startCol = start % size;
  const endRow = Math.floor(end / size);
  const endCol = end % size;
  const dr = endRow - startRow;
  const dc = endCol - startCol;
  const straight = dr === 0 || dc === 0 || Math.abs(dr) === Math.abs(dc);
  if (!straight) return null;

  const steps = Math.max(Math.abs(dr), Math.abs(dc));
  const stepRow = Math.sign(dr);
  const stepCol = Math.sign(dc);
  const cells: number[] = [];
  let text = '';
  for (let index = 0; index <= steps; index += 1) {
    const row = startRow + stepRow * index;
    const col = startCol + stepCol * index;
    const cell = row * size + col;
    cells.push(cell);
    text += letters[cell] ?? '';
  }
  return { cells, text, dr: stepRow, dc: stepCol };
}

/* ------------------------------------------------------------------ */
/* 计时与最佳成绩                                                      */
/* ------------------------------------------------------------------ */

export interface FoundWord {
  word: string;
  cells: number[];
}

export type SelectionOutcome = 'found' | 'miss' | 'duplicate' | 'invalid' | 'ignored';

export interface SelectionResult {
  outcome: SelectionOutcome;
  /** 选中的字母串（忽略/越界时可能缺省）。 */
  text?: string;
  /** 本次选择经过的格子。 */
  cells: number[];
  /** 命中的单词。 */
  word?: string;
}

export interface HintResult {
  word: string;
  /** 单词首字母所在格。 */
  cell: number;
  /** 完整单词路径，供界面选择是否显示。 */
  cells: number[];
  direction: Direction;
  directionLabel: string;
}

export const DEFAULT_HINT_LIMIT = 3;

export interface WordSearchEngineOptions {
  board: Board;
  difficulty: DifficultyId;
  theme: ThemeId;
  hintLimit?: number;
}

/**
 * 一局词语寻宝的状态机：首次有效选择开始计时，暂停冻结计时与输入，
 * 找到的词不重复计分，全部找到即过关。
 */
export class WordSearchEngine {
  readonly board: Board;
  readonly difficulty: DifficultyDef;
  readonly theme: ThemeId;
  readonly hintLimit: number;

  readonly foundWords: FoundWord[] = [];
  readonly foundCells = new Map<number, string>();
  hintsUsed = 0;
  status: 'playing' | 'won' = 'playing';
  startedAt: number | null = null;
  pausedAt: number | null = null;
  pausedTotalMs = 0;
  endedAt: number | null = null;

  private readonly placementsByWord = new Map<string, Placement>();
  private readonly foundSet = new Set<string>();

  constructor(options: WordSearchEngineOptions) {
    this.board = options.board;
    this.difficulty = getDifficulty(options.difficulty);
    this.theme = options.theme;
    this.hintLimit = Math.max(0, Math.floor(options.hintLimit ?? DEFAULT_HINT_LIMIT));
    for (const placement of options.board.placements) {
      this.placementsByWord.set(placement.word, placement);
    }
  }

  get words(): readonly string[] {
    return this.board.words;
  }

  get remainingWords(): readonly string[] {
    return this.board.words.filter((word) => !this.foundSet.has(word));
  }

  get foundCount(): number {
    return this.foundWords.length;
  }

  get hintsLeft(): number {
    return Math.max(0, this.hintLimit - this.hintsUsed);
  }

  get isPaused(): boolean {
    return this.pausedAt !== null;
  }

  isFound(word: string): boolean {
    return this.foundSet.has(word);
  }

  /** 处理一次起点 → 终点的选择。 */
  select(start: number, end: number, now: number): SelectionResult {
    if (this.status === 'won' || this.isPaused) {
      return { outcome: 'ignored', cells: [] };
    }
    const line = describeLine(this.board, start, end);
    if (!line) return { outcome: 'invalid', cells: [] };
    if (line.cells.length < MIN_WORD_LENGTH) {
      return { outcome: 'invalid', cells: line.cells, text: line.text };
    }

    this.ensureClock(now);
    const text = line.text;
    const word = this.resolveWord(text);

    if (word && this.foundSet.has(word)) {
      const existing = this.foundWords.find((entry) => entry.word === word);
      return {
        outcome: 'duplicate',
        word,
        text,
        cells: existing ? existing.cells.slice() : line.cells,
      };
    }

    if (!word) {
      return { outcome: 'miss', text, cells: line.cells };
    }

    const found: FoundWord = { word, cells: line.cells.slice() };
    this.foundSet.add(word);
    this.foundWords.push(found);
    for (const cell of line.cells) this.foundCells.set(cell, word);

    if (this.foundWords.length >= this.board.words.length) {
      this.status = 'won';
      this.endedAt = now;
    }
    return { outcome: 'found', word, text, cells: found.cells };
  }

  /** 提示一个尚未找到的单词的首字母与方向；次数用尽或已过关返回 null。 */
  hint(): HintResult | null {
    if (this.status === 'won' || this.isPaused || this.hintsLeft <= 0) return null;
    const word = this.board.words.find((candidate) => !this.foundSet.has(candidate));
    if (!word) return null;
    const placement = this.placementsByWord.get(word);
    if (!placement) return null;
    this.hintsUsed += 1;
    return {
      word,
      cell: placement.cells[0]!,
      cells: placement.cells.slice(),
      direction: placement.direction,
      directionLabel: placement.direction.label,
    };
  }

  /** 暂停计时并锁定选择。 */
  pause(now: number): boolean {
    if (this.pausedAt !== null || this.status === 'won') return false;
    this.pausedAt = now;
    return true;
  }

  /** 恢复计时，扣除暂停时长。 */
  resume(now: number): boolean {
    if (this.pausedAt === null) return false;
    if (this.startedAt !== null) {
      this.pausedTotalMs += Math.max(0, now - this.pausedAt);
    }
    this.pausedAt = null;
    return true;
  }

  /** 本局已用时长（毫秒，不含暂停）。 */
  elapsed(now: number): number {
    if (this.startedAt === null) return 0;
    const end = this.endedAt ?? this.pausedAt ?? now;
    return Math.max(0, Math.floor(end - this.startedAt - this.pausedTotalMs));
  }

  private resolveWord(text: string): string | null {
    if (this.placementsByWord.has(text)) return text;
    const reversed = [...text].reverse().join('');
    return this.placementsByWord.has(reversed) ? reversed : null;
  }

  private ensureClock(now: number): void {
    if (this.startedAt === null) this.startedAt = now;
  }
}

/* ------------------------------------------------------------------ */
/* 持久化辅助                                                          */
/* ------------------------------------------------------------------ */

export type BestTimes = Partial<Record<DifficultyId, number>>;

/** 清洗存储中的最佳成绩：只保留有限、非负、按毫秒计的数字。 */
export function sanitizeBestTimes(value: unknown): BestTimes {
  const result: BestTimes = {};
  if (!value || typeof value !== 'object') return result;
  const record = value as Record<string, unknown>;
  for (const difficulty of DIFFICULTIES) {
    const raw = record[difficulty.id];
    if (typeof raw === 'number' && Number.isFinite(raw) && raw >= 0) {
      result[difficulty.id] = Math.floor(raw);
    }
  }
  return result;
}

export interface BestEvaluation {
  best: BestTimes;
  newBest: boolean;
  previousMs: number | null;
  bestMs: number;
}

/** 用本局用时与历史最佳比较，返回新的成绩表。 */
export function evaluateBest(
  previous: BestTimes,
  difficulty: DifficultyId,
  timeMs: number,
): BestEvaluation {
  const safeTime = Math.max(0, Math.floor(Number.isFinite(timeMs) ? timeMs : 0));
  const previousMs = previous[difficulty] ?? null;
  const newBest = previousMs === null || safeTime < previousMs;
  const best: BestTimes = newBest ? { ...previous, [difficulty]: safeTime } : { ...previous };
  return {
    best,
    newBest,
    previousMs,
    bestMs: newBest ? safeTime : previousMs,
  };
}

export function formatTime(ms: number): string {
  const totalSeconds = Math.max(0, Math.floor(ms / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}

export interface Preferences {
  difficulty: DifficultyId;
  theme: ThemeId;
}

export const DEFAULT_PREFERENCES: Preferences = {
  difficulty: DEFAULT_DIFFICULTY,
  theme: DEFAULT_THEME,
};

/** 清洗存储中的难度 / 主题偏好，未知字段回落到默认值。 */
export function sanitizePreferences(value: unknown): Preferences {
  if (!value || typeof value !== 'object') return { ...DEFAULT_PREFERENCES };
  const record = value as Record<string, unknown>;
  return {
    difficulty: isDifficultyId(record.difficulty) ? record.difficulty : DEFAULT_DIFFICULTY,
    theme: isThemeId(record.theme) ? record.theme : DEFAULT_THEME,
  };
}
