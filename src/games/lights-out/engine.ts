// 熄灯谜题（lights-out）纯规则引擎：翻灯十字规则、GF(2) 线性求解器、可注入随机源的盘面生成、
// 关卡序列、提示、撤销、计时、评分、最佳记录与持久化清洗。
// 只包含确定性纯函数与状态机，不触碰 DOM / 平台 API，可直接单测。

export type Cell = 0 | 1;
export type GridSize = 4 | 5 | 6;
export type DifficultyId = 'starter' | 'standard' | 'challenge';
export type GameStatus = 'playing' | 'won';
export type PuzzleMode = 'level' | 'random';
/** 可注入的随机源：返回 [0, 1) 区间内的数。 */
export type Rng = () => number;

export const GRID_SIZES: readonly GridSize[] = [4, 5, 6];
export const DEFAULT_SIZE: GridSize = 4;
export const DEFAULT_DIFFICULTY: DifficultyId = 'starter';
export const LEVEL_COUNT = 8;
export const MAX_UNDO = 512;
export const MAX_STORED_STEPS = 1_000_000;
export const MAX_STORED_TIME_MS = 1_000_000_000;
export const MAX_BEST_ENTRIES = 96;
export const MAX_HINTS = 1_000_000;

export function isValidSize(value: unknown): value is GridSize {
  return value === 4 || value === 5 || value === 6;
}

export function sanitizeSize(value: unknown): GridSize {
  return isValidSize(value) ? value : DEFAULT_SIZE;
}

export function isDifficultyId(value: unknown): value is DifficultyId {
  return value === 'starter' || value === 'standard' || value === 'challenge';
}

export function sanitizeDifficulty(value: unknown): DifficultyId {
  return isDifficultyId(value) ? value : DEFAULT_DIFFICULTY;
}

