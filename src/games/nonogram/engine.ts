/**
 * Pure Nonogram (Picross) rules engine — no DOM, sound, achievements or storage.
 *
 * - Puzzle definitions are original pixel-art string grids; `.` is blank and any palette
 *   letter is a filled pixel, so solved art can be revealed in colour.
 * - Row/column clues, line completion, win detection, mistake helpers, hints and a
 *   uniqueness solver all live here so they can be unit-tested in Node.
 * - `NonogramEngine` is the stateful board: cell cycling, line-complete tracking, a clock
 *   that freezes while paused, hint counting and best-time/progress persistence helpers.
 */

export type CellMark = 'empty' | 'filled' | 'marked';
export type ActionMode = 'fill' | 'mark';
export type PuzzleTier = 'starter' | 'normal' | 'hard' | 'challenge';
export type GameStatus = 'playing' | 'won';

export const TIERS: readonly PuzzleTier[] = ['starter', 'normal', 'hard', 'challenge'];

export const TIER_LABELS: Readonly<Record<PuzzleTier, string>> = {
  starter: '入门',
  normal: '普通',
  hard: '困难',
  challenge: '挑战',
};

export function isPuzzleTier(value: unknown): value is PuzzleTier {
  return typeof value === 'string' && (TIERS as readonly string[]).includes(value);
}

/** Raw puzzle definition: row strings use `.` for blanks and palette letters for pixels. */
export interface PuzzleSource {
  id: string;
  name: string;
  tier: PuzzleTier;
  /** One string per row; every row must have the same length. */
  rows: readonly string[];
  /** Map of pixel letter → colour used by the victory reveal. */
  palette: Readonly<Record<string, string>>;
}

/** Normalised puzzle with derived clues, flat solution and per-pixel colours. */
export interface Puzzle {
  id: string;
  name: string;
  tier: PuzzleTier;
  width: number;
  height: number;
  rows: readonly string[];
  /** Flat row-major solution: true means the pixel is part of the art. */
  solution: readonly boolean[];
  /** Flat row-major colour per pixel; null for blank cells. */
  colors: readonly (string | null)[];
  rowClues: readonly (readonly number[])[];
  colClues: readonly (readonly number[])[];
  filledCount: number;
}

export function sizeLabel(puzzle: Pick<Puzzle, 'width' | 'height'>): string {
  return `${puzzle.width}×${puzzle.height}`;
}

/** Computes the runs of filled cells for one line; an empty line is `[0]`. */
export function computeLineClues(line: readonly boolean[]): number[] {
  const clues: number[] = [];
  let run = 0;
  for (const filled of line) {
    if (filled) {
      run += 1;
    } else if (run > 0) {
      clues.push(run);
      run = 0;
    }
  }
  if (run > 0) clues.push(run);
  return clues.length > 0 ? clues : [0];
}

/** Validates a raw definition and derives every structure the game needs. */
export function createPuzzle(source: PuzzleSource): Puzzle {
  if (!source.id.trim()) throw new Error('数织谜题缺少 id');
  if (!source.name.trim()) throw new Error(`数织谜题 ${source.id} 缺少名称`);
  if (!isPuzzleTier(source.tier)) throw new Error(`数织谜题 ${source.id} 难度层级无效`);
  if (source.rows.length === 0) throw new Error(`数织谜题 ${source.id} 没有行`);
  const width = source.rows[0]!.length;
  if (width === 0) throw new Error(`数织谜题 ${source.id} 宽度为 0`);

  const solution: boolean[] = [];
  const colors: (string | null)[] = [];
  let filledCount = 0;

  source.rows.forEach((row, rowIndex) => {
    if (row.length !== width) {
      throw new Error(`数织谜题 ${source.id} 第 ${rowIndex + 1} 行宽度不一致`);
    }
    for (const char of row) {
      if (char === '.') {
        solution.push(false);
        colors.push(null);
        continue;
      }
      const color = source.palette[char];
      if (!color) throw new Error(`数织谜题 ${source.id} 使用了未定义的颜色「${char}」`);
      solution.push(true);
      colors.push(color);
      filledCount += 1;
    }
  });

  if (filledCount === 0) throw new Error(`数织谜题 ${source.id} 没有填充像素`);

  const height = source.rows.length;
  const rowClues = source.rows.map((row) => computeLineClues([...row].map((char) => char !== '.')));
  const colClues: number[][] = [];
  for (let col = 0; col < width; col += 1) {
    const column: boolean[] = [];
    for (let row = 0; row < height; row += 1) column.push(source.rows[row]![col] !== '.');
    colClues.push(computeLineClues(column));
  }

  return {
    id: source.id,
    name: source.name,
    tier: source.tier,
    width,
    height,
    rows: source.rows.slice(),
    solution,
    colors,
    rowClues,
    colClues,
    filledCount,
  };
}

