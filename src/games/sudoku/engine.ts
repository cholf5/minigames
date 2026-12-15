/**
 * Pure Sudoku rules engine (no DOM).
 *
 * Includes:
 * - a bitmask + MRV backtracking solver and solution counter (uniqueness checking),
 * - puzzle generation by digging holes from a random full grid while preserving a unique solution,
 * - step-wise (synchronously drainable / asynchronously chunked) generation for responsive UI,
 * - conflict detection, candidate / notes helpers and best-time persistence helpers,
 * - `SudokuEngine`, the stateful game state machine (input, notes, hints, undo, timer, pause, win).
 */

export const SIZE = 9;
export const BOX_SIZE = 3;
export const CELL_COUNT = SIZE * SIZE;
/** Bits 0..8 represent digits 1..9. */
export const ALL_DIGITS_MASK = 0x1ff;

export const DIFFICULTY_IDS = ['easy', 'normal', 'hard', 'expert'] as const;
export type DifficultyId = (typeof DIFFICULTY_IDS)[number];

export interface DifficultyDef {
  id: DifficultyId;
  label: string;
  /** Number of clues (given digits) kept in the generated puzzle. */
  clues: number;
}

export const DIFFICULTIES: readonly DifficultyDef[] = [
  { id: 'easy', label: '简单', clues: 42 },
  { id: 'normal', label: '普通', clues: 34 },
  { id: 'hard', label: '困难', clues: 28 },
  { id: 'expert', label: '专家', clues: 24 },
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

export function rowOf(index: number): number {
  return Math.floor(index / SIZE);
}

export function colOf(index: number): number {
  return index % SIZE;
}

export function boxOf(index: number): number {
  return Math.floor(rowOf(index) / BOX_SIZE) * BOX_SIZE + Math.floor(colOf(index) / BOX_SIZE);
}

// Precomputed geometry tables for the hot solver loop.
const ROW_OF = new Uint8Array(CELL_COUNT);
const COL_OF = new Uint8Array(CELL_COUNT);
const BOX_OF = new Uint8Array(CELL_COUNT);
for (let index = 0; index < CELL_COUNT; index += 1) {
  ROW_OF[index] = rowOf(index);
  COL_OF[index] = colOf(index);
  BOX_OF[index] = boxOf(index);
}

const POPCOUNT = new Uint8Array(512);
const BIT_DIGIT = new Uint8Array(512);
for (let mask = 1; mask < 512; mask += 1) {
  POPCOUNT[mask] = POPCOUNT[mask >> 1]! + (mask & 1);
}
for (let digit = 1; digit <= SIZE; digit += 1) {
  BIT_DIGIT[1 << (digit - 1)] = digit;
}

function rowPositions(row: number): number[] {
  const positions: number[] = [];
  for (let col = 0; col < SIZE; col += 1) positions.push(row * SIZE + col);
  return positions;
}

function colPositions(col: number): number[] {
  const positions: number[] = [];
  for (let row = 0; row < SIZE; row += 1) positions.push(row * SIZE + col);
  return positions;
}

function boxPositions(box: number): number[] {
  const positions: number[] = [];
  const startRow = Math.floor(box / BOX_SIZE) * BOX_SIZE;
  const startCol = (box % BOX_SIZE) * BOX_SIZE;
  for (let dr = 0; dr < BOX_SIZE; dr += 1) {
    for (let dc = 0; dc < BOX_SIZE; dc += 1) {
      positions.push((startRow + dr) * SIZE + startCol + dc);
    }
  }
  return positions;
}

const UNITS: readonly (readonly number[])[] = [
  ...Array.from({ length: SIZE }, (_, row) => rowPositions(row)),
  ...Array.from({ length: SIZE }, (_, col) => colPositions(col)),
  ...Array.from({ length: SIZE }, (_, box) => boxPositions(box)),
];

// ---------------------------------------------------------------------------
// Solver
// ---------------------------------------------------------------------------

interface Masks {
  rows: Uint16Array;
  cols: Uint16Array;
  boxes: Uint16Array;
}

function emptyMasks(): Masks {
  return {
    rows: new Uint16Array(SIZE),
    cols: new Uint16Array(SIZE),
    boxes: new Uint16Array(SIZE),
  };
}

/** Fills `cells` from `puzzle` and builds digit masks. Returns false on invalid/contradictory input. */
function loadGrid(puzzle: ArrayLike<number>, cells: Int8Array, masks: Masks): boolean {
  if (puzzle.length !== CELL_COUNT) return false;
  masks.rows.fill(0);
  masks.cols.fill(0);
  masks.boxes.fill(0);
  for (let index = 0; index < CELL_COUNT; index += 1) {
    const value = puzzle[index]!;
    if (!Number.isInteger(value) || value < 0 || value > SIZE) return false;
    cells[index] = value;
    if (value === 0) continue;
    const bit = 1 << (value - 1);
    const row = ROW_OF[index]!;
    const col = COL_OF[index]!;
    const box = BOX_OF[index]!;
    if ((masks.rows[row]! & bit) !== 0 || (masks.cols[col]! & bit) !== 0) return false;
    if ((masks.boxes[box]! & bit) !== 0) return false;
    masks.rows[row]! |= bit;
    masks.cols[col]! |= bit;
    masks.boxes[box]! |= bit;
  }
  return true;
}

function shuffledBits(mask: number, rng: () => number): number[] {
  const bits: number[] = [];
  let rest = mask;
  while (rest !== 0) {
    const bit = rest & -rest;
    rest ^= bit;
    bits.push(bit);
  }
  for (let index = bits.length - 1; index > 0; index -= 1) {
    const swap = Math.max(0, Math.min(index, Math.floor(rng() * (index + 1))));
    const current = bits[index]!;
    bits[index] = bits[swap]!;
    bits[swap] = current;
  }
  return bits;
}

/** Depth-first search that fills the first solution found (optionally randomized). */
function searchFirst(cells: Int8Array, masks: Masks, rng: (() => number) | null): boolean {
  let best = -1;
  let bestMask = 0;
  let bestCount = SIZE + 1;
  for (let index = 0; index < CELL_COUNT; index += 1) {
    if (cells[index] !== 0) continue;
    const mask =
      ALL_DIGITS_MASK &
      ~(masks.rows[ROW_OF[index]!]! | masks.cols[COL_OF[index]!]! | masks.boxes[BOX_OF[index]!]!);
    if (mask === 0) return false;
    const count = POPCOUNT[mask]!;
    if (count < bestCount) {
      best = index;
      bestMask = mask;
      bestCount = count;
      if (count === 1) break;
    }
  }
  if (best === -1) return true;

  const row = ROW_OF[best]!;
  const col = COL_OF[best]!;
  const box = BOX_OF[best]!;
  const candidates = rng ? shuffledBits(bestMask, rng) : maskToBits(bestMask);
  for (const bit of candidates) {
    cells[best] = BIT_DIGIT[bit]!;
    masks.rows[row]! |= bit;
    masks.cols[col]! |= bit;
    masks.boxes[box]! |= bit;
    if (searchFirst(cells, masks, rng)) return true;
    cells[best] = 0;
    masks.rows[row]! ^= bit;
    masks.cols[col]! ^= bit;
    masks.boxes[box]! ^= bit;
  }
  return false;
}

function maskToBits(mask: number): number[] {
  const bits: number[] = [];
  let rest = mask;
  while (rest !== 0) {
    const bit = rest & -rest;
    rest ^= bit;
    bits.push(bit);
  }
  return bits;
}

/** Counts solutions up to `limit`; stops early once `limit` is reached. */
function searchCount(cells: Int8Array, masks: Masks, limit: number): number {
  let best = -1;
  let bestMask = 0;
  let bestCount = SIZE + 1;
  for (let index = 0; index < CELL_COUNT; index += 1) {
    if (cells[index] !== 0) continue;
    const mask =
      ALL_DIGITS_MASK &
      ~(masks.rows[ROW_OF[index]!]! | masks.cols[COL_OF[index]!]! | masks.boxes[BOX_OF[index]!]!);
    if (mask === 0) return 0;
    const count = POPCOUNT[mask]!;
    if (count < bestCount) {
      best = index;
      bestMask = mask;
      bestCount = count;
      if (count === 1) break;
    }
  }
  if (best === -1) return 1;

  const row = ROW_OF[best]!;
  const col = COL_OF[best]!;
  const box = BOX_OF[best]!;
  let total = 0;
  let rest = bestMask;
  while (rest !== 0) {
    const bit = rest & -rest;
    rest ^= bit;
    cells[best] = BIT_DIGIT[bit]!;
    masks.rows[row]! |= bit;
    masks.cols[col]! |= bit;
    masks.boxes[box]! |= bit;
    total += searchCount(cells, masks, limit - total);
    cells[best] = 0;
    masks.rows[row]! ^= bit;
    masks.cols[col]! ^= bit;
    masks.boxes[box]! ^= bit;
    if (total >= limit) return total;
  }
  return total;
}

/** Returns the first solution for a puzzle, or null when it has none (or is invalid). */
export function solveSudoku(puzzle: readonly number[]): number[] | null {
  const cells = new Int8Array(CELL_COUNT);
  const masks = emptyMasks();
  if (!loadGrid(puzzle, cells, masks)) return null;
  if (!searchFirst(cells, masks, null)) return null;
  return Array.from(cells);
}

/** Counts solutions of a puzzle, stopping once `limit` solutions have been found. */
export function countSolutions(puzzle: readonly number[], limit = 2): number {
  if (!Number.isInteger(limit) || limit < 1) throw new Error(`limit must be >= 1, got ${limit}`);
  const cells = new Int8Array(CELL_COUNT);
  const masks = emptyMasks();
  if (!loadGrid(puzzle, cells, masks)) return 0;
  return searchCount(cells, masks, limit);
}

export function hasUniqueSolution(puzzle: readonly number[]): boolean {
  return countSolutions(puzzle, 2) === 1;
}

/** Generates a random complete valid 9×9 grid. */
export function generateSolution(rng: () => number = Math.random): number[] {
  const cells = new Int8Array(CELL_COUNT);
  const masks = emptyMasks();
  const solved = searchFirst(cells, masks, rng);
  if (!solved) throw new Error('Failed to generate a complete Sudoku solution');
  return Array.from(cells);
}

function shuffledIndices(rng: () => number): number[] {
  const indices = Array.from({ length: CELL_COUNT }, (_, index) => index);
  for (let index = indices.length - 1; index > 0; index -= 1) {
    const swap = Math.max(0, Math.min(index, Math.floor(rng() * (index + 1))));
    const current = indices[index]!;
    indices[index] = indices[swap]!;
    indices[swap] = current;
  }
  return indices;
}

// ---------------------------------------------------------------------------
// Puzzle generation
// ---------------------------------------------------------------------------

export interface Puzzle {
  difficulty: DifficultyId;
  /** 81 cells, 0 = empty. Guaranteed to have exactly one solution. */
  puzzle: number[];
  /** The unique 81-cell solution. */
  solution: number[];
  /** Number of given clues in `puzzle`. */
  clues: number;
}

/** How many fresh grids to try before accepting the sparsest unique puzzle found so far. */
const MAX_GENERATION_ATTEMPTS = 6;

/**
 * Generator that yields once per dig attempt so callers can either drain it synchronously
 * (`generatePuzzle`) or spread it across event-loop slices (`generatePuzzleAsync`).
 */
export function* generatePuzzleSteps(
  difficulty: DifficultyId,
  rng: () => number = Math.random,
): Generator<void, Puzzle, void> {
  const def = getDifficulty(difficulty);
  let fallback: Puzzle | null = null;

  for (let attempt = 0; attempt < MAX_GENERATION_ATTEMPTS; attempt += 1) {
    const solution = generateSolution(rng);
    const puzzle = solution.slice();
    const order = shuffledIndices(rng);
    let clues = CELL_COUNT;

    for (const index of order) {
      if (clues <= def.clues) break;
      const saved = puzzle[index]!;
      if (saved === 0) continue;
      puzzle[index] = 0;
      // Let the caller breathe between uniqueness checks.
      yield;
      if (searchCountGrid(puzzle) === 1) {
        clues -= 1;
      } else {
        puzzle[index] = saved;
      }
    }

    if (clues <= def.clues) {
      return { difficulty: def.id, puzzle, solution, clues };
    }
    if (!fallback || clues < fallback.clues) {
      fallback = { difficulty: def.id, puzzle, solution, clues };
    }
  }

  if (fallback) return fallback;
  throw new Error('Failed to generate a Sudoku puzzle');
}

function searchCountGrid(puzzle: readonly number[]): number {
  const cells = new Int8Array(CELL_COUNT);
  const masks = emptyMasks();
  loadGrid(puzzle, cells, masks);
  return searchCount(cells, masks, 2);
}

/** Generates a puzzle synchronously (used by tests and simple callers). */
export function generatePuzzle(
  difficulty: DifficultyId = DEFAULT_DIFFICULTY,
  rng: () => number = Math.random,
): Puzzle {
  const iterator = generatePuzzleSteps(difficulty, rng);
  let next = iterator.next();
  while (!next.done) next = iterator.next();
  return next.value;
}

export class GenerationAbortedError extends Error {
  constructor() {
    super('Sudoku generation aborted');
    this.name = 'GenerationAbortedError';
  }
}

export interface AsyncGenerateOptions {
  signal?: AbortSignal;
  rng?: () => number;
  /** Milliseconds of uninterrupted work before yielding to the event loop. */
  sliceMs?: number;
  /** Override the yield primitive (mainly for tests). */
  yieldToMain?: () => Promise<void>;
}

function defaultYieldToMain(): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, 0);
  });
}

