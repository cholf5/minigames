// 摩天楼（skyscrapers）纯规则引擎：可见数、线索校验、求解器、生成器、状态机与持久化清洗。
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
  { id: 'easy', label: '入门', size: 4, blurb: '4×4 街区 · 线索充足' },
  { id: 'standard', label: '标准', size: 5, blurb: '5×5 街区 · 步步推演' },
  { id: 'hard', label: '挑战', size: 6, blurb: '6×6 天际线 · 视野极限' },
];

const DIFFICULTY_BY_ID: ReadonlyMap<DifficultyId, DifficultyDef> = new Map(
  DIFFICULTIES.map((difficulty) => [difficulty.id, difficulty]),
);

export const DEFAULT_DIFFICULTY: DifficultyId = 'easy';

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
// Puzzle model & clues
// ---------------------------------------------------------------------------

export type GameStatus = 'playing' | 'won';

export type ClueSide = 'top' | 'bottom' | 'left' | 'right';

export interface Clues {
  /** Looking down each column from the top edge; 0 means no clue. */
  top: number[];
  /** Looking up each column from the bottom edge; 0 means no clue. */
  bottom: number[];
  /** Looking right across each row from the left edge; 0 means no clue. */
  left: number[];
  /** Looking left across each row from the right edge; 0 means no clue. */
  right: number[];
}

export const CLUE_SIDES: readonly ClueSide[] = ['top', 'bottom', 'left', 'right'];

/** Anything the solver needs: the grid size and its edge clues. */
export interface CluePuzzle {
  size: number;
  clues: Clues;
}

export interface Puzzle extends CluePuzzle {
  id: string;
  difficulty: DifficultyId;
  /** Row-major solution, values 1..size. */
  solution: number[];
}

/**
 * Counts how many buildings are visible when looking along a line of heights.
 * `fromEnd` scans the line backwards (viewing from the opposite edge). Zero entries
 * stand for empty cells and are skipped.
 */
export function visibleCount(line: ArrayLike<number>, fromEnd = false): number {
  const length = line.length;
  let highest = 0;
  let count = 0;
  if (!fromEnd) {
    for (let index = 0; index < length; index += 1) {
      const value = line[index]!;
      if (value > highest) {
        highest = value;
        count += 1;
      }
    }
  } else {
    for (let index = length - 1; index >= 0; index -= 1) {
      const value = line[index]!;
      if (value > highest) {
        highest = value;
        count += 1;
      }
    }
  }
  return count;
}

/** Extracts a single row (row-major values). */
export function rowOf(values: ArrayLike<number>, size: number, row: number): number[] {
  const line: number[] = [];
  for (let col = 0; col < size; col += 1) line.push(values[row * size + col] ?? 0);
  return line;
}

/** Extracts a single column top-down (row-major values). */
export function columnOf(values: ArrayLike<number>, size: number, col: number): number[] {
  const line: number[] = [];
  for (let row = 0; row < size; row += 1) line.push(values[row * size + col] ?? 0);
  return line;
}

/** Returns the cell indices of a row/column in the viewing order of the given side. */
export function clueLineCells(side: ClueSide, index: number, size: number): number[] {
  const cells: number[] = [];
  for (let step = 0; step < size; step += 1) {
    switch (side) {
      case 'left':
        cells.push(index * size + step);
        break;
      case 'right':
        cells.push(index * size + (size - 1 - step));
        break;
      case 'top':
        cells.push(step * size + index);
        break;
      case 'bottom':
        cells.push((size - 1 - step) * size + index);
        break;
    }
  }
  return cells;
}