function sameClues(runs: number[], clues: readonly number[]): boolean {
  const expected = clues.length > 0 ? clues : [0];
  if (runs.length !== expected.length) return false;
  for (let index = 0; index < runs.length; index += 1) {
    if (runs[index] !== expected[index]) return false;
  }
  return true;
}

/**
 * A line is complete once its filled runs match the clue exactly. Remaining unknown cells
 * must be blank, so the clue can be struck through without waiting for every X mark.
 */
export function isRowComplete(puzzle: Puzzle, states: readonly CellMark[], row: number): boolean {
  const runs: number[] = [];
  let run = 0;
  for (let col = 0; col < puzzle.width; col += 1) {
    const state = states[row * puzzle.width + col];
    if (state === 'filled') {
      run += 1;
    } else if (run > 0) {
      runs.push(run);
      run = 0;
    }
  }
  if (run > 0) runs.push(run);
  return sameClues(runs.length > 0 ? runs : [0], puzzle.rowClues[row] ?? [0]);
}

export function isColumnComplete(
  puzzle: Puzzle,
  states: readonly CellMark[],
  col: number,
): boolean {
  const runs: number[] = [];
  let run = 0;
  for (let row = 0; row < puzzle.height; row += 1) {
    const state = states[row * puzzle.width + col];
    if (state === 'filled') {
      run += 1;
    } else if (run > 0) {
      runs.push(run);
      run = 0;
    }
  }
  if (run > 0) runs.push(run);
  return sameClues(runs.length > 0 ? runs : [0], puzzle.colClues[col] ?? [0]);
}

/**
 * The puzzle is solved once every art pixel is filled and no blank pixel is filled.
 * X marks on blanks are optional, and blanks may stay unknown.
 */
export function isSolved(puzzle: Puzzle, states: readonly CellMark[]): boolean {
  if (states.length !== puzzle.solution.length) return false;
  for (let index = 0; index < puzzle.solution.length; index += 1) {
    const filled = states[index] === 'filled';
    if (puzzle.solution[index] ? !filled : filled) return false;
  }
  return true;
}

/** Counts filled cells that should stay blank. */
export function countMistakes(puzzle: Puzzle, states: readonly CellMark[]): number {
  let count = 0;
  for (let index = 0; index < puzzle.solution.length; index += 1) {
    if (!puzzle.solution[index] && states[index] === 'filled') count += 1;
  }
  return count;
}

/** Marks a wrong fill at `index`; used by the optional error-check display. */
export function isMistake(puzzle: Puzzle, states: readonly CellMark[], index: number): boolean {
  if (index < 0 || index >= puzzle.solution.length) return false;
  return !puzzle.solution[index] && states[index] === 'filled';
}

export interface HintChoice {
  index: number;
  action: 'fill' | 'clear';
}

/**
 * Picks one helpful cell: correct the preferred cell if it is wrongly filled, otherwise
 * fill the first missing pixel, and finally clear a wrong fill when every pixel is set.
 */
export function pickHint(
  puzzle: Puzzle,
  states: readonly CellMark[],
  preferred: number | null = null,
): HintChoice | null {
  if (preferred !== null && isMistake(puzzle, states, preferred)) {
    return { index: preferred, action: 'clear' };
  }
  for (let index = 0; index < puzzle.solution.length; index += 1) {
    if (puzzle.solution[index] && states[index] !== 'filled') {
      return { index, action: 'fill' };
    }
  }
  for (let index = 0; index < puzzle.solution.length; index += 1) {
    if (!puzzle.solution[index] && states[index] === 'filled') {
      return { index, action: 'clear' };
    }
  }
  return null;
}