/**
 * Generates a puzzle without blocking the main thread: work is sliced by `sliceMs`
 * (default 8ms) and yields between slices. Rejects with `GenerationAbortedError` when
 * `signal` is aborted.
 */
export async function generatePuzzleAsync(
  difficulty: DifficultyId,
  options: AsyncGenerateOptions = {},
): Promise<Puzzle> {
  const { signal, rng = Math.random, sliceMs = 8, yieldToMain = defaultYieldToMain } = options;
  if (signal?.aborted) throw new GenerationAbortedError();

  const iterator = generatePuzzleSteps(difficulty, rng);
  let sliceStart = Date.now();
  for (;;) {
    if (signal?.aborted) throw new GenerationAbortedError();
    const next = iterator.next();
    if (next.done) return next.value;
    if (Date.now() - sliceStart >= sliceMs) {
      await yieldToMain();
      if (signal?.aborted) throw new GenerationAbortedError();
      sliceStart = Date.now();
    }
  }
}

// ---------------------------------------------------------------------------
// Board helpers: conflicts, candidates, notes
// ---------------------------------------------------------------------------

/**
 * Returns a per-cell conflict flag: a cell is conflicting when its digit repeats in the
 * same row, column or 3×3 box (all cells sharing the repeated digit are flagged).
 */
