/**
 * 拼图大师（jigsaw）纯规则引擎。
 *
 * 只负责拼图块排列、选中/交换、提示、计时与最佳纪录清洗；不触碰 DOM、存储或音频。
 * 棋盘是一维数组：`board[slot]` 是当前放在该格子里的图块编号；
 * 图块编号就是它在原画里的目标格子（`piece === slot` 即已归位），
 * 因此任意对换都能继续拼下去——不存在“拼不回去”的状态。
 */

export const DIFFICULTY_IDS = ['easy', 'normal', 'hard'] as const;
export type DifficultyId = (typeof DIFFICULTY_IDS)[number];

export interface DifficultyDef {
  id: DifficultyId;
  label: string;
  /** 棋盘边长（3 = 3×3 块）。 */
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

/** 每局可用的提示次数。 */
export const HINTS_PER_ROUND = 3;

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

function pieceTotal(size: number): number {
  return size * size;
}

/** 归位棋盘：[0, 1, 2, …, n²-1]。 */
export function createSolvedBoard(size: number): number[] {
  if (!isValidSize(size)) throw new Error(`size must be an integer >= 2, got ${size}`);
  return Array.from({ length: pieceTotal(size) }, (_, index) => index);
}

/** 棋盘是否恰好每块都在自己的目标格。 */
export function isSolved(board: readonly number[]): boolean {
  if (board.length < 4) return false;
  for (let index = 0; index < board.length; index += 1) {
    if (board[index] !== index) return false;
  }
  return true;
}

/** 棋盘是否是 size×size 的合法排列（0…n²-1 各出现一次）。 */
export function isValidBoard(board: readonly number[], size: number): boolean {
  if (!isValidSize(size)) return false;
  if (board.length !== pieceTotal(size)) return false;
  const seen = new Set<number>();
  for (const piece of board) {
    if (!Number.isInteger(piece) || piece < 0 || piece >= pieceTotal(size)) return false;
    if (seen.has(piece)) return false;
    seen.add(piece);
  }
  return true;
}

/** 已经在目标格里的图块数量。 */
export function countPlaced(board: readonly number[]): number {
  let placed = 0;
  for (let index = 0; index < board.length; index += 1) {
    if (board[index] === index) placed += 1;
  }
  return placed;
}

function countMisplaced(board: readonly number[]): number {
  return board.length - countPlaced(board);
}

/** 一张完全错位的确定性棋盘，用于随机洗牌退化时的兜底。 */
function rotatedBoard(size: number): number[] {
  const total = pieceTotal(size);
  return Array.from({ length: total }, (_, index) => (index + 1) % total);
}

/**
 * 生成一个合法、未完成、且至少错位 3 块的棋盘。
 *
 * 任意排列都可通过两两交换还原，所以不需要像滑块拼图那样修正奇偶性；
 * 只需拒绝“刚好洗回完成态”或“只错 1～2 块”的过于幸运的结果。
 * 注入 rng 即可复现（测试与调试用）。
 */
export function shuffleBoard(size: number, rng: () => number = Math.random): number[] {
  if (!isValidSize(size)) throw new Error(`size must be an integer >= 2, got ${size}`);
  const total = pieceTotal(size);
  const requiredMisplaced = Math.min(3, total - 1);
  for (let attempt = 0; attempt < 16; attempt += 1) {
    const board = createSolvedBoard(size);
    for (let index = total - 1; index > 0; index -= 1) {
      const raw = Math.floor(rng() * (index + 1));
      const swapIndex = Math.max(0, Math.min(index, Number.isFinite(raw) ? raw : index));
      const current = board[index]!;
      board[index] = board[swapIndex]!;
      board[swapIndex] = current;
    }
    if (countMisplaced(board) >= requiredMisplaced && !isSolved(board)) return board;
  }
  return rotatedBoard(size);
}

export type JigsawStatus = 'playing' | 'won';

export type NoopReason = 'paused' | 'won' | 'invalid';

/** 一次成功交换后的公共结果。 */
export interface SwapOutcome {
  /** 参与交换的两个格子。 */
  a: number;
  b: number;
  /** 已归位图块数量的净变化：交换两块可能 +2、+1、0、-1 或 -2。 */
  placedDelta: number;
  moves: number;
  won: boolean;
  elapsedMs: number;
}

export type SelectResult =
  | { kind: 'selected'; slot: number }
  | { kind: 'deselected'; slot: number }
  | ({ kind: 'swapped' } & SwapOutcome)
  | { kind: 'noop'; reason: NoopReason };

export interface HintOutcome extends SwapOutcome {
  hintsLeft: number;
}

export interface JigsawEngineOptions {
  difficulty?: DifficultyId;
  /** 随机源 [0, 1)，默认 Math.random；测试可注入。 */
  rng?: () => number;
  /** 指定初始棋盘（测试用）；必须是合法排列，否则抛错。 */
  initialBoard?: readonly number[];
}

/**
 * 拼图大师状态机。
 *
 * 规则：
 * - 点击第一块只做选中；再点同一块取消；点另一块则两块交换，步数 +1。
 * - 时钟在第一次成功交换（含提示）时启动。
 * - 每块都回到目标格即通关，计时停止。
 * - 提示会挑一块错位图块，把它和它该去的位置交换（至少归位 1 块），每局限 3 次。
 * - `pause(now)` / `resume(now)` 冻结计时并锁定操作。
 */
export class JigsawEngine {
  difficulty: DifficultyDef;
  board: number[];
  selected: number | null = null;
  moves = 0;
  hintsLeft = HINTS_PER_ROUND;
  status: JigsawStatus = 'playing';
  /** 每次重开 +1，供 UI 重置入场动画。 */
  round = 0;
  startedAt: number | null = null;
  endedAt: number | null = null;