// ---------------------------------------------------------------------------
// Uniqueness solver (used by tests and by anyone validating new puzzles)
// ---------------------------------------------------------------------------

function generateLineCandidates(clues: readonly number[], length: number): boolean[][] {
  if (clues.length === 1 && clues[0] === 0) return [new Array<boolean>(length).fill(false)];
  const out: boolean[][] = [];
  const buffer = new Array<boolean>(length).fill(false);

  const place = (blockIndex: number, position: number): void => {
    if (blockIndex === clues.length) {
      for (let index = position; index < length; index += 1) buffer[index] = false;
      out.push(buffer.slice());
      return;
    }
    const block = clues[blockIndex]!;
    for (let start = position; start + block <= length; start += 1) {
      for (let index = position; index < start; index += 1) buffer[index] = false;
      for (let index = start; index < start + block; index += 1) buffer[index] = true;
      if (start + block < length) buffer[start + block] = false;
      place(blockIndex + 1, Math.min(length, start + block + 1));
    }
  };

  place(0, 0);
  return out;
}

/** Checks whether a partially known line can still be completed to match the clue. */
function linePossible(clues: readonly number[], known: readonly (boolean | undefined)[]): boolean {
  const length = known.length;
  const memo = new Map<number, boolean>();
  const stride = clues.length + 1;

  const can = (position: number, blockIndex: number): boolean => {
    if (blockIndex === clues.length) {
      for (let index = position; index < length; index += 1) {
        if (known[index] === true) return false;
      }
      return true;
    }
    const key = position * stride + blockIndex;
    const cached = memo.get(key);
    if (cached !== undefined) return cached;

    const block = clues[blockIndex]!;
    for (let start = position; start + block <= length; start += 1) {
      if (start > position && known[start - 1] === true) {
        memo.set(key, false);
        return false;
      }
      let fits = true;
      for (let index = start; index < start + block; index += 1) {
        if (known[index] === false) {
          fits = false;
          break;
        }
      }
      if (!fits) continue;
      if (start + block < length && known[start + block] === true) continue;
      if (can(Math.min(length, start + block + 1), blockIndex + 1)) {
        memo.set(key, true);
        return true;
      }
    }
    memo.set(key, false);
    return false;
  };

  return can(0, 0);
}

/**
 * Counts solutions up to `limit`. Nonograms are well-posed only when this returns 1;
 * the puzzle catalogue test uses it to prove every level has a unique solution.
 */
export function countSolutions(puzzle: Puzzle, limit = 2): number {
  const max = Math.max(1, Math.floor(limit));
  const { width, height } = puzzle;
  const rowCandidates = puzzle.rowClues.map((clues) => generateLineCandidates(clues, puzzle.width));
  const grid = new Array<boolean>(width * height).fill(false);
  const prefix: (boolean | undefined)[] = new Array<boolean | undefined>(height).fill(undefined);
  let count = 0;

  const search = (row: number): void => {
    if (count >= max) return;
    if (row === height) {
      count += 1;
      return;
    }
    const candidates = rowCandidates[row]!;
    for (const candidate of candidates) {
      for (let col = 0; col < width; col += 1) {
        grid[row * width + col] = candidate[col]!;
      }
      let fits = true;
      for (let col = 0; col < width && fits; col += 1) {
        for (let r = 0; r <= row; r += 1) prefix[r] = grid[r * width + col];
        for (let r = row + 1; r < height; r += 1) prefix[r] = undefined;
        if (!linePossible(puzzle.colClues[col]!, prefix)) fits = false;
      }
      if (fits) search(row + 1);
      if (count >= max) return;
    }
  };

  search(0);
  return count;
}

// ---------------------------------------------------------------------------
// Stateful board
// ---------------------------------------------------------------------------

export type ActionResultKind = 'ignored' | 'fill' | 'clear' | 'mark' | 'unmark';

export interface ActionResult {
  kind: ActionResultKind;
  index: number;
  /** True when a fill landed on a pixel that should be blank. */
  mistake: boolean;
  won: boolean;
  /** Rows that became complete because of this action. */
  completedRows: readonly number[];
  /** Columns that became complete because of this action. */
  completedCols: readonly number[];
}