export function computeConflicts(values: readonly number[]): boolean[] {
  const flags = new Array<boolean>(CELL_COUNT).fill(false);
  if (values.length !== CELL_COUNT) return flags;
  for (const unit of UNITS) {
    const positionsByDigit = new Map<number, number[]>();
    for (const index of unit) {
      const value = values[index]!;
      if (value < 1 || value > SIZE) continue;
      const existing = positionsByDigit.get(value);
      if (existing) existing.push(index);
      else positionsByDigit.set(value, [index]);
    }
    for (const positions of positionsByDigit.values()) {
      if (positions.length < 2) continue;
      for (const index of positions) flags[index] = true;
    }
  }
  return flags;
}

export function conflictingCells(values: readonly number[]): number[] {
  const flags = computeConflicts(values);
  const result: number[] = [];
  for (let index = 0; index < CELL_COUNT; index += 1) {
    if (flags[index]) result.push(index);
  }
  return result;
}

/** Bitmask of digits 1..9 that do not yet appear in the cell's row, column or box. */
export function candidateMask(values: readonly number[], index: number): number {
  if (!Number.isInteger(index) || index < 0 || index >= CELL_COUNT) return 0;
  if (values[index] !== 0) return 0;
  let used = 0;
  const row = ROW_OF[index]!;
  const col = COL_OF[index]!;
  const box = BOX_OF[index]!;
  for (let other = 0; other < CELL_COUNT; other += 1) {
    const value = values[other]!;
    if (value === 0) continue;
    if (ROW_OF[other] === row || COL_OF[other] === col || BOX_OF[other] === box) {
      used |= 1 << (value - 1);
    }
  }
  return ALL_DIGITS_MASK & ~used;
}

