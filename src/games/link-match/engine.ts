import { SYMBOLS } from './symbols';

export const DIFFICULTY_IDS = ['easy', 'normal', 'hard'] as const;
export type DifficultyId = (typeof DIFFICULTY_IDS)[number];

export interface DifficultyDef {
  id: DifficultyId;
  label: string;
  rows: number;
  cols: number;
  pairs: number;
  /** Number of distinct tile kinds used on this board (all appear an even number of times). */
  kinds: number;
  timeLimitSec: number;
  hintCount: number;
}

export const DIFFICULTIES: readonly DifficultyDef[] = [
  {
    id: 'easy',
    label: '简单',
    rows: 6,
    cols: 8,
    pairs: 24,
    kinds: 12,
    timeLimitSec: 180,
    hintCount: 5,
  },
  {
    id: 'normal',
    label: '普通',
    rows: 8,
    cols: 10,
    pairs: 40,
    kinds: 20,
    timeLimitSec: 240,
    hintCount: 5,
  },
  {
    id: 'hard',
    label: '困难',
    rows: 10,
    cols: 12,
    pairs: 60,
    kinds: 24,
    timeLimitSec: 360,
    hintCount: 5,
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

/** Symbol ids in a fixed order; a board takes the first `kinds` of them. */
export const SYMBOL_IDS: readonly string[] = SYMBOLS.map((symbol) => symbol.id);

export type TileKind = string;

/** Playable board coordinate (0-based, excludes the outer ring). */
export interface Pos {
  row: number;
  col: number;
}

/**
 * Padded-grid coordinate: the board has a one-cell empty ring around it, so
 * row ranges over 0..rows+1 and col over 0..cols+1. Ring cells are the visible
 * outer route in the UI.
 */
export interface PathPoint {
  row: number;
  col: number;
}

/** Padded grid: `grid[row][col]`, border cells and emptied cells are null. */
export type PaddedGrid = readonly (readonly (TileKind | null)[])[];

export interface Move {
  a: Pos;
  b: Pos;
  symbol: TileKind;
  path: PathPoint[];
}

export interface RemovalOutcome {
  a: Pos;
  b: Pos;
  symbol: TileKind;
  path: PathPoint[];
  remaining: number;
  won: boolean;
  autoShuffled: boolean;
}

export type LinkStatus = 'playing' | 'won' | 'lost';

export type SelectResult =
  | { kind: 'first'; pos: Pos; symbol: TileKind }
  | { kind: 'deselect'; pos: Pos }
  | {
      kind: 'match';
      a: Pos;
      b: Pos;
      symbol: TileKind;
      path: PathPoint[];
      remaining: number;
      won: boolean;
      autoShuffled: boolean;
      elapsedMs: number;
    }
  | {
      kind: 'invalid';
      reason: 'mismatch' | 'blocked';
      first: Pos;
      second: Pos;
    }
  | { kind: 'noop'; reason: 'paused' | 'ended' | 'empty' | 'invalid' | 'timeout' };

const DIRECTIONS: readonly (readonly [number, number])[] = [
  [-1, 0],
  [1, 0],
  [0, -1],
  [0, 1],
];

const MAX_TURNS = 2;
const UNREACHABLE = 99;

interface SearchNode {
  row: number;
  col: number;
  dir: number;
  turns: number;
  prev: SearchNode | null;
}

function samePos(a: Pos, b: Pos): boolean {
  return a.row === b.row && a.col === b.col;
}

function compressPath(points: PathPoint[]): PathPoint[] {
  const corners: PathPoint[] = [];
  for (let index = 0; index < points.length; index += 1) {
    const point = points[index]!;
    if (index === 0 || index === points.length - 1) {
      corners.push(point);
      continue;
    }
    const prev = points[index - 1]!;
    const next = points[index + 1]!;
    const inRow = point.row - prev.row;
    const inCol = point.col - prev.col;
    const outRow = next.row - point.row;
    const outCol = next.col - point.col;
    if (inRow !== outRow || inCol !== outCol) corners.push(point);
  }
  return corners;
}

/**
 * Finds a path between two padded-grid cells on `grid` with at most two turns
 * (three straight segments). Interior cells must be empty (`null`); the target
 * cell is always passable. Returns the path's corner points (from → corners → to),
 * or null when no such path exists. Purely static; no DOM access.
 */
export function findPathOnGrid(
  grid: PaddedGrid,
  from: PathPoint,
  to: PathPoint,
): PathPoint[] | null {
  const height = grid.length;
  const width = height > 0 ? grid[0]!.length : 0;
  const inBounds = (row: number, col: number) =>
    row >= 0 && row < height && col >= 0 && col < width;
  if (!inBounds(from.row, from.col) || !inBounds(to.row, to.col)) return null;
  if (from.row === to.row && from.col === to.col) return null;

  const passable = (row: number, col: number): boolean => {
    if (row === to.row && col === to.col) return true;
    return grid[row]![col] === null;
  };

  const dist = new Int32Array(height * width * 4).fill(UNREACHABLE);
  const start: SearchNode = { row: from.row, col: from.col, dir: -1, turns: 0, prev: null };
  const deque: SearchNode[] = [start];

  let reached: SearchNode | null = null;
  while (deque.length > 0) {
    const node = deque.shift()!;
    if (node.row === to.row && node.col === to.col) {
      reached = node;
      break;
    }
    if (node.dir >= 0) {
      const stateIndex = (node.row * width + node.col) * 4 + node.dir;
      if (node.turns > dist[stateIndex]!) continue;
    }
    for (let dir = 0; dir < 4; dir += 1) {
      const [dr, dc] = DIRECTIONS[dir]!;
      const nr = node.row + dr;
      const nc = node.col + dc;
      if (!inBounds(nr, nc) || !passable(nr, nc)) continue;
      const turns = node.turns + (node.dir === -1 || node.dir === dir ? 0 : 1);
      if (turns > MAX_TURNS) continue;
      const nextIndex = (nr * width + nc) * 4 + dir;
      if (turns >= dist[nextIndex]!) continue;
      dist[nextIndex] = turns;
      const next: SearchNode = { row: nr, col: nc, dir, turns, prev: node };
      if (turns === node.turns) deque.unshift(next);
      else deque.push(next);
    }
  }

  if (!reached) return null;
  const points: PathPoint[] = [];
  let cursor: SearchNode | null = reached;
  while (cursor) {
    points.push({ row: cursor.row, col: cursor.col });
    cursor = cursor.prev;
  }
  points.reverse();
  return compressPath(points);
}

/** Creates an empty padded grid (rows+2 × cols+2) and copies optional playable cells into it. */
export function createPaddedGrid(
  rows: number,
  cols: number,
  playable?: readonly (readonly (TileKind | null)[])[],
): (TileKind | null)[][] {
  const grid: (TileKind | null)[][] = Array.from({ length: rows + 2 }, () =>
    Array<TileKind | null>(cols + 2).fill(null),
  );
  if (playable) {
    for (let row = 0; row < rows; row += 1) {
      for (let col = 0; col < cols; col += 1) {
        grid[row + 1]![col + 1] = playable[row]?.[col] ?? null;
      }
    }
  }
  return grid;
}

function shuffleArray<T>(items: T[], rng: () => number): void {
  for (let index = items.length - 1; index > 0; index -= 1) {
    const raw = Math.floor(rng() * (index + 1));
    const swapIndex = Math.max(0, Math.min(index, raw));
    const current = items[index]!;
    items[index] = items[swapIndex]!;
    items[swapIndex] = current;
  }
}

const OCCUPIED = '__occupied__';

/**
 * Picks a random connectable pair of remaining cells and empties them. Used both for
 * board generation and for shuffling remaining tiles: the first pair picked is
 * connectable on the full occupancy, the next pair once the first is empty, and so on,
 * which yields a guaranteed removal order.
 * Returns pairs in peel (removal) order, or null if no pair could be found.
 */
function peelPairs(
  startPositions: readonly PathPoint[],
  rng: () => number,
  work: (TileKind | null)[][],
): [PathPoint, PathPoint][] | null {
  const remaining = startPositions.map((pos) => ({ row: pos.row, col: pos.col }));
  for (const pos of remaining) work[pos.row]![pos.col] = OCCUPIED;
  const pairs: [PathPoint, PathPoint][] = [];

  while (remaining.length > 0) {
    shuffleArray(remaining, rng);
    let found: [number, number] | null = null;
    search: for (let i = 0; i < remaining.length; i += 1) {
      for (let j = i + 1; j < remaining.length; j += 1) {
        const a = remaining[i]!;
        const b = remaining[j]!;
        if (findPathOnGrid(work, a, b) !== null) {
          found = [i, j];
          break search;
        }
      }
    }
    if (!found) return null;
    const [i, j] = found;
    const a = remaining[i]!;
    const b = remaining[j]!;
    work[a.row]![a.col] = null;
    work[b.row]![b.col] = null;
    pairs.push([
      { row: a.row, col: a.col },
      { row: b.row, col: b.col },
    ]);
    remaining.splice(j, 1);
    remaining.splice(i, 1);
  }
  return pairs;
}

export interface GeneratedBoard {
  /** Padded grid (rows+2 × cols+2). */
  grid: (TileKind | null)[][];
  /**
   * Pairs of padded coordinates in a valid removal order: removing them one by one
   * from `grid` (with empty cells becoming passable) never leaves a blocked pair.
   */
  solution: [PathPoint, PathPoint][];
}

/**
 * Generates a fully filled board that is guaranteed solvable. Symbols are distributed
 * evenly across `kinds` (each kind appears an even number of times), and the pairs are
 * placed in reverse removal order using `peelPairs`.
 */
export function generatePaddedGrid(
  rows: number,
  cols: number,
  kinds: readonly string[],
  rng: () => number = Math.random,
): GeneratedBoard {
  if (!Number.isInteger(rows) || !Number.isInteger(cols) || rows < 2 || cols < 2) {
    throw new Error(`Board must be at least 2×2, got ${rows}×${cols}`);
  }
  const totalTiles = rows * cols;
  if (totalTiles % 2 !== 0) {
    throw new Error(`Board must have an even number of cells, got ${rows}×${cols}`);
  }
  if (kinds.length === 0) throw new Error('At least one tile kind is required');
  const uniqueKinds = new Set(kinds);
  if (uniqueKinds.size !== kinds.length) throw new Error('Tile kinds must be unique');

  const totalPairs = totalTiles / 2;
  if (kinds.length > totalPairs) {
    throw new Error(`Not enough pairs (${totalPairs}) for ${kinds.length} tile kinds`);
  }
  const base = Math.floor(totalPairs / kinds.length);
  const extra = totalPairs % kinds.length;
  const pairSymbols: TileKind[] = [];
  kinds.forEach((kind, index) => {
    const count = base + (index < extra ? 1 : 0);
    for (let i = 0; i < count; i += 1) pairSymbols.push(kind);
  });
  shuffleArray(pairSymbols, rng);

  const positions: PathPoint[] = [];
  for (let row = 1; row <= rows; row += 1) {
    for (let col = 1; col <= cols; col += 1) positions.push({ row, col });
  }
  const work = createPaddedGrid(rows, cols);
  const pairs = peelPairs(positions, rng, work);
  if (!pairs) throw new Error('Failed to generate a solvable board');

  const grid = createPaddedGrid(rows, cols);
  pairs.forEach(([a, b], index) => {
    const symbol = pairSymbols[index]!;
    grid[a.row]![a.col] = symbol;
    grid[b.row]![b.col] = symbol;
  });
  return { grid, solution: pairs };
}

export interface LinkEngineOptions {
  difficulty?: DifficultyId;
  /** Random source in [0, 1); defaults to Math.random. */
  rng?: () => number;
  /** Tile kinds to draw from; defaults to all built-in symbols. */
  symbols?: readonly string[];
  /** Optional fixed playable board (rows × cols, 0-based) — used by tests. */
  initialBoard?: readonly (readonly (TileKind | null)[])[];
  /** Starts the countdown immediately at this timestamp (ms). */
  now?: number;
}

/**
 * Pure state machine for Link Match.
 *
 * Rules:
 * - Select two tiles with the same symbol that can be linked with at most two turns
 *   (three straight segments). Paths may pass through empty cells and through the
 *   empty one-cell ring around the board; the outer ring is visible to the player.
 * - A successful link removes both tiles; an invalid second selection clears the
 *   selection and reports why.
 * - The countdown starts at `now` (or on the first selection if not started), freezes
 *   while paused, and ends the game in `lost` when it reaches zero.
 * - Removing all tiles wins the round. When no move exists after a removal, the
 *   remaining tiles are reshuffled automatically into a solvable arrangement.
 */
export class LinkEngine {
  difficulty: DifficultyDef;
  grid: (TileKind | null)[][] = [];
  status: LinkStatus = 'playing';
  selected: Pos | null = null;
  hintsRemaining = 0;
  shuffleCount = 0;
  /** Monotonic counter bumped on every shuffle so the UI can animate it. */
  shuffleSeq = 0;
  /** Incremented on every fresh board so the UI can remount/restart animations. */
  round = 0;
  startedAt: number | null = null;
  endedAt: number | null = null;
  removedPairs = 0;
  totalTiles = 0;

  private readonly rng: () => number;
  private readonly symbols: readonly string[];
  private readonly fixedGrid: (TileKind | null)[][] | null = null;
  private pausedAt: number | null = null;
  private pausedTotalMs = 0;

  constructor(options: LinkEngineOptions = {}) {
    this.rng = options.rng ?? Math.random;
    this.symbols = options.symbols ?? SYMBOL_IDS;
    this.difficulty = getDifficulty(options.difficulty ?? DEFAULT_DIFFICULTY);
    if (this.symbols.length < this.difficulty.kinds) {
      throw new Error(
        `Not enough symbols: need ${this.difficulty.kinds}, have ${this.symbols.length}`,
      );
    }
    if (options.initialBoard) {
      const board = options.initialBoard;
      const { rows, cols } = this.difficulty;
      if (board.length !== rows || board.some((row) => row.length !== cols)) {
        throw new Error(`initialBoard must be ${rows} rows × ${cols} cols`);
      }
      this.fixedGrid = createPaddedGrid(rows, cols, board);
    }
    this.reset(options.now);
  }

  get rows(): number {
    return this.difficulty.rows;
  }

  get cols(): number {
    return this.difficulty.cols;
  }

  get totalPairs(): number {
    return this.totalTiles / 2;
  }

  get remainingCount(): number {
    return this.totalTiles - this.removedPairs * 2;
  }

  get timeLimitMs(): number {
    return this.difficulty.timeLimitSec * 1000;
  }

  get paused(): boolean {
    return this.pausedAt !== null;
  }

  /** Re-deals the current difficulty and restarts the countdown at `now` (if provided). */
  reset(now?: number): void {
    const { rows, cols, kinds } = this.difficulty;
    if (this.fixedGrid) {
      this.grid = this.fixedGrid.map((row) => [...row]);
    } else {
      const generated = generatePaddedGrid(rows, cols, this.symbols.slice(0, kinds), this.rng);
      this.grid = generated.grid;
    }
    this.totalTiles = this.countTiles();
    this.removedPairs = 0;
    this.status = 'playing';
    this.selected = null;
    this.hintsRemaining = this.difficulty.hintCount;
    this.shuffleCount = 0;
    this.shuffleSeq = 0;
    this.round += 1;
    this.startedAt = now ?? null;
    this.endedAt = null;
    this.pausedAt = null;
    this.pausedTotalMs = 0;
  }

  /** Switches difficulty and deals a fresh board. */
  setDifficulty(id: DifficultyId, now?: number): void {
    this.difficulty = getDifficulty(id);
    if (this.symbols.length < this.difficulty.kinds) {
      throw new Error(
        `Not enough symbols: need ${this.difficulty.kinds}, have ${this.symbols.length}`,
      );
    }
    this.reset(now);
  }

  /** Starts the countdown if it has not started yet. */
  start(now: number): boolean {
    if (this.startedAt !== null || this.status !== 'playing') return false;
    this.startedAt = now;
    return true;
  }

  isPlayable(pos: Pos): boolean {
    return (
      Number.isInteger(pos.row) &&
      Number.isInteger(pos.col) &&
      pos.row >= 0 &&
      pos.row < this.rows &&
      pos.col >= 0 &&
      pos.col < this.cols
    );
  }

  /** Tile symbol at a playable cell, or null when empty/outside. */
  symbolAt(row: number, col: number): TileKind | null {
    if (row < 0 || row >= this.rows || col < 0 || col >= this.cols) return null;
    return this.grid[row + 1]?.[col + 1] ?? null;
  }

  /** All remaining tiles in row-major order. */
  tiles(): Array<{ row: number; col: number; symbol: TileKind }> {
    const result: Array<{ row: number; col: number; symbol: TileKind }> = [];
    for (let row = 0; row < this.rows; row += 1) {
      for (let col = 0; col < this.cols; col += 1) {
        const symbol = this.symbolAt(row, col);
        if (symbol !== null) result.push({ row, col, symbol });
      }
    }
    return result;
  }

  /** Finds a ≤2-turn path between two playable cells (padded-grid points), or null. */
  findPath(a: Pos, b: Pos): PathPoint[] | null {
    if (!this.isPlayable(a) || !this.isPlayable(b)) return null;
    if (samePos(a, b)) return null;
    if (this.symbolAt(a.row, a.col) === null || this.symbolAt(b.row, b.col) === null) return null;
    return findPathOnGrid(
      this.grid,
      { row: a.row + 1, col: a.col + 1 },
      { row: b.row + 1, col: b.col + 1 },
    );
  }

  /** Returns one connectable pair of identical tiles, or null when none exists. */
  findAnyMove(): Move | null {
    const groups = new Map<TileKind, Pos[]>();
    for (let row = 0; row < this.rows; row += 1) {
      for (let col = 0; col < this.cols; col += 1) {
        const symbol = this.symbolAt(row, col);
        if (symbol === null) continue;
        const list = groups.get(symbol);
        if (list) list.push({ row, col });
        else groups.set(symbol, [{ row, col }]);
      }
    }
    for (const [symbol, positions] of groups) {
      for (let i = 0; i < positions.length; i += 1) {
        for (let j = i + 1; j < positions.length; j += 1) {
          const a = positions[i]!;
          const b = positions[j]!;
          const path = this.findPath(a, b);
          if (path) return { a, b, symbol, path };
        }
      }
    }
    return null;
  }

  hasMove(): boolean {
    return this.findAnyMove() !== null;
  }

  /**
   * Removes two matching, connectable tiles. Returns null when the pair is invalid.
   * Handles the win state and automatic reshuffle when the board dead-ends.
   */
  remove(a: Pos, b: Pos): RemovalOutcome | null {
    if (!this.isPlayable(a) || !this.isPlayable(b)) return null;
    if (this.status !== 'playing') return null;
    if (samePos(a, b)) return null;
    const first = this.symbolAt(a.row, a.col);
    const second = this.symbolAt(b.row, b.col);
    if (first === null || second === null || first !== second) return null;
    const path = this.findPath(a, b);
    if (!path) return null;

    this.grid[a.row + 1]![a.col + 1] = null;
    this.grid[b.row + 1]![b.col + 1] = null;
    this.removedPairs += 1;
    if (this.selected && (samePos(this.selected, a) || samePos(this.selected, b))) {
      this.selected = null;
    }

    const won = this.remainingCount === 0;
    let autoShuffled = false;
    if (won) {
      this.status = 'won';
    } else if (!this.hasMove()) {
      if (this.reshuffleRemaining(false)) {
        this.shuffleCount += 1;
        this.shuffleSeq += 1;
        autoShuffled = true;
      }
    }
    return {
      a: { row: a.row, col: a.col },
      b: { row: b.row, col: b.col },
      symbol: first,
      path,
      remaining: this.remainingCount,
      won,
      autoShuffled,
    };
  }

  /**
   * Selects a tile at `now`. First selection marks it; selecting a matching connectable
   * tile removes both; selecting an invalid second tile clears the selection.
   */
  select(pos: Pos, now: number): SelectResult {
    if (!this.isPlayable(pos)) return { kind: 'noop', reason: 'invalid' };
    if (this.pausedAt !== null) return { kind: 'noop', reason: 'paused' };
    if (this.status !== 'playing') return { kind: 'noop', reason: 'ended' };
    if (this.startedAt === null) this.startedAt = now;
    if (this.tick(now)) return { kind: 'noop', reason: 'timeout' };

    const clicked: Pos = { row: pos.row, col: pos.col };
    const symbol = this.symbolAt(clicked.row, clicked.col);
    if (symbol === null) return { kind: 'noop', reason: 'empty' };

    if (this.selected && samePos(this.selected, clicked)) {
      this.selected = null;
      return { kind: 'deselect', pos: clicked };
    }
    if (!this.selected) {
      this.selected = clicked;
      return { kind: 'first', pos: clicked, symbol };
    }

    const first: Pos = { row: this.selected.row, col: this.selected.col };
    const firstSymbol = this.symbolAt(first.row, first.col);
    if (firstSymbol === null) {
      this.selected = clicked;
      return { kind: 'first', pos: clicked, symbol };
    }
    if (firstSymbol !== symbol) {
      this.selected = null;
      return { kind: 'invalid', reason: 'mismatch', first, second: clicked };
    }
    const path = this.findPath(first, clicked);
    if (!path) {
      this.selected = null;
      return { kind: 'invalid', reason: 'blocked', first, second: clicked };
    }

    this.selected = null;
    const removed = this.remove(first, clicked);
    if (!removed) {
      return { kind: 'invalid', reason: 'blocked', first, second: clicked };
    }
    if (removed.won) this.endedAt = now;
    return {
      kind: 'match',
      a: removed.a,
      b: removed.b,
      symbol: removed.symbol,
      path: removed.path,
      remaining: removed.remaining,
      won: removed.won,
      autoShuffled: removed.autoShuffled,
      elapsedMs: this.elapsed(now),
    };
  }

  /** Highlights one connectable pair and spends a hint. Returns null when unavailable. */
  hint(now: number): Move | null {
    if (this.pausedAt !== null || this.status !== 'playing') return null;
    if (this.tick(now)) return null;
    if (this.hintsRemaining <= 0) return null;
    const move = this.findAnyMove();
    if (!move) return null;
    this.hintsRemaining -= 1;
    return move;
  }

  /** Rearranges remaining tiles into a solvable layout. Returns false when unavailable. */
  shuffle(now: number): boolean {
    if (this.pausedAt !== null || this.status !== 'playing') return false;
    if (this.tick(now)) return false;
    if (this.remainingCount < 2) return false;
    const ok = this.reshuffleRemaining(true);
    if (!ok) return false;
    this.selected = null;
    this.shuffleCount += 1;
    this.shuffleSeq += 1;
    return true;
  }

  /** Freezes the countdown and blocks selection. */
  pause(now: number): boolean {
    if (this.pausedAt !== null || this.status !== 'playing') return false;
    this.pausedAt = now;
    return true;
  }

  /** Resumes the countdown without counting paused time as play time. */
  resume(now: number): boolean {
    if (this.pausedAt === null) return false;
    if (this.startedAt !== null) {
      this.pausedTotalMs += Math.max(0, now - this.pausedAt);
    }
    this.pausedAt = null;
    return true;
  }

  /** Ends the round as lost once the countdown reaches zero. Returns true when it just elapsed. */
  tick(now: number): boolean {
    if (this.status !== 'playing') return false;
    if (this.pausedAt !== null) return false;
    if (this.startedAt === null) return false;
    if (this.elapsed(now) < this.timeLimitMs) return false;
    this.status = 'lost';
    this.endedAt = this.startedAt + this.timeLimitMs + this.pausedTotalMs;
    this.selected = null;
    return true;
  }

  /** Elapsed play time in milliseconds, excluding paused intervals. */
  elapsed(now: number): number {
    if (this.startedAt === null) return 0;
    const end = this.endedAt ?? this.pausedAt ?? now;
    return Math.max(0, Math.floor(end - this.startedAt - this.pausedTotalMs));
  }

  /** Remaining countdown time in milliseconds. */
  remainingMs(now: number): number {
    return Math.max(0, this.timeLimitMs - this.elapsed(now));
  }

  private countTiles(): number {
    let count = 0;
    for (let row = 1; row <= this.rows; row += 1) {
      for (let col = 1; col <= this.cols; col += 1) {
        if (this.grid[row]![col] !== null) count += 1;
      }
    }
    return count;
  }

  /**
   * Rebuilds the remaining tiles in a solvable arrangement using the same peel
   * technique as generation, preserving the multiset of symbols. When
   * `preferChange` is set, retries a few times to avoid returning the same layout.
   */
  private reshuffleRemaining(preferChange: boolean): boolean {
    const positions: PathPoint[] = [];
    const counts = new Map<TileKind, number>();
    for (let row = 1; row <= this.rows; row += 1) {
      for (let col = 1; col <= this.cols; col += 1) {
        const symbol = this.grid[row]![col];
        if (symbol === null) continue;
        positions.push({ row, col });
        counts.set(symbol, (counts.get(symbol) ?? 0) + 1);
      }
    }
    if (positions.length < 2) return false;
    const pairSymbols: TileKind[] = [];
    for (const [symbol, count] of counts) {
      if (count % 2 !== 0) return false;
      for (let i = 0; i < count / 2; i += 1) pairSymbols.push(symbol);
    }
    if (pairSymbols.length * 2 !== positions.length) return false;

    const keyOf = (pos: PathPoint) => `${pos.row},${pos.col}`;
    const previous = new Map<string, TileKind>();
    for (const pos of positions) {
      previous.set(keyOf(pos), this.grid[pos.row]![pos.col]!);
    }

    const attempts = preferChange ? 8 : 1;
    for (let attempt = 0; attempt < attempts; attempt += 1) {
      shuffleArray(pairSymbols, this.rng);
      const work = createPaddedGrid(this.rows, this.cols);
      const pairs = peelPairs(positions, this.rng, work);
      if (!pairs) continue;
      if (pairs.length !== pairSymbols.length) continue;

      const nextSymbols = new Map<string, TileKind>();
      let changed = false;
      pairs.forEach(([a, b], index) => {
        const symbol = pairSymbols[index]!;
        nextSymbols.set(keyOf(a), symbol);
        nextSymbols.set(keyOf(b), symbol);
        if (!changed && (previous.get(keyOf(a)) !== symbol || previous.get(keyOf(b)) !== symbol)) {
          changed = true;
        }
      });
      if (preferChange && !changed && attempt < attempts - 1) continue;

      for (const pos of positions) {
        this.grid[pos.row]![pos.col] = nextSymbols.get(keyOf(pos)) ?? null;
      }
      return true;
    }
    return false;
  }
}

export type BestTimes = Partial<Record<DifficultyId, number>>;

/** Validates arbitrary stored JSON into a clean map of best completion times (ms). */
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

export interface TimeBestEvaluation {
  bestTimeMs: number;
  isNewBest: boolean;
}

/** Compares a completed run's time with the previous best; shorter time wins. */
export function evaluateTimeBest(
  previousMs: number | null | undefined,
  elapsedMs: number,
): TimeBestEvaluation {
  const elapsed =
    typeof elapsedMs === 'number' && Number.isFinite(elapsedMs)
      ? Math.max(0, Math.floor(elapsedMs))
      : null;
  const previous =
    typeof previousMs === 'number' && Number.isFinite(previousMs) && previousMs >= 0
      ? Math.floor(previousMs)
      : null;
  if (elapsed === null) {
    if (previous === null) return { bestTimeMs: 0, isNewBest: true };
    return { bestTimeMs: previous, isNewBest: false };
  }
  if (previous === null || elapsed < previous) {
    return { bestTimeMs: elapsed, isNewBest: true };
  }
  return { bestTimeMs: previous, isNewBest: false };
}

/** Formats a countdown value as m:ss, rounding up so a fresh 3:00 timer reads 3:00. */
export function formatCountdown(ms: number): string {
  const safe = typeof ms === 'number' && Number.isFinite(ms) ? Math.max(0, ms) : 0;
  const totalSeconds = Math.ceil(safe / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${String(seconds).padStart(2, '0')}`;
}

/** Formats an elapsed duration as m:ss, rounding down. */
export function formatElapsed(ms: number): string {
  const safe = typeof ms === 'number' && Number.isFinite(ms) ? Math.max(0, ms) : 0;
  const totalSeconds = Math.floor(safe / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${String(seconds).padStart(2, '0')}`;
}