/** Computes every edge clue produced by a complete Latin square solution. */
export function cluesForSolution(solution: ArrayLike<number>, size: number): Clues {
  const top = new Array<number>(size).fill(0);
  const bottom = new Array<number>(size).fill(0);
  const left = new Array<number>(size).fill(0);
  const right = new Array<number>(size).fill(0);
  for (let index = 0; index < size; index += 1) {
    const row = rowOf(solution, size, index);
    left[index] = visibleCount(row);
    right[index] = visibleCount(row, true);
    const col = columnOf(solution, size, index);
    top[index] = visibleCount(col);
    bottom[index] = visibleCount(col, true);
  }
  return { top, bottom, left, right };
}

/** True when `values` is a complete Latin square (each row/column is a permutation of 1..size). */
export function isLatinComplete(values: ArrayLike<number>, size: number): boolean {
  if (!Number.isInteger(size) || size < 1) return false;
  if (values.length !== size * size) return false;
  for (let row = 0; row < size; row += 1) {
    let mask = 0;
    for (let col = 0; col < size; col += 1) {
      const value = values[row * size + col]!;
      if (!Number.isInteger(value) || value < 1 || value > size) return false;
      const bit = 1 << (value - 1);
      if ((mask & bit) !== 0) return false;
      mask |= bit;
    }
  }
  for (let col = 0; col < size; col += 1) {
    let mask = 0;
    for (let row = 0; row < size; row += 1) {
      const value = values[row * size + col]!;
      const bit = 1 << (value - 1);
      if ((mask & bit) !== 0) return false;
      mask |= bit;
    }
  }
  return true;
}

/** All edge clues (with nonzero entries) must match the visible count of the filled grid. */
export function cluesMatch(clues: Clues, values: ArrayLike<number>, size: number): boolean {
  if (clues.top.length !== size || clues.bottom.length !== size) return false;
  if (clues.left.length !== size || clues.right.length !== size) return false;
  for (let index = 0; index < size; index += 1) {
    const row = rowOf(values, size, index);
    if (clues.left[index]! > 0 && visibleCount(row) !== clues.left[index]) return false;
    if (clues.right[index]! > 0 && visibleCount(row, true) !== clues.right[index]) return false;
    const col = columnOf(values, size, index);
    if (clues.top[index]! > 0 && visibleCount(col) !== clues.top[index]) return false;
    if (clues.bottom[index]! > 0 && visibleCount(col, true) !== clues.bottom[index]) return false;
  }
  return true;
}

/** True when every cell is filled, every row/column is a permutation and every clue holds. */
export function isSolved(puzzle: CluePuzzle, values: ArrayLike<number>): boolean {
  const { size, clues } = puzzle;
  if (!isLatinComplete(values, size)) return false;
  return cluesMatch(clues, values, size);
}

/** Marks every cell that repeats a value in its row or column (empty cells never conflict). */
export function findConflicts(values: ArrayLike<number>, size: number): boolean[] {
  const total = size * size;
  const conflicts = new Array<boolean>(total).fill(false);
  if (values.length !== total) return conflicts;
  for (let row = 0; row < size; row += 1) {
    for (let col = 0; col < size; col += 1) {
      const value = values[row * size + col]!;
      if (value === 0) continue;
      for (let other = col + 1; other < size; other += 1) {
        if (values[row * size + other] === value) {
          conflicts[row * size + col] = true;
          conflicts[row * size + other] = true;
        }
      }
    }
  }
  for (let col = 0; col < size; col += 1) {
    for (let row = 0; row < size; row += 1) {
      const value = values[row * size + col]!;
      if (value === 0) continue;
      for (let other = row + 1; other < size; other += 1) {
        if (values[other * size + col] === value) {
          conflicts[row * size + col] = true;
          conflicts[other * size + col] = true;
        }
      }
    }
  }
  return conflicts;
}