/** Valid candidate digits for an empty cell, ascending. */
export function getCandidates(values: readonly number[], index: number): number[] {
  const mask = candidateMask(values, index);
  const result: number[] = [];
  for (let digit = 1; digit <= SIZE; digit += 1) {
    if ((mask & (1 << (digit - 1))) !== 0) result.push(digit);
  }
  return result;
}

export function noteHasDigit(mask: number, digit: number): boolean {
  return (mask & (1 << (digit - 1))) !== 0;
}

export function toggleNoteDigit(mask: number, digit: number): number {
  return mask ^ (1 << (digit - 1));
}

export function notesToDigits(mask: number): number[] {
  const result: number[] = [];
  for (let digit = 1; digit <= SIZE; digit += 1) {
    if ((mask & (1 << (digit - 1))) !== 0) result.push(digit);
  }
  return result;
}

/** Number of placements of each digit 1..9 on the board (`result[digit - 1]`). */
export function digitCounts(values: readonly number[]): number[] {
  const counts = new Array<number>(SIZE).fill(0);
  for (const value of values) {
    if (Number.isInteger(value) && value >= 1 && value <= SIZE) counts[value - 1]! += 1;
  }
  return counts;
}

export function filledCount(values: readonly number[]): number {
  let count = 0;
  for (const value of values) {
    if (Number.isInteger(value) && value >= 1 && value <= SIZE) count += 1;
  }
  return count;
}

