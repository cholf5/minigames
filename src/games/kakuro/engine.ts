// 数和（kakuro）纯规则引擎：段提取、线索校验、求解器、确定性生成器、状态机与持久化清洗。
// 只包含确定性纯函数与可注入随机源，不触碰 DOM / 平台 API，可直接单测。

export const DIFFICULTY_IDS = ['easy', 'standard', 'hard'] as const;
export type DifficultyId = (typeof DIFFICULTY_IDS)[number];

export interface DifficultyDef {
  id: DifficultyId;
  label: string;
  size: number;
  blurb: string;
}

export const DIFFICULTIES: readonly DifficultyDef[] = [
  { id: 'easy', label: '入门', size: 5, blurb: '5×5 数字盘 · 短段热身' },
  { id: 'standard', label: '标准', size: 6, blurb: '6×6 交叉和 · 步步推演' },
  { id: 'hard', label: '挑战', size: 7, blurb: '7×7 大数盘 · 极限推演' },
];

const DIFFICULTY_BY_ID: ReadonlyMap<DifficultyId, DifficultyDef> = new Map(
  DIFFICULTIES.map((difficulty) => [difficulty.id, difficulty]),
);

export const DEFAULT_DIFFICULTY: DifficultyId = 'easy';

export const MIN_DIGIT = 1;
export const MAX_DIGIT = 9;
/** Bitmask covering digits 1..9 (bit d-1 stands for digit d). */
export const FULL_DIGIT_MASK = 0x1ff;
const MAX_CLUE = 45;

export function isDifficultyId(value: unknown): value is DifficultyId {
  return typeof value === 'string' && DIFFICULTY_BY_ID.has(value as DifficultyId);
}

export function getDifficulty(id: DifficultyId): DifficultyDef {
  const difficulty = DIFFICULTY_BY_ID.get(id);
  if (!difficulty) throw new Error(`Unknown difficulty: ${id}`);
  return difficulty;
}

/** Persistence-safe difficulty (falls back to the default for unknown stored values). */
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
// Seeded PRNG
// ---------------------------------------------------------------------------

export function normalizeSeed(seed: number): number {
  if (!Number.isFinite(seed)) return 0x9e3779b9;
  return Math.floor(seed) >>> 0;
}