/** Validates puzzle structure, the stored solution (Latin square) and clue consistency. */
export function validatePuzzle(puzzle: Puzzle): string[] {
  const errors: string[] = [];
  if (!puzzle || typeof puzzle !== 'object') return ['puzzle is not an object'];
  if (typeof puzzle.id !== 'string' || puzzle.id.trim().length === 0) {
    errors.push('missing puzzle id');
  }
  if (!isDifficultyId(puzzle.difficulty)) {
    errors.push('unknown difficulty');
    return errors;
  }
  const size = puzzle.size;
  if (!Number.isInteger(size) || size < 2 || size > 6) {
    errors.push(`unsupported size: ${String(size)}`);
    return errors;
  }
  if (size !== getDifficulty(puzzle.difficulty).size) {
    errors.push('size does not match difficulty');
  }
  if (!Array.isArray(puzzle.solution) || puzzle.solution.length !== size * size) {
    errors.push('solution must have size*size entries');
  } else {
    for (const value of puzzle.solution) {
      if (!Number.isInteger(value) || value < 1 || value > size) {
        errors.push('solution contains an out-of-range value');
        break;
      }
    }
    if (!isLatinComplete(puzzle.solution, size)) {
      errors.push('solution is not a Latin square');
    }
  }
  const clues = puzzle.clues;
  if (!clues || typeof clues !== 'object') {
    errors.push('missing clues');
    return errors;
  }
  let cluesValid = true;
  for (const side of CLUE_SIDES) {
    const line = clues[side];
    if (!Array.isArray(line) || line.length !== size) {
      errors.push(`clues.${side} must have ${size} entries`);
      cluesValid = false;
      continue;
    }
    for (const value of line) {
      if (!Number.isInteger(value) || value < 0 || value > size) {
        errors.push(`clues.${side} contains an out-of-range value`);
        cluesValid = false;
        break;
      }
    }
  }
  if (cluesValid && isLatinComplete(puzzle.solution, size)) {
    const expected = cluesForSolution(puzzle.solution, size);
    for (const side of CLUE_SIDES) {
      for (let index = 0; index < size; index += 1) {
        const given = clues[side][index]!;
        if (given !== 0 && given !== expected[side][index]) {
          errors.push(`clues.${side}[${index}] contradicts the solution`);
        }
      }
    }
  }
  return errors;
}

// ---------------------------------------------------------------------------
// Solver (line-permutation propagation + MRV backtracking)
// ---------------------------------------------------------------------------

interface PermInfo {
  values: Uint8Array;
  forward: number;
  backward: number;
}

const permCache = new Map<number, PermInfo[]>();

function permutationsFor(size: number): PermInfo[] {
  const cached = permCache.get(size);
  if (cached) return cached;
  const results: PermInfo[] = [];
  const used = new Array<boolean>(size + 1).fill(false);
  const current: number[] = [];
  const walk = () => {
    if (current.length === size) {
      results.push({
        values: Uint8Array.from(current),
        forward: visibleCount(current),
        backward: visibleCount(current, true),
      });
      return;
    }
    for (let digit = 1; digit <= size; digit += 1) {
      if (used[digit]) continue;
      used[digit] = true;
      current.push(digit);
      walk();
      current.pop();
      used[digit] = false;
    }
  };
  walk();
  permCache.set(size, results);
  return results;
}

function lineCandidates(perms: PermInfo[], forwardClue: number, backwardClue: number): PermInfo[] {
  const forward = Number.isInteger(forwardClue) && forwardClue > 0 ? forwardClue : 0;
  const backward = Number.isInteger(backwardClue) && backwardClue > 0 ? backwardClue : 0;
  if (forward === 0 && backward === 0) return perms;
  return perms.filter(
    (perm) =>
      (forward === 0 || perm.forward === forward) && (backward === 0 || perm.backward === backward),
  );
}

function popcount(mask: number): number {
  let count = 0;
  let value = mask;
  while (value !== 0) {
    value &= value - 1;
    count += 1;
  }
  return count;
}

interface SolverContext {
  size: number;
  total: number;
  rowCands: PermInfo[][];
  colCands: PermInfo[][];
  rowUnion: Uint8Array;
  colUnion: Uint8Array;
  limit: number;
  count: number;
  solution: number[] | null;
  nodes: number;
}

