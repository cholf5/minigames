/**
 * 滑块拼图（sliding-puzzle）纯规则引擎。
 *
 * 只负责棋盘、移动规则、可解性校验、计时与最佳纪录清洗；不触碰 DOM、存储或音频。
 * 棋盘是一维数组，`0` 代表空格，通关状态为 [1, 2, …, n²-1, 0]（空格在右下角）。
 */

/** 空格在棋盘数组中的值。 */
export const BLANK = 0;

export const DIFFICULTY_IDS = ['easy', 'normal', 'hard'] as const;
export type DifficultyId = (typeof DIFFICULTY_IDS)[number];

export interface DifficultyDef {
  id: DifficultyId;
  label: string;
  /** 棋盘边长（3 = 3×3）。 */
  size: number;
}

export const DIFFICULTIES: readonly DifficultyDef[] = [
  { id: 'easy', label: '简单', size: 3 },
  { id: 'normal', label: '普通', size: 4 },
  { id: 'hard', label: '困难', size: 5 },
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

/** 校验棋盘边长：必须是 ≥ 2 的整数。 */
function isValidSize(size: number): boolean {
  return Number.isInteger(size) && size >= 2;
}

/** 通关棋盘：[1, 2, …, n²-1, 0]。 */
export function createSolvedBoard(size: number): number[] {
  if (!isValidSize(size)) throw new Error(`size must be an integer >= 2, got ${size}`);
  const board: number[] = [];
  for (let value = 1; value < size * size; value += 1) board.push(value);
  board.push(BLANK);
  return board;
}

/** 棋盘是否恰好是通关状态。 */
export function isSolved(board: readonly number[]): boolean {
  if (board.length < 4) return false;
  const last = board.length - 1;
  for (let index = 0; index < board.length; index += 1) {
    const expected = index === last ? BLANK : index + 1;
    if (board[index] !== expected) return false;
  }
  return true;
}

/** 棋盘是否是 size×size 的合法排列（数字 0…n²-1 各出现一次）。 */
export function isValidBoard(board: readonly number[], size: number): boolean {
  if (!isValidSize(size)) return false;
  if (board.length !== size * size) return false;
  const seen = new Set<number>();
  for (const value of board) {
    if (!Number.isInteger(value) || value < 0 || value >= size * size) return false;
    if (seen.has(value)) return false;
    seen.add(value);
  }
  return true;
}

/** 忽略空格后的逆序数（inversion count）。 */
export function countInversions(board: readonly number[]): number {
  let inversions = 0;
  for (let left = 0; left < board.length; left += 1) {
    const a = board[left]!;
    if (a === BLANK) continue;
    for (let right = left + 1; right < board.length; right += 1) {
      const b = board[right]!;
      if (b !== BLANK && a > b) inversions += 1;
    }
  }
  return inversions;
}

/**
 * 用逆序数奇偶性判断棋盘是否可解。
 * - 奇数边长：逆序数为偶数即可解。
 * - 偶数边长：逆序数 + 空格距离底部的行数（从 0 开始）为偶数即可解。
 */
export function isSolvable(board: readonly number[], size: number): boolean {
  if (!isValidBoard(board, size)) return false;
  const inversions = countInversions(board);
  if (size % 2 === 1) return inversions % 2 === 0;
  const blankRow = Math.floor(board.indexOf(BLANK) / size);
  const blankRowFromBottom = size - 1 - blankRow;
  return (inversions + blankRowFromBottom) % 2 === 0;
}

/**
 * 生成一个随机、可解、且不是已通关的棋盘（空格固定在右下角）。
 *
 * 做法：先对数字做 Fisher–Yates 均匀洗牌，再修正奇偶性——
 * 若恰好洗成通关状态，就用一个三元轮换（偶置换）打破它并保持可解；
 * 若不可解，则交换前两个滑块（一次对换）翻转奇偶性。两种修正都保持随机性。
 */
export function shuffleBoard(size: number, rng: () => number = Math.random): number[] {
  const board = createSolvedBoard(size);
  const lastTileIndex = board.length - 2;
  for (let index = lastTileIndex; index > 0; index -= 1) {
    const raw = Math.floor(rng() * (index + 1));
    const swapIndex = Math.max(0, Math.min(index, raw));
    const current = board[index]!;
    board[index] = board[swapIndex]!;
    board[swapIndex] = current;
  }

  if (isSolved(board)) {
    // 三元轮换是偶置换：可解性不变，同时保证不是通关状态。
    const first = board[0]!;
    board[0] = board[1]!;
    board[1] = board[2]!;
    board[2] = first;
  } else if (!isSolvable(board, size)) {
    // 一次对换翻转逆序数奇偶性，让棋盘回到可解侧；此时一定不是通关状态。
    const first = board[0]!;
    board[0] = board[1]!;
    board[1] = first;
  }

  return board;
}

export type PuzzleStatus = 'playing' | 'won';

export type MoveDirection = 'up' | 'down' | 'left' | 'right';

export type MoveNoopReason = 'paused' | 'won' | 'invalid' | 'blocked';

export type MoveResult =
  | {
      kind: 'moved';
      /** 滑块原来所在的格子。 */
      from: number;
      /** 滑块滑入的格子（移动前空格所在位置）。 */
      to: number;
      value: number;
      moves: number;
      /** 移动后滑块是否落到了自己的目标格。 */
      correct: boolean;
      won: boolean;
      elapsedMs: number;
    }
  | { kind: 'noop'; reason: MoveNoopReason };

export interface SlidingPuzzleEngineOptions {
  difficulty?: DifficultyId;
  /** 随机源 [0, 1)，默认 Math.random；测试可注入。 */
  rng?: () => number;
  /** 指定初始棋盘（测试用）；必须合法，否则抛错。 */
  initialTiles?: readonly number[];
}

/**
 * 滑块拼图状态机。
 *
 * 规则：
 * - 与空格上下左右相邻的滑块可以滑入空格，其余点击无效。
 * - 步数只在成功滑动时 +1；时钟在第一次成功滑动时启动。
 * - 全部数字归位（空格在右下角）即通关，计时停止。
 * - `pause(now)` / `resume(now)` 冻结计时并拒绝操作。
 */
export class SlidingPuzzleEngine {
  difficulty: DifficultyDef;
  tiles: number[];
  moves = 0;
  status: PuzzleStatus = 'playing';
  /** 每次重开 +1，供 UI 重置入场动画。 */
  round = 0;
  startedAt: number | null = null;
  endedAt: number | null = null;

  private readonly rng: () => number;
  private pausedAt: number | null = null;
  private pausedTotalMs = 0;

  constructor(options: SlidingPuzzleEngineOptions = {}) {
    this.rng = options.rng ?? Math.random;
    this.difficulty = getDifficulty(options.difficulty ?? DEFAULT_DIFFICULTY);
    if (options.initialTiles) {
      if (!isValidBoard(options.initialTiles, this.difficulty.size)) {
        throw new Error('initialTiles is not a valid board for this difficulty');
      }
      if (!isSolvable(options.initialTiles, this.difficulty.size)) {
        throw new Error('initialTiles is not solvable');
      }
      this.tiles = [...options.initialTiles];
    } else {
      this.tiles = shuffleBoard(this.difficulty.size, this.rng);
    }
  }

  get size(): number {
    return this.difficulty.size;
  }

  /** 空格当前所在下标。 */
  get blankIndex(): number {
    return this.tiles.indexOf(BLANK);
  }

  get paused(): boolean {
    return this.pausedAt !== null;
  }

  get tileCount(): number {
    return this.size * this.size - 1;
  }

  /** 已归位的滑块数量（不含空格）。 */
  get correctCount(): number {
    let count = 0;
    for (let index = 0; index < this.tiles.length; index += 1) {
      if (this.tiles[index]! !== BLANK && this.tiles[index] === index + 1) count += 1;
    }
    return count;
  }

  get solved(): boolean {
    return isSolved(this.tiles);
  }

  /** 某个格子上的滑块是否已在目标位置。 */
  isCorrect(index: number): boolean {
    const value = this.tiles[index];
    return value !== undefined && value !== BLANK && value === index + 1;
  }

  /** 该格子的滑块能否滑入空格（必须与空格正交相邻）。 */
  canMove(index: number): boolean {
    if (!Number.isInteger(index) || index < 0 || index >= this.tiles.length) return false;
    const blank = this.blankIndex;
    if (index === blank) return false;
    const size = this.size;
    const row = Math.floor(index / size);
    const col = index % size;
    const blankRow = Math.floor(blank / size);
    const blankCol = blank % size;
    return Math.abs(row - blankRow) + Math.abs(col - blankCol) === 1;
  }

  /** 重新打乱当前难度，清空步数与计时。 */
  reset(): void {
    this.tiles = shuffleBoard(this.size, this.rng);
    this.moves = 0;
    this.status = 'playing';
    this.round += 1;
    this.startedAt = null;
    this.endedAt = null;
    this.pausedAt = null;
    this.pausedTotalMs = 0;
  }

  /** 切换难度并开始新局。 */
  setDifficulty(id: DifficultyId): void {
    this.difficulty = getDifficulty(id);
    this.reset();
  }

  /**
   * 点击一个格子：如果它与空格相邻就滑动，否则返回 blocked。
   * 暂停、通关、非法下标都会安全地返回 noop。
   */
  move(index: number, now: number): MoveResult {
    if (!Number.isInteger(index) || index < 0 || index >= this.tiles.length) {
      return { kind: 'noop', reason: 'invalid' };
    }
    if (this.pausedAt !== null) return { kind: 'noop', reason: 'paused' };
    if (this.status === 'won') return { kind: 'noop', reason: 'won' };
    if (!this.canMove(index)) return { kind: 'noop', reason: 'blocked' };

    if (this.startedAt === null) this.startedAt = now;

    const blank = this.blankIndex;
    const value = this.tiles[index]!;
    this.tiles[blank] = value;
    this.tiles[index] = BLANK;
    this.moves += 1;

    const correct = value === blank + 1;
    const won = isSolved(this.tiles);
    if (won) {
      this.status = 'won';
      this.endedAt = now;
    }

    return {
      kind: 'moved',
      from: index,
      to: blank,
      value,
      moves: this.moves,
      correct,
      won,
      elapsedMs: this.elapsed(now),
    };
  }

  /**
   * 方向键：把该方向上的滑块推入空格。
   * 例如 `left` 表示空格右侧的滑块向左滑入空格。
   */
  moveByDirection(direction: MoveDirection, now: number): MoveResult {
    if (this.pausedAt !== null) return { kind: 'noop', reason: 'paused' };
    if (this.status === 'won') return { kind: 'noop', reason: 'won' };
    const blank = this.blankIndex;
    const size = this.size;
    const row = Math.floor(blank / size);
    const col = blank % size;
    let index: number;
    switch (direction) {
      case 'left':
        if (col === size - 1) return { kind: 'noop', reason: 'blocked' };
        index = blank + 1;
        break;
      case 'right':
        if (col === 0) return { kind: 'noop', reason: 'blocked' };
        index = blank - 1;
        break;
      case 'up':
        if (row === size - 1) return { kind: 'noop', reason: 'blocked' };
        index = blank + size;
        break;
      case 'down':
        if (row === 0) return { kind: 'noop', reason: 'blocked' };
        index = blank - size;
        break;
      default:
        return { kind: 'noop', reason: 'invalid' };
    }
    return this.move(index, now);
  }

  /** 冻结计时并锁定操作。已暂停或已通关时返回 false。 */
  pause(now: number): boolean {
    if (this.pausedAt !== null || this.status === 'won') return false;
    this.pausedAt = now;
    return true;
  }

  /** 恢复计时，暂停时长不计入用时。 */
  resume(now: number): boolean {
    if (this.pausedAt === null) return false;
    if (this.startedAt !== null) {
      this.pausedTotalMs += Math.max(0, now - this.pausedAt);
    }
    this.pausedAt = null;
    return true;
  }

  /** 已用时长（毫秒），不含暂停区间。 */
  elapsed(now: number): number {
    if (this.startedAt === null) return 0;
    const end = this.endedAt ?? this.pausedAt ?? now;
    return Math.max(0, Math.floor(end - this.startedAt - this.pausedTotalMs));
  }
}

/** 某一难度的最佳纪录；步数与用时分别记录。 */
export interface BestRecord {
  bestMoves: number | null;
  bestTimeMs: number | null;
}

export type BestScores = Partial<Record<DifficultyId, BestRecord>>;

export const EMPTY_BEST: BestRecord = Object.freeze({ bestMoves: null, bestTimeMs: null });

/** 把任意存储内容清洗成干净的 BestScores。 */
export function sanitizeBestScores(value: unknown): BestScores {
  const result: BestScores = {};
  if (!value || typeof value !== 'object') return result;
  const record = value as Record<string, unknown>;
  for (const difficulty of DIFFICULTIES) {
    const raw = record[difficulty.id];
    if (!raw || typeof raw !== 'object') continue;
    const entry = raw as Record<string, unknown>;
    const bestMoves =
      typeof entry.bestMoves === 'number' &&
      Number.isFinite(entry.bestMoves) &&
      entry.bestMoves >= 1
        ? Math.floor(entry.bestMoves)
        : null;
    const bestTimeMs =
      typeof entry.bestTimeMs === 'number' &&
      Number.isFinite(entry.bestTimeMs) &&
      entry.bestTimeMs >= 0
        ? Math.floor(entry.bestTimeMs)
        : null;
    if (bestMoves !== null || bestTimeMs !== null) {
      result[difficulty.id] = { bestMoves, bestTimeMs };
    }
  }
  return result;
}

export interface RunEvaluation {
  record: BestRecord;
  newBestMoves: boolean;
  newBestTime: boolean;
}

/**
 * 把一次通关与旧纪录比较。步数与用时独立记录，因此可能只破其中一项。
 */
export function evaluateRun(
  previous: BestRecord | undefined,
  run: { moves: number; timeMs: number },
): RunEvaluation {
  const prev = previous ?? EMPTY_BEST;
  const moves = Math.max(0, Math.floor(run.moves));
  const timeMs = Math.max(0, Math.floor(run.timeMs));
  const newBestMoves = prev.bestMoves === null || moves < prev.bestMoves;
  const newBestTime = prev.bestTimeMs === null || timeMs < prev.bestTimeMs;
  return {
    record: {
      bestMoves: newBestMoves ? moves : prev.bestMoves,
      bestTimeMs: newBestTime ? timeMs : prev.bestTimeMs,
    },
    newBestMoves,
    newBestTime,
  };
}

/** 把毫秒格式化为 m:ss（超过一小时则为 h:mm:ss）。 */
export function formatTime(ms: number): string {
  const safe = typeof ms === 'number' && Number.isFinite(ms) ? Math.max(0, ms) : 0;
  const totalSeconds = Math.floor(safe / 1000);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  const pad = (value: number) => String(value).padStart(2, '0');
  return hours > 0 ? `${hours}:${pad(minutes)}:${pad(seconds)}` : `${minutes}:${pad(seconds)}`;
}