export interface HintResult {
  index: number;
  action: 'fill' | 'clear';
  won: boolean;
  completedRows: readonly number[];
  completedCols: readonly number[];
}

export class NonogramEngine {
  readonly puzzle: Puzzle;
  states: CellMark[];
  status: GameStatus = 'playing';
  startedAt: number | null = null;
  endedAt: number | null = null;
  hintsUsed = 0;
  mistakes = 0;

  private pausedAt: number | null = null;
  private pausedTotalMs = 0;
  private readonly rowDone: boolean[];
  private readonly colDone: boolean[];

  constructor(puzzle: Puzzle) {
    this.puzzle = puzzle;
    this.states = new Array<CellMark>(puzzle.width * puzzle.height).fill('empty');
    this.rowDone = new Array<boolean>(puzzle.height).fill(false);
    this.colDone = new Array<boolean>(puzzle.width).fill(false);
    for (let row = 0; row < puzzle.height; row += 1) {
      this.rowDone[row] = isRowComplete(puzzle, this.states, row);
    }
    for (let col = 0; col < puzzle.width; col += 1) {
      this.colDone[col] = isColumnComplete(puzzle, this.states, col);
    }
  }

  get paused(): boolean {
    return this.pausedAt !== null;
  }

  get filledCount(): number {
    let count = 0;
    for (const state of this.states) if (state === 'filled') count += 1;
    return count;
  }

  /** Filled cells that really belong to the picture (wrong fills are not counted). */
  get correctFilledCount(): number {
    let count = 0;
    for (let index = 0; index < this.states.length; index += 1) {
      if (this.states[index] === 'filled' && this.puzzle.solution[index]) count += 1;
    }
    return count;
  }

  rowComplete(row: number): boolean {
    return this.rowDone[row] === true;
  }

  columnComplete(col: number): boolean {
    return this.colDone[col] === true;
  }

  /** Cycles one cell according to the chosen mode. */
  apply(index: number, mode: ActionMode, now: number): ActionResult {
    const ignored: ActionResult = {
      kind: 'ignored',
      index,
      mistake: false,
      won: false,
      completedRows: [],
      completedCols: [],
    };
    if (this.status === 'won' || this.pausedAt !== null) return ignored;
    if (!Number.isInteger(index) || index < 0 || index >= this.states.length) return ignored;

    const current = this.states[index]!;
    let kind: ActionResultKind;
    let mistake = false;

    if (mode === 'fill') {
      if (current === 'filled') {
        this.states[index] = 'empty';
        kind = 'clear';
      } else {
        this.states[index] = 'filled';
        kind = 'fill';
        mistake = !this.puzzle.solution[index];
        if (mistake) this.mistakes += 1;
      }
    } else if (current === 'marked') {
      this.states[index] = 'empty';
      kind = 'unmark';
    } else {
      this.states[index] = 'marked';
      kind = 'mark';
    }

    this.ensureClock(now);
    const won = this.checkWin(now);
    const completed = this.refreshLines();
    return {
      kind,
      index,
      mistake,
      won,
      completedRows: completed.rows,
      completedCols: completed.cols,
    };
  }

  /** Reveals one correct pixel (or clears a wrong fill when only mistakes remain). */
  hint(now: number, preferred: number | null = null): HintResult | null {
    if (this.status === 'won' || this.pausedAt !== null) return null;
    const choice = pickHint(this.puzzle, this.states, preferred);
    if (!choice) return null;

    this.states[choice.index] = choice.action === 'fill' ? 'filled' : 'empty';
    this.hintsUsed += 1;
    this.ensureClock(now);
    const won = this.checkWin(now);
    const completed = this.refreshLines();
    return {
      index: choice.index,
      action: choice.action,
      won,
      completedRows: completed.rows,
      completedCols: completed.cols,
    };
  }