/**
 * Generalized arc consistency over every row/column: allowed permutations are those matching
 * the cells' current domains and the line's clues; each cell keeps the union of its values.
 * Returns false on contradiction.
 */
function propagate(domains: Uint8Array, ctx: SolverContext): boolean {
  const { size, rowCands, colCands, rowUnion, colUnion } = ctx;
  let changed = true;
  while (changed) {
    changed = false;
    for (let row = 0; row < size; row += 1) {
      const cands = rowCands[row]!;
      const base = row * size;
      rowUnion.fill(0);
      let allowed = 0;
      for (let index = 0; index < cands.length; index += 1) {
        const perm = cands[index]!.values;
        let ok = true;
        for (let col = 0; col < size; col += 1) {
          if ((domains[base + col]! & (1 << (perm[col]! - 1))) === 0) {
            ok = false;
            break;
          }
        }
        if (!ok) continue;
        allowed += 1;
        for (let col = 0; col < size; col += 1) rowUnion[col] |= 1 << (perm[col]! - 1);
      }
      if (allowed === 0) return false;
      for (let col = 0; col < size; col += 1) {
        const cell = base + col;
        const next = domains[cell]! & rowUnion[col]!;
        if (next === 0) return false;
        if (next !== domains[cell]) {
          domains[cell] = next;
          changed = true;
        }
      }
    }
    for (let col = 0; col < size; col += 1) {
      const cands = colCands[col]!;
      colUnion.fill(0);
      let allowed = 0;
      for (let index = 0; index < cands.length; index += 1) {
        const perm = cands[index]!.values;
        let ok = true;
        for (let row = 0; row < size; row += 1) {
          if ((domains[row * size + col]! & (1 << (perm[row]! - 1))) === 0) {
            ok = false;
            break;
          }
        }
        if (!ok) continue;
        allowed += 1;
        for (let row = 0; row < size; row += 1) colUnion[row] |= 1 << (perm[row]! - 1);
      }
      if (allowed === 0) return false;
      for (let row = 0; row < size; row += 1) {
        const cell = row * size + col;
        const next = domains[cell]! & colUnion[row]!;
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

function recordSolution(domains: Uint8Array, ctx: SolverContext): void {
  const solution = new Array<number>(ctx.total);
  for (let cell = 0; cell < ctx.total; cell += 1) {
    const mask = domains[cell]!;
    if (popcount(mask) !== 1) {
      solution[cell] = 0;
      continue;
    }
    let digit = 0;
    for (let d = 0; d < ctx.size; d += 1) {
      if ((mask & (1 << d)) !== 0) digit = d + 1;
    }
    solution[cell] = digit;
  }
  ctx.count += 1;
  if (ctx.solution === null) ctx.solution = solution;
}

function search(domains: Uint8Array, ctx: SolverContext): void {
  if (ctx.count >= ctx.limit) return;
  ctx.nodes += 1;
  let bestCell = -1;
  let bestSize = ctx.size + 1;
  for (let cell = 0; cell < ctx.total; cell += 1) {
    const mask = domains[cell]!;
    if (mask === 0) return;
    const options = popcount(mask);
    if (options > 1 && options < bestSize) {
      bestSize = options;
      bestCell = cell;
      if (options === 2) break;
    }
  }
  if (bestCell === -1) {
    recordSolution(domains, ctx);
    return;
  }
  const mask = domains[bestCell]!;
  for (let digit = 0; digit < ctx.size; digit += 1) {
    if (ctx.count >= ctx.limit) return;
    if ((mask & (1 << digit)) === 0) continue;
    const next = domains.slice();
    next[bestCell] = 1 << digit;
    if (propagate(next, ctx)) search(next, ctx);
  }
}

export interface SolveResult {
  /** Number of solutions found, capped at `limit`. */
  count: number;
  /** First solution found (row-major), or null when unsolvable. */
  solution: number[] | null;
  /** Search nodes expanded (diagnostics / tests). */
  nodes: number;
}

function isClueArray(value: unknown, size: number): value is number[] {
  if (!Array.isArray(value) || value.length !== size) return false;
  for (const item of value) if (typeof item !== 'number' || !Number.isInteger(item)) return false;
  return true;
}

/**
 * Deterministic backtracking solver. Enumerates up to `limit` solutions; with limit = 2 a
 * puzzle has a unique solution iff `count === 1`.
 */
export function solvePuzzle(puzzle: CluePuzzle, limit = 2): SolveResult {
  const empty: SolveResult = { count: 0, solution: null, nodes: 0 };
  if (!puzzle || typeof puzzle !== 'object') return empty;
  const size = puzzle.size;
  if (!Number.isInteger(size) || size < 1 || size > 7) return empty;
  const clues = puzzle.clues;
  if (!clues || typeof clues !== 'object') return empty;
  if (
    !isClueArray(clues.top, size) ||
    !isClueArray(clues.bottom, size) ||
    !isClueArray(clues.left, size) ||
    !isClueArray(clues.right, size)
  ) {
    return empty;
  }
  const maxSolutions = Number.isFinite(limit) ? Math.max(1, Math.floor(limit)) : 1;
  for (const side of CLUE_SIDES) {
    for (const clue of clues[side]) {
      if (clue !== 0 && (clue < 1 || clue > size)) return empty;
    }
  }
  const perms = permutationsFor(size);
  const rowCands: PermInfo[][] = [];
  const colCands: PermInfo[][] = [];
  for (let index = 0; index < size; index += 1) {
    rowCands.push(lineCandidates(perms, clues.left[index]!, clues.right[index]!));
    colCands.push(lineCandidates(perms, clues.top[index]!, clues.bottom[index]!));
    if (rowCands[index]!.length === 0 || colCands[index]!.length === 0) return empty;
  }
  const total = size * size;
  const fullMask = (1 << size) - 1;
  const initial = new Uint8Array(total).fill(fullMask);
  const ctx: SolverContext = {
    size,
    total,
    rowCands,
    colCands,
    rowUnion: new Uint8Array(size),
    colUnion: new Uint8Array(size),
    limit: maxSolutions,
    count: 0,
    solution: null,
    nodes: 0,
  };
  if (!propagate(initial, ctx)) return empty;
  search(initial, ctx);
  return { count: ctx.count, solution: ctx.solution, nodes: ctx.nodes };
}

export function countSolutions(puzzle: CluePuzzle, limit = 2): number {
  return solvePuzzle(puzzle, limit).count;
}

/** True when the puzzle has exactly one solution. */
export function hasUniqueSolution(puzzle: CluePuzzle): boolean {
  return solvePuzzle(puzzle, 2).count === 1;
}

/** Returns the unique (or first) solution, or null when unsolvable. */
export function findSolution(puzzle: CluePuzzle): number[] | null {
  return solvePuzzle(puzzle, 1).solution;
}

// ---------------------------------------------------------------------------
// Generator (deterministic for a given difficulty + seed)
// ---------------------------------------------------------------------------

/** Builds a random Latin square using a seeded generator (deterministic per seed). */
export function randomLatinSquare(size: number, rng: () => number): number[] {
  const perms = permutationsFor(size).map((perm) => Array.from(perm.values));
  const order = shuffle(
    perms.map((_, index) => index),
    rng,
  );
  const grid = new Array<number>(size * size).fill(0);
  const colUsed = new Array<number>(size).fill(0);
  let budget = 5000;

  const placeRow = (row: number): boolean => {
    if (row === size) return true;
    if (budget <= 0) return false;
    for (let attempt = 0; attempt < order.length; attempt += 1) {
      budget -= 1;
      if (budget <= 0) return false;
      const perm = perms[order[(attempt + row * 7) % order.length]!]!;
      let ok = true;
      for (let col = 0; col < size; col += 1) {
        if ((colUsed[col]! & (1 << (perm[col]! - 1))) !== 0) {
          ok = false;
          break;
        }
      }
      if (!ok) continue;
      for (let col = 0; col < size; col += 1) {
        colUsed[col] = colUsed[col]! | (1 << (perm[col]! - 1));
        grid[row * size + col] = perm[col]!;
      }
      if (placeRow(row + 1)) return true;
      for (let col = 0; col < size; col += 1) {
        colUsed[col] = colUsed[col]! & ~(1 << (perm[col]! - 1));
        grid[row * size + col] = 0;
      }
    }
    return false;
  };

  if (!placeRow(0)) {
    // Guaranteed fallback: cyclic Latin square.
    for (let row = 0; row < size; row += 1) {
      for (let col = 0; col < size; col += 1) grid[row * size + col] = ((row + col) % size) + 1;
    }
  }
  return grid;
}

const MIN_CLUES: Record<DifficultyId, number> = {
  easy: 7,
  standard: 9,
  hard: 11,
};

/** Clues kept at or below this count are never removed (keeps generated puzzles approachable). */
const MAX_GENERATION_ATTEMPTS = 60;

export function generatePuzzle(difficulty: DifficultyId, seed: number): Puzzle {
  const def = getDifficulty(difficulty);
  const size = def.size;
  const rng = createRng(seed);
  const minClues = MIN_CLUES[difficulty];
  const slots: Array<{ side: ClueSide; index: number }> = [];
  for (const side of CLUE_SIDES) {
    for (let index = 0; index < size; index += 1) slots.push({ side, index });
  }

  let solution: number[] = [];
  let trial: Clues = { top: [], bottom: [], left: [], right: [] };
  let remaining = 0;

  for (let attempt = 0; attempt < MAX_GENERATION_ATTEMPTS; attempt += 1) {
    solution = randomLatinSquare(size, rng);
    const complete = cluesForSolution(solution, size);
    // Some Latin squares (e.g. cyclic ones) share their full clue set with another square;
    // a subset can never be unique in that case, so draw a fresh square.
    if (solvePuzzle({ size, clues: complete }, 2).count !== 1) continue;
    trial = {
      top: complete.top.slice(),
      bottom: complete.bottom.slice(),
      left: complete.left.slice(),
      right: complete.right.slice(),
    };
    shuffle(slots, rng);
    remaining = slots.length;
    for (const slot of slots) {
      if (remaining <= minClues) break;
      const previous = trial[slot.side][slot.index]!;
      trial[slot.side][slot.index] = 0;
      if (solvePuzzle({ size, clues: trial }, 2).count === 1) {
        remaining -= 1;
      } else {
        trial[slot.side][slot.index] = previous;
      }
    }
    break;
  }

  return {
    id: `${difficulty}-${normalizeSeed(seed)}`,
    difficulty,
    size,
    clues: trial,
    solution,
  };
}

// ---------------------------------------------------------------------------
// Stateful game engine
// ---------------------------------------------------------------------------

const MAX_UNDO = 200;

export interface SavedProgress {
  difficulty: DifficultyId;
  puzzleId: string;
  values: number[];
  notes: number[];
  elapsedMs: number;
  hintsUsed: number;
  status: GameStatus;
}

export interface SkyscrapersSettings {
  notesMode: boolean;
}

export function sanitizeSettings(value: unknown): SkyscrapersSettings {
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
  | {
      kind: 'value';
      cell: number;
      /** New value stored in the cell (0 when toggled off). */
      value: number;
      previous: number;
      conflict: boolean;
      won: boolean;
      notesCleaned: number;
    }
  | { kind: 'note'; cell: number; value: number; added: boolean };

export type EraseResult =
  { kind: 'ignored' } | { kind: 'erased'; cell: number; hadValue: boolean; hadNotes: boolean };

export interface HintResult {
  cell: number;
  value: number;
  won: boolean;
}

export interface ClueSlotStatus {
  /** Clue number; 0 means this edge has no clue. */
  clue: number;
  /** Visible buildings scanning the currently filled cells in this direction. */
  visible: number;
  /** True when every cell on the line is filled. */
  complete: boolean;
  /** True when the line is complete and its visible count equals the clue. */
  satisfied: boolean;
  /** True when the line is complete and its visible count differs from the clue. */
  violated: boolean;
}

export type ClueStatus = Record<ClueSide, ClueSlotStatus[]>;

export interface SkyscrapersEngineOptions {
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

function clueSlotStatus(line: number[], fromEnd: boolean, clue: number): ClueSlotStatus {
  let complete = true;
  for (const value of line) {
    if (value === 0) {
      complete = false;
      break;
    }
  }
  const visible = visibleCount(line, fromEnd);
  return {
    clue,
    visible,
    complete,
    satisfied: clue > 0 && complete && visible === clue,
    violated: clue > 0 && complete && visible !== clue,
  };
}

export class SkyscrapersEngine {
  readonly puzzle: Puzzle;
  readonly size: number;
  readonly total: number;

  values: number[];
  notes: number[];
  selected: number | null = null;
  hintsUsed = 0;
  status: GameStatus = 'playing';
  notesMode = false;

  private readonly fullMask: number;
  private undoStack: UndoEntry[] = [];
  private hasStarted = false;
  private accumulatedMs = 0;
  private runningSince: number | null = null;
  private pausedFlag = false;

  constructor(options: SkyscrapersEngineOptions) {
    const puzzle = options.puzzle;
    const errors = validatePuzzle(puzzle);
    if (errors.length > 0) throw new Error(`Invalid Skyscrapers puzzle: ${errors[0]}`);
    this.puzzle = puzzle;
    this.size = puzzle.size;
    this.total = puzzle.size * puzzle.size;
    this.fullMask = (1 << puzzle.size) - 1;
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

  // ---- selection -----------------------------------------------------------

  select(index: number | null): boolean {
    if (this.status !== 'playing' || this.pausedFlag) return false;
    if (index === null) {
      if (this.selected === null) return false;
      this.selected = null;
      return true;
    }
    if (!Number.isInteger(index) || index < 0 || index >= this.total) return false;
    if (this.selected === index) return false;
    this.selected = index;
    return true;
  }

  /** Moves the selection one cell; with no selection, selects the top-left cell. */
  moveSelection(deltaRow: number, deltaCol: number): boolean {
    if (this.status !== 'playing' || this.pausedFlag) return false;
    if (this.selected === null) {
      this.selected = 0;
      return true;
    }
    const row = Math.floor(this.selected / this.size);
    const col = this.selected % this.size;
    const nextRow = Math.min(this.size - 1, Math.max(0, row + deltaRow));
    const nextCol = Math.min(this.size - 1, Math.max(0, col + deltaCol));
    const next = nextRow * this.size + nextCol;
    if (next === this.selected) return false;
    this.selected = next;
    return true;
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
    if (!Number.isInteger(value) || value < 1 || value > this.size) return { kind: 'ignored' };
    const cell = this.selected;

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
    if (this.selected !== null && this.values[this.selected] !== solution[this.selected]) {
      target = this.selected;
    } else {
      for (let cell = 0; cell < this.total; cell += 1) {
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

  conflicts(): boolean[] {
    return findConflicts(this.values, this.size);
  }

  /** Real-time satisfaction for every edge clue (satisfied / violated / open). */
  clueStatus(): ClueStatus {
    const { size, clues } = this.puzzle;
    const top: ClueSlotStatus[] = [];
    const bottom: ClueSlotStatus[] = [];
    const left: ClueSlotStatus[] = [];
    const right: ClueSlotStatus[] = [];
    for (let index = 0; index < size; index += 1) {
      const row = rowOf(this.values, size, index);
      left.push(clueSlotStatus(row, false, clues.left[index]!));
      right.push(clueSlotStatus(row, true, clues.right[index]!));
      const col = columnOf(this.values, size, index);
      top.push(clueSlotStatus(col, false, clues.top[index]!));
      bottom.push(clueSlotStatus(col, true, clues.bottom[index]!));
    }
    return { top, bottom, left, right };
  }

  filledCount(): number {
    let count = 0;
    for (const value of this.values) if (value !== 0) count += 1;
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
    this.values = state.values.map((value) =>
      Number.isInteger(value) && value >= 0 && value <= this.size ? value : 0,
    );
    this.notes = Array.from({ length: this.total }, (_, cell) => {
      const raw = Array.isArray(state.notes) ? state.notes[cell] : 0;
      return typeof raw === 'number' && Number.isInteger(raw) && raw > 0 ? raw & this.fullMask : 0;
    });
    this.undoStack = [];
    this.selected = null;
    this.hintsUsed =
      typeof state.hintsUsed === 'number' &&
      Number.isInteger(state.hintsUsed) &&
      state.hintsUsed > 0
        ? Math.min(state.hintsUsed, 100000)
        : 0;
    const elapsedMs =
      typeof state.elapsedMs === 'number' && Number.isFinite(state.elapsedMs) && state.elapsedMs > 0
        ? Math.floor(state.elapsedMs)
        : 0;
    this.accumulatedMs = elapsedMs;
    this.hasStarted = elapsedMs > 0 || this.values.some((value) => value > 0);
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
    const row = Math.floor(cell / this.size);
    const col = cell % this.size;
    for (let k = 0; k < this.size; k += 1) {
      const rowPeer = row * this.size + k;
      if (rowPeer !== cell && this.values[rowPeer] === value) return true;
      const colPeer = k * this.size + col;
      if (colPeer !== cell && this.values[colPeer] === value) return true;
    }
    return false;
  }

  private cleanPeerNotes(cell: number, value: number): number {
    const row = Math.floor(cell / this.size);
    const col = cell % this.size;
    const bit = 1 << (value - 1);
    let cleaned = 0;
    for (let k = 0; k < this.size; k += 1) {
      const rowPeer = row * this.size + k;
      const colPeer = k * this.size + col;
      if (rowPeer !== cell && (this.notes[rowPeer]! & bit) !== 0) {
        this.notes[rowPeer] = this.notes[rowPeer]! & ~bit;
        cleaned += 1;
      }
      if (colPeer !== cell && (this.notes[colPeer]! & bit) !== 0) {
        this.notes[colPeer] = this.notes[colPeer]! & ~bit;
        cleaned += 1;
      }
    }
    return cleaned;
  }

  private checkWin(now: number): boolean {
    if (!isSolved(this.puzzle, this.values)) return false;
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
            ? Math.min(Math.floor(item.hints), 100000)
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
  const fullMask = (1 << size) - 1;
  const values = record.values.map((raw) => {
    if (typeof raw !== 'number' || !Number.isInteger(raw) || raw < 0 || raw > size) return 0;
    return raw;
  });
  const notes = Array.from({ length: total }, (_, cell) => {
    const raw = Array.isArray(record.notes) ? record.notes[cell] : 0;
    if (typeof raw !== 'number' || !Number.isInteger(raw) || raw <= 0) return 0;
    return raw & fullMask;
  });
  const elapsedRaw = record.elapsedMs;
  const elapsedMs =
    typeof elapsedRaw === 'number' && Number.isFinite(elapsedRaw) && elapsedRaw > 0
      ? Math.floor(elapsedRaw)
      : 0;
  const hintsRaw = record.hintsUsed;
  const hintsUsed =
    typeof hintsRaw === 'number' && Number.isInteger(hintsRaw) && hintsRaw > 0
      ? Math.min(hintsRaw, 100000)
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