/** True when the grid is fully filled with a valid Sudoku solution. */
export function isSolved(values: readonly number[]): boolean {
  if (values.length !== CELL_COUNT) return false;
  for (const value of values) {
    if (!Number.isInteger(value) || value < 1 || value > SIZE) return false;
  }
  return computeConflicts(values).every((flag) => !flag);
}

// ---------------------------------------------------------------------------
// Stateful game engine
// ---------------------------------------------------------------------------

export type GameStatus = 'playing' | 'won';
export type DigitOutcome = 'ignored' | 'note' | 'value' | 'won';

export interface SudokuEngineOptions {
  puzzle: readonly number[];
  solution: readonly number[];
  difficulty: DifficultyId;
}

interface UndoEntry {
  values: number[];
  notes: number[];
  hinted: boolean[];
  hintsUsed: number;
  selected: number | null;
}

const MAX_UNDO = 300;

/**
 * State machine for one Sudoku game.
 *
 * - Given cells can never be changed.
 * - Normal input sets a value and clears the same digit from peer notes; note mode toggles
 *   candidate marks on empty, non-given cells.
 * - The clock starts on the first successful edit, freezes while paused, and stops on win.
 * - When every cell matches the unique solution the status becomes `won`.
 */
export class SudokuEngine {
  readonly difficulty: DifficultyDef;
  readonly puzzle: readonly number[];
  readonly solution: readonly number[];
  readonly givens: readonly boolean[];