export function formatTime(ms: number): string {
  const totalSeconds = Math.max(0, Math.floor((Number.isFinite(ms) ? ms : 0) / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}

// ---------------------------------------------------------------------------
// 盘面表示与十字翻灯规则
// ---------------------------------------------------------------------------

/** 盘面按行优先存储，长度 size×size，1 = 亮灯，0 = 灭灯。 */
export function createEmptyBoard(size: GridSize = DEFAULT_SIZE): Cell[] {
  const safe = sanitizeSize(size);
  return new Array<Cell>(safe * safe).fill(0);
}

export function cloneBoard(board: readonly number[]): Cell[] {
  return board.map((value) => (value ? 1 : 0));
}

/** 严格校验盘面：数组长度必须为 size²，且每个元素只能是数字 0 或 1。 */
export function isValidBoard(board: unknown, size: GridSize): board is Cell[] {
  if (!isValidSize(size) || !Array.isArray(board)) return false;
  const total = size * size;
  if (board.length !== total) return false;
  for (let index = 0; index < total; index += 1) {
    const value: unknown = board[index];
    if (value !== 0 && value !== 1) return false;
  }
  return true;
}

/** 把未知输入清洗为合法盘面；不合法时返回 null（不做猜测性修复）。 */
export function parseBoard(value: unknown, size: GridSize): Cell[] | null {
  if (!isValidBoard(value, size)) return null;
  return value.slice();
}

export function boardsEqual(left: readonly number[], right: readonly number[]): boolean {
  if (left.length !== right.length) return false;
  for (let index = 0; index < left.length; index += 1) {
    if ((left[index] ? 1 : 0) !== (right[index] ? 1 : 0)) return false;
  }
  return true;
}

export function cellIndex(size: GridSize, row: number, col: number): number {
  return row * size + col;
}

export function rowOf(size: GridSize, index: number): number {
  return Math.floor(index / size);
}

export function colOf(size: GridSize, index: number): number {
  return index % size;
}

/** 十字影响范围：自身 + 上下左右相邻格（越界忽略），按行优先升序返回。 */
export function neighborsOf(size: GridSize, index: number): number[] {
  const safeSize = sanitizeSize(size);
  const total = safeSize * safeSize;
  if (!Number.isInteger(index) || index < 0 || index >= total) return [];
  const row = Math.floor(index / safeSize);
  const col = index % safeSize;
  const cells = [index];
  if (row > 0) cells.push(index - safeSize);
  if (row < safeSize - 1) cells.push(index + safeSize);
  if (col > 0) cells.push(index - 1);
  if (col < safeSize - 1) cells.push(index + 1);
  cells.sort((a, b) => a - b);
  return cells;
}

/** 返回在 index 处翻灯后的新盘面（纯函数）；输入非法时抛出 RangeError。 */
export function applyPress(board: readonly number[], size: GridSize, index: number): Cell[] {
  const safeSize = sanitizeSize(size);
  if (!isValidBoard(board, safeSize)) throw new RangeError('Invalid board');
  if (!Number.isInteger(index) || index < 0 || index >= safeSize * safeSize) {
    throw new RangeError('Invalid cell index');
  }
  const next = cloneBoard(board);
  for (const cell of neighborsOf(safeSize, index)) {
    next[cell] = next[cell] ? 0 : 1;
  }
  return next;
}

/** 依次按下若干格后的新盘面（纯函数）；遇到非法下标抛出 RangeError。 */
export function applyPresses(
  board: readonly number[],
  size: GridSize,
  indices: readonly number[],
): Cell[] {
  let current = cloneBoard(board);
  for (const index of indices) {
    current = applyPress(current, size, index);
  }
  return current;
}

/** 把 0/1 解向量转换为需要按下的格子下标列表（升序）。 */
export function solutionPresses(solution: readonly number[]): number[] {
  const presses: number[] = [];
  for (let index = 0; index < solution.length; index += 1) {
    if (solution[index]) presses.push(index);
  }
  return presses;
}

export function countLights(board: readonly number[]): number {
  let count = 0;
  for (const value of board) {
    if (value) count += 1;
  }
  return count;
}

export function isCleared(board: readonly number[]): boolean {
  return countLights(board) === 0;
}

// ---------------------------------------------------------------------------
// GF(2) 线性代数求解器（高斯消元 + 零空间枚举求最少步数解）
// ---------------------------------------------------------------------------

export interface SolveResult {
  solvable: boolean;
  /** 最少步数解（同权重时取字典序最小），无解时为 null。 */
  solution: Cell[] | null;
  /** 最少步数；无解时为 -1。 */
  steps: number;
  /** 解空间维数（自由变量个数）；有解时解的总数为 2^nullity。 */
  nullity: number;
  /** 解的总数；无解时为 0。 */
  solutionCount: number;
}

interface RrefResult {
  rows: Uint8Array[];
  pivotCols: number[];
  rank: number;
  consistent: boolean;
}

function buildAugmented(board: readonly number[], size: GridSize): Uint8Array[] {
  const total = size * size;
  const rows: Uint8Array[] = [];
  for (let row = 0; row < total; row += 1) {
    const line = new Uint8Array(total + 1);
    for (const col of neighborsOf(size, row)) line[col] = 1;
    line[total] = board[row] ? 1 : 0;
    rows.push(line);
  }
  return rows;
}

function reduceAugmented(board: readonly number[], size: GridSize): RrefResult {
  const total = size * size;
  const rows = buildAugmented(board, size);
  const pivotCols: number[] = [];
  let rank = 0;
  for (let col = 0; col < total && rank < rows.length; col += 1) {
    let pivot = -1;
    for (let row = rank; row < rows.length; row += 1) {
      if (rows[row]![col]) {
        pivot = row;
        break;
      }
    }
    if (pivot === -1) continue;
    if (pivot !== rank) {
      const temp = rows[rank]!;
      rows[rank] = rows[pivot]!;
      rows[pivot] = temp;
    }
    const pivotRow = rows[rank]!;
    for (let row = 0; row < rows.length; row += 1) {
      if (row === rank) continue;
      const target = rows[row]!;
      if (!target[col]) continue;
      for (let c = col; c <= total; c += 1) target[c] ^= pivotRow[c]!;
    }
    pivotCols.push(col);
    rank += 1;
  }
  let consistent = true;
  for (let row = rank; row < rows.length; row += 1) {
    if (rows[row]![total]) {
      consistent = false;
      break;
    }
  }
  return { rows, pivotCols, rank, consistent };
}

function vectorWeight(vector: readonly number[]): number {
  let weight = 0;
  for (const value of vector) {
    if (value) weight += 1;
  }
  return weight;
}

function lexicographicallySmaller(
  candidate: readonly number[],
  current: readonly number[],
): boolean {
  for (let index = 0; index < candidate.length; index += 1) {
    const a = candidate[index] ? 1 : 0;
    const b = current[index] ? 1 : 0;
    if (a !== b) return a < b;
  }
  return false;
}

/**
 * 求解熄灯谜题 Ax = b（GF(2)）：
 * - 先用高斯-约当消元把增广矩阵化为行最简形，判断有解性并得到一个特解；
 * - 再枚举零空间基向量的全部线性组合，取汉明权重最小的解作为最少步数解。
 * 4×4 零空间维数 4（16 个解）、5×5 维数 2（4 个解）、6×6 维数 0（唯一解）。
 */
export function solveBoard(board: readonly number[], size: GridSize): SolveResult {
  const safeSize = sanitizeSize(size);
  if (!isValidBoard(board, safeSize)) {
    return { solvable: false, solution: null, steps: -1, nullity: 0, solutionCount: 0 };
  }
  const total = safeSize * safeSize;
  const { rows, pivotCols, rank, consistent } = reduceAugmented(board, safeSize);
  const nullity = total - rank;
  if (!consistent) {
    return { solvable: false, solution: null, steps: -1, nullity, solutionCount: 0 };
  }

  const isPivot = new Array<boolean>(total).fill(false);
  for (const col of pivotCols) isPivot[col] = true;

  const particular = new Array<Cell>(total).fill(0);
  for (let row = 0; row < rank; row += 1) {
    particular[pivotCols[row]!] = rows[row]![total] ? 1 : 0;
  }

  const basis: Cell[][] = [];
  for (let free = 0; free < total; free += 1) {
    if (isPivot[free]) continue;
    const vector = new Array<Cell>(total).fill(0);
    vector[free] = 1;
    for (let row = 0; row < rank; row += 1) {
      vector[pivotCols[row]!] = rows[row]![free] ? 1 : 0;
    }
    basis.push(vector);
  }

  let best: Cell[] = particular;
  let bestWeight = vectorWeight(particular);
  // 4×4/5×5/6×6 的零空间维数最多为 4；上限保护避免异常输入拖慢枚举。
  if (nullity > 0 && nullity <= 14) {
    const combinations = 1 << nullity;
    const candidate = new Array<Cell>(total).fill(0);
    for (let mask = 1; mask < combinations; mask += 1) {
      for (let index = 0; index < total; index += 1) candidate[index] = particular[index]!;
      for (let bit = 0; bit < nullity; bit += 1) {
        if ((mask & (1 << bit)) === 0) continue;
        const vector = basis[bit]!;
        for (let index = 0; index < total; index += 1) candidate[index] ^= vector[index]!;
      }
      const weight = vectorWeight(candidate);
      if (
        weight < bestWeight ||
        (weight === bestWeight && lexicographicallySmaller(candidate, best))
      ) {
        best = candidate.slice();
        bestWeight = weight;
      }
    }
  }

  return {
    solvable: true,
    solution: best,
    steps: bestWeight,
    nullity,
    solutionCount: Math.pow(2, nullity),
  };
}

export function isSolvable(board: readonly number[], size: GridSize): boolean {
  return solveBoard(board, size).solvable;
}

// ---------------------------------------------------------------------------
// 盘面生成（可注入随机源）
// ---------------------------------------------------------------------------

/** mulberry32：小巧确定性的 32 位伪随机数发生器，返回 [0, 1)。 */
export function createRng(seed: number): Rng {
  let state = (Number.isFinite(seed) ? Math.floor(seed) : 0) >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function nextUnit(rng: Rng): number {
  const raw = rng();
  if (!Number.isFinite(raw)) return 0;
  if (raw <= 0) return 0;
  if (raw >= 1) return 0.9999999999999999;
  return raw;
}

/** 用部分 Fisher–Yates 洗牌从 total 个位置中不重复地抽取 count 个。 */
export function pickRandomIndices(total: number, count: number, rng: Rng): number[] {
  const safeTotal = Math.max(0, Math.floor(Number.isFinite(total) ? total : 0));
  const safeCount = Math.max(
    0,
    Math.min(safeTotal, Math.floor(Number.isFinite(count) ? count : 0)),
  );
  const pool = Array.from({ length: safeTotal }, (_, index) => index);
  const picked: number[] = [];
  for (let index = 0; index < safeCount; index += 1) {
    const offset = Math.floor(nextUnit(rng) * (safeTotal - index));
    const swap = index + Math.min(safeTotal - index - 1, Math.max(0, offset));
    const temp = pool[index]!;
    pool[index] = pool[swap]!;
    pool[swap] = temp;
    picked.push(pool[index]!);
  }
  return picked;
}

/**
 * 从全灭状态反向随机按下 count 个互不相同（不重复）的格子，得到必然有解的盘面。
 * 由于零空间的存在，实际最优步数可能小于 count，需要由求解器核验。
 */
export function generateBoard(size: GridSize, rng: Rng, pressCount: number): Cell[] {
  const safeSize = sanitizeSize(size);
  const presses = pickRandomIndices(safeSize * safeSize, pressCount, rng);
  return applyPresses(createEmptyBoard(safeSize), safeSize, presses);
}

export interface Puzzle {
  /** 唯一标识，同时作为最佳记录的键（如 `starter-1` 或 `random-5-...`）。 */
  id: string;
  size: GridSize;
  initialBoard: Cell[];
  /** 最少步数（GF(2) 求解器给出的最优值）。 */
  optimalSteps: number;
  /** 一组最少步数参考解（按格子下标升序排列）。 */
  optimalSolution: number[];
}

export interface GenerationSpec {
  size: GridSize;
  /** 反向随机按下的次数。 */
  pressCount: number;
  /** 允许的最少步数下限（含）。 */
  minSteps: number;
  /** 允许的最少步数上限（含）。 */
  maxSteps: number;
  /** 最多尝试次数，默认 400。 */
  maxAttempts?: number;
}

/** 用给定随机源反复生成候选盘面，直到最优步数落在 [minSteps, maxSteps] 内。 */
export function generatePuzzleFromRng(id: string, spec: GenerationSpec, rng: Rng): Puzzle | null {
  const size = sanitizeSize(spec.size);
  const total = size * size;
  const pressCount = Math.max(1, Math.min(total, Math.floor(spec.pressCount)));
  const minSteps = Math.max(1, Math.floor(spec.minSteps));
  const maxSteps = Math.max(minSteps, Math.min(total, Math.floor(spec.maxSteps)));
  const attempts = Math.max(1, Math.floor(spec.maxAttempts ?? 400));
  let fallback: Puzzle | null = null;
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    const board = generateBoard(size, rng, pressCount);
    if (isCleared(board)) continue;
    const solved = solveBoard(board, size);
    if (!solved.solvable || !solved.solution || solved.steps <= 0) continue;
    const puzzle: Puzzle = {
      id,
      size,
      initialBoard: board,
      optimalSteps: solved.steps,
      optimalSolution: solved.solution.slice(),
    };
    if (solved.steps >= minSteps && solved.steps <= maxSteps) return puzzle;
    if (
      !fallback ||
      Math.abs(solved.steps - minSteps) < Math.abs(fallback.optimalSteps - minSteps)
    ) {
      fallback = puzzle;
    }
  }
  return fallback;
}

/** 固定种子生成：相同 id、规格与种子总是得到相同盘面。 */
export function generatePuzzleFromSeed(id: string, spec: GenerationSpec, seed: number): Puzzle {
  const puzzle = generatePuzzleFromRng(id, spec, createRng(seed));
  if (!puzzle) throw new Error('Unable to generate a solvable Lights Out puzzle');
  return puzzle;
}

/** 由给定盘面构造谜题；非法、已全灭或无解时返回 null。 */
export function createPuzzle(id: string, size: GridSize, board: unknown): Puzzle | null {
  if (!isValidSize(size) || typeof id !== 'string' || id.length === 0) return null;
  const parsed = parseBoard(board, size);
  if (!parsed || isCleared(parsed)) return null;
  const solved = solveBoard(parsed, size);
  if (!solved.solvable || !solved.solution) return null;
  return {
    id,
    size,
    initialBoard: parsed,
    optimalSteps: solved.steps,
    optimalSolution: solved.solution.slice(),
  };
}

export function randomPuzzleId(size: GridSize, board: readonly number[]): string {
  const safeSize = sanitizeSize(size);
  const bits = isValidBoard(board, safeSize) ? board.join('') : '';
  return `random-${safeSize}-${bits}`;
}

// ---------------------------------------------------------------------------
// 难度与固定种子关卡序列
// ---------------------------------------------------------------------------

export interface DifficultyDef {
  id: DifficultyId;
  label: string;
  size: GridSize;
  blurb: string;
  levelCount: number;
}

export const DIFFICULTIES: readonly DifficultyDef[] = [
  { id: 'starter', label: '入门', size: 4, blurb: '4×4 十字翻灯热身', levelCount: LEVEL_COUNT },
  { id: 'standard', label: '标准', size: 5, blurb: '5×5 需要一点推演', levelCount: LEVEL_COUNT },
  { id: 'challenge', label: '挑战', size: 6, blurb: '6×6 深空电路烧脑', levelCount: LEVEL_COUNT },
];

export function getDifficulty(id: DifficultyId | string): DifficultyDef {
  for (const def of DIFFICULTIES) {
    if (def.id === id) return def;
  }
  return DIFFICULTIES[0]!;
}

export interface LevelSpec {
  seed: number;
  pressCount: number;
  minSteps: number;
  maxSteps: number;
}

// 每档 8 关固定种子：反向按下次数随关卡递增，最优步数下限逐关抬高，保证难度递增且可复现。
export const LEVEL_SPECS: Record<DifficultyId, readonly LevelSpec[]> = {
  starter: [
    { seed: 1101, pressCount: 3, minSteps: 3, maxSteps: 4 },
    { seed: 1102, pressCount: 4, minSteps: 4, maxSteps: 5 },
    { seed: 1103, pressCount: 5, minSteps: 4, maxSteps: 5 },
    { seed: 1104, pressCount: 5, minSteps: 5, maxSteps: 6 },
    { seed: 1105, pressCount: 6, minSteps: 5, maxSteps: 6 },
    { seed: 1106, pressCount: 6, minSteps: 6, maxSteps: 7 },
    { seed: 1107, pressCount: 7, minSteps: 6, maxSteps: 8 },
    { seed: 1203, pressCount: 7, minSteps: 7, maxSteps: 8 },
  ],
  standard: [
    { seed: 2101, pressCount: 5, minSteps: 4, maxSteps: 6 },
    { seed: 2102, pressCount: 6, minSteps: 5, maxSteps: 7 },
    { seed: 2103, pressCount: 7, minSteps: 6, maxSteps: 8 },
    { seed: 2104, pressCount: 8, minSteps: 7, maxSteps: 9 },
    { seed: 2105, pressCount: 9, minSteps: 8, maxSteps: 10 },
    { seed: 2106, pressCount: 10, minSteps: 9, maxSteps: 11 },
    { seed: 2107, pressCount: 11, minSteps: 10, maxSteps: 12 },
    { seed: 2108, pressCount: 12, minSteps: 11, maxSteps: 14 },
  ],
  challenge: [
    { seed: 3101, pressCount: 7, minSteps: 6, maxSteps: 8 },
    { seed: 3102, pressCount: 9, minSteps: 8, maxSteps: 10 },
    { seed: 3103, pressCount: 11, minSteps: 10, maxSteps: 12 },
    { seed: 3104, pressCount: 13, minSteps: 12, maxSteps: 14 },
    { seed: 3105, pressCount: 15, minSteps: 14, maxSteps: 16 },
    { seed: 3106, pressCount: 17, minSteps: 15, maxSteps: 18 },
    { seed: 3107, pressCount: 19, minSteps: 17, maxSteps: 20 },
    { seed: 3108, pressCount: 21, minSteps: 19, maxSteps: 24 },
  ],
};

export const RANDOM_SPECS: Record<DifficultyId, Omit<GenerationSpec, 'size'>> = {
  starter: { pressCount: 6, minSteps: 3, maxSteps: 9 },
  standard: { pressCount: 10, minSteps: 5, maxSteps: 16 },
  challenge: { pressCount: 15, minSteps: 8, maxSteps: 24 },
};

const levelCache = new Map<string, Puzzle>();

/** 取某难度第 index 关（0 起始，越界自动取模）；固定种子，结果确定。 */
export function getLevel(difficulty: DifficultyId | string, index: number): Puzzle {
  const def = getDifficulty(difficulty);
  const specs = LEVEL_SPECS[def.id];
  const safeIndex =
    ((Math.floor(Number.isFinite(index) ? index : 0) % specs.length) + specs.length) % specs.length;
  const cacheKey = `${def.id}:${safeIndex}`;
  const cached = levelCache.get(cacheKey);
  if (cached) return cached;
  const spec = specs[safeIndex]!;
  const puzzle = generatePuzzleFromSeed(
    `${def.id}-${safeIndex + 1}`,
    { ...spec, size: def.size },
    spec.seed,
  );
  levelCache.set(cacheKey, puzzle);
  return puzzle;
}

/** 用给定种子生成一道随机题（保证有解、非空盘面，id 由盘面签名决定）。 */
export function generateRandomPuzzle(difficulty: DifficultyId | string, seed: number): Puzzle {
  const def = getDifficulty(difficulty);
  const spec = RANDOM_SPECS[def.id];
  const generated = generatePuzzleFromRng('pending', { ...spec, size: def.size }, createRng(seed));
  if (!generated) throw new Error('Unable to generate a random Lights Out puzzle');
  const id = randomPuzzleId(def.size, generated.initialBoard);
  return { ...generated, id };
}

/** 从持久化进度重建谜题：固定关卡校验种子盘面，随机题由盘面签名重建。 */
export function puzzleFromProgress(saved: SavedProgress): Puzzle | null {
  if (saved.mode === 'level') {
    const level = getLevel(saved.difficulty, saved.levelIndex);
    if (level.id !== saved.puzzleId) return null;
    if (!boardsEqual(level.initialBoard, saved.initialBoard)) return null;
    return level;
  }
  const expectedId = randomPuzzleId(saved.size, saved.initialBoard);
  if (expectedId !== saved.puzzleId) return null;
  return createPuzzle(saved.puzzleId, saved.size, saved.initialBoard);
}

// ---------------------------------------------------------------------------
// 评分与最佳记录
// ---------------------------------------------------------------------------

export type Stars = 1 | 2 | 3;

/**
 * 步数评价：恰好最优步数且未用提示 → 3 星；步数不超过 最优 + max(2, ceil(最优/2)) → 2 星；其余 1 星。
 */
export function rateRun(steps: number, optimal: number, hintsUsed = 0): Stars {
  const safeSteps = Number.isFinite(steps)
    ? Math.max(0, Math.floor(steps))
    : Number.POSITIVE_INFINITY;
  const safeOptimal = Number.isFinite(optimal) ? Math.max(0, Math.floor(optimal)) : 0;
  const safeHints = Number.isFinite(hintsUsed) ? Math.max(0, Math.floor(hintsUsed)) : 0;
  if (safeSteps <= safeOptimal && safeHints === 0) return 3;
  if (safeSteps <= safeOptimal + Math.max(2, Math.ceil(safeOptimal * 0.5))) return 2;
  return 1;
}

export interface PuzzleRecord {
  bestSteps: number;
  bestTimeMs: number;
}

export type BestRecords = Partial<Record<string, PuzzleRecord>>;

const RECORD_KEY_RE = /^[a-z0-9][a-z0-9-]{0,79}$/;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** 清洗最佳记录：丢弃非法键与数值，保留最近的 MAX_BEST_ENTRIES 条。 */
export function sanitizeBestRecords(value: unknown): BestRecords {
  const result: BestRecords = {};
  if (!isPlainObject(value)) return result;
  const validKeys: string[] = [];
  for (const key of Object.keys(value)) {
    if (!RECORD_KEY_RE.test(key)) continue;
    const raw = value[key];
    if (!isPlainObject(raw)) continue;
    const steps = raw.bestSteps;
    const time = raw.bestTimeMs;
    if (
      typeof steps !== 'number' ||
      !Number.isInteger(steps) ||
      steps < 1 ||
      steps > MAX_STORED_STEPS
    ) {
      continue;
    }
    if (
      typeof time !== 'number' ||
      !Number.isFinite(time) ||
      time < 0 ||
      time > MAX_STORED_TIME_MS
    ) {
      continue;
    }
    validKeys.push(key);
  }
  for (const key of validKeys.slice(-MAX_BEST_ENTRIES)) {
    const raw = value[key] as Record<string, unknown>;
    result[key] = {
      bestSteps: raw.bestSteps as number,
      bestTimeMs: Math.floor(raw.bestTimeMs as number),
    };
  }
  return result;
}

export interface RecordEvaluation {
  records: BestRecords;
  record: PuzzleRecord;
  newSteps: boolean;
  newTime: boolean;
  isNew: boolean;
  previous: PuzzleRecord | null;
}

/** 比较一次通关与当前谜题的历史最佳：最少步数与最快用时分别刷新并合并保存。 */
export function evaluateRecord(
  previous: unknown,
  puzzleId: string,
  steps: number,
  timeMs: number,
  optimal: number,
): RecordEvaluation {
  const clean = sanitizeBestRecords(previous);
  const safeOptimal = Number.isFinite(optimal) ? Math.max(1, Math.floor(optimal)) : 1;
  const safeSteps = Math.max(safeOptimal, Math.floor(Number.isFinite(steps) ? steps : safeOptimal));
  const safeTime = Math.max(0, Math.floor(Number.isFinite(timeMs) ? timeMs : 0));
  const key = RECORD_KEY_RE.test(puzzleId) ? puzzleId : 'puzzle';
  const prev = clean[key] ?? null;
  const newSteps = prev === null || safeSteps < prev.bestSteps;
  const newTime = prev === null || safeTime < prev.bestTimeMs;
  const record: PuzzleRecord = {
    bestSteps: prev === null ? safeSteps : Math.min(prev.bestSteps, safeSteps),
    bestTimeMs: prev === null ? safeTime : Math.min(prev.bestTimeMs, safeTime),
  };
  const records: BestRecords = {};
  for (const [id, item] of Object.entries(clean)) {
    if (id !== key && item) records[id] = item;
  }
  records[key] = record;
  const keys = Object.keys(records);
  while (keys.length > MAX_BEST_ENTRIES) {
    const oldest = keys.shift();
    if (oldest) delete records[oldest];
  }
  return {
    records,
    record,
    newSteps,
    newTime,
    isNew: newSteps || newTime,
    previous: prev,
  };
}

// ---------------------------------------------------------------------------
// 设置与进度清洗
// ---------------------------------------------------------------------------

export interface LightsOutSettings {
  /** 提示时直接翻转高亮格（关闭时只高亮引导）。 */
  autoHint: boolean;
}

export const DEFAULT_SETTINGS: LightsOutSettings = { autoHint: false };

export function sanitizeSettings(value: unknown): LightsOutSettings {
  if (!isPlainObject(value)) return { ...DEFAULT_SETTINGS };
  return {
    autoHint: typeof value.autoHint === 'boolean' ? value.autoHint : DEFAULT_SETTINGS.autoHint,
  };
}

export interface EngineProgress {
  puzzleId: string;
  size: GridSize;
  initialBoard: Cell[];
  board: Cell[];
  steps: number;
  hintsUsed: number;
  elapsedMs: number;
  started: boolean;
  cursor: number;
}

export interface SavedProgress extends EngineProgress {
  version: 1;
  difficulty: DifficultyId;
  mode: PuzzleMode;
  levelIndex: number;
}

/** 清洗持久化进度：结构、数值范围、难度与尺寸一致性、盘面有解且未全灭；不合法返回 null。 */
export function sanitizeProgress(value: unknown): SavedProgress | null {
  if (!isPlainObject(value)) return null;
  if (value.version !== 1) return null;
  if (!isDifficultyId(value.difficulty)) return null;
  const difficulty = value.difficulty;
  const mode = value.mode;
  if (mode !== 'level' && mode !== 'random') return null;
  const levelIndex = value.levelIndex;
  if (
    typeof levelIndex !== 'number' ||
    !Number.isInteger(levelIndex) ||
    levelIndex < 0 ||
    levelIndex >= LEVEL_COUNT
  ) {
    return null;
  }
  const def = getDifficulty(difficulty);
  const size = value.size;
  if (!isValidSize(size) || size !== def.size) return null;
  const total = size * size;

  const puzzleId = value.puzzleId;
  if (typeof puzzleId !== 'string' || !RECORD_KEY_RE.test(puzzleId)) return null;
  if (mode === 'level' && puzzleId !== `${difficulty}-${levelIndex + 1}`) return null;

  const initialBoard = parseBoard(value.initialBoard, size);
  const board = parseBoard(value.board, size);
  if (!initialBoard || !board) return null;
  if (isCleared(initialBoard) || isCleared(board)) return null;
  if (mode === 'random' && puzzleId !== randomPuzzleId(size, initialBoard)) return null;
  if (!isSolvable(initialBoard, size) || !isSolvable(board, size)) return null;

  const steps = value.steps;
  if (
    typeof steps !== 'number' ||
    !Number.isInteger(steps) ||
    steps < 0 ||
    steps > MAX_STORED_STEPS
  ) {
    return null;
  }
  if (steps === 0 && !boardsEqual(initialBoard, board)) return null;

  const hintsUsed = value.hintsUsed;
  if (
    typeof hintsUsed !== 'number' ||
    !Number.isInteger(hintsUsed) ||
    hintsUsed < 0 ||
    hintsUsed > MAX_HINTS
  ) {
    return null;
  }

  if (typeof value.started !== 'boolean') return null;
  const started = value.started;
  const rawElapsed = value.elapsedMs;
  if (
    typeof rawElapsed !== 'number' ||
    !Number.isFinite(rawElapsed) ||
    rawElapsed < 0 ||
    rawElapsed > MAX_STORED_TIME_MS
  ) {
    return null;
  }
  const elapsedMs = started ? Math.floor(rawElapsed) : 0;

  const cursor = value.cursor;
  if (typeof cursor !== 'number' || !Number.isInteger(cursor) || cursor < 0 || cursor >= total) {
    return null;
  }

  return {
    version: 1,
    difficulty,
    mode,
    levelIndex,
    puzzleId,
    size,
    initialBoard,
    board,
    steps,
    hintsUsed,
    elapsedMs,
    started,
    cursor,
  };
}

// ---------------------------------------------------------------------------
// 单局状态机
// ---------------------------------------------------------------------------

export interface HintResult {
  /** 建议翻转的格子下标（最少步数参考解中的一格）。 */
  index: number;
  /** 当前局面到全灭的最少剩余步数。 */
  remaining: number;
  /** 当前局面的最少步数参考解。 */
  solution: number[];
}

export type PressOutcome =
  | { kind: 'ignored' }
  | {
      kind: 'pressed';
      index: number;
      /** 被翻转的十字范围（含自身），按行优先升序。 */
      toggled: number[];
      lights: number;
      won: boolean;
      steps: number;
    };

interface UndoEntry {
  board: Cell[];
  steps: number;
  hintsUsed: number;
}

/**
 * 熄灯谜题单局状态机：翻灯、撤销、提示、键盘光标、首次翻灯起表与暂停冻结。
 * 所有会改变局面的入口都返回明确结果，非法/暂停/已过关操作不改变状态。
 */
export class LightsOutEngine {
  readonly puzzle: Puzzle;
  readonly size: GridSize;
  board: Cell[];
  steps = 0;
  hintsUsed = 0;
  status: GameStatus = 'playing';
  cursor = 0;
  hintIndex: number | null = null;

  private undoStack: UndoEntry[] = [];
  private accumulatedMs = 0;
  private runningSince: number | null = null;
  private hasStarted = false;
  private pausedFlag = false;

  constructor(puzzle: Puzzle) {
    if (!puzzle || !isValidSize(puzzle.size)) throw new Error('Invalid Lights Out puzzle');
    const size = puzzle.size;
    const initialBoard = parseBoard(puzzle.initialBoard, size);
    if (!initialBoard || isCleared(initialBoard)) throw new Error('Invalid Lights Out board');
    const solved = solveBoard(initialBoard, size);
    if (!solved.solvable || !solved.solution || solved.steps <= 0) {
      throw new Error('Lights Out puzzle must be solvable');
    }
    this.puzzle = {
      id: puzzle.id,
      size,
      initialBoard,
      optimalSteps: solved.steps,
      optimalSolution: solved.solution.slice(),
    };
    this.size = size;
    this.board = initialBoard.slice();
  }

  get total(): number {
    return this.size * this.size;
  }

  get optimalSteps(): number {
    return this.puzzle.optimalSteps;
  }

  get canUndo(): boolean {
    return this.status === 'playing' && !this.pausedFlag && this.undoStack.length > 0;
  }

  get paused(): boolean {
    return this.pausedFlag;
  }

  get started(): boolean {
    return this.hasStarted;
  }

  get lights(): number {
    return countLights(this.board);
  }

  reset(): void {
    this.board = this.puzzle.initialBoard.slice();
    this.steps = 0;
    this.hintsUsed = 0;
    this.status = 'playing';
    this.cursor = 0;
    this.hintIndex = null;
    this.undoStack = [];
    this.accumulatedMs = 0;
    this.runningSince = null;
    this.hasStarted = false;
  }

  elapsed(now: number): number {
    const safeNow = Number.isFinite(now) ? now : 0;
    let ms = this.accumulatedMs;
    if (this.runningSince !== null) ms += Math.max(0, safeNow - this.runningSince);
    return Math.max(0, Math.floor(ms));
  }

  pause(now: number): void {
    if (this.pausedFlag) return;
    if (this.runningSince !== null) {
      const safeNow = Number.isFinite(now) ? now : 0;
      this.accumulatedMs += Math.max(0, safeNow - this.runningSince);
      this.runningSince = null;
    }
    this.pausedFlag = true;
  }

  resume(now: number): void {
    if (!this.pausedFlag) return;
    this.pausedFlag = false;
    if (this.status === 'playing' && this.hasStarted && this.runningSince === null) {
      this.runningSince = Number.isFinite(now) ? now : 0;
    }
  }

  setCursor(index: number): boolean {
    if (this.status !== 'playing' || this.pausedFlag) return false;
    if (!Number.isInteger(index) || index < 0 || index >= this.total) return false;
    if (this.cursor === index) return false;
    this.cursor = index;
    return true;
  }

  moveCursor(dRow: number, dCol: number): boolean {
    if (this.status !== 'playing' || this.pausedFlag) return false;
    if (!Number.isFinite(dRow) || !Number.isFinite(dCol)) return false;
    const row = Math.floor(this.cursor / this.size);
    const col = this.cursor % this.size;
    const nextRow = Math.min(this.size - 1, Math.max(0, row + Math.trunc(dRow)));
    const nextCol = Math.min(this.size - 1, Math.max(0, col + Math.trunc(dCol)));
    const next = nextRow * this.size + nextCol;
    if (next === this.cursor) return false;
    this.cursor = next;
    return true;
  }

  /** 翻转 index 处的十字范围；暂停、已过关或下标非法时返回 ignored。 */
  press(index: number, now: number): PressOutcome {
    if (this.status !== 'playing' || this.pausedFlag) return { kind: 'ignored' };
    if (!Number.isInteger(index) || index < 0 || index >= this.total) return { kind: 'ignored' };

    this.undoStack.push({
      board: this.board.slice(),
      steps: this.steps,
      hintsUsed: this.hintsUsed,
    });
    if (this.undoStack.length > MAX_UNDO) this.undoStack.shift();

    const toggled = neighborsOf(this.size, index);
    const next = this.board.slice();
    for (const cell of toggled) next[cell] = next[cell] ? 0 : 1;
    this.board = next;
    this.steps += 1;
    this.cursor = index;
    this.hintIndex = null;

    const safeNow = Number.isFinite(now) ? now : 0;
    if (!this.hasStarted) {
      this.hasStarted = true;
      this.accumulatedMs = 0;
      this.runningSince = safeNow;
    } else if (this.runningSince === null) {
      this.runningSince = safeNow;
    }

    const lights = countLights(this.board);
    let won = false;
    if (lights === 0) {
      won = true;
      if (this.runningSince !== null) {
        this.accumulatedMs += Math.max(0, safeNow - this.runningSince);
        this.runningSince = null;
      }
      this.status = 'won';
      this.hintIndex = null;
    }

    return { kind: 'pressed', index, toggled, lights, won, steps: this.steps };
  }

  undo(): boolean {
    if (this.status !== 'playing' || this.pausedFlag) return false;
    const entry = this.undoStack.pop();
    if (!entry) return false;
    this.board = entry.board;
    this.steps = entry.steps;
    this.hintsUsed = entry.hintsUsed;
    this.hintIndex = null;
    return true;
  }

  /** 计算当前局面的最少步数参考解，高亮其中一格并累计提示次数。 */
  hint(): HintResult | null {
    if (this.status !== 'playing' || this.pausedFlag) return null;
    const solved = solveBoard(this.board, this.size);
    if (!solved.solvable || !solved.solution || solved.steps <= 0) return null;
    this.hintsUsed += 1;
    const index = solved.solution.indexOf(1);
    if (index < 0) return null;
    this.hintIndex = index;
    this.cursor = index;
    return { index, remaining: solved.steps, solution: solved.solution.slice() };
  }

  /** 导出可持久化的进度快照（不含 UI 层的难度 / 模式 / 关卡号）。 */
  progress(now: number): EngineProgress {
    return {
      puzzleId: this.puzzle.id,
      size: this.size,
      initialBoard: this.puzzle.initialBoard.slice(),
      board: this.board.slice(),
      steps: this.steps,
      hintsUsed: this.hintsUsed,
      elapsedMs: this.elapsed(now),
      started: this.hasStarted,
      cursor: this.cursor,
    };
  }

  /** 从持久化进度恢复；数据损坏或与当前谜题不匹配时返回 false 且不修改状态。 */
  restore(value: unknown, now: number): boolean {
    const saved = sanitizeProgress(value);
    if (!saved) return false;
    if (saved.size !== this.size || saved.puzzleId !== this.puzzle.id) return false;
    if (!boardsEqual(saved.initialBoard, this.puzzle.initialBoard)) return false;
    this.board = saved.board.slice();
    this.steps = saved.steps;
    this.hintsUsed = saved.hintsUsed;
    this.cursor = saved.cursor;
    this.hintIndex = null;
    this.undoStack = [];
    this.status = 'playing';
    this.accumulatedMs = saved.elapsedMs;
    this.hasStarted = saved.started;
    this.runningSince = saved.started ? (Number.isFinite(now) ? now : 0) : null;
    this.pausedFlag = false;
    return true;
  }
}