  private readonly rng: () => number;
  private pausedAt: number | null = null;
  private pausedTotalMs = 0;

  constructor(options: JigsawEngineOptions = {}) {
    this.rng = options.rng ?? Math.random;
    this.difficulty = getDifficulty(options.difficulty ?? DEFAULT_DIFFICULTY);
    if (options.initialBoard) {
      if (!isValidBoard(options.initialBoard, this.difficulty.size)) {
        throw new Error('initialBoard is not a valid board for this difficulty');
      }
      this.board = [...options.initialBoard];
    } else {
      this.board = shuffleBoard(this.difficulty.size, this.rng);
    }
  }

  get size(): number {
    return this.difficulty.size;
  }

  get pieceCount(): number {
    return this.size * this.size;
  }

  get placedCount(): number {
    return countPlaced(this.board);
  }

  get solved(): boolean {
    return isSolved(this.board);
  }

  get paused(): boolean {
    return this.pausedAt !== null;
  }

  /** 某个格子里的图块是否已在自己的目标格。 */
  isPlaced(slot: number): boolean {
    return this.board[slot] === slot;
  }

  /**
   * 点击一个格子：第一次选中，第二次交换或取消。
   * 暂停、通关、非法下标都会安全地返回 noop。
   */
  select(slot: number, now: number): SelectResult {
    if (!Number.isInteger(slot) || slot < 0 || slot >= this.board.length) {
      return { kind: 'noop', reason: 'invalid' };
    }
    if (this.pausedAt !== null) return { kind: 'noop', reason: 'paused' };
    if (this.status === 'won') return { kind: 'noop', reason: 'won' };

    if (this.selected === null) {
      this.selected = slot;
      return { kind: 'selected', slot };
    }
    if (this.selected === slot) {
      this.selected = null;
      return { kind: 'deselected', slot };
    }

    const first = this.selected;
    this.selected = null;
    return { kind: 'swapped', ...this.swapSlots(first, slot, now) };
  }

  /**
   * 提示：把一块错位图块和它应在的格子交换，保证至少归位 1 块。
   * 提示同样计一步并启动时钟；次数用尽 / 暂停 / 已通关时返回 null。
   */
  hint(now: number): HintOutcome | null {
    if (this.pausedAt !== null) return null;
    if (this.status === 'won') return null;
    if (this.hintsLeft <= 0) return null;

    const misplaced: number[] = [];
    for (let slot = 0; slot < this.board.length; slot += 1) {
      if (this.board[slot] !== slot) misplaced.push(slot);
    }
    if (misplaced.length === 0) return null;

    const raw = Math.floor(this.rng() * misplaced.length);
    const pick = Math.max(0, Math.min(misplaced.length - 1, Number.isFinite(raw) ? raw : 0));
    const target = misplaced[pick]!;
    const source = this.board.indexOf(target);
    if (source === -1 || source === target) return null;

    this.hintsLeft -= 1;
    this.selected = null;
    return { ...this.swapSlots(source, target, now), hintsLeft: this.hintsLeft };
  }

  /** 重新打乱当前难度，清空步数、计时与提示次数。 */
  reset(): void {
    this.board = shuffleBoard(this.size, this.rng);
    this.selected = null;
    this.moves = 0;
    this.hintsLeft = HINTS_PER_ROUND;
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

  /** 冻结计时并锁定操作；暂停会清掉当前选中块。已暂停或已通关时返回 false。 */
  pause(now: number): boolean {
    if (this.pausedAt !== null || this.status === 'won') return false;
    this.selected = null;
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

  private swapSlots(a: number, b: number, now: number): SwapOutcome {
    const before = this.placedCount;
    const pieceA = this.board[a]!;
    const pieceB = this.board[b]!;
    this.board[a] = pieceB;
    this.board[b] = pieceA;
    this.moves += 1;
    if (this.startedAt === null) this.startedAt = now;

    const won = isSolved(this.board);
    if (won) {
      this.status = 'won';
      this.endedAt = now;
    }

    return {
      a,
      b,
      placedDelta: this.placedCount - before,
      moves: this.moves,
      won,
      elapsedMs: this.elapsed(now),
    };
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