  values: number[];
  notes: number[];
  hinted: boolean[];
  selected: number | null = null;
  noteMode = false;
  hintsUsed = 0;
  status: GameStatus = 'playing';
  startedAt: number | null = null;
  endedAt: number | null = null;

  private pausedAt: number | null = null;
  private pausedTotalMs = 0;
  private undoStack: UndoEntry[] = [];

  constructor(options: SudokuEngineOptions) {
    if (options.puzzle.length !== CELL_COUNT || options.solution.length !== CELL_COUNT) {
      throw new Error('Sudoku puzzle and solution must have 81 cells');
    }
    this.difficulty = getDifficulty(options.difficulty);
    this.puzzle = options.puzzle.slice();
    this.solution = options.solution.slice();
    this.givens = this.puzzle.map((value) => value !== 0);
    this.values = this.puzzle.slice();
    this.notes = new Array<number>(CELL_COUNT).fill(0);
    this.hinted = new Array<boolean>(CELL_COUNT).fill(false);
  }

  get clueCount(): number {
    let count = 0;
    for (const given of this.givens) if (given) count += 1;
    return count;
  }

  get filledCount(): number {
    return filledCount(this.values);
  }

  get paused(): boolean {
    return this.pausedAt !== null;
  }

  get canUndo(): boolean {
    return this.status === 'playing' && this.undoStack.length > 0;
  }

  select(index: number | null): void {
    if (index === null) {
      this.selected = null;
      return;
    }
    if (!Number.isInteger(index) || index < 0 || index >= CELL_COUNT) return;
    this.selected = index;
  }

  /** Moves the selection by one row/column step, clamping at the edges. */
  moveSelection(deltaRow: number, deltaCol: number): void {
    if (this.selected === null) {
      this.selected = Math.floor(CELL_COUNT / 2);
      return;
    }
    const row = Math.max(0, Math.min(SIZE - 1, rowOf(this.selected) + deltaRow));
    const col = Math.max(0, Math.min(SIZE - 1, colOf(this.selected) + deltaCol));
    this.selected = row * SIZE + col;
  }

  toggleNoteMode(): boolean {
    this.noteMode = !this.noteMode;
    return this.noteMode;
  }

  /** Enters a digit on the selected cell (or toggles a note in note mode). */
  inputDigit(digit: number, now: number): DigitOutcome {
    if (this.status === 'won' || this.pausedAt !== null) return 'ignored';
    if (!Number.isInteger(digit) || digit < 1 || digit > SIZE) return 'ignored';
    const index = this.selected;
    if (index === null || this.givens[index]) return 'ignored';

    if (this.noteMode) {
      if (this.values[index] !== 0) return 'ignored';
      this.ensureClock(now);
      this.pushUndo();
      this.notes[index] = toggleNoteDigit(this.notes[index]!, digit);
      return 'note';
    }

    if (this.values[index] === digit) return 'ignored';
    this.ensureClock(now);
    this.pushUndo();
    this.values[index] = digit;
    this.notes[index] = 0;
    this.hinted[index] = false;
    this.removePeerNotes(index, digit);
    return this.checkWin(now) ? 'won' : 'value';
  }

  /** Clears the selected cell's value and notes. Returns true when something changed. */
  erase(now: number): boolean {
    if (this.status === 'won' || this.pausedAt !== null) return false;
    const index = this.selected;
    if (index === null || this.givens[index]) return false;
    if (this.values[index] === 0 && this.notes[index] === 0 && !this.hinted[index]) return false;
    this.ensureClock(now);
    this.pushUndo();
    this.values[index] = 0;
    this.notes[index] = 0;
    this.hinted[index] = false;
    return true;
  }