/** Deterministic mulberry32 generator returning floats in [0, 1). */
export function createRng(seed: number): () => number {
  let state = normalizeSeed(seed);
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function randInt(rng: () => number, maxExclusive: number): number {
  if (maxExclusive <= 1) return 0;
  const value = Math.floor(rng() * maxExclusive);
  if (!(value >= 0)) return 0;
  return value >= maxExclusive ? maxExclusive - 1 : value;
}

function shuffle<T>(items: T[], rng: () => number): T[] {
  for (let index = items.length - 1; index > 0; index -= 1) {
    const swap = randInt(rng, index + 1);
    const temp = items[index]!;
    items[index] = items[swap]!;
    items[swap] = temp;
  }
  return items;
}

// ---------------------------------------------------------------------------
// Puzzle model, segments & clues
// ---------------------------------------------------------------------------

export type GameStatus = 'playing' | 'won';

export type SegmentDirection = 'across' | 'down';

export const SEGMENT_DIRECTIONS: readonly SegmentDirection[] = ['across', 'down'];

/**
 * Everything the solver needs: the grid layout (`'#'` = black clue cell, `'.'` = white
 * digit cell) and the clue arrays indexed by cell (0 = no clue in that direction).
 */
export interface PuzzleSpec {
  size: number;
  layout: string[];
  /** Across (横向) clue for a black clue cell, 0 when it starts no across segment. */
  across: number[];
  /** Down (纵向) clue for a black clue cell, 0 when it starts no down segment. */
  down: number[];
}

export interface Puzzle extends PuzzleSpec {
  id: string;
  difficulty: DifficultyId;
  /** Row-major solution: 0 on black cells, 1..9 on white cells. */
  solution: number[];
}

export interface Segment {
  id: number;
  direction: SegmentDirection;
  /** White cell indices in reading order (left→right or top→bottom). */
  cells: number[];
  /** Black clue cell index, or -1 when the run touches the border without a clue cell. */
  clueCell: number;
  /** Target sum of the segment (0 when the clue is missing). */
  clue: number;
}

export function minSegmentSum(length: number): number {
  if (!Number.isInteger(length) || length < 1 || length > MAX_DIGIT) return 0;
  return (length * (length + 1)) / 2;
}

export function maxSegmentSum(length: number): number {
  if (!Number.isInteger(length) || length < 1 || length > MAX_DIGIT) return 0;
  return (length * (2 * MAX_DIGIT - length + 1)) / 2;
}

export function isClueFeasible(length: number, clue: number): boolean {
  if (!Number.isInteger(length) || length < 2 || length > MAX_DIGIT) return false;
  if (!Number.isInteger(clue)) return false;
  return clue >= minSegmentSum(length) && clue <= maxSegmentSum(length);
}

/** True when the layout marks `index` as a white digit cell. */
export function isWhiteCell(spec: Pick<PuzzleSpec, 'size' | 'layout'>, index: number): boolean {
  if (!Number.isInteger(index) || index < 0 || index >= spec.size * spec.size) return false;
  const row = spec.layout[Math.floor(index / spec.size)];
  return typeof row === 'string' && row[index % spec.size] === '.';
}

/** White cell indices in row-major order. */
export function whiteCellsOf(spec: Pick<PuzzleSpec, 'size' | 'layout'>): number[] {
  const cells: number[] = [];
  const total = spec.size * spec.size;
  for (let index = 0; index < total; index += 1) {
    if (isWhiteCell(spec, index)) cells.push(index);
  }
  return cells;
}

/**
 * Extracts every maximal run of white cells (across, then down). Single-cell runs are
 * included so validation can flag them; callers of a validated puzzle only see runs ≥ 2.
 */
export function extractSegments(
  spec: Pick<PuzzleSpec, 'size' | 'layout' | 'across' | 'down'>,
): Segment[] {
  const segments: Segment[] = [];
  const size = spec.size;
  if (!Number.isInteger(size) || size < 1) return segments;
  const { layout, across, down } = spec;
  if (!Array.isArray(layout) || layout.length !== size) return segments;
  for (let row = 0; row < size; row += 1) {
    if (typeof layout[row] !== 'string' || layout[row]!.length !== size) return segments;
  }
  const white = (row: number, col: number): boolean => layout[row]![col] === '.';
  const safeClue = (source: unknown, index: number): number => {
    if (!Array.isArray(source) || index < 0) return 0;
    const value = source[index];
    return typeof value === 'number' && Number.isInteger(value) ? value : 0;
  };

  for (let row = 0; row < size; row += 1) {
    let col = 0;
    while (col < size) {
      if (!white(row, col)) {
        col += 1;
        continue;
      }
      const start = col;
      while (col < size && white(row, col)) col += 1;
      const cells: number[] = [];
      for (let k = start; k < col; k += 1) cells.push(row * size + k);
      const clueCell = start > 0 ? row * size + start - 1 : -1;
      segments.push({
        id: segments.length,
        direction: 'across',
        cells,
        clueCell,
        clue: clueCell >= 0 ? safeClue(across, clueCell) : 0,
      });
    }
  }
  for (let col = 0; col < size; col += 1) {
    let row = 0;
    while (row < size) {
      if (!white(row, col)) {
        row += 1;
        continue;
      }
      const start = row;
      while (row < size && white(row, col)) row += 1;
      const cells: number[] = [];
      for (let k = start; k < row; k += 1) cells.push(k * size + col);
      const clueCell = start > 0 ? (start - 1) * size + col : -1;
      segments.push({
        id: segments.length,
        direction: 'down',
        cells,
        clueCell,
        clue: clueCell >= 0 ? safeClue(down, clueCell) : 0,
      });
    }
  }
  return segments;
}

/** For every cell, the ids of the segments it belongs to (at most one across + one down). */
export function buildCellSegments(segments: readonly Segment[], total: number): number[][] {
  const result: number[][] = Array.from({ length: total }, () => []);
  for (const segment of segments) {
    for (const cell of segment.cells) {
      if (cell >= 0 && cell < total) result[cell]!.push(segment.id);
    }
  }
  return result;
}

export interface SpecAnalysis {
  size: number;
  total: number;
  segments: Segment[];
  whiteCells: number[];
  errors: string[];
}

/** Structural analysis shared by validation, solver and generator. */
export function analyzeSpec(spec: PuzzleSpec): SpecAnalysis {
  const errors: string[] = [];
  const empty: SpecAnalysis = { size: 0, total: 0, segments: [], whiteCells: [], errors };
  if (!spec || typeof spec !== 'object') {
    errors.push('puzzle is not an object');
    return empty;
  }
  const size = spec.size;
  if (!Number.isInteger(size) || size < 3 || size > 9) {
    errors.push(`unsupported size: ${String(size)}`);
    return empty;
  }
  const total = size * size;
  const layout = spec.layout;
  let layoutValid = true;
  if (!Array.isArray(layout) || layout.length !== size) {
    errors.push(`layout must have ${size} rows`);
    layoutValid = false;
  } else {
    for (let row = 0; row < size; row += 1) {
      const line = layout[row];
      if (typeof line !== 'string' || line.length !== size || !/^[#.]+$/.test(line)) {
        errors.push(`layout row ${row} must be a ${size}-character string of # and .`);
        layoutValid = false;
        break;
      }
    }
  }
  const acrossOk = Array.isArray(spec.across) && spec.across.length === total;
  const downOk = Array.isArray(spec.down) && spec.down.length === total;
  if (!acrossOk) errors.push(`across must have ${total} entries`);
  if (!downOk) errors.push(`down must have ${total} entries`);
  if (!layoutValid || !acrossOk || !downOk) {
    return { size, total, segments: [], whiteCells: [], errors };
  }
  for (const source of [spec.across, spec.down]) {
    for (const value of source) {
      if (!Number.isInteger(value) || value < 0 || value > MAX_CLUE) {
        errors.push('clues must be integers between 0 and 45');
        layoutValid = false;
        break;
      }
    }
  }
  const playableLayout = layoutValid;
  const segments = extractSegments(spec);
  const whiteCells: number[] = [];
  for (let index = 0; index < total; index += 1) {
    const row = Math.floor(index / size);
    const col = index % size;
    if (layout[row]![col] === '.') whiteCells.push(index);
  }
  if (whiteCells.length === 0) errors.push('puzzle has no white cells');
  if (!playableLayout) {
    return { size, total, segments, whiteCells, errors };
  }

  const usedAcross = new Set<number>();
  const usedDown = new Set<number>();
  for (const segment of segments) {
    const { direction, cells, clueCell, clue } = segment;
    const label = `${direction} segment at cell ${cells[0]}`;
    if (cells.length < 2) {
      errors.push(`${label} is shorter than 2 cells`);
      continue;
    }
    if (cells.length > MAX_DIGIT) {
      errors.push(`${label} is longer than 9 cells`);
      continue;
    }
    if (clueCell < 0 || layout[Math.floor(clueCell / size)]![clueCell % size] !== '#') {
      errors.push(`${label} has no black clue cell before it`);
      continue;
    }
    if (clue <= 0) {
      errors.push(`${label} is missing its clue`);
      continue;
    }
    if (!isClueFeasible(cells.length, clue)) {
      errors.push(`${label} has infeasible clue ${clue} for length ${cells.length}`);
    }
    if (direction === 'across') usedAcross.add(clueCell);
    else usedDown.add(clueCell);
  }
  for (let index = 0; index < total; index += 1) {
    if (spec.across[index]! !== 0 && !usedAcross.has(index)) {
      errors.push(`across clue at cell ${index} starts no segment`);
    }
    if (spec.down[index]! !== 0 && !usedDown.has(index)) {
      errors.push(`down clue at cell ${index} starts no segment`);
    }
  }
  return { size, total, segments, whiteCells, errors };
}

/** Validates layout, clues and the stored solution (digit ranges, sums, no repeats). */
export function validatePuzzle(puzzle: Puzzle): string[] {
  if (!puzzle || typeof puzzle !== 'object') return ['puzzle is not an object'];
  const errors: string[] = [];
  if (typeof puzzle.id !== 'string' || puzzle.id.trim().length === 0) {
    errors.push('missing puzzle id');
  }
  if (!isDifficultyId(puzzle.difficulty)) {
    errors.push('unknown difficulty');
    return errors;
  }
  if (puzzle.size !== getDifficulty(puzzle.difficulty).size) {
    errors.push('size does not match difficulty');
  }
  const analysis = analyzeSpec(puzzle);
  errors.push(...analysis.errors);
  const total = analysis.total;
  if (total > 0) {
    if (!Array.isArray(puzzle.solution) || puzzle.solution.length !== total) {
      errors.push(`solution must have ${total} entries`);
    } else if (analysis.whiteCells.length > 0 && analysis.errors.length === 0) {
      const solution = puzzle.solution;
      const whiteSet = new Set(analysis.whiteCells);
      let valuesOk = true;
      for (let index = 0; index < total; index += 1) {
        const value = solution[index]!;
        if (!Number.isInteger(value)) {
          errors.push('solution contains a non-integer value');
          valuesOk = false;
          break;
        }
        if (whiteSet.has(index)) {
          if (value < MIN_DIGIT || value > MAX_DIGIT) {
            errors.push(`solution cell ${index} is out of range`);
            valuesOk = false;
            break;
          }
        } else if (value !== 0) {
          errors.push(`solution black cell ${index} must be 0`);
          valuesOk = false;
          break;
        }
      }
      if (!valuesOk) return errors;
      for (const segment of analysis.segments) {
        if (segment.cells.length < 2 || segment.clue <= 0) continue;
        let mask = 0;
        let sum = 0;
        let ok = true;
        for (const cell of segment.cells) {
          const value = solution[cell]!;
          if (!Number.isInteger(value) || value < MIN_DIGIT || value > MAX_DIGIT) {
            ok = false;
            break;
          }
          const bit = 1 << (value - 1);
          if ((mask & bit) !== 0) {
            errors.push(`${segment.direction} segment at cell ${segment.cells[0]} repeats a digit`);
            ok = false;
            break;
          }
          mask |= bit;
          sum += value;
        }
        if (ok && sum !== segment.clue) {
          errors.push(
            `${segment.direction} segment at cell ${segment.cells[0]} sums to ${sum}, expected ${segment.clue}`,
          );
        }
      }
    }
  }
  return errors;
}

function checkSolved(
  segments: readonly Segment[],
  whiteCells: readonly number[],
  total: number,
  values: ArrayLike<number>,
): boolean {
  if (!values || values.length !== total) return false;
  for (const cell of whiteCells) {
    const value = values[cell]!;
    if (!Number.isInteger(value) || value < MIN_DIGIT || value > MAX_DIGIT) return false;
  }
  for (const segment of segments) {
    if (segment.clue <= 0 || segment.cells.length < 2) return false;
    let mask = 0;
    let sum = 0;
    for (const cell of segment.cells) {
      const value = values[cell]!;
      const bit = 1 << (value - 1);
      if ((mask & bit) !== 0) return false;
      mask |= bit;
      sum += value;
    }
    if (sum !== segment.clue) return false;
  }
  return true;
}

/** True when every white cell is filled and every segment meets its clue without repeats. */
export function isSolved(spec: PuzzleSpec, values: ArrayLike<number>): boolean {
  const analysis = analyzeSpec(spec);
  if (analysis.errors.length > 0) return false;
  return checkSolved(analysis.segments, analysis.whiteCells, analysis.total, values);
}

function conflictsFromSegments(
  segments: readonly Segment[],
  total: number,
  values: ArrayLike<number>,
): boolean[] {
  const conflicts = new Array<boolean>(total).fill(false);
  if (!values || values.length !== total) return conflicts;
  for (const segment of segments) {
    for (let a = 0; a < segment.cells.length; a += 1) {
      const cellA = segment.cells[a]!;
      const valueA = values[cellA]!;
      if (valueA < MIN_DIGIT || valueA > MAX_DIGIT) continue;
      for (let b = a + 1; b < segment.cells.length; b += 1) {
        const cellB = segment.cells[b]!;
        if (values[cellB] === valueA) {
          conflicts[cellA] = true;
          conflicts[cellB] = true;
        }
      }
    }
  }
  return conflicts;
}

/** Marks every white cell that repeats a digit inside one of its segments. */
export function findConflicts(spec: PuzzleSpec, values: ArrayLike<number>): boolean[] {
  const size = spec && Number.isInteger(spec.size) && spec.size > 0 ? spec.size : 0;
  const total = size * size;
  if (total === 0) return [];
  return conflictsFromSegments(extractSegments(spec), total, values);
}

export interface SegmentStatus {
  id: number;
  direction: SegmentDirection;
  clue: number;
  /** Sum of the digits currently entered in the segment. */
  sum: number;
  /** Number of filled cells in the segment. */
  filled: number;
  length: number;
  complete: boolean;
  /** The segment repeats a digit. */
  duplicate: boolean;
  /** The running sum already exceeds the clue (or equals it with empty cells left). */
  exceeded: boolean;
  /** Even the best/worst remaining digits cannot make the segment land on its clue. */
  unreachable: boolean;
  /** Complete, distinct digits and sum equals clue. */
  satisfied: boolean;
  /** Duplicate, exceeded, unreachable, or complete with the wrong sum. */
  violated: boolean;
}

function statusesFromSegments(
  segments: readonly Segment[],
  values: ArrayLike<number>,
): SegmentStatus[] {
  return segments.map((segment) => {
    const length = segment.cells.length;
    const clue = segment.clue;
    let mask = 0;
    let sum = 0;
    let filled = 0;
    let duplicate = false;
    for (const cell of segment.cells) {
      const value = values[cell] ?? 0;
      if (value >= MIN_DIGIT && value <= MAX_DIGIT) {
        const bit = 1 << (value - 1);
        if ((mask & bit) !== 0) duplicate = true;
        mask |= bit;
        sum += value;
        filled += 1;
      }
    }
    const complete = filled === length;
    const remaining = length - filled;
    const exceeded = sum > clue || (!complete && sum === clue);
    let unreachable = false;
    if (!complete) {
      let minRest = 0;
      let maxRest = 0;
      let smallest = 0;
      let largest = 0;
      for (let digit = MIN_DIGIT; digit <= MAX_DIGIT; digit += 1) {
        if ((mask & (1 << (digit - 1))) !== 0) continue;
        if (smallest < remaining) {
          minRest += digit;
          smallest += 1;
        }
      }
      for (let digit = MAX_DIGIT; digit >= MIN_DIGIT; digit -= 1) {
        if ((mask & (1 << (digit - 1))) !== 0) continue;
        if (largest < remaining) {
          maxRest += digit;
          largest += 1;
        }
      }
      if (smallest < remaining || largest < remaining) {
        unreachable = true;
      } else if (sum + minRest > clue || sum + maxRest < clue) {
        unreachable = true;
      }
    }
    const satisfied = complete && sum === clue && !duplicate;
    const violated = duplicate || exceeded || unreachable || (complete && sum !== clue);
    return {
      id: segment.id,
      direction: segment.direction,
      clue,
      sum,
      filled,
      length,
      complete,
      duplicate,
      exceeded,
      unreachable,
      satisfied,
      violated,
    };
  });
}

/** Real-time status (running sum, repeats, satisfied / violated) for every segment. */
export function segmentStatuses(spec: PuzzleSpec, values: ArrayLike<number>): SegmentStatus[] {
  return statusesFromSegments(extractSegments(spec), values);
}

/** Computes every across/down clue produced by a complete solution on `layout`. */
export function cluesForSolution(
  layout: readonly string[],
  solution: ArrayLike<number>,
): { across: number[]; down: number[] } {
  const size = layout.length;
  const total = size * size;
  const across = new Array<number>(total).fill(0);
  const down = new Array<number>(total).fill(0);
  const segments = extractSegments({
    size,
    layout: layout.slice(),
    across,
    down,
  });
  for (const segment of segments) {
    if (segment.cells.length < 1) continue;
    let sum = 0;
    for (const cell of segment.cells) sum += solution[cell] ?? 0;
    if (segment.clueCell >= 0) {
      if (segment.direction === 'across') across[segment.clueCell] = sum;
      else down[segment.clueCell] = sum;
    }
  }
  return { across, down };
}

// ---------------------------------------------------------------------------
// Solver (segment candidate propagation + MRV backtracking)
// ---------------------------------------------------------------------------

const candidateCache = new Map<string, Uint8Array[]>();

/** All ordered placements of distinct digits 1..9 of the given length that sum to `sum`. */
export function segmentCandidates(length: number, sum: number): Uint8Array[] {
  if (!Number.isInteger(length) || length < 1 || length > 7) return [];
  if (!Number.isInteger(sum) || sum < minSegmentSum(length) || sum > maxSegmentSum(length)) {
    return [];
  }
  const key = `${length}:${sum}`;
  const cached = candidateCache.get(key);
  if (cached) return cached;

  const combinations: number[][] = [];
  const pick = (start: number, left: number, total: number, current: number[]): void => {
    if (left === 0) {
      if (total === sum) combinations.push(current.slice());
      return;
    }
    for (let digit = start; digit <= MAX_DIGIT - left + 1; digit += 1) {
      if (total + digit > sum) break;
      current.push(digit);
      pick(digit + 1, left - 1, total + digit, current);
      current.pop();
    }
  };
  pick(MIN_DIGIT, length, 0, []);

  const result: Uint8Array[] = [];
  for (const combination of combinations) {
    const used = new Array<boolean>(length).fill(false);
    const current = new Uint8Array(length);
    const walk = (position: number): void => {
      if (position === length) {
        result.push(current.slice());
        return;
      }
      for (let index = 0; index < length; index += 1) {
        if (used[index]) continue;
        used[index] = true;
        current[position] = combination[index]!;
        walk(position + 1);
        used[index] = false;
      }
    };
    walk(0);
  }
  candidateCache.set(key, result);
  return result;
}

interface SolverSegment {
  cells: number[];
  candidates: Uint8Array[];
}

const POPCOUNT = new Uint8Array(512);
for (let mask = 1; mask < 512; mask += 1) {
  POPCOUNT[mask] = POPCOUNT[mask >> 1]! + (mask & 1);
}

/** Generalized arc consistency over every segment; returns false on contradiction. */
function propagateSegments(
  domains: Uint16Array,
  solverSegments: readonly SolverSegment[],
): boolean {
  let changed = true;
  while (changed) {
    changed = false;
    for (const segment of solverSegments) {
      const { cells, candidates } = segment;
      const length = cells.length;
      const union = new Uint16Array(length);
      let allowed = 0;
      for (let index = 0; index < candidates.length; index += 1) {
        const candidate = candidates[index]!;
        let ok = true;
        for (let position = 0; position < length; position += 1) {
          if ((domains[cells[position]!]! & (1 << (candidate[position]! - 1))) === 0) {
            ok = false;
            break;
          }
        }
        if (!ok) continue;
        allowed += 1;
        for (let position = 0; position < length; position += 1) {
          union[position] = union[position]! | (1 << (candidate[position]! - 1));
        }
      }
      if (allowed === 0) return false;
      for (let position = 0; position < length; position += 1) {
        const cell = cells[position]!;
        const next = domains[cell]! & union[position]!;
        if (next === 0) return false;
        if (next !== domains[cell]) {
          domains[cell] = next;
          changed = true;
        }
      }
    }
  }
  return true;
}

export interface SolveResult {
  /** Number of solutions found, capped at `limit`. */
  count: number;
  /** First solution found (row-major, 0 on black cells), or null when unsolvable. */
  solution: number[] | null;
  /** Search nodes expanded (diagnostics / tests). */
  nodes: number;
}

const MAX_SEARCH_NODES = 2_000_000;

/**
 * Deterministic backtracking solver. Enumerates up to `limit` solutions; with limit = 2 a
 * puzzle has a unique solution iff `count === 1`.
 */
export function solvePuzzle(spec: PuzzleSpec, limit = 2): SolveResult {
  const empty: SolveResult = { count: 0, solution: null, nodes: 0 };
  if (!spec || typeof spec !== 'object') return empty;
  const size = spec.size;
  if (!Number.isInteger(size) || size < 3 || size > 9) return empty;
  const total = size * size;
  if (
    !Array.isArray(spec.layout) ||
    spec.layout.length !== size ||
    !Array.isArray(spec.across) ||
    spec.across.length !== total ||
    !Array.isArray(spec.down) ||
    spec.down.length !== total
  ) {
    return empty;
  }
  for (const row of spec.layout) {
    if (typeof row !== 'string' || row.length !== size || !/^[#.]+$/.test(row)) return empty;
  }
  const segments = extractSegments(spec);
  if (segments.length === 0) return empty;
  const compact = new Int32Array(total).fill(-1);
  let whiteCount = 0;
  for (let index = 0; index < total; index += 1) {
    const row = Math.floor(index / size);
    const col = index % size;
    if (spec.layout[row]![col] === '.') compact[index] = whiteCount++;
  }
  if (whiteCount === 0) return empty;

  const solverSegments: SolverSegment[] = [];
  for (const segment of segments) {
    const length = segment.cells.length;
    if (length < 2 || length > 7) return empty;
    if (!isClueFeasible(length, segment.clue)) return empty;
    const candidates = segmentCandidates(length, segment.clue);
    if (candidates.length === 0) return empty;
    solverSegments.push({
      cells: segment.cells.map((cell) => compact[cell]!),
      candidates,
    });
  }
  // Every white cell must be constrained by at least one segment.
  for (let cell = 0; cell < whiteCount; cell += 1) {
    let covered = false;
    for (const segment of solverSegments) {
      if (segment.cells.includes(cell)) {
        covered = true;
        break;
      }
    }
    if (!covered) return empty;
  }

  const maxSolutions = Number.isFinite(limit) ? Math.max(1, Math.floor(limit)) : 1;
  const domains = new Uint16Array(whiteCount).fill(0x1ff);
  if (!propagateSegments(domains, solverSegments)) return empty;

  const state = { count: 0, solution: null as number[] | null, nodes: 0 };
  const recordSolution = (source: Uint16Array): void => {
    const solution = new Array<number>(total).fill(0);
    for (let index = 0; index < total; index += 1) {
      const cell = compact[index]!;
      if (cell < 0) continue;
      let digit = 0;
      for (let d = 0; d < MAX_DIGIT; d += 1) {
        if ((source[cell]! & (1 << d)) !== 0) digit = d + 1;
      }
      solution[index] = digit;
    }
    state.count += 1;
    if (state.solution === null) state.solution = solution;
  };
  const search = (current: Uint16Array): void => {
    if (state.count >= maxSolutions || state.nodes >= MAX_SEARCH_NODES) return;
    state.nodes += 1;
    let bestCell = -1;
    let bestSize = MAX_DIGIT + 1;
    for (let cell = 0; cell < whiteCount; cell += 1) {
      const mask = current[cell]!;
      if (mask === 0) return;
      const options = POPCOUNT[mask]!;
      if (options > 1 && options < bestSize) {
        bestSize = options;
        bestCell = cell;
        if (options === 2) break;
      }
    }
    if (bestCell === -1) {
      recordSolution(current);
      return;
    }
    const mask = current[bestCell]!;
    for (let digit = 0; digit < MAX_DIGIT; digit += 1) {
      if (state.count >= maxSolutions || state.nodes >= MAX_SEARCH_NODES) return;
      if ((mask & (1 << digit)) === 0) continue;
      const next = current.slice();
      next[bestCell] = 1 << digit;
      if (propagateSegments(next, solverSegments)) search(next);
    }
  };
  search(domains);
  return { count: state.count, solution: state.solution, nodes: state.nodes };
}

export function countSolutions(spec: PuzzleSpec, limit = 2): number {
  return solvePuzzle(spec, limit).count;
}

/** True when the puzzle has exactly one solution. */
export function hasUniqueSolution(spec: PuzzleSpec): boolean {
  return solvePuzzle(spec, 2).count === 1;
}

/** Returns the unique (or first) solution, or null when unsolvable. */
export function findSolution(spec: PuzzleSpec): number[] | null {
  return solvePuzzle(spec, 1).solution;
}

// ---------------------------------------------------------------------------
// Generator (deterministic for a given difficulty + seed)
// ---------------------------------------------------------------------------

interface PatternOptions {
  minWhites: number;
  maxWhites: number;
  blackProb: number;
}

const PATTERN_OPTIONS: Record<DifficultyId, PatternOptions> = {
  easy: { minWhites: 8, maxWhites: 12, blackProb: 0.5 },
  standard: { minWhites: 11, maxWhites: 16, blackProb: 0.48 },
  hard: { minWhites: 13, maxWhites: 19, blackProb: 0.48 },
};

/**
 * Draws a random layout whose first row and column are black clue cells and where every
 * white cell sits in both an across and a down segment of at least two cells.
 */
function randomLayout(size: number, rng: () => number, options: PatternOptions): string[] | null {
  for (let attempt = 0; attempt < 3000; attempt += 1) {
    const grid: string[][] = Array.from({ length: size }, () => new Array<string>(size).fill('#'));
    for (let row = 1; row < size; row += 1) {
      for (let col = 1; col < size; col += 1) {
        grid[row]![col] = rng() < options.blackProb ? '#' : '.';
      }
    }
    // Turn out every white cell whose across or down run is shorter than two cells.
    let changed = true;
    while (changed) {
      changed = false;
      const kill: Array<[number, number]> = [];
      for (let row = 0; row < size; row += 1) {
        let col = 0;
        while (col < size) {
          if (grid[row]![col] !== '.') {
            col += 1;
            continue;
          }
          const start = col;
          while (col < size && grid[row]![col] === '.') col += 1;
          if (col - start < 2) for (let k = start; k < col; k += 1) kill.push([row, k]);
        }
      }
      for (let col = 0; col < size; col += 1) {
        let row = 0;
        while (row < size) {
          if (grid[row]![col] !== '.') {
            row += 1;
            continue;
          }
          const start = row;
          while (row < size && grid[row]![col] === '.') row += 1;
          if (row - start < 2) for (let k = start; k < row; k += 1) kill.push([k, col]);
        }
      }
      for (const [row, col] of kill) {
        if (grid[row]![col] === '.') {
          grid[row]![col] = '#';
          changed = true;
        }
      }
    }
    let whites = 0;
    for (let row = 1; row < size; row += 1) {
      for (let col = 1; col < size; col += 1) if (grid[row]![col] === '.') whites += 1;
    }
    if (whites < options.minWhites || whites > options.maxWhites) continue;
    let ok = true;
    for (let row = 1; row < size; row += 1) {
      let count = 0;
      for (let col = 1; col < size; col += 1) if (grid[row]![col] === '.') count += 1;
      if (count < 2) ok = false;
    }
    for (let col = 1; col < size; col += 1) {
      let count = 0;
      for (let row = 1; row < size; row += 1) if (grid[row]![col] === '.') count += 1;
      if (count < 2) ok = false;
    }
    if (!ok) continue;
    return grid.map((line) => line.join(''));
  }
  return null;
}

/** Draws a random digit filling with no repeats inside any segment. */
function randomSolution(layout: readonly string[], rng: () => number): number[] | null {
  const size = layout.length;
  const total = size * size;
  const spec: PuzzleSpec = {
    size,
    layout: layout.slice(),
    across: new Array<number>(total).fill(0),
    down: new Array<number>(total).fill(0),
  };
  const segments = extractSegments(spec);
  const cells: number[] = [];
  for (let index = 0; index < total; index += 1) {
    if (layout[Math.floor(index / size)]![index % size] === '.') cells.push(index);
  }
  const cellSegments = buildCellSegments(segments, total);
  const used = segments.map(() => new Array<boolean>(MAX_DIGIT + 1).fill(false));
  const values = new Array<number>(total).fill(0);
  const order = shuffle(cells.slice(), rng);
  const digits = Array.from({ length: MAX_DIGIT }, (_, index) => index + MIN_DIGIT);
  let steps = 0;
  const place = (position: number): boolean => {
    if (position === order.length) return true;
    steps += 1;
    if (steps > 60000) return false;
    const cell = order[position]!;
    const segs = cellSegments[cell]!;
    const choices = shuffle(digits.slice(), rng);
    for (const digit of choices) {
      let ok = true;
      for (const segmentId of segs) {
        if (used[segmentId]![digit]) {
          ok = false;
          break;
        }
      }
      if (!ok) continue;
      for (const segmentId of segs) used[segmentId]![digit] = true;
      values[cell] = digit;
      if (place(position + 1)) return true;
      values[cell] = 0;
      for (const segmentId of segs) used[segmentId]![digit] = false;
    }
    return false;
  };
  if (!place(0)) return null;
  return values;
}

/**
 * Deterministic kakuro generator: random layouts + random valid fillings, accepted only
 * when the solver confirms a unique solution. `rng` may be injected for tests.
 */
export function generatePuzzle(
  difficulty: DifficultyId,
  seed: number,
  rng: () => number = createRng(seed),
): Puzzle {
  const def = getDifficulty(difficulty);
  const size = def.size;
  const options = PATTERN_OPTIONS[difficulty];
  for (let patternAttempt = 0; patternAttempt < 1200; patternAttempt += 1) {
    const layout = randomLayout(size, rng, options);
    if (!layout) continue;
    for (let fillAttempt = 0; fillAttempt < 120; fillAttempt += 1) {
      const solution = randomSolution(layout, rng);
      if (!solution) continue;
      const { across, down } = cluesForSolution(layout, solution);
      const spec: PuzzleSpec = { size, layout, across, down };
      if (analyzeSpec(spec).errors.length > 0) continue;
      if (solvePuzzle(spec, 2).count !== 1) continue;
      return {
        id: `${difficulty}-${normalizeSeed(seed)}`,
        difficulty,
        size,
        layout,
        across,
        down,
        solution,
      };
    }
  }
  throw new Error(`Unable to generate a unique ${difficulty} kakuro puzzle for seed ${seed}`);
}

// ---------------------------------------------------------------------------
// Stateful game engine
// ---------------------------------------------------------------------------

const MAX_UNDO = 200;
const MAX_HINTS = 100000;
const MAX_ELAPSED_MS = 24 * 60 * 60 * 1000;

export interface SavedProgress {
  difficulty: DifficultyId;
  puzzleId: string;
  values: number[];
  notes: number[];
  elapsedMs: number;
  hintsUsed: number;
  status: GameStatus;
}

export interface KakuroSettings {
  notesMode: boolean;
}

export function sanitizeSettings(value: unknown): KakuroSettings {
  if (value && typeof value === 'object') {
    const record = value as Record<string, unknown>;
    if (typeof record.notesMode === 'boolean') return { notesMode: record.notesMode };
  }
  return { notesMode: false };
}

export type PuzzleCursor = Record<DifficultyId, number>;

export function emptyCursor(): PuzzleCursor {
  return { easy: 0, standard: 0, hard: 0 };
}

/** Validates a stored per-difficulty puzzle cursor against the pool sizes. */
export function sanitizeCursor(
  value: unknown,
  counts: Partial<Record<DifficultyId, number>>,
): PuzzleCursor {
  const result = emptyCursor();
  if (!value || typeof value !== 'object') return result;
  const record = value as Record<string, unknown>;
  for (const id of DIFFICULTY_IDS) {
    const count = counts[id] ?? 0;
    const raw = record[id];
    if (typeof raw === 'number' && Number.isInteger(raw) && raw >= 0 && count > 0 && raw < count) {
      result[id] = raw;
    }
  }
  return result;
}

export type InputResult =
  | { kind: 'ignored' }
  | { kind: 'note'; cell: number; value: number; added: boolean }
  | {
      kind: 'value';
      cell: number;
      /** New value stored in the cell (0 when toggled off). */
      value: number;
      previous: number;
      /** True when the new digit repeats an existing digit in its across or down segment. */
      conflict: boolean;
      won: boolean;
      notesCleaned: number;
    };

export type EraseResult =
  { kind: 'ignored' } | { kind: 'erased'; cell: number; hadValue: boolean; hadNotes: boolean };

export interface HintResult {
  cell: number;
  value: number;
  won: boolean;
}

export interface KakuroEngineOptions {
  puzzle: Puzzle;
  /** Optional sanitized progress to restore (values length must match the puzzle). */
  restore?: SavedProgress | null;
  /** Clock value used when restoring (defaults to 0). */
  now?: number;
}

interface UndoEntry {
  values: number[];
  notes: number[];
  hintsUsed: number;
  selected: number | null;
}

export class KakuroEngine {
  readonly puzzle: Puzzle;
  readonly size: number;
  readonly total: number;
  readonly segments: readonly Segment[];
  readonly whiteCells: readonly number[];
  readonly cellSegments: readonly (readonly number[])[];

  values: number[];
  notes: number[];
  selected: number | null = null;
  hintsUsed = 0;
  status: GameStatus = 'playing';
  notesMode = false;

  private undoStack: UndoEntry[] = [];
  private hasStarted = false;
  private accumulatedMs = 0;
  private runningSince: number | null = null;
  private pausedFlag = false;

  constructor(options: KakuroEngineOptions) {
    const puzzle = options.puzzle;
    const errors = validatePuzzle(puzzle);
    if (errors.length > 0) throw new Error(`Invalid Kakuro puzzle: ${errors[0]}`);
    this.puzzle = puzzle;
    this.size = puzzle.size;
    this.total = puzzle.size * puzzle.size;
    const analysis = analyzeSpec(puzzle);
    this.segments = analysis.segments;
    this.whiteCells = analysis.whiteCells;
    this.cellSegments = buildCellSegments(analysis.segments, this.total);
    this.values = new Array<number>(this.total).fill(0);
    this.notes = new Array<number>(this.total).fill(0);
    if (options.restore) this.restore(options.restore, options.now ?? 0);
  }

  get paused(): boolean {
    return this.pausedFlag;
  }

  get canUndo(): boolean {
    return this.status === 'playing' && !this.pausedFlag && this.undoStack.length > 0;
  }

  get whiteTotal(): number {
    return this.whiteCells.length;
  }

  isWhite(index: number): boolean {
    return isWhiteCell(this.puzzle, index);
  }

  // ---- selection -----------------------------------------------------------

  select(index: number | null): boolean {
    if (this.status !== 'playing' || this.pausedFlag) return false;
    if (index === null) {
      if (this.selected === null) return false;
      this.selected = null;
      return true;
    }
    if (!Number.isInteger(index) || !this.isWhite(index)) return false;
    if (this.selected === index) return false;
    this.selected = index;
    return true;
  }

  /** Moves the selection to the next white cell in that direction, skipping black cells. */
  moveSelection(deltaRow: number, deltaCol: number): boolean {
    if (this.status !== 'playing' || this.pausedFlag) return false;
    if (this.selected === null) {
      const first = this.whiteCells[0];
      if (first === undefined) return false;
      this.selected = first;
      return true;
    }
    const stepRow = Math.sign(deltaRow);
    const stepCol = Math.sign(deltaCol);
    if (stepRow === 0 && stepCol === 0) return false;
    let row = Math.floor(this.selected / this.size) + stepRow;
    let col = (this.selected % this.size) + stepCol;
    while (row >= 0 && row < this.size && col >= 0 && col < this.size) {
      const candidate = row * this.size + col;
      if (this.isWhite(candidate)) {
        if (candidate === this.selected) return false;
        this.selected = candidate;
        return true;
      }
      row += stepRow;
      col += stepCol;
    }
    return false;
  }

  setNotesMode(enabled: boolean): void {
    this.notesMode = enabled;
  }

  toggleNotesMode(): boolean {
    this.notesMode = !this.notesMode;
    return this.notesMode;
  }

  // ---- input ---------------------------------------------------------------

  input(value: number, now: number): InputResult {
    if (this.status !== 'playing' || this.pausedFlag || this.selected === null) {
      return { kind: 'ignored' };
    }
    if (!Number.isInteger(value) || value < MIN_DIGIT || value > MAX_DIGIT) {
      return { kind: 'ignored' };
    }
    const cell = this.selected;
    if (!this.isWhite(cell)) return { kind: 'ignored' };

    if (this.notesMode) {
      if (this.values[cell] !== 0) return { kind: 'ignored' };
      this.ensureClock(now);
      this.pushUndo();
      const bit = 1 << (value - 1);
      const had = (this.notes[cell]! & bit) !== 0;
      this.notes[cell] = had ? this.notes[cell]! & ~bit : this.notes[cell]! | bit;
      return { kind: 'note', cell, value, added: !had };
    }

    const previous = this.values[cell]!;
    const next = previous === value ? 0 : value;
    this.ensureClock(now);
    this.pushUndo();

    this.values[cell] = next;
    this.notes[cell] = 0;
    let notesCleaned = 0;
    if (next !== 0) notesCleaned = this.cleanPeerNotes(cell, next);

    const conflict = next !== 0 && this.peerHasValue(cell, next);
    const won = next !== 0 && this.checkWin(now);
    return {
      kind: 'value',
      cell,
      value: next,
      previous,
      conflict,
      won,
      notesCleaned,
    };
  }

  erase(now: number): EraseResult {
    if (this.status !== 'playing' || this.pausedFlag || this.selected === null) {
      return { kind: 'ignored' };
    }
    const cell = this.selected;
    if (!this.isWhite(cell)) return { kind: 'ignored' };
    const hadValue = this.values[cell] !== 0;
    const hadNotes = this.notes[cell] !== 0;
    if (!hadValue && !hadNotes) return { kind: 'ignored' };
    this.ensureClock(now);
    this.pushUndo();
    this.values[cell] = 0;
    this.notes[cell] = 0;
    return { kind: 'erased', cell, hadValue, hadNotes };
  }

  /** Fills one correct digit (selected cell first, else the first mismatch); undoable, counted. */
  hint(now: number): HintResult | null {
    if (this.status !== 'playing' || this.pausedFlag) return null;
    const solution = this.puzzle.solution;
    let target = -1;
    if (
      this.selected !== null &&
      this.isWhite(this.selected) &&
      this.values[this.selected] !== solution[this.selected]
    ) {
      target = this.selected;
    } else {
      for (const cell of this.whiteCells) {
        if (this.values[cell] !== solution[cell]) {
          target = cell;
          break;
        }
      }
    }
    if (target === -1) return null;

    this.ensureClock(now);
    this.pushUndo();
    const value = solution[target]!;
    this.values[target] = value;
    this.notes[target] = 0;
    this.cleanPeerNotes(target, value);
    this.hintsUsed += 1;
    this.selected = target;
    const won = this.checkWin(now);
    return { cell: target, value, won };
  }

  undo(): boolean {
    if (this.status !== 'playing' || this.pausedFlag) return false;
    const entry = this.undoStack.pop();
    if (!entry) return false;
    this.values = entry.values;
    this.notes = entry.notes;
    this.hintsUsed = entry.hintsUsed;
    this.selected = entry.selected;
    return true;
  }

  /** Clears every entry, notes, hints and undo history, and returns the clock to 00:00. */
  reset(): void {
    this.values = new Array<number>(this.total).fill(0);
    this.notes = new Array<number>(this.total).fill(0);
    this.undoStack = [];
    this.hintsUsed = 0;
    this.selected = null;
    this.status = 'playing';
    this.hasStarted = false;
    this.accumulatedMs = 0;
    this.runningSince = null;
    this.pausedFlag = false;
  }

  // ---- clock ---------------------------------------------------------------

  pause(now: number): boolean {
    if (this.pausedFlag || this.status === 'won') return false;
    if (this.runningSince !== null) {
      this.accumulatedMs += Math.max(0, now - this.runningSince);
      this.runningSince = null;
    }
    this.pausedFlag = true;
    return true;
  }

  resume(now: number): boolean {
    if (!this.pausedFlag) return false;
    this.pausedFlag = false;
    if (this.status === 'playing' && this.hasStarted) this.runningSince = now;
    return true;
  }

  /** Elapsed play time in milliseconds, excluding paused intervals. */
  elapsed(now: number): number {
    const active = this.runningSince !== null ? Math.max(0, now - this.runningSince) : 0;
    return Math.max(0, Math.floor(this.accumulatedMs + active));
  }

  // ---- queries -------------------------------------------------------------

  /** Marks every white cell that repeats a digit within one of its segments. */
  conflicts(): boolean[] {
    return conflictsFromSegments(this.segments, this.total, this.values);
  }

  /** Real-time satisfaction for every segment (indexed like `segments`). */
  segmentStatus(): SegmentStatus[] {
    return statusesFromSegments(this.segments, this.values);
  }

  filledCount(): number {
    let count = 0;
    for (const cell of this.whiteCells) if (this.values[cell] !== 0) count += 1;
    return count;
  }

  /** Persistable snapshot of the current round. */
  progress(now: number): SavedProgress {
    return {
      difficulty: this.puzzle.difficulty,
      puzzleId: this.puzzle.id,
      values: this.values.slice(),
      notes: this.notes.slice(),
      elapsedMs: this.elapsed(now),
      hintsUsed: this.hintsUsed,
      status: this.status,
    };
  }

  /** Restores a sanitized snapshot; invalid entries degrade safely to an empty/playing state. */
  restore(state: SavedProgress, now: number): void {
    if (!state || !Array.isArray(state.values) || state.values.length !== this.total) return;
    const values = new Array<number>(this.total).fill(0);
    const notes = new Array<number>(this.total).fill(0);
    for (const cell of this.whiteCells) {
      const rawValue = state.values[cell];
      if (
        typeof rawValue === 'number' &&
        Number.isInteger(rawValue) &&
        rawValue >= 1 &&
        rawValue <= MAX_DIGIT
      ) {
        values[cell] = rawValue;
        continue;
      }
      const rawNotes = Array.isArray(state.notes) ? state.notes[cell] : 0;
      if (typeof rawNotes === 'number' && Number.isInteger(rawNotes) && rawNotes > 0) {
        notes[cell] = rawNotes & FULL_DIGIT_MASK;
      }
    }
    this.values = values;
    this.notes = notes;
    this.undoStack = [];
    this.selected = null;
    this.hintsUsed =
      typeof state.hintsUsed === 'number' &&
      Number.isInteger(state.hintsUsed) &&
      state.hintsUsed > 0
        ? Math.min(state.hintsUsed, MAX_HINTS)
        : 0;
    const elapsedMs =
      typeof state.elapsedMs === 'number' && Number.isFinite(state.elapsedMs) && state.elapsedMs > 0
        ? Math.min(Math.floor(state.elapsedMs), MAX_ELAPSED_MS)
        : 0;
    this.accumulatedMs = elapsedMs;
    this.hasStarted =
      elapsedMs > 0 ||
      this.values.some((value) => value > 0) ||
      this.notes.some((mask) => mask !== 0);
    this.pausedFlag = false;
    const solved = state.status === 'won' && isSolved(this.puzzle, this.values);
    this.status = solved ? 'won' : 'playing';
    this.runningSince = this.status === 'playing' && this.hasStarted ? now : null;
  }

  // ---- internals -----------------------------------------------------------

  private ensureClock(now: number): void {
    if (this.status !== 'playing' || this.pausedFlag) return;
    if (!this.hasStarted) {
      this.hasStarted = true;
      this.accumulatedMs = 0;
    }
    if (this.runningSince === null) this.runningSince = now;
  }

  private pushUndo(): void {
    this.undoStack.push({
      values: this.values.slice(),
      notes: this.notes.slice(),
      hintsUsed: this.hintsUsed,
      selected: this.selected,
    });
    if (this.undoStack.length > MAX_UNDO) this.undoStack.shift();
  }

  private peerHasValue(cell: number, value: number): boolean {
    for (const segmentId of this.cellSegments[cell] ?? []) {
      const segment = this.segments[segmentId]!;
      for (const peer of segment.cells) {
        if (peer !== cell && this.values[peer] === value) return true;
      }
    }
    return false;
  }

  private cleanPeerNotes(cell: number, value: number): number {
    const bit = 1 << (value - 1);
    let cleaned = 0;
    for (const segmentId of this.cellSegments[cell] ?? []) {
      const segment = this.segments[segmentId]!;
      for (const peer of segment.cells) {
        if (peer !== cell && (this.notes[peer]! & bit) !== 0) {
          this.notes[peer] = this.notes[peer]! & ~bit;
          cleaned += 1;
        }
      }
    }
    return cleaned;
  }

  private checkWin(now: number): boolean {
    if (!checkSolved(this.segments, this.whiteCells, this.total, this.values)) return false;
    if (this.runningSince !== null) {
      this.accumulatedMs += Math.max(0, now - this.runningSince);
      this.runningSince = null;
    }
    this.status = 'won';
    this.pausedFlag = false;
    return true;
  }
}

// ---------------------------------------------------------------------------
// Persistence sanitizers & best-time helpers
// ---------------------------------------------------------------------------

export interface BestRecord {
  timeMs: number;
  hints: number;
}

export type BestTimes = Partial<Record<DifficultyId, BestRecord>>;

/** Validates arbitrary stored JSON into a clean BestTimes map (finite non-negative integers). */
export function sanitizeBestTimes(value: unknown): BestTimes {
  const result: BestTimes = {};
  if (!value || typeof value !== 'object') return result;
  const record = value as Record<string, unknown>;
  for (const difficulty of DIFFICULTIES) {
    const raw = record[difficulty.id];
    if (typeof raw === 'number' && Number.isFinite(raw) && raw >= 0) {
      result[difficulty.id] = { timeMs: Math.floor(raw), hints: 0 };
      continue;
    }
    if (raw && typeof raw === 'object') {
      const item = raw as Record<string, unknown>;
      if (typeof item.timeMs === 'number' && Number.isFinite(item.timeMs) && item.timeMs >= 0) {
        const hints =
          typeof item.hints === 'number' && Number.isFinite(item.hints) && item.hints >= 0
            ? Math.min(Math.floor(item.hints), MAX_HINTS)
            : 0;
        result[difficulty.id] = { timeMs: Math.floor(item.timeMs), hints };
      }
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

/** Compares a finished run against the stored best for its difficulty (strictly faster wins). */
export function evaluateBest(
  previous: BestTimes,
  difficulty: DifficultyId,
  timeMs: number,
  hintsUsed = 0,
): BestEvaluation {
  const safeTime = Math.max(0, Math.floor(Number.isFinite(timeMs) ? timeMs : 0));
  const safeHints = Math.max(0, Math.floor(Number.isFinite(hintsUsed) ? hintsUsed : 0));
  const previousMs = previous[difficulty]?.timeMs ?? null;
  const newBest = previousMs === null || safeTime < previousMs;
  const best: BestTimes = newBest
    ? { ...previous, [difficulty]: { timeMs: safeTime, hints: safeHints } }
    : { ...previous };
  return {
    best,
    newBest,
    previousMs,
    bestMs: newBest ? safeTime : previousMs,
  };
}

/** Validates arbitrary stored JSON into a SavedProgress, or null when it cannot be trusted. */
export function sanitizeProgress(value: unknown): SavedProgress | null {
  if (!value || typeof value !== 'object') return null;
  const record = value as Record<string, unknown>;
  if (!isDifficultyId(record.difficulty)) return null;
  if (typeof record.puzzleId !== 'string' || record.puzzleId.trim().length === 0) return null;
  const difficulty = record.difficulty;
  const size = getDifficulty(difficulty).size;
  const total = size * size;
  if (!Array.isArray(record.values) || record.values.length !== total) return null;
  const values = record.values.map((raw) => {
    if (typeof raw !== 'number' || !Number.isInteger(raw) || raw < 0 || raw > MAX_DIGIT) return 0;
    return raw;
  });
  const notes = Array.from({ length: total }, (_, cell) => {
    const raw = Array.isArray(record.notes) ? record.notes[cell] : 0;
    if (typeof raw !== 'number' || !Number.isInteger(raw) || raw <= 0) return 0;
    return raw & FULL_DIGIT_MASK;
  });
  const elapsedRaw = record.elapsedMs;
  const elapsedMs =
    typeof elapsedRaw === 'number' && Number.isFinite(elapsedRaw) && elapsedRaw > 0
      ? Math.min(Math.floor(elapsedRaw), MAX_ELAPSED_MS)
      : 0;
  const hintsRaw = record.hintsUsed;
  const hintsUsed =
    typeof hintsRaw === 'number' && Number.isInteger(hintsRaw) && hintsRaw > 0
      ? Math.min(hintsRaw, MAX_HINTS)
      : 0;
  const status: GameStatus = record.status === 'won' ? 'won' : 'playing';
  return {
    difficulty,
    puzzleId: record.puzzleId.trim().slice(0, 64),
    values,
    notes,
    elapsedMs,
    hintsUsed,
    status,
  };
}
