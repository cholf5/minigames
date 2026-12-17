/**
 * Pure KenKen (聪明格 / 算术数独) rules engine — no DOM, no sound, no storage at module scope.
 *
 * Model:
 * - An N×N grid holds digits 1..N; every row and every column contains each digit exactly once.
 * - Cages are orthogonally connected groups of cells. Each carries a target and an operator:
 *   `+` (sum), `−` (larger minus smaller, two cells only), `×` (product),
 *   `÷` (larger divided by smaller, two cells only, always exact) or `=` (single given cell).
 * - A puzzle is solved when the grid is a complete Latin square and every cage is satisfied.
 *
 * Includes:
 * - a seeded PRNG + deterministic generator (random Latin square → random cage partition →
 *   uniqueness check with the solver, retrying partitions until exactly one solution exists),
 * - a propagation/backtracking solver (MRV, hidden singles, exact cage feasibility pruning)
 *   that counts solutions (capped), finds a solution, and proves uniqueness,
 * - puzzle validation and cage/conflict helpers,
 * - the stateful game engine (selection, digit/note input, erase, undo, hint, reset, timer,
 *   pause/resume, win detection) and persistence sanitizers.
 */

export const DIFFICULTY_IDS = ['easy', 'standard', 'hard'] as const;
export type DifficultyId = (typeof DIFFICULTY_IDS)[number];

export type Operator = '+' | '-' | '*' | '/' | '=';

export const OPERATORS: readonly Operator[] = ['+', '-', '*', '/', '='];

export interface Cage {
  /** Index of this cage inside `puzzle.cages`. */
  id: number;
  /** Cell indices (row * size + col), sorted ascending. */
  cells: number[];
  target: number;
  op: Operator;
}

export interface Puzzle {
  difficulty: DifficultyId;
  seed: number;
  size: number;
  cages: Cage[];
  /** One valid solution (row-major); used for hints and uniqueness tests. */
  solution: number[];
}

export type GameStatus = 'playing' | 'won';

export interface DifficultyDef {
  id: DifficultyId;
  label: string;
  /** Square grid side length. */
  size: number;
  /** Largest allowed cage size in the main generation pass. */
  maxCageSize: number;
  /** Chance a new cage starts as a single given cell. */
  singleChance: number;
  /** Upper bound of single-cell cages (when growth is still possible). */
  maxSingles: number;
  /** Chance to keep growing a cage while it is below maxCageSize. */
  growChance: number;
  /** Chance to prefer × over + for cages with three or more cells. */
  mulWeight: number;
}