  /**
   * Fills one correct digit: the selected editable cell when it is empty/incorrect,
   * otherwise the first editable cell that is empty/incorrect. Returns the filled index.
   */
  hint(now: number): number | null {
    if (this.status === 'won' || this.pausedAt !== null) return null;
    const needsFix = (index: number) =>
      !this.givens[index] && this.values[index] !== this.solution[index];

    let index: number | null = null;
    if (this.selected !== null && needsFix(this.selected)) {
      index = this.selected;
    } else {
      for (let cell = 0; cell < CELL_COUNT; cell += 1) {
        if (needsFix(cell)) {
          index = cell;
          break;
        }
      }
    }
    if (index === null) return null;

    const digit = this.solution[index]!;
    this.ensureClock(now);
    this.pushUndo();
    this.selected = index;
    this.values[index] = digit;
    this.notes[index] = 0;
    this.hinted[index] = true;
    this.hintsUsed += 1;
    this.removePeerNotes(index, digit);
    this.checkWin(now);
    return index;
  }

  /** Reverts the last edit (value, notes, hint). Not available after winning. */
  undo(now: number): boolean {
    if (this.status === 'won' || this.pausedAt !== null) return false;
    const entry = this.undoStack.pop();
    if (!entry) return false;
    // Undoing counts as activity, but keep the existing clock untouched.
    void now;
    this.values = entry.values;
    this.notes = entry.notes;
    this.hinted = entry.hinted;
    this.hintsUsed = entry.hintsUsed;
    this.selected = entry.selected;
    return true;
  }

  pause(now: number): boolean {
    if (this.pausedAt !== null || this.status === 'won') return false;
    this.pausedAt = now;
    return true;
  }

  resume(now: number): boolean {
    if (this.pausedAt === null) return false;
    if (this.startedAt !== null) {
      this.pausedTotalMs += Math.max(0, now - this.pausedAt);
    }
    this.pausedAt = null;
    return true;
  }

  /** Elapsed play time in milliseconds, excluding paused intervals. */
  elapsed(now: number): number {
    if (this.startedAt === null) return 0;
    const end = this.endedAt ?? this.pausedAt ?? now;
    return Math.max(0, Math.floor(end - this.startedAt - this.pausedTotalMs));
  }

  private ensureClock(now: number): void {
    if (this.startedAt === null) this.startedAt = now;
  }

  private pushUndo(): void {
    this.undoStack.push({
      values: this.values.slice(),
      notes: this.notes.slice(),
      hinted: this.hinted.slice(),
      hintsUsed: this.hintsUsed,
      selected: this.selected,
    });
    if (this.undoStack.length > MAX_UNDO) this.undoStack.shift();
  }

  private removePeerNotes(index: number, digit: number): void {
    const bit = 1 << (digit - 1);
    const row = ROW_OF[index]!;
    const col = COL_OF[index]!;
    const box = BOX_OF[index]!;
    for (let other = 0; other < CELL_COUNT; other += 1) {
      if (other === index) continue;
      if (ROW_OF[other] === row || COL_OF[other] === col || BOX_OF[other] === box) {
        this.notes[other] = this.notes[other]! & ~bit;
      }
    }
  }

  private checkWin(now: number): boolean {
    for (let index = 0; index < CELL_COUNT; index += 1) {
      if (this.values[index] !== this.solution[index]) return false;
    }
    this.status = 'won';
    this.endedAt = now;
    this.pausedAt = null;
    return true;
  }
}

// ---------------------------------------------------------------------------
// Best-time persistence helpers & formatting
// ---------------------------------------------------------------------------

export type BestTimes = Partial<Record<DifficultyId, number>>;

/** Validates arbitrary stored JSON into a clean BestTimes map (positive ms integers). */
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

/** Compares a finished run against the stored best for its difficulty. */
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