  reset(): void {
    this.states.fill('empty');
    this.status = 'playing';
    this.startedAt = null;
    this.endedAt = null;
    this.hintsUsed = 0;
    this.mistakes = 0;
    this.pausedAt = null;
    this.pausedTotalMs = 0;
    this.rowDone.fill(false);
    this.colDone.fill(false);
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

  private checkWin(now: number): boolean {
    if (this.status === 'won') return false;
    if (!isSolved(this.puzzle, this.states)) return false;
    this.status = 'won';
    this.endedAt = now;
    this.pausedAt = null;
    return true;
  }

  private refreshLines(): { rows: number[]; cols: number[] } {
    const rows: number[] = [];
    const cols: number[] = [];
    for (let row = 0; row < this.puzzle.height; row += 1) {
      const done = isRowComplete(this.puzzle, this.states, row);
      if (done && !this.rowDone[row]) rows.push(row);
      this.rowDone[row] = done;
    }
    for (let col = 0; col < this.puzzle.width; col += 1) {
      const done = isColumnComplete(this.puzzle, this.states, col);
      if (done && !this.colDone[col]) cols.push(col);
      this.colDone[col] = done;
    }
    return { rows, cols };
  }
}

// ---------------------------------------------------------------------------
// Persistence helpers
// ---------------------------------------------------------------------------

export interface NonogramSettings {
  mode: ActionMode;
  errorCheck: boolean;
}

export const DEFAULT_SETTINGS: NonogramSettings = {
  mode: 'fill',
  errorCheck: true,
};

export function sanitizeSettings(value: unknown): NonogramSettings {
  if (!value || typeof value !== 'object') return { ...DEFAULT_SETTINGS };
  const record = value as Record<string, unknown>;
  return {
    mode: record.mode === 'mark' ? 'mark' : 'fill',
    errorCheck: typeof record.errorCheck === 'boolean' ? record.errorCheck : true,
  };
}

export type BestTimes = Readonly<Record<string, number>>;

/** Validates arbitrary stored JSON into best times for known puzzle ids only. */
export function sanitizeBestTimes(value: unknown, validIds: readonly string[]): BestTimes {
  if (!value || typeof value !== 'object') return {};
  const record = value as Record<string, unknown>;
  const result: Record<string, number> = {};
  for (const id of validIds) {
    const raw = record[id];
    if (typeof raw === 'number' && Number.isFinite(raw) && raw >= 0) {
      result[id] = Math.floor(raw);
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

export function evaluateBest(
  previous: BestTimes,
  puzzleId: string,
  timeMs: number,
): BestEvaluation {
  const safeTime = Math.max(0, Math.floor(Number.isFinite(timeMs) ? timeMs : 0));
  const previousMs = previous[puzzleId] ?? null;
  const newBest = previousMs === null || safeTime < previousMs;
  const best: BestTimes = newBest ? { ...previous, [puzzleId]: safeTime } : { ...previous };
  return {
    best,
    newBest,
    previousMs,
    bestMs: newBest ? safeTime : previousMs,
  };
}

export interface NonogramProgress {
  completed: readonly string[];
  lastLevelId: string | null;
}

export function sanitizeProgress(value: unknown, validIds: readonly string[]): NonogramProgress {
  const valid = new Set(validIds);
  if (!value || typeof value !== 'object') {
    return { completed: [], lastLevelId: null };
  }
  const record = value as Record<string, unknown>;
  const completed: string[] = [];
  if (Array.isArray(record.completed)) {
    for (const raw of record.completed) {
      if (typeof raw === 'string' && valid.has(raw) && !completed.includes(raw)) {
        completed.push(raw);
      }
    }
  }
  const lastLevelId =
    typeof record.lastLevelId === 'string' && valid.has(record.lastLevelId)
      ? record.lastLevelId
      : null;
  return { completed, lastLevelId };
}

/** Adds a cleared puzzle to the completed list (idempotent). */
export function recordCompletion(progress: NonogramProgress, puzzleId: string): NonogramProgress {
  const completed = progress.completed.includes(puzzleId)
    ? progress.completed
    : [...progress.completed, puzzleId];
  return { completed, lastLevelId: puzzleId };
}

/** Remembers the last selected level without changing completed progress. */
export function rememberLevel(progress: NonogramProgress, puzzleId: string): NonogramProgress {
  return { completed: progress.completed, lastLevelId: puzzleId };
}

export function formatTime(ms: number): string {
  const totalSeconds = Math.max(0, Math.floor(ms / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}