export const DIFFICULTIES: readonly DifficultyDef[] = [
  {
    id: 'easy',
    label: '入门',
    size: 4,
    maxCageSize: 2,
    singleChance: 0.16,
    maxSingles: 2,
    growChance: 0.94,
    mulWeight: 0.3,
  },
  {
    id: 'standard',
    label: '标准',
    size: 6,
    maxCageSize: 2,
    singleChance: 0.16,
    maxSingles: 3,
    growChance: 0.86,
    mulWeight: 0.38,
  },
  {
    id: 'hard',
    label: '困难',
    size: 6,
    maxCageSize: 3,
    singleChance: 0,
    maxSingles: 0,
    growChance: 0.95,
    mulWeight: 0.45,
  },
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

// ---------------------------------------------------------------------------
// Display helpers
// ---------------------------------------------------------------------------

const OP_SYMBOL: Record<Operator, string> = {
  '+': '+',
  '-': '−',
  '*': '×',
  '/': '÷',
  '=': '',
};

/** Compact cage label shown in the cage's first cell, e.g. `12+`, `3−`, `8×`, `2÷`, `5`. */
export function formatCageLabel(cage: Pick<Cage, 'target' | 'op'>): string {
  return `${cage.target}${OP_SYMBOL[cage.op]}`;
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
// Cage / puzzle validation helpers
// ---------------------------------------------------------------------------

const MAX_MULTI_PRODUCT = 360;
const MAX_GENERATION_ATTEMPTS = 80;

function neighborsOf(cell: number, size: number): number[] {
  const row = Math.floor(cell / size);
  const col = cell % size;
  const result: number[] = [];
  if (row > 0) result.push(cell - size);
  if (row < size - 1) result.push(cell + size);
  if (col > 0) result.push(cell - 1);
  if (col < size - 1) result.push(cell + 1);
  return result;
}

function isConnectedCells(cells: ReadonlySet<number>, size: number): boolean {
  if (cells.size === 0) return false;
  const start = cells.values().next().value as number;
  const visited = new Set<number>([start]);
  const queue: number[] = [start];
  while (queue.length > 0) {
    const current = queue.pop()!;
    for (const neighbor of neighborsOf(current, size)) {
      if (cells.has(neighbor) && !visited.has(neighbor)) {
        visited.add(neighbor);
        queue.push(neighbor);
      }
    }
  }
  return visited.size === cells.size;
}

/** Applies an operator to raw values; returns null when the operation is not well defined. */
function evaluateOperation(op: Operator, values: readonly number[]): number | null {
  if (values.length === 0) return null;
  switch (op) {
    case '=':
      return values.length === 1 ? values[0]! : null;
    case '+':
      return values.reduce((total, value) => total + value, 0);
    case '*':
      return values.reduce((total, value) => total * value, 1);
    case '-': {
      if (values.length !== 2) return null;
      return Math.abs(values[0]! - values[1]!);
    }
    case '/': {
      if (values.length !== 2) return null;
      const high = Math.max(values[0]!, values[1]!);
      const low = Math.min(values[0]!, values[1]!);
      if (low <= 0 || high % low !== 0) return null;
      return high / low;
    }
  }
}

/** True when every cell of the cage holds a digit and the cage's arithmetic equals its target. */
export function cageSatisfied(
  cage: Pick<Cage, 'cells' | 'target' | 'op'>,
  values: ArrayLike<number>,
): boolean {
  const vals: number[] = [];
  for (const cell of cage.cells) {
    const value = values[cell] ?? 0;
    if (!Number.isInteger(value) || value < 1) return false;
    vals.push(value);
  }
  return evaluateOperation(cage.op, vals) === cage.target;
}

/**
 * Structural validation plus solution consistency. Does not run the solver — pair with
 * `hasUniqueSolution` to assert that a puzzle is well-formed and admits exactly one solution.
 */
export function validatePuzzle(puzzle: Puzzle): string[] {
  const errors: string[] = [];
  const { size, cages, solution } = puzzle;
  if (!Number.isInteger(size) || size < 2 || size > 9) {
    return [`size must be an integer between 2 and 9, got ${size}`];
  }
  const total = size * size;
  let solutionValid = false;
  if (!Array.isArray(solution) || solution.length !== total) {
    errors.push('solution must contain size × size values');
  } else if (solution.some((value) => !Number.isInteger(value) || value < 1 || value > size)) {
    errors.push('solution values must be integers in 1..size');
  } else {
    solutionValid = true;
    for (let index = 0; index < size; index += 1) {
      const rowSeen = new Set<number>();
      const colSeen = new Set<number>();
      for (let k = 0; k < size; k += 1) {
        rowSeen.add(solution[index * size + k]!);
        colSeen.add(solution[k * size + index]!);
      }
      if (rowSeen.size !== size) {
        errors.push(`solution row ${index + 1} repeats a digit`);
        solutionValid = false;
      }
      if (colSeen.size !== size) {
        errors.push(`solution column ${index + 1} repeats a digit`);
        solutionValid = false;
      }
    }
  }

  if (!Array.isArray(cages) || cages.length === 0) {
    errors.push('puzzle must contain at least one cage');
    return errors;
  }

  const owners = new Array<number>(total).fill(0);
  cages.forEach((cage, index) => {
    if (!cage || !Array.isArray(cage.cells) || cage.cells.length === 0) {
      errors.push(`cage ${index} has no cells`);
      return;
    }
    const unique = new Set<number>();
    let cellsValid = true;
    for (const cell of cage.cells) {
      if (!Number.isInteger(cell) || cell < 0 || cell >= total) {
        errors.push(`cage ${index} has an out-of-range cell`);
        cellsValid = false;
        continue;
      }
      if (unique.has(cell)) {
        errors.push(`cage ${index} repeats a cell`);
        cellsValid = false;
      }
      unique.add(cell);
      owners[cell] = (owners[cell] ?? 0) + 1;
    }
    if (unique.size > 0 && !isConnectedCells(unique, size)) {
      errors.push(`cage ${index} is not orthogonally connected`);
    }
    const opOk = OPERATORS.includes(cage.op);
    if (!opOk) errors.push(`cage ${index} has an unknown operator`);
    const targetOk = Number.isInteger(cage.target) && cage.target >= 1;
    if (!targetOk) errors.push(`cage ${index} target must be a positive integer`);
    if (cage.op === '=') {
      if (cage.cells.length !== 1) {
        errors.push(`cage ${index}: "=" cages must contain exactly one cell`);
      }
    } else if (cage.op === '-' || cage.op === '/') {
      if (cage.cells.length !== 2) {
        errors.push(`cage ${index}: "${cage.op}" cages must contain exactly two cells`);
      }
    }
    if (cage.op === '/' && targetOk && cage.target < 2) {
      errors.push(`cage ${index}: division target must be at least 2`);
    }
    if (cage.op === '*' && cage.cells.length > 1 && targetOk && cage.target < 2) {
      errors.push(`cage ${index}: multi-cell multiplication target must be at least 2`);
    }
    if (solutionValid && cellsValid && opOk && targetOk) {
      const actual = evaluateOperation(
        cage.op,
        cage.cells.map((cell) => solution[cell]!),
      );
      if (actual !== null && actual !== cage.target) {
        errors.push(
          `cage ${index} target ${cage.target} does not match its solution value ${actual}`,
        );
      }
    }
  });

  const uncovered: number[] = [];
  const overlapping: number[] = [];
  for (let cell = 0; cell < total; cell += 1) {
    if ((owners[cell] ?? 0) === 0) uncovered.push(cell);
    else if ((owners[cell] ?? 0) > 1) overlapping.push(cell);
  }
  if (uncovered.length > 0) errors.push(`cells not covered by any cage: ${uncovered.join(', ')}`);
  if (overlapping.length > 0) {
    errors.push(`cells covered by more than one cage: ${overlapping.join(', ')}`);
  }
  return errors;
}

// ---------------------------------------------------------------------------
// Solver
// ---------------------------------------------------------------------------

/** Lookup tables for candidate bitmasks (values 1..9 map to bits 0..8). */
const MASK_LIMIT = 1 << 9;
const MASK_MIN = new Int8Array(MASK_LIMIT);
const MASK_MAX = new Int8Array(MASK_LIMIT);
const MASK_COUNT = new Int8Array(MASK_LIMIT);
for (let mask = 1; mask < MASK_LIMIT; mask += 1) {
  for (let value = 1; value <= 9; value += 1) {
    if ((mask & (1 << (value - 1))) === 0) continue;
    if (MASK_MIN[mask] === 0) MASK_MIN[mask] = value;
    MASK_MAX[mask] = value;
    MASK_COUNT[mask] = MASK_COUNT[mask]! + 1;
  }
}

interface IndexedPuzzle {
  size: number;
  total: number;
  fullMask: number;
  cageOf: Int16Array;
  cageCells: number[][];
  cageTargets: number[];
  cageOps: Operator[];
}

function indexPuzzle(puzzle: Puzzle): IndexedPuzzle {
  const { size } = puzzle;
  if (!Number.isInteger(size) || size < 2 || size > 9) {
    throw new Error('Puzzle size must be an integer between 2 and 9');
  }
  const total = size * size;
  const cageOf = new Int16Array(total).fill(-1);
  const cageCells: number[][] = [];
  const cageTargets: number[] = [];
  const cageOps: Operator[] = [];
  if (!Array.isArray(puzzle.cages)) throw new Error('Puzzle cages must be an array');
  for (const cage of puzzle.cages) {
    if (!cage || !Array.isArray(cage.cells) || cage.cells.length === 0) {
      throw new Error('Cage must contain at least one cell');
    }
    const cageIndex = cageCells.length;
    for (const cell of cage.cells) {
      if (!Number.isInteger(cell) || cell < 0 || cell >= total) {
        throw new Error('Cage cell is out of range');
      }
      if (cageOf[cell] !== -1) throw new Error('Cage cells must be disjoint');
      cageOf[cell] = cageIndex;
    }
    if (!Number.isInteger(cage.target) || cage.target < 1) {
      throw new Error('Cage target must be a positive integer');
    }
    if (!OPERATORS.includes(cage.op)) throw new Error('Cage operator is unknown');
    cageCells.push([...cage.cells]);
    cageTargets.push(cage.target);
    cageOps.push(cage.op);
  }
  for (let cell = 0; cell < total; cell += 1) {
    if (cageOf[cell] === -1) throw new Error('Cages must cover every cell');
  }
  return { size, total, fullMask: (1 << size) - 1, cageOf, cageCells, cageTargets, cageOps };
}

export interface SolutionSearchResult {
  /** Number of solutions found, capped at the requested limit. */
  count: number;
  /** First solution found (row-major), or null when unsolvable. */
  first: number[] | null;
  /** Backtracking nodes visited (useful as a rough difficulty signal). */
  nodes: number;
}

/**
 * Propagation/backtracking search. At every node it computes row/column candidates, applies
 * naked + hidden singles, then checks every cage for exact feasibility on those candidates
 * (allocation-free) before branching with MRV. Proves uniqueness when the limit is 2.
 */
function solveDetailed(puzzle: Puzzle, limit: number): SolutionSearchResult {
  if (!Number.isInteger(limit) || limit < 1) {
    throw new Error(`limit must be a positive integer, got ${limit}`);
  }
  const indexed = indexPuzzle(puzzle);
  const { size, total, fullMask, cageCells, cageTargets, cageOps } = indexed;
  const cageCount = cageCells.length;
  const values = new Array<number>(total).fill(0);
  const rowMask = new Array<number>(size).fill(0);
  const colMask = new Array<number>(size).fill(0);
  const candidates = new Int32Array(total);
  const scratchMasks = new Int32Array(total);
  const solutions: number[][] = [];
  let nodes = 0;

  const maskHasValue = (mask: number, value: number): boolean => {
    if (!Number.isInteger(value) || value < 1 || value > size) return false;
    return (mask & (1 << (value - 1))) !== 0;
  };

  const cellCandidates = (cell: number): number => {
    const row = Math.floor(cell / size);
    const col = cell % size;
    return fullMask & ~rowMask[row]! & ~colMask[col]!;
  };

  const cageFeasible = (cageIndex: number): boolean => {
    const cells = cageCells[cageIndex]!;
    const op = cageOps[cageIndex]!;
    const target = cageTargets[cageIndex]!;

    if (op === '=') {
      if (cells.length !== 1) return false;
      const cell = cells[0]!;
      const value = values[cell]!;
      if (value !== 0) return value === target;
      return maskHasValue(cellCandidates(cell), target);
    }

    if (op === '-' || op === '/') {
      if (cells.length !== 2) return false;
      const first = cells[0]!;
      const second = cells[1]!;
      const a = values[first]!;
      const b = values[second]!;
      const maskA = a === 0 ? cellCandidates(first) : 1 << (a - 1);
      const maskB = b === 0 ? cellCandidates(second) : 1 << (b - 1);
      if (maskA === 0 || maskB === 0) return false;
      if (op === '-') {
        if (a !== 0 && b !== 0) return Math.abs(a - b) === target;
        if (a !== 0) return maskHasValue(maskB, a + target) || maskHasValue(maskB, a - target);
        if (b !== 0) return maskHasValue(maskA, b + target) || maskHasValue(maskA, b - target);
        for (let value = 1; value <= size; value += 1) {
          if ((maskA & (1 << (value - 1))) === 0) continue;
          if (maskHasValue(maskB, value + target) || maskHasValue(maskB, value - target)) {
            return true;
          }
        }
        return false;
      }
      // op === '/'
      if (a !== 0 && b !== 0) {
        const high = Math.max(a, b);
        const low = Math.min(a, b);
        return low > 0 && high % low === 0 && high / low === target;
      }
      if (a !== 0) {
        if (maskHasValue(maskB, a * target)) return true;
        return a % target === 0 && maskHasValue(maskB, a / target);
      }
      if (b !== 0) {
        if (maskHasValue(maskA, b * target)) return true;
        return b % target === 0 && maskHasValue(maskA, b / target);
      }
      for (let low = 1; low * target <= size; low += 1) {
        const high = low * target;
        if ((maskA & (1 << (low - 1))) !== 0 && maskHasValue(maskB, high)) return true;
        if ((maskB & (1 << (low - 1))) !== 0 && maskHasValue(maskA, high)) return true;
      }
      return false;
    }

    // '+' or '*'
    let assignedSum = 0;
    let assignedProduct = 1;
    let open = 0;
    let minSum = 0;
    let maxSum = 0;
    let minProd = 1;
    let maxProd = 1;
    for (let index = 0; index < cells.length; index += 1) {
      const cell = cells[index]!;
      const value = values[cell]!;
      if (value !== 0) {
        assignedSum += value;
        assignedProduct *= value;
        continue;
      }
      const mask = cellCandidates(cell);
      if (mask === 0) return false;
      scratchMasks[open] = mask;
      open += 1;
      const low = MASK_MIN[mask]!;
      const high = MASK_MAX[mask]!;
      minSum += low;
      maxSum += high;
      minProd *= low;
      maxProd *= high;
    }

    if (op === '+') {
      const need = target - assignedSum;
      if (need < 0) return false;
      if (open === 0) return need === 0;
      if (need < minSum || need > maxSum) return false;
      if (open === 1) return maskHasValue(scratchMasks[0]!, need);
      if (open === 2) {
        const firstMask = scratchMasks[0]!;
        const secondMask = scratchMasks[1]!;
        for (let value = 1; value <= size; value += 1) {
          if ((firstMask & (1 << (value - 1))) === 0) continue;
          if (maskHasValue(secondMask, need - value)) return true;
        }
        return false;
      }
      return true;
    }

    // op === '*'
    if (target % assignedProduct !== 0) return false;
    const need = target / assignedProduct;
    if (open === 0) return need === 1;
    if (need < minProd || need > maxProd) return false;
    if (open === 1) {
      return need <= size && (scratchMasks[0]! & (1 << (need - 1))) !== 0;
    }
    if (open === 2) {
      const firstMask = scratchMasks[0]!;
      const secondMask = scratchMasks[1]!;
      for (let value = 1; value <= size; value += 1) {
        if ((firstMask & (1 << (value - 1))) === 0) continue;
        if (need % value !== 0) continue;
        const other = need / value;
        if (other <= size && (secondMask & (1 << (other - 1))) !== 0) return true;
      }
      return false;
    }
    return true;
  };

  const search = (): void => {
    if (solutions.length >= limit) return;
    nodes += 1;

    let bestCell = -1;
    let bestMask = 0;
    let bestCount = size + 1;
    for (let cell = 0; cell < total; cell += 1) {
      if (values[cell] !== 0) {
        candidates[cell] = 0;
        continue;
      }
      const mask = cellCandidates(cell);
      if (mask === 0) return;
      candidates[cell] = mask;
      const count = MASK_COUNT[mask]!;
      if (count < bestCount) {
        bestCount = count;
        bestCell = cell;
        bestMask = mask;
      }
    }

    for (let cageIndex = 0; cageIndex < cageCount; cageIndex += 1) {
      if (!cageFeasible(cageIndex)) return;
    }

    if (bestCell === -1) {
      solutions.push(values.slice());
      return;
    }

    if (bestCount > 1) {
      // Hidden singles + missing-digit detection over every row and column.
      let forced = false;
      for (let axis = 0; axis < 2 && !forced; axis += 1) {
        for (let unit = 0; unit < size; unit += 1) {
          const used = axis === 0 ? rowMask[unit]! : colMask[unit]!;
          let once = 0;
          let twice = 0;
          for (let k = 0; k < size; k += 1) {
            const cell = axis === 0 ? unit * size + k : k * size + unit;
            const mask = candidates[cell]!;
            twice |= once & mask;
            once |= mask;
          }
          if ((once | used) !== fullMask) return;
          const hidden = once & ~twice;
          if (hidden !== 0) {
            for (let k = 0; k < size; k += 1) {
              const cell = axis === 0 ? unit * size + k : k * size + unit;
              if ((candidates[cell]! & hidden) !== 0) {
                bestCell = cell;
                bestMask = hidden & -hidden;
                break;
              }
            }
            forced = true;
            break;
          }
        }
      }
    }

    const row = Math.floor(bestCell / size);
    const col = bestCell % size;
    const savedRow = rowMask[row]!;
    const savedCol = colMask[col]!;
    for (let value = 1; value <= size; value += 1) {
      const bit = 1 << (value - 1);
      if ((bestMask & bit) === 0) continue;
      values[bestCell] = value;
      rowMask[row] = savedRow | bit;
      colMask[col] = savedCol | bit;
      search();
      values[bestCell] = 0;
      rowMask[row] = savedRow;
      colMask[col] = savedCol;
      if (solutions.length >= limit) return;
    }
  };

  search();
  return { count: solutions.length, first: solutions[0] ?? null, nodes };
}

/** Counts solutions, stopping once `limit` solutions have been found (default 2 = uniqueness check). */
export function countSolutions(puzzle: Puzzle, limit = 2): number {
  return solveDetailed(puzzle, limit).count;
}

/** Detailed search (solution count up to limit, first solution, visited nodes). */
export function solvePuzzle(puzzle: Puzzle, limit = 2): SolutionSearchResult {
  return solveDetailed(puzzle, limit);
}

export function hasUniqueSolution(puzzle: Puzzle): boolean {
  return solveDetailed(puzzle, 2).count === 1;
}

/** Returns the first solution found, or null when the puzzle has no solution. */
export function findSolution(puzzle: Puzzle): number[] | null {
  return solveDetailed(puzzle, 1).first;
}

// ---------------------------------------------------------------------------
// Deterministic generator
// ---------------------------------------------------------------------------

function cyclicLatinSquare(size: number, rng: () => number): number[] {
  const rows = shuffle(
    Array.from({ length: size }, (_, index) => index),
    rng,
  );
  const cols = shuffle(
    Array.from({ length: size }, (_, index) => index),
    rng,
  );
  const symbols = shuffle(
    Array.from({ length: size }, (_, index) => index + 1),
    rng,
  );
  const grid = new Array<number>(size * size).fill(0);
  for (let row = 0; row < size; row += 1) {
    for (let col = 0; col < size; col += 1) {
      grid[rows[row]! * size + cols[col]!] = symbols[(row + col) % size]!;
    }
  }
  return grid;
}

function randomLatinSquare(size: number, rng: () => number): number[] {
  const total = size * size;
  const fullMask = (1 << size) - 1;
  const grid = new Array<number>(total).fill(0);
  const rowMask = new Array<number>(size).fill(0);
  const colMask = new Array<number>(size).fill(0);
  let steps = 0;
  const fill = (cell: number): boolean => {
    if (cell === total) return true;
    if (steps > 6000) return false;
    steps += 1;
    const row = Math.floor(cell / size);
    const col = cell % size;
    const mask = fullMask & ~rowMask[row]! & ~colMask[col]!;
    if (mask === 0) return false;
    const options: number[] = [];
    for (let value = 1; value <= size; value += 1) {
      if (mask & (1 << (value - 1))) options.push(value);
    }
    shuffle(options, rng);
    for (const value of options) {
      const bit = 1 << (value - 1);
      grid[cell] = value;
      rowMask[row] = rowMask[row]! | bit;
      colMask[col] = colMask[col]! | bit;
      if (fill(cell + 1)) return true;
      rowMask[row] = rowMask[row]! & ~bit;
      colMask[col] = colMask[col]! & ~bit;
    }
    grid[cell] = 0;
    return false;
  };
  if (fill(0)) return grid;
  return cyclicLatinSquare(size, rng);
}

interface PartitionConfig {
  maxCageSize: number;
  singleChance: number;
  maxSingles: number;
  growChance: number;
}

function partitionIntoCages(size: number, config: PartitionConfig, rng: () => number): number[][] {
  const total = size * size;
  const owner = new Int16Array(total).fill(-1);
  const cages: number[][] = [];
  const intendedSingles: boolean[] = [];
  const forcedSingles: number[] = [];
  let singles = 0;
  let assigned = 0;

  const unassignedDegree = (cell: number): number => {
    let degree = 0;
    for (const neighbor of neighborsOf(cell, size)) {
      if (owner[neighbor] === -1) degree += 1;
    }
    return degree;
  };

  // True when claiming `candidate` would leave some unassigned neighbour without any free
  // neighbour of its own (a stranded singleton waiting to happen).
  const strandsCell = (candidate: number): boolean => {
    for (const neighbor of neighborsOf(candidate, size)) {
      if (owner[neighbor] !== -1) continue;
      let free = 0;
      for (const other of neighborsOf(neighbor, size)) {
        if (other !== candidate && owner[other] === -1) free += 1;
      }
      if (free === 0) return true;
    }
    return false;
  };

  while (assigned < total) {
    // Seed each cage at the most constrained (fewest free neighbours) unassigned cell.
    let start = -1;
    let bestDegree = Number.POSITIVE_INFINITY;
    let ties = 0;
    for (let cell = 0; cell < total; cell += 1) {
      if (owner[cell] !== -1) continue;
      const degree = unassignedDegree(cell);
      if (degree < bestDegree) {
        bestDegree = degree;
        start = cell;
        ties = 1;
      } else if (degree === bestDegree) {
        ties += 1;
        if (randInt(rng, ties) === 0) start = cell;
      }
    }
    if (start === -1) break;

    const cageIndex = cages.length;
    const cells = [start];
    owner[start] = cageIndex;
    assigned += 1;
    const single = singles < config.maxSingles && rng() < config.singleChance;
    if (!single && config.maxCageSize > 1) {
      const mustGrow = singles >= config.maxSingles;
      const frontier: number[] = [];
      const inFrontier = new Set<number>();
      const addFrontier = (cell: number): void => {
        for (const neighbor of neighborsOf(cell, size)) {
          if (owner[neighbor] === -1 && !inFrontier.has(neighbor)) {
            frontier.push(neighbor);
            inFrontier.add(neighbor);
          }
        }
      };
      addFrontier(start);
      while (cells.length < config.maxCageSize && frontier.length > 0) {
        if (!mustGrow && rng() >= config.growChance) break;
        const safe: number[] = [];
        for (let index = 0; index < frontier.length; index += 1) {
          const candidate = frontier[index]!;
          if (owner[candidate] === -1 && !strandsCell(candidate)) safe.push(index);
        }
        const pick =
          safe.length > 0 ? safe[randInt(rng, safe.length)]! : randInt(rng, frontier.length);
        const next = frontier[pick]!;
        frontier.splice(pick, 1);
        inFrontier.delete(next);
        if (owner[next] !== -1) continue;
        cells.push(next);
        owner[next] = cageIndex;
        assigned += 1;
        addFrontier(next);
      }
    }
    if (cells.length === 1) {
      singles += 1;
      if (!single) forcedSingles.push(cageIndex);
    }
    intendedSingles.push(single);
    cages.push(cells);
  }

  // Growth can occasionally strand a cell whose neighbours were already claimed. Repair those
  // unintended singletons by folding them into an adjacent cage with spare capacity (or pairing
  // two stranded singletons), so difficulty knobs like maxSingles=0 stay meaningful.
  const active = new Array<boolean>(cages.length).fill(true);
  for (const cageIndex of forcedSingles) {
    if (!active[cageIndex] || cages[cageIndex]!.length !== 1) continue;
    const cell = cages[cageIndex]![0]!;
    let target = -1;
    let targetSize = Number.POSITIVE_INFINITY;
    for (const neighbor of neighborsOf(cell, size)) {
      const other = owner[neighbor]!;
      if (other === cageIndex || !active[other] || intendedSingles[other]) continue;
      const otherSize = cages[other]!.length;
      if (otherSize + 1 <= config.maxCageSize && otherSize < targetSize) {
        target = other;
        targetSize = otherSize;
      }
    }
    if (target === -1) {
      for (const neighbor of neighborsOf(cell, size)) {
        const other = owner[neighbor]!;
        if (other === cageIndex || !active[other] || intendedSingles[other]) continue;
        if (cages[other]!.length === 1 && config.maxCageSize >= 2) {
          target = other;
          break;
        }
      }
    }
    if (target === -1) continue;
    cages[target]!.push(cell);
    owner[cell] = target;
    cages[cageIndex] = [];
    active[cageIndex] = false;
  }
  const result: number[][] = [];
  for (let index = 0; index < cages.length; index += 1) {
    if (!active[index]) continue;
    const cells = cages[index]!;
    cells.sort((a, b) => a - b);
    result.push(cells);
  }
  return result;
}

function chooseOperation(
  values: readonly number[],
  rng: () => number,
  mulWeight: number,
): { op: Operator; target: number } {
  const count = values.length;
  if (count === 1) return { op: '=', target: values[0]! };
  const sum = values.reduce((total, value) => total + value, 0);
  const product = values.reduce((total, value) => total * value, 1);
  if (count === 2) {
    const a = values[0]!;
    const b = values[1]!;
    const diff = Math.abs(a - b);
    const high = Math.max(a, b);
    const low = Math.min(a, b);
    const options: { op: Operator; target: number }[] = [{ op: '+', target: sum }];
    if (product >= 2) options.push({ op: '*', target: product });
    if (diff >= 1) options.push({ op: '-', target: diff });
    if (low > 0 && high % low === 0 && high / low >= 2) {
      options.push({ op: '/', target: high / low });
    }
    return options[randInt(rng, options.length)]!;
  }
  if (product >= 2 && product <= MAX_MULTI_PRODUCT && rng() < mulWeight) {
    return { op: '*', target: product };
  }
  return { op: '+', target: sum };
}

/**
 * Deterministically generates a KenKen puzzle from `seed`. The returned puzzle is guaranteed to
 * have exactly one solution (the solver verifies every candidate partition; retries use the same
 * seeded stream; an all-single fallback keeps the guarantee absolute).
 */
export function generatePuzzle(difficulty: DifficultyId, seed: number): Puzzle {
  const def = getDifficulty(difficulty);
  const normalizedSeed = normalizeSeed(seed);
  const rng = createRng(normalizedSeed);
  const { size } = def;
  const total = size * size;
  const solution = randomLatinSquare(size, rng);

  const attemptCages = (config: PartitionConfig, attempts: number): Cage[] | null => {
    for (let attempt = 0; attempt < attempts; attempt += 1) {
      const rawCages = partitionIntoCages(size, config, rng);
      const cages: Cage[] = rawCages.map((cells, id) => {
        const values = cells.map((cell) => solution[cell]!);
        const { op, target } = chooseOperation(values, rng, def.mulWeight);
        return { id, cells, target, op };
      });
      const candidate: Puzzle = { difficulty, seed: normalizedSeed, size, cages, solution };
      if (solveDetailed(candidate, 2).count === 1) return cages;
    }
    return null;
  };

  const mainConfig: PartitionConfig = {
    maxCageSize: def.maxCageSize,
    singleChance: def.singleChance,
    maxSingles: def.maxSingles,
    growChance: def.growChance,
  };
  let cages = attemptCages(mainConfig, MAX_GENERATION_ATTEMPTS);
  if (!cages) {
    const fallbackConfig: PartitionConfig = {
      maxCageSize: Math.min(2, size),
      singleChance: 0.45,
      maxSingles: total,
      growChance: 0.6,
    };
    cages = attemptCages(fallbackConfig, MAX_GENERATION_ATTEMPTS);
  }
  if (!cages) {
    // Absolute last resort: every cell becomes a single given cage (always unique).
    cages = Array.from({ length: total }, (_, cell) => ({
      id: cell,
      cells: [cell],
      target: solution[cell]!,
      op: '=' as Operator,
    }));
  }
  return { difficulty, seed: normalizedSeed, size, cages, solution };
}

// ---------------------------------------------------------------------------
// Grid helpers
// ---------------------------------------------------------------------------

/** Marks cells whose value duplicates another filled cell in the same row or column. */
export function findConflicts(values: ArrayLike<number>, size: number): boolean[] {
  const total = size * size;
  const result = new Array<boolean>(total).fill(false);
  for (let unit = 0; unit < size; unit += 1) {
    for (let axis = 0; axis < 2; axis += 1) {
      const seen = new Map<number, number>();
      for (let k = 0; k < size; k += 1) {
        const cell = axis === 0 ? unit * size + k : k * size + unit;
        const value = values[cell] ?? 0;
        if (value === 0) continue;
        const first = seen.get(value);
        if (first === undefined) {
          seen.set(value, cell);
        } else {
          result[cell] = true;
          result[first] = true;
        }
      }
    }
  }
  return result;
}

export function isLatinComplete(values: ArrayLike<number>, size: number): boolean {
  const total = size * size;
  if (values.length !== total) return false;
  for (let index = 0; index < size; index += 1) {
    const rowSeen = new Set<number>();
    const colSeen = new Set<number>();
    for (let k = 0; k < size; k += 1) {
      const rowValue = values[index * size + k] ?? 0;
      const colValue = values[k * size + index] ?? 0;
      if (!Number.isInteger(rowValue) || rowValue < 1 || rowValue > size) return false;
      if (!Number.isInteger(colValue) || colValue < 1 || colValue > size) return false;
      rowSeen.add(rowValue);
      colSeen.add(colValue);
    }
    if (rowSeen.size !== size || colSeen.size !== size) return false;
  }
  return true;
}

/** Victory test: full Latin square and every cage satisfied. */
export function isSolved(puzzle: Puzzle, values: ArrayLike<number>): boolean {
  if (!isLatinComplete(values, puzzle.size)) return false;
  for (const cage of puzzle.cages) {
    if (!cageSatisfied(cage, values)) return false;
  }
  return true;
}

// ---------------------------------------------------------------------------
// Stateful game engine
// ---------------------------------------------------------------------------

const MAX_UNDO = 200;

export interface SavedProgress {
  difficulty: DifficultyId;
  seed: number;
  values: number[];
  notes: number[];
  elapsedMs: number;
  hintsUsed: number;
  status: GameStatus;
}

export interface KenKenSettings {
  notesMode: boolean;
}

export function sanitizeSettings(value: unknown): KenKenSettings {
  if (value && typeof value === 'object') {
    const record = value as Record<string, unknown>;
    if (typeof record.notesMode === 'boolean') return { notesMode: record.notesMode };
  }
  return { notesMode: false };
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
      cageCompleted: boolean;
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

export interface CageState {
  filled: number;
  total: number;
  complete: boolean;
  satisfied: boolean;
}

export interface KenKenEngineOptions {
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

export class KenKenEngine {
  readonly puzzle: Puzzle;
  readonly size: number;
  readonly total: number;
  /** For each cell, the index of its cage in `puzzle.cages`. */
  readonly cageOf: Int16Array;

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

  constructor(options: KenKenEngineOptions) {
    const puzzle = options.puzzle;
    const errors = validatePuzzle(puzzle);
    if (errors.length > 0) throw new Error(`Invalid KenKen puzzle: ${errors[0]}`);
    const indexed = indexPuzzle(puzzle);
    this.puzzle = puzzle;
    this.size = puzzle.size;
    this.total = puzzle.size * puzzle.size;
    this.cageOf = indexed.cageOf;
    this.fullMask = indexed.fullMask;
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

  get cageCount(): number {
    return this.puzzle.cages.length;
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
    const cageIndex = this.cageOf[cell]!;
    const wasCageComplete = this.isCageComplete(cageIndex);

    this.values[cell] = next;
    this.notes[cell] = 0;
    let notesCleaned = 0;
    if (next !== 0) notesCleaned = this.cleanPeerNotes(cell, next);

    const conflict = next !== 0 && this.peerHasValue(cell, next);
    const cageCompleted =
      next !== 0 &&
      !wasCageComplete &&
      this.isCageComplete(cageIndex) &&
      cageSatisfied(this.puzzle.cages[cageIndex]!, this.values);
    const won = next !== 0 && this.checkWin(now);
    return {
      kind: 'value',
      cell,
      value: next,
      previous,
      conflict,
      won,
      cageCompleted,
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

  cageStates(): CageState[] {
    return this.puzzle.cages.map((cage) => {
      let filled = 0;
      for (const cell of cage.cells) {
        if (this.values[cell] !== 0) filled += 1;
      }
      const complete = filled === cage.cells.length;
      return {
        filled,
        total: cage.cells.length,
        complete,
        satisfied: complete && cageSatisfied(cage, this.values),
      };
    });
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
      seed: this.puzzle.seed,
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

  private isCageComplete(cageIndex: number): boolean {
    for (const cell of this.puzzle.cages[cageIndex]!.cells) {
      if (this.values[cell] === 0) return false;
    }
    return true;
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
  if (typeof record.seed !== 'number' || !Number.isFinite(record.seed)) return null;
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
    seed: normalizeSeed(record.seed),
    values,
    notes,
    elapsedMs,
    hintsUsed,
    status,
  };
}
